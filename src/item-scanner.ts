import { type Known as DuplicateKnown, matchSummary, possibleDuplicates } from "./duplicates";
import { photoUrl, preparePhoto } from "./item-photo";
import { ApiError, api, dataUrl, emptyState, expired, failure, html, icon, mount, navigate, readKept, sheet as createSheet, sheetContent } from "./ui";

type ScanAnswer = {
  name: string | null;
  brand?: string | null;
  model?: string | null;
  packaging?: string | null;
  outcome?: string;
};

type ScannerItem = DuplicateKnown & { photoId?: string | null };

type InventoryReply = {
  items?: ScannerItem[];
};

type ScanMode = "camera" | "barcode" | "upload";

const SCAN_DRAFT_KEY = "hub-scan-draft";
const KICKER = html`<span class="scanner-kicker-dot" aria-hidden="true"></span>Scanner`;
let scannerController: ReturnType<typeof createSheet> | null = null;
let onScannerClose: (() => void) | null = null;

/**
 * Dedicated Intelligent Item Scanner (V2.0.3):
 * - Live viewfinder stage with Auto Flash, Flip Camera, gold corner reticle, and scan beam
 * - 3-mode switcher: Live Camera, Barcode / QR (native BarcodeDetector + manual lookup), Upload Photo
 * - 3-column camera dock with Choose photo, Oxblood/Gold Capture Frame shutter, and Start/Stop camera
 * - Live catalogue comparison with match cards, Open item, and Register as new item draft handoff
 */
