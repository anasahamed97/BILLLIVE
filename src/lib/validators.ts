import { z } from "zod";

export const loginSchema = z.object({
  email: z.string().trim().email("Enter a valid hospital email address."),
  password: z.string().min(6, "Password must be at least 6 characters."),
});

export const emailOtpRequestSchema = z.object({
  email: z.string().trim().email("Enter a valid registered email address."),
  qrToken: z.string().trim().optional(),
});

export const emailOtpVerifySchema = z.object({
  email: z.string().trim().email("Enter a valid registered email address."),
  otp: z.string().trim().regex(/^\d{8}$/, "Enter the 8-digit verification code."),
  qrToken: z.string().trim().optional(),
});

export const postChargeSchema = z.object({
  admission_id: z.string().uuid("Select a valid admission."),
  service_id: z.string().uuid("Select a service from the hospital catalogue."),
  quantity: z.coerce.number().int().min(1, "Quantity must be at least 1.").max(100, "Max quantity per line is 100."),
  notes: z.string().trim().max(300, "Notes must be 300 characters or fewer.").optional().default(""),
  idempotency_key: z.string().trim().min(8, "Missing idempotency key."),
  estimate_id: z.string().uuid().optional().nullable(),
});

export const postReversalSchema = z.object({
  original_event_id: z.string().uuid("Invalid original charge."),
  reason: z.string().trim().min(5, "Reason must be at least 5 characters.").max(500),
  idempotency_key: z.string().trim().min(8),
});

export const postAdjustmentSchema = z.object({
  original_event_id: z.string().uuid("Invalid original charge."),
  adjustment_amount_rupees: z
    .string()
    .trim()
    .regex(/^-?\d+(\.\d{1,2})?$/, "Enter a valid adjustment amount (e.g. -500 or 250.50)."),
  reason: z.string().trim().min(5, "Reason must be at least 5 characters.").max(500),
  idempotency_key: z.string().trim().min(8),
});

export const recordDepositSchema = z.object({
  admission_id: z.string().uuid(),
  amount_rupees: z
    .string()
    .trim()
    .regex(/^\d+(\.\d{1,2})?$/, "Enter a positive deposit amount."),
  note: z.string().trim().max(250).optional().default(""),
  idempotency_key: z.string().trim().min(8),
});

export const recordRefundSchema = z.object({
  admission_id: z.string().uuid(),
  amount_rupees: z
    .string()
    .trim()
    .regex(/^\d+(\.\d{1,2})?$/, "Enter a positive refund amount."),
  reason: z.string().trim().min(5, "Reason must be at least 5 characters.").max(500),
  idempotency_key: z.string().trim().min(8),
});

export const queryTypeEnum = z.enum([
  "unrecognized_service",
  "incorrect_quantity",
  "incorrect_amount",
  "possible_duplicate",
  "need_explanation",
  "other",
]);

export const QUERY_TYPE_LABELS: Record<z.infer<typeof queryTypeEnum>, string> = {
  unrecognized_service: "I don't recognize this service",
  incorrect_quantity: "The quantity appears incorrect",
  incorrect_amount: "The amount seems incorrect",
  possible_duplicate: "This may be a duplicate charge",
  need_explanation: "I need an explanation",
  other: "Other",
};

export const createQuerySchema = z.object({
  admission_id: z.string().uuid(),
  billing_event_id: z.string().uuid(),
  query_type: queryTypeEnum,
  description: z.string().trim().max(1000).optional().default(""),
});

export const respondQuerySchema = z.object({
  query_id: z.string().uuid(),
  message: z.string().trim().min(2, "Enter a response message.").max(1000),
  status: z.enum(["open", "under_review", "responded", "resolved", "closed"]).optional(),
  resolution_note: z.string().trim().max(500).optional(),
});

export const createEstimateSchema = z.object({
  admission_id: z.string().uuid(),
  department_id: z.string().uuid(),
  service_id: z.string().uuid().optional().nullable(),
  procedure_name: z.string().trim().min(3, "Procedure name is required.").max(150),
  estimated_amount_rupees: z
    .string()
    .trim()
    .regex(/^\d+(\.\d{1,2})?$/, "Enter a positive estimated amount."),
  staff_explanation: z.string().trim().max(1000).optional().default(""),
  validity_hours: z.coerce.number().int().min(1).max(720).default(48),
  breakdown: z
    .array(
      z.object({
        label: z.string().trim().min(1),
        amount_paise: z.number().int().min(0),
      })
    )
    .optional()
    .default([]),
});

export const respondEstimateSchema = z.object({
  estimate_id: z.string().uuid(),
  acknowledgement_status: z.enum(["acknowledged", "clarification_requested", "declined"]),
  clarification_message: z.string().trim().max(500).optional().default(""),
});

export const emergencyOverrideSchema = z.object({
  estimate_id: z.string().uuid(),
  reason: z.string().trim().min(10, "Provide a clinical/operational reason (min 10 characters).").max(600),
});

export const createStaffSchema = z.object({
  full_name: z.string().trim().min(2).max(120),
  email: z.string().trim().email(),
  password: z.string().min(8, "Initial password must be at least 8 characters."),
  role: z.enum(["staff", "billing", "admin"]),
  department_id: z.string().uuid().optional().nullable(),
});

export const createServiceSchema = z.object({
  department_id: z.string().uuid(),
  code: z.string().trim().min(2).max(30),
  service_name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(300).optional().default(""),
  category: z.string().trim().min(2).max(60),
  price_rupees: z.string().trim().regex(/^\d+(\.\d{1,2})?$/),
  requires_approval: z.boolean().default(false),
});

export const registerPatientSchema = z.object({
  display_name: z.string().trim().min(2).max(120),
  email: z.string().trim().email("Enter a valid patient email address."),
  phone: z.string().trim().regex(/^\+?[0-9]{10,14}$/, "Enter a valid mobile number (e.g. +919820011009)."),
  department_id: z.string().uuid(),
  ward_label: z.string().trim().min(2).max(80).default("General Ward"),
  initial_deposit_rupees: z.string().trim().regex(/^\d+(\.\d{1,2})?$/).default("0"),
});

export function normalizePhoneE164(phone: string): string {
  const digits = phone.replace(/[^\d+]/g, "");
  if (digits.startsWith("+")) return digits;
  if (digits.length === 10) return `+91${digits}`;
  return `+${digits}`;
}
