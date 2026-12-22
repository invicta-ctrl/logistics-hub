import { devices, expect, test, type Page, type Request, type Route } from "@playwright/test";

/* V1.5 Rapid Catalogue on fictional data with a small stateful server behind the API: sessions, captures, photos and bulk edits. */

/**
 * Cataloguing and checks run in the installed Catalog (LH-IP02-S03): a plain browser tab shows only how to install it. These tests open
 * the Catalog as the installed app, by answering the standalone display-mode query as an installed window does.
 */
const asInstalledApp = () => {
  const native = window.matchMedia.bind(window);
  window.matchMedia = (query: string) => query.includes("display-mode: standalone")
    ? ({ matches: true, media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false } as unknown as MediaQueryList)
    : native(query);
};

// Every test here is the installed app, except those about what a browser tab shows instead.
test.beforeEach(async ({ page }, testInfo) => { if (!testInfo.titlePath.some((title) => title.includes("in a browser tab"))) await page.addInitScript(asInstalledApp); });

const session = { authenticated: true, id: "ACC-staff", username: "staff.sample", displayName: "Staff Sample", role: "STAFF", access: "DoL", hub: true, mustChangePassword: false, recovery: null, selfServiceReviews: 0, selfServiceClosed: false, directory: null };
const SESSION_ID = "CS-00000000-0000-4000-8000-000000000001";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

const place = (id: string, name: string, parentId: string | null) => ({ id, name, parentId, directions: null, visibility: "STAFF_ONLY", active: true, updatedAt: "2026-10-03T00:00:00.000Z", photo: null, itemCount: 0, openReports: 0 });
const PLACES = [place("LOC-0001", "Office", null), place("LOC-0002", "Cabinet 1", "LOC-0001"), place("LOC-0003", "Shelf 2", "LOC-0002"), place("LOC-0004", "Shelf 3", "LOC-0002")];

type Item = Record<string, unknown> & { id: string; name: string };
const base = (id: string, name: string, extra: Record<string, unknown> = {}): Item => ({
  id, name, aliases: null, category: "OFFICE SUPPLIES", itemType: "Consumable", unit: "piece", status: "ACTIVE", needsReview: false, lendingAudience: "NOT_AVAILABLE_FOR_LENDING", onHand: 12,
  reorderThreshold: 0, locationId: "LOC-0004", legacyLocation: null, openReports: 0, listed: false, stockArea: "Inventory", expiresOn: null, lastCountedAt: null, reorderStatus: null, onLoan: 0,
  consumptionMode: "WHOLE_UNIT", openUnits: 0, openCondition: null, photoId: null, photoHash: null, countNeeded: false, updatedAt: "2026-10-03T00:00:00.000Z", model: null, serialNumber: null, ...extra
});

type Server = ReturnType<typeof serve>;
function serve(page: Page, options: { items?: Item[]; active?: boolean; photoCleanup?: { cleanable: boolean; canEnable?: boolean; cleanupReason: string } } = {}) {
  const state = {
    items: options.items ?? [base("ITM-0001", "Whiteboard Marker Black"), base("ITM-0002", "Stapler", { itemType: "Loanable", category: "EQUIPMENT", onHand: 3 }), base("ITM-0003", "Bond Paper A4", { category: "PAPER", unit: "ream", consumptionMode: "OPEN_UNIT" })],
    started: Boolean(options.active), placeId: "LOC-0003",
    captures: [] as Array<Record<string, unknown>>,
    photos: [] as Array<{ item: string; hash: string | null; recheck: boolean }>,
    /** Ambient assist: what the photo check answers, and how often it was asked. */
    photoName: null as string | null,
    photoAsks: 0,
    bulk: [] as Array<{ action: string; value?: string; count: number }>,
    /** "drop": the request never arrives; "lose": the server saves it but the answer is lost; "photo": the first photo upload fails. */
    fail: "" as "" | "drop" | "lose" | "photo",
    finished: false,
    /** V1.6: this device's offline cataloguing lease (when it ends), and every session start the device sent. */
    lease: null as number | null,
    starts: [] as Array<Record<string, unknown>>
  };
  const json = (route: Route, body: unknown, status = 200, headers: Record<string, string> = {}) => route.fulfill({ status, contentType: "application/json", headers, body: JSON.stringify(body) });
  const info = () => ({ id: SESSION_ID, locationId: state.placeId, place: PLACES.find((entry) => entry.id === state.placeId) ? (state.placeId === "LOC-0003" ? "Office › Cabinet 1 › Shelf 2" : "Office › Cabinet 1 › Shelf 3") : null, status: state.finished ? "FINISHED" : "ACTIVE", startedAt: "2026-10-04T01:00:00.000Z", finishedAt: state.finished ? "2026-10-04T02:00:00.000Z" : null, saved: state.captures.length, reviewLater: state.captures.filter((entry) => entry.behaviour === "REVIEW_LATER").length, owner: "Staff Sample", mine: true });
  const detail = () => ({ session: info(), photoCleanup: options.photoCleanup, counts: state.captures.reduce<Record<string, number>>((out, entry) => ({ ...out, [String(entry.behaviour)]: (out[String(entry.behaviour)] ?? 0) + 1 }), {}),
    recent: [...state.captures].reverse().map((entry) => ({ captureId: entry.id, behaviour: entry.behaviour, capturedAt: "2026-10-04T01:05:00.000Z", itemId: entry.itemId, name: entry.name, category: entry.category || "UNSORTED", itemType: entry.behaviour === "BORROW" ? "Loanable" : entry.behaviour === "REVIEW_LATER" ? "NEEDS_REVIEW" : "Consumable", consumptionMode: entry.behaviour === "GRADUAL" ? "OPEN_UNIT" : "WHOLE_UNIT", unit: entry.unit || "piece", stockArea: "Inventory", onHand: entry.quantity, place: "Office › Cabinet 1 › Shelf 2", photoId: null })) });

  const ready = (async () => {
    await page.route("**/api/staff/session", (route) => json(route, session));
    await page.route("**/api/staff/inventory", (route) => json(route, { revision: 1, items: state.items, categories: ["EQUIPMENT", "OFFICE SUPPLIES", "PAPER"], units: ["piece", "ream"], locations: PLACES }, 200, { etag: `"r${state.items.length}"` }));
    await page.route("**/api/staff/catalogue/snapshot", (route) => route.request().headers()["if-none-match"] === `"r${state.items.length}"` ? route.fulfill({ status: 304 })
      : json(route, { revision: state.items.length, items: state.items, categories: ["EQUIPMENT", "OFFICE SUPPLIES", "PAPER"], units: ["piece", "ream"], places: PLACES.map(({ id, name, parentId, active }) => ({ id, name, parentId, active })) }, 200, { etag: `"r${state.items.length}"` }));
    await page.route("**/api/staff/locations", (route) => json(route, { revision: 1, locations: PLACES }, 200, { etag: '"r1"' }));
    await page.route("**/api/staff/catalogue", (route) => json(route, { session: state.started && !state.finished ? info() : null, others: [], reviewLater: { total: state.captures.filter((entry) => entry.behaviour === "REVIEW_LATER").length, items: state.captures.filter((entry) => entry.behaviour === "REVIEW_LATER").map((entry) => ({ id: entry.itemId, name: entry.name, capturedAt: "2026-10-04T01:05:00.000Z", place: "Office › Cabinet 1 › Shelf 2", photoId: null, onHand: entry.quantity, unit: "piece" })) } }));
    await page.route("**/api/staff/catalogue/sessions", async (route) => { state.starts.push(route.request().postDataJSON() as Record<string, unknown>); state.started = true; await json(route, { id: SESSION_ID, resumed: false }, 201); });
    await page.route("**/api/staff/catalogue/offline", async (route) => {
      const method = route.request().method();
      if (method === "POST") state.lease = Date.now() + 7 * 24 * 60 * 60 * 1000;
      if (method === "DELETE") state.lease = null;
      await json(route, { signedIn: true, lease: state.lease ? { expiresAt: state.lease } : null, account: { id: session.id, displayName: session.displayName, username: session.username, role: session.role, access: session.access } });
    });
    await page.route(`**/api/staff/catalogue/sessions/${SESSION_ID}`, async (route) => {
      if (route.request().method() === "PATCH") { state.placeId = (route.request().postDataJSON() as { locationId: string }).locationId; await json(route, { locationId: state.placeId }); } else await json(route, detail());
    });
    await page.route(`**/api/staff/catalogue/sessions/${SESSION_ID}/finish`, async (route) => { state.finished = true; await json(route, { saved: state.captures.length, reviewLater: 0 }); });
    await page.route(`**/api/staff/catalogue/sessions/${SESSION_ID}/unreviewed`, (route) => json(route, { items: state.captures.filter((entry) => entry.behaviour !== "REVIEW_LATER").map((entry) => ({ id: entry.itemId, updatedAt: "2026-10-04T01:05:00.000Z" })) }));
    await page.route(`**/api/staff/catalogue/sessions/${SESSION_ID}/captures`, async (route) => {
      if (state.fail === "drop") { await route.abort("connectionrefused"); return; }
      const body = route.request().postDataJSON() as Record<string, unknown> & { id: string; name: string; acknowledged: string[] };
      const earlier = state.captures.find((entry) => entry.id === body.id);
      if (earlier) { await json(route, { id: earlier.itemId, captureId: body.id, replayed: true }); return; }
      const twin = state.items.find((entry) => entry.name.toLowerCase() === body.name.toLowerCase() && !body.acknowledged.includes(entry.id));
      if (twin) { await json(route, { error: "This may already be in the catalog.", duplicates: [{ id: twin.id, reason: "Same name", strong: true }] }, 409); return; }
      const id = `ITM-${String(1000 + state.captures.length)}`;
      state.captures.push({ ...body, itemId: id });
      state.items.push(base(id, body.name, { category: body.category || "UNSORTED", unit: body.unit || "piece", needsReview: true }));
      if (state.fail === "lose") { state.fail = ""; await route.abort("connectionreset"); return; }
      await json(route, { id, captureId: body.id, replayed: false }, 201);
    });
    await page.route("**/api/staff/items/ITM-*/photo", async (route) => {
      if (state.fail === "photo") { state.fail = ""; await route.abort("connectionrefused"); return; }
      const hash = /name="hash"\r\n\r\n([0-9a-f]{16})/.exec(route.request().postDataBuffer()?.toString("latin1") ?? "")?.[1] ?? null;
      const form = route.request().postDataBuffer()?.toString("latin1") ?? "";
      state.photos.push({ item: /items\/(ITM-\d+)\/photo/.exec(route.request().url())![1]!, hash, recheck: /name="recheck"\r\n\r\n1/.test(form) });
      await json(route, { photo: { id: "00000000-0000-4000-8000-0000000000aa", width: 1, height: 1 } });
    });
    await page.route("**/api/staff/catalogue/photo-name", async (route) => {
      state.photoAsks += 1;
      expect(route.request().headers()["content-type"]).toBe("image/jpeg");
      await json(route, { name: state.photoName }, 200, { "cache-control": "private, no-store" });
    });
    await page.route("**/ai-offer", (route) => json(route, { ...route.request().postDataJSON(), expiresAt: Date.now() + 60000, proposal: null, reason: "NO_RELEVANT_EVIDENCE" }));
    await page.route("**/api/staff/items/bulk", async (route) => {
      const body = route.request().postDataJSON() as { action: string; value?: string; items: Array<{ id: string }> };
      state.bulk.push({ action: body.action, value: body.value, count: body.items.length });
      for (const entry of body.items) { const found = state.items.find((each) => each.id === entry.id); if (found && body.action === "MOVE") found.locationId = body.value; if (found && body.action === "REVIEWED") found.needsReview = false; }
      await json(route, { applied: body.items.length, unchanged: 0, skipped: [] });
    });
    await page.route("**/api/staff/media/**", (route) => route.fulfill({ contentType: "image/png", body: PNG }));
  })();
  return { state, ready };
}

const bar = (page: Page) => page.locator("#cat-sync");
const name = (page: Page) => page.getByLabel("Name", { exact: true });
const pick = (page: Page, text: string) => page.locator(".cat-choice", { hasText: text }).first();
const rows = (page: Page) => page.locator("#cat-list .cat-row");

