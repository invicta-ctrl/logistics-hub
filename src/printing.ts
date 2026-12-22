import { type Actor, BUMP_REVISION, InputError, audit } from "./inventory";
import { cleanText } from "./loans";
import {
  ALLOWED_PRINT_MIMES,
  MAX_PRINT_FILE_BYTES,
  MAX_PRINT_PAGES,
  PRINT_CATEGORIES,
  PRINT_CATEGORY_LABELS,
  PRINT_DESTINATION_DEFAULT,
  PRINT_FULFILLMENT_STATUSES,
  PRINT_STUDENT_ID_PATTERN,
  type PrintCategory,
  type PrintEmailStatus,
  type PrintFulfillmentStatus,
  type PrintPaymentStatus,
  type PrintUsageType,
  calculatePrintTotal,
  derivePaymentStatus,
  formatPesos,
  hasAllowedPrintExtension,
  isPrintCategory,
  isPrintUsageType,
  isPrintablePaperItem,
  normalizePrintName,
  normalizeStudentId
} from "./printing-policy";

export const PRINT_JOB_ID = /^PRN-[0-9a-f-]{36}$/;
const PRINT_REFERENCE_PATTERN = /^PR-(?:\d{4,}|[0-9A-HJ-NP-TV-Z]{4}-[0-9A-HJ-NP-TV-Z]{4})$/;
const IDEMPOTENCY_KEY = /^[A-Za-z0-9-]{8,80}$/;
const TEMP_PREFIX = "printing-tmp/";
const CLAIM_PREFIX = "printing-claim/";
const MAX_CLAIM_PHOTO_BYTES = 5 * 1024 * 1024;
const TEMP_TTL_MS = 24 * 60 * 60 * 1000;

export type PrintEmailEnv = {
  RESEND_API_KEY?: string;
  PRINT_EMAIL_FROM?: string;
  PRINT_EMAIL_TO?: string;
  PRINT_EMAIL_MODE?: string;
  PRINT_EMAIL_MOCK_FAIL?: string;
};

export type PrintJobReceipt = {
  id: string;
  reference: string;
  personName: string;
  studentId: string;
  usageType: PrintUsageType;
  uscEvent: string | null;
  uscSpecifics: string | null;
  paperItemId: string | null;
  paperLabel: string | null;
  category: PrintCategory;
  categoryLabel: string;
  pages: number;
  rateCentavos: number;
  totalCentavos: number;
  fileName: string;
  fileMime: string;
  fileSize: number;
  emailStatus: PrintEmailStatus;
  emailError: string | null;
  emailSentAt: string | null;
  fulfillmentStatus: PrintFulfillmentStatus;
  createdAt: string;
  alreadySubmitted?: boolean;
};

type JobRow = {
  id: string;
  reference: string;
  idempotencyKey: string;
  personName: string;
  studentId: string;
  usageType: PrintUsageType;
  uscEvent: string | null;
  uscSpecifics: string | null;
  paperItemId: string | null;
  paperLabel: string | null;
  category: PrintCategory;
  pages: number;
  rateCentavos: number;
  totalCentavos: number;
  fileName: string;
  fileMime: string;
  fileSize: number;
  fileSha256: string;
  fileCount?: number;
  filesJson?: string | null;
  tempR2KeysJson?: string | null;
  directoryPersonId?: string | null;
  directoryAccountId?: string | null;
  directoryDepartment?: string | null;
  directorySource?: string | null;
  tempR2Key: string | null;
  tempExpiresAt: string | null;
  emailStatus: PrintEmailStatus;
  emailProviderId: string | null;
  emailAttempts: number;
  emailLastError: string | null;
  emailSentAt: string | null;
  fulfillmentStatus: PrintFulfillmentStatus;
  createdAt: string;
};

const ascii = (bytes: Uint8Array, from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));

/** Checks whether ZIP bytes contain `[Content_Types].xml`, required for valid OOXML (.docx/.pptx/.xlsx) packages. */
function hasOoxmlContentTypes(bytes: Uint8Array): boolean {
  if (bytes.length < 30 || bytes[0] !== 0x50 || bytes[1] !== 0x4b || bytes[2] !== 0x03 || bytes[3] !== 0x04) return false;
  const marker = "[Content_Types].xml";
  // Scan the ZIP bytes (local headers and central directory both hold the filename in ASCII).
  const limit = Math.min(bytes.length, 2 * 1024 * 1024);
  const first = marker.charCodeAt(0);
  for (let i = 0; i <= limit - marker.length; i++) {
    if (bytes[i] !== first) continue;
    let matched = true;
    for (let j = 1; j < marker.length; j++) {
      if (bytes[i + j] !== marker.charCodeAt(j)) { matched = false; break; }
    }
    if (matched) return true;
  }
  return false;
}

/** Validates file format using actual byte signatures matched against the filename extension. */
export function detectPrintFileType(bytes: Uint8Array, fileName: string): string | null {
  if (bytes.length === 0 || bytes.length > MAX_PRINT_FILE_BYTES) return null;
  const lower = fileName.trim().toLowerCase();
  if (!hasAllowedPrintExtension(lower)) return null;

  if (lower.endsWith(".pdf")) {
    return bytes.length >= 5 && ascii(bytes, 0, 5) === "%PDF-" ? "application/pdf" : null;
  }
  if (lower.endsWith(".png")) {
    return bytes.length >= 8 && ascii(bytes, 0, 8) === "\x89PNG\r\n\x1a\n" ? "image/png" : null;
  }
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) {
    return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff ? "image/jpeg" : null;
  }
  if (lower.endsWith(".webp")) {
    return bytes.length >= 12 && ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP" ? "image/webp" : null;
  }
  if (lower.endsWith(".docx") && hasOoxmlContentTypes(bytes)) {
    return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  }
  if (lower.endsWith(".pptx") && hasOoxmlContentTypes(bytes)) {
    return "application/vnd.openxmlformats-officedocument.presentationml.presentation";
  }
  if (lower.endsWith(".xlsx") && hasOoxmlContentTypes(bytes)) {
    return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  }
  return null;
}

