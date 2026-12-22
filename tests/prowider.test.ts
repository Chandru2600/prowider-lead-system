import crypto from "crypto";
import { beforeEach, afterAll, describe, expect, it } from "vitest";
import {
  LeadStatus,
  NotificationStatus,
  PaymentStatus,
  PrismaClient,
  SubscriptionStatus,
} from "@prisma/client";
import { seedDatabase } from "../prisma/seed";

// Ensure test env defaults before importing app modules.
process.env.WEBHOOK_SECRET = process.env.WEBHOOK_SECRET || "test_webhook_secret_1234567890";
process.env.TEST_TOOLS_PASSWORD = process.env.TEST_TOOLS_PASSWORD || "test_admin_pw";
process.env.SESSION_SECRET = process.env.SESSION_SECRET || "test_session_secret_1234567890";

import {
  createAndAllocateLead,
  DuplicateLeadError,
  retryPendingAllocations,
} from "@/lib/allocator";
import { computeWebhookSignature } from "@/lib/crypto";
import { retryFailedNotifications } from "@/lib/notifications";
import { processPaymentWebhook } from "@/lib/webhooks";
import { GET as eventsGet } from "@/app/api/events/route";

const prisma = new PrismaClient();

async function resetAndSeed() {
  await prisma.webhookEvent.deleteMany();
  await prisma.paymentEvent.deleteMany();
  await prisma.payment.deleteMany();
  await prisma.notification.deleteMany();
  await prisma.leadAssignment.deleteMany();
  await prisma.lead.deleteMany();
  await prisma.allocationCursor.deleteMany();
  await prisma.providerService.deleteMany();
  await prisma.provider.deleteMany();
  await prisma.service.deleteMany();
  await seedDatabase(prisma);
}