async function begin(page: Page, server: Server) {
  page.on("pageerror", (error) => console.log("PAGEERROR", error.message, error.stack?.split("\n").slice(0, 3).join(" | ")));
  page.on("console", (message) => { if (message.type() === "error") console.log("CONSOLE", message.text()); });
  await server.ready;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/staff/catalogue?session=${SESSION_ID}`);
  await expect(name(page)).toBeFocused();
}

test("a library photo is kept whole and mobile save actions leave focused fields visible", async ({ page }) => {
  const server = serve(page, { active: true });
  await begin(page, server);
  await expect(page.locator("#cat-file")).toHaveAttribute("capture", "environment");
  await expect(page.locator("#cat-library")).not.toHaveAttribute("capture");
  await expect(page.getByRole("button", { name: "Choose photo or file", exact: true })).toBeVisible();
  const libraryChooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Choose photo or file", exact: true }).click();
  expect(await (await libraryChooser).element().getAttribute("id")).toBe("cat-library");
  const cameraChooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Take photo", exact: true }).click();
  expect(await (await cameraChooser).element().getAttribute("capture")).toBe("environment");
  const portrait = Buffer.from(await page.evaluate(async () => {
    const canvas = Object.assign(document.createElement("canvas"), { width: 80, height: 160 });
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#6c1d45"; context.fillRect(0, 0, 80, 80);
    context.fillStyle = "#f4b942"; context.fillRect(0, 80, 80, 80);
    const blob = await new Promise<Blob>((resolve) => canvas.toBlob((value) => resolve(value!), "image/png"));
    return [...new Uint8Array(await blob.arrayBuffer())];
  }));
  await page.locator("#cat-library").setInputFiles({ name: "portrait.png", mimeType: "image/png", buffer: portrait });
  const photo = page.locator("#cat-photo img");
  await expect(photo).toBeVisible();
  await expect(photo).toHaveCSS("object-fit", "contain");
  await expect.poll(async () => photo.evaluate((image) => {
    const portraitImage = image as HTMLImageElement;
    return portraitImage.naturalHeight > portraitImage.naturalWidth;
  })).toBe(true);
  await page.setViewportSize({ width: 390, height: 430 });
  await page.locator("#cat-more summary").click();
  const notes = page.getByLabel(/Notes/);
  await notes.scrollIntoViewIfNeeded();
  await notes.focus();
  const clearOfSaveActions = await page.evaluate(() => {
    const field = document.querySelector<HTMLTextAreaElement>("#cat-notes")!.getBoundingClientRect();
    const save = document.querySelector<HTMLElement>(".cat-actions")!.getBoundingClientRect();
    return field.top >= 0 && field.bottom <= window.innerHeight && (save.top >= window.innerHeight || field.bottom <= save.top || field.top >= save.bottom);
  });
  expect(clearOfSaveActions).toBe(true);
  await expect(page.locator(".cat-actions")).toHaveCSS("position", "static");
});

test.describe("in a browser tab (LH-IP02-S03)", () => {
  test("the Catalog shows only how to install it and the way back, and starts nothing", async ({ page }) => {
    const server = serve(page);
    await server.ready;
    await page.goto("/staff/catalogue");
    await expect(page.getByRole("heading", { level: 1, name: "The Catalog is an app" })).toBeVisible();
    await expect(page.locator(".cat-app .cat-steps li").first()).toBeVisible();
    await expect(page.getByRole("link", { name: "Open the staff workspace" })).toHaveAttribute("href", "/staff/home");
    await expect(page.getByRole("link", { name: /Catalog in Administration/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Start cataloguing/ })).toHaveCount(0);
    expect(server.state.starts).toHaveLength(0);
    // It is still the Catalog's own page, with its manifest, so the app installs from here.
    expect(await page.evaluate(() => document.querySelector('link[rel="manifest"]')?.getAttribute("href"))).toBe("/catalogue.webmanifest");
  });

  test("administrators are also offered the Catalog in Administration", async ({ page }) => {
    const server = serve(page);
    await server.ready;
    const owner = { ...session, role: "OWNER", access: "OWNER" };
    await page.route("**/api/staff/session", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify(owner) }));
    await page.route("**/api/staff/catalogue/offline", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ signedIn: true, lease: null, account: { id: owner.id, displayName: owner.displayName, username: owner.username, role: owner.role, access: owner.access } }) }));
    await page.goto("/staff/catalogue");
    await expect(page.getByRole("link", { name: /Catalog in Administration/ })).toHaveAttribute("href", "/staff/admin/catalog");
  });
});

test.describe("Administration › Catalog (LH-IP02-S03)", () => {
  test("runs a session in a sheet: the place is part of it, it stays open after each save, and Finish ends it there", async ({ page }) => {
    const server = serve(page);
    await server.ready;
    const owner = { ...session, role: "OWNER", access: "OWNER" };
    const answer = (body: unknown) => (route: Route) => route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
    await page.route("**/api/staff/session", answer(owner));
    await page.route("**/api/staff/admin/catalog", answer({ active: 3, unclassified: 0, captured: 0, capturedClassified: 0 }));
    await page.route("**/api/staff/admin/catalog/aliases*", answer({ items: [], more: false }));
    await page.route("**/api/staff/admin/catalog/proposals", answer({ proposals: [], metrics: [] }));
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto("/staff/admin/catalog");
    await page.getByRole("button", { name: "Start cataloguing" }).click();
    const sheet = page.getByRole("dialog", { name: "Catalog" });
    await expect(sheet.getByText("Cataloguing in")).toBeVisible();
    // The address stays Administration's: the session lives in the sheet, not on the Catalog's page.
    await expect(page).toHaveURL(/\/staff\/admin\/catalog$/);
    expect(server.state.starts).toHaveLength(1);
    await name(page).fill("whiteboard marker blue");
    await page.getByRole("button", { name: "Use these" }).click();
    await sheet.getByRole("button", { name: "Save & next" }).click();
    await expect(name(page)).toHaveValue("");
    await expect(name(page)).toBeFocused();
    await expect.poll(() => server.state.captures.length).toBe(1);
    expect(server.state.captures[0]).toMatchObject({ locationId: "LOC-0003", name: "Whiteboard Marker Blue" });
    page.once("dialog", (dialog) => void dialog.accept());
    await sheet.getByRole("button", { name: "Finish" }).click();
    await expect(sheet.getByRole("heading", { name: "Cataloguing finished" })).toBeVisible();
    await expect(sheet.getByRole("button", { name: "Start another session" })).toBeVisible();
    await expect(sheet.getByRole("link", { name: "Back to Add items" })).toHaveCount(0);
    expect(server.state.finished).toBe(true);
  });

  test("a remembered place that was retired starts the session with no place, and the place chosen in the sheet is remembered", async ({ page }) => {
    const server = serve(page);
    await server.ready;
    const owner = { ...session, role: "OWNER", access: "OWNER" };
    const answer = (body: unknown) => (route: Route) => route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
    await page.route("**/api/staff/session", answer(owner));
    await page.route("**/api/staff/admin/catalog", answer({ active: 3, unclassified: 0, captured: 0, capturedClassified: 0 }));
    await page.route("**/api/staff/admin/catalog/aliases*", answer({ items: [], more: false }));
    await page.route("**/api/staff/admin/catalog/proposals", answer({ proposals: [], metrics: [] }));
    // The place this person last catalogued in has since been retired, so the server refuses to start a session there.
    await page.route("**/api/staff/catalogue/sessions", async (route) => {
      if ((route.request().postDataJSON() as { locationId?: string | null }).locationId === "LOC-RETIRED") {
        await route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: "That place is inactive, so items cannot be kept there. Choose another place." }) });
        return;
      }
      await route.fallback();
    });
    await page.addInitScript(() => window.localStorage.setItem("catalogue-last-place", "LOC-RETIRED"));
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto("/staff/admin/catalog");
    await page.getByRole("button", { name: "Start cataloguing" }).click();
    const sheet = page.getByRole("dialog", { name: "Catalog" });
    await expect(sheet.getByText("Cataloguing in")).toBeVisible();
    expect(server.state.starts).toEqual([{ locationId: null }]);
    expect(await page.evaluate(() => window.localStorage.getItem("catalogue-last-place"))).toBeNull();
    // Moving the session to a place makes the next session start there.
    await sheet.locator("#cat-place").click();
    await sheet.locator("#cat-place-select").selectOption("LOC-0003");
    await expect.poll(() => page.evaluate(() => window.localStorage.getItem("catalogue-last-place"))).toBe("LOC-0003");
  });
});

test.describe("starting and resuming", () => {
  test("a place is chosen once, and an open session resumes from the Catalogue page", async ({ page }) => {
    const server = serve(page);
    await server.ready;
    await page.goto("/staff/catalogue");
    await page.getByLabel("Place", { exact: true }).selectOption("LOC-0003");
    await page.getByRole("button", { name: /^Start cataloguing/ }).click();
    await expect(page).toHaveURL(/session=CS-/);
    await expect(page.locator("#cat-place-name")).toHaveText("Office › Cabinet 1 › Shelf 2");
    await page.goto("/staff/catalogue");
    await expect(page.getByRole("heading", { name: "Your session is open" })).toBeVisible();
    await page.getByRole("link", { name: /Resume cataloguing/ }).click();
    await expect(name(page)).toBeFocused();
  });

  test("Quick Catalog opens its place picker directly", async ({ page }) => {
    const server = serve(page);
    await server.ready;
    await page.goto("/staff/catalogue");
    await expect(page.getByRole("heading", { name: "Add items", level: 1 })).toBeVisible();
    await expect(page.getByLabel("Place", { exact: true })).toBeVisible();
  });
});

test.describe("capturing a mixed shelf", () => {
  test("each item is its own decision: suggestions are offered, explained, and never chosen for you", async ({ page }) => {
    const server = serve(page, { active: true });
    await begin(page, server);
    await name(page).fill("whiteboard marker blue");
    // A look-alike suggests, and says why, but nothing is selected.
    await expect(pick(page, "Take")).toHaveClass(/is-suggested/);
    await expect(page.locator("#cat-why")).toContainText("Like “Whiteboard Marker Black”");
    await expect(page.locator(".cat-choice[aria-pressed=true]")).toHaveCount(0);
    await page.getByRole("button", { name: "Save & next" }).click();
    await expect(page.locator("#cat-alert")).toContainText("Choose how it is used");
    expect(server.state.captures).toHaveLength(0);
    // One tap takes the suggestions; the person still presses Save.
    await page.getByRole("button", { name: "Use these" }).click();
    await expect(pick(page, "Take")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByLabel("Category")).toHaveValue("OFFICE SUPPLIES");
    await expect(page.getByLabel("Counted in")).toHaveValue("piece");
    await page.getByRole("button", { name: "One more" }).click();
    await page.getByRole("button", { name: "Save & next" }).click();
    await expect(name(page)).toBeFocused();
    await expect(name(page)).toHaveValue("");
    await expect(rows(page).first()).toContainText("Whiteboard Marker Blue");
    await expect(rows(page).first()).toContainText("2 pieces");
    await expect(rows(page).first().getByText("Saved", { exact: true })).toBeVisible();
    expect(server.state.captures[0]).toMatchObject({ behaviour: "CONSUME", quantity: 2, locationId: "LOC-0003", category: "OFFICE SUPPLIES", unit: "piece" });

    // A loanable on the same shelf, chosen with the keyboard (Alt + 1 to 4).
    await name(page).fill("Extension cord 5 m");
    await page.getByLabel("Category").fill("ELECTRICAL");
    await page.getByLabel("Counted in").fill("piece");
    await page.getByLabel("Counted in").blur();
    await page.keyboard.press("Alt+1");
    await expect(pick(page, "Borrow & return")).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("Control+Enter");
    await expect(rows(page)).toHaveCount(2);

    // Not sure: kept and counted, category and unit can wait.
    await name(page).fill("Black box with cables");
    await pick(page, "Not sure").click();
    await expect(page.getByText("optional for now").first()).toBeVisible();
    await page.getByRole("button", { name: "One more" }).click();
    await page.getByRole("button", { name: "Save & next" }).click();
    await expect(rows(page)).toHaveCount(3);
    await expect(rows(page).first().getByText("Review later", { exact: true })).toBeVisible();
    await expect.poll(() => server.state.captures.map((entry) => entry.behaviour)).toEqual(["CONSUME", "BORROW", "REVIEW_LATER"]);
    expect(server.state.captures[2]).toMatchObject({ category: "", unit: "", quantity: 2 });
    await expect(page.locator("#cat-count")).toHaveText("3 items");
    await expect(bar(page)).toHaveText("All saved");
  });

  test("a possible duplicate is shown first, and only a second press saves it as a separate item", async ({ page }) => {
    const server = serve(page, { active: true });
    await begin(page, server);
    await name(page).fill("stapler");
    await expect(page.getByRole("group", { name: "Possible matches" })).toContainText("Stapler");
    await expect(page.getByRole("link", { name: /Open Stapler/ })).toHaveAttribute("href", "/staff/items?item=ITM-0002");
    await pick(page, "Borrow").click();
    await page.getByLabel("Category").fill("EQUIPMENT");
    await page.getByLabel("Counted in").fill("piece");
    await page.getByRole("button", { name: "Save & next" }).click();
    expect(server.state.captures).toHaveLength(0);
    await expect(page.getByRole("button", { name: "Save as a separate item" })).toBeFocused();
    await page.getByRole("button", { name: "Save as a separate item" }).click();
    await expect(rows(page).first().getByText("Saved", { exact: true })).toBeVisible();
    expect(server.state.captures[0]).toMatchObject({ name: "Stapler", acknowledged: ["ITM-0002"] });
  });

  test("an item saved a moment ago is noticed as a possible match before the server's list has caught up", async ({ page }) => {
    const server = serve(page, { active: true });
    await begin(page, server);
    await name(page).fill("Paper trimmer");
    await pick(page, "Borrow").click();
    await page.getByLabel("Category").fill("EQUIPMENT");
    await page.getByLabel("Counted in").fill("piece");
    await page.getByRole("button", { name: "Save & next" }).click();
    await expect(rows(page).first().getByText("Saved", { exact: true })).toBeVisible();
    await name(page).fill("paper trimmer");
    await expect(page.getByRole("group", { name: "Possible matches" })).toContainText("Paper Trimmer");
  });

  test("tapping a category or unit chip fills exactly that value, spaces and all", async ({ page }) => {
    const server = serve(page, { active: true });
    await begin(page, server);
    await name(page).fill("Pencil case");
    await page.locator("#cat-category-chips .cat-chip", { hasText: "Office Supplies" }).click();
    await expect(page.getByLabel("Category")).toHaveValue("OFFICE SUPPLIES");
    await page.locator("#cat-unit-chips .cat-chip", { hasText: "ream" }).click();
    await expect(page.getByLabel("Counted in")).toHaveValue("ream");
    await pick(page, "Take").click();
    await page.getByRole("button", { name: "Save & next" }).click();
    await expect(rows(page).first().getByText("Saved", { exact: true })).toBeVisible();
    expect(server.state.captures[0]).toMatchObject({ category: "OFFICE SUPPLIES", unit: "ream" });
  });

  test("Save pressed twice quickly queues the item once", async ({ page }) => {
    const server = serve(page, { active: true });
    await begin(page, server);
    await name(page).fill("Stamp pad");
    await pick(page, "Take").click();
    await page.getByLabel("Category").fill("OFFICE SUPPLIES");
    await page.getByLabel("Counted in").fill("piece");
    await page.evaluate(() => { const form = document.querySelector("#cat-form")!; form.dispatchEvent(new Event("submit", { cancelable: true })); form.dispatchEvent(new Event("submit", { cancelable: true })); });
    await expect(rows(page).first().getByText("Saved", { exact: true })).toBeVisible();
    expect(server.state.captures).toHaveLength(1);
  });

  test("Enter moves to the next field instead of saving", async ({ page }) => {
    const server = serve(page, { active: true });
    await begin(page, server);
    await name(page).fill("Tape");
    await name(page).press("Enter");
    await expect(page.locator(".cat-choice").first()).toBeFocused();
    expect(server.state.captures).toHaveLength(0);
  });
});

test("a look-alike of an item saved a moment ago on this page is saved as a separate item, naming it", async ({ page }) => {
  const server = serve(page, { active: true });
  await begin(page, server);
  for (const press of [1, 2]) {
    await name(page).fill(press === 1 ? "Label maker" : "label maker");
    await pick(page, "Borrow").click();
    await page.getByLabel("Category").fill("EQUIPMENT");
    await page.getByLabel("Counted in").fill("piece");
    await page.getByRole("button", { name: "Save & next" }).click();
    if (press === 1) await expect(rows(page).first().getByText("Saved", { exact: true })).toBeVisible();
  }
  // The first item is on the server now: it is named by its item, and the second press saves past it.
  await expect(page.getByRole("group", { name: "Possible matches" })).toContainText("Label Maker");
  await page.getByRole("button", { name: "Save as a separate item" }).click();
  await expect.poll(() => server.state.captures.length).toBe(2);
  await expect(bar(page)).toHaveText("All saved");
  expect(server.state.captures.map((entry) => entry.name)).toEqual(["Label Maker", "Label Maker"]);
  expect(server.state.captures[1]!.acknowledged).toEqual([server.state.captures[0]!.itemId]);
});

test.describe("saving survives a dropped connection", () => {
  test("a record that could not be sent is shown as unsaved, kept through a reload, and sent once when the connection is back", async ({ page }) => {
    const server = serve(page, { active: true });
    await begin(page, server);
    server.state.fail = "drop";
    await name(page).fill("Label printer");
    await pick(page, "Borrow").click();
    await page.getByLabel("Category").fill("EQUIPMENT");
    await page.getByLabel("Counted in").fill("piece");
    await page.getByRole("button", { name: "Save & next" }).click();
    await expect(rows(page).first()).toContainText("Not saved yet");
    await expect(bar(page)).toContainText("1 waiting to send");
    expect(server.state.captures).toHaveLength(0);
    // The page is reloaded while offline: the item is still there, waiting.
    await page.reload();
    await expect(rows(page).first()).toContainText("Label Printer");
    await expect(rows(page).first()).toContainText("Not saved yet");
    server.state.fail = "";
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(rows(page).first().getByText("Saved", { exact: true })).toBeVisible();
    await expect(bar(page)).toHaveText("All saved");
    expect(server.state.captures).toHaveLength(1);
    // And it is gone from the device once the server has it all.
    await page.reload();
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page).first()).not.toContainText("Not saved");
  });

  test("a save whose answer was lost is retried without making a second item", async ({ page }) => {
    const server = serve(page, { active: true });
    await begin(page, server);
    server.state.fail = "lose";
    await name(page).fill("Hole punch");
    await pick(page, "Take").click();
    await page.getByLabel("Category").fill("OFFICE SUPPLIES");
    await page.getByLabel("Counted in").fill("piece");
    await page.getByRole("button", { name: "Save & next" }).click();
    await expect(rows(page).first()).toContainText("Not saved yet");
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(rows(page).first().getByText("Saved", { exact: true })).toBeVisible();
    expect(server.state.captures).toHaveLength(1);
    expect(server.state.items.filter((entry) => entry.name === "Hole Punch")).toHaveLength(1);
  });

  test("a photo is sent after the record; if it fails it is kept and retried", async ({ page }) => {
    const server = serve(page, { active: true });
    await begin(page, server);
    server.state.fail = "photo";
    await page.locator("#cat-file").setInputFiles({ name: "shelf.png", mimeType: "image/png", buffer: PNG });
    await expect(page.locator("#cat-photo img")).toBeVisible();
    await name(page).fill("Desk lamp");
    await pick(page, "Borrow").click();
    await page.getByLabel("Category").fill("FURNITURE");
    await page.getByLabel("Counted in").fill("piece");
    await page.getByRole("button", { name: "Save & next" }).click();
    await expect(rows(page).first()).toContainText("photo to send");
    expect(server.state.captures).toHaveLength(1);
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(rows(page).first().getByText("Saved", { exact: true })).toBeVisible();
    expect(server.state.photos).toHaveLength(1);
    expect(server.state.photos[0]!.hash).toMatch(/^[0-9a-f]{16}$/);
  });
});

test.describe("photo suggestions (ambient assist)", () => {
  test("online, a photo names the thing in an empty name field for the person to check, and finds what is already in the catalog", async ({ page }) => {
    const server = serve(page, { active: true });
    server.state.photoName = "Stapler";
    await begin(page, server);
    await page.locator("#cat-file").setInputFiles({ name: "shelf.png", mimeType: "image/png", buffer: PNG });
    await expect(name(page)).toHaveValue("Stapler");
    await expect(page.locator("#cat-name-hint")).toHaveText("Suggested from photo");
    await expect(page.locator("#cat-dup")).toContainText("This may already be in the catalog.");
    await expect(page.locator("#cat-dup")).toContainText("Same name");
    // The person's own words win, and the hint goes with the suggestion.
    await name(page).fill("Long-reach stapler");
    await expect(page.locator("#cat-name-hint")).toBeEmpty();
    await expect(page.locator("#cat-dup")).toContainText("Looks like it in the photo");
    await pick(page, "Borrow").click();
    await page.getByLabel("Category").fill("EQUIPMENT");
    await page.getByLabel("Counted in").fill("piece");
    await page.getByRole("button", { name: "Save & next" }).click();
    await page.getByRole("button", { name: "Save as a separate item" }).click();
    await expect(rows(page).first().getByText("Saved", { exact: true })).toBeVisible();
    expect(server.state.captures[0]).toMatchObject({ name: "Long-reach Stapler", acknowledged: ["ITM-0002"] });
    // Checked while it was taken: nothing is left to check after sync.
    expect(server.state.photos).toEqual([expect.objectContaining({ recheck: false })]);
    expect(server.state.photoAsks).toBe(1);
  });

  test("Use existing opens the item already in the catalog and drops this capture, so no duplicate is made (Codex review on PR 22)", async ({ page }) => {
    const server = serve(page, { active: true });
    server.state.photoName = "Stapler";
    await begin(page, server);
    await page.locator("#cat-file").setInputFiles({ name: "shelf.png", mimeType: "image/png", buffer: PNG });
    await expect(page.locator("#cat-dup")).toContainText("This may already be in the catalog.");
    const opened = page.context().waitForEvent("page");
    await page.getByRole("link", { name: "Use existing Stapler instead of adding this one (opens in a new tab)" }).click();
    expect((await opened).url()).toContain("/staff/items?item=ITM-0002");
    await expect(page.getByText("Not added. Stapler is open in a new tab to update.")).toBeVisible();
    await expect(name(page)).toHaveValue("");
    await expect(page.locator("#cat-dup")).toBeEmpty();
    await expect(page.locator("#cat-photo img")).toHaveCount(0);
    expect(server.state.captures).toHaveLength(0);
  });

  test("a typed name is never replaced, and a photo that names nothing changes nothing on screen", async ({ page }) => {
    const server = serve(page, { active: true });
    await begin(page, server);
    await name(page).fill("Mystery adapter");
    await page.locator("#cat-file").setInputFiles({ name: "shelf.png", mimeType: "image/png", buffer: PNG });
    await expect.poll(() => server.state.photoAsks).toBe(1);
    await expect(name(page)).toHaveValue("Mystery adapter");
    await expect(page.locator("#cat-name-hint")).toBeEmpty();
    await expect(page.locator("#cat-dup")).toBeEmpty();
  });

  test("a delayed photo response respects a typed-and-cleared name", async ({ page }) => {
    const server = serve(page, { active: true });
    await server.ready;
    let requests = 0;
    let release!: () => void;
    await page.route("**/api/staff/catalogue/photo-name", async (route) => {
      requests += 1;
      await new Promise<void>((resolve) => { release = resolve; });
      await route.fulfill({ contentType: "application/json", body: JSON.stringify({ name: "Stapler" }) });
    });
    await begin(page, server);
    await page.locator("#cat-file").setInputFiles({ name: "shelf.png", mimeType: "image/png", buffer: PNG });
    await expect.poll(() => requests).toBe(1);
    await name(page).fill("Staff choice");
    await name(page).fill("");
    const response = page.waitForResponse("**/api/staff/catalogue/photo-name");
    release();
    await (await response).finished();
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
    await expect(name(page)).toHaveValue("");
    await expect(page.locator("#cat-name-hint")).toBeEmpty();
  });

  test("a confident catalogue match fills Category and Counted in and says so; the person's own entry always wins", async ({ page }) => {
    const server = serve(page, { active: true });
    await begin(page, server);
    // An exact name of a reviewed item: both fields are written and each says where it came from.
    await name(page).fill("Bond Paper A4");
    await expect(page.getByLabel("Category")).toHaveValue("PAPER");
    await expect(page.getByLabel("Counted in")).toHaveValue("ream");
    await expect(page.locator("#cat-category-hint")).toContainText("From the catalogue: Like “Bond Paper A4”");
    await expect(page.locator("#cat-unit-hint")).toContainText("From the catalogue: Like “Bond Paper A4”");
    // They are not offered a second time as "Use these"; only how it is handed out is still open.
    await expect(page.locator("#cat-why")).not.toContainText("ream");
    await expect(page.locator("#cat-why")).toContainText("Suggested: Use gradually.");
    // A new name that matches nothing takes back only what was written.
    await name(page).fill("zebra");
    await expect(page.getByLabel("Category")).toHaveValue("");
    await expect(page.getByLabel("Counted in")).toHaveValue("");
    await expect(page.locator("#cat-category-hint")).toBeEmpty();
    await expect(page.locator("#cat-unit-hint")).toBeEmpty();
    // Typing in a field makes it the person's: it survives a name that would have filled it, and loses its source line.
    await name(page).fill("Bond Paper A4");
    await expect(page.getByLabel("Category")).toHaveValue("PAPER");
    await page.getByLabel("Category").fill("STATIONERY");
    await expect(page.locator("#cat-category-hint")).toBeEmpty();
    await expect(page.getByLabel("Counted in")).toHaveValue("ream");
    await name(page).fill("zebra");
    await expect(page.getByLabel("Category")).toHaveValue("STATIONERY");
    await expect(page.getByLabel("Counted in")).toHaveValue("");
    // Clearing a field is also a choice: it stays empty.
    await name(page).fill("Bond Paper A4");
    await expect(page.getByLabel("Counted in")).toHaveValue("ream");
    await page.getByLabel("Counted in").fill("");
    await name(page).fill("Bond Paper A4 ");
    await expect(page.getByLabel("Counted in")).toHaveValue("");
    // A field filled before the name was typed is never overwritten.
    await name(page).fill("");
    await page.getByLabel("Category").fill("TOOLS");
    await name(page).fill("Bond Paper A4");
    await expect(page.getByLabel("Category")).toHaveValue("TOOLS");
  });

  test("what the catalogue filled is saved, and the next item starts empty", async ({ page }) => {
    const server = serve(page, { active: true });
    await begin(page, server);
    await name(page).fill("Bond Paper A4");
    await expect(page.getByLabel("Category")).toHaveValue("PAPER");
    await pick(page, "Take").click();
    // The exact name is also a possible duplicate, so the first press asks and the second saves it as a separate item.
    await page.getByRole("button", { name: "Save & next" }).click();
    await page.getByRole("button", { name: "Save as a separate item" }).click();
    await expect(rows(page).first().getByText("Saved", { exact: true })).toBeVisible();
    expect(server.state.captures[0]).toMatchObject({ category: "PAPER", unit: "ream" });
    await expect(name(page)).toHaveValue("");
    await expect(page.getByLabel("Category")).toHaveValue("");
    await expect(page.locator("#cat-category-hint")).toBeEmpty();
    await expect(page.locator("#cat-unit-hint")).toBeEmpty();
  });

  test("the model read from the photo fills an empty Model field, and typing there keeps it the person's", async ({ page }) => {
    const server = serve(page, { active: true });
    await server.ready;
    let requests = 0;
    await page.route("**/api/staff/catalogue/photo-name", async (route) => {
      requests += 1;
      await route.fulfill({ contentType: "application/json", body: JSON.stringify({ name: "Stapler", brand: "Max", model: requests === 1 ? "HD-10" : "HD-50", packaging: null }) });
    });
    await begin(page, server);
    await page.locator("#cat-file").setInputFiles({ name: "first.png", mimeType: "image/png", buffer: PNG });
    // The field is under "More details": it opens by itself and says where the value came from.
    await expect(page.locator("#cat-model")).toBeVisible();
    await expect(page.locator("#cat-model")).toHaveValue("HD-10");
    await expect(page.locator("#cat-model-hint")).toContainText("From photo");
    await page.locator("#cat-model").fill("HD-10N");
    await expect(page.locator("#cat-model-hint")).toBeEmpty();
    await page.locator("#cat-file").setInputFiles({ name: "second.png", mimeType: "image/png", buffer: PNG });
    await expect.poll(() => requests).toBe(2);
    await expect(name(page)).toHaveValue("Stapler");
    await expect(page.locator("#cat-model")).toHaveValue("HD-10N");
  });

  test("a photo says what it cannot settle: the real count", async ({ page }) => {
    const server = serve(page, { active: true });
    await server.ready;
    await page.route("**/api/staff/catalogue/photo-name", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ name: "Stapler", model: null }) }));
    await begin(page, server);
    await expect(page.locator("#cat-draft")).toBeEmpty();
    await page.locator("#cat-file").setInputFiles({ name: "shelf.png", mimeType: "image/png", buffer: PNG });
    await expect(page.locator("#cat-draft")).toContainText("a photo cannot show the real amount");
    // Changing the count makes it the person's: the reminder about the count goes away.
    await page.locator("#cat-qty").fill("12");
    await expect(page.locator("#cat-draft")).not.toContainText("a photo cannot show the real amount");
  });

  test("the draft line is a polite status that is not redrawn while typing, and looking at the count and leaving it settles it", async ({ page }) => {
    const server = serve(page, { active: true });
    await server.ready;
    await page.route("**/api/staff/catalogue/photo-name", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ name: "Stapler", model: null }) }));
    await begin(page, server);
    await expect(page.locator("#cat-draft")).toHaveAttribute("role", "status");
    await page.locator("#cat-file").setInputFiles({ name: "shelf.png", mimeType: "image/png", buffer: PNG });
    await expect(page.locator("#cat-draft")).toContainText("a photo cannot show the real amount");
    // A redraw with the same words keeps the same text node, so a screen reader is not told again.
    await page.locator("#cat-draft").evaluate((element) => { (window as unknown as { mark: Node | null }).mark = element.lastChild; });
    await page.locator("#cat-notes, #cat-name").first().fill("Stapler, grey");
    await page.waitForTimeout(200);
    expect(await page.locator("#cat-draft").evaluate((element) => (window as unknown as { mark: Node | null }).mark === element.lastChild)).toBe(true);
    // The shelf really holds 1: opening the count and leaving it is the person's confirmation.
    await page.locator("#cat-qty").focus();
    await page.locator("#cat-name").focus();
    await expect(page.locator("#cat-draft")).not.toContainText("a photo cannot show the real amount");
  });

  test("an older retake finishing late does not hide Preparing while a newer one is still running", async ({ page }) => {
    const server = serve(page, { active: true });
    await server.ready;
    await page.addInitScript(() => {
      const real = window.createImageBitmap.bind(window);
      let calls = 0;
      (window as unknown as { releaseSecond: () => void }).releaseSecond = () => {};
      window.createImageBitmap = (async (...args: Parameters<typeof real>) => {
        calls += 1;
        if (calls === 2) await new Promise<void>((resolve) => { (window as unknown as { releaseSecond: () => void }).releaseSecond = resolve; });
        return real(...args);
      }) as typeof window.createImageBitmap;
    });
    await page.route("**/api/staff/catalogue/photo-name", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ name: null }) }));
    await begin(page, server);
    await page.locator("#cat-file").setInputFiles({ name: "first.png", mimeType: "image/png", buffer: PNG });
    await page.locator("#cat-file").setInputFiles({ name: "second.png", mimeType: "image/png", buffer: PNG });
    await expect(page.locator("#cat-photo")).toContainText("Preparing");
    await page.evaluate(() => (window as unknown as { releaseSecond: () => void }).releaseSecond());
    await expect(page.locator("#cat-photo img")).toBeVisible();
  });

  test("a retake ignores an older photo response that finishes last", async ({ page }) => {
    const server = serve(page, { active: true });
    await server.ready;
    let requests = 0;
    let releaseFirst!: () => void;
    await page.route("**/api/staff/catalogue/photo-name", async (route) => {
      requests += 1;
      if (requests === 1) {
        await new Promise<void>((resolve) => { releaseFirst = resolve; });
        await route.fulfill({ contentType: "application/json", body: JSON.stringify({ name: "First photo" }) });
      } else await route.fulfill({ contentType: "application/json", body: JSON.stringify({ name: "Second photo" }) });
    });
    await begin(page, server);
    await page.locator("#cat-file").setInputFiles({ name: "first.png", mimeType: "image/png", buffer: PNG });
    await expect.poll(() => requests).toBe(1);
    await page.locator("#cat-file").setInputFiles({ name: "second.png", mimeType: "image/png", buffer: PNG });
    await expect.poll(() => requests).toBe(2);
    await expect(name(page)).toHaveValue("Second photo");
    const response = page.waitForResponse("**/api/staff/catalogue/photo-name");
    releaseFirst();
    await (await response).finished();
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
    await expect(name(page)).toHaveValue("Second photo");
  });

  test("when the check fails, the capture still saves at once and asks for one check after it syncs", async ({ page }) => {
    const server = serve(page, { active: true });
    await server.ready;
    await page.route("**/api/staff/catalogue/photo-name", (route) => route.abort("connectionrefused"));
    await begin(page, server);
    await page.locator("#cat-file").setInputFiles({ name: "shelf.png", mimeType: "image/png", buffer: PNG });
    await expect(page.locator("#cat-photo img")).toBeVisible();
    await name(page).fill("Black converter");
    await pick(page, "Take").click();
    await page.getByLabel("Category").fill("OFFICE SUPPLIES");
    await page.getByLabel("Counted in").fill("piece");
    await page.getByRole("button", { name: "Save & next" }).click();
    await expect(rows(page).first().getByText("Saved", { exact: true })).toBeVisible();
    expect(server.state.photos).toEqual([expect.objectContaining({ recheck: true })]);
  });
});

test.describe("when the sign-in ends or the session is gone", () => {
  test("an ended sign-in stops sending instead of asking again and again", async ({ page }) => {
    const server = serve(page, { active: true });
    await begin(page, server);
    let asked = 0;
    await page.route(`**/api/staff/catalogue/sessions/${SESSION_ID}/captures`, (route) => { asked += 1; return route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ error: "Your staff session has ended. Please sign in again." }) }); });
    await name(page).fill("Ruler");
    await pick(page, "Take").click();
    await page.getByLabel("Category").fill("OFFICE SUPPLIES");
    await page.getByLabel("Counted in").fill("piece");
    await page.getByRole("button", { name: "Save & next" }).click();
    await expect(page).toHaveURL(/\/staff\?expired=1/);
    await page.waitForTimeout(1500);
    expect(asked).toBe(1);
  });

  test("an item held for a session finished on another device is saved once, in a new session, when it can be sent (V1.6)", async ({ page }) => {
    const server = serve(page, { active: true });
    await begin(page, server);
    server.state.fail = "drop";
    await name(page).fill("Whiteboard eraser");
    await pick(page, "Take").click();
    await page.getByLabel("Category").fill("OFFICE SUPPLIES");
    await page.getByLabel("Counted in").fill("piece");
    await page.getByRole("button", { name: "Save & next" }).click();
    await expect(rows(page).first()).toContainText("Not saved yet");
    // Meanwhile the session is finished elsewhere: the server refuses captures into it, and starting again makes a new one.
    server.state.finished = true;
    const NEXT = "CS-00000000-0000-4000-8000-000000000002";
    const started: Array<Record<string, unknown>> = [];
    const saved: Array<Record<string, unknown>> = [];
    await page.route(`**/api/staff/catalogue/sessions/${SESSION_ID}/captures`, (route) => server.state.fail === "drop" ? route.abort("connectionrefused")
      : route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: "That cataloguing session is finished. Start a new one to keep adding items." }) }));
    await page.route("**/api/staff/catalogue/sessions", (route) => { started.push(route.request().postDataJSON() as Record<string, unknown>); return route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ id: NEXT, resumed: false }) }); });
    await page.route(`**/api/staff/catalogue/sessions/${NEXT}/captures`, (route) => { saved.push(route.request().postDataJSON() as Record<string, unknown>); return route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ id: "ITM-2000", captureId: "x", replayed: false }) }); });
    await page.goto("/staff/catalogue");
    await expect(page.locator(".cat-held")).toContainText("Whiteboard Eraser");
    server.state.fail = "";
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(page.locator(".cat-held")).toHaveCount(0);
    // The new session was proposed under the finished one's id; the server answered with a new one, and the item went there once.
    expect(started).toEqual([{ id: SESSION_ID, locationId: "LOC-0003" }]);
    expect(saved.map((body) => body.name)).toEqual(["Whiteboard Eraser"]);
    await page.reload();
    await expect(page.locator(".cat-held")).toHaveCount(0);
  });
});

test.describe("finishing", () => {
  test("finishing shows how it went and offers the one step that makes classified items official", async ({ page }) => {
    const server = serve(page, { active: true });
    await begin(page, server);
    for (const [title, behaviour] of [["Glue stick", "Take"], ["Sealed mystery", "Not sure"]] as const) {
      await name(page).fill(title);
      await pick(page, behaviour).click();
      if (behaviour !== "Not sure") { await page.getByLabel("Category").fill("OFFICE SUPPLIES"); await page.getByLabel("Counted in").fill("piece"); }
      await page.getByRole("button", { name: "Save & next" }).click();
      await expect(rows(page).first().getByText(behaviour === "Not sure" ? "Review later" : "Saved", { exact: true })).toBeVisible();
    }
    page.once("dialog", (dialog) => void dialog.accept());
    await page.getByRole("button", { name: "Finish" }).click();
    await expect(page.getByRole("heading", { name: "Cataloguing finished" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "2 items saved" })).toBeVisible();
    await expect(page.getByText("1 item still needs a decision")).toBeVisible();
    await page.getByRole("button", { name: "Mark 1 item reviewed" }).click();
    await expect(page.locator("#rev-text")).toContainText("1 item marked reviewed");
    expect(server.state.bulk).toEqual([{ action: "REVIEWED", value: undefined, count: 1 }]);
  });
});

test.describe("layout", () => {
  for (const width of [320, 390, 768, 1366]) {
    test(`the capture screen at ${width} px has no sideways scroll and large targets`, async ({ page }) => {
      const server = serve(page, { active: true });
      await server.ready;
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/staff/catalogue?session=${SESSION_ID}`);
      await expect(name(page)).toBeVisible();
      const wide = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("body *")].filter((element) => element.getBoundingClientRect().right > document.documentElement.clientWidth + 0.5 && getComputedStyle(element).position !== "fixed" && !element.closest(".visually-hidden, .app-bar, .menu")).slice(0, 6).map((element) => `${element.tagName}.${element.className}#${element.id}`));
      expect(wide, "elements wider than the screen").toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
      for (const control of [pick(page, "Take"), page.getByRole("button", { name: "Save & next" }), page.getByRole("button", { name: "One more" })]) {
        const box = (await control.boundingBox())!;
        expect(box.height).toBeGreaterThanOrEqual(44);
      }
    });
  }
});

