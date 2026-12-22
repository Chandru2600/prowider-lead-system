import {
  LeadStatus,
  NotificationStatus,
  Prisma,
  SubscriptionStatus,
} from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { publishDashboardUpdate } from "@/lib/events";
import {
  dispatchNotificationsForLead,
  NotificationDispatchResult,
} from "@/lib/notifications";

const MAX_TX_RETRIES = 3;
const REQUIRED_PROVIDERS_PER_LEAD = 3;
const ALLOCATION_LOCK_KEY = "prowider_allocation_lock";

export class DuplicateLeadError extends Error {
  constructor(message = "An enquiry with this mobile number already exists for the selected service.") {
    super(message);
    this.name = "DuplicateLeadError";
  }
}

export class ServiceNotFoundError extends Error {
  constructor(message = "Selected service was not found.") {
    super(message);
    this.name = "ServiceNotFoundError";
  }
}

class RetryableQuotaRaceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RetryableQuotaRaceError";
  }
}

export function getPrismaErrorCode(err: unknown): string | undefined {
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    return err.code;
  }
  if (typeof err === "object" && err !== null && "code" in err) {
    const code = (err as { code?: unknown }).code;
    if (typeof code === "string") return code;
  }
  return undefined;
}

function isRetryableTransactionError(err: unknown): boolean {
  if (err instanceof RetryableQuotaRaceError) return true;
  const code = getPrismaErrorCode(err);
  if (code === "P2034") return true; // Write conflict or deadlock detected
  const msg = err instanceof Error ? err.message : "";
  return msg.includes("40001") || msg.includes("40P01") || msg.includes("could not serialize");
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Executes a Prisma callback inside a Serializable transaction,
 * retrying up to MAX_TX_RETRIES times with exponential backoff + jitter
 * on serialization failures (P2034 / 40001 / deadlock).
 */
export async function withSerializableRetry<T>(
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
  maxRetries = MAX_TX_RETRIES
): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await prisma.$transaction(fn, {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        maxWait: 10_000,
        timeout: 15_000,
      });
    } catch (err) {
      if (attempt < maxRetries && isRetryableTransactionError(err)) {
        attempt += 1;
        const backoff = Math.min(50 * 2 ** attempt, 400) + Math.floor(Math.random() * 40);
        await sleep(backoff);
        continue;
      }
      throw err;
    }
  }
}

/**
 * Transaction-scoped advisory lock (safe with PgBouncer / Neon transaction pooling)
 * preventing cascading P2034 aborts under simultaneous bursts and eliminating deadlocks
 * across Services 1/2/3 that share Providers 1-8.
 */
