import "./operations.css";
import {
  PRINT_FULFILLMENT_LABELS,
  PRINT_FULFILLMENT_STATUSES,
  PRINT_PAYMENT_LABELS,
  type PrintEmailStatus,
  type PrintFulfillmentStatus,
  type PrintPaymentStatus,
  type PrintUsageType,
  formatPesos
} from "./printing-policy";
import { type Session, loadSession, shell } from "./staff-shell";
import {
  ApiError,
  CREST,
  MARK,
  type Html,
  api,
  emptyState,
  expired,
  failure,
  formatDateTime,
  html,
  icon,
  mount,
  onLeave,
  sheet as createSheet,
  sheetContent,
  toast,
  writeParams
} from "./ui";

type View = "overview" | "jobs" | "balances" | "poster";

type PrintingJob = {
  id: string;
  reference: string;
  personName: string;
  studentId: string;
  usageType?: PrintUsageType;
  uscEvent?: string | null;
  uscSpecifics?: string | null;
  paperItemId?: string | null;
  paperLabel?: string | null;
  category: string;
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
  claimStatus?: "CLAIMED" | "NOT_CLAIMED" | null;
  claimNote?: string | null;
  claimedAt?: string | null;
  hasClaimPhoto?: boolean;
  notes: string | null;
  createdAt: string;
};

type PersonBalance = {
  studentId: string;
  personName: string;
  jobCount: number;
  totalPages: number;
  totalFiles?: number;
  totalChargedCentavos: number;
  totalPaidCentavos: number;
  outstandingCentavos: number;
  unpaidJobs: number;
  partialJobs: number;
  paidJobs: number;
  latestJobAt: string;
};

