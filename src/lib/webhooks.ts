import {
  PaymentStatus,
  Prisma,
  SubscriptionStatus,
  WebhookProcessingStatus,
} from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  acquireAllocationLock,
  getPrismaErrorCode,
  withSerializableRetry,
} from "@/lib/allocator";
import { verifyWebhookSignature } from "@/lib/crypto";
import { publishDashboardUpdate } from "@/lib/events";
import { formatZodErrors, webhookPayloadSchema } from "@/lib/validation";

export type WebhookKind = "PAYMENT_SUCCESS" | "PAYMENT_FAILED";

export interface WebhookProcessResult {
  httpStatus: number;
  body: Record<string, unknown>;
}

function extractRawEventId(rawBody: string): string | null {
  try {
    const parsed = JSON.parse(rawBody) as { eventId?: unknown };
    return typeof parsed?.eventId === "string" ? parsed.eventId.slice(0, 120) : null;
  } catch {
    return null;
  }
}

function safeJsonParse(rawBody: string): unknown {
  try {
    return JSON.parse(rawBody);
  } catch {
    return { raw: rawBody.slice(0, 1000) };
  }
}

export async function processPaymentWebhook(params: {
  rawBody: string;
  signatureHeader: string | null | undefined;
  expectedKind: WebhookKind;
}): Promise<WebhookProcessResult> {
  const { rawBody, signatureHeader, expectedKind } = params;
  const rawEventId = extractRawEventId(rawBody);
  const rawJson = safeJsonParse(rawBody) as Prisma.InputJsonValue;

  // 1. Validate HMAC-SHA256 signature with timingSafeEqual.
  let signatureValid = false;
  try {
    signatureValid = verifyWebhookSignature(rawBody, signatureHeader);
  } catch (err) {
    console.error("Webhook secret configuration error:", err);
    return {
      httpStatus: 500,
      body: { error: "Webhook verification is not configured on the server." },
    };
  }

  if (!signatureValid) {
    // Store eventId=null so attackers cannot poison a future legitimate eventId.
    await prisma.webhookEvent.create({
      data: {
        eventId: null,
        rawEventId,
        eventType: expectedKind,
        signatureValid: false,
        processingStatus: WebhookProcessingStatus.REJECTED_SIGNATURE,
        httpStatus: 401,
        errorMessage: "Invalid or missing x-webhook-signature header.",
        payload: rawJson,
      },
    });
    publishDashboardUpdate("webhook_rejected");
    return {
      httpStatus: 401,
      body: { error: "Invalid webhook signature." },
    };
  }

  // 2. Validate payload structure.
  const parsedJson = safeJsonParse(rawBody);
  const validation = webhookPayloadSchema.safeParse(parsedJson);
  if (!validation.success) {
    await prisma.webhookEvent.create({
      data: {
        eventId: null,
        rawEventId,
        eventType: expectedKind,
        signatureValid: true,
        processingStatus: WebhookProcessingStatus.FAILED,
        httpStatus: 400,
        errorMessage: "Invalid webhook payload schema.",
        payload: rawJson,
      },
    });
    return {
      httpStatus: 400,
      body: {
        error: "Invalid webhook payload.",
        fields: formatZodErrors(validation.error),
      },
    };
  }

  const payload = validation.data;

  // 3. Process idempotently inside a Serializable transaction with lock.
  try {
    const result = await withSerializableRetry(async (tx): Promise<WebhookProcessResult> => {
      await acquireAllocationLock(tx);

      const [existingWebhook, existingPaymentEvent] = await Promise.all([
        tx.webhookEvent.findUnique({ where: { eventId: payload.eventId } }),
        tx.paymentEvent.findUnique({ where: { eventId: payload.eventId } }),
      ]);

      if (existingWebhook || existingPaymentEvent) {
        return {
          httpStatus: 200,
          body: {
            status: "already-processed",
            duplicate: true,
            processed: false,
            eventId: payload.eventId,
            message: "Duplicate webhook ignored; state was already processed once.",
          },
        };
      }

      const payment = await tx.payment.findUnique({
        where: { id: payload.paymentId },
        include: { provider: true },
      });

      if (!payment) {
        await tx.webhookEvent.create({
          data: {
            eventId: payload.eventId,
            rawEventId: payload.eventId,
            eventType: expectedKind,
            signatureValid: true,
            processingStatus: WebhookProcessingStatus.FAILED,
            httpStatus: 404,
            errorMessage: `Payment ${payload.paymentId} not found.`,
            payload: payload as unknown as Prisma.InputJsonValue,
            processedAt: new Date(),
          },
        });
        return {
          httpStatus: 404,
          body: { error: `Payment ${payload.paymentId} not found.` },
        };
      }

      if (expectedKind === "PAYMENT_SUCCESS") {
        // Prevent double quota reset even if a second distinct eventId references
        // a payment that already succeeded.
        if (payment.status === PaymentStatus.SUCCESS) {
          await tx.paymentEvent.create({
            data: {
              eventId: payload.eventId,
              paymentId: payment.id,
              eventType: "PAYMENT_SUCCESS_ALREADY_SETTLED",
              payload: payload as unknown as Prisma.InputJsonValue,
            },
          });
          await tx.webhookEvent.create({
            data: {
              eventId: payload.eventId,
              rawEventId: payload.eventId,
              eventType: expectedKind,
              signatureValid: true,
              processingStatus: WebhookProcessingStatus.DUPLICATE,
              httpStatus: 200,
              errorMessage: "Payment was already marked SUCCESS; quota not reset again.",
              payload: payload as unknown as Prisma.InputJsonValue,
              processedAt: new Date(),
            },
          });
          return {
            httpStatus: 200,
            body: {
              status: "already-processed",
              duplicate: true,
              processed: false,
              eventId: payload.eventId,
              paymentId: payment.id,
              message: "Payment already settled; quota was not reset again.",
            },
          };
        }

        await tx.payment.update({
          where: { id: payment.id },
          data: { status: PaymentStatus.SUCCESS, failureReason: null },
        });

        const updatedProvider = await tx.provider.update({
          where: { id: payment.providerId },
          data: {
            subscriptionStatus: SubscriptionStatus.ACTIVE,
            active: true,
            monthlyQuota: 10,
            leadsReceived: 0,
            quotaPeriodStart: new Date(),
          },
        });

        await tx.paymentEvent.create({
          data: {
            eventId: payload.eventId,
            paymentId: payment.id,
            eventType: "PAYMENT_SUCCESS",
            payload: payload as unknown as Prisma.InputJsonValue,
          },
        });

        await tx.webhookEvent.create({
          data: {
            eventId: payload.eventId,
            rawEventId: payload.eventId,
            eventType: "PAYMENT_SUCCESS",
            signatureValid: true,
            processingStatus: WebhookProcessingStatus.PROCESSED,
            httpStatus: 200,
            payload: payload as unknown as Prisma.InputJsonValue,
            processedAt: new Date(),
          },
        });

        return {
          httpStatus: 200,
          body: {
            status: "processed",
            duplicate: false,
            processed: true,
            eventId: payload.eventId,
            paymentId: payment.id,
            provider: {
              id: updatedProvider.id,
              name: updatedProvider.name,
              subscriptionStatus: updatedProvider.subscriptionStatus,
              monthlyQuota: updatedProvider.monthlyQuota,
              leadsReceived: updatedProvider.leadsReceived,
              remainingQuota: updatedProvider.monthlyQuota - updatedProvider.leadsReceived,
            },
          },
        };
      }

      // PAYMENT_FAILED: Never regress an already-SUCCESS payment, never alter quota/subscription.
      const failureReason = payload.reason ?? "Payment declined by gateway.";
      if (payment.status !== PaymentStatus.SUCCESS) {
        await tx.payment.update({
          where: { id: payment.id },
          data: { status: PaymentStatus.FAILED, failureReason },
        });
      }

      await tx.paymentEvent.create({
        data: {
          eventId: payload.eventId,
          paymentId: payment.id,
          eventType:
            payment.status === PaymentStatus.SUCCESS
              ? "PAYMENT_FAILED_IGNORED_ALREADY_SETTLED"
              : "PAYMENT_FAILED",
          payload: payload as unknown as Prisma.InputJsonValue,
        },
      });

      await tx.webhookEvent.create({
        data: {
          eventId: payload.eventId,
          rawEventId: payload.eventId,
          eventType: "PAYMENT_FAILED",
          signatureValid: true,
          processingStatus: WebhookProcessingStatus.PROCESSED,
          httpStatus: 200,
          errorMessage:
            payment.status === PaymentStatus.SUCCESS
              ? "Payment already succeeded; failure event recorded without regression."
              : failureReason,
          payload: payload as unknown as Prisma.InputJsonValue,
          processedAt: new Date(),
        },
      });

      return {
        httpStatus: 200,
        body: {
          status: "processed",
          duplicate: false,
          processed: true,
          eventId: payload.eventId,
          paymentId: payment.id,
          paymentStatus:
            payment.status === PaymentStatus.SUCCESS
              ? PaymentStatus.SUCCESS
              : PaymentStatus.FAILED,
          message:
            payment.status === PaymentStatus.SUCCESS
              ? "Payment was already SUCCESS; failure event logged without changing subscription."
              : "Payment marked FAILED; provider subscription and quota unchanged.",
        },
      };
    });

    publishDashboardUpdate(`webhook_${expectedKind.toLowerCase()}`);
    return result;
  } catch (err) {
    if (getPrismaErrorCode(err) === "P2002") {
      return {
        httpStatus: 200,
        body: {
          status: "already-processed",
          duplicate: true,
          processed: false,
          eventId: payload.eventId,
          message: "Concurrent duplicate webhook ignored.",
        },
      };
    }
    throw err;
  }
}
