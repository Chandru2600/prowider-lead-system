import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { PaymentStatus, WebhookProcessingStatus } from "@prisma/client";
import { requireTestToolsAuth } from "@/lib/auth";
import { computeWebhookSignature } from "@/lib/crypto";
import { prisma } from "@/lib/prisma";
import { processPaymentWebhook } from "@/lib/webhooks";
import { formatZodErrors, simulateWebhookSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const authErr = await requireTestToolsAuth();
  if (authErr) return authErr;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = simulateWebhookSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed.", fields: formatZodErrors(parsed.error) },
      { status: 400 }
    );
  }

  const { action, providerId, paymentId, eventId, reason } = parsed.data;

  try {
    const ensurePayment = async (
      allowOnlyPending = false
    ): Promise<{ id: string; providerId: string; amount: number; currency: string }> => {
      if (paymentId) {
        const found = await prisma.payment.findUnique({ where: { id: paymentId } });
        if (found && (!allowOnlyPending || found.status === PaymentStatus.PENDING)) {
          return found;
        }
      }
      const targetProvider = providerId
        ? await prisma.provider.findFirst({
            where: { OR: [{ id: providerId }, { code: providerId }] },
          })
        : await prisma.provider.findFirst({ orderBy: { code: "asc" } });
      if (!targetProvider) {
        throw new Error("No provider found to create test payment.");
      }
      return prisma.payment.create({
        data: {
          providerId: targetProvider.id,
          amount: 99900,
          currency: "INR",
          status: PaymentStatus.PENDING,
        },
      });
    };

    if (action === "payment_success") {
      const payment = await ensurePayment(true);
      const evtId = eventId ?? `evt_succ_${crypto.randomBytes(6).toString("hex")}`;
      const rawBody = JSON.stringify({
        eventId: evtId,
        paymentId: payment.id,
        amount: payment.amount,
        currency: payment.currency,
        timestamp: new Date().toISOString(),
      });
      const sig = computeWebhookSignature(rawBody);
      const outcome = await processPaymentWebhook({
        rawBody,
        signatureHeader: sig,
        expectedKind: "PAYMENT_SUCCESS",
      });
      return NextResponse.json({
        action,
        webhookHttpStatus: outcome.httpStatus,
        eventId: evtId,
        paymentId: payment.id,
        result: outcome.body,
      });
    }

    if (action === "payment_failure") {
      const payment = await ensurePayment();
      const evtId = eventId ?? `evt_fail_${crypto.randomBytes(6).toString("hex")}`;
      const rawBody = JSON.stringify({
        eventId: evtId,
        paymentId: payment.id,
        amount: payment.amount,
        currency: payment.currency,
        reason: reason ?? "Simulated card declined (insufficient funds).",
        timestamp: new Date().toISOString(),
      });
      const sig = computeWebhookSignature(rawBody);
      const outcome = await processPaymentWebhook({
        rawBody,
        signatureHeader: sig,
        expectedKind: "PAYMENT_FAILED",
      });
      return NextResponse.json({
        action,
        webhookHttpStatus: outcome.httpStatus,
        eventId: evtId,
        paymentId: payment.id,
        result: outcome.body,
      });
    }

    if (action === "duplicate_webhook") {
      let targetEventId = eventId;
      let targetPaymentId = paymentId;

      if (!targetEventId || !targetPaymentId) {
        const lastProcessed = await prisma.webhookEvent.findFirst({
          where: {
            processingStatus: WebhookProcessingStatus.PROCESSED,
            eventType: "PAYMENT_SUCCESS",
            eventId: { not: null },
          },
          orderBy: { receivedAt: "desc" },
        });
        if (!lastProcessed?.eventId) {
          return NextResponse.json(
            { error: "No previous processed payment-success webhook found. Run Simulate Success first." },
            { status: 400 }
          );
        }
        targetEventId = lastProcessed.eventId;
        const p = lastProcessed.payload as { paymentId?: string };
        targetPaymentId = p?.paymentId;
      }

      const rawBody = JSON.stringify({
        eventId: targetEventId,
        paymentId: targetPaymentId ?? "unknown",
        timestamp: new Date().toISOString(),
      });
      const sig = computeWebhookSignature(rawBody);
      const outcome = await processPaymentWebhook({
        rawBody,
        signatureHeader: sig,
        expectedKind: "PAYMENT_SUCCESS",
      });
      return NextResponse.json({
        action,
        webhookHttpStatus: outcome.httpStatus,
        eventId: targetEventId,
        paymentId: targetPaymentId,
        result: outcome.body,
      });
    }

    // invalid_signature
    const payment = await ensurePayment();
    const evtId = eventId ?? `evt_bad_${crypto.randomBytes(6).toString("hex")}`;
    const rawBody = JSON.stringify({
      eventId: evtId,
      paymentId: payment.id,
      amount: payment.amount,
      currency: payment.currency,
      timestamp: new Date().toISOString(),
    });
    const outcome = await processPaymentWebhook({
      rawBody,
      signatureHeader: "0".repeat(64),
      expectedKind: "PAYMENT_SUCCESS",
    });
    return NextResponse.json({
      action,
      webhookHttpStatus: outcome.httpStatus,
      eventId: evtId,
      paymentId: payment.id,
      result: outcome.body,
    });
  } catch (err) {
    console.error("POST /api/test/simulate-webhook failed:", err);
    return NextResponse.json(
      { error: "Failed to simulate webhook." },
      { status: 500 }
    );
  }
}