type RecentOperation = {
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

type OperationsPayload = {
  filters: { from?: string; to?: string; person?: string; type: string; paymentStatus: string };
  summary: {
    totalTransactions: number;
    totalPages: number;
  totalFiles?: number;
    totalChargedCentavos: number;
    totalPaidCentavos: number;
    outstandingCentavos: number;
    sentCount: number;
    failedEmailCount: number;
    unpaidCount: number;
    partialCount: number;
    paidCount: number;
    activeLoans: number;
    loansInRange: number;
    returnedLoans: number;
    overdueLoans: number;
    stockMovementsInRange: number;
    selfServiceInRange: number;
    pendingSelfService: number;
  };
  printingJobs: PrintingJob[];
  balances: PersonBalance[];
  recent: RecentOperation[];
};

type JobDetailPayload = {
  job: PrintingJob & { emailAttempts: number; updatedAt: string };
  payments: Array<{
    id: string;
    entryType: "PAYMENT" | "CORRECTION";
    amountCentavos: number;
    note: string | null;
    recordedAt: string;
    recordedByName: string;
  }>;
};

const VIEWS: Record<View, string> = {
  overview: "Overview",
  jobs: "Printing jobs",
  balances: "Individual balances",
  poster: "Printing QR poster"
};

const PRINT_URL = "logistics.hausc.org/print";

function parseCentavosFromPesos(raw: string, allowNegative = false): number | null {
  const cleaned = raw.trim().replace(/,/g, "");
  if (!cleaned || !/^-?\d+(?:\.\d{1,2})?$/.test(cleaned)) return null;
  const num = Number(cleaned);
  if (!Number.isFinite(num)) return null;
  const centavos = Math.round(num * 100);
  if (!allowNegative && centavos <= 0) return null;
  if (allowNegative && centavos === 0) return null;
  return centavos;
}

function newKey(): string {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function paymentTagClass(status: PrintPaymentStatus): string {
  if (status === "PAID") return "tag--ok";
  if (status === "PARTIALLY_PAID") return "tag--gold";
  if (status === "NO_CHARGE") return "tag--gold";
  return "tag--warn";
}

function emailTagClass(status: PrintEmailStatus): string {
  if (status === "SENT") return "tag--ok";
  if (status === "FAILED") return "tag--bad";
  return "tag--warn";
}

function emailLabel(status: PrintEmailStatus): string {
  if (status === "SENT") return "Email sent";
  if (status === "FAILED") return "Email failed";
  return "Sending email";
}

export async function operationsWorkspace(): Promise<void> {
  const params = new URLSearchParams(window.location.search);
  const signedIn = await loadSession("operations");
  if (!signedIn) return;
  const session: Session = signedIn;
  const isAdmin = session.role === "ADMIN" || session.role === "OWNER";

  document.title = "Operations & transactions · Staff workspace";

  let view: View = (["overview", "jobs", "balances", "poster"] as const).includes(params.get("view") as View)
    ? (params.get("view") as View)
    : "overview";
  let from = params.get("from") ?? "";
  let to = params.get("to") ?? "";
  let person = params.get("person") ?? "";
  let type = params.get("type") ?? "all";
  let paymentStatus = params.get("paymentStatus") ?? "all";
  let openJobId = params.get("job") ?? "";
  let data: OperationsPayload | null = null;
  let loading = true;
  let errorMessage = "";
  let left = false;

  onLeave(() => { left = true; });

  shell(session, "operations", html`
    <header class="page-header">
      <div class="page-header__title">
        <h1>Operations &amp; transactions</h1>
        <p id="op-subtitle">Printing charges, balances, loans, and stock activity in one place.</p>
      </div>
      <div class="page-header__actions">
        <a class="button button--secondary" href="/print" target="_blank" rel="noopener">Open printing page ${icon("external")}<span class="visually-hidden">(opens in a new tab)</span></a>
      </div>
    </header>
    <div class="views" id="op-views" role="group" aria-label="Operations views"></div>
    <form class="op-filters" id="op-filters">
      <div class="field"><label for="op-from">From date</label><input id="op-from" name="from" type="date" value="${from}" /></div>
      <div class="field"><label for="op-to">To date</label><input id="op-to" name="to" type="date" value="${to}" /></div>
      <div class="field"><label for="op-person">Person or Student ID</label><input id="op-person" name="person" type="search" maxlength="80" autocomplete="off" value="${person}" placeholder="Name or ID" /></div>
      <div class="field">
        <label for="op-type">Transaction type</label>
        <select id="op-type" name="type">
          <option value="all" ${type === "all" ? "selected" : ""}>Everything</option>
          <option value="printing" ${type === "printing" ? "selected" : ""}>Printing</option>
          <option value="loans" ${type === "loans" ? "selected" : ""}>Borrowing &amp; lending</option>
          <option value="stock" ${type === "stock" ? "selected" : ""}>Stock movements</option>
          <option value="self_service" ${type === "self_service" ? "selected" : ""}>Self-Service</option>
        </select>
      </div>
      <div class="field">
        <label for="op-payment">Payment status</label>
        <select id="op-payment" name="paymentStatus">
          <option value="all" ${paymentStatus === "all" ? "selected" : ""}>All statuses</option>
          <option value="UNPAID" ${paymentStatus === "UNPAID" ? "selected" : ""}>Unpaid</option>
          <option value="PARTIALLY_PAID" ${paymentStatus === "PARTIALLY_PAID" ? "selected" : ""}>Partially paid</option>
          <option value="PAID" ${paymentStatus === "PAID" ? "selected" : ""}>Paid</option>
          <option value="NO_CHARGE" ${paymentStatus === "NO_CHARGE" ? "selected" : ""}>USC (no charge)</option>
        </select>
      </div>
      <div class="op-filters__actions">
        <button type="submit" class="button button--primary">Apply</button>
        <button type="button" class="button button--ghost" id="op-reset">Clear</button>
      </div>
    </form>
    <div id="op-body" aria-busy="true"></div>
    <dialog class="sheet" id="op-sheet" aria-labelledby="sheet-title"></dialog>
  `);

  const viewsEl = document.querySelector<HTMLElement>("#op-views")!;
  const filtersForm = document.querySelector<HTMLFormElement>("#op-filters")!;
  const bodyEl = document.querySelector<HTMLElement>("#op-body")!;
  const dialogEl = document.querySelector<HTMLDialogElement>("#op-sheet")!;
  const panel = createSheet(dialogEl, {
    onClose: () => {
      if (openJobId) {
        openJobId = "";
        writeParams({ job: null });
      }
    }
  });

  function renderTabs(): void {
    mount(viewsEl, html`${(Object.keys(VIEWS) as View[]).map((key) =>
      html`<button type="button" class="view-tab" data-view="${key}" aria-pressed="${String(view === key)}">${VIEWS[key]}</button>`
    )}`);
    filtersForm.hidden = view === "poster";
  }

  function queryString(): string {
    const q = new URLSearchParams();
    if (from) q.set("from", from);
    if (to) q.set("to", to);
    if (person) q.set("person", person);
    if (type !== "all") q.set("type", type);
    if (paymentStatus !== "all") q.set("paymentStatus", paymentStatus);
    return q.toString();
  }

  async function refresh(): Promise<void> {
    loading = true;
    errorMessage = "";
    renderBody();
    try {
      const qs = queryString();
      const result = await api<OperationsPayload>(`/api/staff/operations${qs ? `?${qs}` : ""}`);
      if (left) return;
      data = result;
      loading = false;
      renderBody();
      if (openJobId && !dialogEl.open) void openJobSheet(openJobId);
    } catch (error) {
      if (left) return;
      loading = false;
      if (error instanceof ApiError && error.status === 401) { expired(); return; }
      errorMessage = failure(error);
      renderBody();
    }
  }

  async function retryJobEmail(jobId: string): Promise<void> {
    try {
      const result = await api<{ ok: boolean; error?: string }>(`/api/staff/printing/${jobId}/retry-email`, { method: "POST" });
      toast(result.ok ? "Printing email delivered." : (result.error ?? "Email retry failed."), result.ok ? "ok" : "error");
      await refresh();
      if (dialogEl.open && openJobId === jobId) await openJobSheet(jobId);
    } catch (error) {
      toast(failure(error), "error");
    }
  }

  async function openJobSheet(jobId: string, opener?: Element | null): Promise<void> {
    openJobId = jobId;
    writeParams({ job: jobId });
    mount(dialogEl, sheetContent("Printing transaction", "Loading details…", html`<p class="muted">Loading transaction and payment history…</p>`));
    if (!dialogEl.open) panel.open(opener);

    try {
      const detail = await api<JobDetailPayload>(`/api/staff/operations/printing/${jobId}`);
      if (left || openJobId !== jobId) return;
      const job = detail.job;
      const remainingPesos = (job.balanceCentavos / 100).toFixed(2);
      const paymentKey = newKey();
      const correctionKey = newKey();

      mount(dialogEl, sheetContent(
        `Reference ${job.reference}`,
        `${job.personName} (${job.studentId})`,
        html`
          <dl class="print-summary__list">
            <div class="print-summary__item"><dt>Purpose</dt><dd>${job.usageType === "USC" ? html`<span class="tag tag--gold">USC</span> Recorded for USC consumption` : "Personal use"}</dd></div>
            ${job.usageType === "USC" && job.uscEvent ? html`<div class="print-summary__item"><dt>USC event</dt><dd>${job.uscEvent}</dd></div>` : ""}
            ${job.usageType === "USC" && job.uscSpecifics ? html`<div class="print-summary__item"><dt>Specifics</dt><dd>${job.uscSpecifics}</dd></div>` : ""}
            <div class="print-summary__item"><dt>Printing type</dt><dd>${job.categoryLabel}</dd></div>
            ${job.paperLabel ? html`<div class="print-summary__item"><dt>Paper / size</dt><dd>${job.paperItemId ? html`<a href="/staff/items?item=${encodeURIComponent(job.paperItemId)}" data-route>${job.paperLabel}</a>` : job.paperLabel}</dd></div>` : ""}
            <div class="print-summary__item"><dt>Pages &amp; rate</dt><dd>${job.pages} × ${formatPesos(job.rateCentavos)}</dd></div>
            <div class="print-summary__item"><dt>Total charge</dt><dd>${job.usageType === "USC" ? "₱0 (USC — no charge)" : formatPesos(job.totalCentavos)}</dd></div>
            <div class="print-summary__item"><dt>Collected</dt><dd>${formatPesos(job.paidCentavos)}</dd></div>
            <div class="print-summary__item"><dt>Outstanding balance</dt><dd><strong>${formatPesos(job.balanceCentavos)}</strong></dd></div>
            <div class="print-summary__item"><dt>Payment status</dt><dd><span class="tag ${paymentTagClass(job.paymentStatus)}">${PRINT_PAYMENT_LABELS[job.paymentStatus]}</span></dd></div>
            <div class="print-summary__item"><dt>Email delivery</dt><dd><span class="tag ${emailTagClass(job.emailStatus)}">${emailLabel(job.emailStatus)}</span>${job.emailLastError ? html` <span class="muted">· ${job.emailLastError}</span>` : ""}</dd></div>
            <div class="print-summary__item"><dt>Attached file</dt><dd>${job.fileName}</dd></div>
            <div class="print-summary__item"><dt>Submitted</dt><dd>${formatDateTime(job.createdAt)}</dd></div>
          </dl>

          ${job.emailStatus === "FAILED" ? html`
            <div class="op-sheet-section">
              <button type="button" class="button button--secondary" id="sheet-retry-email">Retry email delivery</button>
            </div>
          ` : ""}

          ${job.claimStatus || job.hasClaimPhoto ? html`
            <section class="op-sheet-section" aria-labelledby="sheet-claim-title">
              <h3 id="sheet-claim-title">Claim &amp; documentation</h3>
              <p>
                <span class="tag ${job.claimStatus === "CLAIMED" ? "tag--ok" : "tag--warn"}">${job.claimStatus === "CLAIMED" ? "Claimed" : "Not claimed"}</span>
                ${job.claimedAt ? html` <span class="muted">· ${formatDateTime(job.claimedAt)}</span>` : ""}
              </p>
              ${job.claimNote ? html`<p class="muted">${job.claimNote}</p>` : ""}
              ${job.hasClaimPhoto ? html`<p><img src="/api/staff/printing/${job.id}/claim-photo" alt="Print claim documentation photo" style="max-width:100%;max-height:260px;border-radius:var(--radius);border:1px solid var(--line)" /></p>` : ""}
            </section>
          ` : ""}

          <section class="op-sheet-section" aria-labelledby="sheet-fulfillment-title">
            <h3 id="sheet-fulfillment-title">Printing fulfillment</h3>
            <form class="op-sheet-form" id="sheet-fulfillment-form">
              <div class="op-sheet-form__row">
                <div class="field">
                  <label for="sheet-fulfillment-status">Status</label>
                  <select id="sheet-fulfillment-status" name="status">
                    ${PRINT_FULFILLMENT_STATUSES.map((st) => html`<option value="${st}" ${job.fulfillmentStatus === st ? "selected" : ""}>${PRINT_FULFILLMENT_LABELS[st]}</option>`)}
                  </select>
                </div>
                <div class="field">
                  <label for="sheet-fulfillment-note">Note (optional)</label>
                  <input id="sheet-fulfillment-note" name="note" maxlength="300" autocomplete="off" value="${job.notes ?? ""}" placeholder="Printed and claimed" />
                </div>
              </div>
              <button type="submit" class="button button--secondary">Save fulfillment status</button>
            </form>
          </section>

          <section class="op-sheet-section" aria-labelledby="sheet-pages-title">
            <h3 id="sheet-pages-title">Correct pages printed</h3>
            <p class="op-note">Use this if a 1-page upload was printed multiple times or actual printed pages differed from submission.</p>
            <form class="op-sheet-form" id="sheet-pages-form">
              <div class="op-sheet-form__row">
                <div class="field">
                  <label for="sheet-pages-count">Actual pages printed</label>
                  <input id="sheet-pages-count" name="pages" type="number" inputmode="numeric" min="1" max="500" step="1" value="${job.pages}" required />
                </div>
                <div class="field">
                  <label for="sheet-pages-note">Reason (optional)</label>
                  <input id="sheet-pages-note" name="note" maxlength="300" autocomplete="off" placeholder="e.g. 1-page file printed 5 copies" />
                </div>
              </div>
              <div style="display:flex;flex-wrap:wrap;gap:.75rem;align-items:center">
                <button type="submit" class="button button--secondary">Update pages</button>
                <span class="muted" id="sheet-pages-preview">
                  ${job.usageType === "USC" ? "₱0 (USC — no charge)" : `Total: ${formatPesos(job.totalCentavos)} (${formatPesos(job.rateCentavos)} / page)`}
                </span>
              </div>
            </form>
          </section>

          <section class="op-sheet-section" aria-labelledby="sheet-payment-title">
            <h3 id="sheet-payment-title">Cash payment (cash only)</h3>
            ${job.usageType === "USC"
              ? html`<p class="muted">USC use — recorded for consumption only, no payment required</p>`
              : html`
                <p class="op-note">Printing payments are cash only at the Logistics Hub office.</p>
                ${job.balanceCentavos > 0 ? html`
                  <form class="op-sheet-form" id="sheet-payment-form">
                    <div class="op-sheet-form__row">
                      <div class="field">
                        <label for="sheet-payment-amount">Amount in pesos (max ${formatPesos(job.balanceCentavos)})</label>
                        <input id="sheet-payment-amount" name="amount" type="text" inputmode="decimal" value="${remainingPesos}" required />
                      </div>
                      <div class="field">
                        <label for="sheet-payment-note">Note (optional)</label>
                        <input id="sheet-payment-note" name="note" maxlength="300" autocomplete="off" placeholder="Cash at office" />
                      </div>
                    </div>
                    <div class="op-filters__actions">
                      <button type="submit" class="button button--primary">Record payment</button>
                    </div>
                  </form>
                ` : html`<p class="muted">This job is paid in full.</p>`}
              `}
          </section>

          ${isAdmin ? html`
            <section class="op-sheet-section" aria-labelledby="sheet-correction-title">
              <h3 id="sheet-correction-title">Financial correction (administrators)</h3>
              <form class="op-sheet-form" id="sheet-correction-form">
                <div class="op-sheet-form__row">
                  <div class="field">
                    <label for="sheet-correction-amount">Adjustment in pesos (e.g. -5.00)</label>
                    <input id="sheet-correction-amount" name="amount" type="text" inputmode="decimal" placeholder="-5.00" required />
                  </div>
                  <div class="field">
                    <label for="sheet-correction-note">Reason (required)</label>
                    <input id="sheet-correction-note" name="note" maxlength="300" autocomplete="off" placeholder="Overpayment reversal" required />
                  </div>
                </div>
                <button type="submit" class="button button--ghost">Post auditable correction</button>
              </form>
            </section>
          ` : ""}

          <section class="op-sheet-section" aria-labelledby="sheet-history-title">
            <h3 id="sheet-history-title">Payment &amp; correction history</h3>
            ${detail.payments.length === 0
              ? html`<p class="muted">No payments recorded yet.</p>`
              : html`<ul class="op-history">${detail.payments.map((entry) => html`
                  <li class="op-history__item">
                    <div>
                      <strong>${entry.entryType === "CORRECTION" ? "Correction" : "Payment"} · ${formatPesos(entry.amountCentavos)}</strong>
                      <p class="muted" style="margin:.125rem 0 0">${entry.recordedByName} · ${formatDateTime(entry.recordedAt)}${entry.note ? ` · ${entry.note}` : ""}</p>
                    </div>
                  </li>
                `)}</ul>`}
          </section>
        `
      ));

      dialogEl.querySelector<HTMLButtonElement>("#sheet-retry-email")?.addEventListener("click", () => void retryJobEmail(jobId));

      dialogEl.querySelector<HTMLFormElement>("#sheet-fulfillment-form")?.addEventListener("submit", async (event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget as HTMLFormElement);
        try {
          await api(`/api/staff/printing/${jobId}/fulfillment`, {
            method: "PATCH",
            body: JSON.stringify({ status: form.get("status"), note: form.get("note") || null })
          });
          await refresh();
          await openJobSheet(jobId);
          toast("Fulfillment status saved.", "ok");
        } catch (error) {
          toast(failure(error), "error");
        }
      });

      dialogEl.querySelector<HTMLInputElement>("#sheet-pages-count")?.addEventListener("input", (event) => {
        const val = Number((event.currentTarget as HTMLInputElement).value);
        const preview = dialogEl.querySelector<HTMLElement>("#sheet-pages-preview");
        if (!preview) return;
        if (job.usageType === "USC") {
          preview.textContent = "₱0 (USC — no charge)";
        } else if (Number.isInteger(val) && val >= 1 && val <= 500) {
          preview.textContent = `Total: ${formatPesos(val * job.rateCentavos)} (${formatPesos(job.rateCentavos)} / page)`;
        } else {
          preview.textContent = "Enter 1–500 pages";
        }
      });

      dialogEl.querySelector<HTMLFormElement>("#sheet-pages-form")?.addEventListener("submit", async (event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget as HTMLFormElement);
        const pages = Number(form.get("pages"));
        if (!Number.isInteger(pages) || pages < 1 || pages > 500) {
          toast("Enter a whole number of pages from 1 to 500.", "error");
          return;
        }
        try {
          await api(`/api/staff/printing/${jobId}/pages`, {
            method: "PATCH",
            body: JSON.stringify({ pages, note: form.get("note") || null })
          });
          await refresh();
          await openJobSheet(jobId);
          toast("Page count updated.", "ok");
        } catch (error) {
          toast(failure(error), "error");
        }
      });

      dialogEl.querySelector<HTMLFormElement>("#sheet-payment-form")?.addEventListener("submit", async (event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget as HTMLFormElement);
        const amountCentavos = parseCentavosFromPesos(String(form.get("amount") ?? ""), false);
        if (amountCentavos === null) {
          toast("Enter a valid positive peso amount (for example 10 or 10.50).", "error");
          return;
        }
        const note = String(form.get("note") ?? "");
        const storageKey = `lh:op:${jobId}:payment:${amountCentavos}:${note}`;
        let persistedKey = paymentKey;
        try {
          const existing = sessionStorage.getItem(storageKey);
          if (existing) persistedKey = existing;
          else sessionStorage.setItem(storageKey, persistedKey);
        } catch { /* ignore storage errors */ }
        try {
          await api(`/api/staff/printing/${jobId}/payments`, {
            method: "POST",
            body: JSON.stringify({ amountCentavos, idempotencyKey: persistedKey, note: note || null })
          });
          try { sessionStorage.removeItem(storageKey); } catch { /* ignore */ }
          toast("Payment recorded.", "ok");
          await refresh();
          await openJobSheet(jobId);
        } catch (error) {
          toast(failure(error), "error");
        }
      });

      dialogEl.querySelector<HTMLFormElement>("#sheet-correction-form")?.addEventListener("submit", async (event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget as HTMLFormElement);
        const amountCentavos = parseCentavosFromPesos(String(form.get("amount") ?? ""), true);
        if (amountCentavos === null) {
          toast("Enter a non-zero signed peso amount (for example -5.00).", "error");
          return;
        }
        const note = String(form.get("note") ?? "");
        const storageKey = `lh:op:${jobId}:correction:${amountCentavos}:${note}`;
        let persistedKey = correctionKey;
        try {
          const existing = sessionStorage.getItem(storageKey);
          if (existing) persistedKey = existing;
          else sessionStorage.setItem(storageKey, persistedKey);
        } catch { /* ignore storage errors */ }
        try {
          await api(`/api/staff/printing/${jobId}/corrections`, {
            method: "POST",
            body: JSON.stringify({ amountCentavos, idempotencyKey: persistedKey, note })
          });
          try { sessionStorage.removeItem(storageKey); } catch { /* ignore */ }
          toast("Correction posted.", "ok");
          await refresh();
          await openJobSheet(jobId);
        } catch (error) {
          toast(failure(error), "error");
        }
      });
    } catch (error) {
      if (left) return;
      mount(dialogEl, sheetContent("Printing transaction", "Unavailable", html`<p class="muted">${failure(error)}</p>`));
    }
  }

  function renderPoster(): Html {
    return html`
      <div class="op-poster-preview">
        <div class="op-poster" id="printing-poster">
          <div class="poster__lockup">${CREST}<span class="poster__rule" aria-hidden="true"></span>${MARK}</div>
          <p class="poster__kicker">HAU USC Department of Logistics</p>
          <h2 class="poster__title">Printing submission</h2>
          <img class="op-poster__qr" src="/qr/logistics-printing.svg" alt="QR code that opens ${PRINT_URL}" width="41" height="41" />
          <p class="poster__cta">Scan to upload files for printing</p>
          <p class="poster__sub">Full-coloured ₱7 · Half-coloured ₱5 · Black-and-white ₱3 per page</p>
          <p class="op-poster__url">${PRINT_URL}</p>
        </div>
      </div>
      <div class="op-poster-actions">
        <button type="button" class="button button--primary" id="op-print-poster">Print poster</button>
        <a class="button button--secondary" href="/qr/logistics-printing.svg" download>Download QR (vector)</a>
        <a class="button button--secondary" href="/qr/logistics-printing.png" download>Download QR (image)</a>
      </div>
      <p class="hint-line">${icon("info")}<span>Place this code beside the office computer. It opens ${PRINT_URL} and keeps the Self-Service QR code separate.</span></p>
    `;
  }

  function renderBody(): void {
    bodyEl.setAttribute("aria-busy", String(loading));
    if (view === "poster") {
      mount(bodyEl, renderPoster());
      bodyEl.querySelector<HTMLButtonElement>("#op-print-poster")?.addEventListener("click", () => window.print());
      return;
    }
    if (loading && !data) {
      mount(bodyEl, html`<div class="data-table-wrap" aria-hidden="true">${Array.from({ length: 6 }, () => html`<div class="skeleton-row"><span class="skeleton skeleton--text"></span><span class="skeleton skeleton--num"></span></div>`)}</div>`);
      return;
    }
    if (errorMessage && !data) {
      mount(bodyEl, emptyState("Could not load operations", errorMessage, html`<button type="button" class="button button--secondary" id="op-retry">Try again</button>`, "error", 2));
      bodyEl.querySelector<HTMLButtonElement>("#op-retry")?.addEventListener("click", () => void refresh());
      return;
    }
    if (!data) return;

    const s = data.summary;

    if (view === "overview") {
      mount(bodyEl, html`
        <section class="op-kpis" aria-label="Operations summary">
          <div class="op-kpi"><span class="op-kpi__label">Printing transactions</span><strong class="op-kpi__value">${s.totalTransactions.toLocaleString()}</strong><span class="op-kpi__sub">${(s.totalFiles ?? s.totalTransactions).toLocaleString()} total files · ${s.totalPages.toLocaleString()} pages</span></div>
          <div class="op-kpi"><span class="op-kpi__label">Total printing charges</span><strong class="op-kpi__value">${formatPesos(s.totalChargedCentavos)}</strong><span class="op-kpi__sub">${s.sentCount} emailed · ${s.failedEmailCount} failed</span></div>
          <div class="op-kpi"><span class="op-kpi__label">Payments collected</span><strong class="op-kpi__value">${formatPesos(s.totalPaidCentavos)}</strong><span class="op-kpi__sub">${s.paidCount} paid · ${s.partialCount} partial</span></div>
          <div class="op-kpi"><span class="op-kpi__label">Outstanding balances</span><strong class="op-kpi__value">${formatPesos(s.outstandingCentavos)}</strong><span class="op-kpi__sub">${s.unpaidCount} unpaid jobs</span></div>
          <div class="op-kpi"><span class="op-kpi__label">Borrowing &amp; lending</span><strong class="op-kpi__value">${s.activeLoans.toLocaleString()} out</strong><span class="op-kpi__sub">${s.loansInRange} in range · ${s.overdueLoans} overdue</span></div>
          <div class="op-kpi"><span class="op-kpi__label">Stock &amp; Self-Service</span><strong class="op-kpi__value">${s.stockMovementsInRange.toLocaleString()}</strong><span class="op-kpi__sub">${s.selfServiceInRange} phone records · ${s.pendingSelfService} waiting</span></div>
        </section>

        <nav class="op-modules" aria-label="Module shortcuts">
          <a class="button button--secondary" href="/staff/loans" data-route>Go to loans</a>
          <a class="button button--secondary" href="/staff/stock" data-route>Go to stock</a>
          <a class="button button--secondary" href="/staff/self-service" data-route>Go to Self-Service</a>
          <a class="button button--secondary" href="/staff/activity" data-route>Go to activity</a>
        </nav>

        <h2 style="margin:0 0 .75rem">Recent operational transactions</h2>
        ${data.recent.length === 0
          ? emptyState("No matching transactions", "Adjust the filters above or submit a new printing job.", html``)
          : html`<ul class="op-list">${data.recent.map((item) => html`
              <li class="op-row">
                <div class="op-row__main">
                  <p class="op-row__title">${item.title}</p>
                  <p class="op-row__meta">${item.detail}${item.person ? ` · ${item.person}` : ""} · ${formatDateTime(item.at)}</p>
                </div>
                <div class="op-row__end">
                  ${item.amountCentavos !== null ? html`<span class="op-row__amount">${formatPesos(item.amountCentavos)}</span>` : ""}
                  <span class="tag">${item.statusText}</span>
                  ${item.kind === "printing"
                    ? html`<button type="button" class="button button--secondary button--sm" data-open-job="${item.id}">Manage</button>`
                    : html`<a class="button button--ghost button--sm" href="${item.href}" data-route>Open</a>`}
                </div>
              </li>
            `)}</ul>`}
      `);
    } else if (view === "jobs") {
      mount(bodyEl, data.printingJobs.length === 0
        ? emptyState("No printing jobs found", "Submitted jobs from the QR printing page will appear here.", html``)
        : html`<ul class="op-list">${data.printingJobs.map((job) => html`
            <li class="op-row">
              <div class="op-row__main">
                <p class="op-row__title"><span class="mono">${job.reference}</span> · ${job.personName} (<span class="mono">${job.studentId}</span>)${job.usageType === "USC" ? html` <span class="tag tag--gold">USC</span>` : ""}</p>
                <p class="op-row__meta">${job.categoryLabel}${job.paperLabel ? ` · ${job.paperLabel}` : ""} · ${job.pages} ${job.pages === 1 ? "page" : "pages"} · ${job.fileName} · ${formatDateTime(job.createdAt)}${job.usageType === "USC" && job.uscEvent ? ` · ${job.uscEvent}${job.uscSpecifics ? ` — ${job.uscSpecifics}` : ""}` : ""}</p>
                <div class="op-badges">
                  <span class="tag ${emailTagClass(job.emailStatus)}">${emailLabel(job.emailStatus)}</span>
                  <span class="tag">${job.fulfillmentLabel}</span>
                  <span class="tag ${paymentTagClass(job.paymentStatus)}">${PRINT_PAYMENT_LABELS[job.paymentStatus]}</span>
                  ${job.claimStatus === "CLAIMED" ? html`<span class="tag tag--ok">Claimed</span>` : job.claimStatus === "NOT_CLAIMED" ? html`<span class="tag tag--warn">Not claimed</span>` : ""}
                </div>
              </div>
              <div class="op-row__end">
                <span class="op-row__amount">${job.usageType === "USC" ? "₱0 (USC)" : html`${formatPesos(job.totalCentavos)}${job.balanceCentavos > 0 ? html` <span class="muted">(${formatPesos(job.balanceCentavos)} due)</span>` : ""}`}</span>
                ${job.emailStatus === "FAILED" ? html`<button type="button" class="button button--secondary button--sm" data-retry-job="${job.id}">Retry email</button>` : ""}
                <button type="button" class="button button--primary button--sm" data-open-job="${job.id}">Details &amp; payments</button>
              </div>
            </li>
          `)}</ul>`);
    } else if (view === "balances") {
      mount(bodyEl, data.balances.length === 0
        ? emptyState("No individual balances yet", "Individual balances are grouped by Student ID once jobs are submitted.", html``)
        : html`<ul class="op-list">${data.balances.map((b) => html`
            <li class="op-row">
              <div class="op-row__main">
                <p class="op-row__title">${b.personName} · <span class="mono">${b.studentId}</span></p>
                <p class="op-row__meta">${b.jobCount} ${b.jobCount === 1 ? "job" : "jobs"} · ${b.totalPages} pages · Charged ${formatPesos(b.totalChargedCentavos)} · Paid ${formatPesos(b.totalPaidCentavos)}</p>
              </div>
              <div class="op-row__end">
                <span class="tag ${b.outstandingCentavos > 0 ? "tag--warn" : "tag--ok"}">${b.outstandingCentavos > 0 ? `${formatPesos(b.outstandingCentavos)} owed` : "Settled"}</span>
                <button type="button" class="button button--secondary button--sm" data-filter-person="${b.studentId}">View history</button>
              </div>
            </li>
          `)}</ul>`);
    }

    bodyEl.querySelectorAll<HTMLButtonElement>("[data-open-job]").forEach((btn) => {
      btn.addEventListener("click", () => void openJobSheet(btn.dataset.openJob!, btn));
    });
    bodyEl.querySelectorAll<HTMLButtonElement>("[data-retry-job]").forEach((btn) => {
      btn.addEventListener("click", () => void retryJobEmail(btn.dataset.retryJob!));
    });
    bodyEl.querySelectorAll<HTMLButtonElement>("[data-filter-person]").forEach((btn) => {
      btn.addEventListener("click", () => {
        person = btn.dataset.filterPerson ?? "";
        const personInput = document.querySelector<HTMLInputElement>("#op-person");
        if (personInput) personInput.value = person;
        view = "jobs";
        writeParams({ view, person });
        renderTabs();
        void refresh();
      });
    });
  }

  viewsEl.addEventListener("click", (event) => {
    const btn = (event.target as Element).closest<HTMLButtonElement>("[data-view]");
    if (!btn) return;
    view = btn.dataset.view as View;
    writeParams({ view });
    renderTabs();
    renderBody();
  });

  filtersForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const fd = new FormData(filtersForm);
    from = String(fd.get("from") ?? "").trim();
    to = String(fd.get("to") ?? "").trim();
    person = String(fd.get("person") ?? "").trim();
    type = String(fd.get("type") ?? "all");
    paymentStatus = String(fd.get("paymentStatus") ?? "all");
    writeParams({ from: from || null, to: to || null, person: person || null, type: type === "all" ? null : type, paymentStatus: paymentStatus === "all" ? null : paymentStatus });
    void refresh();
  });

  document.querySelector<HTMLButtonElement>("#op-reset")!.addEventListener("click", () => {
    from = "";
    to = "";
    person = "";
    type = "all";
    paymentStatus = "all";
    filtersForm.reset();
    (filtersForm.elements.namedItem("from") as HTMLInputElement).value = "";
    (filtersForm.elements.namedItem("to") as HTMLInputElement).value = "";
    (filtersForm.elements.namedItem("person") as HTMLInputElement).value = "";
    (filtersForm.elements.namedItem("type") as HTMLSelectElement).value = "all";
    (filtersForm.elements.namedItem("paymentStatus") as HTMLSelectElement).value = "all";
    writeParams({ from: null, to: null, person: null, type: null, paymentStatus: null });
    void refresh();
  });

  renderTabs();
  void refresh();
}
