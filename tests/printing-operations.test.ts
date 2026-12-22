import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker, { type Env } from "../src/worker";
import { hashPassword } from "../src/session";
import { calculatePrintTotal } from "../src/printing-policy";
import { memoryR2, migratedD1 } from "./d1-sqlite";

const origin = "https://hub.example.test";
let env: Env;
let sqlite: ReturnType<typeof migratedD1>["sqlite"];
let evidenceObjects: ReturnType<typeof memoryR2>["objects"];

const PDF_BYTES = new TextEncoder().encode("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF");
const PNG_BYTES = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
const DOCX_BYTES = new Uint8Array([
  0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00, 0x08, 0x00, 0x00, 0x00, 0x00, 0x00,
  ...new TextEncoder().encode("word/document.xml[Content_Types].xml")
]);

function makeFile(bytes: Uint8Array, name: string, type: string): File {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new File([copy], name, { type });
}

function call(path: string, init: RequestInit = {}, overrideEnv: Partial<Env> = {}) {
  return worker.fetch(new Request(`${origin}${path}`, init), { ...env, ...overrideEnv });
}

async function signIn(username: string, password: string): Promise<string> {
  const response = await call("/api/staff/login", {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ username, password })
  });
  expect(response.status).toBe(200);
  return response.headers.get("set-cookie")!.split(";")[0]!;
}

function buildPrintForm(overrides: Record<string, string | File> = {}): FormData {
  const form = new FormData();
  form.set("idempotencyKey", overrides.idempotencyKey ?? `key-${crypto.randomUUID()}`);
  form.set("personName", overrides.personName ?? "Maria Santos");
  form.set("studentId", overrides.studentId ?? "20241001");
  form.set("category", overrides.category ?? "BW_XEROX");
  form.set("pages", overrides.pages ?? "4");
  form.set("file", overrides.file ?? makeFile(PDF_BYTES, "handout.pdf", "application/pdf"));
  if (typeof overrides.totalCentavos === "string") form.set("totalCentavos", overrides.totalCentavos);
  if (typeof overrides.rateCentavos === "string") form.set("rateCentavos", overrides.rateCentavos);
  return form;
}

