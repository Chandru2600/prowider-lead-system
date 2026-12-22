import { NextRequest, NextResponse } from "next/server";
import { WEBHOOK_SIGNATURE_HEADER } from "@/lib/crypto";
import { processPaymentWebhook } from "@/lib/webhooks";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const rawBody = await req.text();
    const signatureHeader = req.headers.get(WEBHOOK_SIGNATURE_HEADER);
    const result = await processPaymentWebhook({
      rawBody,
      signatureHeader,
      expectedKind: "PAYMENT_SUCCESS",
    });
    return NextResponse.json(result.body, { status: result.httpStatus });
  } catch (err) {
    console.error("POST /api/webhook/payment-success failed:", err);
    return NextResponse.json(
      { error: "Webhook processing error." },
      { status: 500 }
    );
  }
}
