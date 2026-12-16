import { expect, test } from "@playwright/test";
import { identify } from "../self-service-browser";

const catalog = { revision: 1, categories: ["FURNITURE", "SCHOOL SUPPLIES"], items: [
  { id: "ITM-0005", name: "Folding Table", category: "FURNITURE", unit: "piece", available: 3, audience: "STUDENTS_AND_USC_STAFF" },
  { id: "ITM-0080", name: "Cork Board", category: "FURNITURE", unit: "piece", available: 0, audience: "USC_STAFF_ONLY" },
  { id: "ITM-0262", name: "Scissors", category: "SCHOOL SUPPLIES", unit: "piece", available: 10, audience: "STUDENTS_AND_USC_STAFF" }
] };

test.beforeEach(async ({ page }) => {
  await page.route("**/api/public/catalog", (route) => route.fulfill({ contentType: "application/json", headers: { etag: '"r1"' }, body: JSON.stringify(catalog) }));
});

test("landing shows the institutional identity and current Logistics services", async ({ page }) => {
  let catalogRequests = 0;
  page.on("request", (request) => { if (request.url().includes("/api/public/catalog")) catalogRequests += 1; });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Borrow equipment on campus" })).toBeVisible();
  // V1.16.10 (Earl, 2026-11-04, replacing LH-IP02-S02's header crest): "Department of Logistics" is led by the department's own mark;
  // the crest stays beside it in the footer, proportions kept.
  await expect(page.locator(".site-header__brand .mark")).toBeVisible();
  await expect(page.locator(".site-header__brand .crest")).toHaveCount(0);
  const box = (await page.locator(".site-footer__marks .mark").boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(32);
  await expect(page.getByRole("complementary", { name: "Logistics services" })).toBeVisible();
  await expect(page.locator(".hero__services").getByRole("link", { name: /Self-Service/ })).toHaveAttribute("href", "/self-service");
  await expect(page.locator(".hero__services").getByRole("link", { name: /Office printing/ })).toHaveAttribute("href", "/print");
  await expect(page.getByRole("link", { name: "Department of Logistics HAU University Student Council home" })).toHaveAttribute("href", "/");
  const facebook = page.getByRole("contentinfo").getByRole("link", { name: "Student Council on Facebook (opens in a new tab)" });
  await expect(facebook).toHaveAttribute("href", "https://www.facebook.com/holyangeluniversitysc");
  await expect(facebook).toHaveAttribute("target", "_blank");
  expect(Math.abs(box.width / box.height - 183 / 163)).toBeLessThan(0.02);
  // Availability lives only in the Lending Hub; the landing page does not poll the catalog.
  await expect(page.locator(".shelf")).toHaveCount(0);
  expect(catalogRequests).toBe(0);
  await expect(page.getByRole("link", { name: /Browse the Lending Hub/ })).toHaveAttribute("href", "/lending");
  // The entry card is a data-free search into the Lending Hub: a GET form to /lending. Its second link goes somewhere else, Self-Service
  // (V1.16.10, Earl: the old "available now" link "points to the same place" when nearly everything is in).
  const find = page.getByRole("search", { name: "Find equipment" });
  await expect(find).toHaveAttribute("action", "/lending");
  await expect(find.getByRole("link", { name: /Use Self-Service/ })).toHaveAttribute("href", "/self-service");
  expect(catalogRequests).toBe(0);
  await find.getByRole("searchbox", { name: "Equipment name" }).fill("folding table");
  await find.getByRole("button", { name: "Search the Lending Hub" }).click();
  await expect(page).toHaveURL(/\/lending\?q=folding(%20|\+)table$/);
  await expect(page.getByRole("heading", { name: "Lending Hub", level: 1 })).toBeVisible();
  await expect(page.getByRole("searchbox").first()).toHaveValue("folding table");
});

test("on a 320px phone the landing's links stay on one line, and below the centred hero the page reads left (LH-UI-88 S4)", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto("/");
  for (const link of [page.locator(".hero__primary"), page.locator(".hero__available")]) {
    const lines = await link.evaluate((element) => { const text = [...element.childNodes].find((node) => node.nodeType === Node.TEXT_NODE && node.textContent!.trim())!; const range = document.createRange(); range.selectNodeContents(text); return range.getClientRects().length; });
    expect(lines).toBe(1);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  const search = page.locator("#find-q");
  // The hint fits whole: its drawn width against the field's inner width.
  expect(await search.evaluate((input: HTMLInputElement) => { const style = getComputedStyle(input); const context = document.createElement("canvas").getContext("2d")!; context.font = style.font; return context.measureText(input.placeholder).width <= input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight); })).toBe(true);
  await expect(page.getByRole("heading", { name: "How borrowing works" })).toHaveCSS("text-align", "start");
  await expect(page.locator(".steps li").first()).toHaveCSS("text-align", "start");
});

test("A–Z groups follow category names, with Others last even when its first item sorts first (LH-UI-88 S4)", async ({ page }) => {
  const mixed = { revision: 1, categories: ["FURNITURE", "OTHERS", "SCHOOL SUPPLIES"], items: [
    { id: "ITM-0901", name: "1/8 Illustration Board", category: "OTHERS", unit: "piece", available: 7, audience: "STUDENTS_AND_USC_STAFF" },
    ...catalog.items
  ] };
  await page.route("**/api/public/catalog", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify(mixed) }));
  for (const width of [375, 1024]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/lending");
    const heads = page.locator(width < 760 ? ".fold__title" : ".catalogue-group__title");
    await expect(heads.first()).toBeVisible();
    const names = (await heads.allInnerTexts()).map((text) => text.replace(/\s*\d+\s*$/, "").trim());
    expect(names.filter(Boolean)).toEqual(["Furniture", "School Supplies", "Others"]);
  }
  await expect(page.locator(".chip")).toHaveText([/^All/, /^Furniture/, /^School Supplies/, /^Others/]);
});

test("Lending Hub groups by category, filters, and keeps filters in the URL", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 700 });
  await page.goto("/lending");
  await expect(page.getByRole("heading", { name: "Lending Hub", level: 1 })).toBeVisible();
  await expect(page.getByRole("link", { name: "Department of Logistics HAU University Student Council home" })).toHaveAttribute("href", "/");
  await expect(page.getByRole("heading", { name: /Furniture/, level: 2 })).toBeVisible();
  await expect(page.getByText("3 pieces available")).toBeVisible();
  // Rows name only the exception: who may not borrow, never loan periods or the usual audience.
  await expect(page.locator(".catalogue__row", { hasText: "Folding Table" }).locator(".catalogue__meta")).toHaveCount(0);
  await expect(page.locator(".catalogue__row", { hasText: "Cork Board" }).locator(".catalogue__meta")).toHaveText("USC staff only");
  await expect(page.getByText(/per loan|day loan/)).toHaveCount(0);
  await expect(page.getByText("All out", { exact: true })).toBeVisible();
  await page.getByLabel("Available now").check();
  await expect(page.getByText("Cork Board")).toHaveCount(0);
  await expect(page).toHaveURL(/available=1/);
  await page.getByRole("searchbox", { name: "Search the Lending Hub" }).fill("missing");
  await expect(page.getByRole("heading", { name: "Nothing matches those filters" })).toBeVisible();
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page.getByText("Cork Board")).toBeVisible();
});

test("Lending Hub retry preserves keyboard focus on failure and returns to search on recovery", async ({ page }) => {
  let requests = 0;
  let releaseFailure!: () => void;
  const failure = new Promise<void>((resolve) => { releaseFailure = resolve; });
  await page.route("**/api/public/catalog", async (route) => {
    requests += 1;
    if (requests === 2) await failure;
    if (requests <= 2) return route.fulfill({ status: 503, json: { error: "Temporarily unavailable" } });
    return route.fulfill({ json: catalog });
  });
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/lending?q=Folding");
  const retry = page.getByRole("button", { name: "Try again now" });
  await expect(retry).toBeVisible();
  await retry.focus();
  try {
    await page.keyboard.press("Enter");
    const busy = page.getByRole("button", { name: "Trying again…" });
    await expect(busy).toBeFocused();
    await expect(busy).toHaveAttribute("aria-disabled", "true");
    await page.keyboard.press("Enter");
    await expect.poll(() => requests).toBe(2);
  } finally {
    releaseFailure();
  }
  await expect(retry).toBeEnabled();
  await expect(retry).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Folding Table" })).toBeVisible();
  const search = page.getByRole("searchbox", { name: "Search the Lending Hub" });
  await expect(search).toHaveValue("Folding");
  await expect(search).toBeFocused();
  expect(requests).toBe(3);
});

