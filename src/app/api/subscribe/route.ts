import { NextRequest, NextResponse } from "next/server";
import { PaymentStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { publishDashboardUpdate } from "@/lib/events";
import { formatZodErrors, subscribeSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DEFAULT_SUBSCRIPTION_AMOUNT = 99900; // INR 999.00 in paise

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

  const parsed = subscribeSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed.", fields: formatZodErrors(parsed.error) },
      { status: 400 }
    );
  }

  try {
    const provider = await prisma.provider.findFirst({
      where: {
        OR: [{ id: parsed.data.providerId }, { code: parsed.data.providerId }],
      },
      select: { id: true, code: true, name: true, subscriptionStatus: true },
    });

    if (!provider) {
      return NextResponse.json({ error: "Provider not found." }, { status: 404 });
    }

    // IMPORTANT: Never activate subscription or reset quota here.
    // Activation only happens after a verified HMAC webhook confirms success.
    const payment = await prisma.payment.create({
      data: {
        providerId: provider.id,
        amount: DEFAULT_SUBSCRIPTION_AMOUNT,
        currency: "INR",
        status: PaymentStatus.PENDING,
      },
    });

    publishDashboardUpdate("payment_initiated");

    return NextResponse.json(
      {
        paymentId: payment.id,
        providerId: provider.id,
        providerName: provider.name,
        amount: payment.amount,
        currency: payment.currency,
        status: payment.status,
        subscriptionStatus: provider.subscriptionStatus,
        message:
          "Pending payment record created. Subscription remains unchanged until confirmed by signed payment webhook.",
      },
      { status: 201 }
    );
  } catch (err) {
    console.error("POST /api/subscribe failed:", err);
    return NextResponse.json(
      { error: "Could not initiate subscription payment." },
      { status: 500 }
    );
  }
}
