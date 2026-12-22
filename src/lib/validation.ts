import { z } from "zod";

export const createLeadSchema = z.object({
  customerName: z
    .string()
    .trim()
    .min(2, "Customer name must be at least 2 characters.")
    .max(100, "Customer name must be under 100 characters."),
  mobile: z
    .string()
    .trim()
    .regex(/^\d{10}$/, "Mobile number must be exactly 10 digits."),
  city: z
    .string()
    .trim()
    .min(2, "City must be at least 2 characters.")
    .max(80, "City must be under 80 characters."),
  serviceId: z.string().trim().min(1, "Please select a service."),
  description: z
    .string()
    .trim()
    .min(10, "Please describe your requirement (at least 10 characters).")
    .max(1000, "Description must be under 1000 characters."),
  simulateNotificationFailure: z.boolean().optional(),
});

export type CreateLeadInput = z.infer<typeof createLeadSchema>;

export const subscribeSchema = z.object({
  providerId: z.string().trim().min(1, "providerId is required."),
});

export const webhookPayloadSchema = z.object({
  eventId: z
    .string()
    .trim()
    .min(3, "eventId is required.")
    .max(120, "eventId is too long."),
  paymentId: z.string().trim().min(1, "paymentId is required."),
  amount: z.number().int().positive().optional(),
  currency: z.string().trim().min(3).max(10).optional(),
  reason: z.string().trim().max(300).optional(),
  timestamp: z.string().optional(),
});

export type WebhookPayload = z.infer<typeof webhookPayloadSchema>;

export const generateLeadsSchema = z.object({
  count: z.number().int().min(1).max(20),
  serviceCode: z
    .enum(["SERVICE_1", "SERVICE_2", "SERVICE_3", "MIXED"])
    .optional()
    .default("MIXED"),
  simulateNotificationFailure: z.boolean().optional().default(false),
});

export const simulateWebhookSchema = z.object({
  action: z.enum([
    "payment_success",
    "payment_failure",
    "duplicate_webhook",
    "invalid_signature",
  ]),
  providerId: z.string().trim().min(1).optional(),
  paymentId: z.string().trim().min(1).optional(),
  eventId: z.string().trim().min(3).max(120).optional(),
  reason: z.string().trim().max(300).optional(),
});

export const testAuthSchema = z.object({
  password: z.string().min(1, "Password is required."),
});

export const toggleProviderSchema = z.object({
  providerId: z.string().trim().min(1),
  active: z.boolean(),
});

export function formatZodErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.join(".") || "form";
    if (!out[key]) out[key] = issue.message;
  }
  return out;
}