test("a Lending Hub row opens the item's sheet, which says how to borrow it and hands off to Self-Service while open (V1.16.8)", async ({ page }) => {
  let selfService: string | undefined = "open";
  await page.route("**/api/public/catalog", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ ...catalog, ...(selfService ? { selfService } : {}) }) }));
  const apiCalls: string[] = [];
  page.on("request", (request) => { if (request.url().includes("/api/")) apiCalls.push(request.url()); });
  await page.goto("/lending");
  const open = page.getByRole("button", { name: "Folding Table" });
  await expect(open).toHaveAttribute("aria-describedby", "avail-ITM-0005");
  const before = apiCalls.length;
  await open.click();
  const sheet = page.getByRole("dialog", { name: "Folding Table" });
  await expect(sheet).toBeVisible();
  await expect(page).toHaveURL(/[?&]item=ITM-0005/);
  await expect(sheet.getByText("3 pieces available")).toBeVisible();
  await expect(sheet.getByRole("heading", { name: "How to borrow it" })).toBeVisible();
  const handOff = sheet.getByRole("link", { name: /Borrow it with Self-Service/ });
  await expect(handOff).toHaveAttribute("href", "/self-service?do=item&item=ITM-0005");
  // It names what Self-Service will ask, including the reason every borrow now needs.
  await expect(sheet.getByText("asks for your name, your student ID number, what it is for, and a photo", { exact: false })).toBeVisible();
  // Opening the sheet asks the API for nothing; the picture is the only extra request.
  expect(apiCalls.slice(before).filter((url) => !url.includes("/media/"))).toEqual([]);
  // A phone's Back closes it and stays on the Lending Hub, and focus returns to the row.
  await page.goBack();
  await expect(sheet).toBeHidden();
  await expect(page).toHaveURL(/\/lending$/);
  await expect(open).toBeFocused();
  // Change the address and immediately open a different record before the old dialog's close event arrives.
  await open.click();
  await expect(sheet).toBeVisible();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.getByRole("button", { name: "Cork Board" }).evaluate((button) => {
    const address = new URL(window.location.href);
    address.searchParams.delete("item");
    window.history.replaceState(window.history.state, "", address);
    window.dispatchEvent(new PopStateEvent("popstate"));
    (button as HTMLButtonElement).click();
  });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  // Escape closes it too; an item all out, or Self-Service paused or unknown, offers no hand-off.
  const cork = page.getByRole("dialog", { name: "Cork Board" });
  await expect(cork).toBeVisible();
  await expect(cork.getByText("For USC use only.", { exact: false })).toBeVisible();
  await expect(cork.getByRole("link", { name: /with Self-Service/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(cork).toBeHidden();
  await expect(page).toHaveURL(/\/lending$/);
  selfService = undefined;
  await page.goto("/lending?item=ITM-0262");
  const scissors = page.getByRole("dialog", { name: "Scissors" });
  await expect(scissors).toBeVisible();
  await expect(scissors.getByRole("link", { name: /with Self-Service/ })).toHaveCount(0);
  await scissors.getByRole("button", { name: "Close" }).click();
  await expect(page).toHaveURL(/\/lending$/);
  // An unknown item shows the list and drops the key.
  await page.goto("/lending?item=ITM-9999");
  await expect(page.getByRole("button", { name: "Folding Table" })).toBeVisible();
  await expect(page).toHaveURL(/\/lending$/);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("Lending Hub reserves its loading geometry until the catalog arrives", async ({ page }) => {
  let releaseCatalog: () => void = () => {};
  const delayedCatalog = new Promise<void>((resolve) => { releaseCatalog = resolve; });
  await page.route("**/api/public/catalog", async (route) => {
    await delayedCatalog;
    await route.fulfill({ contentType: "application/json", headers: { etag: '"r1"' }, body: JSON.stringify(catalog) });
  });
  await page.addInitScript(() => {
    let value = 0;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as Array<PerformanceEntry & { hadRecentInput?: boolean; value?: number }>) if (!entry.hadRecentInput) value += entry.value ?? 0;
    }).observe({ type: "layout-shift", buffered: true });
    Object.defineProperty(window, "__lendingCls", { get: () => value });
  });
  await page.setViewportSize({ width: 1365, height: 900 });
  await page.goto("/lending", { waitUntil: "domcontentloaded" });
  const results = page.locator("#lending-results");
  await expect(results).toHaveAttribute("aria-busy", "true");
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  const before = (await page.locator(".lending-layout").boundingBox())!;
  releaseCatalog();
  await expect(page.getByRole("heading", { name: /Furniture/, level: 2 })).toBeVisible();
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  const after = (await page.locator(".lending-layout").boundingBox())!;
  expect(Math.abs(after.y - before.y)).toBeLessThanOrEqual(1);
  const cls = await page.evaluate(() => (window as unknown as { __lendingCls: number }).__lendingCls);
  expect(cls).toBeLessThanOrEqual(0.1);
});

test("a shared Lending Hub link restores its filters, and / focuses search", async ({ page }) => {
  await page.goto("/lending?q=sciss");
  await expect(page.getByRole("searchbox", { name: "Search the Lending Hub" })).toHaveValue("sciss");
  await expect(page.getByText("Folding Table")).toHaveCount(0);
  await expect(page.getByText("Scissors")).toBeVisible();
  await page.locator("body").click();
  await page.keyboard.press("/");
  await expect(page.getByRole("searchbox", { name: "Search the Lending Hub" })).toBeFocused();
});

test("Lending Hub explains an empty, fail-closed catalog", async ({ page }) => {
  await page.route("**/api/public/catalog", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ revision: 1, items: [], categories: [] }) }));
  await page.goto("/lending");
  await expect(page.getByRole("heading", { name: "No items are open for borrowing yet" })).toBeVisible();
  await expect(page.locator("#lending-categories")).toBeHidden();
  await expect(page.locator("#lending-categories")).not.toHaveAttribute("aria-busy");
  await expect(page.locator("#lending-categories .chip--skeleton")).toHaveCount(0);
});

test("Lending Hub reports a recoverable loading failure", async ({ page }) => {
  await page.route("**/api/public/catalog", (route) => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "unavailable" }) }));
  await page.goto("/lending");
  await expect(page.getByRole("heading", { name: "We couldn't load the Lending Hub" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again now" })).toBeVisible();
  await expect(page.locator("#lending-categories")).toBeHidden();
  await expect(page.locator("#lending-categories")).not.toHaveAttribute("aria-busy");
  await expect(page.locator("#lending-categories .chip--skeleton")).toHaveCount(0);
});

test("staff sign-in validates fields and can reveal the password", async ({ page }) => {
  await page.goto("/staff");
  const background = await page.locator(".auth").evaluate((element) => getComputedStyle(element, "::before").backgroundImage);
  expect(background).toContain("/brand/hau-campus-dusk.webp");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("alert")).toHaveText("Enter your username and password.");
  await expect(page.getByLabel("Username")).toHaveAttribute("aria-invalid", "true");
  await page.getByLabel("Password", { exact: true }).fill("secret-value");
  await page.getByRole("button", { name: "Show password" }).click();
  await expect(page.getByLabel("Password", { exact: true })).toHaveAttribute("type", "text");
});

test("Loans can retry an initial error without losing search or keyboard focus", async ({ page }) => {
  await page.route("**/api/staff/session", (route) => route.fulfill({ json: { authenticated: true, id: "ACC-1", username: "staff.one", displayName: "Staff One", role: "STAFF", mustChangePassword: false, recovery: null, selfServiceReviews: 0 } }));
  let requests = 0;
  await page.route("**/api/staff/loans", (route) => ++requests === 1
    ? route.fulfill({ status: 503, json: { error: "Sample interruption" } })
    : route.fulfill({ json: { revision: 1, today: "2026-12-04", open: [], closed: [], borrowers: [], items: [], totals: [], known: [] } }));
  await page.goto("/staff/loans?q=table");
  await expect(page.locator("#loans-summary")).toHaveText("Loans are unavailable.");
  await page.getByRole("button", { name: "Try again now" }).press("Enter");
  await expect(page.getByRole("heading", { name: "No loans match" })).toBeVisible();
  const search = page.getByRole("searchbox", { name: "Search loans" });
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("table");
  expect(requests).toBe(2);
});

test("loan due labels derive overdue from an open loan's return date", async ({ page }) => {
  await page.goto("/");
  const labels = await page.evaluate(async () => {
    const modulePath = "/src/loan-form.ts";
    const { dueTag, isOverdue } = await import(modulePath);
    const today = "2026-09-29";
    const optional = { status: "OUT", returnBy: null };
    const overdue = { status: "OUT", returnBy: "2026-09-28" };
    const closed = { status: "RETURNED", returnBy: "2026-09-28" };
    return {
      optional: dueTag(optional, today).toString(),
      overdue: dueTag(overdue, today).toString(),
      today: dueTag({ status: "OUT", returnBy: today }, today).toString(),
      closed: dueTag(closed, today).toString(),
      isOverdue: isOverdue(overdue, today),
      closedOverdue: isOverdue(closed, today),
    };
  });
  expect(labels.optional).toBe("");
  expect(labels.overdue).toContain("Overdue");
  expect(labels.today).toContain("Due today");
  expect(labels.closed).toBe("");
  expect(labels.isOverdue).toBe(true);
  expect(labels.closedOverdue).toBe(false);
});

