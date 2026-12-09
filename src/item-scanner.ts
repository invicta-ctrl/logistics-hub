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

type InventoryReply = {
  items?: DuplicateKnown[];
};

const SCAN_DRAFT_KEY = "hub-scan-draft";

/**
 * Dedicated Intelligent Item Scanner (V2.0.2): opens from any staff page, captures a live camera frame or photo,
 * extracts name/brand/model/packaging via /api/staff/catalogue/photo-name, compares against the live catalogue,
 * and lets staff open an existing match or register a genuinely new item without auto-mutating anything.
 */
export function openItemScanner(opener?: HTMLElement | null): void {
  let dialog = document.querySelector<HTMLDialogElement>("#item-scanner-sheet");
  if (!dialog) {
    dialog = document.createElement("dialog");
    dialog.id = "item-scanner-sheet";
    dialog.className = "sheet scanner-sheet";
    dialog.setAttribute("aria-labelledby", "scanner-title");
    document.body.appendChild(dialog);
  }

  let stream: MediaStream | null = null;
  const stopStream = () => {
    stream?.getTracks().forEach((track) => track.stop());
    stream = null;
  };

  const controller = createSheet(dialog, {
    onClose: () => {
      stopStream();
      if (opener && opener.isConnected) opener.focus();
    }
  });

  const renderCapture = (notice = "") => {
    stopStream();
    mount(dialog!, sheetContent("Scanner", "Scan item", html`
      <div class="scanner-body">
        <p class="muted scanner-lede">Take or choose a photo to identify an item and check for existing matches in the catalogue.</p>
        ${notice ? html`<p class="form-alert" role="status">${notice}</p>` : ""}
        <div class="scanner-live" id="scanner-live" hidden>
          <video id="scanner-video" playsinline autoplay muted></video>
          <div class="scanner-live__actions">
            <button type="button" class="button button--primary" id="scanner-capture-frame">${icon("camera")}Capture frame</button>
            <button type="button" class="button button--secondary" id="scanner-stop-camera">Stop camera</button>
          </div>
        </div>
        <div class="scanner-actions" id="scanner-actions">
          <button type="button" class="button button--primary" id="scanner-start-camera">${icon("camera")}Use live camera</button>
          <label class="button button--secondary" for="scanner-take-input">Take photo</label>
          <label class="button button--ghost" for="scanner-pick-input">Choose photo</label>
          <input class="visually-hidden" id="scanner-take-input" type="file" accept="image/*" capture="environment" />
          <input class="visually-hidden" id="scanner-pick-input" type="file" accept="image/*" />
        </div>
      </div>
    `, "scanner-title"));

    const liveBox = dialog!.querySelector<HTMLElement>("#scanner-live")!;
    const video = dialog!.querySelector<HTMLVideoElement>("#scanner-video")!;
    const actionsBox = dialog!.querySelector<HTMLElement>("#scanner-actions")!;

    dialog!.querySelector("#scanner-start-camera")?.addEventListener("click", async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        renderCapture("Live camera is unavailable in this browser. Use Take photo or Choose photo.");
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
        video.srcObject = stream;
        liveBox.hidden = false;
        actionsBox.hidden = true;
      } catch {
        renderCapture("Camera access was not granted. Use Take photo or Choose photo instead.");
      }
    });

    dialog!.querySelector("#scanner-stop-camera")?.addEventListener("click", () => {
      stopStream();
      liveBox.hidden = true;
      actionsBox.hidden = false;
    });

    dialog!.querySelector("#scanner-capture-frame")?.addEventListener("click", () => {
      if (!video.videoWidth || !video.videoHeight) return;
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
    });

    const onFile = (event: Event) => {
      const input = event.target as HTMLInputElement;
      const file = input.files?.[0];
      if (file) void analyzeFile(file);
    };
    dialog!.querySelector("#scanner-take-input")?.addEventListener("change", onFile);
    dialog!.querySelector("#scanner-pick-input")?.addEventListener("change", onFile);
  };

  const analyzeFile = async (file: File) => {
    mount(dialog!, sheetContent("Scanner", "Scan item", html`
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
      const summary = matchSummary(matches);

      mount(dialog!, sheetContent("Scanner", "Scan results", html`
        <div class="scanner-body">
          <div class="scanner-result-head">
            <img class="scanner-preview" src="${previewUrl}" alt="Scanned item preview" />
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
                <img class="scanner-match__thumb" src="${photoUrl(match.id, "thumb")}" alt="" loading="lazy" />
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
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) { controller.close(); expired(); return; }
      mount(dialog!, sheetContent("Scanner", "Scan item", html`
        <div class="scanner-body">
          ${emptyState("Could not scan this photo", failure(error), html`<button type="button" class="button button--secondary" id="scanner-retry">Try again</button>`, "error", 3)}
        </div>
      `, "scanner-title"));
      dialog!.querySelector("#scanner-retry")?.addEventListener("click", () => renderCapture());
    }
  };

  renderCapture();
  controller.open(opener ?? undefined);
}
