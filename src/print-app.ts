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
  type PrintUsageType,
  calculatePrintTotal,
  formatPesos,
  validatePrintDraft
} from "./printing-policy";
import { detectFilePageCount } from "./print-page-count";
import { canPromptInstall, isStandalone, onPwaChange, platform, prepareOfflineApp, promptInstall } from "./pwa";
import { CREST, MARK, type Html, app, html, icon, mount, onLeave } from "./ui";

type PaperOption = {
  id: string;
  name: string;
  unit: string;
};

type SubmitReceipt = {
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

type SavedProfile = { name: string; studentId: string };

const PROFILE_KEY = "lh:print:profile";
const TOTAL_STEPS = 5;
const STEP_META: ReadonlyArray<{ title: string; subtitle: string }> = [
  { title: "What are you printing today?", subtitle: "Choose whether this request is for personal use or a USC event." },
  { title: "Who is this print for?", subtitle: "We put your name and student ID on the desk reference." },
  { title: "Add your files", subtitle: "Upload documents or images and confirm the total pages to print." },
  { title: "Choose print style and paper", subtitle: "See your live estimate before you send anything." },
  { title: "Review your print", subtitle: "Double-check every detail and send it to the printing desk." }
];

function loadSavedProfile(): SavedProfile | null {
  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedProfile>;
    if (typeof parsed.name === "string" && parsed.name.trim() && typeof parsed.studentId === "string" && parsed.studentId.trim()) {
      return { name: parsed.name.trim(), studentId: parsed.studentId.trim().toUpperCase() };
    }
  } catch { /* ignore storage errors */ }
  return null;
}

