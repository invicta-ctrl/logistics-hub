// Pure ES2022 shared printing policy and calculation rules (no DOM, D1, R2, Worker, or Node types).
import { STUDENT_ID_PATTERN } from "./catalog-policy";

export const PRINT_CATEGORIES = ["FULL_COLOR", "HALF_COLOR", "BW_XEROX"] as const;
export type PrintCategory = (typeof PRINT_CATEGORIES)[number];

/** Price per page in Philippine centavos (₱7, ₱5, ₱3). Server always derives rates from this table. */
export const PRINT_RATES_CENTAVOS: Record<PrintCategory, number> = {
  FULL_COLOR: 700,
  HALF_COLOR: 500,
  BW_XEROX: 300
};

export const PRINT_CATEGORY_LABELS: Record<PrintCategory, string> = {
  FULL_COLOR: "Full-coloured print",
  HALF_COLOR: "Half-coloured print",
  BW_XEROX: "Black-and-white / Xerox print"
};

export const PRINT_FULFILLMENT_STATUSES = ["PENDING", "PRINTING", "COMPLETED", "CANCELLED"] as const;
export type PrintFulfillmentStatus = (typeof PRINT_FULFILLMENT_STATUSES)[number];

export const PRINT_FULFILLMENT_LABELS: Record<PrintFulfillmentStatus, string> = {
  PENDING: "Waiting to print",
  PRINTING: "Printing",
  COMPLETED: "Completed",
  CANCELLED: "Cancelled"
};

export const PRINT_EMAIL_STATUSES = ["PENDING", "SENT", "FAILED"] as const;
export type PrintEmailStatus = (typeof PRINT_EMAIL_STATUSES)[number];

export const PRINT_EMAIL_LABELS: Record<PrintEmailStatus, string> = {
  PENDING: "Sending email",
  SENT: "Email sent",
  FAILED: "Delivery failed"
};

export const PRINT_USAGE_TYPES = ["PERSONAL", "USC"] as const;
export type PrintUsageType = (typeof PRINT_USAGE_TYPES)[number];

export const PRINT_PAYMENT_STATUSES = ["UNPAID", "PARTIALLY_PAID", "PAID", "NO_CHARGE"] as const;
export type PrintPaymentStatus = (typeof PRINT_PAYMENT_STATUSES)[number];

export const PRINT_PAYMENT_LABELS: Record<PrintPaymentStatus, string> = {
  UNPAID: "Unpaid",
  PARTIALLY_PAID: "Partially paid",
  PAID: "Paid",
  NO_CHARGE: "USC (no charge)"
};

export const MAX_PRINT_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_PRINT_PAGES = 500;
export const PRINT_DESTINATION_DEFAULT = "printing.hausc@gmail.com";

export const ALLOWED_PRINT_EXTENSIONS = [".pdf", ".docx", ".pptx", ".xlsx", ".png", ".jpg", ".jpeg", ".webp"] as const;
export const ALLOWED_PRINT_ACCEPT = ALLOWED_PRINT_EXTENSIONS.join(",");

export const ALLOWED_PRINT_MIMES = new Set<string>([
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "image/png",
  "image/jpeg",
  "image/webp"
]);

export const PRINT_STUDENT_ID_PATTERN = STUDENT_ID_PATTERN;

export function isPrintCategory(value: unknown): value is PrintCategory {
  return typeof value === "string" && (PRINT_CATEGORIES as readonly string[]).includes(value);
}

export function calculatePrintTotal(category: PrintCategory, pages: number): { rateCentavos: number; totalCentavos: number } {
  if (!Number.isInteger(pages) || pages < 1 || pages > MAX_PRINT_PAGES) {
    throw new RangeError(`Pages must be a whole number from 1 to ${MAX_PRINT_PAGES}.`);
  }
  const rateCentavos = PRINT_RATES_CENTAVOS[category];
  return { rateCentavos, totalCentavos: rateCentavos * pages };
}