/** Safe, ASCII-sanitized attachment filename capped for email headers. */
function sanitizeFileName(rawName: string): string {
  const base = rawName.split(/[\\/]/).pop() ?? "document";
  const cleaned = base.replace(/[\p{Cc}\p{Cf}"\\<>:|?*]/gu, "_").trim().slice(0, 140);
  return cleaned || "document";
}

async function nextPrintReference(db: D1Database): Promise<string> {
  const row = await db.prepare(
    "SELECT COALESCE(MAX(CAST(SUBSTR(reference, 4) AS INTEGER)), 0) AS maxNum FROM printing_jobs WHERE reference GLOB 'PR-[0-9]*'"
  ).first<{ maxNum: number }>();
  const next = (row?.maxNum ?? 0) + 1;
  return `PR-${String(next).padStart(4, "0")}`;
}

async function resolvePrintPerson(
  db: D1Database,
  rawName: string,
  rawStudentId: string
): Promise<{
  personName: string;
  studentId: string;
  directoryPersonId: string | null;
  directoryAccountId: string | null;
  directoryDepartment: string | null;
  directorySource: "STAFF_DIRECTORY" | "STUDENT_DIRECTORY" | "UNMATCHED";
}> {
  const studentId = normalizeStudentId(rawStudentId);
  let personName = normalizePrintName(rawName);
  let directoryPersonId: string | null = null;
  let directoryAccountId: string | null = null;
  let directoryDepartment: string | null = null;
  let directorySource: "STAFF_DIRECTORY" | "STUDENT_DIRECTORY" | "UNMATCHED" = "UNMATCHED";

  const staffMatch = await db.prepare(
    "SELECT id, account_id AS accountId, department, full_name AS fullName FROM staff_directory WHERE UPPER(REPLACE(TRIM(student_id), ' ', '')) = ? AND active = 1 LIMIT 1"
  ).bind(studentId).first<{ id: string; accountId: string | null; department: string | null; fullName: string }>();
  if (staffMatch) {
    directoryPersonId = staffMatch.id;
    directoryAccountId = staffMatch.accountId;
    directoryDepartment = staffMatch.department;
    directorySource = "STAFF_DIRECTORY";
    const canonicalName = normalizePrintName(staffMatch.fullName);
    if (canonicalName) personName = canonicalName;
  } else {
    const studentMatch = await db.prepare(
      "SELECT student_id AS studentId, full_name AS fullName FROM student_directory WHERE UPPER(REPLACE(TRIM(student_id), ' ', '')) = ? AND active = 1 LIMIT 1"
    ).bind(studentId).first<{ studentId: string; fullName: string }>();
    if (studentMatch) {
      directorySource = "STUDENT_DIRECTORY";
      const canonicalName = normalizePrintName(studentMatch.fullName);
      if (canonicalName) personName = canonicalName;
    }
  }

  return { personName, studentId, directoryPersonId, directoryAccountId, directoryDepartment, directorySource };
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", copy.buffer));
  return [...digest].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function toBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
  }
  return btoa(parts.join(""));
}

function toReceipt(row: JobRow, alreadySubmitted = false): PrintJobReceipt {
  return {
    id: row.id,
    reference: row.reference,
    personName: row.personName,
    studentId: row.studentId,
    usageType: row.usageType ?? "PERSONAL",
    uscEvent: row.uscEvent ?? null,
    uscSpecifics: row.uscSpecifics ?? null,
    paperItemId: row.paperItemId ?? null,
    paperLabel: row.paperLabel ?? null,
    category: row.category,
    categoryLabel: PRINT_CATEGORY_LABELS[row.category],
    pages: row.pages,
    rateCentavos: row.rateCentavos,
    totalCentavos: row.totalCentavos,
    fileName: row.fileName,
    fileMime: row.fileMime,
    fileSize: row.fileSize,
    emailStatus: row.emailStatus,
    emailError: row.emailLastError,
    emailSentAt: row.emailSentAt,
    fulfillmentStatus: row.fulfillmentStatus,
    createdAt: row.createdAt,
    ...(alreadySubmitted ? { alreadySubmitted: true } : {})
  };
}

export function printDestination(env: PrintEmailEnv): string {
  return env.PRINT_EMAIL_TO?.trim() || PRINT_DESTINATION_DEFAULT;
}

export interface PrintFileMeta {
  name: string;
  mime: string;
  size: number;
  sha256: string;
}

interface PrintFilePayload extends PrintFileMeta {
  bytes: Uint8Array;
}

export type PrintPaperItem = {
  id: string;
  name: string;
  unit: string;
};

export async function listPrintPaperItems(db: D1Database): Promise<PrintPaperItem[]> {
  const { results } = await db.prepare(
    "SELECT id, name, unit FROM items WHERE status = 'ACTIVE' AND (LOWER(name) LIKE '%paper%' OR LOWER(name) LIKE '%cardstock%' OR LOWER(COALESCE(aliases, '')) LIKE '%paper%') ORDER BY name ASC LIMIT 200"
  ).all<PrintPaperItem>();
  return results
    .filter((item) => isPrintablePaperItem(item.name))
    .sort((a, b) => {
      const aBond = /\bbond\s+paper\b/i.test(a.name) ? 0 : 1;
      const bBond = /\bbond\s+paper\b/i.test(b.name) ? 0 : 1;
      if (aBond !== bBond) return aBond - bBond;
      return a.name.localeCompare(b.name);
    });
}

export async function sendPrintEmail(
  env: PrintEmailEnv,
  job: {
    reference: string;
    personName: string;
    studentId: string;
    usageType?: PrintUsageType;
    uscEvent?: string | null;
    uscSpecifics?: string | null;
    paperLabel?: string | null;
    category: PrintCategory;
    pages: number;
    rateCentavos: number;
    totalCentavos: number;
    fileName: string;
    fileMime: string;
    createdAt: string;
  },
  attachments: PrintFilePayload[] | Uint8Array
): Promise<{ ok: true; providerId: string } | { ok: false; error: string }> {
  const files: PrintFilePayload[] = attachments instanceof Uint8Array
    ? [{ name: job.fileName, mime: job.fileMime, size: attachments.byteLength, sha256: "", bytes: attachments }]
    : attachments;
  const destination = printDestination(env);
  if (env.PRINT_EMAIL_MODE === "mock") {
    if (env.PRINT_EMAIL_MOCK_FAIL === "1" || files.some((f) => f.name.includes("__fail_email__"))) {
      return { ok: false, error: "Simulated email delivery failure. Please retry sending." };
    }
    return { ok: true, providerId: `mock-${crypto.randomUUID().slice(0, 12)}` };
  }

  const apiKey = env.RESEND_API_KEY?.trim();
  const from = env.PRINT_EMAIL_FROM?.trim();
  if (!apiKey || !from) {
    return { ok: false, error: "Automatic email delivery is not configured yet. Please contact DoL staff." };
  }

  const categoryLabel = PRINT_CATEGORY_LABELS[job.category];
  const isUsc = job.usageType === "USC";
  const subject = `[Printing ${job.reference}] ${job.personName} (${job.studentId}) — ${categoryLabel}, ${job.pages} ${job.pages === 1 ? "page" : "pages"}`;
  const text = [
    "HAU USC Department of Logistics — Printing Submission",
    "",
    `Transaction reference: ${job.reference}`,
    `Submitted at: ${job.createdAt}`,
    `Name: ${job.personName}`,
    `Student ID: ${job.studentId}`,
    `Purpose: ${isUsc ? "USC use (no charge)" : "Personal use"}`,
    ...(isUsc && job.uscEvent ? [`USC event: ${job.uscEvent}`] : []),
    ...(isUsc && job.uscSpecifics ? [`USC specifics: ${job.uscSpecifics}`] : []),
    `Printing type: ${categoryLabel}`,
    ...(job.paperLabel ? [`Paper / size: ${job.paperLabel}`] : []),
    `Pages: ${job.pages}`,
    `Rate per page: ${isUsc ? "₱0 (USC)" : formatPesos(job.rateCentavos)}`,
    `Estimated total: ${isUsc ? "₱0 (USC — no charge)" : formatPesos(job.totalCentavos)}`,
    `Attachment: ${job.fileName}`
  ].join("\n");

  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": `print-email-${job.reference}`
      },
      body: JSON.stringify({
        from,
        to: [destination],
        subject,
        text,
        attachments: files.map((f) => ({ filename: f.name, content: toBase64(f.bytes), content_type: f.mime }))
      })
    });

    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      return { ok: false, error: `Email delivery failed (${response.status})${detail ? `: ${detail.slice(0, 160)}` : "."}` };
    }
    const data = await response.json().catch(() => null) as { id?: unknown } | null;
    if (typeof data?.id !== "string" || !data.id.trim()) {
      return { ok: false, error: "Email provider returned an unconfirmed response." };
    }
    return { ok: true, providerId: data.id };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Network error";
    return { ok: false, error: `Could not reach the email delivery service (${message.slice(0, 120)}).` };
  }
}