describe("Prowider End-to-End Backend & Concurrency Rules (Real PostgreSQL)", () => {
  beforeEach(async () => {
    await resetAndSeed();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("1. rejects duplicate mobile+service (including concurrent calls) and allows same mobile for different services", async () => {
    const mobile = "9876543210";

    const first = await createAndAllocateLead({
      customerName: "Alice",
      mobile,
      city: "Bengaluru",
      serviceId: "SERVICE_1",
      description: "Need help with Service 1 installation project.",
    });
    expect(first.status).toBe(LeadStatus.ALLOCATED);

    // Different service with the same mobile MUST succeed.
    const second = await createAndAllocateLead({
      customerName: "Alice",
      mobile,
      city: "Bengaluru",
      serviceId: "SERVICE_2",
      description: "Need help with Service 2 maintenance project.",
    });
    expect(second.status).toBe(LeadStatus.ALLOCATED);

    // Duplicate mobile + SERVICE_1 MUST reject.
    await expect(
      createAndAllocateLead({
        customerName: "Alice Again",
        mobile,
        city: "Bengaluru",
        serviceId: "SERVICE_1",
        description: "Duplicate submission for Service 1 test.",
      })
    ).rejects.toBeInstanceOf(DuplicateLeadError);

    // Simultaneous identical mobile + SERVICE_3: exactly 1 succeeds, 4 reject as DuplicateLeadError.
    const burst = await Promise.allSettled(
      Array.from({ length: 5 }, () =>
        createAndAllocateLead({
          customerName: "Race Test",
          mobile: "9111122222",
          city: "Mumbai",
          serviceId: "SERVICE_3",
          description: "Concurrent duplicate race enquiry test.",
        })
      )
    );
    const fulfilled = burst.filter((r) => r.status === "fulfilled");
    const dupErrors = burst.filter(
      (r) => r.status === "rejected" && r.reason instanceof DuplicateLeadError
    );
    expect(fulfilled).toHaveLength(1);
    expect(dupErrors).toHaveLength(4);
  });

  it("2. always includes mandatory providers for Service 1, Service 2, and Service 3 with exactly 3 distinct providers", async () => {
    const s1 = await createAndAllocateLead({
      customerName: "Lead S1",
      mobile: "9000000001",
      city: "Pune",
      serviceId: "SERVICE_1",
      description: "Testing mandatory rules for Service 1.",
    });
    const s1Codes = s1.assignedProviders.map((p) => p.code);
    expect(s1Codes).toHaveLength(3);
    expect(new Set(s1Codes).size).toBe(3);
    expect(s1Codes).toContain("PROVIDER_1");
    expect(
      s1Codes.filter((c) => ["PROVIDER_2", "PROVIDER_3", "PROVIDER_4"].includes(c))
    ).toHaveLength(2);

    const s2 = await createAndAllocateLead({
      customerName: "Lead S2",
      mobile: "9000000002",
      city: "Chennai",
      serviceId: "SERVICE_2",
      description: "Testing mandatory rules for Service 2.",
    });
    const s2Codes = s2.assignedProviders.map((p) => p.code);
    expect(s2Codes).toHaveLength(3);
    expect(new Set(s2Codes).size).toBe(3);
    expect(s2Codes).toContain("PROVIDER_5");
    expect(
      s2Codes.filter((c) => ["PROVIDER_6", "PROVIDER_7", "PROVIDER_8"].includes(c))
    ).toHaveLength(2);

    const s3 = await createAndAllocateLead({
      customerName: "Lead S3",
      mobile: "9000000003",
      city: "Delhi",
      serviceId: "SERVICE_3",
      description: "Testing mandatory rules for Service 3.",
    });
    const s3Codes = s3.assignedProviders.map((p) => p.code);
    expect(s3Codes).toHaveLength(3);
    expect(new Set(s3Codes).size).toBe(3);
    expect(s3Codes).toContain("PROVIDER_1");
    expect(s3Codes).toContain("PROVIDER_4");
    expect(
      s3Codes.filter((c) =>
        [
          "PROVIDER_2",
          "PROVIDER_3",
          "PROVIDER_5",
          "PROVIDER_6",
          "PROVIDER_7",
          "PROVIDER_8",
        ].includes(c)
      )
    ).toHaveLength(1);
  });

  it("3. rotates remaining optional providers fairly over 30 leads per service", async () => {
    // Raise quota temporarily so all 30 leads allocate without hitting the cap of 10.
    await prisma.provider.updateMany({ data: { monthlyQuota: 100 } });

    const countsS1 = new Map<string, number>();
    for (let i = 0; i < 30; i++) {
      const res = await createAndAllocateLead({
        customerName: `Fair S1 #${i}`,
        mobile: `9100000${String(i).padStart(3, "0")}`,
        city: "Hyderabad",
        serviceId: "SERVICE_1",
        description: `Fair rotation verification lead S1 #${i}.`,
      });
      for (const p of res.assignedProviders) {
        countsS1.set(p.code, (countsS1.get(p.code) ?? 0) + 1);
      }
    }
    expect(countsS1.get("PROVIDER_1")).toBe(30);
    expect(countsS1.get("PROVIDER_2")).toBe(20);
    expect(countsS1.get("PROVIDER_3")).toBe(20);
    expect(countsS1.get("PROVIDER_4")).toBe(20);

    // Service 3: 30 leads -> P1=30, P4=30, each of 6 optional providers gets exactly 5.
    const countsS3Optional = new Map<string, number>();
    for (let i = 0; i < 30; i++) {
      const res = await createAndAllocateLead({
        customerName: `Fair S3 #${i}`,
        mobile: `9200000${String(i).padStart(3, "0")}`,
        city: "Kochi",
        serviceId: "SERVICE_3",
        description: `Fair rotation verification lead S3 #${i}.`,
      });
      for (const p of res.assignedProviders) {
        if (!p.isMandatory) {
          countsS3Optional.set(p.code, (countsS3Optional.get(p.code) ?? 0) + 1);
        }
      }
    }
    for (const code of [
      "PROVIDER_2",
      "PROVIDER_3",
      "PROVIDER_5",
      "PROVIDER_6",
      "PROVIDER_7",
      "PROVIDER_8",
    ]) {
      expect(countsS3Optional.get(code)).toBe(5);
    }

    // Verify cursor persisted in PostgreSQL.
    const s1Cursor = await prisma.allocationCursor.findFirst({
      where: { service: { code: "SERVICE_1" } },
    });
    expect(s1Cursor).not.toBeNull();
    expect(s1Cursor!.lastIndex).toBe(2); // 30 * 2 = 60 selections over pool of 3 -> ends at index 2.
  });

  it("4. enforces monthly quota of 10, marks overflow & inactive-mandatory leads PENDING_ALLOCATION, and retries cleanly", async () => {
    // 10 leads for SERVICE_1 exhaust Provider 1's quota (10/10).
    for (let i = 0; i < 10; i++) {
      const r = await createAndAllocateLead({
        customerName: `Quota #${i}`,
        mobile: `9300000${String(i).padStart(3, "0")}`,
        city: "Jaipur",
        serviceId: "SERVICE_1",
        description: `Exhausting Provider 1 monthly quota lead #${i}.`,
      });
      expect(r.status).toBe(LeadStatus.ALLOCATED);
    }

    // 11th lead MUST be saved as PENDING_ALLOCATION with reason mentioning Provider 1.
    const overflow = await createAndAllocateLead({
      customerName: "Overflow Lead",
      mobile: "9300000999",
      city: "Jaipur",
      serviceId: "SERVICE_1",
      description: "Should become pending allocation due to quota.",
    });
    expect(overflow.status).toBe(LeadStatus.PENDING_ALLOCATION);
    expect(overflow.pendingReason).toMatch(/Provider 1/i);
    expect(overflow.pendingReason).toMatch(/quota/i);
    expect(overflow.assignedProviders).toHaveLength(0);

    // Inactive mandatory provider (Provider 5 for SERVICE_2) -> PENDING_ALLOCATION.
    await prisma.provider.update({
      where: { code: "PROVIDER_5" },
      data: { active: false },
    });
    const inactiveLead = await createAndAllocateLead({
      customerName: "Inactive Mandatory",
      mobile: "9300000888",
      city: "Mumbai",
      serviceId: "SERVICE_2",
      description: "Should be pending while Provider 5 is inactive.",
    });
    expect(inactiveLead.status).toBe(LeadStatus.PENDING_ALLOCATION);
    expect(inactiveLead.pendingReason).toMatch(/Provider 5/i);
    expect(inactiveLead.pendingReason).toMatch(/inactive/i);

    // No provider exceeds 10.
    const providers = await prisma.provider.findMany();
    for (const p of providers) {
      expect(p.leadsReceived).toBeLessThanOrEqual(10);
    }

    // Restore Provider 1 quota & Provider 5 active, then retry pending allocations.
    await prisma.provider.update({
      where: { code: "PROVIDER_1" },
      data: { leadsReceived: 0, monthlyQuota: 10 },
    });
    await prisma.provider.update({
      where: { code: "PROVIDER_5" },
      data: { active: true },
    });

    const retry = await retryPendingAllocations();
    expect(retry.checked).toBe(2);
    expect(retry.allocated).toBe(2);
    expect(retry.stillPending).toBe(0);
  });

  it("5. handles 20 simultaneous leads with zero duplicates, zero overflow, and zero partial allocations", async () => {
    const services = ["SERVICE_1", "SERVICE_2", "SERVICE_3"];
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        createAndAllocateLead({
          customerName: `Burst User ${i}`,
          mobile: `9400000${String(i).padStart(3, "0")}`,
          city: "Bengaluru",
          serviceId: services[i % services.length],
          description: `Simultaneous 20-lead burst stress test #${i}.`,
        })
      )
    );

    expect(results).toHaveLength(20);

    const leads = await prisma.lead.findMany({
      include: { assignments: { include: { provider: true } } },
    });
    expect(leads).toHaveLength(20);

    for (const lead of leads) {
      if (lead.status === LeadStatus.ALLOCATED) {
        // Exactly 3 distinct providers, no partial allocation.
        expect(lead.assignments).toHaveLength(3);
        const ids = new Set(lead.assignments.map((a) => a.providerId));
        expect(ids.size).toBe(3);
        expect(lead.pendingReason).toBeNull();
      } else {
        // Pending lead has 0 assignments and a clear reason.
        expect(lead.status).toBe(LeadStatus.PENDING_ALLOCATION);
        expect(lead.assignments).toHaveLength(0);
        expect(lead.pendingReason).toBeTruthy();
      }
    }

    const providers = await prisma.provider.findMany({
      include: { _count: { select: { leadAssignments: true } } },
    });
    for (const p of providers) {
      expect(p.leadsReceived).toBeLessThanOrEqual(p.monthlyQuota);
      expect(p.leadsReceived).toBe(p._count.leadAssignments);
    }
  });

  it("6. verifies webhook HMAC signature, idempotency (no double reset), and failed payment handling", async () => {
    const p1 = await prisma.provider.update({
      where: { code: "PROVIDER_1" },
      data: {
        leadsReceived: 10,
        monthlyQuota: 10,
        subscriptionStatus: SubscriptionStatus.INACTIVE,
      },
    });

    const payment = await prisma.payment.create({
      data: {
        providerId: p1.id,
        amount: 99900,
        currency: "INR",
        status: PaymentStatus.PENDING,
      },
    });

    // Invalid signature -> 401 and provider unchanged.
    const badBody = JSON.stringify({
      eventId: "evt_valid_later",
      paymentId: payment.id,
      amount: 99900,
    });
    const invalidRes = await processPaymentWebhook({
      rawBody: badBody,
      signatureHeader: "f".repeat(64),
      expectedKind: "PAYMENT_SUCCESS",
    });
    expect(invalidRes.httpStatus).toBe(401);
    const afterInvalid = await prisma.provider.findUniqueOrThrow({ where: { id: p1.id } });
    expect(afterInvalid.leadsReceived).toBe(10);
    expect(afterInvalid.subscriptionStatus).toBe(SubscriptionStatus.INACTIVE);

    // Valid payment_success with the SAME eventId must NOT be poisoned by earlier invalid call!
    const validSig = computeWebhookSignature(badBody);
    const successRes = await processPaymentWebhook({
      rawBody: badBody,
      signatureHeader: validSig,
      expectedKind: "PAYMENT_SUCCESS",
    });
    expect(successRes.httpStatus).toBe(200);
    expect(successRes.body.processed).toBe(true);

    const afterSuccess = await prisma.provider.findUniqueOrThrow({ where: { id: p1.id } });
    expect(afterSuccess.subscriptionStatus).toBe(SubscriptionStatus.ACTIVE);
    expect(afterSuccess.monthlyQuota).toBe(10);
    expect(afterSuccess.leadsReceived).toBe(0);

    // Consume 3 leads, then replay the exact duplicate webhook (and simultaneously too!).
    await prisma.provider.update({
      where: { id: p1.id },
      data: { leadsReceived: 3 },
    });
    const [dup1, dup2] = await Promise.all([
      processPaymentWebhook({
        rawBody: badBody,
        signatureHeader: validSig,
        expectedKind: "PAYMENT_SUCCESS",
      }),
      processPaymentWebhook({
        rawBody: badBody,
        signatureHeader: validSig,
        expectedKind: "PAYMENT_SUCCESS",
      }),
    ]);
    expect(dup1.httpStatus).toBe(200);
    expect(dup1.body.duplicate).toBe(true);
    expect(dup2.httpStatus).toBe(200);
    expect(dup2.body.duplicate).toBe(true);

    // Quota MUST still be 3 (NOT reset back to 0!).
    const afterDup = await prisma.provider.findUniqueOrThrow({ where: { id: p1.id } });
    expect(afterDup.leadsReceived).toBe(3);

    // Failed payment webhook: creates FAILED payment, leaves subscription & quota unchanged.
    const p2 = await prisma.provider.update({
      where: { code: "PROVIDER_2" },
      data: {
        leadsReceived: 8,
        subscriptionStatus: SubscriptionStatus.INACTIVE,
      },
    });
    const failedPayment = await prisma.payment.create({
      data: {
        providerId: p2.id,
        amount: 99900,
        currency: "INR",
        status: PaymentStatus.PENDING,
      },
    });
    const failBody = JSON.stringify({
      eventId: `evt_fail_${crypto.randomBytes(4).toString("hex")}`,
      paymentId: failedPayment.id,
      reason: "Card declined",
    });
    const failRes = await processPaymentWebhook({
      rawBody: failBody,
      signatureHeader: computeWebhookSignature(failBody),
      expectedKind: "PAYMENT_FAILED",
    });
    expect(failRes.httpStatus).toBe(200);
    const updatedFailPayment = await prisma.payment.findUniqueOrThrow({
      where: { id: failedPayment.id },
    });
    expect(updatedFailPayment.status).toBe(PaymentStatus.FAILED);
    const afterFailP2 = await prisma.provider.findUniqueOrThrow({ where: { id: p2.id } });
    expect(afterFailP2.subscriptionStatus).toBe(SubscriptionStatus.INACTIVE);
    expect(afterFailP2.leadsReceived).toBe(8);
  });

  it("7. streams SSE update events on lead creation and recovers failed notifications without duplicate assignments", async () => {
    const controller = new AbortController();
    const req = new Request("http://localhost:3000/api/events", {
      signal: controller.signal,
    });
    const sseRes = await eventsGet(req);
    expect(sseRes.headers.get("content-type")).toContain("text/event-stream");

    const reader = sseRes.body!.getReader();
    const decoder = new TextDecoder();

    // First chunk should be the connected event.
    const firstChunk = await reader.read();
    const firstText = decoder.decode(firstChunk.value);
    expect(firstText).toContain("event: connected");

    // Create lead with simulated notification failure.
    const leadRes = await createAndAllocateLead({
      customerName: "SSE Test Lead",
      mobile: "9555555555",
      city: "Pune",
      serviceId: "SERVICE_1",
      description: "Testing live SSE updates and notification recovery.",
      simulateNotificationFailure: true,
    });
    expect(leadRes.status).toBe(LeadStatus.ALLOCATED);
    expect(leadRes.notifications.every((n) => n.status === NotificationStatus.FAILED)).toBe(true);

    // Next SSE chunk should contain an update event pushed without polling/refresh!
    const nextChunk = await Promise.race([
      reader.read(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("Timed out waiting for SSE update")), 5000)
      ),
    ]);
    const nextText = decoder.decode(nextChunk.value);
    expect(nextText).toContain("event: update");

    controller.abort();
    await reader.cancel().catch(() => {});

    // Verify retry sends notifications WITHOUT duplicating LeadAssignments!
    const assignmentsBefore = await prisma.leadAssignment.count({
      where: { leadId: leadRes.leadId },
    });
    expect(assignmentsBefore).toBe(3);

    const retryRes = await retryFailedNotifications();
    expect(retryRes.attempted).toBe(3);
    expect(retryRes.sent).toBe(3);
    expect(retryRes.failed).toBe(0);

    const assignmentsAfter = await prisma.leadAssignment.count({
      where: { leadId: leadRes.leadId },
    });
    expect(assignmentsAfter).toBe(3);
  });
});
