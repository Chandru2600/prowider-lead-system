import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { requireTestToolsAuth } from "@/lib/auth";
import { createAndAllocateLead, DuplicateLeadError } from "@/lib/allocator";
import { prisma } from "@/lib/prisma";
import { formatZodErrors, generateLeadsSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SAMPLE_NAMES = [
  "Aarav Sharma",
  "Priya Nair",
  "Rohan Verma",
  "Sneha Patel",
  "Vikram Reddy",
  "Ananya Iyer",
  "Karan Mehta",
  "Divya Menon",
  "Siddharth Rao",
  "Neha Kulkarni",
];

const SAMPLE_CITIES = [
  "Bengaluru",
  "Mumbai",
  "Hyderabad",
  "Pune",
  "Chennai",
  "Delhi",
  "Jaipur",
  "Kochi",
];

function makeUniqueMobile(index: number): string {
  // Always 10 digits starting with 9, combining timestamp tail + crypto random + index.
  const rand = crypto.randomInt(0, 100000).toString().padStart(5, "0");
  const tail = String((Date.now() + index * 17) % 10000).padStart(4, "0");
  return `9${rand}${tail}`;
}

export async function POST(req: NextRequest) {
  const authErr = await requireTestToolsAuth();
  if (authErr) return authErr;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = generateLeadsSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed.", fields: formatZodErrors(parsed.error) },
      { status: 400 }
    );
  }

  try {
    const services = await prisma.service.findMany({
      orderBy: { code: "asc" },
      select: { id: true, code: true, name: true },
    });

    if (services.length === 0) {
      return NextResponse.json(
        { error: "No services found. Please seed the database first." },
        { status: 400 }
      );
    }

    const { count, serviceCode, simulateNotificationFailure } = parsed.data;
    const serviceByCode = new Map(services.map((s) => [s.code, s]));

    const payloads = Array.from({ length: count }, (_, idx) => {
      const targetService =
        serviceCode === "MIXED"
          ? services[idx % services.length]
          : serviceByCode.get(serviceCode) ?? services[0];
      const name = SAMPLE_NAMES[idx % SAMPLE_NAMES.length];
      const city = SAMPLE_CITIES[idx % SAMPLE_CITIES.length];
      const mobile = makeUniqueMobile(idx);

      return {
        customerName: `${name} (Test #${idx + 1})`,
        mobile,
        city,
        serviceId: targetService.id,
        description: `Automated concurrency test enquiry #${idx + 1} for ${targetService.name} in ${city}.`,
        simulateNotificationFailure,
      };
    });

    const start = Date.now();
    const settled = await Promise.allSettled(
      payloads.map((p) => createAndAllocateLead(p))
    );
    const durationMs = Date.now() - start;

    let allocated = 0;
    let pending = 0;
    let duplicates = 0;
    let errors = 0;

    const details = settled.map((item, idx) => {
      if (item.status === "fulfilled") {
        const res = item.value;
        if (res.status === "ALLOCATED") allocated += 1;
        else pending += 1;
        return {
          index: idx + 1,
          leadId: res.leadId,
          mobile: payloads[idx].mobile,
          service: res.serviceName,
          status: res.status,
          providers: res.assignedProviders.map((p) => p.name),
          pendingReason: res.pendingReason,
          notificationsFailed: res.notifications.filter((n) => n.status === "FAILED").length,
        };
      }
      if (item.reason instanceof DuplicateLeadError) {
        duplicates += 1;
        return {
          index: idx + 1,
          mobile: payloads[idx].mobile,
          status: "DUPLICATE_REJECTED",
          error: item.reason.message,
        };
      }
      errors += 1;
      console.error(`generate-leads item #${idx + 1} failed:`, item.reason);
      return {
        index: idx + 1,
        mobile: payloads[idx].mobile,
        status: "ERROR",
        error: "Unexpected error during allocation.",
      };
    });

    return NextResponse.json({
      requested: count,
      allocated,
      pending,
      duplicates,
      errors,
      durationMs,
      serviceMode: serviceCode,
      details,
    });
  } catch (err) {
    console.error("POST /api/test/generate-leads failed:", err);
    return NextResponse.json(
      { error: "Failed to generate test leads." },
      { status: 500 }
    );
  }
}