async function sweepExpiredTempFiles(db: D1Database, bucket: R2Bucket): Promise<void> {
  try {
    const now = new Date().toISOString();
    const { results } = await db.prepare(
      "SELECT id, temp_r2_key AS key FROM printing_jobs WHERE temp_r2_key IS NOT NULL AND temp_expires_at < ? LIMIT 20"
    ).bind(now).all<{ id: string; key: string }>();
    for (const row of results) {
      await bucket.delete(row.key).catch(() => undefined);
      await db.prepare("UPDATE printing_jobs SET temp_r2_key = NULL, temp_expires_at = NULL WHERE id = ? AND temp_r2_key = ?")
        .bind(row.id, row.key).run();
    }
  } catch {
    // Opportunistic sweep must never break the main request.
  }
}

const JOB_SELECT = `SELECT id, reference, idempotency_key AS idempotencyKey, person_name AS personName, student_id AS studentId,
  usage_type AS usageType, usc_event AS uscEvent, usc_specifics AS uscSpecifics,
  paper_item_id AS paperItemId, paper_label AS paperLabel,
  category, pages, rate_centavos AS rateCentavos, total_centavos AS totalCentavos, file_name AS fileName, file_mime AS fileMime,
  file_size AS fileSize, file_sha256 AS fileSha256, file_count AS fileCount, files_json AS filesJson,
  temp_r2_keys_json AS tempR2KeysJson, directory_person_id AS directoryPersonId,
  directory_account_id AS directoryAccountId, directory_department AS directoryDepartment,
  directory_source AS directorySource, temp_r2_key AS tempR2Key, temp_expires_at AS tempExpiresAt,
  email_status AS emailStatus, email_provider_id AS emailProviderId, email_attempts AS emailAttempts,
  email_last_error AS emailLastError, email_sent_at AS emailSentAt, fulfillment_status AS fulfillmentStatus, created_at AS createdAt
  FROM printing_jobs`;

export async function submitPrintJob(
  db: D1Database,
  bucket: R2Bucket,
  env: PrintEmailEnv,
  form: FormData
): Promise<{ status: number; body: Record<string, unknown> }> {
  const rawKey = form.get("idempotencyKey");
  const idempotencyKey = typeof rawKey === "string" ? rawKey.trim() : "";
  if (!IDEMPOTENCY_KEY.test(idempotencyKey)) {
    throw new InputError(400, "Missing or invalid submission key. Please refresh and try again.");
  }

  const existing = await db.prepare(`${JOB_SELECT} WHERE idempotency_key = ?`).bind(idempotencyKey).first<JobRow>();
  if (existing) {
    if (existing.emailStatus === "SENT") {
      return { status: 200, body: { ok: true, alreadySubmitted: true, job: toReceipt(existing, true) } };
    }
    if (existing.emailStatus === "PENDING") {
      throw new InputError(409, "This printing submission is already being sent. Please wait a moment.");
    }
    // Existing FAILED job with the same idempotencyKey: retry using the uploaded file (or staged copy).
    const fileEntry = form.get("file");
    if (fileEntry instanceof File && fileEntry.size > 0) {
      if (fileEntry.size > MAX_PRINT_FILE_BYTES) throw new InputError(400, "The file is too large. Keep uploads under 10 MB.");
      const bytes = new Uint8Array(await fileEntry.arrayBuffer());
      return deliverAndRecord(db, bucket, env, existing, bytes, "PRINT_EMAIL_RETRIED");
    }
    return retryStoredPrintJob(db, bucket, env, existing, "PUBLIC");
  }

  const rawPersonName = cleanText(form.get("personName"), "Full name", 120, true)!;
  const rawStudentId = cleanText(form.get("studentId"), "Student ID number", 30, true)!;
  const normalizedId = normalizeStudentId(rawStudentId);
  if (!PRINT_STUDENT_ID_PATTERN.test(normalizedId)) {
    throw new InputError(400, "Student ID number may use only letters, digits, and dashes (3 to 30 characters).");
  }

  const rawUsageType = form.get("usageType");
  let usageType: PrintUsageType = "PERSONAL";
  if (rawUsageType !== null && rawUsageType !== undefined && String(rawUsageType).trim() !== "") {
    const trimmedUsage = String(rawUsageType).trim().toUpperCase();
    if (!isPrintUsageType(trimmedUsage)) {
      throw new InputError(400, "Choose either Personal use or USC use.");
    }
    usageType = trimmedUsage;
  }
  const uscEvent = usageType === "USC" ? cleanText(form.get("uscEvent"), "USC event", 120, true)! : null;
  const uscSpecifics = usageType === "USC" ? cleanText(form.get("uscSpecifics"), "USC specifics", 300, true)! : null;

  const rawPaperItemId = form.get("paperItemId");
  const paperItemIdInput = typeof rawPaperItemId === "string" ? rawPaperItemId.trim() : "";
  let paperItemId: string | null = null;
  let paperItemUnit: string | null = null;
  let paperOnHand = 0;
  let paperLabel: string | null = null;
  if (paperItemIdInput && paperItemIdInput !== "MANUAL") {
    const item = await db.prepare("SELECT id, name, unit FROM items WHERE id = ? AND status = 'ACTIVE' LIMIT 1")
      .bind(paperItemIdInput).first<{ id: string; name: string; unit: string }>();
    if (!item) {
      throw new InputError(400, "Selected paper item was not found in active inventory.");
    }
    if (!isPrintablePaperItem(item.name)) {
      throw new InputError(400, "Selected item is not printable paper.");
    }
    paperItemId = item.id;
    paperItemUnit = item.unit;
    paperLabel = item.name;
    const stockRow = await db.prepare(
      "SELECT COALESCE(SUM(CASE WHEN status = 'POSTED' THEN signed_quantity ELSE 0 END), 0) AS onHand FROM inventory_movements WHERE item_id = ?"
    ).bind(item.id).first<{ onHand: number }>();
    paperOnHand = stockRow?.onHand ?? 0;
  } else if (paperItemIdInput === "MANUAL") {
    paperLabel = cleanText(form.get("paperLabel"), "Paper size", 120, true)!;
  } else {
    paperLabel = cleanText(form.get("paperLabel"), "Paper size", 120, false);
  }

  const rawCategory = form.get("category");
  if (!isPrintCategory(rawCategory)) {
    throw new InputError(400, "Choose a printing option.");
  }
  const category = rawCategory;

  const rawPages = form.get("pages");
  const pages = Number(typeof rawPages === "string" ? rawPages.trim() : rawPages);
  if (!Number.isInteger(pages) || pages < 1 || pages > MAX_PRINT_PAGES) {
    throw new InputError(400, `Number of pages must be a whole number from 1 to ${MAX_PRINT_PAGES}.`);
  }
  const { rateCentavos, totalCentavos } = calculatePrintTotal(category, pages);

  const rawFiles = form.getAll("files").filter((v): v is File => v instanceof File && v.size > 0);
  const fallbackFiles = rawFiles.length ? rawFiles : form.getAll("file").filter((v): v is File => v instanceof File && v.size > 0);
  if (fallbackFiles.length === 0) {
    throw new InputError(400, "Attach at least one document or image you want to print.");
  }
  if (fallbackFiles.length > 10) {
    throw new InputError(400, "Attach at most 10 files per printing submission.");
  }
  let totalFileSize = 0;
  const filePayloads: PrintFilePayload[] = [];
  for (const f of fallbackFiles) {
    totalFileSize += f.size;
    if (totalFileSize > MAX_PRINT_FILE_BYTES) {
      throw new InputError(400, "The combined files are too large. Keep total uploads under 10 MB.");
    }
    const name = sanitizeFileName(f.name);
    const bytes = new Uint8Array(await f.arrayBuffer());
    const mime = detectPrintFileType(bytes, name);
    if (!mime || !ALLOWED_PRINT_MIMES.has(mime)) {
      throw new InputError(400, "Use valid .pdf, .docx, .pptx, .xlsx, .png, .jpg, or .webp files.");
    }
    const sha256 = await sha256Hex(bytes);
    filePayloads.push({ name, mime, size: bytes.byteLength, sha256, bytes });
  }
  const primary = filePayloads[0]!;
  const fileName = filePayloads.length === 1 ? primary.name : `${primary.name} (+${filePayloads.length - 1} more)`;
  const fileMime = primary.mime;
  const fileSha256 = primary.sha256;
  const filesJson = JSON.stringify(filePayloads.map(({ name, mime, size, sha256 }) => ({ name, mime, size, sha256 })));

  const resolved = await resolvePrintPerson(db, rawPersonName, normalizedId);
  const { personName, studentId: studentIdRaw, directoryPersonId, directoryAccountId, directoryDepartment, directorySource } = resolved;

  const id = `PRN-${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  const deductPaper = Boolean(
    paperItemId &&
    paperItemUnit &&
    ["sheet", "sheets", "page", "pages", "piece", "pieces"].includes(paperItemUnit.trim().toLowerCase()) &&
    paperOnHand >= pages
  );
  let reference = "";
  for (let attempt = 0; attempt < 5; attempt++) {
    reference = await nextPrintReference(db);
    try {
      const statements: D1PreparedStatement[] = [
        db.prepare(`INSERT INTO printing_jobs(
          id, reference, idempotency_key, person_name, student_id, usage_type, usc_event, usc_specifics,
          paper_item_id, paper_label, category, pages, rate_centavos, total_centavos,
          file_name, file_mime, file_size, file_sha256, file_count, files_json,
          directory_person_id, directory_account_id, directory_department, directory_source,
          email_status, email_attempts, fulfillment_status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', 0, 'PENDING', ?, ?)`)
          .bind(id, reference, idempotencyKey, personName, studentIdRaw, usageType, uscEvent, uscSpecifics,
            paperItemId, paperLabel, category, pages, rateCentavos, totalCentavos,
            fileName, fileMime, totalFileSize, fileSha256, filePayloads.length, filesJson,
            directoryPersonId, directoryAccountId, directoryDepartment, directorySource,
            now, now),
        audit(db, null, "PRINT_JOB_CREATED", "PRINTING", id, { reference, usageType, category, pages, totalCentavos, fileCount: filePayloads.length, ...(paperItemId ? { paperItemId } : {}), ...(paperLabel ? { paperLabel } : {}) }),
        db.prepare(BUMP_REVISION)
      ];
      if (paperItemId) {
        statements.push(
          audit(db, null, "PRINT_PAPER_USED", "ITEM", paperItemId, { reference, jobId: id, pages, fileCount: filePayloads.length, usageType, paperLabel })
        );
        if (deductPaper && paperItemUnit) {
          statements.push(
            db.prepare(`INSERT INTO inventory_movements(
              id, created_at, movement_type, direction, item_id, quantity, unit, signed_quantity,
              related_entity_type, related_entity_id, actor_user_id, idempotency_key, notes, reason, status
            ) VALUES (?, ?, 'STOCK_OUT', 'OUT', ?, ?, ?, ?, 'PRINTING', ?, NULL, ?, ?, 'CONSUMED', 'POSTED')`)
              .bind(`MOV-PRT-${id}`, now, paperItemId, pages, paperItemUnit, -pages, id, `print:${id}`, `Printing ${reference} (${pages} pages)`)
          );
        }
      }
      await db.batch(statements);
      break;
    } catch (error) {
      const isRefConflict = error instanceof Error && /UNIQUE constraint failed: printing_jobs\.reference/i.test(error.message);
      if (!isRefConflict || attempt === 4) throw error;
    }
  }

  const created: JobRow = {
    id, reference, idempotencyKey, personName, studentId: studentIdRaw, usageType, uscEvent, uscSpecifics, paperItemId, paperLabel, category, pages,
    rateCentavos, totalCentavos, fileName, fileMime, fileSize: totalFileSize, fileSha256,
    fileCount: filePayloads.length, filesJson, tempR2KeysJson: null,
    directoryPersonId, directoryAccountId, directoryDepartment, directorySource,
    tempR2Key: null, tempExpiresAt: null, emailStatus: "PENDING", emailProviderId: null,
    emailAttempts: 0, emailLastError: null, emailSentAt: null, fulfillmentStatus: "PENDING", createdAt: now
  };

  await sweepExpiredTempFiles(db, bucket);
  return deliverAndRecord(db, bucket, env, created, filePayloads, "PRINT_EMAIL_SENT");
}