/* ---------- Bulk edits in Items ---------- */

const MANY = Array.from({ length: 600 }, (_, index) => base(`ITM-${String(index + 1).padStart(4, "0")}`, `Sample Item ${index + 1}`, { locationId: "LOC-0004", category: index % 2 ? "PAPER" : "EQUIPMENT" }));

test.describe("bulk edits", () => {
  test("select mode: shift extends a range, the dialog shows what changes, and 600 items go in pieces of 50", async ({ page }) => {
    const server = serve(page, { items: structuredClone(MANY) });
    await server.ready;
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto("/staff/items");
    await expect(page.locator("#inventory-count")).toHaveText("600 items");
    await page.getByRole("button", { name: "Select", exact: true }).click();
    await page.getByRole("checkbox", { name: "Select Sample Item 1", exact: true }).check();
    await page.getByRole("checkbox", { name: "Select Sample Item 5", exact: true }).click({ modifiers: ["Shift"] });
    await expect(page.locator("#bulk-bar")).toContainText("5 selected");
    await page.getByRole("button", { name: "Clear" }).click();
    await expect(page.locator("#bulk-bar")).toBeHidden();
    // Ticking all 600 draws every row again; the click handler is synchronous, so the clock around it is the cost.
    const spent = await page.evaluate(() => {
      const box = document.querySelector<HTMLInputElement>("#select-all")!;
      const started = performance.now();
      box.click();
      return performance.now() - started;
    });
    console.log(`select all 600 rows: ${spent.toFixed(0)} ms`);
    expect(spent).toBeLessThan(600);
    await expect(page.locator("#bulk-bar")).toContainText("600 selected");
    await page.getByRole("button", { name: "Move to…" }).click();
    const dialog = page.locator("#bulk-sheet");
    await expect(dialog.getByRole("button", { name: /Move 0 items/ })).toBeDisabled();
    await dialog.getByLabel("Move them to").selectOption("LOC-0003");
    await expect(dialog.locator("#bulk-preview")).toContainText("600 items will change to Office › Cabinet 1 › Shelf 2");
    await expect(dialog.locator("#bulk-preview")).toContainText("Quantities are not changed");
    await dialog.getByRole("button", { name: "Move 600 items" }).click();
    await expect(page.locator("#bulk-bar")).toBeHidden();
    expect(server.state.bulk).toHaveLength(12);
    expect(server.state.bulk.every((piece) => piece.action === "MOVE" && piece.value === "LOC-0003" && piece.count === 50)).toBe(true);
  });

  test("mark reviewed explains what it skips", async ({ page }) => {
    const server = serve(page, { items: [base("ITM-0001", "Mystery box", { itemType: "NEEDS_REVIEW", needsReview: true }), base("ITM-0002", "Stapler", { needsReview: true })] });
    await server.ready;
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto("/staff/items");
    await page.getByRole("button", { name: "Select", exact: true }).click();
    await page.getByRole("checkbox", { name: /Select all/ }).check();
    await page.getByRole("button", { name: "Mark reviewed" }).click();
    const dialog = page.locator("#bulk-sheet");
    await expect(dialog.locator("#bulk-preview")).toContainText("1 item will change");
    await expect(dialog.locator("#bulk-preview")).toContainText("1 item will be skipped until it is classified");
  });
});

