import { utc } from "./activity";
import { InputError, actorName } from "./inventory";
import { PRINT_JOB_ID } from "./printing";
import {
  PRINT_CATEGORY_LABELS,
  PRINT_FULFILLMENT_LABELS,
  PRINT_PAYMENT_LABELS,
  PRINT_PAYMENT_STATUSES,
  type PrintCategory,
  type PrintEmailStatus,
  type PrintFulfillmentStatus,
  type PrintPaymentStatus,
  type PrintUsageType,
  derivePaymentStatus
} from "./printing-policy";

const DAY = /^(20\d\d)-(\d\d)-(\d\d)$/;
const TYPES = ["all", "printing", "loans", "stock", "self_service"] as const;
type OpType = (typeof TYPES)[number];
const PAYMENT_FILTERS = ["all", ...PRINT_PAYMENT_STATUSES] as const;
type PaymentFilter = (typeof PAYMENT_FILTERS)[number];

export type OperationsFilters = {
  from?: string;
  to?: string;
  person?: string;
  type: OpType;
  paymentStatus: PaymentFilter;
};

function manilaDayUtc(day: string, plusDays: number): string | null {
  const match = DAY.exec(day);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const date = Number(match[3]) + plusDays;
  const ms = Date.UTC(year, month, date, 0, 0, 0) - 8 * 60 * 60_000;
  const check = new Date(ms + 8 * 60 * 60_000);
  if (plusDays === 0 && (check.getUTCFullYear() !== year || check.getUTCMonth() !== month || check.getUTCDate() !== Number(match[3]))) {
    return null;
  }
  return new Date(ms).toISOString();
}

export function parseOperationsQuery(params: URLSearchParams): OperationsFilters {
  const one = (name: string) => params.get(name)?.trim() || undefined;
  const day = (name: string) => {
    const val = one(name);
    if (!val) return undefined;
    if (!DAY.test(val) || !manilaDayUtc(val, 0)) throw new InputError(400, `Choose a valid ${name} date.`);
    return val;
  };
  const from = day("from");
  const to = day("to");
  if (from && to && from > to) throw new InputError(400, "The start date must not be after the end date.");
  const rawPerson = one("person");
  if (rawPerson && (rawPerson.length > 80 || /[\u0000-\u001f]/.test(rawPerson))) {
    throw new InputError(400, "Keep the person filter under 80 characters.");
  }
  const rawType = one("type") ?? "all";
  if (!(TYPES as readonly string[]).includes(rawType)) throw new InputError(400, "Choose a valid transaction type.");
  const rawPayment = one("paymentStatus") ?? "all";
  if (!(PAYMENT_FILTERS as readonly string[]).includes(rawPayment)) throw new InputError(400, "Choose a valid payment status.");
  return { from, to, person: rawPerson, type: rawType as OpType, paymentStatus: rawPayment as PaymentFilter };
}

export type PrintingJobItem = {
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
  paidCentavos: number;
  balanceCentavos: number;
  paymentStatus: PrintPaymentStatus;
  fileName: string;
  fileSize: number;
  emailStatus: PrintEmailStatus;
  emailLastError: string | null;
  emailSentAt: string | null;
  fulfillmentStatus: PrintFulfillmentStatus;
  fulfillmentLabel: string;
  fulfilledAt: string | null;
  fulfilledByName: string | null;
  claimStatus: "CLAIMED" | "NOT_CLAIMED" | null;
  claimNote: string | null;
  claimedAt: string | null;
  hasClaimPhoto: boolean;
  notes: string | null;
  createdAt: string;
};

export type PersonBalance = {
  studentId: string;
  personName: string;
  jobCount: number;
  totalPages: number;
  totalChargedCentavos: number;
  totalPaidCentavos: number;
  outstandingCentavos: number;
  unpaidJobs: number;
  partialJobs: number;
  paidJobs: number;
  latestJobAt: string;
};