async function deliverAndRecord(
  db: D1Database,
  bucket: R2Bucket,
  env: PrintEmailEnv,
  job: JobRow,
  attachments: PrintFilePayload[] | Uint8Array,
  successAction: string
): Promise<{ status: number; body: Record<string, unknown> }> {
  const files: PrintFilePayload[] = attachments instanceof Uint8Array
    ? [{ name: job.fileName, mime: job.fileMime, size: attachments.byteLength, sha256: job.fileSha256, bytes: attachments }]
    : attachments;
  const delivery = await sendPrintEmail(env, job, files);
  const now = new Date().toISOString();

  if (delivery.ok) {
    const oldKeys = parseTempKeys(job);
    for (const k of oldKeys) await bucket.delete(k).catch(() => undefined);
    await db.batch([
      db.prepare(`UPDATE printing_jobs
        SET email_status = 'SENT', email_provider_id = ?, email_attempts = email_attempts + 1,
            email_last_error = NULL, email_sent_at = ?, temp_r2_key = NULL, temp_r2_keys_json = NULL, temp_expires_at = NULL, updated_at = ?
        WHERE id = ?`)
        .bind(delivery.providerId, now, now, job.id),
      audit(db, null, successAction, "PRINTING", job.id, { reference: job.reference, providerId: delivery.providerId }),
      db.prepare(BUMP_REVISION)
    ]);
    const updated: JobRow = {
      ...job,
      emailStatus: "SENT",
      emailProviderId: delivery.providerId,
      emailAttempts: job.emailAttempts + 1,
      emailLastError: null,
      emailSentAt: now,
      tempR2Key: null,
      tempR2KeysJson: null,
      tempExpiresAt: null
    };
    return { status: 201, body: { ok: true, job: toReceipt(updated) } };
  }

  // Stage files temporarily ONLY when email delivery failed so retry can succeed without keeping permanent document copies.
  const stagedKeys: string[] = [];
  const expiresAt = new Date(Date.now() + TEMP_TTL_MS).toISOString();
  for (let i = 0; i < files.length; i++) {
    const f = files[i]!;
    const key = `${TEMP_PREFIX}${job.id}/${i}`;
    await bucket.put(key, f.bytes, {
      httpMetadata: { contentType: f.mime },
      customMetadata: { reference: job.reference, expiresAt }
    });
    stagedKeys.push(key);
  }
  const tempKey = stagedKeys[0] ?? `${TEMP_PREFIX}${job.id}`;
  const tempKeysJson = JSON.stringify(stagedKeys);
  await db.batch([
    db.prepare(`UPDATE printing_jobs
      SET email_status = 'FAILED', email_attempts = email_attempts + 1, email_last_error = ?,
          temp_r2_key = ?, temp_r2_keys_json = ?, temp_expires_at = ?, updated_at = ?
      WHERE id = ?`)
      .bind(delivery.error.slice(0, 300), tempKey, tempKeysJson, expiresAt, now, job.id),
    audit(db, null, "PRINT_EMAIL_FAILED", "PRINTING", job.id, { reference: job.reference, error: delivery.error.slice(0, 160) }),
    db.prepare(BUMP_REVISION)
  ]);
  const updated: JobRow = {
    ...job,
    emailStatus: "FAILED",
    emailAttempts: job.emailAttempts + 1,
    emailLastError: delivery.error,
    tempR2Key: tempKey,
    tempR2KeysJson: tempKeysJson,
    tempExpiresAt: expiresAt
  };
  return {
    status: 502,
    body: {
      ok: false,
      retryable: true,
      error: delivery.error,
      job: toReceipt(updated)
    }
  };
}

