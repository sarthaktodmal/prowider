import { z } from "zod";

export function normalizeMobile(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) {
    return digits.slice(2);
  }
  return digits;
}

export const leadInputSchema = z.object({
  customerName: z
    .string()
    .trim()
    .min(2, "Customer name must be at least 2 characters.")
    .max(100, "Customer name must be 100 characters or fewer."),
  mobileNumber: z
    .string()
    .trim()
    .transform(normalizeMobile)
    .refine((value) => /^\d{10}$/.test(value), {
      message: "Enter a valid 10-digit mobile number.",
    }),
  city: z
    .string()
    .trim()
    .min(2, "City must be at least 2 characters.")
    .max(100, "City must be 100 characters or fewer."),
  serviceCode: z.enum(["service_1", "service_2", "service_3"], {
    errorMap: () => ({ message: "Please select a service type." }),
  }),
  description: z
    .string()
    .trim()
    .min(5, "Description must be at least 5 characters.")
    .max(1000, "Description must be 1000 characters or fewer."),
});

export const subscribeInputSchema = z.object({
  providerId: z.coerce.number().int().positive("Select a valid provider."),
});

export const webhookPayloadSchema = z.object({
  eventId: z.string().trim().min(1, "eventId is required."),
  orderId: z.string().trim().min(1, "orderId is required."),
  eventType: z.enum(["payment.succeeded", "payment.failed"]),
  amount: z.number().int().positive().optional(),
  currency: z.string().trim().min(3).max(6).optional(),
  timestamp: z.string().optional(),
});