export type RecentOperation = {
  id: string;
  kind: "printing" | "loan" | "stock" | "self_service";
  title: string;
  detail: string;
  person: string | null;
  amountCentavos: number | null;
  statusText: string;
  at: string;
  href: string;
};

export async function operationsOverview(db: D1Database, params: URLSearchParams) {
  const filters = parseOperationsQuery(params);
  const fromIso = filters.from ? manilaDayUtc(filters.from, 0) : null;
  const toIso = filters.to ? manilaDayUtc(filters.to, 1) : null;
  const personLike = filters.person ? `%${filters.person.toLowerCase()}%` : null;

  const printWhere: string[] = [];
  const printArgs: unknown[] = [];
  if (fromIso) { printWhere.push(`${utc("j.created_at")} >= ?`); printArgs.push(fromIso); }
  if (toIso) { printWhere.push(`${utc("j.created_at")} < ?`); printArgs.push(toIso); }
  if (personLike) {
    printWhere.push("(LOWER(j.person_name) LIKE ? OR LOWER(j.student_id) LIKE ?)");
    printArgs.push(personLike, personLike);
  }
  const printWhereSql = printWhere.length ? `WHERE ${printWhere.join(" AND ")}` : "";

  const rawJobs = await db.prepare(`SELECT j.id, j.reference, j.person_name AS personName, j.student_id AS studentId,
      j.usage_type AS usageType, j.usc_event AS uscEvent, j.usc_specifics AS uscSpecifics,
      j.paper_item_id AS paperItemId, j.paper_label AS paperLabel,
      j.category, j.pages, j.rate_centavos AS rateCentavos, j.total_centavos AS totalCentavos,
      j.file_name AS fileName, j.file_size AS fileSize, j.file_count AS fileCount, j.files_json AS filesJson,
      j.directory_person_id AS directoryPersonId, j.directory_account_id AS directoryAccountId,
      j.directory_department AS directoryDepartment, j.directory_source AS directorySource,
      j.email_status AS emailStatus,
      j.email_last_error AS emailLastError, j.email_sent_at AS emailSentAt,
      j.fulfillment_status AS fulfillmentStatus, j.fulfilled_at AS fulfilledAt,
      j.claim_status AS claimStatus, j.claim_note AS claimNote, j.claimed_at AS claimedAt,
      j.claim_photo_r2_key AS claimPhotoKey,
      fa.display_name AS fulfilledByName, j.notes, j.created_at AS createdAt,
      COALESCE((SELECT SUM(p.amount_centavos) FROM printing_payments p WHERE p.job_id = j.id), 0) AS paidCentavos
    FROM printing_jobs j
    LEFT JOIN staff_accounts fa ON fa.id = j.fulfilled_by
    ${printWhereSql}
    ORDER BY j.created_at DESC
    LIMIT 200`).bind(...printArgs).all<{
    id: string; reference: string; personName: string; studentId: string;
    usageType: PrintUsageType; uscEvent: string | null; uscSpecifics: string | null;
    paperItemId: string | null; paperLabel: string | null; category: PrintCategory;
    pages: number; rateCentavos: number; totalCentavos: number; fileName: string; fileSize: number;
    emailStatus: PrintEmailStatus; emailLastError: string | null; emailSentAt: string | null;
    fileCount: number; filesJson: string | null;
    directoryPersonId: string | null; directoryAccountId: string | null;
    directoryDepartment: string | null; directorySource: string | null;
    fulfillmentStatus: PrintFulfillmentStatus; fulfilledAt: string | null; fulfilledByName: string | null;
    claimStatus: "CLAIMED" | "NOT_CLAIMED" | null; claimNote: string | null; claimedAt: string | null;
    claimPhotoKey: string | null;
    notes: string | null; createdAt: string; paidCentavos: number;
  }>();

  const mappedJobs = rawJobs.results.map((row) => {
    const usageType = row.usageType ?? "PERSONAL";
    const balanceCentavos = usageType === "USC" || row.fulfillmentStatus === "CANCELLED" ? 0 : Math.max(0, row.totalCentavos - row.paidCentavos);
    const paymentStatus = derivePaymentStatus(row.totalCentavos, row.paidCentavos, usageType);
    let files: Array<{ name: string; mime: string; size: number }> = [{ name: row.fileName, mime: "", size: row.fileSize }];
    if (row.filesJson) {
      try {
        const parsed = JSON.parse(row.filesJson) as Array<{ name: string; mime: string; size: number }>;
        if (Array.isArray(parsed) && parsed.length > 0) files = parsed;
      } catch { /* fallback */ }
    }
    const { claimPhotoKey, ...rest } = row;
    return {
      ...rest,
      hasClaimPhoto: Boolean(claimPhotoKey),
      files,
      categoryLabel: PRINT_CATEGORY_LABELS[row.category],
      fulfillmentLabel: PRINT_FULFILLMENT_LABELS[row.fulfillmentStatus],
      balanceCentavos,
      paymentStatus
    };
  });

  const printingJobs = filters.paymentStatus === "all"
    ? mappedJobs
    : mappedJobs.filter((job) => job.paymentStatus === filters.paymentStatus);

  // Per-person running balances across PERSONAL printing jobs (USC jobs are recorded for consumption only).
  const balanceWhere: string[] = ["j.usage_type = 'PERSONAL'"];
  const balanceArgs: unknown[] = [];
  if (personLike) {
    balanceWhere.push("(LOWER(j.person_name) LIKE ? OR LOWER(j.student_id) LIKE ?)");
    balanceArgs.push(personLike, personLike);
  }
  const allJobsForBalances = await db.prepare(`SELECT j.id, j.person_name AS personName, j.student_id AS studentId,
      j.pages, j.total_centavos AS totalCentavos, j.fulfillment_status AS fulfillmentStatus, j.created_at AS createdAt,
      COALESCE((SELECT SUM(p.amount_centavos) FROM printing_payments p WHERE p.job_id = j.id), 0) AS paidCentavos
    FROM printing_jobs j
    WHERE ${balanceWhere.join(" AND ")}
    ORDER BY j.created_at DESC`).bind(...balanceArgs).all<{
    id: string; personName: string; studentId: string; pages: number; totalCentavos: number;
    fulfillmentStatus: PrintFulfillmentStatus; createdAt: string; paidCentavos: number;
  }>();

  const balanceMap = new Map<string, PersonBalance>();
  for (const row of allJobsForBalances.results) {
    const paymentStatus = derivePaymentStatus(row.totalCentavos, row.paidCentavos);
    const outstanding = row.fulfillmentStatus === "CANCELLED" ? 0 : Math.max(0, row.totalCentavos - row.paidCentavos);
    const charged = row.fulfillmentStatus === "CANCELLED" ? 0 : row.totalCentavos;
    const entry = balanceMap.get(row.studentId) ?? {
      studentId: row.studentId,
      personName: row.personName,
      jobCount: 0,
      totalPages: 0,
      totalChargedCentavos: 0,
      totalPaidCentavos: 0,
      outstandingCentavos: 0,
      unpaidJobs: 0,
      partialJobs: 0,
      paidJobs: 0,
      latestJobAt: row.createdAt
    };
    entry.jobCount += 1;
    entry.totalPages += row.pages;
    entry.totalChargedCentavos += charged;
    entry.totalPaidCentavos += row.paidCentavos;
    entry.outstandingCentavos += outstanding;
    if (paymentStatus === "UNPAID") entry.unpaidJobs += 1;
    else if (paymentStatus === "PARTIALLY_PAID") entry.partialJobs += 1;
    else entry.paidJobs += 1;
    if (row.createdAt > entry.latestJobAt) {
      entry.latestJobAt = row.createdAt;
      entry.personName = row.personName;
    }
    balanceMap.set(row.studentId, entry);
  }
  const balances = [...balanceMap.values()]
    .filter((entry) => {
      if (filters.paymentStatus === "UNPAID") return entry.unpaidJobs > 0;
      if (filters.paymentStatus === "PARTIALLY_PAID") return entry.partialJobs > 0;
      if (filters.paymentStatus === "PAID") return entry.outstandingCentavos === 0 && entry.paidJobs > 0;
      return true;
    })
    .sort((a, b) => b.outstandingCentavos - a.outstandingCentavos || b.latestJobAt.localeCompare(a.latestJobAt));

  // Canonical borrowing, lending, stock, and self-service statistics (read directly without duplicating data).
  const loanWhere: string[] = [];
  const loanArgs: unknown[] = [];
  if (fromIso) { loanWhere.push(`${utc("l.created_at")} >= ?`); loanArgs.push(fromIso); }
  if (toIso) { loanWhere.push(`${utc("l.created_at")} < ?`); loanArgs.push(toIso); }
  if (personLike) {
    loanWhere.push("(LOWER(l.borrower_name) LIKE ? OR LOWER(COALESCE(l.student_id, '')) LIKE ?)");
    loanArgs.push(personLike, personLike);
  }
  const loanWhereSql = loanWhere.length ? `WHERE ${loanWhere.join(" AND ")}` : "";

  const todayManila = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" }).format(new Date());
  const [loanStats, stockStats, ssStats] = await Promise.all([
    db.prepare(`SELECT
        COUNT(*) AS loansInRange,
        SUM(CASE WHEN l.status = 'OUT' THEN 1 ELSE 0 END) AS activeLoans,
        SUM(CASE WHEN l.status = 'RETURNED' THEN 1 ELSE 0 END) AS returnedLoans,
        SUM(CASE WHEN l.status = 'OUT' AND l.return_by IS NOT NULL AND l.return_by < ? THEN 1 ELSE 0 END) AS overdueLoans
      FROM loans l ${loanWhereSql}`).bind(todayManila, ...loanArgs).first<{
      loansInRange: number; activeLoans: number | null; returnedLoans: number | null; overdueLoans: number | null;
    }>(),
    (() => {
      const movWhere: string[] = ["m.status = 'POSTED'"];
      const movArgs: unknown[] = [];
      if (fromIso) { movWhere.push(`${utc("m.created_at")} >= ?`); movArgs.push(fromIso); }
      if (toIso) { movWhere.push(`${utc("m.created_at")} < ?`); movArgs.push(toIso); }
      return db.prepare(`SELECT COUNT(*) AS stockMovementsInRange
        FROM inventory_movements m WHERE ${movWhere.join(" AND ")}`).bind(...movArgs).first<{ stockMovementsInRange: number }>();
    })(),
    (() => {
      const ssWhere: string[] = [];
      const ssArgs: unknown[] = [];
      if (fromIso) { ssWhere.push(`${utc("s.occurred_at")} >= ?`); ssArgs.push(fromIso); }
      if (toIso) { ssWhere.push(`${utc("s.occurred_at")} < ?`); ssArgs.push(toIso); }
      if (personLike) {
        ssWhere.push("(LOWER(s.person_name) LIKE ? OR LOWER(COALESCE(s.student_id, '')) LIKE ?)");
        ssArgs.push(personLike, personLike);
      }
      return db.prepare(`SELECT COUNT(*) AS selfServiceInRange,
        SUM(CASE WHEN s.review IS NOT NULL AND s.resolved_at IS NULL THEN 1 ELSE 0 END) AS pendingSelfService
        FROM self_service_events s ${ssWhere.length ? `WHERE ${ssWhere.join(" AND ")}` : ""}`).bind(...ssArgs).first<{
        selfServiceInRange: number; pendingSelfService: number | null;
      }>();
    })()
  ]);

  const summaryWhere = [...printWhere];
  const summaryArgs = [...printArgs];
  if (filters.paymentStatus === "NO_CHARGE") {
    summaryWhere.push("j.usage_type = 'USC'");
  } else if (filters.paymentStatus === "UNPAID") {
    summaryWhere.push("j.usage_type != 'USC' AND COALESCE((SELECT SUM(p.amount_centavos) FROM printing_payments p WHERE p.job_id = j.id), 0) <= 0");
  } else if (filters.paymentStatus === "PARTIALLY_PAID") {
    summaryWhere.push("j.usage_type != 'USC' AND COALESCE((SELECT SUM(p.amount_centavos) FROM printing_payments p WHERE p.job_id = j.id), 0) > 0 AND COALESCE((SELECT SUM(p.amount_centavos) FROM printing_payments p WHERE p.job_id = j.id), 0) < j.total_centavos");
  } else if (filters.paymentStatus === "PAID") {
    summaryWhere.push("j.usage_type != 'USC' AND COALESCE((SELECT SUM(p.amount_centavos) FROM printing_payments p WHERE p.job_id = j.id), 0) >= j.total_centavos");
  }
  const summaryRow = await db.prepare(`SELECT
      COUNT(*) AS totalTransactions,
      COALESCE(SUM(j.file_count), 0) AS totalFiles,
      COALESCE(SUM(j.pages), 0) AS totalPages,
      COALESCE(SUM(CASE WHEN j.fulfillment_status = 'CANCELLED' OR j.usage_type = 'USC' THEN 0 ELSE j.total_centavos END), 0) AS totalChargedCentavos,
      COALESCE(SUM(COALESCE((SELECT SUM(p.amount_centavos) FROM printing_payments p WHERE p.job_id = j.id), 0)), 0) AS totalPaidCentavos,
      COALESCE(SUM(CASE WHEN j.fulfillment_status = 'CANCELLED' OR j.usage_type = 'USC' THEN 0 ELSE MAX(0, j.total_centavos - COALESCE((SELECT SUM(p.amount_centavos) FROM printing_payments p WHERE p.job_id = j.id), 0)) END), 0) AS outstandingCentavos,
      COALESCE(SUM(CASE WHEN j.email_status = 'SENT' THEN 1 ELSE 0 END), 0) AS sentCount,
      COALESCE(SUM(CASE WHEN j.email_status = 'FAILED' THEN 1 ELSE 0 END), 0) AS failedEmailCount,
      COALESCE(SUM(CASE WHEN j.usage_type != 'USC' AND COALESCE((SELECT SUM(p.amount_centavos) FROM printing_payments p WHERE p.job_id = j.id), 0) <= 0 THEN 1 ELSE 0 END), 0) AS unpaidCount,
      COALESCE(SUM(CASE WHEN j.usage_type != 'USC' AND COALESCE((SELECT SUM(p.amount_centavos) FROM printing_payments p WHERE p.job_id = j.id), 0) > 0 AND COALESCE((SELECT SUM(p.amount_centavos) FROM printing_payments p WHERE p.job_id = j.id), 0) < j.total_centavos THEN 1 ELSE 0 END), 0) AS partialCount,
      COALESCE(SUM(CASE WHEN j.usage_type != 'USC' AND COALESCE((SELECT SUM(p.amount_centavos) FROM printing_payments p WHERE p.job_id = j.id), 0) >= j.total_centavos THEN 1 ELSE 0 END), 0) AS paidCount
    FROM printing_jobs j
    ${summaryWhere.length ? `WHERE ${summaryWhere.join(" AND ")}` : ""}`).bind(...summaryArgs).first<{
      totalTransactions: number; totalPages: number; totalChargedCentavos: number;
      totalPaidCentavos: number; outstandingCentavos: number; sentCount: number;
      failedEmailCount: number; unpaidCount: number; partialCount: number; paidCount: number;
    }>();

  const printingSummary = {
    totalTransactions: summaryRow?.totalTransactions ?? 0,
    totalFiles: (summaryRow as { totalFiles?: number } | null)?.totalFiles ?? 0,
    totalPages: summaryRow?.totalPages ?? 0,
    totalChargedCentavos: summaryRow?.totalChargedCentavos ?? 0,
    totalPaidCentavos: summaryRow?.totalPaidCentavos ?? 0,
    outstandingCentavos: summaryRow?.outstandingCentavos ?? 0,
    sentCount: summaryRow?.sentCount ?? 0,
    failedEmailCount: summaryRow?.failedEmailCount ?? 0,
    unpaidCount: summaryRow?.unpaidCount ?? 0,
    partialCount: summaryRow?.partialCount ?? 0,
    paidCount: summaryRow?.paidCount ?? 0
  };

  // Recent unified transactions across canonical modules.
  const recent: RecentOperation[] = [];
  if (filters.type === "all" || filters.type === "printing") {
    for (const job of printingJobs.slice(0, 20)) {
      recent.push({
        id: job.id,
        kind: "printing",
        title: `${job.categoryLabel} (${job.pages} ${job.pages === 1 ? "page" : "pages"})`,
        detail: `${job.reference} · ${job.fileName}`,
        person: `${job.personName} (${job.studentId})`,
        amountCentavos: job.usageType === "USC" ? 0 : job.totalCentavos,
        statusText: `${job.fulfillmentLabel} · ${PRINT_PAYMENT_LABELS[job.paymentStatus]}`,
        at: job.createdAt,
        href: `/staff/operations?job=${encodeURIComponent(job.id)}`
      });
    }
  }

  if ((filters.type === "all" || filters.type === "loans") && filters.paymentStatus === "all") {
    const loans = await db.prepare(`SELECT l.id, l.item_id AS itemId, i.name AS itemName, l.quantity, i.unit,
        l.borrower_name AS borrowerName, l.student_id AS studentId, l.status, l.created_at AS createdAt
      FROM loans l JOIN items i ON i.id = l.item_id
      ${loanWhereSql}
      ORDER BY l.created_at DESC LIMIT 20`).bind(...loanArgs).all<{
      id: string; itemId: string; itemName: string; quantity: number; unit: string;
      borrowerName: string; studentId: string | null; status: string; createdAt: string;
    }>();
    for (const loan of loans.results) {
      recent.push({
        id: loan.id,
        kind: "loan",
        title: `Loan · ${loan.itemName}`,
        detail: `${loan.quantity} ${loan.unit}`,
        person: loan.studentId ? `${loan.borrowerName} (${loan.studentId})` : loan.borrowerName,
        amountCentavos: null,
        statusText: loan.status === "OUT" ? "On loan" : loan.status === "RETURNED" ? "Returned" : loan.status === "DAMAGED" ? "Damaged" : "Lost",
        at: loan.createdAt,
        href: `/staff/loans?loan=${encodeURIComponent(loan.id)}`
      });
    }
  }

  if ((filters.type === "all" || filters.type === "stock") && filters.paymentStatus === "all" && !personLike) {
    const movWhere: string[] = ["m.status = 'POSTED'", "m.movement_type NOT IN ('LOAN_OUT', 'LOAN_RETURN')"];
    const movArgs: unknown[] = [];
    if (fromIso) { movWhere.push(`${utc("m.created_at")} >= ?`); movArgs.push(fromIso); }
    if (toIso) { movWhere.push(`${utc("m.created_at")} < ?`); movArgs.push(toIso); }
    const movements = await db.prepare(`SELECT m.id, m.movement_type AS type, m.item_id AS itemId, i.name AS itemName,
        m.signed_quantity AS signedQty, i.unit, m.created_at AS createdAt, ${actorName("a", "m.actor_user_id")} AS actor
      FROM inventory_movements m JOIN items i ON i.id = m.item_id LEFT JOIN staff_accounts a ON a.id = m.actor_user_id
      WHERE ${movWhere.join(" AND ")}
      ORDER BY m.created_at DESC LIMIT 20`).bind(...movArgs).all<{
      id: string; type: string; itemId: string; itemName: string; signedQty: number; unit: string; createdAt: string; actor: string | null;
    }>();
    for (const m of movements.results) {
      recent.push({
        id: m.id,
        kind: "stock",
        title: `Stock · ${m.itemName}`,
        detail: `${m.signedQty > 0 ? `+${m.signedQty}` : m.signedQty} ${m.unit}`,
        person: m.actor ?? "Staff",
        amountCentavos: null,
        statusText: m.type === "RESTOCK" ? "Restock" : m.type === "CONSUMPTION" ? "Issued or taken" : m.type === "COUNT_ADJUSTMENT" ? "Physical count" : "Stock movement",
        at: m.createdAt,
        href: `/staff/items?item=${encodeURIComponent(m.itemId)}`
      });
    }
  }

  if ((filters.type === "all" || filters.type === "self_service") && filters.paymentStatus === "all") {
    const ssWhere: string[] = [];
    const ssArgs: unknown[] = [];
    if (fromIso) { ssWhere.push(`${utc("s.occurred_at")} >= ?`); ssArgs.push(fromIso); }
    if (toIso) { ssWhere.push(`${utc("s.occurred_at")} < ?`); ssArgs.push(toIso); }
    if (personLike) {
      ssWhere.push("(LOWER(s.person_name) LIKE ? OR LOWER(COALESCE(s.student_id, '')) LIKE ?)");
      ssArgs.push(personLike, personLike);
    }
    const events = await db.prepare(`SELECT s.id, s.event_type AS eventType, s.item_id AS itemId, i.name AS itemName,
        s.quantity, i.unit, s.person_name AS personName, s.student_id AS studentId, s.occurred_at AS occurredAt,
        s.applied, s.review, s.resolved_at AS resolvedAt
      FROM self_service_events s JOIN items i ON i.id = s.item_id
      ${ssWhere.length ? `WHERE ${ssWhere.join(" AND ")}` : ""}
      ORDER BY s.occurred_at DESC LIMIT 20`).bind(...ssArgs).all<{
      id: string; eventType: string; itemId: string; itemName: string; quantity: number; unit: string;
      personName: string; studentId: string | null; occurredAt: string; applied: number; review: string | null; resolvedAt: string | null;
    }>();
    for (const ev of events.results) {
      recent.push({
        id: ev.id,
        kind: "self_service",
        title: `Self-Service · ${ev.itemName}`,
        detail: `${ev.quantity} ${ev.unit}`,
        person: ev.studentId ? `${ev.personName} (${ev.studentId})` : ev.personName,
        amountCentavos: null,
        statusText: ev.review && !ev.resolvedAt ? "Needs review" : ev.applied ? "Applied" : "Resolved",
        at: ev.occurredAt,
        href: "/staff/self-service"
      });
    }
  }

  recent.sort((a, b) => b.at.localeCompare(a.at));

  return {
    filters,
    summary: {
      ...printingSummary,
      activeLoans: loanStats?.activeLoans ?? 0,
      loansInRange: loanStats?.loansInRange ?? 0,
      returnedLoans: loanStats?.returnedLoans ?? 0,
      overdueLoans: loanStats?.overdueLoans ?? 0,
      stockMovementsInRange: stockStats?.stockMovementsInRange ?? 0,
      selfServiceInRange: ssStats?.selfServiceInRange ?? 0,
      pendingSelfService: ssStats?.pendingSelfService ?? 0
    },
    printingJobs,
    printingJobsTruncated: rawJobs.results.length >= 200,
    balances,
    recent: recent.slice(0, 50)
  };
}