function parseTempKeys(job: { tempR2KeysJson?: string | null; tempR2Key?: string | null }): string[] {
  if (job.tempR2KeysJson) {
    try {
      const parsed = JSON.parse(job.tempR2KeysJson) as string[];
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    } catch { /* fallback */ }
  }
  return job.tempR2Key ? [job.tempR2Key] : [];
}

export async function sweepExpiredPrintTempFiles(db: D1Database, bucket: R2Bucket): Promise<number> {
  const now = new Date().toISOString();
  const expired = await db.prepare("SELECT id, temp_r2_key AS tempR2Key, temp_r2_keys_json AS tempR2KeysJson FROM printing_jobs WHERE (temp_r2_key IS NOT NULL OR temp_r2_keys_json IS NOT NULL) AND temp_expires_at < ? LIMIT 20")
    .bind(now).all<{ id: string; tempR2Key: string | null; tempR2KeysJson: string | null }>();
  let swept = 0;
  for (const row of expired.results) {
    try {
      for (const key of parseTempKeys(row)) {
        await bucket.delete(key);
      }
      await db.prepare("UPDATE printing_jobs SET temp_r2_key = NULL, temp_r2_keys_json = NULL, temp_expires_at = NULL WHERE id = ?").bind(row.id).run();
      swept += 1;
    } catch {
      // Retain DB reference if R2 delete fails so the next sweep can retry.
    }
  }
  return swept;
}

async function retryStoredPrintJob(
  db: D1Database,
  bucket: R2Bucket,
  env: PrintEmailEnv,
  job: JobRow,
  actorId: string | null
): Promise<{ status: number; body: Record<string, unknown> }> {
  if (job.emailStatus === "SENT") {
    return { status: 200, body: { ok: true, alreadySubmitted: true, job: toReceipt(job, true) } };
  }
  if (!job.tempR2Key) {
    throw new InputError(410, "The temporary file for this failed submission has already expired. Please submit the file again.");
  }
  const now = new Date().toISOString();
  await sweepExpiredPrintTempFiles(db, bucket);

  if (job.tempExpiresAt && job.tempExpiresAt < now) {
    try {
      await bucket.delete(job.tempR2Key);
      await db.prepare("UPDATE printing_jobs SET temp_r2_key = NULL, temp_expires_at = NULL WHERE id = ?").bind(job.id).run();
    } catch {
      // Retain DB reference if R2 delete fails.
    }
    throw new InputError(410, "The temporary file for this failed submission expired after 24 hours. Please submit the file again.");
  }
  const claim = await db.prepare("UPDATE printing_jobs SET email_status = 'PENDING' WHERE id = ? AND email_status = 'FAILED'")
    .bind(job.id).run();
  if ((claim.meta?.changes ?? 0) === 0) {
    return { status: 409, body: { ok: false, error: "Email delivery is already in progress or completed." } };
  }
  let object: R2ObjectBody | null = null;
  try {
    object = await bucket.get(job.tempR2Key);
  } catch (err) {
    await db.prepare("UPDATE printing_jobs SET email_status = 'FAILED' WHERE id = ? AND email_status = 'PENDING'").bind(job.id).run();
    throw err;
  }
  if (!object) {
    await db.prepare("UPDATE printing_jobs SET email_status = 'FAILED' WHERE id = ? AND email_status = 'PENDING'").bind(job.id).run();
    throw new InputError(410, "The temporary file is no longer available for retry. Please submit the file again.");
  }
  const bytes = new Uint8Array(await new Response(object.body).arrayBuffer());
  const result = await deliverAndRecord(db, bucket, env, job, bytes, "PRINT_EMAIL_RETRIED");
  if (actorId && actorId !== "PUBLIC") {
    await audit(db, actorId, "PRINT_EMAIL_STAFF_RETRY", "PRINTING", job.id, { reference: job.reference, ok: result.body.ok === true }).run();
  }
  return result;
}

export async function retryPublicPrintEmail(
  db: D1Database,
  bucket: R2Bucket,
  env: PrintEmailEnv,
  body: unknown
): Promise<{ status: number; body: Record<string, unknown> }> {
  const data = body && typeof body === "object" ? body as Record<string, unknown> : {};
  const reference = typeof data.reference === "string" ? data.reference.trim().toUpperCase() : "";
  const idempotencyKey = typeof data.idempotencyKey === "string" ? data.idempotencyKey.trim() : "";
  if (!PRINT_REFERENCE_PATTERN.test(reference) || !IDEMPOTENCY_KEY.test(idempotencyKey)) {
    throw new InputError(400, "Invalid retry reference.");
  }
  const job = await db.prepare(`${JOB_SELECT} WHERE reference = ? AND idempotency_key = ?`).bind(reference, idempotencyKey).first<JobRow>();
  if (!job) throw new InputError(404, "Printing submission not found.");
  return retryStoredPrintJob(db, bucket, env, job, "PUBLIC");
}

export async function retryStaffPrintEmail(
  db: D1Database,
  bucket: R2Bucket,
  env: PrintEmailEnv,
  actor: Actor,
  jobId: string
): Promise<{ status: number; body: Record<string, unknown> }> {
  if (!PRINT_JOB_ID.test(jobId)) throw new InputError(404, "Printing job not found.");
  const job = await db.prepare(`${JOB_SELECT} WHERE id = ?`).bind(jobId).first<JobRow>();
  if (!job) throw new InputError(404, "Printing job not found.");
  return retryStoredPrintJob(db, bucket, env, job, actor.accountId);
}