export async function acquireAllocationLock(tx: Prisma.TransactionClient): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ALLOCATION_LOCK_KEY}))`;
}

export interface AllocationResult {
  leadId: string;
  serviceId: string;
  serviceCode: string;
  serviceName: string;
  status: LeadStatus;
  pendingReason: string | null;
  assignedProviders: Array<{
    id: string;
    code: string;
    name: string;
    isMandatory: boolean;
  }>;
  notifications: NotificationDispatchResult[];
}

interface ProviderEligibility {
  id: string;
  code: string;
  name: string;
  active: boolean;
  subscriptionStatus: SubscriptionStatus;
  monthlyQuota: number;
  leadsReceived: number;
}

function getIneligibilityReason(p: ProviderEligibility): string | null {
  if (!p.active) return "inactive";
  if (p.subscriptionStatus !== SubscriptionStatus.ACTIVE) {
    return `subscription ${p.subscriptionStatus.toLowerCase()}`;
  }
  if (p.leadsReceived >= p.monthlyQuota) {
    return `quota exhausted (${p.leadsReceived}/${p.monthlyQuota})`;
  }
  return null;
}

function sortByCode<T extends { code: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
}

export async function allocateLeadInTransaction(
  tx: Prisma.TransactionClient,
  leadId: string,
  serviceId: string
): Promise<Omit<AllocationResult, "notifications">> {
  const service = await tx.service.findUnique({
    where: { id: serviceId },
    include: {
      providerServices: {
        include: { provider: true },
      },
      allocationCursor: true,
    },
  });

  if (!service) {
    throw new ServiceNotFoundError();
  }

  const mandatoryLinks = service.providerServices.filter((ps) => ps.isMandatory);
  const optionalLinks = service.providerServices.filter((ps) => !ps.isMandatory);

  const mandatoryProviders = sortByCode(mandatoryLinks.map((ps) => ps.provider));
  const optionalByCode = new Map(optionalLinks.map((ps) => [ps.provider.code, ps.provider]));

  // Keep optional pool order deterministic from AllocationCursor.poolProviderCodes.
  const cursorCodes = service.allocationCursor?.poolProviderCodes ?? [];
  const orderedOptional: ProviderEligibility[] = [];
  const seenCodes = new Set<string>();
  for (const code of cursorCodes) {
    const prov = optionalByCode.get(code);
    if (prov && !seenCodes.has(code)) {
      orderedOptional.push(prov);
      seenCodes.add(code);
    }
  }
  for (const prov of sortByCode(optionalLinks.map((ps) => ps.provider))) {
    if (!seenCodes.has(prov.code)) {
      orderedOptional.push(prov);
      seenCodes.add(prov.code);
    }
  }

  // 1. Verify every mandatory provider is eligible.
  const unavailableMandatory: string[] = [];
  for (const prov of mandatoryProviders) {
    const reason = getIneligibilityReason(prov);
    if (reason) {
      unavailableMandatory.push(`${prov.name} (${reason})`);
    }
  }

  if (unavailableMandatory.length > 0) {
    const reason = `Mandatory provider(s) unavailable for ${service.name}: ${unavailableMandatory.join(", ")}.`;
    await tx.lead.update({
      where: { id: leadId },
      data: { status: LeadStatus.PENDING_ALLOCATION, pendingReason: reason, allocatedAt: null },
    });
    return {
      leadId,
      serviceId: service.id,
      serviceCode: service.code,
      serviceName: service.name,
      status: LeadStatus.PENDING_ALLOCATION,
      pendingReason: reason,
      assignedProviders: [],
    };
  }

  // 2. Select remaining providers fairly using persistent round-robin cursor.
  const optionalNeeded = REQUIRED_PROVIDERS_PER_LEAD - mandatoryProviders.length;
  if (optionalNeeded < 0) {
    const reason = `Invalid rule configuration for ${service.name}: ${mandatoryProviders.length} mandatory providers exceed ${REQUIRED_PROVIDERS_PER_LEAD}.`;
    await tx.lead.update({
      where: { id: leadId },
      data: { status: LeadStatus.PENDING_ALLOCATION, pendingReason: reason, allocatedAt: null },
    });
    return {
      leadId,
      serviceId: service.id,
      serviceCode: service.code,
      serviceName: service.name,
      status: LeadStatus.PENDING_ALLOCATION,
      pendingReason: reason,
      assignedProviders: [],
    };
  }

  const mandatoryIds = new Set(mandatoryProviders.map((p) => p.id));
  const poolSize = orderedOptional.length;
  const currentLastIndex = service.allocationCursor?.lastIndex ?? -1;

  const selectedOptional: ProviderEligibility[] = [];
  const unavailableOptional: string[] = [];
  let nextLastIndex = currentLastIndex;

  if (optionalNeeded > 0 && poolSize > 0) {
    for (let offset = 1; offset <= poolSize; offset++) {
      const idx = (currentLastIndex + offset + poolSize) % poolSize;
      const candidate = orderedOptional[idx];
      if (mandatoryIds.has(candidate.id)) continue;

      const reason = getIneligibilityReason(candidate);
      if (reason) {
        unavailableOptional.push(`${candidate.name} (${reason})`);
        continue;
      }

      selectedOptional.push(candidate);
      nextLastIndex = idx;
      if (selectedOptional.length === optionalNeeded) break;
    }
  }

  if (selectedOptional.length < optionalNeeded) {
    const detail =
      unavailableOptional.length > 0 ? ` Unavailable: ${unavailableOptional.join(", ")}.` : "";
    const reason = `Insufficient eligible optional providers for ${service.name}: need ${optionalNeeded}, found ${selectedOptional.length}.${detail}`;
    await tx.lead.update({
      where: { id: leadId },
      data: { status: LeadStatus.PENDING_ALLOCATION, pendingReason: reason, allocatedAt: null },
    });
    return {
      leadId,
      serviceId: service.id,
      serviceCode: service.code,
      serviceName: service.name,
      status: LeadStatus.PENDING_ALLOCATION,
      pendingReason: reason,
      assignedProviders: [],
    };
  }

  const selected = [
    ...mandatoryProviders.map((p) => ({ ...p, isMandatory: true })),
    ...selectedOptional.map((p) => ({ ...p, isMandatory: false })),
  ];

  // Defense-in-depth invariant check.
  const distinctIds = new Set(selected.map((p) => p.id));
  if (selected.length !== REQUIRED_PROVIDERS_PER_LEAD || distinctIds.size !== REQUIRED_PROVIDERS_PER_LEAD) {
    throw new Error("Allocation invariant violated: lead must go to exactly 3 distinct providers.");
  }

  // 3. Atomic conditional quota check-and-increment for every selected provider.
  for (const prov of selected) {
    const updated = await tx.provider.updateMany({
      where: {
        id: prov.id,
        active: true,
        subscriptionStatus: SubscriptionStatus.ACTIVE,
        leadsReceived: { lt: prov.monthlyQuota },
      },
      data: {
        leadsReceived: { increment: 1 },
      },
    });
    if (updated.count !== 1) {
      throw new RetryableQuotaRaceError(
        `Concurrent state change prevented allocation to ${prov.name}.`
      );
    }
  }

  // 4. Create LeadAssignment records (enforced by @@unique([leadId, providerId])).
  await tx.leadAssignment.createMany({
    data: selected.map((prov) => ({
      leadId,
      providerId: prov.id,
      isMandatory: prov.isMandatory,
    })),
  });

  // 5. Create Notification records (PENDING) inside the same tx so none are lost.
  await tx.notification.createMany({
    data: selected.map((prov) => ({
      leadId,
      providerId: prov.id,
      channel: "EMAIL",
      status: NotificationStatus.PENDING,
    })),
    skipDuplicates: true,
  });

  // 6. Persist updated round-robin cursor atomically.
  const poolCodes = orderedOptional.map((p) => p.code);
  await tx.allocationCursor.upsert({
    where: { serviceId: service.id },
    update: { lastIndex: nextLastIndex, poolProviderCodes: poolCodes },
    create: {
      serviceId: service.id,
      poolProviderCodes: poolCodes,
      lastIndex: nextLastIndex,
    },
  });

  // 7. Mark lead as ALLOCATED.
  await tx.lead.update({
    where: { id: leadId },
    data: {
      status: LeadStatus.ALLOCATED,
      pendingReason: null,
      allocatedAt: new Date(),
    },
  });

  return {
    leadId,
    serviceId: service.id,
    serviceCode: service.code,
    serviceName: service.name,
    status: LeadStatus.ALLOCATED,
    pendingReason: null,
    assignedProviders: selected.map((p) => ({
      id: p.id,
      code: p.code,
      name: p.name,
      isMandatory: p.isMandatory,
    })),
  };
}

export async function createAndAllocateLead(input: {
  customerName: string;
  mobile: string;
  city: string;
  serviceId: string;
  description: string;
  simulateNotificationFailure?: boolean;
}): Promise<AllocationResult> {
  let txResult: Omit<AllocationResult, "notifications">;

  try {
    txResult = await withSerializableRetry(async (tx) => {
      await acquireAllocationLock(tx);

      const service = await tx.service.findFirst({
        where: {
          OR: [{ id: input.serviceId }, { code: input.serviceId }],
        },
        select: { id: true, code: true, name: true },
      });

      if (!service) {
        throw new ServiceNotFoundError();
      }

      const lead = await tx.lead.create({
        data: {
          customerName: input.customerName.trim(),
          mobile: input.mobile.trim(),
          city: input.city.trim(),
          serviceId: service.id,
          description: input.description.trim(),
          status: LeadStatus.PENDING_ALLOCATION,
        },
      });

      return allocateLeadInTransaction(tx, lead.id, service.id);
    });
  } catch (err) {
    if (getPrismaErrorCode(err) === "P2002") {
      throw new DuplicateLeadError();
    }
    throw err;
  }

  // Notifications execute OUTSIDE the allocation transaction so email errors
  // never lose a saved lead or its assignments.
  let notifications: NotificationDispatchResult[] = [];
  if (txResult.status === LeadStatus.ALLOCATED) {
    notifications = await dispatchNotificationsForLead(txResult.leadId, {
      forceFailure: input.simulateNotificationFailure,
    });
  }

  publishDashboardUpdate(
    txResult.status === LeadStatus.ALLOCATED ? "lead_allocated" : "lead_pending"
  );

  return {
    ...txResult,
    notifications,
  };
}

export async function retryPendingAllocations(): Promise<{
  checked: number;
  allocated: number;
  stillPending: number;
  results: Array<{
    leadId: string;
    serviceName: string;
    status: LeadStatus;
    pendingReason: string | null;
    assignedProviders: string[];
  }>;
}> {
  const pendingLeads = await prisma.lead.findMany({
    where: { status: LeadStatus.PENDING_ALLOCATION },
    orderBy: { createdAt: "asc" },
    select: { id: true, serviceId: true },
  });

  const results: Array<{
    leadId: string;
    serviceName: string;
    status: LeadStatus;
    pendingReason: string | null;
    assignedProviders: string[];
  }> = [];

  for (const pending of pendingLeads) {
    const outcome = await withSerializableRetry(async (tx) => {
      await acquireAllocationLock(tx);

      // Re-verify state under lock so concurrent retries never double-allocate.
      const fresh = await tx.lead.findUnique({
        where: { id: pending.id },
        include: {
          service: { select: { name: true } },
          _count: { select: { assignments: true } },
        },
      });

      if (!fresh || fresh.status !== LeadStatus.PENDING_ALLOCATION || fresh._count.assignments > 0) {
        return null;
      }

      return allocateLeadInTransaction(tx, fresh.id, fresh.serviceId);
    });

    if (!outcome) continue;

    if (outcome.status === LeadStatus.ALLOCATED) {
      await dispatchNotificationsForLead(outcome.leadId);
    }

    results.push({
      leadId: outcome.leadId,
      serviceName: outcome.serviceName,
      status: outcome.status,
      pendingReason: outcome.pendingReason,
      assignedProviders: outcome.assignedProviders.map((p) => p.name),
    });
  }

  const allocated = results.filter((r) => r.status === LeadStatus.ALLOCATED).length;
  const stillPending = results.length - allocated;

  if (results.length > 0) {
    publishDashboardUpdate("allocations_retried");
  }

  return {
    checked: pendingLeads.length,
    allocated,
    stillPending,
    results,
  };
}