export function formatPesos(centavos: number): string {
  const negative = centavos < 0;
  const abs = Math.abs(Math.round(centavos));
  const pesos = abs / 100;
  const formatted = Number.isInteger(pesos)
    ? pesos.toLocaleString("en-PH")
    : pesos.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${negative ? "-" : ""}₱${formatted}`;
}

export function isPrintUsageType(value: unknown): value is PrintUsageType {
  return typeof value === "string" && (PRINT_USAGE_TYPES as readonly string[]).includes(value);
}

const PRINTABLE_PAPER_ALLOW = /\b(?:bond|copy|printer|photo|sticker|vellum|parchment|special(?:ty)?|board|glossy|matte|cardstock)\s+paper\b|\bcardstock\b/i;
const PRINTABLE_PAPER_DENY = /\b(?:clip|clips|plate|plates|bowl|cup|bag|towel|crepe|construction|art|felt|foam|manila|news\s*print|oslo|tissue|toilet|sand|wax|wrapping|origami|japanese)\b/i;

/** Returns true only for printable sheet/cardstock paper items, excluding clips, plates, crepe/art/manila/oslo paper, etc. */
export function isPrintablePaperItem(name: string): boolean {
  return PRINTABLE_PAPER_ALLOW.test(name) && !PRINTABLE_PAPER_DENY.test(name);
}

/** Normalizes a person's full name: trims, collapses whitespace, and applies Title Case to all-caps or all-lowercase inputs while preserving intentional mixed case and initials. */
export function normalizePrintName(raw: string): string {
  const collapsed = raw.trim().replace(/\s+/g, " ");
  if (!collapsed) return "";
  const letters = collapsed.replace(/[^A-Za-z]/g, "");
  if (!letters) return collapsed;
  const allUpper = letters === letters.toUpperCase();
  const allLower = letters === letters.toLowerCase();
  if (!allUpper && !allLower) return collapsed;
  return collapsed
    .split(" ")
    .map((word) =>
      word
        .split("-")
        .map((part) => (part ? part.charAt(0).toUpperCase() + part.slice(1).toLowerCase() : ""))
        .join("-")
    )
    .join(" ");
}

/** Normalizes a Student ID: trims, strips internal whitespace, and uppercases. */
export function normalizeStudentId(raw: string): string {
  return raw.trim().replace(/\s+/g, "").toUpperCase();
}

export function derivePaymentStatus(totalCentavos: number, paidCentavos: number, usageType: PrintUsageType = "PERSONAL"): PrintPaymentStatus {
  if (usageType === "USC") return "NO_CHARGE";
  if (paidCentavos >= totalCentavos && totalCentavos > 0) return "PAID";
  if (paidCentavos > 0) return "PARTIALLY_PAID";
  return "UNPAID";
}

export type PrintDraftInput = {
  personName: string;
  studentId: string;
  usageType?: string;
  uscEvent?: string;
  uscSpecifics?: string;
  category: string;
  pages: unknown;
  file?: { name: string; size: number } | null;
};

export type PrintDraftProblems = Partial<Record<"personName" | "studentId" | "uscEvent" | "uscSpecifics" | "category" | "pages" | "file", string>>;

export function hasAllowedPrintExtension(fileName: string): boolean {
  const lower = fileName.trim().toLowerCase();
  return ALLOWED_PRINT_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

export function validatePrintDraft(input: PrintDraftInput): PrintDraftProblems {
  const problems: PrintDraftProblems = {};
  const name = normalizePrintName(input.personName);
  if (!name) problems.personName = "Enter your full name.";
  else if (name.length > 120) problems.personName = "Full name must be 120 characters or fewer.";

  const studentId = normalizeStudentId(input.studentId);
  if (!studentId) problems.studentId = "Enter your Student ID number.";
  else if (!PRINT_STUDENT_ID_PATTERN.test(studentId)) problems.studentId = "Student ID number may use only letters, digits, and dashes (3 to 30 characters).";

  const usageType: PrintUsageType = isPrintUsageType(input.usageType) ? input.usageType : "PERSONAL";
  if (usageType === "USC") {
    const uscEvent = (input.uscEvent ?? "").trim();
    if (!uscEvent) problems.uscEvent = "Enter the USC event name.";
    else if (uscEvent.length > 120) problems.uscEvent = "Event name must be 120 characters or fewer.";

    const uscSpecifics = (input.uscSpecifics ?? "").trim();
    if (!uscSpecifics) problems.uscSpecifics = "Describe what the print is for.";
    else if (uscSpecifics.length > 300) problems.uscSpecifics = "Specifics must be 300 characters or fewer.";
  }

  if (!isPrintCategory(input.category)) problems.category = "Choose a printing option.";

  const pages = typeof input.pages === "number" ? input.pages : Number(typeof input.pages === "string" ? input.pages.trim() : NaN);
  if (!Number.isInteger(pages) || pages < 1 || pages > MAX_PRINT_PAGES) {
    problems.pages = `Number of pages must be a whole number from 1 to ${MAX_PRINT_PAGES}.`;
  }

  if (!input.file) {
    problems.file = "Attach the document or image you want to print.";
  } else if (input.file.size <= 0) {
    problems.file = "The selected file is empty.";
  } else if (input.file.size > MAX_PRINT_FILE_BYTES) {
    problems.file = "The file is too large. Keep uploads under 10 MB.";
  } else if (!hasAllowedPrintExtension(input.file.name)) {
    problems.file = "Use a supported file: .pdf, .docx, .pptx, .xlsx, .png, .jpg, or .webp.";
  }

  return problems;
}