export function openItemScanner(opener?: HTMLElement | null): void {
  let dialog = document.querySelector<HTMLDialogElement>("#item-scanner-sheet");
  if (!dialog) {
    dialog = document.createElement("dialog");
    dialog.id = "item-scanner-sheet";
    dialog.className = "sheet scanner-sheet";
    dialog.setAttribute("aria-labelledby", "scanner-title");
    document.body.appendChild(dialog);
    scannerController = createSheet(dialog, { onClose: () => onScannerClose?.() });
  }
  const controller = scannerController ?? (scannerController = createSheet(dialog, { onClose: () => onScannerClose?.() }));

  let mode: ScanMode = "camera";
  let facingMode: "environment" | "user" = "environment";
  let torchOn = false;
  let stream: MediaStream | null = null;
  let barcodeTimer: number | null = null;
  let closed = false;
  let cameraReqId = 0;

  const stopBarcodeLoop = () => {
    if (barcodeTimer !== null) {
      window.clearTimeout(barcodeTimer);
      barcodeTimer = null;
    }
  };

  const stopStream = () => {
    stopBarcodeLoop();
    cameraReqId += 1;
    stream?.getTracks().forEach((track) => track.stop());
    stream = null;
    torchOn = false;
  };

  const onVisibility = () => {
    if (document.hidden && stream) {
      stopStream();
      if (!closed) renderCapture();
    }
  };
  document.addEventListener("visibilitychange", onVisibility);
  onScannerClose = () => {
    closed = true;
    document.removeEventListener("visibilitychange", onVisibility);
    stopStream();
    if (opener && opener.isConnected) opener.focus();
  };

  const hasBarcodeDetector = () => Boolean((window as unknown as { BarcodeDetector?: unknown }).BarcodeDetector);

  const startBarcodeLoop = (video: HTMLVideoElement, detectPill: HTMLElement) => {
    stopBarcodeLoop();
    const Detector = (window as unknown as { BarcodeDetector?: new (opts?: { formats: string[] }) => { detect: (src: HTMLVideoElement) => Promise<Array<{ rawValue?: string }>> } }).BarcodeDetector;
    if (!Detector) return;
    const detector = new Detector({ formats: ["qr_code", "ean_13", "ean_8", "code_128", "upc_a", "upc_e"] });
    const tick = async () => {
      if (closed || !stream || mode !== "barcode") return;
      if (video.readyState >= 2) {
        try {
          const codes = await detector.detect(video);
          const value = codes.find((c) => c.rawValue)?.rawValue?.trim();
          if (value && !closed && stream && mode === "barcode") {
            stopStream();
            detectPill.hidden = false;
            detectPill.textContent = `Detected code: ${value}`;
            void lookupByQuery(value);
            return;
          }
        } catch { /* ignore transient frame decode errors */ }
      }
      if (!closed && stream && mode === "barcode") barcodeTimer = window.setTimeout(() => { void tick(); }, 450);
    };
    barcodeTimer = window.setTimeout(() => { void tick(); }, 450);
  };

  const lookupByQuery = async (query: string) => {
    const clean = query.trim();
    if (!clean) return;
    mount(dialog!, sheetContent(KICKER, "Scan item", html`
      <div class="scanner-body" aria-busy="true">
        <p class="muted" role="status">Searching catalogue for “${clean}”…</p>
        <div class="skeleton skeleton--text"></div>
        <div class="skeleton skeleton--text"></div>
      </div>
    `, "scanner-title"));
    try {
      const kept = readKept<InventoryReply>("/api/staff/inventory");
      const inventory: InventoryReply = (await kept) ?? (await api<InventoryReply>("/api/staff/inventory").catch((): InventoryReply => ({ items: [] })));
      const items = inventory.items ?? [];
      const tokens = clean.toLowerCase().split(/\s+/).filter(Boolean);
      const dupes = possibleDuplicates({ name: clean, model: clean, serialNumber: clean }, items);
      const directMatches = items
        .filter((item) => !dupes.some((d) => d.id === item.id) && tokens.every((t) => `${item.name} ${item.id} ${item.model ?? ""} ${item.serialNumber ?? ""}`.toLowerCase().includes(t)))
        .slice(0, 5)
        .map((item) => ({ id: item.id, reason: "Matches code or name", strong: true }));
      const matches = [...dupes, ...directMatches].slice(0, 5);
      renderMatchResults({ detectedName: clean, brand: "", model: clean, packaging: "", previewUrl: "", items, matches });
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) { controller.close(); expired(); return; }
      renderCapture("Could not search the catalogue right now.");
    }
  };

  const renderMatchResults = (opts: {
    detectedName: string;
    brand: string;
    model: string;
    packaging: string;
    previewUrl: string;
    items: ScannerItem[];
    matches: ReturnType<typeof possibleDuplicates>;
  }) => {
    const { detectedName, brand, model, packaging, previewUrl, items, matches } = opts;
    const summary = matchSummary(matches);
    mount(dialog!, sheetContent(KICKER, "Scan results", html`
      <div class="scanner-body">
        <div class="scanner-result-head">
          ${previewUrl ? html`<img class="scanner-preview" src="${previewUrl}" alt="Scanned item preview" />` : html`<span class="scanner-preview scanner-preview--icon" aria-hidden="true">${icon("search")}</span>`}
          <div class="scanner-detected">
            <p class="scanner-detected__name">${detectedName || [brand, model].filter(Boolean).join(" ") || "Item photo captured"}</p>
            <div class="scanner-chips">
              ${brand ? html`<span class="tag">Brand: ${brand}</span>` : ""}
              ${model ? html`<span class="tag">Model: ${model}</span>` : ""}
              ${packaging ? html`<span class="tag">Packaging: ${packaging}</span>` : ""}
              ${!brand && !model && !packaging && !detectedName ? html`<span class="tag">No text detected</span>` : ""}
            </div>
          </div>
        </div>

        <section class="scanner-matches" aria-labelledby="scanner-matches-title">
          <h3 id="scanner-matches-title">${matches.length ? "Possible matches" : "No close match found"}</h3>
          ${summary ? html`<p class="muted scanner-summary">${summary}</p>` : ""}
          ${matches.length ? html`<ul class="scanner-match-list">${matches.map((match) => {
            const item = items.find((entry) => entry.id === match.id);
            return html`<li>
              <a class="scanner-match" href="/staff/items?item=${encodeURIComponent(match.id)}" data-route data-scanner-open>
                ${item?.photoId ? html`<img class="scanner-match__thumb" src="${photoUrl(item.photoId, "thumb")}" alt="" loading="lazy" />` : html`<span class="scanner-match__thumb scanner-match__thumb--icon" aria-hidden="true">${icon("box")}</span>`}
                <span class="scanner-match__text">
                  <span class="scanner-match__name">${item?.name ?? match.id}</span>
                  <span class="scanner-match__meta">${match.reason}${item?.category ? ` · ${item.category}` : ""}</span>
                </span>
                <span class="home-row__go">Open item${icon("next")}</span>
              </a>
            </li>`;
          })}</ul>` : html`<p class="muted">This looks like a new item not yet in the catalogue.</p>`}
        </section>

        <div class="scanner-footer">
          <button type="button" class="button button--primary" id="scanner-register-new">Register as new item</button>
          <button type="button" class="button button--secondary" id="scanner-again">Scan another</button>
        </div>
      </div>
    `, "scanner-title"));

    dialog!.querySelectorAll("[data-scanner-open]").forEach((link) => {
      link.addEventListener("click", () => controller.close());
    });
    dialog!.querySelector("#scanner-again")?.addEventListener("click", () => renderCapture());
    dialog!.querySelector("#scanner-register-new")?.addEventListener("click", () => {
      try {
        sessionStorage.setItem(SCAN_DRAFT_KEY, JSON.stringify({ name: detectedName, brand, model, packaging }));
      } catch { /* storage blocked */ }
      controller.close();
      navigate("/staff/items?add=1");
    });
  };

  const renderCapture = (notice = "", autoStart = false) => {
    const showStage = mode !== "upload";
    const isStreaming = Boolean(stream);
    const stageStatus = mode === "barcode"
      ? (!hasBarcodeDetector() ? "Auto-scan unavailable in this browser — enter code below" : isStreaming ? "Point at barcode or QR code" : "Barcode & QR lookup ready")
      : (isStreaming ? "Align item within frame · Scanning…" : "Camera preview ready");

    mount(dialog!, sheetContent(KICKER, "Scan item", html`
      <div class="scanner-body">
        <p class="muted scanner-lede">Take or choose a photo to identify an item and check for existing matches in the catalogue.</p>
        ${notice ? html`<p class="form-alert" role="status">${notice}</p>` : ""}

        ${showStage ? html`<div class="scanner-stage ${isStreaming ? "is-scanning" : ""}" id="scanner-stage">
          <video id="scanner-video" playsinline autoplay muted ${isStreaming ? "" : "hidden"}></video>
          ${!isStreaming ? html`<div class="scanner-stage__fallback">
            ${icon("camera")}
            <span>${mode === "barcode" ? "Scan a barcode or enter a code below" : "Start live camera or choose a photo"}</span>
          </div>` : ""}
          <div class="scanner-stage__top">
            <button type="button" class="scanner-pill" id="scanner-flash" aria-pressed="${String(torchOn)}">${torchOn ? "Flash On" : "Auto Flash"}</button>
            <button type="button" class="scanner-pill" id="scanner-flip">Flip Camera</button>
          </div>
          <p class="scanner-stage__status">${stageStatus}</p>
          <div class="scanner-reticle" aria-hidden="true">
            <span class="scanner-reticle__corner scanner-reticle__corner--tl"></span>
            <span class="scanner-reticle__corner scanner-reticle__corner--tr"></span>
            <span class="scanner-reticle__corner scanner-reticle__corner--bl"></span>
            <span class="scanner-reticle__corner scanner-reticle__corner--br"></span>
            <span class="scanner-reticle__beam"></span>
          </div>
          <p class="scanner-stage__detect" id="scanner-detect" role="status" hidden></p>
        </div>` : html`<div class="scanner-upload-card">
          ${icon("camera")}
          <p class="scanner-upload-card__title">Upload an item photo</p>
          <p class="muted scanner-lede">Choose an existing image or take a new photo to match against the catalogue.</p>
          <div class="scanner-actions">
            <button type="button" class="button button--primary" id="scanner-upload-take">Take photo</button>
            <button type="button" class="button button--secondary" id="scanner-upload-pick">Choose photo</button>
          </div>
        </div>`}

        <div class="scanner-modes" role="group" aria-label="Scanner mode">
          <button type="button" data-scan-mode="camera" aria-pressed="${String(mode === "camera")}">Live Camera</button>
          <button type="button" data-scan-mode="barcode" aria-pressed="${String(mode === "barcode")}">Barcode / QR</button>
          <button type="button" data-scan-mode="upload" aria-pressed="${String(mode === "upload")}">Upload Photo</button>
        </div>

        ${mode === "barcode" ? html`<form class="scanner-barcode-form" id="scanner-barcode-form">
          <label class="visually-hidden" for="scanner-barcode-input">Barcode or serial number</label>
          <input id="scanner-barcode-input" type="search" placeholder="Enter barcode, model, or serial number" autocomplete="off" />
          <button type="submit" class="button button--secondary button--sm">Look up</button>
        </form>` : ""}

        ${showStage ? html`<div class="scanner-dock">
          <div class="scanner-dock__item">
            <button type="button" class="scanner-dock__btn" id="scanner-dock-pick" aria-label="Choose photo">${icon("box")}</button>
            <span class="scanner-dock__label">Choose photo</span>
          </div>
          <div class="scanner-dock__item">
            <button type="button" class="scanner-shutter" id="scanner-capture-frame" aria-label="Capture Frame">
              <span class="scanner-shutter__core">${icon("camera")}</span>
            </button>
            <span class="scanner-dock__label scanner-dock__label--strong">Capture Frame</span>
          </div>
          <div class="scanner-dock__item">
            <button type="button" class="scanner-dock__btn" id="scanner-toggle-camera" aria-label="${isStreaming ? "Stop camera" : "Start camera"}">${icon(isStreaming ? "close" : "camera")}</button>
            <span class="scanner-dock__label">${isStreaming ? "Stop camera" : "Start camera"}</span>
          </div>
        </div>` : ""}

        <p class="scanner-tip">Tip: Keep the item centered under clear lighting for faster matching.</p>
        <input class="visually-hidden" id="scanner-take-input" type="file" accept="image/*" capture="environment" tabindex="-1" />
        <input class="visually-hidden" id="scanner-pick-input" type="file" accept="image/*" tabindex="-1" />
      </div>
    `, "scanner-title"));

    const video = dialog!.querySelector<HTMLVideoElement>("#scanner-video");
    const detectPill = dialog!.querySelector<HTMLElement>("#scanner-detect");
    if (video && stream) {
      video.srcObject = stream;
      void video.play().catch(() => {});
      if (mode === "barcode" && detectPill) startBarcodeLoop(video, detectPill);
    }

    const startCamera = async (quiet = false) => {
      if (!navigator.mediaDevices?.getUserMedia) {
        if (!quiet && !closed) renderCapture("Live camera is unavailable in this browser. Use Choose photo or Upload Photo.");
        return;
      }
      const reqId = ++cameraReqId;
      try {
        stream?.getTracks().forEach((track) => track.stop());
        stream = null;
        torchOn = false;
        const nextStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode }, audio: false });
        if (closed || mode === "upload" || reqId !== cameraReqId) {
          nextStream.getTracks().forEach((track) => track.stop());
          return;
        }
        stream = nextStream;
        renderCapture();
      } catch {
        if (!quiet && !closed && reqId === cameraReqId) renderCapture("Camera access was not granted. Use Choose photo or Upload Photo instead.");
      }
    };

    if (autoStart && showStage && !stream && (mode !== "barcode" || hasBarcodeDetector())) void startCamera(true);

    dialog!.querySelectorAll<HTMLButtonElement>("[data-scan-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const next = btn.dataset.scanMode as ScanMode;
        if (next === mode) return;
        mode = next;
        if (mode === "upload") stopStream();
        else stopBarcodeLoop();
        renderCapture("", mode !== "upload");
      });
    });

    dialog!.querySelector("#scanner-toggle-camera")?.addEventListener("click", () => {
      if (stream) { stopStream(); renderCapture(); }
      else void startCamera(false);
    });

    dialog!.querySelector("#scanner-flip")?.addEventListener("click", () => {
      facingMode = facingMode === "environment" ? "user" : "environment";
      void startCamera(false);
    });

    const flashBtn = dialog!.querySelector<HTMLButtonElement>("#scanner-flash");
    flashBtn?.addEventListener("click", async () => {
      const track = stream?.getVideoTracks()[0];
      if (!track) {
        if (detectPill) { detectPill.hidden = false; detectPill.textContent = "Start camera to toggle flash."; }
        return;
      }
      try {
        const nextTorch = !torchOn;
        await track.applyConstraints({ advanced: [{ torch: nextTorch } as MediaTrackConstraintSet] });
        torchOn = nextTorch;
        flashBtn.setAttribute("aria-pressed", String(torchOn));
        flashBtn.textContent = torchOn ? "Flash On" : "Auto Flash";
      } catch {
        if (detectPill) { detectPill.hidden = false; detectPill.textContent = "Flash control is not supported on this camera."; }
      }
    });

    dialog!.querySelector("#scanner-capture-frame")?.addEventListener("click", () => {
      if (stream && video && video.videoWidth && video.videoHeight) {
        const canvas = document.createElement("canvas");
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        ctx.drawImage(video, 0, 0);
        canvas.toBlob((blob) => {
          if (!blob) return;
          stopStream();
          void analyzeFile(new File([blob], "camera-scan.jpg", { type: "image/jpeg" }));
        }, "image/jpeg", 0.9);
        return;
      }
      dialog!.querySelector<HTMLInputElement>("#scanner-take-input")?.click();
    });

    dialog!.querySelector("#scanner-barcode-form")?.addEventListener("submit", (event) => {
      event.preventDefault();
      const input = dialog!.querySelector<HTMLInputElement>("#scanner-barcode-input");
      if (input?.value.trim()) void lookupByQuery(input.value);
    });

    const onFile = (event: Event) => {
      const input = event.target as HTMLInputElement;
      const file = input.files?.[0];
      if (file) {
        stopStream();
        void analyzeFile(file);
      }
    };
    dialog!.querySelector("#scanner-upload-take")?.addEventListener("click", () => dialog!.querySelector<HTMLInputElement>("#scanner-take-input")?.click());
    dialog!.querySelector("#scanner-upload-pick")?.addEventListener("click", () => dialog!.querySelector<HTMLInputElement>("#scanner-pick-input")?.click());
    dialog!.querySelector("#scanner-dock-pick")?.addEventListener("click", () => dialog!.querySelector<HTMLInputElement>("#scanner-pick-input")?.click());
    dialog!.querySelector("#scanner-take-input")?.addEventListener("change", onFile);
    dialog!.querySelector("#scanner-pick-input")?.addEventListener("change", onFile);
  };

  const analyzeFile = async (file: File) => {
    mount(dialog!, sheetContent(KICKER, "Scan item", html`
      <div class="scanner-body" aria-busy="true">
        <p class="muted" role="status">Reading photo and comparing against the catalogue…</p>
        <div class="skeleton skeleton--text"></div>
        <div class="skeleton skeleton--text"></div>
      </div>
    `, "scanner-title"));

    try {
      const prepared = await preparePhoto(file);
      const previewUrl = await dataUrl(prepared.display);
      const kept = readKept<InventoryReply>("/api/staff/inventory");
      const [answer, inventory] = await Promise.all([
        api<ScanAnswer>("/api/staff/catalogue/photo-name", {
          method: "POST",
          body: prepared.thumb,
          headers: { "content-type": "image/jpeg" },
          ...(typeof AbortSignal.timeout === "function" ? { signal: AbortSignal.timeout(15_000) } : {})
        }),
        kept ? Promise.resolve(kept) : api<InventoryReply>("/api/staff/inventory").catch(() => ({ items: [] }))
      ]);

      const detectedName = answer.name?.trim() || "";
      const brand = answer.brand?.trim() || "";
      const model = answer.model?.trim() || "";
      const packaging = answer.packaging?.trim() || "";
      const items = inventory.items ?? [];
      const matches = possibleDuplicates(
        {
          name: detectedName || [brand, model].filter(Boolean).join(" "),
          photoName: detectedName || null,
          brand: brand || null,
          model: model || null,
          photoHash: prepared.hash
        },
        items
      );
      renderMatchResults({ detectedName, brand, model, packaging, previewUrl, items, matches });
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) { controller.close(); expired(); return; }
      mount(dialog!, sheetContent(KICKER, "Scan item", html`
        <div class="scanner-body">
          ${emptyState("Could not scan this photo", failure(error), html`<button type="button" class="button button--secondary" id="scanner-retry">Try again</button>`, "error", 3)}
        </div>
      `, "scanner-title"));
      dialog!.querySelector("#scanner-retry")?.addEventListener("click", () => renderCapture());
    }
  };

  renderCapture("", true);
  controller.open(opener ?? undefined);
}