test.describe("accessibility", () => {
  for (const width of [320, 390, 1366]) {
    test(`the capture screen at ${width} px: one heading, labelled fields, named controls, 200% text fits`, async ({ page }) => {
      const server = serve(page, { active: true });
      await server.ready;
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/staff/catalogue?session=${SESSION_ID}`);
      await expect(name(page)).toBeVisible();
      await expect(page.locator("main h1")).toHaveCount(1);
      const problems = await page.evaluate(() => {
        const unlabelled = [...document.querySelectorAll("#cat input:not([type=hidden]), #cat select, #cat textarea")].filter((field) =>
          !field.getAttribute("aria-label") && !field.getAttribute("aria-labelledby") && !field.closest("label") && !(field.id && document.querySelector(`label[for="${CSS.escape(field.id)}"]`)));
        const unnamed = [...document.querySelectorAll("#cat button, #cat a[href]")].filter((control) => !(control.textContent ?? "").trim() && !control.getAttribute("aria-label") && !control.getAttribute("title"));
        return { unlabelled: unlabelled.map((field) => field.id), unnamed: unnamed.map((control) => control.id || control.className) };
      });
      expect(problems).toEqual({ unlabelled: [], unnamed: [] });
      await page.evaluate(() => document.documentElement.style.setProperty("font-size", "200%", "important"));
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    });
  }

  test("mistakes are announced and reach the field, and the choice is a labelled group of toggle buttons", async ({ page }) => {
    const server = serve(page, { active: true });
    await begin(page, server);
    await expect(page.getByRole("group", { name: "How is it used?" })).toBeVisible();
    await page.getByRole("button", { name: "Save & next" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Give it a name" })).toBeVisible();
    await expect(name(page)).toBeFocused();
    await expect(name(page)).toHaveAttribute("aria-invalid", "true");
    await name(page).fill("Tape");
    await page.getByRole("button", { name: "Save & next" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Choose how it is used" })).toBeVisible();
    await pick(page, "Take").click();
    await expect(pick(page, "Take")).toHaveAttribute("aria-pressed", "true");
    await expect(pick(page, "Borrow")).toHaveAttribute("aria-pressed", "false");
  });

  test("Select mode names every checkbox and tells the count to a screen reader", async ({ page }) => {
    const server = serve(page, { items: structuredClone(MANY.slice(0, 20)) });
    await server.ready;
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/staff/items");
    await page.getByRole("button", { name: "Select", exact: true }).click();
    await page.getByRole("checkbox", { name: "Select Sample Item 2", exact: true }).check();
    await expect(page.locator("#bulk-bar").getByRole("status")).toContainText("1 selected");
    const unnamed = await page.evaluate(() => [...document.querySelectorAll(".select-box")].filter((box) => !box.getAttribute("aria-label")).length);
    expect(unnamed).toBe(0);
  });
});

test.describe("offline cataloguing on this device (V1.6)", () => {
  /** Every request to the server fails, as with no connection; the page itself still loads (the service worker's job in production). */
  const disconnect = (page: Page) => page.route("**/api/**", (route) => route.abort("internetdisconnected"));
  const turnOn = async (page: Page, server: Server) => {
    await server.ready;
    await page.goto("/staff/catalogue");
    await page.getByRole("button", { name: "Turn on offline cataloguing" }).click();
    await expect(page.getByRole("button", { name: "Turn off" })).toBeVisible();
    expect(server.state.lease).not.toBeNull();
  };

  test("offline, the Catalogue opens from the device, a session starts and saves there, and it is sent once when the connection is back", async ({ page }) => {
    const server = serve(page);
    await turnOn(page, server);
    await disconnect(page);
    await page.reload();
    await expect(page.getByText("You're offline.", { exact: true })).toBeVisible();
    await expect(page.getByText("Adding a new place needs a connection and a sign-in.")).toBeVisible();
    await page.getByLabel("Place", { exact: true }).selectOption("LOC-0003");
    await page.getByRole("button", { name: /^Start cataloguing/ }).click();
    await expect(page).toHaveURL(/session=CS-/);
    const proposed = new URL(page.url()).searchParams.get("session");
    await expect(page.locator("#cat-offline")).toBeVisible();
    await expect(page.locator("#cat-place-name")).toHaveText("Office › Cabinet 1 › Shelf 2");
    // The saved catalog answers the same suggestion as online.
    await name(page).fill("Whiteboard");
    await expect(page.locator("#cat-why")).toContainText("Like “Whiteboard Marker Black”");
    // Offline, a photo is kept with the capture and no model is asked; it is checked once after it syncs.
    await page.locator("#cat-file").setInputFiles({ name: "shelf.png", mimeType: "image/png", buffer: PNG });
    await expect(page.locator("#cat-photo img")).toBeVisible();
    await name(page).fill("Tape dispenser");
    await pick(page, "Take").click();
    await page.getByLabel("Category").fill("OFFICE SUPPLIES");
    await page.getByLabel("Counted in").fill("piece");
    await page.getByRole("button", { name: "Save & next" }).click();
    await expect(rows(page).first()).toContainText("Not saved yet");
    await expect(bar(page)).toHaveText("1 waiting to send");
    expect(server.state.captures).toHaveLength(0);
    await page.unroute("**/api/**");
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect.poll(() => server.state.captures.length).toBe(1);
    await expect(bar(page)).toHaveText("All saved");
    expect(server.state.photoAsks).toBe(0);
    expect(server.state.photos).toEqual([expect.objectContaining({ recheck: true })]);
    // The session the device started was proposed under its own id; the server answered where the captures go.
    expect(server.state.starts).toEqual([{ id: proposed, locationId: "LOC-0003" }]);
  });

  test("refreshes an old cached snapshot so reviewed catalogue matching recovers", async ({ page }) => {
    const server = serve(page);
    await turnOn(page, server);
    expect(server.state.items).toContainEqual(expect.objectContaining({ name: "Whiteboard Marker Black", needsReview: false }));
    await page.evaluate(async () => new Promise<void>((resolve, reject) => {
      const request = indexedDB.open("logistics-hub-catalogue");
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const transaction = db.transaction("meta", "readwrite");
        const store = transaction.objectStore("meta");
        const read = store.get("snapshot");
        read.onerror = () => reject(read.error);
        read.onsuccess = () => {
          const old = read.result as { items: Array<Record<string, unknown>> };
          delete old.items[0]!.needsReview;
          store.put(old, "snapshot");
        };
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error);
      };
    }));
    const snapshots: Array<string | undefined> = [];
    page.on("request", (request) => { if (request.url().includes("/api/staff/catalogue/snapshot")) snapshots.push(request.headers()["if-none-match"]); });
    await page.getByRole("button", { name: /^Start cataloguing/ }).click();
    await expect(page).toHaveURL(/session=CS-/);
    await expect.poll(() => snapshots.length).toBeGreaterThan(0);
    expect(snapshots[0]).toBeUndefined();
    await name(page).fill("Whiteboard");
    await expect(page.locator("#cat-why")).toContainText("Whiteboard Marker Black");
  });

  test("offline, a device that cannot catalogue offline says so, and what waits on it", async ({ page }) => {
    const server = serve(page);
    await server.ready;
    await disconnect(page);
    await page.goto("/staff/catalogue");
    await expect(page.getByRole("heading", { name: "Add items needs a connection here" })).toBeVisible();
    await expect(page.getByText(/turn on offline cataloguing on the Add items page/)).toBeVisible();
  });

  test("signed out, the device keeps cataloguing for its member and says what else needs a sign-in", async ({ page }) => {
    const server = serve(page, { active: true });
    await turnOn(page, server);
    await page.route("**/api/staff/session", (route) => route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ error: "Your staff session has ended. Please sign in again." }) }));
    await page.route("**/api/staff/catalogue/offline", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ signedIn: false, lease: { expiresAt: server.state.lease }, account: { id: session.id, displayName: session.displayName, username: session.username, role: session.role, access: session.access } }) }));
    await page.reload();
    await expect(page.getByText("You're signed out.", { exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/staff?next=%2Fstaff%2Fcatalogue");
    // Items and the rest need a full sign-in, so the page does not offer them.
    await expect(page.locator(".page-header__actions")).toHaveCount(0);
    // The member's session open on another device is theirs to resume here.
    await expect(page.getByRole("link", { name: /^Resume cataloguing/ })).toBeVisible();
  });

  test("the Catalog is its own page with its own manifest, and moving to the staff workspace and back loads the other app's page", async ({ page }) => {
    const server = serve(page);
    await server.ready;
    const shown = () => page.evaluate(() => ({ app: document.documentElement.dataset.app ?? null, manifest: document.querySelector('link[rel="manifest"]')?.getAttribute("href") }));
    await page.goto("/staff/catalogue");
    await expect(page.getByRole("heading", { level: 1, name: "Add items" })).toBeVisible();
    expect(await shown()).toEqual({ app: "catalog", manifest: "/catalogue.webmanifest" });
    // The Catalog's own frame: its name and connection, no staff sections.
    await expect(page.getByRole("link", { name: "Catalog home" })).toBeVisible();
    await expect(page.locator(".cg-pill")).toHaveText("Online");
    await expect(page.getByRole("navigation", { name: "Sections" })).toHaveCount(0);
    await page.getByRole("button", { name: /^Account:/ }).click();
    await page.getByRole("link", { name: "Open the staff workspace" }).click();
    await expect(page).toHaveURL(/\/staff\/home$/);
    await expect.poll(() => shown().catch(() => null)).toEqual({ app: null, manifest: "/manifest.webmanifest" });
    await page.goBack();
    await expect(page).toHaveURL(/\/staff\/catalogue$/);
    await expect.poll(() => shown().catch(() => null)).toEqual({ app: "catalog", manifest: "/catalogue.webmanifest" });
    await expect(page.getByRole("heading", { level: 1, name: "Add items" })).toBeVisible();
  });

  test("signing out on the device forgets its offline access", async ({ page }) => {
    const server = serve(page);
    await turnOn(page, server);
    await page.route("**/api/staff/logout", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true }) }));
    const access = () => page.evaluate(() => new Promise<unknown>((resolve) => {
      const request = indexedDB.open("logistics-hub-catalogue");
      request.onsuccess = () => { const read = request.result.transaction("meta").objectStore("meta").get("access"); read.onsuccess = () => resolve(read.result ?? null); };
    }));
    expect(await access()).toMatchObject({ accountId: session.id });
    await page.getByRole("button", { name: /^Account:/ }).click();
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/staff$/);
    // Sign-in is the staff workspace's page, not the Catalog's: the browser loads it, so read the device only once it has.
    await expect(page.getByRole("heading", { name: "Staff sign in" })).toBeVisible();
    expect(await access()).toBeNull();
  });

  test("finishing just after the connection returns finishes the session on the server too", async ({ page }) => {
    const server = serve(page);
    await turnOn(page, server);
    await disconnect(page);
    await page.reload();
    await page.getByLabel("Place", { exact: true }).selectOption("LOC-0003");
    await page.getByRole("button", { name: /^Start cataloguing/ }).click();
    await expect(page).toHaveURL(/session=CS-/);
    await name(page).fill("Paper cutter");
    await pick(page, "Borrow").click();
    await page.getByLabel("Category").fill("EQUIPMENT");
    await page.getByLabel("Counted in").fill("piece");
    await page.getByRole("button", { name: "Save & next" }).click();
    await expect(rows(page).first()).toContainText("Not saved yet");
    await page.unroute("**/api/**");
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    page.once("dialog", (dialog) => void dialog.accept());
    await page.getByRole("button", { name: "Finish" }).click();
    await expect(page.getByRole("heading", { name: "Cataloguing finished" })).toBeVisible();
    await expect.poll(() => server.state.finished).toBe(true);
    expect(server.state.captures.map((entry) => entry.name)).toEqual(["Paper Cutter"]);
  });

  test("turning it off asks first and ends it on the server", async ({ page }) => {
    const server = serve(page);
    await turnOn(page, server);
    page.once("dialog", (dialog) => void dialog.accept());
    await page.getByRole("button", { name: "Turn off" }).click();
    await expect(page.getByRole("button", { name: "Turn on offline cataloguing" })).toBeVisible();
    expect(server.state.lease).toBeNull();
  });

  test("in a browser tab, the install view fits a 320 px phone", async ({ page }) => {
    const server = serve(page);
    await server.ready;
    await page.setViewportSize({ width: 320, height: 700 });
    await page.goto("/staff/catalogue");
    await expect(page.getByRole("heading", { level: 1, name: "The Catalog is an app" })).toBeVisible();
    await expect(page.locator(".cat-steps li").first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect(await page.locator("h1").count()).toBe(1);
  });

  test("a signed-out visitor is sent to sign in and brought back; staff of another department are not let in", async ({ page }) => {
    const server = serve(page);
    await server.ready;
    const refused = (route: Route) => route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ error: "Your staff session has ended. Please sign in again." }) });
    await page.route("**/api/staff/session", refused);
    await page.route("**/api/staff/catalogue/offline", refused);
    await page.goto("/staff/catalogue");
    await expect(page).toHaveURL(/\/staff\?next=%2Fstaff%2Fcatalogue$/);
    await expect(page.getByRole("heading", { name: "Staff sign in" })).toBeVisible();
    await page.unroute("**/api/staff/session", refused);
    await page.route("**/api/staff/session", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ ...session, access: "DEM", hub: false }) }));
    await page.goto("/staff/catalogue");
    await expect(page).toHaveURL(/\/staff\/account$/);
  });

  test("every state of the Catalogue page: one heading, labelled fields, named controls, and 200% text fits at 320 px", async ({ page }) => {
    const server = serve(page, { active: true });
    await page.setViewportSize({ width: 320, height: 800 });
    const check = async (state: string) => {
      await expect(page.locator("main h1")).toHaveCount(1);
      const problems = await page.evaluate(() => ({
        unlabelled: [...document.querySelectorAll("main input:not([type=hidden]), main select, main textarea")].filter((field) =>
          !field.getAttribute("aria-label") && !field.getAttribute("aria-labelledby") && !field.closest("label") && !(field.id && document.querySelector(`label[for="${CSS.escape(field.id)}"]`))).length,
        unnamed: [...document.querySelectorAll("main button, main a[href], main summary")].filter((control) => !(control.textContent ?? "").trim() && !control.getAttribute("aria-label")).length
      }));
      expect(problems, state).toEqual({ unlabelled: 0, unnamed: 0 });
      await page.evaluate(() => document.documentElement.style.setProperty("font-size", "200%", "important"));
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), state).toBe(0);
      await page.evaluate(() => document.documentElement.style.removeProperty("font-size"));
    };
    await server.ready;
    await page.goto("/staff/catalogue");
    await expect(page.getByRole("button", { name: "Turn on offline cataloguing" })).toBeVisible();
    await check("off");
    await page.getByRole("button", { name: "Turn on offline cataloguing" }).click();
    await expect(page.getByRole("button", { name: "Turn off" })).toBeVisible();
    await check("on");
    await page.route("**/api/staff/session", (route) => route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ error: "Your staff session has ended." }) }));
    await page.route("**/api/staff/catalogue/offline", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ signedIn: false, lease: { expiresAt: server.state.lease }, account: { id: session.id, displayName: session.displayName, username: session.username, role: session.role, access: session.access } }) }));
    await page.reload();
    await expect(page.getByText("You're signed out.", { exact: true })).toBeVisible();
    await check("signed out, on the lease");
    await disconnect(page);
    await page.reload();
    await expect(page.getByText("You're offline.", { exact: true })).toBeVisible();
    await check("offline");
  });

  for (const [label, device, steps] of [
    ["an Android phone", devices["Pixel 7"], ["Chrome", "Add to Home screen", "Install", "Create shortcut"]],
    ["an iPhone", devices["iPhone 15"], ["Safari", "Share", "View More", "Add to Home Screen", "Open as Web App", "Add"]],
    ["a computer", devices["Desktop Chrome"], ["Chrome", "Edge", "Cast, save, and share", "Install Logistics Catalog"]]
  ] as const) {
    test.describe(`on ${label}`, () => {
      // Only what the page can see of the device: its user agent, screen and touch. The tests still run in Chromium.
      const { defaultBrowserType: _, ...seen } = device;
      test.use(seen);
      test("in a browser tab, install steps are this device's own, in its own words", async ({ page }) => {
        const server = serve(page);
        await server.ready;
        await page.goto("/staff/catalogue");
        const install = page.locator(".cat-app");
        for (const word of steps) await expect(install.locator(".cat-steps")).toContainText(word);
        // Offline cataloguing is turned on in the installed app, never in a tab.
        await expect(page.getByRole("button", { name: "Turn on offline cataloguing" })).toHaveCount(0);
      });
    });
  }
});

for (const decision of ["Keep", "Reject", "Correct"] as const) {
  test(`review-only AI: ${decision} is explicit and saves with the capture`, async ({ page }) => {
    const server = serve(page, { active: true });
    await server.ready;
    await page.route("**/ai-offer", async (route) => {
      const body = route.request().postDataJSON();
      await route.fulfill({ contentType: "application/json", body: JSON.stringify({ id: "test-offer", draftId: body.draftId, revision: body.revision, catalogRevision: 3, observed: body.name, expiresAt: Date.now() + 60000, proposal: { kind: "REVIEW_ONLY", role: "TEXT_NORMALIZE", field: "term", value: "Whiteboard Marker Black" }, label: "Whiteboard Marker Black", reason: "OK" }) });
    });
    await begin(page, server);
    await name(page).fill("Unknown marker");
    await pick(page, "Take").click();
    await page.getByLabel("Category").fill("OFFICE SUPPLIES");
    await page.getByLabel("Counted in").fill("piece");
    await expect(page.getByRole("button", { name: "Review AI suggestion", exact: true })).toHaveCount(0);
    await expect(page.locator("#cat-ai")).toContainText("AI suggestion");
    await expect(name(page)).toHaveValue("Unknown Marker");
    await page.locator("#cat-ai").getByRole("button", { name: decision, exact: true }).click();
    if (decision === "Correct") {
      const target = server.state.items.find((item) => item.name.includes("Whiteboard"))!;
      await page.getByLabel("Correct reviewed item name").fill(target.name);
      await page.getByRole("button", { name: "Apply correction", exact: true }).click();
      await expect(name(page)).toHaveValue(target.name);
    }
    if (decision === "Keep") await expect(name(page)).toHaveValue("Whiteboard Marker Black");
    if (decision === "Reject") await expect(name(page)).toHaveValue("Unknown Marker");
    await expect(page.locator("#cat-ai")).toContainText("Save the item");
    await page.locator("#cat-save").click();
    if (!server.state.captures.length) await page.locator("#cat-save").click();
    await expect.poll(() => server.state.captures.length).toBe(1);
    expect(server.state.captures[0]!.aiFeedback).toMatchObject({ offerId: "test-offer", decision: decision.toUpperCase() });
  });
}

test("photo prefill checks AI automatically and a retake queues only the newest draft", async ({ page }) => {
  const server = serve(page, { active: true });
  await server.ready;
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  const requests: Array<{ name: string; revision: number }> = [];
  await page.route("**/ai-offer", async (route) => {
    const body = route.request().postDataJSON(); requests.push(body);
    if (requests.length === 1) await held;
    await route.fulfill({ json: { id: body.name, ...body, expiresAt: Date.now() + 60000, proposal: { kind: "REVIEW_ONLY", role: "TEXT_NORMALIZE", field: "term", value: `${body.name} suggestion` }, label: `${body.name} suggestion`, reason: "OK" } });
  });
  await begin(page, server);
  await expect(page.locator(".cat-ai")).toBeHidden();
  server.state.photoName = "First photo";
  await page.locator("#cat-library").setInputFiles({ name: "first.png", mimeType: "image/png", buffer: PNG });
  await expect.poll(() => requests.length).toBe(1);
  server.state.photoName = "Latest photo";
  await page.locator("#cat-library").setInputFiles({ name: "retake.png", mimeType: "image/png", buffer: PNG });
  await expect(name(page)).toHaveValue("Latest photo");
  expect(requests).toHaveLength(1);
  release();
  await expect(page.locator("#cat-ai")).toContainText("Latest photo suggestion");
  await expect(page.locator("#cat-ai")).not.toContainText("First photo suggestion");
  expect(requests.map((body) => body.name)).toEqual(["First photo", "Latest photo"]);
  expect(requests[1]!.revision).toBeGreaterThan(requests[0]!.revision);
  await expect(name(page)).toHaveValue("Latest photo");
  expect(server.state.captures).toHaveLength(0);
});

test("a photo named Calculator offers both unreviewed calculators without classifying the draft", async ({ page }) => {
  const server = serve(page, { active: true }); await server.ready;
  server.state.items.push(base("ITM-0463", "8-Digit Calculator", { needsReview: true }), base("ITM-0464", "2-Liner Scientific Calculator", { needsReview: true }));
  server.state.photoName = "Calculator";
  await begin(page, server);
  await page.locator("#cat-library").setInputFiles({ name: "calculator.png", mimeType: "image/png", buffer: PNG });
  await expect(page.locator("#cat-dup")).toContainText("8-Digit Calculator");
  await expect(page.locator("#cat-dup")).toContainText("2-Liner Scientific Calculator");
  await expect(name(page)).toHaveValue("Calculator");
  await expect(page.getByLabel("Category")).toHaveValue("");
  await expect(page.getByLabel("Counted in")).toHaveValue("");
  await expect(page.locator('.cat-choice[aria-pressed="true"]')).toHaveCount(0);
  await name(page).fill("My checked name");
  await expect(page.locator("#cat-dup")).toContainText("8-Digit Calculator");
  await expect(name(page)).toHaveValue("My checked name");
});

for (const outcome of ["FAILED", "NO_NAME"] as const) test(`photo reading ${outcome} shows its status and preserves the right sync recheck`, async ({ page }) => {
  const server = serve(page, { active: true }); await server.ready;
  let asks = 0;
  await page.route("**/api/staff/catalogue/photo-name", (route) => { asks += 1; return route.fulfill({ json: { name: null, outcome } }); });
  await begin(page, server);
  await name(page).fill("Name checked by staff");
  await page.locator("#cat-library").setInputFiles({ name: "item.png", mimeType: "image/png", buffer: PNG });
  await expect(page.locator("#cat-photo-status")).toContainText(outcome === "FAILED" ? "Couldn't read" : "Couldn't identify");
  await expect(name(page)).toHaveValue("Name checked by staff");
  await pick(page, "Not sure").click(); await page.locator("#cat-save").click();
  await expect.poll(() => server.state.photos.length).toBe(1);
  expect(server.state.photos[0]!.recheck).toBe(outcome === "FAILED");
  expect(asks).toBe(1);
});

const CUTOUT_ETAG = '"fixture-cutout"';
async function cleanupRequest(request: Request): Promise<{ expected: string; accept?: true }> {
  const contentType = request.headers()["content-type"] ?? "";
  if (!contentType.startsWith("multipart/form-data")) return request.postDataJSON();
  const form = await new Response(new Uint8Array(request.postDataBuffer()!), { headers: { "content-type": contentType } }).formData();
  expect(form.get("expected")).toEqual(expect.any(String));
  expect(form.get("accept")).toBe("1");
  expect(form.get("source")).toBe(CUTOUT_ETAG);
  expect(form.get("pending")).toBe("1");
  const thumb = form.get("thumb");
  expect(thumb).toBeInstanceOf(Blob);
  expect((thumb as Blob).type).toBe("image/jpeg");
  const bytes = Buffer.from(await (thumb as Blob).arrayBuffer());
  expect(bytes.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
  return { expected: form.get("expected") as string, accept: true };
}

for (const outcome of ["valid", "cleanup fails", "upload conflicts"] as const) {
  test(`Catalogue Save & remove background: ${outcome} is one-shot and preserves saving`, async ({ page }) => {
    const server = serve(page, { active: true, photoCleanup: { cleanable: true, canEnable: false, cleanupReason: "" } });
    await server.ready;
    const mediaId = "00000000-0000-4000-8000-0000000000bb";
    const otherPhotoId = "00000000-0000-4000-8000-0000000000cc";
    const calls: Array<{ method: string; body: unknown }> = [];
    const photoWrites: Array<{ item: string; form: Buffer }> = [];
    let currentPhotoReads = 0;
    let accepted = false;
    let releasePhoto: () => void = () => {};
    const photoHeld = new Promise<void>((resolve) => { releasePhoto = resolve; });
    let releaseCleanup: () => void = () => {};
    const cleanupHeld = new Promise<void>((resolve) => { releaseCleanup = resolve; });

    // Hold the upload response so the test proves Catalogue cleared/queued immediately, before cleanup.
    await page.route("**/api/staff/items/ITM-*/photo", async (route) => {
      expect(route.request().method()).toBe("PUT");
      const item = /items\/(ITM-\d+)\/photo/.exec(route.request().url())![1]!;
      const form = route.request().postDataBuffer()!;
      photoWrites.push({ item, form });
      await photoHeld;
      if (outcome === "upload conflicts") {
        await route.fulfill({ status: 409, json: { error: "Someone else changed this photo. Reload to see the latest." } });
        return;
      }
      const text = form.toString("latin1");
      const hash = /name="hash"\r\n\r\n([0-9a-f]{16})/.exec(text)?.[1] ?? null;
      server.state.photos.push({ item, hash, recheck: /name="recheck"\r\n\r\n1/.test(text) });
      await route.fulfill({ json: { photo: { id: mediaId, width: 1, height: 1, cleanable: true, cleanupReason: "" } } });
    });
    // A409 must skip cleanup, even if the other person's current picture could be cleaned.
    await page.route(/\/api\/staff\/items\/ITM-\d+$/, async (route) => {
      currentPhotoReads += 1;
      await route.fulfill({ json: { item: { photo: { id: otherPhotoId, width: 1, height: 1, cleanable: true } } } });
    });
    await page.route("**/api/staff/items/ITM-*/cutout**", async (route) => {
      const method = route.request().method();
      const body = method === "POST" ? await cleanupRequest(route.request()) : null;
      calls.push({ method, body });
      if (outcome === "cleanup fails") {
        await route.fulfill({ status: 503, json: { error: "Picture cleanup is resting after errors. Try again in a few minutes." } });
        return;
      }
      expect(method).toBe("POST");
      expect(body?.expected).toBe(mediaId);
      if (body?.accept === true) accepted = true;
      else await cleanupHeld;
      await route.fulfill({ json: body?.accept === true ? { cutout: true } : { pending: true } });
    });
    await begin(page, server);
    const pending = Buffer.from(await page.evaluate(() => {
      const canvas = Object.assign(document.createElement("canvas"), { width: 16, height: 16 });
      const draw = canvas.getContext("2d")!;
      // Half solid subject, half transparent background; the real browser alpha judge must accept it.
      draw.fillStyle = "#9a2537"; draw.fillRect(0, 0, 8, 16);
      return canvas.toDataURL("image/png").split(",")[1]!;
    }), "base64");
    await page.route(`**/api/staff/media/${mediaId}/pending`, (route) => route.fulfill({ contentType: "image/png", headers: { etag: CUTOUT_ETAG }, body: pending }));
    await page.locator("#cat-library").setInputFiles({ name: "fictional-toolbox.png", mimeType: "image/png", buffer: PNG });
    await expect(page.locator("#cat-photo img")).toBeVisible();
    const saveClean = page.getByRole("button", { name: "Save & remove background", exact: true });
    await expect(saveClean).toBeEnabled();

    try {
      if (outcome === "valid") {
        // This action must run ordinary form validation; never create/upload an unnamed item.
        await saveClean.click();
        await expect(page.locator("#cat-alert")).toContainText("Give it a name");
        expect(server.state.captures).toHaveLength(0);
        expect(photoWrites).toHaveLength(0);
        expect(calls).toHaveLength(0);
      }
      await name(page).fill("Fictional green toolbox");
      await pick(page, "Borrow").click();
      await page.getByLabel("Category").fill("EQUIPMENT");
      await page.getByLabel("Counted in").fill("piece");
      await saveClean.click();
      await expect(name(page)).toHaveValue("");
      await expect.poll(() => photoWrites.length).toBe(1);
      expect(calls).toHaveLength(0);
      expect(server.state.captures).toHaveLength(1);
      expect(server.state.captures[0]).toMatchObject({ name: "Fictional Green Toolbox", behaviour: "BORROW" });
      releasePhoto();
      await expect(rows(page).first().getByText("Saved", { exact: true })).toBeVisible();
      await expect.poll(async () => page.evaluate(async () => {
        const modulePath = "/src/catalogue-store.ts";
        const { entries } = await import(modulePath) as typeof import("../../src/catalogue-store");
        return (await entries()).length;
      })).toBe(0);

      if (outcome === "valid") {
        await expect.poll(() => calls.length).toBe(1);
        expect(accepted).toBe(false);
        await name(page).fill("Fictional next item");
        await pick(page, "Not sure").click();
        await page.locator("#cat-save").click();
        await expect.poll(() => server.state.captures.length).toBe(2);
        await page.evaluate(async () => {
          const modulePath = "/src/catalogue-sync.ts";
          const { syncNow } = await import(modulePath) as typeof import("../../src/catalogue-sync");
          await syncNow();
        });
        expect(accepted).toBe(false);
        releaseCleanup();
        await expect.poll(() => accepted).toBe(true);
        expect(calls).toEqual([
          { method: "POST", body: { expected: mediaId } },
          { method: "POST", body: { expected: mediaId, accept: true } }
        ]);
        expect(accepted).toBe(true);
      } else if (outcome === "cleanup fails") {
        await expect.poll(() => calls.length).toBe(1);
        expect(calls).toEqual([{ method: "POST", body: { expected: mediaId } }]);
        expect(accepted).toBe(false);
        expect(server.state.photos).toHaveLength(1); // original saved; no second photo write or delete
      } else {
        expect(calls).toHaveLength(0);
        expect(currentPhotoReads).toBe(0); // do not reread/clean the conflicting current photo
      }

      // Exercise actual scheduler entry points, then reload. Failed cosmetic work must never enter backoff.
      const expectedCalls = calls.length;
      await page.evaluate(async () => {
        const modulePath = "/src/catalogue-sync.ts";
        const { syncNow } = await import(modulePath) as typeof import("../../src/catalogue-sync");
        await syncNow(); await syncNow();
      });
      await page.reload();
      await expect(rows(page).filter({ hasText: "Fictional Green Toolbox" }).getByText("Saved", { exact: true })).toBeVisible();
      if (outcome === "valid") await expect(rows(page).filter({ hasText: "Fictional Next Item" }).getByText("Review later", { exact: true })).toBeVisible();
      expect(calls).toHaveLength(expectedCalls);
      expect(photoWrites).toHaveLength(1);
      expect(server.state.captures).toHaveLength(outcome === "valid" ? 2 : 1);
      expect(currentPhotoReads).toBe(0);
      page.once("dialog", (dialog) => dialog.accept());
      await page.getByRole("button", { name: "Finish", exact: true }).click();
      await expect.poll(() => server.state.finished).toBe(true);
      expect(calls).toHaveLength(expectedCalls);
    } finally { releasePhoto(); releaseCleanup(); }
  });
}

test("Catalogue explains disabled cleanup and an owner can enable it without changing the photo", async ({ page }) => {
  const photoCleanup = { cleanable: false, canEnable: true, cleanupReason: "Background removal is off." };
  const server = serve(page, { active: true, photoCleanup });
  await server.ready;
  await page.route("**/api/staff/session", (route) => route.fulfill({ json: { ...session, role: "OWNER" } }));
  let enables = 0, cleans = 0;
  await page.route("**/api/staff/admin/cleanup", (route) => {
    expect(route.request().method()).toBe("PATCH");
    expect(route.request().postDataJSON()).toEqual({ on: true });
    enables += 1;
    Object.assign(photoCleanup, { cleanable: true, canEnable: false, cleanupReason: "" });
    return route.fulfill({ json: { on: true } });
  });
  await page.route("**/api/staff/items/ITM-*/cutout**", (route) => { cleans += 1; return route.fulfill({ json: { cutout: true } }); });
  await begin(page, server);
  await page.locator("#cat-library").setInputFiles({ name: "fictional-photo.png", mimeType: "image/png", buffer: PNG });
  await expect(page.locator("#cat-photo img")).toBeVisible();
  const preview = await page.locator("#cat-photo img").getAttribute("src");
  await expect(page.getByRole("button", { name: "Save & remove background", exact: true })).toBeDisabled();
  await expect(page.locator("#cat-cleanup-hint")).toHaveText("Background removal is off.");
  expect(enables).toBe(0); expect(cleans).toBe(0);
  await page.getByRole("button", { name: "Enable background removal", exact: true }).click();
  await expect(page.getByRole("button", { name: "Save & remove background", exact: true })).toBeEnabled();
  await expect(page.locator("#cat-photo img")).toHaveAttribute("src", preview!);
  expect(enables).toBe(1); expect(cleans).toBe(0);
  expect(server.state.captures).toHaveLength(0); expect(server.state.photos).toHaveLength(0);
});

test("a cleanup intent is consumed once across tabs and stays consumed after reopening", async ({ page, context }) => {
  const server = serve(page, { active: true });
  await begin(page, server);
  const other = await context.newPage();
  await other.goto("/staff/login");
  const id = "00000000-0000-4000-8000-0000000000dd";
  await page.evaluate(async ({ id, sessionId }) => {
    const modulePath = "/src/catalogue-store.ts";
    const { keep } = await import(modulePath) as typeof import("../../src/catalogue-store");
    await keep({ id, sessionId, owner: "ACC-staff", body: { name: "Fictional item" }, photo: { display: new Blob(["original"]), thumb: new Blob(["thumbnail"]), hash: "0".repeat(16) }, itemId: "ITM-9999", state: "stopped", message: null, after: [], matches: null, at: new Date().toISOString(), cleanBackground: true });
  }, { id, sessionId: SESSION_ID });
  const claim = (tab: Page) => tab.evaluate(async (id) => {
    const modulePath = "/src/catalogue-store.ts";
    const { claimPhotoCleanup } = await import(modulePath) as typeof import("../../src/catalogue-store");
    return claimPhotoCleanup(id);
  }, id);
  expect((await Promise.all([claim(page), claim(other)])).filter(Boolean)).toHaveLength(1);
  await other.reload();
  expect(await claim(other)).toBe(false);
  expect(await page.evaluate(async () => {
    const modulePath = "/src/catalogue-store.ts";
    const { entries } = await import(modulePath) as typeof import("../../src/catalogue-store");
    return (await entries()).map(({ cleanBackground, photo }) => ({ cleanBackground, photo }));
  })).toEqual([{ cleanBackground: false, photo: null }]);
});

test("a late AI response cannot overwrite a staff edit; offline saving is independent", async ({ page }) => {
  const server = serve(page, { active: true });
  await server.ready;
  let release: () => void = () => {};
  const barrier = new Promise<void>((resolve) => { release = resolve; });
  let requested = false;
  let completed = false;
  await page.route("**/ai-offer", async (route) => {
    const body = route.request().postDataJSON();
    if (body.name !== "Staplr") { await route.fulfill({ contentType: "application/json", body: JSON.stringify({ ...body, expiresAt: Date.now() + 60000, proposal: null, reason: "NO_RELEVANT_EVIDENCE" }) }); return; }
    requested = true; await barrier;
    await route.fulfill({ contentType: "application/json", body: JSON.stringify({ id: "late", ...body, expiresAt: Date.now() + 60000, proposal: { kind: "REVIEW_ONLY", role: "TEXT_NORMALIZE", field: "term", value: "Stapler" }, label: "Stapler", reason: "OK" }) });
    completed = true;
  });
  await begin(page, server);
  await name(page).fill("Staplr");
  await expect.poll(() => requested).toBe(true);
  try {
    await name(page).fill("Staff owns this name");
    await pick(page, "Not sure").click();
    server.state.fail = "drop"; // Routed fixtures must explicitly refuse writes even when the browser is offline.
    await page.context().setOffline(true);
    await page.locator("#cat-save").click();
    await expect(name(page)).toHaveValue("");
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page).first()).toContainText("Not saved yet");
    expect(completed).toBe(false);
    release();
    await expect.poll(() => completed).toBe(true);
    await expect(page.locator("#cat-ai")).not.toContainText("AI suggestion");
    await expect(name(page)).toHaveValue("");
    expect(server.state.captures).toHaveLength(0);
    server.state.fail = "";
    await page.context().setOffline(false);
    await page.evaluate(async () => {
      const modulePath = "/src/catalogue-sync.ts";
      const { startSending, syncNow } = await import(modulePath) as typeof import("../../src/catalogue-sync");
      startSending({ owner: "ACC-staff", legacy: true });
      await syncNow(); await syncNow();
    });
    await expect.poll(() => server.state.captures.length).toBe(1);
    expect(server.state.captures[0]).toMatchObject({ name: "Staff Owns This Name", behaviour: "REVIEW_LATER" });
    await expect(rows(page).first().getByText("Review later", { exact: true })).toBeVisible();
  } finally { release(); }
});

test("crop Apply, Reset and Cancel keep the full photo and identity", async ({ page }) => {
  const server = serve(page, { active: true });
  await begin(page, server);
  const result = await page.evaluate(async () => {
    // Exercise actual browser codecs and the accessible editor, with a synthetic wide photo.
    const modulePath = "/src/item-photo.ts";
    const { preparePhoto, cropEditor } = await import(modulePath) as typeof import("../../src/item-photo");
    const canvas = Object.assign(document.createElement("canvas"), { width: 800, height: 400 });
    const context = canvas.getContext("2d")!; context.fillStyle = "red"; context.fillRect(0, 0, 400, 400); context.fillStyle = "blue"; context.fillRect(400, 0, 400, 400);
    const blob = await new Promise<Blob>((resolve) => canvas.toBlob((value) => resolve(value!), "image/png"));
    const source = await preparePhoto(new File([blob], "wide.png", { type: "image/png" }));
    const host = document.createElement("div"); document.querySelector("#cat-form")!.append(host);
    let next = source;
    let cancel = false;
    cropEditor(host, source, (value) => { next = value; }, () => { cancel = true; });
    const corner = host.querySelector<HTMLButtonElement>('[data-crop-handle="ne"]')!;
    await new Promise<void>((resolve) => { const check = () => corner.disabled ? setTimeout(check, 10) : resolve(); check(); });
    const resize = () => { for (let i = 0; i < 10; i++) corner.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", shiftKey: true, bubbles: true })); };
    resize();
    host.querySelector<HTMLButtonElement>("[data-reset]")!.click();
    const reset = host.querySelector<HTMLElement>(".photo-crop__frame")!.style.width;
    resize();
    host.querySelector<HTMLButtonElement>("[data-apply]")!.click();
    await new Promise<void>((resolve) => { const check = () => next === source ? setTimeout(check, 10) : resolve(); check(); });
    const bitmap = await createImageBitmap(next.thumb); const dimensions = [bitmap.width, bitmap.height]; bitmap.close();
    const kept = source.display === next.display && source.hash === next.hash;
    cropEditor(host, source, () => {}, () => { cancel = true; });
    host.querySelector<HTMLButtonElement>("[data-cancel-crop]")!.click();
    host.remove(); return { reset, dimensions, kept, cancel };
  });
  expect(result).toEqual({ reset: "100%", dimensions: [320, 320], kept: true, cancel: true });
});

test("a corrupt replacement keeps a valid unsaved profile photo and its Save action", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(async () => {
    const modulePath = "/src/item-photo.ts";
    const { photoPanel } = await import(modulePath) as typeof import("../../src/item-photo");
    const host = document.createElement("section"); host.id = "test-photo-panel";
    host.innerHTML = '<div data-tile></div><div data-actions></div>';
    document.querySelector("main")!.append(host);
    photoPanel(host, { id: "ITM-test", name: "Synthetic item", photo: null, noun: "photo", endpoint: "/api/staff/items/ITM-test/photo", thumbUrl: () => "", hintAdd: "Choose a photo", hintHas: "Full photo kept", removeNote: "", changed: () => {}, refresh: async () => {}, view: () => {} });
  });
  const panel = page.locator("#test-photo-panel");
  const input = panel.locator("input[type=file]:not([capture])");
  await input.setInputFiles({ name: "valid.png", mimeType: "image/png", buffer: PNG });
  await expect(panel.locator("[data-save]")).toBeVisible();
  const preview = await panel.locator("[data-tile] img").getAttribute("src");
  await panel.getByRole("button", { name: "Crop thumbnail", exact: true }).click();
  const corner = panel.getByRole("button", { name: "Resize crop from top right" });
  await expect(corner).toBeEnabled();
  await corner.focus(); await page.keyboard.press("ArrowLeft");
  expect(await panel.locator(".photo-crop__frame").evaluate((frame) => (frame as HTMLElement).style.width)).toBe("99%");
  await panel.getByRole("button", { name: "Reset crop", exact: true }).click();
  expect(await panel.locator(".photo-crop__frame").evaluate((frame) => (frame as HTMLElement).style.width)).toBe("100%");
  await panel.getByRole("button", { name: "Cancel crop", exact: true }).click();
  await expect(panel.locator("[data-tile] img")).toHaveAttribute("src", preview!);
  await input.setInputFiles({ name: "corrupt.jpg", mimeType: "image/jpeg", buffer: Buffer.from("invalid jpeg") });
  await expect(panel.locator("[role=alert]")).toContainText("could not be read");
  await expect(panel.locator("[data-save]")).toBeVisible();
  await expect(panel.locator("[data-tile] img")).toHaveAttribute("src", preview!);
});

test("enabling background removal keeps a staged first photo and makes no cleanup call", async ({ page }) => {
  await page.goto("/"); let cleanupCalls = 0;
  await page.route("**/api/staff/items/ITM-test/cutout", (route) => { cleanupCalls += 1; return route.abort(); });
  await page.evaluate(async () => {
    const modulePath = "/src/item-photo.ts";
    const { photoPanel } = await import(modulePath) as typeof import("../../src/item-photo");
    const host = document.createElement("section"); host.id = "owner-photo"; host.innerHTML = '<div data-tile></div><div data-actions></div>'; document.querySelector("main")!.append(host);
    let cleanup = { cleanable: false, canEnable: true, cleanupReason: "Background removal is off." };
    photoPanel(host, { id: "ITM-test", name: "Synthetic item", photo: null, noun: "photo", endpoint: "/api/staff/items/ITM-test/photo", cleanup: "/api/staff/items/ITM-test/cutout", cleanupState: () => cleanup, enableCleanup: async () => { cleanup = { cleanable: true, canEnable: false, cleanupReason: "" }; }, thumbUrl: () => "", hintAdd: "Choose photo", hintHas: "Original kept", removeNote: "", changed: () => {}, refresh: async () => {}, view: () => {} });
  });
  const panel = page.locator("#owner-photo");
  await panel.locator("input[type=file]:not([capture])").setInputFiles({ name: "item.png", mimeType: "image/png", buffer: PNG });
  const preview = await panel.locator("[data-tile] img").getAttribute("src");
  await expect(panel.getByRole("button", { name: "Save & remove background", exact: true })).toBeDisabled();
  await panel.getByRole("button", { name: "Enable background removal", exact: true }).click();
  await expect(panel.getByRole("button", { name: "Save & remove background", exact: true })).toBeEnabled();
  await expect(panel.locator("[data-tile] img")).toHaveAttribute("src", preview!);
  await expect(panel.getByRole("button", { name: "Save photo", exact: true })).toBeVisible();
  expect(cleanupCalls).toBe(0);
});

test("Save & remove background publishes the photo before its optional cleanup settles", async ({ page }) => {
  await page.goto("/");
  const photoId = "00000000-0000-4000-8000-0000000000cd";
  let releaseCleanup: () => void = () => {};
  const cleanupHeld = new Promise<void>((resolve) => { releaseCleanup = resolve; });
  const cutout = Buffer.from(await page.evaluate(() => {
    const canvas = Object.assign(document.createElement("canvas"), { width: 16, height: 16 });
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#9a2537"; context.fillRect(0, 0, 8, 16);
    return canvas.toDataURL("image/png").split(",")[1]!;
  }), "base64");
  await page.route("**/api/staff/items/ITM-test/photo", (route) => route.fulfill({ json: { photo: { id: photoId, width: 1, height: 1, cleanable: true }, updatedAt: "new-version" } }));
  await page.route("**/api/staff/items/ITM-test/cutout", async (route) => {
    const contentType = route.request().headers()["content-type"] ?? "";
    if (contentType.startsWith("multipart/form-data")) {
      const form = await new Response(new Uint8Array(route.request().postDataBuffer()!), { headers: { "content-type": contentType } }).formData();
      expect(form.get("updatedAt")).toBe("new-version");
      await route.fulfill({ json: {} }); return;
    }
    await cleanupHeld;
    await route.fulfill({ json: { cutout: true } });
  });
  await page.route(`**/api/staff/media/${photoId}/cutout`, (route) => route.fulfill({ contentType: "image/png", headers: { etag: CUTOUT_ETAG }, body: cutout }));
  await page.evaluate(async () => {
    const modulePath = "/src/item-photo.ts";
    const { photoPanel } = await import(modulePath) as typeof import("../../src/item-photo");
    const host = document.createElement("section"); host.id = "async-cleanup-photo"; host.innerHTML = '<div data-tile></div><div data-actions></div>'; host.dataset.changes = "0"; document.querySelector("main")!.append(host);
    (window as unknown as { cleanupPanel: { render: (photo: { id: string; width: number; height: number; cleanable: boolean }) => void } }).cleanupPanel = photoPanel(host, { id: "ITM-test", name: "Synthetic item", photo: null, noun: "photo", endpoint: "/api/staff/items/ITM-test/photo", cleanup: "/api/staff/items/ITM-test/cutout", cleanupState: () => ({ cleanable: true }), thumbUrl: () => "", hintAdd: "Choose photo", hintHas: "Original kept", removeNote: "", updatedAt: () => "old-version", changed: () => { host.dataset.changes = String(Number(host.dataset.changes) + 1); }, refresh: async () => {}, view: () => {} });
  });
  const panel = page.locator("#async-cleanup-photo");
  await panel.locator("input[type=file]:not([capture])").setInputFiles({ name: "item.png", mimeType: "image/png", buffer: PNG });
  await panel.getByRole("button", { name: "Save & remove background", exact: true }).click();
  await expect(page.getByText("Photo saved.", { exact: true })).toBeVisible();
  // Saved: focus is on the photo, which opens everything else about it.
  await expect(panel.locator("[data-photo-menu]")).toBeFocused();
  await expect(panel).toHaveAttribute("data-changes", "1");
  await expect(panel.locator("[data-pick]")).toBeEnabled();
  await expect(panel.locator("[data-clean]")).toBeDisabled();
  await page.evaluate((id) => (window as unknown as { cleanupPanel: { render: (photo: { id: string; width: number; height: number; cleanable: boolean }) => void } }).cleanupPanel.render({ id, width: 1, height: 1, cleanable: true }), photoId);
  await panel.locator("[data-photo-menu]").focus();
  releaseCleanup();
  await expect(page.getByText("Background removed.", { exact: true })).toBeVisible();
  await expect(panel.locator("[data-photo-menu]")).toBeFocused();
  await expect(panel).toHaveAttribute("data-changes", "2");
  // The photo's menu works as a menu from the keyboard: it opens on its first choice, the arrow keys, Home and End move, and Escape
  // gives focus back to the photo.
  await page.keyboard.press("Enter");
  await expect(panel.getByRole("menuitem", { name: "View larger" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(panel.getByRole("menuitem", { name: "Change photo" })).toBeFocused();
  await page.keyboard.press("End");
  await expect(panel.getByRole("menuitem", { name: "Remove photo" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(panel.getByRole("menuitem", { name: "View larger" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(panel.getByRole("menu")).toBeHidden();
  await expect(panel.locator("[data-photo-menu]")).toBeFocused();
  await panel.locator("input[type=file]:not([capture])").setInputFiles({ name: "ordinary-save.png", mimeType: "image/png", buffer: PNG });
  await panel.locator("[data-save]").click();
  await expect(panel.locator("[data-photo-menu]")).toBeFocused();
});

test("background cleanup ignores stale acceptance after a new photo or detached panel", async ({ page }) => {
  await page.goto("/");
  const staleId = "00000000-0000-4000-8000-0000000000ce";
  const detachedId = "00000000-0000-4000-8000-0000000000cf";
  const accepting: string[] = [];
  const accepted: string[] = [];
  const release = new Map<string, () => void>();
  const held = new Map<string, Promise<void>>();
  for (const id of ["ITM-stale", "ITM-detached"]) held.set(id, new Promise<void>((resolve) => release.set(id, resolve)));
  const cutout = Buffer.from(await page.evaluate(() => {
    const canvas = Object.assign(document.createElement("canvas"), { width: 16, height: 16 });
    const context = canvas.getContext("2d")!; context.fillStyle = "#9a2537"; context.fillRect(0, 0, 8, 16);
    return canvas.toDataURL("image/png").split(",")[1]!;
  }), "base64");
  await page.route("**/api/staff/items/ITM-*/photo", (route) => {
    const item = /items\/(ITM-[^/]+)\/photo/.exec(route.request().url())![1]!;
    return route.fulfill({ json: { photo: { id: item === "ITM-stale" ? staleId : detachedId, width: 1, height: 1, cleanable: true } } });
  });
  await page.route("**/api/staff/items/ITM-*/cutout", async (route) => {
    const item = /items\/(ITM-[^/]+)\/cutout/.exec(route.request().url())![1]!;
    if (!(route.request().headers()["content-type"] ?? "").startsWith("multipart/form-data")) { await route.fulfill({ json: { cutout: true } }); return; }
    accepting.push(item); await held.get(item)!;
    await route.fulfill({ json: {} }).catch(() => undefined);
    accepted.push(item);
  });
  await page.route("**/api/staff/media/*/cutout", (route) => route.fulfill({ contentType: "image/png", headers: { etag: CUTOUT_ETAG }, body: cutout }));
  await page.evaluate(async () => {
    const modulePath = "/src/item-photo.ts";
    const { photoPanel } = await import(modulePath) as typeof import("../../src/item-photo");
    const make = (hostId: string, item: string) => {
      const host = document.createElement("section"); host.id = hostId; host.innerHTML = '<div data-tile></div><div data-actions></div>'; host.dataset.changes = "0"; document.querySelector("main")!.append(host);
      photoPanel(host, { id: item, name: "Synthetic item", photo: null, noun: "photo", endpoint: `/api/staff/items/${item}/photo`, cleanup: `/api/staff/items/${item}/cutout`, cleanupState: () => ({ cleanable: true }), thumbUrl: () => "", hintAdd: "Choose photo", hintHas: "Original kept", removeNote: "", changed: () => { host.dataset.changes = String(Number(host.dataset.changes) + 1); if (item === "ITM-detached") (window as unknown as { detachedChanges: number }).detachedChanges = Number(host.dataset.changes); }, refresh: async () => {}, view: () => {} });
    };
    (window as unknown as { detachedChanges: number }).detachedChanges = 0;
    make("stale-cleanup-photo", "ITM-stale"); make("detached-cleanup-photo", "ITM-detached");
  });
  const stale = page.locator("#stale-cleanup-photo");
  await stale.locator("input[type=file]:not([capture])").setInputFiles({ name: "first.png", mimeType: "image/png", buffer: PNG });
  await stale.getByRole("button", { name: "Save & remove background", exact: true }).click();
  await expect.poll(() => accepting.includes("ITM-stale")).toBe(true);
  await stale.locator("input[type=file]:not([capture])").setInputFiles({ name: "replacement.png", mimeType: "image/png", buffer: PNG });
  await expect(stale.locator("[data-save]")).toBeVisible();
  release.get("ITM-stale")!();
  await expect.poll(() => accepted.includes("ITM-stale")).toBe(true);
  await expect(stale).toHaveAttribute("data-changes", "1");
  const detached = page.locator("#detached-cleanup-photo");
  await detached.locator("input[type=file]:not([capture])").setInputFiles({ name: "detached.png", mimeType: "image/png", buffer: PNG });
  await detached.getByRole("button", { name: "Save & remove background", exact: true }).click();
  await expect.poll(() => accepting.includes("ITM-detached")).toBe(true);
  await detached.evaluate((node) => node.remove());
  release.get("ITM-detached")!();
  await expect.poll(() => accepted.includes("ITM-detached")).toBe(true);
  await expect.poll(() => page.evaluate(() => (window as unknown as { detachedChanges: number }).detachedChanges)).toBe(1);
});

test("delayed saved callback cannot start cleanup over a newer staged photo", async ({ page }) => {
  await page.goto("/");
  const photoId = "00000000-0000-4000-8000-0000000000d0";
  let cleanupCalls = 0;
  await page.route("**/api/staff/items/ITM-delayed/photo", (route) => route.fulfill({ json: { photo: { id: photoId, width: 1, height: 1, cleanable: true } } }));
  await page.route("**/api/staff/items/ITM-delayed/cutout", (route) => { cleanupCalls += 1; return route.abort(); });
  await page.evaluate(async () => {
    const modulePath = "/src/item-photo.ts";
    const { photoPanel } = await import(modulePath) as typeof import("../../src/item-photo");
    const host = document.createElement("section"); host.id = "delayed-changed-photo"; host.innerHTML = '<div data-tile></div><div data-actions></div>'; document.querySelector("main")!.append(host);
    photoPanel(host, { id: "ITM-delayed", name: "Synthetic item", photo: null, noun: "photo", endpoint: "/api/staff/items/ITM-delayed/photo", cleanup: "/api/staff/items/ITM-delayed/cutout", cleanupState: () => ({ cleanable: true }), thumbUrl: () => "", hintAdd: "Choose photo", hintHas: "Original kept", removeNote: "", changed: async () => { host.dataset.changed = "waiting"; await (window as unknown as { changedHeld: Promise<void> }).changedHeld; host.dataset.changed = "settled"; }, refresh: async () => {}, view: () => {} });
    (window as unknown as { changedHeld: Promise<void> }).changedHeld = new Promise<void>((resolve) => (window as unknown as { releaseChanged: () => void }).releaseChanged = resolve);
  });
  const panel = page.locator("#delayed-changed-photo");
  await panel.locator("input[type=file]:not([capture])").setInputFiles({ name: "first.png", mimeType: "image/png", buffer: PNG });
  await panel.getByRole("button", { name: "Save & remove background", exact: true }).click();
  await expect(panel).toHaveAttribute("data-changed", "waiting");
  await panel.locator("input[type=file]:not([capture])").setInputFiles({ name: "newer.png", mimeType: "image/png", buffer: PNG });
  await expect(panel.locator("[data-save]")).toBeFocused();
  await page.evaluate(() => (window as unknown as { releaseChanged: () => void }).releaseChanged());
  await expect(panel).toHaveAttribute("data-changed", "settled");
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
  expect(cleanupCalls).toBe(0);
  await expect(panel.locator("[data-save]")).toBeVisible();
});

test("phone crop handles resize and move with real touch while keeping the original", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 650 }); await page.goto("/");
  await page.evaluate(async () => {
    const modulePath = "/src/item-photo.ts";
    const { preparePhoto, cropEditor } = await import(modulePath) as typeof import("../../src/item-photo");
    const canvas = Object.assign(document.createElement("canvas"), { width: 600, height: 900 });
    const context = canvas.getContext("2d")!; context.fillStyle = "#e5bd62"; context.fillRect(0, 0, 600, 900); context.fillStyle = "#7a1419"; context.fillRect(200, 100, 200, 700);
    const blob = await new Promise<Blob>((resolve) => canvas.toBlob((value) => resolve(value!), "image/png"));
    const source = await preparePhoto(new File([blob], "portrait.png", { type: "image/png" }));
    const host = document.createElement("section"); host.id = "touch-crop"; document.querySelector("main")!.append(host);
    cropEditor(host, source, async (next) => { host.dataset.kept = String(next.display === source.display && next.hash === source.hash); const bitmap = await createImageBitmap(next.thumb); host.dataset.dimensions = `${bitmap.width},${bitmap.height}`; bitmap.close(); }, () => {});
  });
  const editor = page.locator("#touch-crop"); const corner = editor.locator('[data-crop-handle="se"]');
  await expect(corner).toBeEnabled(); await editor.scrollIntoViewIfNeeded();
  const image = (await editor.locator(".photo-crop__image").boundingBox())!;
  const handle = (await corner.boundingBox())!; expect(handle.width).toBeGreaterThanOrEqual(44); expect(handle.height).toBeGreaterThanOrEqual(44);
  const client = await page.context().newCDPSession(page);
  await client.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
  const drag = async (x: number, y: number, dx: number, dy: number) => {
    await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y, id: 1 }] });
    await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + dx, y: y + dy, id: 1 }] });
    await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  };
  await drag(handle.x + handle.width / 2, handle.y + handle.height / 2, -image.width * .25, -image.height * .3);
  const move = (await editor.locator('[data-crop-handle="move"]').boundingBox())!;
  await drag(move.x + move.width / 2, move.y + move.height / 2, image.width * .15, image.height * .1);
  const rect = await editor.locator(".photo-crop__frame").evaluate((node) => { const s = (node as HTMLElement).style; return { x: parseFloat(s.left), y: parseFloat(s.top), width: parseFloat(s.width), height: parseFloat(s.height) }; });
  expect(rect.width).toBeLessThan(90); expect(rect.height).toBeLessThan(90); expect(rect.x).toBeGreaterThan(0); expect(rect.y).toBeGreaterThan(0);
  expect(rect.x + rect.width).toBeLessThanOrEqual(100); expect(rect.y + rect.height).toBeLessThanOrEqual(100);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: "/tmp/logistics-native-crop-mobile.png" });
  await editor.getByRole("button", { name: "Apply crop", exact: true }).click();
  await expect(editor).toHaveAttribute("data-kept", "true"); await expect(editor).toHaveAttribute("data-dimensions", /\d+,\d+/);
  const dimensions = (await editor.getAttribute("data-dimensions"))!.split(",").map(Number);
  expect(Math.max(...dimensions)).toBe(320);
  await client.detach();
});