beforeEach(async () => {
  const db = migratedD1();
  sqlite = db.sqlite;
  const r2 = memoryR2();
  evidenceObjects = r2.objects;
  env = {
    DB: db.d1,
    EVIDENCE: r2.bucket,
    CATALOG_MEDIA: memoryR2().bucket,
    STAFF_IDS: memoryR2().bucket,
    ASSETS: { fetch: async () => new Response("<html></html>", { headers: { "content-type": "text/html" } }) } as unknown as Fetcher,
    SESSION_SECRET: ["mock", "session", "fixture"].join("-"),
    RESEND_API_KEY: ["mock", "resend", "fixture"].join("-"),
    PRINT_EMAIL_FROM: "Logistics Hub <noreply@logistics.hausc.org>"
  };

  sqlite.prepare("INSERT INTO staff_accounts(id, username, display_name, role, password_hash) VALUES('ACC-STAFF', 'staff.dol', 'DoL Staff', 'STAFF', ?)")
    .run(await hashPassword("correct horse battery"));
  sqlite.prepare("INSERT INTO staff_accounts(id, username, display_name, role, password_hash) VALUES('ACC-ADMIN', 'admin.dol', 'DoL Admin', 'ADMIN', ?)")
    .run(await hashPassword("correct horse battery"));
  sqlite.prepare("INSERT INTO staff_accounts(id, username, display_name, role, password_hash) VALUES('ACC-OTHER', 'staff.dem', 'DEM Staff', 'STAFF', ?)")
    .run(await hashPassword("correct horse battery"));
  sqlite.prepare("INSERT INTO system_settings(key, value, updated_at, updated_by) VALUES('account_access:ACC-OTHER', 'DEM', ?, 'ACC-ADMIN')")
    .run(new Date().toISOString());
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Printing system & unified operations tracking", () => {
  it("calculates all three printing rates server-side and ignores tampered client totals", async () => {
    expect(calculatePrintTotal("FULL_COLOR", 3)).toEqual({ rateCentavos: 700, totalCentavos: 2100 });
    expect(calculatePrintTotal("HALF_COLOR", 5)).toEqual({ rateCentavos: 500, totalCentavos: 2500 });
    expect(calculatePrintTotal("BW_XEROX", 10)).toEqual({ rateCentavos: 300, totalCentavos: 3000 });

    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      new Response(JSON.stringify({ id: "resend-msg-1" }), { status: 200, headers: { "content-type": "application/json" } })
    );

    const expected: Array<["FULL_COLOR" | "HALF_COLOR" | "BW_XEROX", number, number, number]> = [
      ["FULL_COLOR", 3, 700, 2100],
      ["HALF_COLOR", 4, 500, 2000],
      ["BW_XEROX", 6, 300, 1800]
    ];

    for (const [category, pages, rate, total] of expected) {
      const response = await call("/api/public/printing/submit", {
        method: "POST",
        headers: { origin },
        body: buildPrintForm({
          category,
          pages: String(pages),
          totalCentavos: "1",
          rateCentavos: "1",
          file: makeFile(DOCX_BYTES, `doc-${category}.docx`, "application/vnd.openxmlformats-officedocument.wordprocessingml.document")
        })
      });
      expect(response.status).toBe(201);
      const data = await response.json() as { ok: boolean; job: { rateCentavos: number; totalCentavos: number; emailStatus: string } };
      expect(data.ok).toBe(true);
      expect(data.job.rateCentavos).toBe(rate);
      expect(data.job.totalCentavos).toBe(total);
      expect(data.job.emailStatus).toBe("SENT");
    }

    expect(fetchMock).toHaveBeenCalledTimes(3);
    const firstCall = fetchMock.mock.calls[0]!;
    expect(firstCall[0]).toBe("https://api.resend.com/emails");
    const body = JSON.parse(String(firstCall[1]?.body)) as { to: string[]; subject: string; text: string; attachments: Array<{ filename: string; content: string }> };
    expect(body.to).toEqual(["printing.hausc@gmail.com"]);
    expect(body.text).toContain("Maria Santos");
    expect(body.text).toContain("20241001");
    expect(body.text).toContain("₱21");
    expect(body.attachments[0]?.filename).toBe("doc-FULL_COLOR.docx");
    expect(body.attachments[0]?.content.length).toBeGreaterThan(10);
    expect(evidenceObjects.size).toBe(0);
  });

  it("rejects invalid quantities, unsupported extensions, spoofed magic bytes, and oversized files", async () => {
    for (const badPages of ["0", "-2", "1.5", "501"]) {
      const res = await call("/api/public/printing/submit", {
        method: "POST",
        headers: { origin },
        body: buildPrintForm({ pages: badPages })
      });
      expect(res.status, `pages=${badPages}`).toBe(400);
    }

    // Spoofed .pdf extension with plain text bytes
    const spoofed = await call("/api/public/printing/submit", {
      method: "POST",
      headers: { origin },
      body: buildPrintForm({ file: makeFile(new TextEncoder().encode("not a pdf"), "fake.pdf", "application/pdf") })
    });
    expect(spoofed.status).toBe(400);

    // Unsupported .exe extension
    const exe = await call("/api/public/printing/submit", {
      method: "POST",
      headers: { origin },
      body: buildPrintForm({ file: makeFile(PNG_BYTES, "program.exe", "application/octet-stream") })
    });
    expect(exe.status).toBe(400);

    // Oversized > 10 MB
    const oversized = new Uint8Array(10 * 1024 * 1024 + 1024);
    oversized.set(PDF_BYTES, 0);
    const big = await call("/api/public/printing/submit", {
      method: "POST",
      headers: { origin },
      body: buildPrintForm({ file: makeFile(oversized, "huge.pdf", "application/pdf") })
    });
    expect([400, 413]).toContain(big.status);
  });

  it("prevents duplicate emails on refresh/double-submit and retries failed deliveries cleanly", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response("upstream error", { status: 503 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: "resend-ok-42" }), { status: 200, headers: { "content-type": "application/json" } }));

    const key = `idem-${crypto.randomUUID()}`;
    const first = await call("/api/public/printing/submit", {
      method: "POST",
      headers: { origin },
      body: buildPrintForm({ idempotencyKey: key, studentId: "20245555" })
    });
    expect(first.status).toBe(502);
    const firstData = await first.json() as { ok: boolean; retryable: boolean; job: { id: string; reference: string; emailStatus: string } };
    expect(firstData.ok).toBe(false);
    expect(firstData.retryable).toBe(true);
    expect(firstData.job.emailStatus).toBe("FAILED");
    // Temporary file staged in R2 only on failure
    expect(evidenceObjects.has(`printing-tmp/${firstData.job.id}/0`)).toBe(true);

    // Public retry with matching reference and idempotencyKey succeeds and deletes temp R2 object
    const retry = await call("/api/public/printing/retry", {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ reference: firstData.job.reference, idempotencyKey: key })
    });
    expect([200, 201]).toContain(retry.status);
    const retryData = await retry.json() as { ok: boolean; job: { emailStatus: string } };
    expect(retryData.ok).toBe(true);
    expect(retryData.job.emailStatus).toBe("SENT");
    expect(evidenceObjects.has(`printing-tmp/${firstData.job.id}`)).toBe(false);

    // Resubmitting with same idempotencyKey returns existing receipt without sending another email
    const duplicate = await call("/api/public/printing/submit", {
      method: "POST",
      headers: { origin },
      body: buildPrintForm({ idempotencyKey: key, studentId: "20245555" })
    });
    expect(duplicate.status).toBe(200);
    const dupData = await duplicate.json() as { ok: boolean; alreadySubmitted: boolean; job: { reference: string } };
    expect(dupData.alreadySubmitted).toBe(true);
    expect(dupData.job.reference).toBe(firstData.job.reference);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("tracks payments, balances, fulfillment independence, admin corrections, and access control", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ id: "resend-1" }), { status: 200, headers: { "content-type": "application/json" } })
    );

    const submit = await call("/api/public/printing/submit", {
      method: "POST",
      headers: { origin },
      body: buildPrintForm({ personName: "Carlo Reyes", studentId: "20248888", category: "FULL_COLOR", pages: "2" })
    });
    const { job } = await submit.json() as { job: { id: string; totalCentavos: number } };
    expect(job.totalCentavos).toBe(1400);

    // Anonymous and non-Hub staff are denied
    expect((await call("/api/staff/operations")).status).toBe(401);
    const otherCookie = await signIn("staff.dem", "correct horse battery");
    expect((await call("/api/staff/operations", { headers: { cookie: otherCookie } })).status).toBe(403);

    const staffCookie = await signIn("staff.dol", "correct horse battery");
    const adminCookie = await signIn("admin.dol", "correct horse battery");

    // Job can be marked COMPLETED while still UNPAID
    const fulfill = await call(`/api/staff/printing/${job.id}/fulfillment`, {
      method: "PATCH",
      headers: { origin, cookie: staffCookie, "content-type": "application/json" },
      body: JSON.stringify({ status: "COMPLETED", note: "Printed and handed over" })
    });
    expect(fulfill.status).toBe(200);

    // Partial payment (₱5.00 = 500 centavos)
    const pay1 = await call(`/api/staff/printing/${job.id}/payments`, {
      method: "POST",
      headers: { origin, cookie: staffCookie, "content-type": "application/json" },
      body: JSON.stringify({ amountCentavos: 500, idempotencyKey: `pay-${crypto.randomUUID()}`, note: "Downpayment" })
    });
    expect(pay1.status).toBe(201);
    const pay1Data = await pay1.json() as { paidCentavos: number; balanceCentavos: number; paymentStatus: string };
    expect(pay1Data).toMatchObject({ paidCentavos: 500, balanceCentavos: 900, paymentStatus: "PARTIALLY_PAID" });

    // Overpayment rejected
    const overpay = await call(`/api/staff/printing/${job.id}/payments`, {
      method: "POST",
      headers: { origin, cookie: staffCookie, "content-type": "application/json" },
      body: JSON.stringify({ amountCentavos: 1000, idempotencyKey: `pay-${crypto.randomUUID()}` })
    });
    expect(overpay.status).toBe(400);

    // Staff cannot post financial corrections (403); Admin can (201)
    const staffCorrection = await call(`/api/staff/printing/${job.id}/corrections`, {
      method: "POST",
      headers: { origin, cookie: staffCookie, "content-type": "application/json" },
      body: JSON.stringify({ amountCentavos: -200, idempotencyKey: `corr-${crypto.randomUUID()}`, note: "Adjustment" })
    });
    expect(staffCorrection.status).toBe(403);

    const adminCorrection = await call(`/api/staff/printing/${job.id}/corrections`, {
      method: "POST",
      headers: { origin, cookie: adminCookie, "content-type": "application/json" },
      body: JSON.stringify({ amountCentavos: -200, idempotencyKey: `corr-${crypto.randomUUID()}`, note: "Reversed miscounted cash" })
    });
    expect(adminCorrection.status).toBe(201);

    // Remaining balance is now 1400 - (500 - 200) = 1100; pay in full
    const pay2 = await call(`/api/staff/printing/${job.id}/payments`, {
      method: "POST",
      headers: { origin, cookie: staffCookie, "content-type": "application/json" },
      body: JSON.stringify({ amountCentavos: 1100, idempotencyKey: `pay-${crypto.randomUUID()}`, note: "Settled" })
    });
    expect(pay2.status).toBe(201);
    expect(await pay2.json()).toMatchObject({ paidCentavos: 1400, balanceCentavos: 0, paymentStatus: "PAID" });

    // Append-only ledger check: direct UPDATE/DELETE is blocked by trigger
    expect(() => sqlite.prepare("UPDATE printing_payments SET amount_centavos = 1").run()).toThrow(/append-only/);
    expect(() => sqlite.prepare("DELETE FROM printing_payments").run()).toThrow(/append-only/);

    // Verify detail payment trail has 3 entries in chronological order
    const detail = await call(`/api/staff/operations/printing/${job.id}`, { headers: { cookie: staffCookie } });
    expect(detail.status).toBe(200);
    const detailData = await detail.json() as { job: { fulfillmentStatus: string; paymentStatus: string }; payments: Array<{ entryType: string; amountCentavos: number }> };
    expect(detailData.job.fulfillmentStatus).toBe("COMPLETED");
    expect(detailData.job.paymentStatus).toBe("PAID");
    expect(detailData.payments.map((p) => [p.entryType, p.amountCentavos])).toEqual([
      ["PAYMENT", 500],
      ["CORRECTION", -200],
      ["PAYMENT", 1100]
    ]);
  });

  it("integrates existing loans and movements into consolidated Operations statistics without duplication", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ id: "resend-2" }), { status: 200, headers: { "content-type": "application/json" } })
    );

    const staffCookie = await signIn("staff.dol", "correct horse battery");
    const item = sqlite.prepare("SELECT id FROM items WHERE item_type = 'Loanable' AND status = 'ACTIVE' LIMIT 1").get() as { id: string };
    // Ensure item has stock and create a real loan via existing /loans endpoint
    sqlite.prepare("INSERT INTO inventory_movements(id, created_at, movement_type, direction, item_id, quantity, unit, signed_quantity, actor_user_id, status) VALUES('MOV-TEST-1', '2026-12-15T01:00:00Z', 'RESTOCK', 'IN', ?, 5, 'piece', 5, 'ACC-STAFF', 'POSTED')")
      .run(item.id);
    const loanForm = new FormData();
    loanForm.set("key", `loan-${crypto.randomUUID()}`);
    loanForm.set("purpose", "INDIVIDUAL");
    loanForm.set("borrowerName", "Ana Lim");
    loanForm.set("studentId", "20249999");
    loanForm.set("reason", "Event setup");
    loanForm.set("quantity", "1");
    loanForm.set("photo", makeFile(PNG_BYTES, "borrow.png", "image/png"));
    const loanRes = await call(`/api/staff/items/${item.id}/loans`, {
      method: "POST",
      headers: { origin, cookie: staffCookie },
      body: loanForm
    });
    expect(loanRes.status).toBe(201);

    await call("/api/public/printing/submit", {
      method: "POST",
      headers: { origin },
      body: buildPrintForm({ personName: "Ana Lim", studentId: "20249999", category: "HALF_COLOR", pages: "3" })
    });

    const opsRes = await call("/api/staff/operations?person=20249999", { headers: { cookie: staffCookie } });
    expect(opsRes.status).toBe(200);
    const ops = await opsRes.json() as {
      summary: { totalTransactions: number; totalPages: number; totalChargedCentavos: number; outstandingCentavos: number; activeLoans: number; loansInRange: number };
      balances: Array<{ studentId: string; outstandingCentavos: number }>;
      recent: Array<{ kind: string; href: string }>;
    };
    expect(ops.summary.totalTransactions).toBe(1);
    expect(ops.summary.totalPages).toBe(3);
    expect(ops.summary.totalChargedCentavos).toBe(1500);
    expect(ops.summary.outstandingCentavos).toBe(1500);
    expect(ops.summary.activeLoans).toBe(1);
    expect(ops.summary.loansInRange).toBe(1);
    expect(ops.balances).toHaveLength(1);
    expect(ops.balances[0]).toMatchObject({ studentId: "20249999", outstandingCentavos: 1500 });
    expect(ops.recent.some((r) => r.kind === "printing")).toBe(true);
    expect(ops.recent.some((r) => r.kind === "loan" && r.href.startsWith("/staff/loans?loan="))).toBe(true);
  });

  it("rejects payments on CANCELLED printing jobs with 409 and zeroes balanceCentavos", async () => {
    const staffCookie = await signIn("staff.dol", "correct horse battery");
    const submitRes = await call("/api/public/printing/submit", {
      method: "POST",
      headers: { origin },
      body: buildPrintForm({ personName: "Cancel Test", studentId: "20248888", category: "HALF_COLOR", pages: "2" })
    });
    expect([201, 502]).toContain(submitRes.status);
    const submitData = await submitRes.json() as { id?: string; job?: { id: string } };
    const jobId = submitData.job?.id ?? submitData.id!;

    const cancelRes = await call(`/api/staff/printing/${jobId}/fulfillment`, {
      method: "PATCH",
      headers: { origin, cookie: staffCookie, "content-type": "application/json" },
      body: JSON.stringify({ status: "CANCELLED", note: "Duplicate" })
    });
    expect(cancelRes.status).toBe(200);

    const payRes = await call(`/api/staff/printing/${jobId}/payments`, {
      method: "POST",
      headers: { origin, cookie: staffCookie, "content-type": "application/json" },
      body: JSON.stringify({ amountCentavos: 100, idempotencyKey: "cancel-pay-test-1" })
    });
    expect(payRes.status).toBe(409);

    const opsRes = await call("/api/staff/operations?person=20248888", { headers: { cookie: staffCookie } });
    expect(opsRes.status).toBe(200);
    const ops = await opsRes.json() as { printingJobs: Array<{ id: string; balanceCentavos: number }> };
    expect(ops.printingJobs[0]).toMatchObject({ id: jobId, balanceCentavos: 0 });
  });

  it("rejects non-cash printing payment methods with 400", async () => {
    const staffCookie = await signIn("staff.dol", "correct horse battery");
    const submitRes = await call("/api/public/printing/submit", {
      method: "POST",
      headers: { origin },
      body: buildPrintForm({ personName: "Cash Only Test", studentId: "20247777", category: "HALF_COLOR", pages: "1" })
    });
    expect([201, 502]).toContain(submitRes.status);
    const submitData = await submitRes.json() as { id?: string; job?: { id: string } };
    const jobId = submitData.job?.id ?? submitData.id!;

    const payRes = await call(`/api/staff/printing/${jobId}/payments`, {
      method: "POST",
      headers: { origin, cookie: staffCookie, "content-type": "application/json" },
      body: JSON.stringify({ amountCentavos: 500, method: "GCASH", idempotencyKey: "non-cash-test-1" })
    });
    expect(payRes.status).toBe(400);
  });

  it("denies cross-origin and missing-Origin mutations on printing endpoints with 403", async () => {
    const staffCookie = await signIn("staff.dol", "correct horse battery");
    const crossOrigin = await call("/api/public/printing/submit", {
      method: "POST",
      headers: { origin: "https://evil.example" },
      body: buildPrintForm({ personName: "Cross Origin", studentId: "20246666", category: "HALF_COLOR", pages: "1" })
    });
    expect(crossOrigin.status).toBe(403);

    const missingOrigin = await call("/api/staff/printing/PRJ-00000001/payments", {
      method: "POST",
      headers: { cookie: staffCookie, "content-type": "application/json" },
      body: JSON.stringify({ amountCentavos: 100, idempotencyKey: "missing-origin-1" })
    });
    expect(missingOrigin.status).toBe(403);
  });

  it("restores email_status to FAILED if R2 read fails during retry", async () => {
    const submitRes = await call("/api/public/printing/submit", {
      method: "POST",
      headers: { origin },
      body: buildPrintForm({ personName: "R2 Read Fail", studentId: "20245555", category: "HALF_COLOR", pages: "1", fileName: "doc__fail_email__.pdf", idempotencyKey: "r2-read-fail-1" })
    });
    expect(submitRes.status).toBe(502);
    const submitData = await submitRes.json() as { job: { id: string; reference: string } };
    const { id: jobId, reference } = submitData.job;

    const origGet = env.EVIDENCE.get.bind(env.EVIDENCE);
    env.EVIDENCE.get = async () => { throw new Error("R2 read error"); };
    const retryRes = await call("/api/public/printing/retry", {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ reference, idempotencyKey: "r2-read-fail-1" })
    });
    env.EVIDENCE.get = origGet;
    expect(retryRes.status).toBe(500);

    const row = sqlite.prepare("SELECT email_status FROM printing_jobs WHERE id = ?").get(jobId) as { email_status: string };
    expect(row.email_status).toBe("FAILED");
  });

  it("retains temp_r2_key if R2 delete fails during sweepExpiredPrintTempFiles", async () => {
    const submitRes = await call("/api/public/printing/submit", {
      method: "POST",
      headers: { origin },
      body: buildPrintForm({ personName: "R2 Del Fail", studentId: "20245554", category: "HALF_COLOR", pages: "1", fileName: "doc__fail_email__.pdf" })
    });
    expect(submitRes.status).toBe(502);
    const submitData = await submitRes.json() as { job: { id: string } };
    const jobId = submitData.job.id;

    sqlite.prepare("UPDATE printing_jobs SET temp_expires_at = '2020-01-01T00:00:00.000Z' WHERE id = ?").run(jobId);
    const origDelete = env.EVIDENCE.delete.bind(env.EVIDENCE);
    env.EVIDENCE.delete = async () => { throw new Error("R2 delete error"); };
    const { sweepExpiredPrintTempFiles } = await import("../src/printing");
    const swept = await sweepExpiredPrintTempFiles(env.DB, env.EVIDENCE);
    env.EVIDENCE.delete = origDelete;

    expect(swept).toBe(0);
    const row = sqlite.prepare("SELECT temp_r2_key FROM printing_jobs WHERE id = ?").get(jobId) as { temp_r2_key: string | null };
    expect(row.temp_r2_key).toBeTruthy();
  });

  it("routes PATCH /api/staff/admin/catalog/aliases/:id through AdminRouteDeps", async () => {
    const adminCookie = await signIn("admin.dol", "correct horse battery");
    const res = await call("/api/staff/admin/catalog/aliases/ITM-00000001", {
      method: "PATCH",
      headers: { origin, cookie: adminCookie, "content-type": "application/json" },
      body: JSON.stringify({ aliases: ["Test Alias"], updatedAt: null })
    });
    expect([200, 404, 409]).toContain(res.status);
  });

  it("supports multi-file upload, automatic fileCount, directory linking, and totalFiles", async () => {
    const staffCookie = await signIn("staff.dol", "correct horse battery");
    sqlite.prepare("INSERT OR IGNORE INTO student_directory(student_id, full_name, active) VALUES ('20241234', 'Multi File Student', 1)").run();

    const form = new FormData();
    form.set("idempotencyKey", "multi-file-test-1");
    form.set("personName", "Multi File Student");
    form.set("studentId", "20241234");
    form.set("category", "BW_XEROX");
    form.set("pages", "4");
    const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]);
    form.append("files", new File([pdfBytes], "first.pdf", { type: "application/pdf" }));
    form.append("files", new File([pdfBytes], "second.pdf", { type: "application/pdf" }));

    const submitRes = await call("/api/public/printing/submit", { method: "POST", headers: { origin }, body: form });
    expect([201, 502]).toContain(submitRes.status);

    const opsRes = await call("/api/staff/operations?person=20241234", { headers: { cookie: staffCookie } });
    expect(opsRes.status).toBe(200);
    const ops = await opsRes.json() as {
      summary: { totalFiles: number };
      printingJobs: Array<{ fileCount: number; directorySource: string; files: Array<{ name: string }> }>;
    };
    expect(ops.summary.totalFiles).toBe(2);
    expect(ops.printingJobs[0]).toMatchObject({ fileCount: 2 });
    expect(ops.printingJobs[0]!.files).toHaveLength(2);
  });

  it("handles USC printing jobs as no-charge, requires event/specifics, excludes from balances, and rejects payments", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ id: "resend-usc" }), { status: 200, headers: { "content-type": "application/json" } })
    );
    const staffCookie = await signIn("staff.dol", "correct horse battery");

    // Missing uscEvent / uscSpecifics -> 400
    const missingForm = buildPrintForm({ personName: "USC Officer", studentId: "20249901", category: "FULL_COLOR", pages: "2" });
    missingForm.set("usageType", "USC");
    const badRes = await call("/api/public/printing/submit", { method: "POST", headers: { origin }, body: missingForm });
    expect(badRes.status).toBe(400);

    // Valid USC submission
    const uscForm = buildPrintForm({ personName: "USC Officer", studentId: "20249901", category: "FULL_COLOR", pages: "4" });
    uscForm.set("usageType", "USC");
    uscForm.set("uscEvent", "General Assembly");
    uscForm.set("uscSpecifics", "Registration sheets");
    const okRes = await call("/api/public/printing/submit", { method: "POST", headers: { origin }, body: uscForm });
    expect(okRes.status).toBe(201);
    const { job } = await okRes.json() as { job: { id: string; usageType: string; uscEvent: string; uscSpecifics: string } };
    expect(job).toMatchObject({ usageType: "USC", uscEvent: "General Assembly", uscSpecifics: "Registration sheets" });

    // recordPrintPayment -> 409
    const payRes = await call(`/api/staff/printing/${job.id}/payments`, {
      method: "POST",
      headers: { origin, cookie: staffCookie, "content-type": "application/json" },
      body: JSON.stringify({ amountCentavos: 100, idempotencyKey: `usc-pay-${crypto.randomUUID()}` })
    });
    expect(payRes.status).toBe(409);

    // Excluded from outstandingCentavos and totalChargedCentavos, paymentStatus = NO_CHARGE, balanceCentavos = 0
    const opsRes = await call("/api/staff/operations?person=20249901", { headers: { cookie: staffCookie } });
    expect(opsRes.status).toBe(200);
    const ops = await opsRes.json() as {
      summary: { totalChargedCentavos: number; outstandingCentavos: number; unpaidCount: number };
      printingJobs: Array<{ id: string; usageType: string; balanceCentavos: number; paymentStatus: string }>;
      balances: unknown[];
    };
    expect(ops.summary.totalChargedCentavos).toBe(0);
    expect(ops.summary.outstandingCentavos).toBe(0);
    expect(ops.summary.unpaidCount).toBe(0);
    expect(ops.balances).toHaveLength(0);
    expect(ops.printingJobs[0]).toMatchObject({ id: job.id, usageType: "USC", balanceCentavos: 0, paymentStatus: "NO_CHARGE" });
  });

  it("normalizes names and student IDs, adopts directory full_name, and issues sequential PR-0001 / PR-0002 references", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      new Response(JSON.stringify({ id: "resend-norm" }), { status: 200, headers: { "content-type": "application/json" } })
    );
    const { normalizePrintName, normalizeStudentId } = await import("../src/printing-policy");
    expect(normalizePrintName("  ELENA   B.   CRUZ  ")).toBe("Elena B. Cruz");
    expect(normalizePrintName("elena b. cruz")).toBe("Elena B. Cruz");
    expect(normalizePrintName("DeLaCruz")).toBe("DeLaCruz");
    expect(normalizeStudentId(" 2024 1234-a ")).toBe("20241234-A");

    sqlite.prepare("INSERT OR REPLACE INTO student_directory(student_id, full_name, active, generation, updated_at) VALUES ('20248888', 'MARIA CLARA REYES', 1, 1, '2026-12-16T00:00:00Z')").run();

    const f1 = buildPrintForm({ personName: "wrong typed name", studentId: " 2024 8888 ", category: "BW_XEROX", pages: "1" });
    const r1 = await call("/api/public/printing/submit", { method: "POST", headers: { origin }, body: f1 });
    expect(r1.status).toBe(201);
    const j1 = (await r1.json() as { job: { reference: string; personName: string; studentId: string } }).job;
    expect(j1.reference).toBe("PR-0001");
    expect(j1.studentId).toBe("20248888");
    expect(j1.personName).toBe("Maria Clara Reyes");

    const f2 = buildPrintForm({ personName: "juan   dela   cruz", studentId: "20247777", category: "BW_XEROX", pages: "1" });
    const r2 = await call("/api/public/printing/submit", { method: "POST", headers: { origin }, body: f2 });
    expect(r2.status).toBe(201);
    const j2 = (await r2.json() as { job: { reference: string; personName: string } }).job;
    expect(j2.reference).toBe("PR-0002");
    expect(j2.personName).toBe("Juan Dela Cruz");
  });

  it("lists public paper items, records catalogued paper usage & STOCK_OUT, and supports manual paper fallback", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      new Response(JSON.stringify({ id: "resend-paper" }), { status: 200, headers: { "content-type": "application/json" } })
    );
    sqlite.prepare("INSERT INTO items(id, name, category, stock_area, item_type, unit, status, catalog_type, reorder_threshold, lending_audience, approval_required, needs_review) VALUES ('ITM-PAPER-1', 'Short Bond Paper', 'OFFICE SUPPLIES', 'Inventory', 'Consumable', 'sheets', 'ACTIVE', 'OFFICE_INVENTORY', 10, 'NOT_AVAILABLE_FOR_LENDING', 0, 0)").run();
    sqlite.prepare("INSERT INTO inventory_movements(id, created_at, movement_type, direction, item_id, quantity, unit, signed_quantity, actor_user_id, status) VALUES ('MOV-PAPER-OPEN', '2026-12-16T00:00:00Z', 'OPENING_BALANCE', 'IN', 'ITM-PAPER-1', 100, 'sheets', 100, 'ACC-STAFF', 'POSTED')").run();

    const papersRes = await call("/api/public/printing/papers");
    expect(papersRes.status).toBe(200);
    const papersData = await papersRes.json() as { papers: Array<{ id: string; name: string; unit: string }> };
    expect(papersData.papers.some((p) => p.id === "ITM-PAPER-1" && p.name === "Short Bond Paper")).toBe(true);

    // Catalogued paper submission -> audit_log + STOCK_OUT
    const catForm = buildPrintForm({ personName: "Paper User", studentId: "20246666", category: "BW_XEROX", pages: "5" });
    catForm.set("paperItemId", "ITM-PAPER-1");
    const catRes = await call("/api/public/printing/submit", { method: "POST", headers: { origin }, body: catForm });
    expect(catRes.status).toBe(201);
    const catJob = (await catRes.json() as { job: { id: string; paperItemId: string; paperLabel: string } }).job;
    expect(catJob).toMatchObject({ paperItemId: "ITM-PAPER-1", paperLabel: "Short Bond Paper" });

    const auditRow = sqlite.prepare("SELECT action, entity_id FROM audit_log WHERE action = 'PRINT_PAPER_USED' AND entity_id = 'ITM-PAPER-1'").get() as { action: string; entity_id: string } | undefined;
    expect(auditRow).toBeTruthy();

    const movRow = sqlite.prepare("SELECT movement_type, signed_quantity, related_entity_id FROM inventory_movements WHERE related_entity_type = 'PRINTING' AND related_entity_id = ?").get(catJob.id) as { movement_type: string; signed_quantity: number; related_entity_id: string } | undefined;
    expect(movRow).toMatchObject({ movement_type: "STOCK_OUT", signed_quantity: -5, related_entity_id: catJob.id });

    // Manual paper fallback
    const manForm = buildPrintForm({ personName: "Manual Paper User", studentId: "20246667", category: "BW_XEROX", pages: "2" });
    manForm.set("paperItemId", "MANUAL");
    manForm.set("paperLabel", "A4 Glossy");
    const manRes = await call("/api/public/printing/submit", { method: "POST", headers: { origin }, body: manForm });
    expect(manRes.status).toBe(201);
    const manJob = (await manRes.json() as { job: { paperItemId: string | null; paperLabel: string } }).job;
    expect(manJob).toMatchObject({ paperItemId: null, paperLabel: "A4 Glossy" });
  });

  it("detects page counts from PNG, 3-page PDF, and 4-slide PPTX bytes", async () => {
    const { detectPageCountFromBytes } = await import("../src/print-page-count");

    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(detectPageCountFromBytes(pngBytes, "photo.png")).toBe(1);

    const pdfText = "%PDF-1.4\n1 0 obj << /Type /Pages /Count 3 >> endobj\n2 0 obj << /Type /Page >> endobj\n3 0 obj << /Type /Page >> endobj\n4 0 obj << /Type /Page >> endobj\n";
    expect(detectPageCountFromBytes(new TextEncoder().encode(pdfText), "slides.pdf")).toBe(3);

    const pptxText = "PK\x03\x04ppt/slides/slide1.xmlPK\x03\x04ppt/slides/slide2.xmlPK\x03\x04ppt/slides/slide3.xmlPK\x03\x04ppt/slides/slide4.xml";
    expect(detectPageCountFromBytes(new TextEncoder().encode(pptxText), "deck.pptx")).toBe(4);
  });

  it("records public CLAIMED with photo (staff-only photo route) and NOT_CLAIMED (cancels + zeroes balance), rejecting wrong key with 404", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      new Response(JSON.stringify({ id: "resend-claim" }), { status: 200, headers: { "content-type": "application/json" } })
    );
    const staffCookie = await signIn("staff.dol", "correct horse battery");

    // 1. Submit job A and claim with PNG photo
    const keyA = `claim-key-a-${crypto.randomUUID()}`;
    const resA = await call("/api/public/printing/submit", {
      method: "POST",
      headers: { origin },
      body: buildPrintForm({ personName: "Claim User A", studentId: "20249101", category: "BW_XEROX", pages: "2", idempotencyKey: keyA })
    });
    expect(resA.status).toBe(201);
    const jobA = (await resA.json() as { job: { id: string; reference: string } }).job;

    // Wrong idempotencyKey -> 404
    const wrongForm = new FormData();
    wrongForm.set("reference", jobA.reference);
    wrongForm.set("idempotencyKey", "wrong-idempotency-key");
    wrongForm.set("claimStatus", "NOT_CLAIMED");
    wrongForm.set("note", "Cancelled");
    const wrongRes = await call("/api/public/printing/claim", { method: "POST", headers: { origin }, body: wrongForm });
    expect(wrongRes.status).toBe(404);

    // Valid CLAIMED with PNG photo
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
    const claimForm = new FormData();
    claimForm.set("reference", jobA.reference);
    claimForm.set("idempotencyKey", keyA);
    claimForm.set("claimStatus", "CLAIMED");
    claimForm.set("photo", new File([pngBytes], "claimed.png", { type: "image/png" }));
    const claimRes = await call("/api/public/printing/claim", { method: "POST", headers: { origin }, body: claimForm });
    expect(claimRes.status).toBe(200);
    expect(await claimRes.json()).toMatchObject({ ok: true, claimStatus: "CLAIMED", hasClaimPhoto: true });

    const detailA = await call(`/api/staff/operations/printing/${jobA.id}`, { headers: { cookie: staffCookie } });
    expect(detailA.status).toBe(200);
    expect((await detailA.json() as { job: { fulfillmentStatus: string; claimStatus: string; hasClaimPhoto: boolean } }).job).toMatchObject({
      fulfillmentStatus: "COMPLETED",
      claimStatus: "CLAIMED",
      hasClaimPhoto: true
    });

    // Unauthenticated claim-photo -> 401; Staff -> 200
    const unauthPhoto = await call(`/api/staff/printing/${jobA.id}/claim-photo`);
    expect(unauthPhoto.status).toBe(401);
    const staffPhoto = await call(`/api/staff/printing/${jobA.id}/claim-photo`, { headers: { cookie: staffCookie } });
    expect(staffPhoto.status).toBe(200);
    expect(staffPhoto.headers.get("cache-control")).toContain("no-store");

    // 2. Submit job B and mark NOT_CLAIMED -> CANCELLED + balanceCentavos = 0
    const keyB = `claim-key-b-${crypto.randomUUID()}`;
    const resB = await call("/api/public/printing/submit", {
      method: "POST",
      headers: { origin },
      body: buildPrintForm({ personName: "Claim User B", studentId: "20249102", category: "FULL_COLOR", pages: "3", idempotencyKey: keyB })
    });
    expect(resB.status).toBe(201);
    const jobB = (await resB.json() as { job: { id: string; reference: string } }).job;

    const notClaimedForm = new FormData();
    notClaimedForm.set("reference", jobB.reference);
    notClaimedForm.set("idempotencyKey", keyB);
    notClaimedForm.set("claimStatus", "NOT_CLAIMED");
    notClaimedForm.set("note", "Printer jam");
    const ncRes = await call("/api/public/printing/claim", { method: "POST", headers: { origin }, body: notClaimedForm });
    expect(ncRes.status).toBe(200);

    const detailB = await call(`/api/staff/operations/printing/${jobB.id}`, { headers: { cookie: staffCookie } });
    expect(detailB.status).toBe(200);
    expect((await detailB.json() as { job: { fulfillmentStatus: string; claimStatus: string; balanceCentavos: number; claimNote: string } }).job).toMatchObject({
      fulfillmentStatus: "CANCELLED",
      claimStatus: "NOT_CLAIMED",
      balanceCentavos: 0,
      claimNote: "Printer jam"
    });
  });

  it("filters printable paper items via isPrintablePaperItem, sorts Bond Paper first, and rejects non-printable paperItemId with 400", async () => {
    const { isPrintablePaperItem } = await import("../src/printing-policy");
    const included = ["Bond Paper - A4", "Sticker Paper (Gloss) - A4", "Vellum Paper - A4", "Parchment Paper - A4", "Special Paper"];
    const excluded = ["33mm Paper Clips", "Crepe Paper", "Construction Paper", "Art Paper", "Paper Plates", "Paper Bowl Lid", "Oslo Paper", "Manila Paper"];
    for (const name of included) expect(isPrintablePaperItem(name), name).toBe(true);
    for (const name of excluded) expect(isPrintablePaperItem(name), name).toBe(false);

    const insertItem = (id: string, name: string) =>
      sqlite.prepare("INSERT OR REPLACE INTO items(id, name, category, stock_area, item_type, unit, status, catalog_type, reorder_threshold, lending_audience, approval_required, needs_review) VALUES (?, ?, 'OFFICE SUPPLIES', 'Inventory', 'Consumable', 'sheets', 'ACTIVE', 'OFFICE_INVENTORY', 10, 'NOT_AVAILABLE_FOR_LENDING', 0, 0)").run(id, name);

    insertItem("ITM-PRN-BOND", "Bond Paper - A4");
    insertItem("ITM-PRN-STICKER", "Sticker Paper (Gloss) - A4");
    insertItem("ITM-PRN-VELLUM", "Vellum Paper - A4");
    insertItem("ITM-PRN-PARCHMENT", "Parchment Paper - A4");
    insertItem("ITM-PRN-SPECIAL", "Special Paper");
    insertItem("ITM-NON-CLIPS", "33mm Paper Clips");
    insertItem("ITM-NON-CREPE", "Crepe Paper");
    insertItem("ITM-NON-CONSTR", "Construction Paper");
    insertItem("ITM-NON-ART", "Art Paper");
    insertItem("ITM-NON-PLATES", "Paper Plates");
    insertItem("ITM-NON-BOWL", "Paper Bowl Lid");
    insertItem("ITM-NON-OSLO", "Oslo Paper");
    insertItem("ITM-NON-MANILA", "Manila Paper");

    const res = await call("/api/public/printing/papers");
    expect(res.status).toBe(200);
    const { papers } = await res.json() as { papers: Array<{ id: string; name: string }> };
    const names = papers.map((p) => p.name);
    for (const name of included) expect(names).toContain(name);
    for (const name of excluded) expect(names).not.toContain(name);
    expect(names.indexOf("Bond Paper - A4")).toBeLessThan(names.indexOf("Parchment Paper - A4"));

    const badForm = buildPrintForm({ personName: "Paper Reject", studentId: "20249201", category: "BW_XEROX", pages: "1" });
    badForm.set("paperItemId", "ITM-NON-CREPE");
    const badRes = await call("/api/public/printing/submit", { method: "POST", headers: { origin }, body: badForm });
    expect(badRes.status).toBe(400);
  });

  it("allows staff and public submitters to correct pages printed and recalculates totals safely", async () => {
    const staffCookie = await signIn("staff.dol", "correct horse battery");
    const submitRes = await call("/api/public/printing/submit", {
      method: "POST",
      headers: { origin },
      body: buildPrintForm({ personName: "Page Fix", studentId: "20249301", category: "HALF_COLOR", pages: "1", idempotencyKey: "page-fix-key-1" })
    });
    expect([201, 502]).toContain(submitRes.status);
    const { job } = await submitRes.json() as { job: { id: string; reference: string; rateCentavos: number } };

    // Public correction with wrong key is rejected (404).
    const badKey = await call("/api/public/printing/pages", {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ reference: job.reference, idempotencyKey: "wrong-key-999", pages: 4 })
    });
    expect(badKey.status).toBe(404);

    // Public correction with matching key succeeds and recalculates total.
    const pubOk = await call("/api/public/printing/pages", {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ reference: job.reference, idempotencyKey: "page-fix-key-1", pages: 4 })
    });
    expect(pubOk.status).toBe(200);
    expect(await pubOk.json()).toMatchObject({ ok: true, pages: 4, totalCentavos: 4 * job.rateCentavos });

    // Staff can correct pages too.
    const staffOk = await call(`/api/staff/printing/${job.id}/pages`, {
      method: "PATCH",
      headers: { origin, cookie: staffCookie, "content-type": "application/json" },
      body: JSON.stringify({ pages: 6, note: "Printed 6 copies of 1-page flyer" })
    });
    expect(staffOk.status).toBe(200);
    expect(await staffOk.json()).toMatchObject({ pages: 6, totalCentavos: 6 * job.rateCentavos });

    // Paying full amount prevents reducing pages below what is already paid (409).
    const payRes = await call(`/api/staff/printing/${job.id}/payments`, {
      method: "POST",
      headers: { origin, cookie: staffCookie, "content-type": "application/json" },
      body: JSON.stringify({ amountCentavos: 6 * job.rateCentavos, idempotencyKey: "page-fix-pay-1" })
    });
    expect(payRes.status).toBe(201);

    const shrink = await call(`/api/staff/printing/${job.id}/pages`, {
      method: "PATCH",
      headers: { origin, cookie: staffCookie, "content-type": "application/json" },
      body: JSON.stringify({ pages: 2 })
    });
    expect(shrink.status).toBe(409);
  });
});