const selfServiceCatalog = { revision: 3, serverTime: "2026-09-30T01:00:00.000Z", categories: ["PANTRY", "SCHOOL SUPPLIES"], items: [
  { id: "ITM-0043", name: "Bottled Water", aliases: null, category: "PANTRY", unit: "piece", action: "TAKE", available: 18, location: "Pantry shelf", audience: null },
  { id: "ITM-0262", name: "Scissors", aliases: "Gunting", category: "SCHOOL SUPPLIES", unit: "piece", action: "BORROW", available: 0, location: "Cabinet B", audience: "STUDENTS_AND_USC_STAFF" },
  { id: "ITM-0300", name: "A4 Bond Paper", aliases: null, category: "SCHOOL SUPPLIES", unit: "ream", action: "USE", available: 8, location: "Office cabinet", audience: null }
] };

test("self-service: the item decides Borrow, Take or Use, and a use asks no amount, is checked, and saves on the phone", async ({ page }) => {
  await page.route("**/api/self-service/catalog", (route) => route.fulfill({ contentType: "application/json", headers: { etag: '"r3"' }, body: JSON.stringify(selfServiceCatalog) }));
  // Kept offline, so the record waits on the phone.
  await page.route("**/api/self-service/sync", (route) => route.abort());
  await page.goto("/self-service?do=get");
  for (const [name, action] of [["Bottled Water", "Take"], ["Scissors", "Borrow"], ["A4 Bond Paper", "Use"]]) {
    await expect(page.locator(".ss-row", { hasText: name }).locator(".ss-row__sub")).toContainText(action);
  }
  // The item's page says how it works in a sentence and offers the one action its configuration decides.
  await page.locator(".ss-row", { hasText: "A4 Bond Paper" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "A4 Bond Paper" })).toBeVisible();
  await expect(page.locator(".ss-item__how")).toContainText("Just say you used some");
  await expect(page.getByRole("link", { name: "Use", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Borrow", exact: true })).toHaveCount(0);
  // An old "take" link to an open-unit item still opens Use: the phone never offers the person a choice.
  await page.goto("/self-service?do=take&item=ITM-0300");
  const sheet = page.getByRole("dialog", { name: "A4 Bond Paper" });
  await expect(sheet).toContainText("Use · School Supplies");
  await expect(sheet.getByLabel("How many?")).toHaveCount(0);
  await expect(sheet.getByRole("radio")).toHaveCount(0);
  await identify(sheet, "Ana Reyes");
  await sheet.getByRole("checkbox", { name: "Yes. I hereby grant consent to the HAU-USC." }).check();
  await sheet.getByRole("button", { name: "Review and use" }).click();
  // Nothing is saved until the person has seen what will be sent and confirmed it.
  await expect(sheet.getByRole("heading", { name: "Check before you send" })).toBeFocused();
  await expect(sheet.locator(".ss-summary")).toContainText("Ana Reyes");
  await expect(sheet.locator(".ss-summary")).toContainText("21000115");
  await sheet.getByRole("button", { name: "Edit" }).click();
  await expect(sheet.getByRole("button", { name: "Review and use" })).toBeVisible();
  await sheet.getByRole("checkbox", { name: "Yes. I hereby grant consent to the HAU-USC." }).check();
  await sheet.getByRole("button", { name: "Review and use" }).click();
  await sheet.getByRole("button", { name: "Confirm use" }).click();
  const receipt = page.getByRole("dialog", { name: "Saved on this phone" });
  await expect(receipt).toContainText("Saved on this phone");
  await expect(receipt.locator(".ss-receipt__ref strong")).toHaveText(/^SS-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
  await expect(receipt.getByRole("button", { name: "Use something else" })).toBeVisible();
  await receipt.getByRole("button", { name: "Done" }).click();
  // The estimate is unchanged: a use takes nothing off the shelf.
  await page.goto("/self-service?do=get");
  await expect(page.locator(".ss-row", { hasText: "A4 Bond Paper" }).first()).toContainText("1 waiting to send");
  await expect(page.locator(".ss-row", { hasText: "A4 Bond Paper" }).first()).toContainText("8 left");
});

test("self-service fits phones, tablets and desktops, with every screen and sheet inside the viewport", async ({ page }) => {
  test.setTimeout(90_000); // 48 complete screens across six device sizes.
  await page.route("**/api/self-service/catalog", (route) => route.fulfill({ contentType: "application/json", headers: { etag: '"r3"' }, body: JSON.stringify(selfServiceCatalog) }));
  for (const viewport of [{ width: 320, height: 640 }, { width: 375, height: 667 }, { width: 412, height: 915 }, { width: 390, height: 844 }, { width: 820, height: 1180 }, { width: 1440, height: 900 }]) {
    await page.setViewportSize(viewport);
    for (const route of ["/self-service", "/self-service?do=take", "/self-service?do=get&group=equipment", "/self-service?do=item&item=ITM-0262", "/self-service?do=borrow&item=ITM-0262", "/self-service?do=return", "/self-service?do=activity", "/self-service?do=install"]) {
      await page.goto(route);
      await expect(page.locator("#main-content")).toBeVisible();
      if (route.includes("do=borrow&item=")) await expect(page.getByRole("dialog", { name: "Scissors" })).toBeVisible();
      if (route.includes("do=item&item=")) await expect(page.getByRole("heading", { level: 1, name: "Scissors" })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${route} at ${viewport.width}`).toBeTruthy();
    }
  }
  // A borrow the records say is out explains itself instead of hiding the item.
  await page.goto("/self-service?do=borrow&item=ITM-0262");
  await expect(page.getByRole("dialog", { name: "Scissors" })).toContainText("The records show none left.");
});

test("self-service closed for maintenance: every address sends people to DoL staff, keeps waiting records, and reopens", async ({ page }) => {
  let closed = false;
  await page.route("**/api/self-service/catalog", (route) => closed
    ? route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "Self-Service is under maintenance.", maintenance: true }) })
    : route.fulfill({ contentType: "application/json", headers: { etag: '"r3"' }, body: JSON.stringify(selfServiceCatalog) }));
  await page.route("**/api/self-service/sync", (route) => route.abort());
  // A use recorded before the office closed Self-Service waits on the phone.
  await page.goto("/self-service?do=use&item=ITM-0300");
  await identify(page.getByRole("dialog", { name: "A4 Bond Paper" }), "Ana Reyes");
  await page.getByRole("checkbox", { name: "Yes. I hereby grant consent to the HAU-USC." }).check();
  await page.getByRole("button", { name: "Review and use" }).click();
  await page.getByRole("button", { name: "Confirm use" }).click();
  await page.getByRole("dialog", { name: "Saved on this phone" }).getByRole("button", { name: "Done" }).click();
  closed = true;
  for (const viewport of [{ width: 320, height: 640 }, { width: 390, height: 844 }, { width: 768, height: 1024 }, { width: 1366, height: 768 }]) {
    await page.setViewportSize(viewport);
    for (const route of ["/self-service", "/self-service?do=take&item=ITM-0043", "/self-service?do=activity"]) {
      await page.goto(route);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("Self-Service is under maintenance");
      await expect(page.getByRole("heading", { name: "Ask DoL staff in person" })).toBeVisible();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(page.locator(".ss-tile")).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${route} at ${viewport.width}`).toBeTruthy();
    }
  }
  await expect(page.locator("#main-content")).toContainText("1 record is still saved on this phone");
  await expect(page.getByRole("link", { name: "See what's available to borrow" })).toHaveAttribute("href", "/lending");
  closed = false;
  await page.goto("/self-service");
  await expect(page.getByRole("heading", { name: "What do you need?" })).toBeVisible();
});

test("administration tests a closed Self-Service in its own panel: records are tests, and it stays closed everywhere else", async ({ page }) => {
  const session = { authenticated: true, id: "ACC-1", username: "owner.one", displayName: "Owner One", role: "OWNER", mustChangePassword: false, recovery: { configured: true, createdAt: null }, selfServiceReviews: 0, selfServiceClosed: true };
  await page.route("**/api/staff/session", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify(session) }));
  await page.route("**/api/staff/admin/accounts", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ accounts: [] }) }));
  await page.route("**/api/staff/admin/activity", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ events: [] }) }));
  // Like the Worker: open only to a test request (which it also checks belongs to an administrator).
  await page.route("**/api/self-service/catalog", (route) => route.request().headers()["x-self-service-test"] === "1"
    ? route.fulfill({ contentType: "application/json", headers: { etag: '"r3"' }, body: JSON.stringify(selfServiceCatalog) })
    : route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "Self-Service is under maintenance.", maintenance: true }) }));
  const sent: Array<{ test: string | undefined; body: string }> = [];
  await page.route("**/api/self-service/sync", (route) => {
    const body = route.request().postData() ?? "";
    sent.push({ test: route.request().headers()["x-self-service-test"], body });
    const id = /"v":2,"id":"([^"]+)"/.exec(body)![1];
    return route.fulfill({ contentType: "application/json", body: JSON.stringify({ revision: 4, results: [{ id, outcome: "review", message: "Test saved. It waits for staff and changes nothing." }] }) });
  });
  await page.goto("/staff/admin/self-service");
  const panel = page.frameLocator("iframe.ss-trial__frame");
  await expect(panel.getByText("Test mode.")).toBeVisible();
  await expect(panel.getByRole("heading", { name: "What do you need?" })).toBeVisible();
  await panel.locator(".ss-card", { hasText: "Bottled Water" }).first().click();
  await panel.getByRole("link", { name: "Take", exact: true }).click();
  const sheet = panel.getByRole("dialog", { name: "Bottled Water" });
  await identify(sheet, "Owner One");
  await sheet.getByRole("checkbox", { name: "Yes. I hereby grant consent to the HAU-USC." }).check();
  await sheet.getByRole("button", { name: "Review and take" }).click();
  await sheet.getByRole("button", { name: "Confirm take" }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.test).toBe("1");
  expect(sent[0]!.body).toContain('"test":true');
  await expect(panel.getByRole("link", { name: /1 needs review/ })).toBeVisible();
  // Once staff accept it, the panel learns so on its next check and no longer waits.
  const takeId = /"v":2,"id":"([^"]+)"/.exec(sent[0]!.body)![1];
  await page.route("**/api/self-service/decisions?*", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ results: [{ id: takeId, outcome: "accepted" }] }) }));
  await page.reload();
  await panel.getByRole("link", { name: /Synced/ }).click();
  await expect(panel.locator(".ss-event", { hasText: "Bottled Water" })).toContainText("Accepted by Logistics staff.");
  // Outside the panel, Self-Service is still closed, even in this browser.
  await page.goto("/self-service");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Self-Service is under maintenance");
  await expect(page.getByText("Test mode.")).toHaveCount(0);
  // Open again, Administration has no test panel.
  session.selfServiceClosed = false;
  await page.goto("/staff/admin/self-service");
  await expect(page.getByRole("heading", { name: "Administration" })).toBeVisible();
  await expect(page.locator("iframe.ss-trial__frame")).toHaveCount(0);
});