export async function updatePrintFulfillment(
  db: D1Database,
  actor: Actor,
  jobId: string,
  body: unknown
): Promise<{ id: string; fulfillmentStatus: PrintFulfillmentStatus; fulfilledAt: string | null }> {
  if (!PRINT_JOB_ID.test(jobId)) throw new InputError(404, "Printing job not found.");
  const data = body && typeof body === "object" ? body as Record<string, unknown> : {};
  if (data.method !== undefined && data.method !== null) {
    const method = typeof data.method === "string" ? data.method.trim().toUpperCase() : "";
    if (method !== "CASH") {
      throw new InputError(400, "Printing payments are cash only.");
    }
  }
  const nextStatus = data.status;
  if (typeof nextStatus !== "string" || !(PRINT_FULFILLMENT_STATUSES as readonly string[]).includes(nextStatus)) {
    throw new InputError(400, "Choose a valid fulfillment status.");
  }
  const status = nextStatus as PrintFulfillmentStatus;
  const note = cleanText(data.note, "Note", 300, false);

  const current = await db.prepare("SELECT id, reference, fulfillment_status AS fulfillmentStatus FROM printing_jobs WHERE id = ?")
    .bind(jobId).first<{ id: string; reference: string; fulfillmentStatus: PrintFulfillmentStatus }>();
  if (!current) throw new InputError(404, "Printing job not found.");

  const now = new Date().toISOString();
  const fulfilledAt = status === "COMPLETED" ? now : null;
  const fulfilledBy = status === "COMPLETED" ? actor.accountId : null;

  await db.batch([
    db.prepare(`UPDATE printing_jobs
      SET fulfillment_status = ?, fulfilled_at = COALESCE(?, fulfilled_at), fulfilled_by = COALESCE(?, fulfilled_by),
          notes = COALESCE(?, notes), updated_at = ?
      WHERE id = ?`).bind(status, fulfilledAt, fulfilledBy, note, now, jobId),
    audit(db, actor.accountId, "PRINT_FULFILLMENT_UPDATED", "PRINTING", jobId, {
      reference: current.reference,
      from: current.fulfillmentStatus,
      to: status,
      ...(note ? { note } : {})
    }),
    db.prepare(BUMP_REVISION)
  ]);

  return { id: jobId, fulfillmentStatus: status, fulfilledAt };
}

async function jobPaymentSummary(db: D1Database, jobId: string) {
  return db.prepare(`SELECT j.id, j.reference, j.usage_type AS usageType, j.total_centavos AS totalCentavos, j.fulfillment_status AS fulfillmentStatus,
    COALESCE(SUM(p.amount_centavos), 0) AS paidCentavos
    FROM printing_jobs j LEFT JOIN printing_payments p ON p.job_id = j.id
    WHERE j.id = ? GROUP BY j.id`)
    .bind(jobId)
    .first<{ id: string; reference: string; usageType: PrintUsageType; totalCentavos: number; fulfillmentStatus: PrintFulfillmentStatus; paidCentavos: number }>();
}

export async function recordPrintPayment(
  db: D1Database,
  actor: Actor,
  jobId: string,
  body: unknown
): Promise<{
  paymentId: string;
  jobId: string;
  paidCentavos: number;
  balanceCentavos: number;
  paymentStatus: PrintPaymentStatus;
  replayed?: boolean;
}> {
  if (!PRINT_JOB_ID.test(jobId)) throw new InputError(404, "Printing job not found.");
  const data = body && typeof body === "object" ? body as Record<string, unknown> : {};
  if (data.method !== undefined && data.method !== null) {
    const method = typeof data.method === "string" ? data.method.trim().toUpperCase() : "";
    if (method !== "CASH") {
      throw new InputError(400, "Printing payments are cash only.");
    }
  }
  const idempotencyKey = typeof data.idempotencyKey === "string" ? data.idempotencyKey.trim() : "";
  if (!IDEMPOTENCY_KEY.test(idempotencyKey)) throw new InputError(400, "Missing request key.");

  const replayed = await db.prepare("SELECT id, job_id AS jobId FROM printing_payments WHERE idempotency_key = ?")
    .bind(idempotencyKey).first<{ id: string; jobId: string }>();
  if (replayed) {
    if (replayed.jobId !== jobId) throw new InputError(409, "That payment key belongs to another printing job.");
    const summary = (await jobPaymentSummary(db, jobId))!;
    const balanceCentavos = Math.max(0, summary.totalCentavos - summary.paidCentavos);
    return {
      paymentId: replayed.id,
      jobId,
      paidCentavos: summary.paidCentavos,
      balanceCentavos,
      paymentStatus: derivePaymentStatus(summary.totalCentavos, summary.paidCentavos),
      replayed: true
    };
  }

  const amountCentavos = typeof data.amountCentavos === "number" ? data.amountCentavos : Number(data.amountCentavos);
  if (!Number.isInteger(amountCentavos) || amountCentavos <= 0 || amountCentavos > 10_000_000) {
    throw new InputError(400, "Payment amount must be greater than ₱0.");
  }
  const note = cleanText(data.note, "Payment note", 300, false);

  const summary = await jobPaymentSummary(db, jobId);
  if (!summary) throw new InputError(404, "Printing job not found.");
  if (summary.usageType === "USC") {
    throw new InputError(409, "USC printing jobs are recorded for consumption only and are not paid.");
  }
  const jobStatus = await db.prepare("SELECT fulfillment_status AS fulfillmentStatus FROM printing_jobs WHERE id = ?")
    .bind(jobId).first<{ fulfillmentStatus: string }>();
  if (jobStatus?.fulfillmentStatus === "CANCELLED") {
    throw new InputError(409, "Cannot record payment on a cancelled printing job.");
  }
  const remaining = summary.totalCentavos - summary.paidCentavos;
  if (remaining <= 0) throw new InputError(409, "This printing job is already paid in full.");
  if (amountCentavos > remaining) {
    throw new InputError(400, `Payment exceeds the remaining balance of ${formatPesos(remaining)}.`);
  }

  const paymentId = `PRP-${crypto.randomUUID()}`;
  const now = new Date().toISOString();

  await db.batch([
    db.prepare(`INSERT INTO printing_payments(id, job_id, entry_type, amount_centavos, idempotency_key, note, recorded_by, recorded_at)
      SELECT ?1, j.id, 'PAYMENT', ?2, ?3, ?4, ?5, ?6
      FROM printing_jobs j
      WHERE j.id = ?1_JOB
        AND (j.total_centavos - COALESCE((SELECT SUM(p.amount_centavos) FROM printing_payments p WHERE p.job_id = j.id), 0)) >= ?2`
      .replace("?1_JOB", "?7"))
      .bind(paymentId, amountCentavos, idempotencyKey, note, actor.accountId, now, jobId),
    audit(db, actor.accountId, "PRINT_PAYMENT_RECORDED", "PRINTING", jobId, {
      reference: summary.reference,
      paymentId,
      amountCentavos,
      ...(note ? { note } : {})
    }, true),
    db.prepare(`${BUMP_REVISION} AND changes() > 0`)
  ]);

  const after = await jobPaymentSummary(db, jobId);
  const inserted = await db.prepare("SELECT id FROM printing_payments WHERE id = ?").bind(paymentId).first<{ id: string }>();
  if (!inserted || !after) {
    throw new InputError(409, "Balance changed while saving payment. Refresh to see the latest balance.");
  }

  const balanceCentavos = Math.max(0, after.totalCentavos - after.paidCentavos);
  return {
    paymentId,
    jobId,
    paidCentavos: after.paidCentavos,
    balanceCentavos,
    paymentStatus: derivePaymentStatus(after.totalCentavos, after.paidCentavos)
  };
}

