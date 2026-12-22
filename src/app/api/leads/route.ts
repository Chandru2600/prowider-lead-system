import { NextRequest, NextResponse } from "next/server";
import {
  createAndAllocateLead,
  DuplicateLeadError,
  ServiceNotFoundError,
} from "@/lib/allocator";
import { createLeadSchema, formatZodErrors } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { error: "Request body must be valid JSON." },
      { status: 400 }
    );
  }

  const parsed = createLeadSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Validation failed. Please check the highlighted fields.",
        fields: formatZodErrors(parsed.error),
      },
      { status: 400 }
    );
  }

  try {
    const result = await createAndAllocateLead(parsed.data);
    return NextResponse.json(
      {
        message:
          result.status === "ALLOCATED"
            ? `Enquiry submitted and assigned to ${result.assignedProviders.map((p) => p.name).join(", ")}.`
            : `Enquiry saved as pending allocation: ${result.pendingReason}`,
        ...result,
      },
      { status: 201 }
    );
  } catch (err) {
    if (err instanceof DuplicateLeadError) {
      return NextResponse.json({ error: err.message }, { status: 409 });
    }
    if (err instanceof ServiceNotFoundError) {
      return NextResponse.json({ error: err.message }, { status: 404 });
    }
    console.error("POST /api/leads failed:", err);
    return NextResponse.json(
      { error: "Could not process your enquiry right now. Please try again." },
      { status: 500 }
    );
  }
}