function saveProfile(profile: SavedProfile): void {
  try {
    localStorage.setItem(PROFILE_KEY, JSON.stringify({ name: profile.name.trim(), studentId: profile.studentId.trim().toUpperCase() }));
  } catch { /* ignore storage errors */ }
}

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
  prepareOfflineApp();

  const initialProfile = loadSavedProfile();
  let rememberedProfile: SavedProfile | null = initialProfile;
  let editingProfile = !initialProfile;
  let rememberMe = true;
  let personName = initialProfile?.name ?? "";
  let studentId = initialProfile?.studentId ?? "";
  let usageType: PrintUsageType = "PERSONAL";
  let uscEvent = "";
  let uscSpecifics = "";
  let papers: PaperOption[] = [];
  let paperItemId = "";
  let paperLabel = "";
  let category: PrintCategory = "BW_XEROX";
  let pagesRaw = "1";
  let selectedEntries: Array<{ file: File; detectedPages: number | null; scanning: boolean }> = [];
  let autoDetectedNote = "";
  let claimChoice: "CLAIMED" | "NOT_CLAIMED" = "CLAIMED";
  let claimPhoto: File | null = null;
  let claimPhotoPreviewUrl: string | null = null;
  let claimNote = "";
  let claimBusy = false;
  let claimError = "";
  let claimDone: { status: "CLAIMED" | "NOT_CLAIMED"; note: string | null } | null = null;
  let receiptPagesRaw = "";
  let receiptPagesBusy = false;
  let receiptPagesError = "";
  let receiptPagesMsg = "";
  let step = 0;
  let stepDirection: "forward" | "back" = "forward";
  let installGuideOpen = false;
  let left = false;

  function selectedFiles(): File[] {
    return selectedEntries.map((e) => e.file);
  }
  function draftFingerprint(): string {
    const filesFp = selectedEntries.map((e) => `${e.file.name}:${e.file.size}`).join(",");
    return `${personName}|${studentId}|${usageType}|${uscEvent}|${uscSpecifics}|${paperItemId}|${paperLabel}|${category}|${pagesRaw}|${filesFp}`;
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
  let problems: PrintDraftProblems & { paperLabel?: string } = {};
  let touchedSubmit = false;
  let state: SubmitState = { kind: "editing" };

  const onOnlineChange = () => {
    if (!left) updateOfflineBanner();
  };
  const unsubscribePwa = onPwaChange(() => {
    if (!left) updateInstallSlot();
  });
  window.addEventListener("online", onOnlineChange);
  window.addEventListener("offline", onOnlineChange);
  onLeave(() => {
    left = true;
    unsubscribePwa();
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
    if (usageType === "USC") {
      return { rateText: "₱0 (USC)", totalText: "₱0 (USC — no charge)" };
    }
    if (pages === null) return { rateText: `${formatPesos(rate)} / page`, totalText: "Enter valid pages" };
    const { totalCentavos } = calculatePrintTotal(category, pages);
    return { rateText: `${formatPesos(rate)} / page`, totalText: formatPesos(totalCentavos) };
  }

  function selectedPaperDisplay(): string {
    if (paperItemId && paperItemId !== "MANUAL") {
      const found = papers.find((p) => p.id === paperItemId);
      if (found) return found.name;
    }
    return paperLabel.trim() || "Not specified";
  }

  function validateCurrent(): PrintDraftProblems & { paperLabel?: string } {
    const files = selectedFiles();
    const p: PrintDraftProblems & { paperLabel?: string } = validatePrintDraft({
      personName,
      studentId,
      usageType,
      uscEvent,
      uscSpecifics,
      category,
      pages: pagesRaw,
      file: files[0] ? { name: files[0].name, size: files.reduce((s, f) => s + f.size, 0) } : null
    });
    if (paperItemId === "MANUAL" && !paperLabel.trim()) {
      p.paperLabel = "Enter the paper size or type.";
    }
    return p;
  }

  function stepKeys(idx: number): Array<keyof (PrintDraftProblems & { paperLabel?: string })> {
    if (idx === 0) return ["uscEvent", "uscSpecifics"];
    if (idx === 1) return ["personName", "studentId"];
    if (idx === 2) return ["file", "pages"];
    if (idx === 3) return ["category", "paperLabel"];
    return ["uscEvent", "uscSpecifics", "personName", "studentId", "file", "pages", "category", "paperLabel"];
  }

  function firstStepForProblems(p: PrintDraftProblems & { paperLabel?: string }): number {
    for (let i = 0; i < 4; i += 1) {
      if (stepKeys(i).some((k) => Boolean(p[k]))) return i;
    }
    return 4;
  }

  function focusFirstProblem(p: PrintDraftProblems & { paperLabel?: string }, keys: Array<keyof (PrintDraftProblems & { paperLabel?: string })>): void {
    const firstKey = keys.find((k) => p[k]);
    if (firstKey === "personName") document.querySelector<HTMLInputElement>("#print-name")?.focus();
    else if (firstKey === "studentId") document.querySelector<HTMLInputElement>("#print-student-id")?.focus();
    else if (firstKey === "uscEvent") document.querySelector<HTMLInputElement>("#print-usc-event")?.focus();
    else if (firstKey === "uscSpecifics") document.querySelector<HTMLInputElement>("#print-usc-specifics")?.focus();
    else if (firstKey === "paperLabel") document.querySelector<HTMLInputElement>("#print-paper-manual")?.focus();
    else if (firstKey === "pages") document.querySelector<HTMLInputElement>("#print-pages")?.focus();
    else if (firstKey === "file") document.querySelector<HTMLElement>("#print-file-btn")?.focus();
  }

  function summaryHtml(): Html {
    const { rateText, totalText } = estimate();
    const pages = parsedPages();
    const files = selectedFiles();
    return html`<section class="print-summary" aria-labelledby="print-summary-title">
      <div class="print-summary__head">
        <h2 id="print-summary-title">Confirmation summary</h2>
      </div>
      <dl class="print-summary__list">
        <div class="print-summary__item">
          <dt>Purpose</dt>
          <dd>${usageType === "USC" ? "USC use (recorded only, no charge)" : "Personal use"} <button type="button" class="print-edit-link" data-jump-step="0">Edit</button></dd>
        </div>
        ${usageType === "USC" && uscEvent.trim() ? html`<div class="print-summary__item"><dt>USC event</dt><dd>${uscEvent.trim()}</dd></div>` : ""}
        <div class="print-summary__item">
          <dt>Requested by</dt>
          <dd>${personName.trim() || "—"} ${studentId.trim() ? html`(<span class="mono">${studentId.trim()}</span>)` : ""} <button type="button" class="print-edit-link" data-jump-step="1">Edit</button></dd>
        </div>
        <div class="print-summary__item">
          <dt>Files</dt>
          <dd>${files.length ? (files.length === 1 ? `1 file · ${files[0]!.name} (${formatFileSize(files[0]!.size)})` : `${files.length} files · ${files[0]!.name} (+${files.length - 1} more, ${formatFileSize(files.reduce((s, f) => s + f.size, 0))})`) : "None selected yet"} <button type="button" class="print-edit-link" data-jump-step="2">Edit</button></dd>
        </div>
        <div class="print-summary__item">
          <dt>Pages</dt>
          <dd>${pages !== null ? pages : "—"}</dd>
        </div>
        <div class="print-summary__item">
          <dt>Printing type</dt>
          <dd>${PRINT_CATEGORY_LABELS[category]} <button type="button" class="print-edit-link" data-jump-step="3">Edit</button></dd>
        </div>
        <div class="print-summary__item"><dt>Paper / size</dt><dd>${selectedPaperDisplay()}</dd></div>
        <div class="print-summary__item"><dt>Rate per page</dt><dd>${rateText}</dd></div>
        <div class="print-summary__item"><dt>Estimated total</dt><dd><strong>${totalText}</strong></dd></div>
        <div class="print-summary__item"><dt>Payment</dt><dd>${usageType === "USC" ? "No charge (recorded for USC consumption)" : "Cash only"}</dd></div>
      </dl>
    </section>`;
  }

  function installBannerHtml(): Html {
    if (isStandalone()) return html``;
    const kind = platform();
    const canInstall = canPromptInstall();
    const instructions = kind === "ios"
      ? html`<li>Open this page in <strong>Safari</strong>.</li><li>Tap <strong>Share</strong>, then <strong>Add to Home Screen</strong>.</li><li>Keep <strong>Open as Web App</strong> on and tap <strong>Add</strong>.</li>`
      : kind === "android"
        ? html`<li>Open this page in <strong>Chrome</strong> or <strong>Edge</strong>.</li><li>Open the browser menu and tap <strong>Install app</strong> or <strong>Add to Home screen</strong>.</li><li>Launch <strong>DoL Print</strong> straight from your Home screen.</li>`
        : html`<li>Open this page in <strong>Chrome</strong> or <strong>Edge</strong>.</li><li>Click the install icon in the address bar or menu, then choose <strong>Install</strong>.</li>`;
    return html`<section class="print-install" aria-label="Install printing web app">
      <div class="print-install__row">
        <img src="/icons/icon-192.png" alt="" width="40" height="40" />
        <div class="print-install__copy">
          <strong>Install printing app</strong>
          <span>Save this printing web app on your device for faster access.</span>
        </div>
        ${canInstall
          ? html`<button type="button" class="button button--secondary button--sm" id="print-install-btn">${icon("install")}Install app</button>`
          : html`<button type="button" class="button button--secondary button--sm" id="print-install-guide-btn" aria-expanded="${String(installGuideOpen)}">${installGuideOpen ? "Hide guide" : "How to install"}</button>`}
      </div>
      ${!canInstall && installGuideOpen ? html`<ol class="print-install__steps">${instructions}</ol>` : ""}
    </section>`;
  }

  function updateInstallSlot(): void {
    const slot = document.querySelector<HTMLElement>("#print-install-slot");
    if (!slot) return;
    mount(slot, installBannerHtml());
    bindInstallEvents();
  }

  function bindInstallEvents(): void {
    document.querySelector<HTMLButtonElement>("#print-install-btn")?.addEventListener("click", () => {
      void promptInstall().then(() => { if (!left) updateInstallSlot(); });
    });
    document.querySelector<HTMLButtonElement>("#print-install-guide-btn")?.addEventListener("click", () => {
      installGuideOpen = !installGuideOpen;
      updateInstallSlot();
    });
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
    const saved = loadSavedProfile();
    rememberedProfile = saved;
    editingProfile = !saved;
    personName = saved?.name ?? "";
    studentId = saved?.studentId ?? "";
    usageType = "PERSONAL";
    uscEvent = "";
    uscSpecifics = "";
    paperItemId = papers[0]?.id ?? "MANUAL";
    paperLabel = "";
    category = "BW_XEROX";
    pagesRaw = "1";
    selectedEntries = [];
    autoDetectedNote = "";
    claimChoice = "CLAIMED";
    claimPhoto = null;
    if (claimPhotoPreviewUrl) {
      URL.revokeObjectURL(claimPhotoPreviewUrl);
      claimPhotoPreviewUrl = null;
    }
    claimNote = "";
    claimBusy = false;
    claimError = "";
    claimDone = null;
    receiptPagesRaw = "";
    receiptPagesError = "";
    receiptPagesMsg = "";
    step = 0;
    stepDirection = "back";
    clearDraftKey();
    idempotencyKey = newSubmissionKey();
    saveDraftKey(idempotencyKey);
    problems = {};
    touchedSubmit = false;
    state = { kind: "editing" };
    render();
  }

  function markDraftEdited(): void {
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
    const fields: Array<keyof (PrintDraftProblems & { paperLabel?: string })> = [
      "personName", "studentId", "uscEvent", "uscSpecifics", "paperLabel", "category", "pages", "file"
    ];
    for (const key of fields) {
      const errEl = document.querySelector<HTMLElement>(`#err-${key}`);
      if (errEl) {
        errEl.textContent = problems[key] ?? "";
        errEl.hidden = !problems[key];
      }
    }
  }

  function goToStep(next: number): void {
    const clamped = Math.max(0, Math.min(TOTAL_STEPS - 1, next));
    if (clamped === step) return;
    stepDirection = clamped > step ? "forward" : "back";
    step = clamped;
    render(true);
  }

  function advanceStep(): void {
    const all = validateCurrent();
    const keys = stepKeys(step);
    const stepProblems: PrintDraftProblems & { paperLabel?: string } = {};
    for (const key of keys) {
      if (all[key]) stepProblems[key] = all[key];
    }
    if (Object.keys(stepProblems).length > 0) {
      problems = { ...problems, ...stepProblems };
      touchedSubmit = true;
      render(false);
      focusFirstProblem(stepProblems, keys);
      return;
    }
    for (const key of keys) delete problems[key];
    if (step === 1 && rememberMe && personName.trim() && studentId.trim()) {
      const saved = { name: personName.trim(), studentId: studentId.trim().toUpperCase() };
      saveProfile(saved);
      rememberedProfile = saved;
    }
    goToStep(step + 1);
  }

  function addChosenFiles(chosen: File[]): void {
    if (chosen.length === 0) return;
    const added: Array<{ file: File; detectedPages: number | null; scanning: boolean }> = [];
    for (const f of chosen) {
      const dup = selectedEntries.some(
        (e) => e.file.name === f.name && e.file.size === f.size && e.file.lastModified === f.lastModified
      );
      if (!dup && selectedEntries.length < 10) {
        const entry = { file: f, detectedPages: null as number | null, scanning: true };
        selectedEntries.push(entry);
        added.push(entry);
      }
    }
    markDraftEdited();
    render(false);
    for (const entry of added) {
      void detectFilePageCount(entry.file).then((count) => {
        if (left) return;
        entry.scanning = false;
        entry.detectedPages = count;
        applyDetectedPageSum();
        markDraftEdited();
        render(false);
      });
    }
  }

  async function handleSubmit(): Promise<void> {
    if (state.kind === "sending") return;
    touchedSubmit = true;
    problems = validateCurrent();
    if (Object.keys(problems).length > 0) {
      const targetStep = firstStepForProblems(problems);
      stepDirection = targetStep < step ? "back" : "forward";
      step = targetStep;
      render(true);
      focusFirstProblem(problems, stepKeys(targetStep));
      return;
    }

    if (!navigator.onLine) {
      state = {
        kind: "failed",
        retryable: false,
        message: "You appear to be offline. Connect to the internet and try submitting again."
      };
      render(false);
      return;
    }

    if (rememberMe && personName.trim() && studentId.trim()) {
      const saved = { name: personName.trim(), studentId: studentId.trim().toUpperCase() };
      saveProfile(saved);
      rememberedProfile = saved;
    }

    state = { kind: "sending" };
    render(false);

    const form = new FormData();
    form.set("idempotencyKey", idempotencyKey);
    form.set("personName", personName.trim());
    form.set("studentId", studentId.trim().toUpperCase());
    form.set("usageType", usageType);
    if (usageType === "USC") {
      form.set("uscEvent", uscEvent.trim());
      form.set("uscSpecifics", uscSpecifics.trim());
    }
    if (paperItemId) form.set("paperItemId", paperItemId);
    if ((paperItemId === "MANUAL" || papers.length === 0) && paperLabel.trim()) {
      form.set("paperLabel", paperLabel.trim());
    }
    form.set("category", category);
    form.set("pages", String(parsedPages()!));
    for (const f of selectedFiles()) form.append("files", f);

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
    render(false);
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
      render(false);
      return;
    }

    const previousReceipt = state.kind === "failed" ? state.receipt : undefined;
    state = { kind: "sending" };
    render(false);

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
    render(false);
  }

  async function handleReceiptPagesUpdate(reference: string): Promise<void> {
    if (receiptPagesBusy || state.kind !== "sent") return;
    const nextPages = Number(receiptPagesRaw);
    if (!Number.isInteger(nextPages) || nextPages < 1 || nextPages > MAX_PRINT_PAGES) {
      receiptPagesError = `Enter a whole number from 1 to ${MAX_PRINT_PAGES}.`;
      receiptPagesMsg = "";
      render(false);
      return;
    }
    receiptPagesBusy = true;
    receiptPagesError = "";
    receiptPagesMsg = "";
    render(false);
    try {
      const res = await fetch("/api/public/printing/pages", {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: window.location.origin },
        body: JSON.stringify({ reference, idempotencyKey, pages: nextPages })
      });
      const payload = await res.json().catch(() => null) as { ok?: boolean; pages?: number; totalCentavos?: number; error?: string } | null;
      if (left) return;
      if (res.ok && payload?.ok && typeof payload.pages === "number" && state.kind === "sent") {
        state = {
          kind: "sent",
          receipt: {
            ...state.receipt,
            pages: payload.pages,
            totalCentavos: typeof payload.totalCentavos === "number" ? payload.totalCentavos : state.receipt.totalCentavos
          }
        };
        receiptPagesRaw = String(payload.pages);
        receiptPagesMsg = `Updated to ${payload.pages} ${payload.pages === 1 ? "page" : "pages"}.`;
      } else {
        receiptPagesError = payload?.error || "Could not update pages printed. Please try again.";
      }
    } catch {
      if (left) return;
      receiptPagesError = "Network error while updating pages. Check your connection and try again.";
    }
    receiptPagesBusy = false;
    render(false);
  }

  async function handleClaimSubmit(reference: string): Promise<void> {
    if (claimBusy) return;
    claimError = "";
    if (claimChoice === "CLAIMED" && !claimPhoto) {
      claimError = "Take or attach a photo of your claimed print.";
      render(false);
      return;
    }
    if (claimChoice === "NOT_CLAIMED" && !claimNote.trim()) {
      claimError = "Enter a reason why the print was not claimed.";
      render(false);
      return;
    }

    claimBusy = true;
    render(false);

    const form = new FormData();
    form.set("reference", reference);
    form.set("idempotencyKey", idempotencyKey);
    form.set("claimStatus", claimChoice);
    if (claimPhoto) form.set("photo", claimPhoto);
    if (claimNote.trim()) form.set("note", claimNote.trim());

    try {
      const res = await fetch("/api/public/printing/claim", {
        method: "POST",
        headers: { Origin: window.location.origin },
        body: form
      });
      const payload = await res.json().catch(() => null) as { ok?: boolean; error?: string } | null;
      if (left) return;
      if (res.ok && payload?.ok) {
        claimDone = { status: claimChoice, note: claimNote.trim() || null };
      } else {
        claimError = payload?.error || "Could not record claim status right now. Please try again.";
      }
    } catch {
      if (left) return;
      claimError = "Network error while saving claim status. Check your connection and try again.";
    }
    claimBusy = false;
    render(false);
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
          <div class="print-summary__item"><dt>Purpose</dt><dd>${r.usageType === "USC" ? "USC use (no charge)" : "Personal use"}</dd></div>
          ${r.usageType === "USC" && r.uscEvent ? html`<div class="print-summary__item"><dt>USC event</dt><dd>${r.uscEvent}</dd></div>` : ""}
          ${r.usageType === "USC" && r.uscSpecifics ? html`<div class="print-summary__item"><dt>Specifics</dt><dd>${r.uscSpecifics}</dd></div>` : ""}
          <div class="print-summary__item"><dt>Printing type</dt><dd>${r.categoryLabel}</dd></div>
          ${r.paperLabel ? html`<div class="print-summary__item"><dt>Paper / size</dt><dd>${r.paperLabel}</dd></div>` : ""}
          <div class="print-summary__item"><dt>Pages</dt><dd>${r.pages}</dd></div>
          <div class="print-summary__item"><dt>Total charge</dt><dd>${r.usageType === "USC" ? "₱0 (USC — no charge)" : formatPesos(r.totalCentavos)}</dd></div>
          <div class="print-summary__item"><dt>Payment</dt><dd>${r.usageType === "USC" ? "Recorded only — no payment required" : "Cash only"}</dd></div>
          <div class="print-summary__item"><dt>Attached file</dt><dd>${r.fileName}</dd></div>
        </dl>

        ${!claimDone ? html`
          <div class="print-pages-adjust">
            <p class="field__label">Printed more than ${r.pages} ${r.pages === 1 ? "page" : "pages"}?</p>
            <p class="muted print-pages-adjust__hint">If you uploaded a 1-page file and printed multiple copies, correct the actual total pages below before confirming your claim.</p>
            <div class="print-pages-adjust__row">
              <label for="print-receipt-pages" class="visually-hidden">Correct pages printed</label>
              <input id="print-receipt-pages" type="number" inputmode="numeric" min="1" max="${MAX_PRINT_PAGES}" step="1" value="${receiptPagesRaw || String(r.pages)}" class="print-pages-adjust__input" />
              <button type="button" class="button button--secondary" id="print-receipt-pages-save" data-ref="${r.reference}" ${receiptPagesBusy ? "disabled" : ""}>
                ${receiptPagesBusy ? "Updating…" : "Update pages"}
              </button>
              <span class="muted print-pages-adjust__preview" id="print-receipt-pages-preview">
                ${r.usageType === "USC" ? "₱0 (USC — no charge)" : `Total: ${formatPesos(calculatePrintTotal(r.category, Number(receiptPagesRaw || r.pages) || r.pages).totalCentavos)}`}
              </span>
            </div>
            ${receiptPagesError ? html`<p class="print-error">${receiptPagesError}</p>` : ""}
            ${receiptPagesMsg ? html`<p class="print-pages-adjust__ok">${receiptPagesMsg}</p>` : ""}
          </div>
        ` : ""}

        <div class="print-claim">
          ${claimDone ? html`
            <h3 class="print-claim__title">${claimDone.status === "CLAIMED" ? "Claim recorded" : "Marked as not claimed"}</h3>
            <p class="muted">${claimDone.status === "CLAIMED" ? "Your claimed print photo has been saved for staff records." : `Reason recorded: ${claimDone.note ?? ""}`}</p>
            <div class="print-actions">
              <button type="button" class="button button--primary" id="print-another">Submit another file</button>
            </div>
          ` : html`
            <h3 class="print-claim__title">Claim &amp; documentation</h3>
            <div class="print-purpose" role="group" aria-label="Claim status">
              <button type="button" class="print-purpose__btn" data-claim-choice="CLAIMED" aria-pressed="${String(claimChoice === "CLAIMED")}">
                <span class="print-purpose__title">I claimed my print</span>
                <span class="print-purpose__sub">Take a quick photo of your printed copy</span>
              </button>
              <button type="button" class="print-purpose__btn" data-claim-choice="NOT_CLAIMED" aria-pressed="${String(claimChoice === "NOT_CLAIMED")}">
                <span class="print-purpose__title">Did not claim / cancelled</span>
                <span class="print-purpose__sub">Record why this print was not claimed</span>
              </button>
            </div>

            ${claimChoice === "CLAIMED" ? html`
              <div class="field">
                <label for="print-claim-photo">Photo of claimed print</label>
                <input id="print-claim-photo" type="file" accept="image/*" capture="environment" required />
              </div>
              ${claimPhotoPreviewUrl ? html`<img class="print-claim__preview" src="${claimPhotoPreviewUrl}" alt="Preview of claimed print photo" />` : ""}
              <div class="field">
                <label for="print-claim-note">Note (optional)</label>
                <input id="print-claim-note" type="text" maxlength="300" value="${claimNote}" placeholder="Optional note" />
              </div>
            ` : html`
              <div class="field">
                <label for="print-claim-note">Reason not claimed</label>
                <input id="print-claim-note" type="text" maxlength="300" required value="${claimNote}" placeholder="e.g. Cancelled, printer jam, did not print" />
              </div>
              <div class="field">
                <label for="print-claim-photo">Photo (optional)</label>
                <input id="print-claim-photo" type="file" accept="image/*" capture="environment" />
              </div>
              ${claimPhotoPreviewUrl ? html`<img class="print-claim__preview" src="${claimPhotoPreviewUrl}" alt="Preview of documentation photo" />` : ""}
            `}

            ${claimError ? html`<p class="print-error">${claimError}</p>` : ""}

            <div class="print-actions">
              <button type="button" class="button button--primary" id="print-claim-submit" data-ref="${r.reference}" ${claimBusy ? "disabled" : ""}>
                ${claimBusy ? "Saving…" : claimChoice === "CLAIMED" ? "Confirm print claimed" : "Record as not claimed"}
              </button>
              <button type="button" class="button button--secondary" id="print-another">Submit another file</button>
            </div>
          `}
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
          <button type="button" class="button button--secondary" data-jump-step="2">Change files</button>
        </div>
      </section>`;
    }

    return html``;
  }

  function applyDetectedPageSum(): void {
    const detectedEntries = selectedEntries.filter((e) => typeof e.detectedPages === "number" && e.detectedPages >= 1);
    const total = detectedEntries.reduce((sum, e) => sum + (e.detectedPages ?? 0), 0);
    if (total >= 1) {
      pagesRaw = String(Math.min(total, MAX_PRINT_PAGES));
      autoDetectedNote = `Auto-detected ${pagesRaw} ${pagesRaw === "1" ? "page" : "pages"} from ${detectedEntries.length} ${detectedEntries.length === 1 ? "file" : "files"} (you can adjust if needed).`;
    } else {
      autoDetectedNote = "";
    }
  }

  function stepBodyHtml(files: File[], totalText: string): Html {
    if (step === 0) {
      return html`
        <fieldset class="print-fieldset">
          <legend class="visually-hidden">Printing purpose</legend>
          <div class="print-purpose" role="group" aria-label="Printing purpose">
            <button type="button" class="print-purpose__btn duo-tile" data-usage="PERSONAL" aria-pressed="${String(usageType === "PERSONAL")}">
              <span class="duo-tile__head">
                <span class="print-purpose__title">Personal use</span>
                <span class="duo-tile__check" aria-hidden="true">${usageType === "PERSONAL" ? icon("check") : ""}</span>
              </span>
              <span class="print-purpose__sub">Paid in cash at the Logistics office</span>
            </button>
            <button type="button" class="print-purpose__btn duo-tile" data-usage="USC" aria-pressed="${String(usageType === "USC")}">
              <span class="duo-tile__head">
                <span class="print-purpose__title">USC use</span>
                <span class="duo-tile__check" aria-hidden="true">${usageType === "USC" ? icon("check") : ""}</span>
              </span>
              <span class="print-purpose__sub">Recorded for USC consumption, no charge</span>
            </button>
          </div>
        </fieldset>

        ${usageType === "USC" ? html`
          <div class="print-usc-fields">
            <div class="field">
              <label for="print-usc-event">Event</label>
              <input id="print-usc-event" name="uscEvent" type="text" maxlength="120" required value="${uscEvent}" placeholder="e.g. General Assembly 2026" />
              <p class="print-error" id="err-uscEvent" ${problems.uscEvent ? "" : "hidden"}>${problems.uscEvent ?? ""}</p>
            </div>
            <div class="field">
              <label for="print-usc-specifics">What specifics is this for?</label>
              <input id="print-usc-specifics" name="uscSpecifics" type="text" maxlength="300" required value="${uscSpecifics}" placeholder="e.g. Registration sign-in sheets for Booth A" />
              <p class="print-error" id="err-uscSpecifics" ${problems.uscSpecifics ? "" : "hidden"}>${problems.uscSpecifics ?? ""}</p>
            </div>
          </div>
        ` : ""}
      `;
    }

    if (step === 1) {
      if (rememberedProfile && !editingProfile) {
        return html`
          <div class="print-remembered">
            <span class="print-remembered__icon" aria-hidden="true">${icon("user")}</span>
            <div class="print-remembered__text">
              <strong>Welcome back, ${rememberedProfile.name}</strong>
              <span class="mono">ID ${rememberedProfile.studentId}</span>
            </div>
            <button type="button" class="button button--secondary button--sm" id="print-change-profile">Not you? Change</button>
          </div>
        `;
      }
      return html`
        <div class="print-row">
          <div class="field">
            <label for="print-name">Full name</label>
            <input id="print-name" name="personName" type="text" maxlength="120" autocomplete="name" required value="${personName}" placeholder="Your full name" />
            <p class="print-error" id="err-personName" ${problems.personName ? "" : "hidden"}>${problems.personName ?? ""}</p>
          </div>
          <div class="field">
            <label for="print-student-id">Student ID number</label>
            <input id="print-student-id" name="studentId" type="text" maxlength="30" inputmode="numeric" autocomplete="off" autocapitalize="characters" required value="${studentId}" placeholder="20241234" />
            <p class="print-error" id="err-studentId" ${problems.studentId ? "" : "hidden"}>${problems.studentId ?? ""}</p>
          </div>
        </div>
        <label class="print-remember-check">
          <input id="print-remember" type="checkbox" ${rememberMe ? "checked" : ""} />
          <span>Remember me on this device</span>
        </label>
      `;
    }

    if (step === 2) {
      return html`
        <div class="print-upload">
          <span class="field__label">Document or image</span>
          <div class="print-upload__box" id="print-dropzone">
            <input class="print-upload__input" id="print-file" name="files" type="file" multiple accept="${ALLOWED_PRINT_ACCEPT}" />
            <label class="button button--secondary print-upload__btn" id="print-file-btn" for="print-file" tabindex="0">
              ${icon("document")}
              <span>Insert files</span>
            </label>
            <span class="print-upload__file" id="print-file-name">
              ${files.length ? `${files.length} ${files.length === 1 ? "file" : "files"} (${formatFileSize(files.reduce((s, f) => s + f.size, 0))})` : "Drop files here or tap Insert files · up to 10 MB total"}
            </span>
          </div>
          ${selectedEntries.length > 0 ? html`
            <ul class="print-file-list" aria-label="Attached files">
              ${selectedEntries.map((entry, idx) => html`
                <li class="print-file-list__item">
                  <div class="print-file-list__meta">
                    <span class="print-file-list__name">${entry.file.name}</span>
                    <span class="print-file-list__sub">${formatFileSize(entry.file.size)} · ${entry.scanning ? "Scanning pages…" : entry.detectedPages !== null ? `${entry.detectedPages} ${entry.detectedPages === 1 ? "page" : "pages"}` : "Enter pages"}</span>
                  </div>
                  <button type="button" class="print-file-list__remove" data-remove-file="${idx}" aria-label="Remove ${entry.file.name}">×</button>
                </li>
              `)}
            </ul>
          ` : ""}
          <p class="print-error" id="err-file" ${problems.file ? "" : "hidden"}>${problems.file ?? ""}</p>
        </div>

        <div class="field print-pages-stepper-wrap">
          <label for="print-pages">Number of pages</label>
          <div class="print-stepper">
            <button type="button" class="print-stepper__btn" id="print-pages-dec" aria-label="Decrease pages">−</button>
            <input id="print-pages" name="pages" type="number" inputmode="numeric" min="1" max="${MAX_PRINT_PAGES}" step="1" required value="${pagesRaw}" />
            <button type="button" class="print-stepper__btn" id="print-pages-inc" aria-label="Increase pages">+</button>
          </div>
          ${autoDetectedNote ? html`<p class="print-pages-hint" id="print-pages-hint">${autoDetectedNote}</p>` : ""}
          <p class="print-pages-hint">Total pages to print (e.g., a 1-page file printed 5 times = 5 pages).</p>
          <p class="print-error" id="err-pages" ${problems.pages ? "" : "hidden"}>${problems.pages ?? ""}</p>
        </div>
      `;
    }

    if (step === 3) {
      return html`
        <fieldset class="print-fieldset">
          <legend>Printing option</legend>
          <div class="print-options">
            ${PRINT_CATEGORIES.map((opt) => html`
              <label class="print-option duo-tile">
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

        <div class="field">
          <label for="print-paper">Paper / size</label>
          <select id="print-paper" name="paperItemId" required>
            ${papers.map((p) => html`<option value="${p.id}" ${paperItemId === p.id ? "selected" : ""}>${p.name}</option>`)}
            <option value="MANUAL" ${paperItemId === "MANUAL" || papers.length === 0 ? "selected" : ""}>Other / not in inventory (enter manually)</option>
          </select>
        </div>

        ${paperItemId === "MANUAL" || papers.length === 0 ? html`
          <div class="field">
            <label for="print-paper-manual">Paper size / type</label>
            <input id="print-paper-manual" name="paperLabel" type="text" maxlength="120" required value="${paperLabel}" placeholder="e.g. Short bond paper (8.5 × 11)" />
            <p class="print-error" id="err-paperLabel" ${problems.paperLabel ? "" : "hidden"}>${problems.paperLabel ?? ""}</p>
          </div>
        ` : ""}

        <div class="print-estimate" aria-live="polite">
          <span class="print-estimate__label">Estimated cost</span>
          <span class="print-estimate__value" id="print-estimate-value">${totalText}</span>
        </div>
      `;
    }

    return html`
      <div id="print-summary-slot">${summaryHtml()}</div>
    `;
  }

  function render(animateStep = false): void {
    const { totalText } = estimate();
    const busy = state.kind === "sending";
    const showingReceipt = state.kind === "sent";
    const files = selectedFiles();
    const meta = STEP_META[step]!;
    const pct = Math.round(((step + 1) / TOTAL_STEPS) * 100);

    mount(app, html`
      <div class="print-page">
        <header class="site-header">
          <div class="container site-header__inner">
            <a class="site-header__brand" href="/" data-route aria-label="Department of Logistics HAU University Student Council home">${MARK}<span class="site-header__name" aria-hidden="true">Department of Logistics</span></a>
            <nav class="site-nav" aria-label="Main">
              <a class="site-nav__link site-nav__link--secondary" href="/self-service">Self-Service</a>
              <a class="site-nav__link site-nav__link--pill" href="/staff" data-route>Staff sign in</a>
            </nav>
          </div>
        </header>

        <main id="main-content" class="print-main">
          <header class="print-hero">
            <p class="print-hero__eyebrow">HAU USC Department of Logistics</p>
            <h1>Printing submission</h1>
            <p class="print-hero__lede">Send files to ${PRINT_DESTINATION_DEFAULT} in five quick steps and get a desk reference.</p>
          </header>

          <div id="print-install-slot">${installBannerHtml()}</div>

          <div class="print-offline" id="print-offline" role="status" ${navigator.onLine ? "hidden" : ""}>
            ${icon("cloudOff")}
            <span>You are currently offline. You can fill in your details now, and submit once your device is back online.</span>
          </div>

          ${renderStatus()}

          ${showingReceipt ? "" : html`
            <div class="print-card">
              <div class="duo-progress" aria-label="Step ${step + 1} of ${TOTAL_STEPS}">
                <button type="button" class="duo-progress__back" id="print-back" aria-label="Back" ${step === 0 ? "disabled" : ""}>${icon("back")}</button>
                <div class="duo-progress__track" role="progressbar" aria-valuemin="1" aria-valuemax="${TOTAL_STEPS}" aria-valuenow="${step + 1}">
                  <div class="duo-progress__fill" style="width:${pct}%"></div>
                </div>
                <span class="duo-progress__label">Step ${step + 1} of ${TOTAL_STEPS}</span>
              </div>

              <form class="print-form ${animateStep ? `print-step--${stepDirection}` : ""}" id="print-form" novalidate>
                <div class="print-step__head">
                  <h2 class="print-step__title" id="print-step-title" tabindex="-1">${meta.title}</h2>
                  <p class="print-step__sub">${meta.subtitle}</p>
                </div>

                ${stepBodyHtml(files, totalText)}

                <div class="print-actions print-actions--nav">
                  ${step < TOTAL_STEPS - 1
                    ? html`<button type="button" class="button button--primary duo-cta" id="print-next">Continue</button>`
                    : html`<button type="submit" class="button button--primary duo-cta" id="print-submit" ${busy ? "disabled" : ""}>${busy ? "Sending to printing inbox…" : "Send for printing"}</button>`}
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
                <li><a href="/self-service">Self-Service</a></li>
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

    bindInstallEvents();

    if (animateStep) {
      document.querySelector<HTMLElement>("#print-step-title")?.focus({ preventScroll: true });
    }

    document.querySelectorAll<HTMLButtonElement>("[data-jump-step]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = Number(btn.dataset.jumpStep);
        if (Number.isInteger(target) && target >= 0 && target < TOTAL_STEPS) goToStep(target);
      });
    });

    document.querySelector<HTMLButtonElement>("#print-another")?.addEventListener("click", resetForAnother);
    const receiptPagesInput = document.querySelector<HTMLInputElement>("#print-receipt-pages");
    receiptPagesInput?.addEventListener("input", () => {
      receiptPagesRaw = receiptPagesInput.value;
      receiptPagesError = "";
      receiptPagesMsg = "";
      const preview = document.querySelector<HTMLElement>("#print-receipt-pages-preview");
      if (preview && state.kind === "sent") {
        const n = Number(receiptPagesRaw);
        preview.textContent = state.receipt.usageType === "USC"
          ? "₱0 (USC — no charge)"
          : Number.isInteger(n) && n >= 1 && n <= MAX_PRINT_PAGES
            ? `Total: ${formatPesos(calculatePrintTotal(state.receipt.category, n).totalCentavos)}`
            : "Enter 1–500 pages";
      }
    });
    document.querySelector<HTMLButtonElement>("#print-receipt-pages-save")?.addEventListener("click", (event) => {
      const ref = (event.currentTarget as HTMLButtonElement).dataset.ref ?? "";
      if (ref) void handleReceiptPagesUpdate(ref);
    });
    document.querySelectorAll<HTMLButtonElement>("[data-claim-choice]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const next = btn.dataset.claimChoice as "CLAIMED" | "NOT_CLAIMED";
        if (next !== claimChoice) {
          claimChoice = next;
          claimError = "";
          render(false);
        }
      });
    });
    document.querySelector<HTMLInputElement>("#print-claim-photo")?.addEventListener("change", (event) => {
      const f = (event.currentTarget as HTMLInputElement).files?.[0] ?? null;
      claimPhoto = f;
      if (claimPhotoPreviewUrl) {
        URL.revokeObjectURL(claimPhotoPreviewUrl);
        claimPhotoPreviewUrl = null;
      }
      if (f) claimPhotoPreviewUrl = URL.createObjectURL(f);
      claimError = "";
      render(false);
    });
    document.querySelector<HTMLInputElement>("#print-claim-note")?.addEventListener("input", (event) => {
      claimNote = (event.currentTarget as HTMLInputElement).value;
      claimError = "";
    });
    document.querySelector<HTMLButtonElement>("#print-claim-submit")?.addEventListener("click", (event) => {
      const ref = (event.currentTarget as HTMLButtonElement).dataset.ref ?? "";
      if (ref) void handleClaimSubmit(ref);
    });
    document.querySelector<HTMLButtonElement>("#print-retry")?.addEventListener("click", (event) => {
      const ref = (event.currentTarget as HTMLButtonElement).dataset.ref ?? "";
      if (ref) void handleRetry(ref);
    });
    document.querySelector<HTMLButtonElement>("#print-resubmit")?.addEventListener("click", () => void handleSubmit());

    const formEl = document.querySelector<HTMLFormElement>("#print-form");
    if (!formEl) return;

    document.querySelector<HTMLButtonElement>("#print-back")?.addEventListener("click", () => {
      if (step > 0) goToStep(step - 1);
    });
    document.querySelector<HTMLButtonElement>("#print-next")?.addEventListener("click", advanceStep);

    formEl.addEventListener("submit", (event) => {
      event.preventDefault();
      if (step < TOTAL_STEPS - 1) advanceStep();
      else void handleSubmit();
    });

    formEl.querySelectorAll<HTMLButtonElement>("[data-usage]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const next = btn.dataset.usage as PrintUsageType;
        if (next !== usageType) {
          usageType = next;
          markDraftEdited();
          render(false);
        }
      });
    });

    document.querySelector<HTMLInputElement>("#print-usc-event")?.addEventListener("input", (event) => {
      uscEvent = (event.currentTarget as HTMLInputElement).value;
      markDraftEdited();
    });
    document.querySelector<HTMLInputElement>("#print-usc-specifics")?.addEventListener("input", (event) => {
      uscSpecifics = (event.currentTarget as HTMLInputElement).value;
      markDraftEdited();
    });

    document.querySelector<HTMLButtonElement>("#print-change-profile")?.addEventListener("click", () => {
      editingProfile = true;
      render(false);
      document.querySelector<HTMLInputElement>("#print-name")?.focus();
    });
    document.querySelector<HTMLInputElement>("#print-name")?.addEventListener("input", (event) => {
      personName = (event.currentTarget as HTMLInputElement).value;
      markDraftEdited();
    });
    document.querySelector<HTMLInputElement>("#print-student-id")?.addEventListener("input", (event) => {
      studentId = (event.currentTarget as HTMLInputElement).value.toUpperCase();
      markDraftEdited();
    });
    document.querySelector<HTMLInputElement>("#print-remember")?.addEventListener("change", (event) => {
      rememberMe = (event.currentTarget as HTMLInputElement).checked;
    });

    document.querySelector<HTMLSelectElement>("#print-paper")?.addEventListener("change", (event) => {
      paperItemId = (event.currentTarget as HTMLSelectElement).value;
      markDraftEdited();
      render(false);
    });
    document.querySelector<HTMLInputElement>("#print-paper-manual")?.addEventListener("input", (event) => {
      paperLabel = (event.currentTarget as HTMLInputElement).value;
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

    const pagesInput = document.querySelector<HTMLInputElement>("#print-pages");
    pagesInput?.addEventListener("input", () => {
      pagesRaw = pagesInput.value;
      autoDetectedNote = "";
      markDraftEdited();
    });
    document.querySelector<HTMLButtonElement>("#print-pages-dec")?.addEventListener("click", () => {
      const next = Math.max(1, (parsedPages() ?? 1) - 1);
      pagesRaw = String(next);
      autoDetectedNote = "";
      markDraftEdited();
      if (pagesInput) pagesInput.value = pagesRaw;
    });
    document.querySelector<HTMLButtonElement>("#print-pages-inc")?.addEventListener("click", () => {
      const next = Math.min(MAX_PRINT_PAGES, (parsedPages() ?? 1) + 1);
      pagesRaw = String(next);
      autoDetectedNote = "";
      markDraftEdited();
      if (pagesInput) pagesInput.value = pagesRaw;
    });

    formEl.querySelectorAll<HTMLButtonElement>("[data-remove-file]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.dataset.removeFile);
        if (Number.isInteger(idx) && idx >= 0 && idx < selectedEntries.length) {
          selectedEntries.splice(idx, 1);
          applyDetectedPageSum();
          markDraftEdited();
          render(false);
        }
      });
    });

    const fileBtn = document.querySelector<HTMLLabelElement>("#print-file-btn");
    const fileInput = document.querySelector<HTMLInputElement>("#print-file");
    const dropzone = document.querySelector<HTMLElement>("#print-dropzone");
    fileBtn?.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        fileInput?.click();
      }
    });
    fileInput?.addEventListener("change", () => {
      const chosen = Array.from(fileInput.files ?? []);
      fileInput.value = "";
      addChosenFiles(chosen);
    });
    dropzone?.addEventListener("dragover", (event) => {
      event.preventDefault();
      dropzone.classList.add("is-dragover");
    });
    dropzone?.addEventListener("dragleave", () => {
      dropzone.classList.remove("is-dragover");
    });
    dropzone?.addEventListener("drop", (event) => {
      event.preventDefault();
      dropzone.classList.remove("is-dragover");
      const chosen = Array.from(event.dataTransfer?.files ?? []);
      addChosenFiles(chosen);
    });
  }

  render(false);

  void fetch("/api/public/printing/papers", { headers: { Origin: window.location.origin } })
    .then((res) => (res.ok ? res.json() : null))
    .then((payload: { papers?: PaperOption[] } | null) => {
      if (left || !payload || !Array.isArray(payload.papers)) return;
      papers = payload.papers;
      if (!paperItemId) {
        paperItemId = papers[0]?.id ?? "MANUAL";
      }
      if ((state.kind === "editing" || state.kind === "failed") && step === 3) {
        render(false);
      }
    })
    .catch(() => undefined);
}