export async function recordPrintCorrection(
  db: D1Database,
  actor: Actor,
  jobId: string,
  body: unknown
): Promise<{
  paymentId: string;
  jobId: string;
  paidCentavos: number;
  balanceCentavos: number;
  paymentStatus: PrintPaymentStatus;
  replayed?: boolean;
}> {
  if (!PRINT_JOB_ID.test(jobId)) throw new InputError(404, "Printing job not found.");
  const data = body && typeof body === "object" ? body as Record<string, unknown> : {};
  if (data.method !== undefined && data.method !== null) {
    const method = typeof data.method === "string" ? data.method.trim().toUpperCase() : "";
    if (method !== "CASH") {
      throw new InputError(400, "Printing payments are cash only.");
    }
  }
  const idempotencyKey = typeof data.idempotencyKey === "string" ? data.idempotencyKey.trim() : "";
  if (!IDEMPOTENCY_KEY.test(idempotencyKey)) throw new InputError(400, "Missing request key.");

  const replayed = await db.prepare("SELECT id, job_id AS jobId FROM printing_payments WHERE idempotency_key = ?")
    .bind(idempotencyKey).first<{ id: string; jobId: string }>();
  if (replayed) {
    if (replayed.jobId !== jobId) throw new InputError(409, "That correction key belongs to another printing job.");
    const summary = (await jobPaymentSummary(db, jobId))!;
    const balanceCentavos = Math.max(0, summary.totalCentavos - summary.paidCentavos);
    return {
      paymentId: replayed.id,
      jobId,
      paidCentavos: summary.paidCentavos,
      balanceCentavos,
      paymentStatus: derivePaymentStatus(summary.totalCentavos, summary.paidCentavos),
      replayed: true
    };
  }

  const amountCentavos = typeof data.amountCentavos === "number" ? data.amountCentavos : Number(data.amountCentavos);
  if (!Number.isInteger(amountCentavos) || amountCentavos === 0 || Math.abs(amountCentavos) > 10_000_000) {
    throw new InputError(400, "Enter a non-zero correction amount.");
  }
  const note = cleanText(data.note, "Reason for correction", 300, true)!;

  const summary = await jobPaymentSummary(db, jobId);
  if (!summary) throw new InputError(404, "Printing job not found.");
  if (summary.usageType === "USC") {
    throw new InputError(409, "USC printing jobs are recorded for consumption only and are not paid.");
  }
  const nextPaid = summary.paidCentavos + amountCentavos;
  if (nextPaid < 0 || nextPaid > summary.totalCentavos) {
    throw new InputError(400, `Correction would make collected amount ${formatPesos(nextPaid)}, outside ₱0 to ${formatPesos(summary.totalCentavos)}.`);
  }

  const paymentId = `PRP-${crypto.randomUUID()}`;
  const now = new Date().toISOString();

  await db.batch([
    db.prepare(`INSERT INTO printing_payments(id, job_id, entry_type, amount_centavos, idempotency_key, note, recorded_by, recorded_at)
      SELECT ?1, j.id, 'CORRECTION', ?2, ?3, ?4, ?5, ?6
      FROM printing_jobs j
      WHERE j.id = ?7
        AND (COALESCE((SELECT SUM(p.amount_centavos) FROM printing_payments p WHERE p.job_id = j.id), 0) + ?2) BETWEEN 0 AND j.total_centavos`)
      .bind(paymentId, amountCentavos, idempotencyKey, note, actor.accountId, now, jobId),
    audit(db, actor.accountId, "PRINT_PAYMENT_CORRECTED", "PRINTING", jobId, {
      reference: summary.reference,
      paymentId,
      amountCentavos,
      note
    }, true),
    db.prepare(`${BUMP_REVISION} AND changes() > 0`)
  ]);

  const after = await jobPaymentSummary(db, jobId);
  const inserted = await db.prepare("SELECT id FROM printing_payments WHERE id = ?").bind(paymentId).first<{ id: string }>();
  if (!inserted || !after) {
    throw new InputError(409, "Balance changed while saving correction. Refresh to see the latest balance.");
  }

  const balanceCentavos = Math.max(0, after.totalCentavos - after.paidCentavos);
  return {
    paymentId,
    jobId,
    paidCentavos: after.paidCentavos,
    balanceCentavos,
    paymentStatus: derivePaymentStatus(after.totalCentavos, after.paidCentavos)
  };
}

export { PRINT_CATEGORIES };

function detectClaimImageSignature(bytes: Uint8Array): { mime: string; ext: string } | null {
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_CLAIM_PHOTO_BYTES) return null;
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mime: "image/jpeg", ext: "jpg" };
  }
  if (bytes.length >= 8 && ascii(bytes, 0, 8) === "\x89PNG\r\n\x1a\n") {
    return { mime: "image/png", ext: "png" };
  }
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP") {
    return { mime: "image/webp", ext: "webp" };
  }
  return null;
}

export async function updatePrintPages(
  db: D1Database,
  actor: Actor,
  jobId: string,
  body: unknown
): Promise<{
  id: string;
  reference: string;
  pages: number;
  totalCentavos: number;
  paidCentavos: number;
  balanceCentavos: number;
  paymentStatus: PrintPaymentStatus;
}> {
  if (!PRINT_JOB_ID.test(jobId)) throw new InputError(404, "Printing job not found.");
  const data = body && typeof body === "object" ? body as Record<string, unknown> : {};
  const pages = typeof data.pages === "number" ? data.pages : Number(data.pages);
  if (!Number.isInteger(pages) || pages < 1 || pages > MAX_PRINT_PAGES) {
    throw new InputError(400, `Number of pages must be a whole number from 1 to ${MAX_PRINT_PAGES}.`);
  }
  const note = cleanText(data.note, "Reason", 300, false);

  const current = await db.prepare(`SELECT j.id, j.reference, j.usage_type AS usageType, j.pages, j.rate_centavos AS rateCentavos,
      j.total_centavos AS totalCentavos, COALESCE(SUM(p.amount_centavos), 0) AS paidCentavos
    FROM printing_jobs j LEFT JOIN printing_payments p ON p.job_id = j.id
    WHERE j.id = ? GROUP BY j.id`)
    .bind(jobId)
    .first<{
      id: string;
      reference: string;
      usageType: PrintUsageType;
      pages: number;
      rateCentavos: number;
      totalCentavos: number;
      paidCentavos: number;
    }>();
  if (!current) throw new InputError(404, "Printing job not found.");

  const nextTotal = current.usageType === "USC" ? 0 : pages * current.rateCentavos;
  if (current.usageType !== "USC" && current.paidCentavos > nextTotal) {
    throw new InputError(409, "Cannot reduce pages below the amount already paid. Post a financial correction first.");
  }

  const now = new Date().toISOString();
  await db.batch([
    db.prepare(`UPDATE printing_jobs SET pages = ?, total_centavos = ?, updated_at = ? WHERE id = ?`)
      .bind(pages, nextTotal, now, jobId),
    audit(db, actor.accountId, "PRINT_PAGES_CORRECTED", "PRINTING", jobId, {
      reference: current.reference,
      previousPages: current.pages,
      pages,
      previousTotalCentavos: current.totalCentavos,
      totalCentavos: nextTotal,
      ...(note ? { note } : {})
    }, true),
    db.prepare(BUMP_REVISION)
  ]);

  const balanceCentavos = current.usageType === "USC" ? 0 : Math.max(0, nextTotal - current.paidCentavos);
  const paymentStatus: PrintPaymentStatus = current.usageType === "USC"
    ? "UNPAID"
    : derivePaymentStatus(nextTotal, current.paidCentavos);
  return {
    id: jobId,
    reference: current.reference,
    pages,
    totalCentavos: nextTotal,
    paidCentavos: current.paidCentavos,
    balanceCentavos,
    paymentStatus
  };
}

