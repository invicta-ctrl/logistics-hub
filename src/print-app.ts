import "./print.css";
import {
  ALLOWED_PRINT_ACCEPT,
  MAX_PRINT_PAGES,
  PRINT_CATEGORIES,
  PRINT_CATEGORY_LABELS,
  PRINT_DESTINATION_DEFAULT,
  PRINT_RATES_CENTAVOS,
  type PrintCategory,
  type PrintDraftProblems,
  calculatePrintTotal,
  formatPesos,
  validatePrintDraft
} from "./printing-policy";
import { CREST, MARK, type Html, app, html, icon, mount, onLeave } from "./ui";

type SubmitReceipt = {
  id: string;
  reference: string;
  personName: string;
  studentId: string;
  category: PrintCategory;
  categoryLabel: string;
  pages: number;
  rateCentavos: number;
  totalCentavos: number;
  fileName: string;
  fileSize: number;
  emailStatus: "PENDING" | "SENT" | "FAILED";
  emailError: string | null;
  emailSentAt: string | null;
  createdAt: string;
  alreadySubmitted?: boolean;
};

type SubmitState =
  | { kind: "editing" }
  | { kind: "sending" }
  | { kind: "sent"; receipt: SubmitReceipt }
  | { kind: "failed"; message: string; receipt?: SubmitReceipt; retryable: boolean };

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function newSubmissionKey(): string {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

export function printingPage(): void {
  document.title = "Printing submission · Department of Logistics";

  let personName = "";
  let studentId = "";
  let category: PrintCategory = "BW_XEROX";
  let pagesRaw = "1";
  let selectedFiles: File[] = [];
  function draftFingerprint(): string {
    const filesFp = selectedFiles.map((f) => `${f.name}:${f.size}`).join(",");
    return `${personName}|${studentId}|${category}|${pagesRaw}|${filesFp}`;
  }
  function loadOrCreateDraftKey(): string {
    try {
      const raw = sessionStorage.getItem("lh:print:draftKey");
      if (raw) {
        const parsed = JSON.parse(raw) as { fp?: string; key?: string };
        if (parsed.fp === draftFingerprint() && typeof parsed.key === "string" && parsed.key) return parsed.key;
      }
    } catch { /* ignore storage errors */ }
    const key = newSubmissionKey();
    saveDraftKey(key);
    return key;
  }
  function saveDraftKey(key: string): void {
    try {
      sessionStorage.setItem("lh:print:draftKey", JSON.stringify({ fp: draftFingerprint(), key }));
    } catch { /* ignore storage errors */ }
  }
  function clearDraftKey(): void {
    try {
      sessionStorage.removeItem("lh:print:draftKey");
    } catch { /* ignore storage errors */ }
  }
  let idempotencyKey = loadOrCreateDraftKey();
  let problems: PrintDraftProblems = {};
  let touchedSubmit = false;
  let state: SubmitState = { kind: "editing" };
  let left = false;

  const onOnlineChange = () => {
    if (!left) updateOfflineBanner();
  };
  window.addEventListener("online", onOnlineChange);
  window.addEventListener("offline", onOnlineChange);
  onLeave(() => {
    left = true;
    window.removeEventListener("online", onOnlineChange);
    window.removeEventListener("offline", onOnlineChange);
  });

  function parsedPages(): number | null {
    const n = Number(pagesRaw.trim());
    return Number.isInteger(n) && n >= 1 && n <= MAX_PRINT_PAGES ? n : null;
  }

  function estimate(): { rateText: string; totalText: string } {
    const rate = PRINT_RATES_CENTAVOS[category];
    const pages = parsedPages();
    if (pages === null) return { rateText: `${formatPesos(rate)} / page`, totalText: "Enter valid pages" };
    const { totalCentavos } = calculatePrintTotal(category, pages);
    return { rateText: `${formatPesos(rate)} / page`, totalText: formatPesos(totalCentavos) };
  }

  function validateCurrent(): PrintDraftProblems {
    return validatePrintDraft({
      personName,
      studentId,
      category,
      pages: pagesRaw,
      file: selectedFiles[0] ? { name: selectedFiles[0].name, size: selectedFiles.reduce((s, f) => s + f.size, 0) } : null
    });
  }

  function summaryHtml(): Html {
    const { rateText, totalText } = estimate();
    const pages = parsedPages();
    return html`<section class="print-summary" aria-labelledby="print-summary-title">
      <h2 id="print-summary-title">Confirmation summary</h2>
      <dl class="print-summary__list">
        <div class="print-summary__item"><dt>Printing type</dt><dd>${PRINT_CATEGORY_LABELS[category]}</dd></div>
        <div class="print-summary__item"><dt>Rate per page</dt><dd>${rateText}</dd></div>
        <div class="print-summary__item"><dt>Pages</dt><dd>${pages !== null ? pages : "—"}</dd></div>
        <div class="print-summary__item"><dt>Estimated total</dt><dd>${totalText}</dd></div>
        <div class="print-summary__item"><dt>Payment</dt><dd>Cash only at the Logistics Hub office</dd></div>
        <div class="print-summary__item"><dt>Files</dt><dd>${selectedFiles.length ? (selectedFiles.length === 1 ? `1 file · ${selectedFiles[0]!.name} (${formatFileSize(selectedFiles[0]!.size)})` : `${selectedFiles.length} files · ${selectedFiles[0]!.name} (+${selectedFiles.length - 1} more, ${formatFileSize(selectedFiles.reduce((s, f) => s + f.size, 0))})`) : "None selected yet"}</dd></div>
      </dl>
    </section>`;
  }

  function updateOfflineBanner(): void {
    const banner = document.querySelector<HTMLElement>("#print-offline");
    if (banner) banner.hidden = navigator.onLine;
  }

  function updateDynamicSummary(): void {
    const { totalText } = estimate();
    const estEl = document.querySelector<HTMLElement>("#print-estimate-value");
    if (estEl) estEl.textContent = totalText;
    const summaryContainer = document.querySelector<HTMLElement>("#print-summary-slot");
    if (summaryContainer) mount(summaryContainer, summaryHtml());
  }

  function resetForAnother(): void {
    personName = "";
    studentId = "";
    category = "BW_XEROX";
    pagesRaw = "1";
    selectedFiles = [];
    clearDraftKey();
    idempotencyKey = newSubmissionKey();
    saveDraftKey(idempotencyKey);
    problems = {};
    touchedSubmit = false;
    state = { kind: "editing" };
    render();
  }

  function markDraftEdited(): void {
    // Only allocate a new key after a completed/failed receipt or if editing changed inputs; keep same key across double-submit of identical inputs.
    if (state.kind === "sent" || state.kind === "failed") {
      clearDraftKey();
      idempotencyKey = newSubmissionKey();
      saveDraftKey(idempotencyKey);
      state = { kind: "editing" };
    } else {
      saveDraftKey(idempotencyKey);
    }
    if (touchedSubmit) {
      problems = validateCurrent();
      renderFieldErrors();
    }
    updateDynamicSummary();
  }

  function renderFieldErrors(): void {
    const fields: Array<keyof PrintDraftProblems> = ["personName", "studentId", "category", "pages", "file"];
    for (const key of fields) {
      const errEl = document.querySelector<HTMLElement>(`#err-${key}`);
      if (errEl) {
        errEl.textContent = problems[key] ?? "";
        errEl.hidden = !problems[key];
      }
    }
  }

  async function handleSubmit(): Promise<void> {
    if (state.kind === "sending") return;
    touchedSubmit = true;
    problems = validateCurrent();
    if (Object.keys(problems).length > 0) {
      render();
      const firstKey = (["personName", "studentId", "category", "pages", "file"] as const).find((k) => problems[k]);
      if (firstKey === "personName") document.querySelector<HTMLInputElement>("#print-name")?.focus();
      else if (firstKey === "studentId") document.querySelector<HTMLInputElement>("#print-student-id")?.focus();
      else if (firstKey === "pages") document.querySelector<HTMLInputElement>("#print-pages")?.focus();
      else if (firstKey === "file") document.querySelector<HTMLElement>("#print-file-btn")?.focus();
      return;
    }

    if (!navigator.onLine) {
      state = {
        kind: "failed",
        retryable: false,
        message: "You appear to be offline. Connect to the internet and try submitting again."
      };
      render();
      return;
    }

    state = { kind: "sending" };
    render();

    const form = new FormData();
    form.set("idempotencyKey", idempotencyKey);
    form.set("personName", personName.trim());
    form.set("studentId", studentId.trim().toUpperCase());
    form.set("category", category);
    form.set("pages", String(parsedPages()!));
    for (const f of selectedFiles) form.append("files", f);

    try {
      const response = await fetch("/api/public/printing/submit", {
        method: "POST",
        headers: { Origin: window.location.origin },
        body: form
      });
      const payload = await response.json().catch(() => null) as {
        ok?: boolean;
        alreadySubmitted?: boolean;
        retryable?: boolean;
        error?: string;
        job?: SubmitReceipt;
      } | null;

      if (left) return;

      if (response.ok && payload?.ok && payload.job) {
        state = { kind: "sent", receipt: { ...payload.job, alreadySubmitted: payload.alreadySubmitted } };
      } else {
        state = {
          kind: "failed",
          retryable: Boolean(payload?.retryable && payload?.job?.reference),
          receipt: payload?.job,
          message: payload?.error || "Could not send your printing request right now. Please try again."
        };
      }
    } catch {
      if (left) return;
      state = {
        kind: "failed",
        retryable: false,
        message: "Network error while sending your file. Check your connection and try again."
      };
    }
    render();
  }

  async function handleRetry(reference: string): Promise<void> {
    if (state.kind === "sending") return;
    if (!navigator.onLine) {
      state = {
        kind: "failed",
        retryable: true,
        receipt: state.kind === "failed" ? state.receipt : undefined,
        message: "You are offline. Reconnect to the internet before retrying email delivery."
      };
      render();
      return;
    }

    const previousReceipt = state.kind === "failed" ? state.receipt : undefined;
    state = { kind: "sending" };
    render();

    try {
      const response = await fetch("/api/public/printing/retry", {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: window.location.origin },
        body: JSON.stringify({ reference, idempotencyKey })
      });
      const payload = await response.json().catch(() => null) as {
        ok?: boolean;
        alreadySubmitted?: boolean;
        retryable?: boolean;
        error?: string;
        job?: SubmitReceipt;
      } | null;

      if (left) return;

      if (response.ok && payload?.ok && payload.job) {
        state = { kind: "sent", receipt: { ...payload.job, alreadySubmitted: payload.alreadySubmitted } };
      } else {
        state = {
          kind: "failed",
          retryable: Boolean(payload?.retryable ?? previousReceipt),
          receipt: payload?.job ?? previousReceipt,
          message: payload?.error || "Retry failed. Please ask Department of Logistics staff for assistance."
        };
      }
    } catch {
      if (left) return;
      state = {
        kind: "failed",
        retryable: true,
        receipt: previousReceipt,
        message: "Could not reach the server to retry email delivery."
      };
    }
    render();
  }

  function renderStatus(): Html {
    if (state.kind === "sent") {
      const r = state.receipt;
      return html`<section class="print-status print-status--ok" role="status" aria-live="polite">
        <div class="print-status__head">${icon("check")}<h2>${r.alreadySubmitted ? "Already submitted" : "Sent to printing desk"}</h2></div>
        <p>${r.alreadySubmitted
          ? `This printing request (${r.reference}) was already sent to ${PRINT_DESTINATION_DEFAULT}, so no duplicate email was sent.`
          : `Your file was emailed to ${PRINT_DESTINATION_DEFAULT}. Show reference ${r.reference} at the Logistics office when picking up or paying.`}</p>
        <dl class="print-summary__list">
          <div class="print-summary__item"><dt>Reference</dt><dd class="mono">${r.reference}</dd></div>
          <div class="print-summary__item"><dt>Name</dt><dd>${r.personName} (<span class="mono">${r.studentId}</span>)</dd></div>
          <div class="print-summary__item"><dt>Printing type</dt><dd>${r.categoryLabel}</dd></div>
          <div class="print-summary__item"><dt>Pages</dt><dd>${r.pages}</dd></div>
          <div class="print-summary__item"><dt>Total charge</dt><dd>${formatPesos(r.totalCentavos)}</dd></div>
          <div class="print-summary__item"><dt>Payment</dt><dd>Cash only at the Logistics Hub office</dd></div>
          <div class="print-summary__item"><dt>Attached file</dt><dd>${r.fileName}</dd></div>
        </dl>
        <div class="print-actions">
          <button type="button" class="button button--primary" id="print-another">Submit another file</button>
        </div>
      </section>`;
    }

    if (state.kind === "failed") {
      const ref = state.receipt?.reference;
      return html`<section class="print-status print-status--bad" role="alert">
        <div class="print-status__head">${icon("alert")}<h2>Email delivery did not complete</h2></div>
        <p>${state.message}</p>
        ${ref ? html`<p>Transaction reference: <strong class="mono">${ref}</strong></p>` : ""}
        <div class="print-actions">
          ${state.retryable && ref
            ? html`<button type="button" class="button button--primary" id="print-retry" data-ref="${ref}">Retry email delivery</button>`
            : html`<button type="button" class="button button--primary" id="print-resubmit">Try submitting again</button>`}
        </div>
      </section>`;
    }

    return html``;
  }

  function render(): void {
    const { totalText } = estimate();
    const busy = state.kind === "sending";
    const showingReceipt = state.kind === "sent";

    mount(app, html`
      <div class="print-page">
        <header class="site-header">
          <div class="container site-header__inner">
            <a class="site-header__brand" href="/" data-route aria-label="Department of Logistics HAU University Student Council home">${MARK}<span class="site-header__name" aria-hidden="true">Department of Logistics</span></a>
            <nav class="site-nav" aria-label="Main">
              <a class="site-nav__link site-nav__link--secondary" href="/lending" data-route>Lending Hub</a>
              <a class="site-nav__link site-nav__link--pill" href="/staff" data-route>Staff sign in</a>
            </nav>
          </div>
        </header>

        <main id="main-content" class="print-main">
          <header class="print-hero">
            <p class="print-hero__eyebrow">HAU USC Department of Logistics</p>
            <h1>Printing submission</h1>
            <p class="print-hero__lede">Send a document or image directly to the office printing inbox (${PRINT_DESTINATION_DEFAULT}) and get a transaction reference.</p>
          </header>

          <div class="print-offline" id="print-offline" role="status" ${navigator.onLine ? "hidden" : ""}>
            ${icon("cloudOff")}
            <span>You are currently offline. You can fill in your details now, and submit once your device is back online.</span>
          </div>

          ${renderStatus()}

          ${showingReceipt ? "" : html`
            <div class="print-card">
              <form class="print-form" id="print-form" novalidate>
                <div class="print-row">
                  <div class="field">
                    <label for="print-name">Full name</label>
                    <input id="print-name" name="personName" type="text" maxlength="120" autocomplete="name" required value="${personName}" placeholder="Your full name" />
                    <p class="print-error" id="err-personName" ${problems.personName ? "" : "hidden"}>${problems.personName ?? ""}</p>
                  </div>
                  <div class="field">
                    <label for="print-student-id">Student ID number</label>
                    <input id="print-student-id" name="studentId" type="text" maxlength="30" autocomplete="off" autocapitalize="characters" required value="${studentId}" placeholder="20241234" />
                    <p class="print-error" id="err-studentId" ${problems.studentId ? "" : "hidden"}>${problems.studentId ?? ""}</p>
                  </div>
                </div>

                <fieldset class="print-fieldset">
                  <legend>Printing option</legend>
                  <div class="print-options">
                    ${PRINT_CATEGORIES.map((opt) => html`
                      <label class="print-option">
                        <span class="print-option__left">
                          <input type="radio" name="category" value="${opt}" ${category === opt ? "checked" : ""} />
                          <span class="print-option__label">${PRINT_CATEGORY_LABELS[opt]}</span>
                        </span>
                        <span class="print-option__rate">${formatPesos(PRINT_RATES_CENTAVOS[opt])} / page</span>
                      </label>
                    `)}
                  </div>
                  <p class="print-error" id="err-category" ${problems.category ? "" : "hidden"}>${problems.category ?? ""}</p>
                </fieldset>

                <div class="print-pages-wrap">
                  <div class="field">
                    <label for="print-pages">Number of pages</label>
                    <input id="print-pages" name="pages" type="number" inputmode="numeric" min="1" max="${MAX_PRINT_PAGES}" step="1" required value="${pagesRaw}" />
                    <p class="print-error" id="err-pages" ${problems.pages ? "" : "hidden"}>${problems.pages ?? ""}</p>
                  </div>
                  <div class="print-estimate" aria-live="polite">
                    <span class="print-estimate__label">Estimated cost</span>
                    <span class="print-estimate__value" id="print-estimate-value">${totalText}</span>
                  </div>
                </div>

                <div class="print-upload">
                  <span class="field__label">Document or image</span>
                  <div class="print-upload__box">
                    <input class="print-upload__input" id="print-file" name="files" type="file" multiple accept="${ALLOWED_PRINT_ACCEPT}" />
                    <label class="button button--secondary print-upload__btn" id="print-file-btn" for="print-file" tabindex="0">
                      ${icon("document")}
                      <span>Insert files</span>
                    </label>
                    <span class="print-upload__file" id="print-file-name">
                      ${selectedFiles.length ? `${selectedFiles.length} ${selectedFiles.length === 1 ? "file" : "files"} (${formatFileSize(selectedFiles.reduce((s, f) => s + f.size, 0))})` : "Supported: .pdf, .docx, .pptx, .xlsx, .png, .jpg, .webp up to 10 MB total"}
                    </span>
                  </div>
                  <p class="print-error" id="err-file" ${problems.file ? "" : "hidden"}>${problems.file ?? ""}</p>
                </div>

                <div id="print-summary-slot">${summaryHtml()}</div>

                <div class="print-actions">
                  <button type="submit" class="button button--primary" id="print-submit" ${busy ? "disabled" : ""}>
                    ${busy ? "Sending to printing inbox…" : "Send for printing"}
                  </button>
                </div>
              </form>
            </div>
          `}
        </main>

        <footer class="site-footer">
          <div class="container site-footer__inner">
            <div class="site-footer__brand">
              <span class="site-footer__marks" aria-hidden="true">${CREST}${MARK}</span>
              <div>
                <p class="site-footer__name">Department of Logistics</p>
                <p>University Student Council<br />Holy Angel University, Angeles City</p>
              </div>
            </div>
            <nav aria-label="Footer">
              <ul class="site-footer__links">
                <li><a href="/lending" data-route>Lending Hub</a></li>
                <li><a href="/print" data-route>Printing</a></li>
                <li><a href="/staff" data-route>Staff sign in</a></li>
              </ul>
            </nav>
          </div>
          <div class="site-footer__base"><div class="container">© ${new Date().getFullYear()} University Student Council, Holy Angel University</div></div>
        </footer>
      </div>
    `);

    document.querySelector<HTMLButtonElement>("#print-another")?.addEventListener("click", resetForAnother);
    document.querySelector<HTMLButtonElement>("#print-retry")?.addEventListener("click", (event) => {
      const ref = (event.currentTarget as HTMLButtonElement).dataset.ref ?? "";
      if (ref) void handleRetry(ref);
    });
    document.querySelector<HTMLButtonElement>("#print-resubmit")?.addEventListener("click", () => void handleSubmit());

    const formEl = document.querySelector<HTMLFormElement>("#print-form");
    if (!formEl) return;

    formEl.addEventListener("submit", (event) => {
      event.preventDefault();
      void handleSubmit();
    });

    const nameInput = document.querySelector<HTMLInputElement>("#print-name")!;
    nameInput.addEventListener("input", () => {
      personName = nameInput.value;
      markDraftEdited();
    });

    const idInput = document.querySelector<HTMLInputElement>("#print-student-id")!;
    idInput.addEventListener("input", () => {
      studentId = idInput.value.toUpperCase();
      markDraftEdited();
    });

    formEl.querySelectorAll<HTMLInputElement>('input[name="category"]').forEach((radio) => {
      radio.addEventListener("change", () => {
        if (radio.checked) {
          category = radio.value as PrintCategory;
          markDraftEdited();
        }
      });
    });

    const pagesInput = document.querySelector<HTMLInputElement>("#print-pages")!;
    pagesInput.addEventListener("input", () => {
      pagesRaw = pagesInput.value;
      markDraftEdited();
    });

    const fileBtn = document.querySelector<HTMLLabelElement>("#print-file-btn")!;
    const fileInput = document.querySelector<HTMLInputElement>("#print-file")!;
    fileBtn.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        fileInput.click();
      }
    });
    fileInput.addEventListener("change", () => {
      const chosen = Array.from(fileInput.files ?? []);
      if (chosen.length > 0) {
        selectedFiles = chosen;
      }
      const nameSpan = document.querySelector<HTMLElement>("#print-file-name");
      if (nameSpan) {
        nameSpan.textContent = selectedFiles.length
          ? `${selectedFiles.length} ${selectedFiles.length === 1 ? "file" : "files"} (${formatFileSize(selectedFiles.reduce((s, f) => s + f.size, 0))})`
          : "Supported: .pdf, .docx, .pptx, .xlsx, .png, .jpg, .webp up to 10 MB total";
      }
      markDraftEdited();
    });
  }

  render();
}