export async function printingJobDetail(db: D1Database, jobId: string) {
  if (!PRINT_JOB_ID.test(jobId)) throw new InputError(404, "Printing job not found.");
  const job = await db.prepare(`SELECT j.id, j.reference, j.person_name AS personName, j.student_id AS studentId,
      j.usage_type AS usageType, j.usc_event AS uscEvent, j.usc_specifics AS uscSpecifics,
      j.paper_item_id AS paperItemId, j.paper_label AS paperLabel,
      j.category, j.pages, j.rate_centavos AS rateCentavos, j.total_centavos AS totalCentavos,
      j.file_name AS fileName, j.file_mime AS fileMime, j.file_size AS fileSize,
      j.email_status AS emailStatus, j.email_attempts AS emailAttempts, j.email_last_error AS emailLastError,
      j.email_sent_at AS emailSentAt, j.fulfillment_status AS fulfillmentStatus, j.fulfilled_at AS fulfilledAt,
      j.claim_status AS claimStatus, j.claim_note AS claimNote, j.claimed_at AS claimedAt,
      j.claim_photo_r2_key AS claimPhotoKey,
      fa.display_name AS fulfilledByName, j.notes, j.created_at AS createdAt, j.updated_at AS updatedAt,
      COALESCE((SELECT SUM(p.amount_centavos) FROM printing_payments p WHERE p.job_id = j.id), 0) AS paidCentavos
    FROM printing_jobs j
    LEFT JOIN staff_accounts fa ON fa.id = j.fulfilled_by
    WHERE j.id = ?`).bind(jobId).first<{
    id: string; reference: string; personName: string; studentId: string;
    usageType: PrintUsageType; uscEvent: string | null; uscSpecifics: string | null;
    paperItemId: string | null; paperLabel: string | null; category: PrintCategory;
    pages: number; rateCentavos: number; totalCentavos: number; fileName: string; fileMime: string;
    fileSize: number; emailStatus: PrintEmailStatus; emailAttempts: number; emailLastError: string | null;
    emailSentAt: string | null; fulfillmentStatus: PrintFulfillmentStatus; fulfilledAt: string | null;
    claimStatus: "CLAIMED" | "NOT_CLAIMED" | null; claimNote: string | null; claimedAt: string | null;
    claimPhotoKey: string | null;
    fulfilledByName: string | null; notes: string | null; createdAt: string; updatedAt: string; paidCentavos: number;
  }>();
  if (!job) throw new InputError(404, "Printing job not found.");

  const payments = await db.prepare(`SELECT p.id, p.entry_type AS entryType, p.amount_centavos AS amountCentavos,
      p.note, p.recorded_at AS recordedAt, a.display_name AS recordedByName
    FROM printing_payments p
    JOIN staff_accounts a ON a.id = p.recorded_by
    WHERE p.job_id = ?
    ORDER BY p.recorded_at ASC, p.rowid ASC`).bind(jobId).all<{
    id: string; entryType: "PAYMENT" | "CORRECTION"; amountCentavos: number; note: string | null; recordedAt: string; recordedByName: string;
  }>();

  const usageType = job.usageType ?? "PERSONAL";
  const balanceCentavos = usageType === "USC" || job.fulfillmentStatus === "CANCELLED" ? 0 : Math.max(0, job.totalCentavos - job.paidCentavos);
  const paymentStatus = derivePaymentStatus(job.totalCentavos, job.paidCentavos, usageType);

  const { claimPhotoKey, ...jobRest } = job;
  return {
    job: {
      ...jobRest,
      hasClaimPhoto: Boolean(claimPhotoKey),
      usageType,
      categoryLabel: PRINT_CATEGORY_LABELS[job.category],
      fulfillmentLabel: PRINT_FULFILLMENT_LABELS[job.fulfillmentStatus],
      balanceCentavos,
      paymentStatus
    },
    payments: payments.results
  };
}