export async function updatePublicPrintPages(
  db: D1Database,
  body: unknown
): Promise<{ status: number; body: Record<string, unknown> }> {
  const data = body && typeof body === "object" ? body as Record<string, unknown> : {};
  const reference = typeof data.reference === "string" ? data.reference.trim().toUpperCase() : "";
  const idempotencyKey = typeof data.idempotencyKey === "string" ? data.idempotencyKey.trim() : "";
  if (!PRINT_REFERENCE_PATTERN.test(reference) || !IDEMPOTENCY_KEY.test(idempotencyKey)) {
    throw new InputError(400, "Invalid printing reference.");
  }
  const pages = typeof data.pages === "number" ? data.pages : Number(data.pages);
  if (!Number.isInteger(pages) || pages < 1 || pages > MAX_PRINT_PAGES) {
    throw new InputError(400, `Number of pages must be a whole number from 1 to ${MAX_PRINT_PAGES}.`);
  }
  const note = cleanText(data.note, "Reason", 300, false);

  const current = await db.prepare(`SELECT j.id, j.reference, j.usage_type AS usageType, j.pages, j.rate_centavos AS rateCentavos,
      j.total_centavos AS totalCentavos, j.claim_status AS claimStatus, COALESCE(SUM(p.amount_centavos), 0) AS paidCentavos
    FROM printing_jobs j LEFT JOIN printing_payments p ON p.job_id = j.id
    WHERE j.reference = ? AND j.idempotency_key = ? GROUP BY j.id`)
    .bind(reference, idempotencyKey)
    .first<{
      id: string;
      reference: string;
      usageType: PrintUsageType;
      pages: number;
      rateCentavos: number;
      totalCentavos: number;
      claimStatus: string | null;
      paidCentavos: number;
    }>();
  if (!current) throw new InputError(404, "Printing submission not found.");
  if (current.claimStatus) {
    throw new InputError(409, "Pages can only be changed before the print is marked claimed or not claimed.");
  }

  const nextTotal = current.usageType === "USC" ? 0 : pages * current.rateCentavos;
  if (current.usageType !== "USC" && current.paidCentavos > nextTotal) {
    throw new InputError(409, "Cannot reduce pages below the amount already paid. Ask staff for help.");
  }

  const now = new Date().toISOString();
  await db.batch([
    db.prepare(`UPDATE printing_jobs SET pages = ?, total_centavos = ?, updated_at = ? WHERE id = ?`)
      .bind(pages, nextTotal, now, current.id),
    audit(db, null, "PRINT_PAGES_CORRECTED", "PRINTING", current.id, {
      reference: current.reference,
      previousPages: current.pages,
      pages,
      previousTotalCentavos: current.totalCentavos,
      totalCentavos: nextTotal,
      ...(note ? { note } : {})
    }),
    db.prepare(BUMP_REVISION)
  ]);

  return {
    status: 200,
    body: {
      ok: true,
      reference: current.reference,
      pages,
      totalCentavos: nextTotal,
      paymentStatus: current.usageType === "USC" ? "UNPAID" : derivePaymentStatus(nextTotal, current.paidCentavos)
    }
  };
}

export async function recordPublicPrintClaim(
  db: D1Database,
  bucket: R2Bucket,
  form: FormData
): Promise<{ status: number; body: Record<string, unknown> }> {
  const reference = typeof form.get("reference") === "string" ? String(form.get("reference")).trim().toUpperCase() : "";
  const idempotencyKey = typeof form.get("idempotencyKey") === "string" ? String(form.get("idempotencyKey")).trim() : "";
  if (!PRINT_REFERENCE_PATTERN.test(reference) || !IDEMPOTENCY_KEY.test(idempotencyKey)) {
    throw new InputError(400, "Invalid claim reference.");
  }

  const rawStatus = typeof form.get("claimStatus") === "string" ? String(form.get("claimStatus")).trim().toUpperCase() : "";
  if (rawStatus !== "CLAIMED" && rawStatus !== "NOT_CLAIMED") {
    throw new InputError(400, "Choose whether you claimed the print or did not claim it.");
  }
  const claimStatus = rawStatus as "CLAIMED" | "NOT_CLAIMED";

  const job = await db.prepare(
    "SELECT id, reference FROM printing_jobs WHERE reference = ? AND idempotency_key = ? LIMIT 1"
  ).bind(reference, idempotencyKey).first<{ id: string; reference: string }>();
  if (!job) {
    throw new InputError(404, "Printing submission not found.");
  }

  const photoEntry = form.get("photo");
  let photoKey: string | null = null;
  if (photoEntry instanceof File && photoEntry.size > 0) {
    if (photoEntry.size > MAX_CLAIM_PHOTO_BYTES) {
      throw new InputError(400, "Photo must be a JPEG, PNG, or WebP image under 5 MB.");
    }
    const bytes = new Uint8Array(await photoEntry.arrayBuffer());
    const sig = detectClaimImageSignature(bytes);
    if (!sig) {
      throw new InputError(400, "Photo must be a valid JPEG, PNG, or WebP image under 5 MB.");
    }
    photoKey = `${CLAIM_PREFIX}${job.id}.${sig.ext}`;
    await bucket.put(photoKey, bytes, {
      httpMetadata: { contentType: sig.mime },
      customMetadata: { reference: job.reference }
    });
  }

  const now = new Date().toISOString();
  if (claimStatus === "CLAIMED") {
    if (!photoKey) {
      throw new InputError(400, "Take or attach a photo of your claimed print.");
    }
    const note = cleanText(form.get("note"), "Note", 300, false);
    await db.batch([
      db.prepare(`UPDATE printing_jobs
        SET claim_status = 'CLAIMED', claim_photo_r2_key = ?, claim_note = ?, claimed_at = ?,
            fulfillment_status = 'COMPLETED', fulfilled_at = COALESCE(fulfilled_at, ?), updated_at = ?
        WHERE id = ?`).bind(photoKey, note, now, now, now, job.id),
      audit(db, null, "PRINT_CLAIMED", "PRINTING", job.id, { reference: job.reference, ...(note ? { note } : {}) }),
      db.prepare(BUMP_REVISION)
    ]);
    return {
      status: 200,
      body: { ok: true, claimStatus: "CLAIMED", claimNote: note, claimedAt: now, hasClaimPhoto: true }
    };
  }

  const reason = cleanText(form.get("note"), "Reason", 300, true)!;
  await db.batch([
    db.prepare(`UPDATE printing_jobs
      SET claim_status = 'NOT_CLAIMED', claim_photo_r2_key = COALESCE(?, claim_photo_r2_key),
          claim_note = ?, claimed_at = ?, fulfillment_status = 'CANCELLED', updated_at = ?
      WHERE id = ?`).bind(photoKey, reason, now, now, job.id),
    audit(db, null, "PRINT_NOT_CLAIMED", "PRINTING", job.id, { reference: job.reference, note: reason }),
    db.prepare(BUMP_REVISION)
  ]);
  return {
    status: 200,
    body: { ok: true, claimStatus: "NOT_CLAIMED", claimNote: reason, claimedAt: now, hasClaimPhoto: Boolean(photoKey) }
  };
}

export async function printClaimPhoto(db: D1Database, bucket: R2Bucket, jobId: string): Promise<Response> {
  if (!PRINT_JOB_ID.test(jobId)) throw new InputError(404, "Claim photo not found.");
  const key = await db.prepare("SELECT claim_photo_r2_key AS claimPhotoKey FROM printing_jobs WHERE id = ?")
    .bind(jobId).first<string>("claimPhotoKey");
  const object = key ? await bucket.get(key) : null;
  if (!object) throw new InputError(404, "Claim photo not found.");
  return new Response(object.body, {
    headers: {
      "content-type": object.httpMetadata?.contentType ?? "image/jpeg",
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
      "cross-origin-resource-policy": "same-origin",
      "content-disposition": "inline"
    }
  });
}