test("administration: the owner switches Self-Service after reading what it changes, and removes old personal details after seeing what is due; an administrator has no retention section", async ({ page }) => {
  const session = { authenticated: true, id: "ACC-1", username: "owner.one", displayName: "Owner One", role: "OWNER", mustChangePassword: false, recovery: { configured: true, createdAt: null }, selfServiceReviews: 2, selfServiceClosed: false };
  const reply = (body: unknown) => ({ contentType: "application/json", body: JSON.stringify(body) });
  await page.route("**/api/staff/session", (route) => route.fulfill(reply(session)));
  await page.route("**/api/staff/admin/activity", (route) => route.fulfill(reply({ events: [{ at: "2026-10-07T01:00:00.000Z", action: "SETTING_CHANGED", actor: "Owner One", details: { to: "paused" } }] })));
  await page.route("**/api/self-service/catalog", (route) => route.fulfill({ status: 503, ...reply({ maintenance: true }) }));
  let due = { loans: 2, phoneRecords: 1, photos: 3 };
  let erased = 0;
  await page.route("**/api/staff/admin/retention", (route) => {
    if (route.request().method() === "GET") return route.fulfill(reply(due));
    erased += 1;
    const batch = { ...due, more: false };
    due = { loans: 0, phoneRecords: 0, photos: 0 };
    return route.fulfill(reply(batch));
  });
  const changes: string[] = [];
  await page.route("**/api/staff/admin/self-service", (route) => {
    const { state } = route.request().postDataJSON() as { state: string };
    changes.push(state);
    session.selfServiceClosed = state === "paused";
    return route.fulfill(reply({ state }));
  });
  // Old personal details: what is due is shown first, and the removal says what it does before it runs.
  await page.goto("/staff/admin/accountability");
  const retention = page.getByRole("region", { name: "Old personal details" });
  await expect(retention.getByText("Ready to remove: 2 loans, 1 phone record and 3 photos.")).toBeVisible();
  await expect(page.locator("#activity")).toContainText("closed Self-Service for maintenance");
  await retention.getByRole("button", { name: "Remove old personal details" }).click();
  const removal = page.getByRole("dialog", { name: "Remove the names, student IDs and photos listed here?" });
  await expect(removal).toContainText("This cannot be undone");
  await removal.getByRole("button", { name: "Cancel" }).click();
  expect(erased).toBe(0);
  await retention.getByRole("button", { name: "Remove old personal details" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Remove old personal details" }).click();
  await expect(retention.getByText("Nothing is old enough to remove yet.")).toBeVisible();
  await expect(retention.getByRole("button", { name: "Remove old personal details" })).toBeDisabled();
  expect(erased).toBe(1);
  // Self-Service: the switch states its effect, and closing it says what happens to what is waiting.
  await page.getByRole("link", { name: "Self-Service", exact: true }).and(page.locator(".subnav__link")).click();
  const switcher = page.getByRole("region", { name: "Self-Service on phones" });
  await expect(switcher.getByText("Open", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Test Self-Service" })).toHaveCount(0);
  await switcher.getByRole("button", { name: "Change Self-Service on phones" }).click();
  const closing = page.getByRole("dialog", { name: "Close Self-Service for maintenance?" });
  await expect(closing).toContainText("2 records already waiting for a check stay in Self-Service.");
  await closing.getByRole("button", { name: "Cancel" }).click();
  expect(changes).toEqual([]);
  await switcher.getByRole("button", { name: "Change Self-Service on phones" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Close for maintenance" }).click();
  await expect(switcher.getByText("Closed for maintenance")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Test Self-Service" })).toBeVisible();
  await switcher.getByRole("button", { name: "Change Self-Service on phones" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Reopen Self-Service" }).click();
  await expect(switcher.getByText("Open", { exact: true })).toBeVisible();
  expect(changes).toEqual(["paused", "open"]);
  // An administrator can switch Self-Service but has no retention section (the owner alone removes details).
  session.role = "ADMIN";
  await page.reload();
  await expect(page.getByRole("heading", { name: "Administration" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Self-Service on phones" })).toBeVisible();
  await page.goto("/staff/admin/accountability");
  await expect(page.getByRole("region", { name: "Old personal details" }).getByText("Only the owner can remove them.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Remove old personal details" })).toHaveCount(0);
});

test("self-service starts light under the campus band, switches to dark, and remembers the choice on this phone", async ({ page }) => {
  await page.route("**/api/self-service/catalog", (route) => route.fulfill({ contentType: "application/json", headers: { etag: '"r3"' }, body: JSON.stringify(selfServiceCatalog) }));
  await page.goto("/self-service");
  // V1.16.11 (Earl, 2026-11-04): light by default; the campus at dusk shows faintly through the oxblood band.
  await expect(page.locator(".ss-band")).toBeVisible();
  expect(await page.locator(".ss-band").evaluate((node) => getComputedStyle(node).backgroundImage)).toContain("hau-campus-dusk");
  const toggle = page.getByRole("button", { name: "Dark theme" });
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("body")).toHaveAttribute("data-theme", "light");
  await toggle.click();
  await expect(page.locator("body")).toHaveAttribute("data-theme", "dark");
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await expect(page.locator("body")).toHaveAttribute("data-theme", "dark");
  // The band belongs to home only.
  await page.goto("/self-service?do=take");
  await expect(page.locator(".ss-band")).toHaveCount(0);
  await page.goto("/lending");
  await expect(page.locator("body")).not.toHaveAttribute("data-theme");
});

test("public routes fit every required viewport class", async ({ page }) => {
  for (const viewport of [{ width: 320, height: 700 }, { width: 375, height: 700 }, { width: 768, height: 900 }, { width: 1024, height: 900 }, { width: 1440, height: 900 }]) {
    await page.setViewportSize(viewport);
    for (const route of ["/", "/lending", "/staff", "/no-such-page"]) {
      await page.goto(route);
      await expect(page.locator("#main-content")).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${route} at ${viewport.width}`).toBeTruthy();
    }
  }
});

test("the Lending Hub keeps item names and availability readable at 200% text", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 550 });
  await page.goto("/lending");
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
  await expect(page.getByRole("search", { name: "Filter the Lending Hub" })).toHaveCSS("position", "static");
  const item = page.locator(".catalogue__row--open").filter({ hasText: "Folding Table" });
  await expect(item).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const name = (await item.locator(".catalogue__main").boundingBox())!;
  const badge = (await item.locator(".avail").boundingBox())!;
  expect(name.width).toBeGreaterThan(120);
  expect(badge.y).toBeGreaterThanOrEqual(name.y + name.height);
  await item.getByRole("button", { name: "Folding Table" }).click();
  await expect(page.getByRole("dialog", { name: "Folding Table" })).toBeVisible();
});

test("staff sign-in gives its institutional name room at 200% text", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto("/staff");
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
  await expect(page.getByRole("heading", { name: "Staff sign in" })).toBeVisible();
  const name = (await page.locator(".auth__brand > span").boundingBox())!;
  expect(name.width).toBeGreaterThan(140);
  expect(name.height).toBeLessThan(240);
});

test("the Lending Hub search shows its whole placeholder on phones", async ({ page }) => {
  for (const width of [320, 375, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/lending");
    const search = page.getByRole("searchbox", { name: "Search the Lending Hub" });
    await expect(search).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    // Room left in the text box once the placeholder is drawn in the field's own font ("Searcl" at 320 px before).
    const room = await search.evaluate((input: HTMLInputElement) => {
      const style = getComputedStyle(input);
      const context = document.createElement("canvas").getContext("2d")!;
      context.font = style.font;
      return input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - context.measureText(input.placeholder).width;
    });
    expect(room, `${width}px`).toBeGreaterThanOrEqual(0);
  }
});

test("activity: a live refresh also refreshes the older pages on screen, so an entry that stopped matching leaves", async ({ page }) => {
  const entry = (id: string, minute: number) => ({ id: `phone:${id}`, correlationId: id, at: `2026-10-01T02:${String(minute).padStart(2, "0")}:00.000Z`, source: "PHONE", type: "PHONE_RETURN",
    summary: `A phone return of 1 piece of Item ${id} was held for staff.`, actor: "Self-Service", actorId: "SELF_SERVICE", itemId: `ITM-${id}`, itemName: `Item ${id}`, unit: "piece",
    change: 0, stockChanged: false, before: null, after: null, reason: null, note: null, attention: true });
  let version = 1;
  await page.route("**/api/staff/session", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ authenticated: true, id: "ACC-1", username: "staff.one", displayName: "Staff One", role: "STAFF", mustChangePassword: false, recovery: null, selfServiceReviews: 0 }) }));
  await page.route("**/api/staff/activity?*", (route) => {
    const url = new URL(route.request().url());
    expect(url.searchParams.get("attention")).toBe("1");
    // The older page loses D once staff resolve it: it no longer needs attention.
    const body = url.searchParams.get("cursor") ? { events: version === 1 ? [entry("C", 3), entry("D", 2)] : [entry("C", 3)], nextCursor: null } : { events: [entry("A", 5), entry("B", 4)], nextCursor: "2026-10-01T02:04:00.000Z|phone:B" };
    return route.fulfill({ contentType: "application/json", headers: { etag: `"v${version}"` }, body: JSON.stringify(body) });
  });
  // On a phone the feed loads older pages as it scrolls (a desktop pages by Newer and Older, V1.16.12).
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/staff/activity?attention=1");
  // Two short rows leave the end of the feed in view, so the older page loads without a press.
  await expect(page.locator(".activity-row")).toHaveCount(4);
  version = 2;
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(page.locator(".activity-row")).toHaveCount(3);
  await expect(page.locator(".activity-row", { hasText: "Item D" })).toHaveCount(0);
  await expect(page.locator("#activity-count")).toHaveText("3 entries");
});

test("activity: the page keeps one viewport and only the feed scrolls, loading older pages as it nears the end, up to a bounded count", async ({ page }) => {
  const PAGE = 50;
  const entry = (n: number) => ({ id: `phone:E${n}`, correlationId: `E${n}`, at: new Date(Date.UTC(2026, 9, 1, 2, 0) - n * 60_000).toISOString(), source: "PHONE", type: "PHONE_RETURN",
    summary: `A phone return of 1 piece of Item ${n} was held for staff.`, actor: "Self-Service", actorId: "SELF_SERVICE", itemId: `ITM-${n}`, itemName: `Item ${n}`, unit: "piece",
    change: 0, stockChanged: false, before: null, after: null, reason: null, note: null, attention: false });
  const cursorReads: string[][] = [];
  await page.route("**/api/staff/session", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ authenticated: true, id: "ACC-1", username: "staff.one", displayName: "Staff One", role: "STAFF", mustChangePassword: false, recovery: null, selfServiceReviews: 0 }) }));
  await page.route("**/api/staff/activity*", (route) => {
    const cursor = new URL(route.request().url()).searchParams.get("cursor");
    if (cursor) cursorReads.at(-1)!.push(cursor);
    else cursorReads.push([]);
    const start = cursor ? Number(cursor) : 0;
    // 1,000 entries exist; the page must stop asking at 300.
    return route.fulfill({ contentType: "application/json", body: JSON.stringify({ events: Array.from({ length: PAGE }, (_, index) => entry(start + index)), nextCursor: String(start + PAGE) }) });
  });
  const measure = () => page.evaluate(() => {
    const feed = document.querySelector<HTMLElement>("#activity-feed")!;
    const fits = (selector: string) => { const box = document.querySelector(selector)!.getBoundingClientRect(); return box.top >= 0 && box.bottom <= window.innerHeight && box.right <= window.innerWidth; };
    const nav = document.querySelector<HTMLElement>(".app-nav");
    const feedBottom = feed.getBoundingClientRect().bottom;
    return {
      pageGrows: document.documentElement.scrollHeight - window.innerHeight,
      sideways: document.documentElement.scrollWidth - window.innerWidth,
      feedScrolls: feed.scrollHeight > feed.clientHeight + 1, feedHeight: feed.clientHeight, overflowY: getComputedStyle(feed).overflowY,
      searchReachable: fits("#activity-search"), filtersReachable: fits("#activity-filters"), sourcesReachable: fits("#activity-sources"),
      // On a phone the bottom bar sits below the feed, never over it.
      underBar: nav && getComputedStyle(nav).position === "fixed" ? feedBottom > nav.getBoundingClientRect().top + 1 : false,
      rows: document.querySelectorAll(".activity-row").length
    };
  });
  for (const viewport of [{ width: 320, height: 640 }, { width: 390, height: 844 }, { width: 820, height: 1100 }, { width: 1440, height: 900 }]) {
    cursorReads.length = 0;
    await page.setViewportSize(viewport);
    await page.goto("/staff/activity");
    // A desktop reads the feed 25 at a time with Newer and Older (V1.16.12); the page still keeps one viewport.
    const desk = viewport.width >= 768;
    await expect(page.locator(".activity-row")).toHaveCount(desk ? 25 : PAGE);
    const first = await measure();
    expect(first.pageGrows, `the page does not grow with history at ${viewport.width}`).toBeLessThanOrEqual(1);
    expect(first.sideways, `no sideways scroll at ${viewport.width}`).toBeLessThanOrEqual(0);
    expect(first.overflowY).toBe("auto");
    expect(first.feedHeight, `the feed has room at ${viewport.width}`).toBeGreaterThan(200);
    expect(first.underBar).toBe(false);
    if (desk) {
      await expect(page.getByRole("navigation", { name: "Activity pages" })).toBeVisible();
      expect(cursorReads.at(-1), "a desktop reads no older batch until Older asks for it").toEqual([]);
      continue;
    }
    expect(first.feedScrolls, `the feed scrolls on its own at ${viewport.width}`).toBe(true);
    // Scroll the feed to its end: the next page loads without pressing anything, the page itself never moves.
    for (let step = 0; step < 12; step += 1) {
      const rows = await page.locator(".activity-row").count();
      if (rows >= 300) break;
      await page.locator("#activity-feed").evaluate((feed) => { feed.scrollTop = feed.scrollHeight; });
      await expect.poll(() => page.locator(".activity-row").count(), { message: `older page ${step + 1} loads at ${viewport.width}` }).toBeGreaterThan(rows);
    }
    await expect(page.locator(".activity-row")).toHaveCount(300);
    await expect(page.locator("#activity-end")).toContainText("Showing the newest 300 entries");
    await expect(page.locator("#activity-older")).toBeHidden();
    await page.locator("#activity-feed").evaluate((feed) => { feed.scrollTop = feed.scrollHeight; });
    await page.waitForTimeout(150);
    // Live refresh rereads the displayed pages; every read must stop at the same cap.
    await expect.poll(() => cursorReads.at(-1)).toEqual(["50", "100", "150", "200", "250"]);
    for (const read of cursorReads) expect(read, "no request past the cap").toEqual(["50", "100", "150", "200", "250"]);
    const last = await measure();
    expect(last.pageGrows).toBeLessThanOrEqual(1);
    expect(last.rows).toBe(300);
    // Search, source tabs and filters stay in view however far the feed has scrolled.
    expect(last.searchReachable && last.filtersReachable && last.sourcesReachable, `controls stay reachable at ${viewport.width}`).toBe(true);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  }
});

test("activity: a short window, such as a phone on its side, lets the page scroll as before instead of squeezing the feed", async ({ page }) => {
  const entry = (n: number) => ({ id: `phone:S${n}`, correlationId: `S${n}`, at: new Date(Date.UTC(2026, 9, 1, 2, 0) - n * 60_000).toISOString(), source: "PHONE", type: "PHONE_RETURN",
    summary: `A phone return of 1 piece of Item ${n} was held for staff.`, actor: "Self-Service", actorId: "SELF_SERVICE", itemId: `ITM-${n}`, itemName: `Item ${n}`, unit: "piece",
    change: 0, stockChanged: false, before: null, after: null, reason: null, note: null, attention: false });
  await page.route("**/api/staff/session", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ authenticated: true, id: "ACC-1", username: "staff.one", displayName: "Staff One", role: "STAFF", mustChangePassword: false, recovery: null, selfServiceReviews: 0 }) }));
  await page.route("**/api/staff/activity*", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ events: Array.from({ length: 12 }, (_, index) => entry(index)), nextCursor: null }) }));
  await page.setViewportSize({ width: 740, height: 360 });
  await page.goto("/staff/activity");
  await expect(page.locator(".activity-row")).toHaveCount(12);
  const layout = await page.evaluate(() => ({ feedOverflow: getComputedStyle(document.querySelector("#activity-feed")!).overflowY, grows: document.documentElement.scrollHeight > window.innerHeight, feedHeight: document.querySelector<HTMLElement>("#activity-feed")!.clientHeight }));
  expect(layout.feedOverflow).toBe("visible");
  expect(layout.grows).toBe(true);
  expect(layout.feedHeight).toBeGreaterThan(300);
  await page.locator(".activity-row").last().scrollIntoViewIfNeeded();
  await expect(page.locator(".activity-row").last()).toBeInViewport();
});

test("activity: on a phone the freshness line stays out of the way until the list stops updating", async ({ page }) => {
  let online = true;
  await page.route("**/api/staff/session", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ authenticated: true, id: "ACC-1", username: "staff.one", displayName: "Staff One", role: "STAFF", mustChangePassword: false, recovery: null, selfServiceReviews: 0 }) }));
  await page.route("**/api/staff/activity*", (route) => online ? route.fulfill({ contentType: "application/json", headers: { etag: '"a"' }, body: JSON.stringify({ events: [], nextCursor: null }) }) : route.abort("connectionrefused"));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/staff/activity");
  await expect(page.getByText("No activity yet")).toBeVisible();
  await expect(page.locator("#live-status")).toBeHidden();
  online = false;
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(page.locator("#live-status")).toBeVisible();
  await expect(page.locator("#live-status")).toHaveText("Offline, retrying");
  // The title and the export button still share one line, and the page does not scroll sideways.
  const [title, exportButton] = await Promise.all([page.getByRole("heading", { name: "Activity", level: 1 }).boundingBox(), page.getByRole("button", { name: "Export CSV" }).boundingBox()]);
  expect(Math.abs((title!.y + title!.height / 2) - (exportButton!.y + exportButton!.height / 2))).toBeLessThan(24);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("activity: without scroll observation the button still loads older entries, and the feed is a focusable region", async ({ page }) => {
  await page.addInitScript(() => { delete (window as { IntersectionObserver?: unknown }).IntersectionObserver; });
  const entry = (n: number) => ({ id: `phone:K${n}`, correlationId: `K${n}`, at: new Date(Date.UTC(2026, 9, 1, 2, 0) - n * 60_000).toISOString(), source: "PHONE", type: "PHONE_RETURN",
    summary: `A phone return of 1 piece of Item ${n} was held for staff.`, actor: "Self-Service", actorId: "SELF_SERVICE", itemId: `ITM-${n}`, itemName: `Item ${n}`, unit: "piece",
    change: 0, stockChanged: false, before: null, after: null, reason: null, note: null, attention: false });
  await page.route("**/api/staff/session", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ authenticated: true, id: "ACC-1", username: "staff.one", displayName: "Staff One", role: "STAFF", mustChangePassword: false, recovery: null, selfServiceReviews: 0 }) }));
  await page.route("**/api/staff/activity*", (route) => {
    const cursor = new URL(route.request().url()).searchParams.get("cursor");
    const events = cursor ? [entry(3), entry(4)] : [entry(1), entry(2)];
    return route.fulfill({ contentType: "application/json", body: JSON.stringify({ events, nextCursor: cursor ? null : "2" }) });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/staff/activity");
  await expect(page.locator(".activity-row")).toHaveCount(2);
  await page.getByRole("button", { name: "Load older" }).click();
  await expect(page.locator(".activity-row")).toHaveCount(4);
  await expect(page.locator("#activity-end")).toHaveText("That is the beginning of the records.");
  const feed = page.getByRole("region", { name: "Activity feed" });
  await feed.focus();
  await expect(feed).toBeFocused();
});

/* Public item photos (docs/specs/accepted/2026-10-03-public-item-photos-amendment.md): thumbnails in both lists and the Self-Service sheet. */
const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const thumbsServed = async (page: import("@playwright/test").Page) => {
  await page.route("**/api/public/media/*/{thumb,detail}?v=2*", (route) => route.fulfill({ contentType: "image/png", headers: { "cache-control": "public, max-age=3600" }, body: PIXEL }));
};
const nameLeft = (page: import("@playwright/test").Page, selector: string) => page.locator(selector).evaluateAll((nodes) => nodes.map((node) => Math.round(node.getBoundingClientRect().left)));

test("a failed public photo reveals the bundled icon without changing its frame", async ({ page }) => {
  await page.route("**/api/public/catalog", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ ...catalog, items: catalog.items.map((item) => ({ ...item, photo: "00000000-0000-4000-8000-000000000000" })) }) }));
  await page.route("**/api/public/media/*/{thumb,detail}?v=2*", (route) => route.abort());
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/lending");
  await expect(page.locator(".item-thumb").first()).toBeVisible();
  await expect(page.locator(".item-thumb img")).toHaveCount(0);
  await expect(page.locator(".item-thumb .item-icon").first()).toBeVisible();
  const frame = await page.locator(".item-thumb").first().boundingBox();
  expect(frame?.width).toBe(48); expect(frame?.height).toBe(48);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("the Lending Hub shows an item's photo, keeps names aligned with and without one, and fits a 320 px phone", async ({ page }) => {
  await thumbsServed(page);
  const photos = { ...catalog, items: catalog.items.map((item, index) => ({ ...item, photo: index === 1 ? null : `00000000-0000-4000-8000-00000000000${index}` })) };
  await page.route("**/api/public/catalog", (route) => route.fulfill({ contentType: "application/json", headers: { etag: '"r2"' }, body: JSON.stringify(photos) }));
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/lending");
    await expect(page.locator(".catalogue--photos .item-thumb [data-item-photo]")).toHaveCount(2);
    await expect(page.locator(".item-thumb").first()).toBeVisible();
    expect(new Set(await nameLeft(page, ".catalogue__name")).size, `names line up at ${width}`).toBe(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `no sideways scroll at ${width}`).toBeTruthy();
  }
  // Without photos every item still has its bundled system icon and the same reserved frame.
  await page.route("**/api/public/catalog", (route) => route.fulfill({ contentType: "application/json", headers: { etag: '"r3"' }, body: JSON.stringify(catalog) }));
  await page.goto("/lending");
  await expect(page.locator(".catalogue__row").first()).toBeVisible();
  await expect(page.locator(".item-thumb .item-icon")).toHaveCount(catalog.items.length);
  await expect(page.locator(".item-thumb [data-item-photo]")).toHaveCount(0);
  await expect(page.locator(".catalogue--photos").first()).toBeVisible();
});

test("self-service shows an item's photo in the list and on its page, and the home screen's campus picture stays off the other screens", async ({ page }) => {
  await thumbsServed(page);
  const withPhotos = { ...selfServiceCatalog, items: selfServiceCatalog.items.map((item, index) => ({ ...item, photo: index === 1 ? null : `00000000-0000-4000-8000-00000000000${index}` })) };
  await page.route("**/api/self-service/catalog", (route) => route.fulfill({ contentType: "application/json", headers: { etag: '"r4"' }, body: JSON.stringify(withPhotos) }));
  for (const width of [320, 390, 820]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/self-service?do=get");
    await expect(page.locator(".ss-list--photos .item-thumb [data-item-photo]")).toHaveCount(2);
    expect(new Set(await nameLeft(page, ".ss-row__name")).size, `names line up at ${width}`).toBe(1);
    // The decorative campus band belongs to the home screen only.
    await expect(page.locator(".ss-band"), `campus band absent at ${width}`).toHaveCount(0);
    await page.goto("/self-service?do=item&item=ITM-0043");
    await expect(page.getByRole("heading", { level: 1, name: "Bottled Water" })).toBeVisible();
    await expect(page.locator(".ss-item__visual")).toBeVisible();
    await expect(page.locator(".ss-item__visual")).toHaveCSS("display", "grid");
    // V1.16.11: the picture fills the column.
    const [frame, column] = await Promise.all([page.locator(".ss-item__visual").boundingBox(), page.locator(".ss-item__facts").boundingBox()]);
    expect(Math.abs(frame!.width - column!.width), `picture fills the column at ${width}`).toBeLessThan(1);
    await expect(page.locator(".ss-band")).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `no sideways scroll at ${width}`).toBeTruthy();
    // An item without a photo shows the icon in the same frame.
    await page.goto("/self-service?do=item&item=ITM-0262");
    await expect(page.getByRole("heading", { level: 1, name: "Scissors" })).toBeVisible();
    await expect(page.locator(".ss-item__visual .item-icon")).toBeVisible();
    await expect(page.locator(".ss-item__visual img")).toHaveCount(0);
  }
});

test("service homepage fits a short phone and a desktop without clipping links", async ({ page }) => {
  for (const viewport of [{ width: 390, height: 560 }, { width: 1440, height: 900 }]) {
    await page.setViewportSize(viewport);
    await page.goto("/");
    await expect(page.locator(".hero__services")).toBeVisible();
    const layout = await page.evaluate(() => ({ width: document.documentElement.scrollWidth, viewport: innerWidth, links: [...document.querySelectorAll<HTMLAnchorElement>(".hero__services a")].map((link) => ({ width: link.getBoundingClientRect().width, right: link.getBoundingClientRect().right })) }));
    expect(layout.width).toBeLessThanOrEqual(layout.viewport);
    expect(layout.links).toHaveLength(3);
    for (const link of layout.links) { expect(link.width).toBeGreaterThan(200); expect(link.right).toBeLessThanOrEqual(layout.viewport); }
    await page.screenshot({ path: `test-results/browser/home-${viewport.width}.png`, fullPage: true });
  }
});

test("staff pictures take their own background, and a cleaned picture stands on a pedestal (LH-IP02-S03)", async ({ page }) => {
  const photo = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
  const item = (id: string, name: string, photoId: string) => ({ id, name, aliases: null, category: "OFFICE SUPPLIES", itemType: "Consumable", unit: "piece", status: "ACTIVE", needsReview: false,
    lendingAudience: "NOT_AVAILABLE_FOR_LENDING", onHand: 4, reorderThreshold: 0, locationId: null, legacyLocation: null, openReports: 0, listed: false, stockArea: "Inventory", expiresOn: null,
    lastCountedAt: null, reorderStatus: null, onLoan: 0, consumptionMode: "WHOLE_UNIT", openUnits: 0, openCondition: null, photoId, visualType: null, iconKey: null, updatedAt: "2026-10-03T00:00:00.000Z", model: null, serialNumber: null });
  // Drawn pictures: a projector shot against a pale-blue wall, a cleaned picture flattened onto the stone, a busy shelf, and a stapler
  // photographed on a desk of nearly the stone's shade but lit unevenly, as a real photo is.
  const svg = (inner: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160" viewBox="0 0 160 160">${inner}</svg>`;
  const pictures: Record<string, string> = {
    [photo(1)]: svg('<rect width="160" height="160" fill="#dfe8f1"/><rect x="40" y="60" width="80" height="44" rx="8" fill="#2d2f33"/>'),
    [photo(2)]: svg('<rect width="160" height="160" fill="#e8e3dd"/><rect x="50" y="50" width="60" height="50" rx="10" fill="#c8302b"/>'),
    [photo(3)]: svg('<rect width="160" height="160" fill="#20623b"/><rect width="80" height="160" fill="#f2c94c"/><rect y="80" width="160" height="80" fill="#5b2a86"/>'),
    [photo(4)]: svg('<defs><linearGradient id="g"><stop offset="0" stop-color="#f0ebe5"/><stop offset="1" stop-color="#e0dbd5"/></linearGradient></defs><rect width="160" height="160" fill="url(#g)"/><rect x="50" y="60" width="60" height="30" rx="6" fill="#3b3f46"/>')
  };
  await page.route("**/api/staff/session", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ authenticated: true, id: "ACC-1", username: "staff.one", displayName: "Staff One", role: "STAFF", access: "DoL", hub: true, mustChangePassword: false, recovery: null, selfServiceReviews: 0, selfServiceClosed: false, directory: null }) }));
  await page.route("**/api/staff/inventory", (route) => route.fulfill({ contentType: "application/json", headers: { etag: '"r1"' }, body: JSON.stringify({ revision: 1,
    items: [item("ITM-0001", "Projector", photo(1)), item("ITM-0002", "First aid kit", photo(2)), item("ITM-0003", "Shelf of supplies", photo(3)), item("ITM-0004", "Stapler", photo(4))], categories: ["OFFICE SUPPLIES"], locations: [], units: ["piece"] }) }));
  await page.route("**/api/staff/media/*/thumb*", (route) => {
    const id = new URL(route.request().url()).pathname.split("/").at(-2)!;
    return route.fulfill({ contentType: "image/svg+xml", body: pictures[id] ?? svg("") });
  });
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto("/staff/items");
  const frame = (n: number) => page.locator(`img[data-photo="${photo(n)}"]`).first().locator("..");
  // A plain wall: the frame takes its colour.
  await expect(frame(1)).toHaveClass(/photo-matched/);
  expect(await frame(1).evaluate((element) => element.style.getPropertyValue("--photo-bg"))).toBe("rgb(223 232 241)");
  await expect(frame(1)).not.toHaveClass(/photo-pedestal/);
  // A cleaned picture (flattened onto the stone) stands on its plinth.
  await expect(frame(2)).toHaveClass(/photo-pedestal/);
  // A busy edge keeps the neutral frame.
  await expect(frame(3)).toHaveClass(/item-visual--loaded/);
  await expect(frame(3)).not.toHaveClass(/photo-matched/);
  // An original photo on a stone-coloured desk takes its colour but does not stand on a pedestal: only a cleaned picture does.
  await expect(frame(4)).toHaveClass(/photo-matched/);
  await expect(frame(4)).not.toHaveClass(/photo-pedestal/);
  // Every thumbnail keeps its place in its row, the cleaned one too (removing a background once moved it onto the item's name, V1.16.2),
  // and a matched frame keeps a visible edge however pale it is.
  await expect(frame(2)).toHaveCSS("position", "absolute");
  const left = await Promise.all([1, 2, 3, 4].map(async (n) => (await frame(n).boundingBox())!.x));
  for (const x of left) expect(Math.abs(x - left[0]!)).toBeLessThan(1);
  const heights = await page.locator("tr[data-key]").evaluateAll((rows) => rows.map((row) => Math.round(row.getBoundingClientRect().height)));
  expect(new Set(heights).size).toBe(1);
  expect(await frame(1).evaluate((element) => getComputedStyle(element).boxShadow)).not.toBe("none");
  await page.locator("table").first().screenshot({ path: "test-results/browser/item-thumbnails.png" });
});

test("phones: Items rows keep picture, name, quantity and status; an item sheet keeps its close button, a clear pedestal and one picture menu (LH-IP02-S04)", async ({ page }) => {
  const photo = "00000000-0000-4000-8000-0000000000c1";
  const base = { aliases: null, category: "OFFICE SUPPLIES", unit: "box", status: "ACTIVE", needsReview: false, lendingAudience: "INDIVIDUAL", reorderThreshold: 0, legacyLocation: null, openReports: 0, listed: true,
    stockArea: "Inventory", expiresOn: null, lastCountedAt: "2026-10-03T00:00:00.000Z", reorderStatus: null, onLoan: 0, consumptionMode: "WHOLE_UNIT", openUnits: 0, openCondition: null, visualType: null, iconKey: null, updatedAt: "2026-10-03T00:00:00.000Z", model: null, serialNumber: null };
  const clips = { ...base, id: "ITM-0473", name: "33mm Paper Clips (Assorted)", itemType: "Consumable", onHand: 2, locationId: "LOC-2", photoId: photo, consumptionMode: "GRADUAL", openUnits: 1, openCondition: "PLENTY" };
  const calc = { ...base, id: "ITM-0463", name: "8-Digit Calculator", itemType: "Loanable", unit: "piece", onHand: 4, locationId: "LOC-2", photoId: null };
  const svg = (inner: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160" viewBox="0 0 160 160">${inner}</svg>`;
  const detailOf = (item: typeof clips | typeof calc, extra: Record<string, unknown>) => ({ item: { ...item, notes: null, listingGaps: [], photoCleanup: { cleanable: true, canEnable: false, cleanupReason: "" }, location: null, legacyReportedAvailable: null,
    migratedOnHand: 0, migrationDelta: null, legacySourceSheet: null, legacySourceRow: null, verificationNote: null, importedFrom: null, ...extra }, movements: [], loans: [], openUnits: [], reports: [], events: [], usesRecorded: 0, unitsEmptied: 0 });
  await page.route("**/api/staff/session", (route) => route.fulfill({ json: { authenticated: true, id: "ACC-1", username: "owner.one", displayName: "Owner One", role: "OWNER", access: "OWNER", hub: true, mustChangePassword: false, recovery: null, selfServiceReviews: 0, selfServiceClosed: false, directory: null } }));
  await page.route("**/api/staff/inventory", (route) => route.fulfill({ headers: { etag: '"r1"' }, json: { revision: 1, items: [calc, clips], categories: ["OFFICE SUPPLIES"],
    locations: [{ id: "LOC-1", name: "Cabinet 1", parentId: null, active: true }, { id: "LOC-2", name: "Row 2", parentId: "LOC-1", active: true }], units: ["box", "piece"] } }));
  await page.route("**/api/staff/media/*/thumb*", (route) => route.fulfill({ contentType: "image/svg+xml", body: svg('<rect width="160" height="160" fill="#e8e3dd"/><rect x="60" y="40" width="40" height="80" rx="4" fill="#4b2a86"/>') }));
  await page.route(`**/api/staff/media/${photo}/cutout*`, (route) => route.fulfill({ contentType: "image/svg+xml", body: svg('<rect x="60" y="40" width="40" height="80" rx="4" fill="#4b2a86"/>') }));
  await page.route("**/api/staff/items/ITM-0473", (route) => route.fulfill({ json: detailOf(clips, { photo: { id: photo, width: 160, height: 160, cutout: true, cutoutThumb: true, cleanable: true } }) }));
  await page.route("**/api/staff/items/ITM-0463", (route) => route.fulfill({ json: detailOf(calc, { photo: null }) }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/staff/items");
  await expect(page.locator("tr[data-key=ITM-0473]")).toBeVisible();
  await page.waitForTimeout(400);
  await page.screenshot({ path: "test-results/browser/phone-items.png" });
  // A row is picture, name with its reference and quantity, then one status on its own line under the name (LH-UI-88 S2,
  // replacing LH-IP02-S04's status beside the name, which squeezed the name on phones): still one compact block.
  for (const key of ["ITM-0463", "ITM-0473"]) {
    const row = page.locator(`tr[data-key=${key}]`);
    expect((await row.boundingBox())!.height).toBeLessThan(120);
    const name = (await row.locator(".row-link").boundingBox())!;
    const status = (await row.locator(".col-status").boundingBox())!;
    expect(status.y).toBeGreaterThan(name.y + name.height);
    expect(Math.abs(status.x - (await row.locator("td.col-item").boundingBox())!.x)).toBeLessThan(2);
  }
  await expect(page.locator("tr[data-key=ITM-0473] .cell-place")).toBeHidden();
  // Select mode keeps each row's two lines: the checkbox sits beside the name, not under it.
  await page.getByRole("button", { name: "Select" }).click();
  // Rows skip layout until the browser's next frame finds them on screen (V1.16.12), so read the settled frame.
  const beside = async () => {
    const box = (await page.locator("tr[data-key=ITM-0463] .col-select").boundingBox())!;
    const name = (await page.locator("tr[data-key=ITM-0463] .row-link").boundingBox())!;
    return box.y < name.y + name.height && box.x + box.width <= name.x;
  };
  await expect.poll(beside).toBe(true);
  await page.getByRole("button", { name: "Select" }).click();

  // The cut-out's sheet: the close button keeps its corner beside a long title, and the pedestal's note is a badge that leaves the item clear.
  await page.locator("tr[data-key=ITM-0473] .row-link").click();
  const sheet = page.getByRole("dialog", { name: "33mm Paper Clips (Assorted)" });
  await expect(sheet.getByRole("heading", { name: "33mm Paper Clips (Assorted)" })).toBeVisible();
  await page.waitForTimeout(500);
  const title = (await sheet.getByRole("heading", { name: "33mm Paper Clips (Assorted)" }).boundingBox())!;
  const close = (await sheet.getByRole("button", { name: "Close" }).first().boundingBox())!;
  expect(close.y).toBeLessThan(title.y + title.height);
  expect(close.x + close.width).toBeGreaterThan(330);
  // Since V1.16.8 the pedestal shows no "Background removed" note (Earl: no need to show it); the picture says so on its own.
  await expect(sheet.locator(".pedestal__item")).toBeVisible();
  await expect(sheet.getByText("Background removed", { exact: true })).toHaveCount(0);
  await page.waitForTimeout(500);
  await page.screenshot({ path: "test-results/browser/phone-item-sheet.png" });
  // Reopen as soon as the dialog leaves the top layer. The browser dispatches the old close event asynchronously.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await sheet.getByRole("button", { name: "Close" }).first().evaluate((button) => {
    (button as HTMLButtonElement).click();
    document.querySelector<HTMLButtonElement>("tr[data-key=ITM-0463] .row-link")!.click();
  });
  await page.emulateMedia({ reducedMotion: "no-preference" });

  // An item without a photo: its icon opens one menu (add a photo, or choose the icon); there is no separate Take photo.
  const calcSheet = page.getByRole("dialog", { name: "8-Digit Calculator" });
  const tile = calcSheet.getByRole("button", { name: /^Add photo or choose an icon/ });
  await expect(tile).toBeVisible();
  await expect(page).toHaveURL(/\?item=ITM-0463$/);
  await expect(calcSheet.getByRole("button", { name: "Take photo" })).toHaveCount(0);
  await page.waitForTimeout(400);
  await page.screenshot({ path: "test-results/browser/phone-item-empty.png" });
  await tile.click();
  await expect(calcSheet.getByRole("menuitem", { name: "Add photo" })).toBeVisible();
  // On a phone the picture's menu is an action sheet along the bottom, wherever the picture sits.
  const menuBox = (await calcSheet.locator(".photo-menu").boundingBox())!;
  expect(Math.round(menuBox.y + menuBox.height)).toBeGreaterThanOrEqual(840);
  expect(Math.round(menuBox.width)).toBe(390);
  await page.screenshot({ path: "test-results/browser/phone-item-empty-menu.png" });
  await calcSheet.getByRole("menuitem", { name: "Choose icon" }).click();
  // The menu closes as its choice opens the picture sheet.
  await expect(calcSheet.locator(".photo-menu")).toBeHidden();
  const picture = page.getByRole("dialog", { name: "Item picture" });
  await expect(picture.getByRole("button", { name: "Choose another icon" })).toBeVisible();
  await page.screenshot({ path: "test-results/browser/phone-item-picture.png" });
  // Review & edit no longer carries the picture controls.
  await expect(calcSheet.locator("form #item-visual-control")).toHaveCount(0);
  await picture.getByRole("button", { name: "Close" }).first().click();
  await expect(picture).toBeHidden();

  // Swipe down on the sheet's header to dismiss it: a tap does nothing, a short drag settles back, a long one closes the sheet.
  const header = calcSheet.locator(".sheet__header").first();
  const at = (await header.locator("h2").boundingBox())!;
  await page.mouse.click(at.x + 20, at.y + 10);
  await page.waitForTimeout(300);
  await expect(calcSheet).toBeVisible();
  await page.mouse.move(at.x + 20, at.y + 10);
  await page.mouse.down();
  await page.mouse.move(at.x + 20, at.y + 40, { steps: 4 });
  await page.mouse.up();
  await expect(calcSheet).toBeVisible();
  await expect.poll(() => calcSheet.evaluate((element) => (element as HTMLElement).style.transform)).toBe("");
  await page.mouse.move(at.x + 20, at.y + 10);
  await page.mouse.down();
  await page.mouse.move(at.x + 20, at.y + 320, { steps: 8 });
  await page.mouse.up();
  await expect(calcSheet).toBeHidden();
  await expect(page).toHaveURL(/\/staff\/items$/);
});

test("the public Lending Hub frames its pictures too, and a cleaned one stands on a pedestal (Earl, 2026-10-24)", async ({ page }) => {
  const photo = "00000000-0000-4000-8000-0000000000d1";
  const items = [{ id: "ITM-0464", name: "2-Liner Scientific Calculator", category: "SCHOOL SUPPLIES", unit: "piece", available: 1, audience: "STUDENTS_AND_USC_STAFF", photo }];
  await page.route("**/api/public/catalog", (route) => route.fulfill({ headers: { etag: '"r1"' }, json: { revision: 1, categories: ["SCHOOL SUPPLIES"], items } }));
  await page.route("**/api/public/media/*/thumb*", (route) => route.fulfill({ contentType: "image/svg+xml",
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160" viewBox="0 0 160 160"><rect width="160" height="160" fill="#e8e3dd"/><rect x="58" y="30" width="44" height="90" rx="6" fill="#3b3f46"/></svg>' }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/lending");
  const frame = page.locator(`img[data-photo="${photo}"]`).first().locator("..");
  await expect(frame).toHaveClass(/photo-pedestal/);
  await expect(frame).toHaveCSS("position", "absolute");
});
