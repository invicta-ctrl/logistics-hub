import { expect, test, type Page } from "@playwright/test";
import { attachPhoto, identify } from "../self-service-browser";

/*
 * V1.9 Self-Service 2.0: browse by group, the item's page, who you are, the check before sending, the receipt's
 * reference, My activity, the shared help tip, and a catalog of 600 items. The server is faked; nothing is sent
 * (sync is refused), so every record waits on the phone, which is what the receipt and My activity then show.
 */

const catalog = (items: unknown[]) => ({ revision: 7, items, places: [] });
const small = [
  { id: "ITM-0001", name: "Folding Table", aliases: "Mesa", category: "EQUIPMENT", unit: "piece", area: "Inventory", action: "BORROW", available: 4, location: "Office › Storage › Shelf B", locationId: null, audience: "STUDENTS_AND_USC_STAFF" },
  { id: "ITM-0002", name: "Bottled Water", aliases: null, category: "PANTRY", unit: "piece", area: "Pantry", action: "TAKE", available: 18, location: "Pantry shelf", locationId: null, audience: null },
  { id: "ITM-0003", name: "A4 Bond Paper", aliases: null, category: "SCHOOL SUPPLIES", unit: "ream", area: "Inventory", action: "USE", available: 8, location: "Office cabinet", locationId: null, audience: null }
];
const many = Array.from({ length: 600 }, (_, index) => ({
  id: `ITM-${String(index + 1).padStart(4, "0")}`, name: `${index % 3 === 0 ? "Chair" : index % 3 === 1 ? "Marker" : "Biscuit"} ${index + 1}`, aliases: null, category: index % 3 === 0 ? "FURNITURE" : index % 3 === 1 ? "SCHOOL SUPPLIES" : "PANTRY",
  unit: "piece", area: index % 3 === 2 ? "Pantry" : "Inventory", action: index % 3 === 0 ? "BORROW" : "TAKE", available: 10, location: null, locationId: null, audience: index % 3 === 0 ? "STUDENTS_AND_USC_STAFF" : null
}));

async function serve(page: Page, items: unknown[]) {
  await page.route("**/api/self-service/catalog", (route) => route.fulfill({ contentType: "application/json", headers: { etag: '"r7"' }, body: JSON.stringify(catalog(items)) }));
  await page.route("**/api/self-service/sync", (route) => route.abort());
}

const noSideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test("home leads with search, then a few items from each group, and the rest are one tap away", async ({ page }) => {
  await serve(page, small);
  for (const width of [320, 390, 820]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/self-service");
    await expect(page.getByRole("heading", { name: "What do you need?" })).toBeVisible();
    await expect(page.getByRole("searchbox", { name: "Search everything" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 2 })).toContainText(["Equipment", "Supplies", "Pantry"]);
    await expect(page.getByRole("link", { name: /^Return/ })).toBeVisible();
    await expect(page.getByRole("link", { name: /^My activity/ })).toBeVisible();
    // Each card says only the name, how many, and how it is used and where.
    const table = page.locator(".ss-card", { hasText: "Folding Table" });
    await expect(table).toContainText("4 available");
    await expect(table).toContainText("Borrow · Storage › Shelf B");
    expect(await noSideways(page), `no sideways scroll at ${width}`).toBe(0);
  }
  // Three items: no group has more than a preview, so no "See all".
  await expect(page.getByRole("link", { name: /See all/ })).toHaveCount(0);
  // Search replaces the groups while something is typed, and finds by another name.
  await page.getByRole("searchbox", { name: "Search everything" }).fill("mesa");
  await expect(page.locator(".ss-results .ss-row")).toHaveCount(1);
  await expect(page.locator(".ss-groups")).toBeHidden();
  await page.getByRole("searchbox", { name: "Search everything" }).fill("zzz");
  await expect(page.locator(".ss-results")).toContainText("Nothing matches");
  await page.getByRole("searchbox", { name: "Search everything" }).fill("");
  await expect(page.locator(".ss-groups")).toBeVisible();
});

test("Self-Service Back restores keyboard focus to the home question", async ({ page }) => {
  await serve(page, small);
  await page.goto("/self-service");
  await page.getByRole("link", { name: /^Borrow/ }).press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "Equipment" })).toBeFocused();
  await page.getByRole("button", { name: "Back" }).press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "What do you need?" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("searchbox", { name: "Search everything" })).toBeFocused();
});

test("a catalog of 600 items draws the same small home, and a group opens as a light list", async ({ page }) => {
  await serve(page, many);
  await page.goto("/self-service");
  await expect(page.getByRole("heading", { name: "Equipment" })).toBeVisible();
  // Four per group, three groups: the page does not grow with the catalog.
  await expect(page.locator(".ss-card")).toHaveCount(12);
  await expect(page.getByRole("link", { name: "See all 200 in Equipment" })).toBeVisible();
  await page.getByRole("link", { name: "See all 200 in Equipment" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Equipment" })).toBeVisible();
  // V1.16.12: a desktop reads a group 25 at a time, with numbered pages.
  await expect(page.locator(".ss-row")).toHaveCount(25);
  await expect(page.locator("nav.pager .pager__range")).toHaveText(/1–25 of 200/);
  // Read it in one step from whatever row is there now: the list can redraw between finding a row and asking it.
  await expect.poll(() => page.evaluate(() => { const row = document.querySelector(".ss-list--photos li"); return row ? getComputedStyle(row).contentVisibility : null; })).toBe("auto");
  // The group's chips move between groups without leaving the list.
  await page.getByRole("link", { name: "Pantry", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Pantry" })).toBeFocused();
  await expect(page.locator(".ss-row")).toHaveCount(25);
  await expect(page.locator("nav.pager .pager__range")).toHaveText(/1–25 of 200/);
  await page.getByRole("link", { name: "All", exact: true }).click();
  await expect(page.locator(".ss-row")).toHaveCount(25);
  await expect(page.locator("nav.pager .pager__range")).toHaveText(/1–25 of 600/);
  // Finding one among 600 is immediate.
  await page.getByRole("searchbox", { name: "Search" }).fill("chair 301");
  await expect(page.locator(".ss-row")).toHaveCount(1);
  const timing = await page.evaluate(async () => {
    const input = document.querySelector<HTMLInputElement>("[data-search]")!;
    const start = performance.now();
    input.value = "marker";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
    return performance.now() - start;
  });
  expect(timing).toBeLessThan(750);
});

test("a first borrow: the item's page, who you are, a photo, the check, then a receipt with a reference and what is on loan", async ({ page }) => {
  await serve(page, small);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/self-service");
  await page.locator(".ss-card", { hasText: "Folding Table" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Folding Table" })).toBeVisible();
  await expect(page.locator(".ss-item__how")).toContainText("bring it back");
  await expect(page.locator(".ss-where")).toContainText("Office › Storage › Shelf B");
  await expect(page.getByRole("link", { name: "Take", exact: true })).toHaveCount(0);
  await page.getByRole("link", { name: "Borrow", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Folding Table" });
  // Nobody is remembered yet: the fields show, and remembering is a visible choice.
  await expect(sheet.getByLabel("Remember me on this phone")).toBeChecked();
  // The first problem is said in words and the field to fix it is focused. Nothing is sent or saved.
  // Consent is given once, first, so each problem below is the form's own (consent is checked last).
  await sheet.getByRole("checkbox", { name: "Yes. I hereby grant consent to the HAU-USC." }).check();
  await sheet.getByRole("button", { name: "Review and borrow" }).click();
  await expect(sheet.getByRole("alert")).toContainText("Please enter your full name.");
  await expect(sheet.getByLabel("Your full name")).toBeFocused();
  await sheet.getByLabel("Your full name").fill("Maria");
  await sheet.getByRole("button", { name: "Review and borrow" }).click();
  await expect(sheet.getByRole("alert")).toContainText("first and last");
  await sheet.getByLabel("Your full name").fill("Maria Santos");
  await sheet.getByRole("button", { name: "Review and borrow" }).click();
  await expect(sheet.getByRole("alert")).toContainText("Enter the Student ID number.");
  // The desk's field (V1.16.4 §4.5): dashes and spaces are tidied away as they arrive, a ninth digit is named at once and never
  // cut, and letters stay for the check to name.
  const id = sheet.getByLabel("Student ID number");
  await id.pressSequentially("21-0001 15");
  await expect(id).toHaveValue("21000115");
  await id.pressSequentially("9");
  await expect(id).toHaveValue("210001159");
  await expect(sheet.locator("#ss-student-hint")).toHaveText("A Student ID has exactly 8 digits.");
  await sheet.getByRole("button", { name: "Review and borrow" }).click();
  await expect(sheet.getByRole("alert")).toContainText("A Student ID has exactly 8 digits.");
  await id.fill("");
  await page.keyboard.insertText("21-000115");
  await expect(id).toHaveValue("21000115");
  await expect(sheet.locator("#ss-student-hint")).toHaveText("8 digits");
  await id.fill("2100011a");
  await sheet.getByRole("button", { name: "Review and borrow" }).click();
  await expect(sheet.getByRole("alert")).toContainText("A Student ID has digits only.");
  await id.fill("2100011");
  await sheet.getByRole("button", { name: "Review and borrow" }).click();
  await expect(sheet.getByRole("alert")).toContainText("A Student ID has exactly 8 digits.");
  await sheet.getByLabel("Student ID number").fill("21000115");
  // Individual use asks for its reason too (V1.16.8).
  await sheet.getByRole("button", { name: "Review and borrow" }).click();
  await expect(sheet.getByRole("alert")).toContainText("Say what it's for.");
  await sheet.getByLabel("Specific reason").fill("Class report");
  await sheet.getByRole("button", { name: "Review and borrow" }).click();
  await expect(sheet.getByRole("alert")).toContainText("Take a photo holding the item.");
  await attachPhoto(page);
  await sheet.getByLabel("Tomorrow").check();
  await sheet.getByRole("button", { name: "Review and borrow" }).click();
  // The check shows what will be sent; nothing is saved until it is confirmed, and Enter in a field only gets here.
  const summary = sheet.locator(".ss-summary");
  await expect(sheet.getByRole("heading", { name: "Check before you send" })).toBeFocused();
  await expect(summary).toContainText("1 × Folding Table");
  await expect(summary).toContainText("Maria Santos");
  await expect(summary).toContainText("21000115");
  await expect(summary).toContainText("Individual use: Class report");
  await expect(summary).toContainText("Tomorrow");
  await expect(summary.getByRole("img", { name: "The photo you are sending" })).toBeVisible();
  expect(await page.evaluate(() => new Promise<number>((resolve) => { const open = indexedDB.open("logistics-hub"); open.onsuccess = () => { const count = open.result.transaction("events").objectStore("events").count(); count.onsuccess = () => resolve(count.result); }; }))).toBe(0);
  await sheet.getByRole("button", { name: "Confirm borrow" }).click();
  // The record is on the phone and the server has not answered, so the receipt says "saved", not "borrowed".
  const receipt = page.getByRole("dialog", { name: "Saved on this phone" });
  await expect(receipt.locator(".ss-receipt__ref strong")).toHaveText(/^SS-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
  await expect(receipt).toContainText("Maria Santos · ID 21000115");
  await expect(receipt).toContainText("Return it by Tomorrow");
  await expect(receipt).toContainText("Saved on this phone");
  const reference = (await receipt.locator(".ss-receipt__ref strong").textContent())!;
  await receipt.getByRole("button", { name: "Done" }).click();

  // My activity: what is on loan first, what waits second, the reference on every record.
  await page.getByRole("link", { name: /^My activity/ }).click();
  await expect(page.getByRole("heading", { name: "On loan now" })).toBeVisible();
  const loan = page.locator(".ss-loan", { hasText: "Folding Table" });
  await expect(loan).toContainText("Return by Tomorrow");
  await expect(loan.getByRole("link", { name: /^Return/ })).toBeVisible();
  await expect(page.locator(".ss-waiting")).toContainText("1 waiting to send");
  await expect(page.locator(".ss-waiting")).toContainText(reference);
  expect(await noSideways(page)).toBe(0);

  // Returning it: the loan is known, a photo is needed, and the check comes before the record is saved.
  await loan.getByRole("link", { name: /^Return/ }).click();
  const back = page.getByRole("dialog", { name: /Return Folding Table/ });
  await back.getByRole("checkbox", { name: "Yes. I hereby grant consent to the HAU-USC." }).check();
  await back.getByRole("button", { name: "Review and return" }).click();
  await expect(back.getByRole("alert")).toContainText("Take a photo of the item you are returning.");
  await attachPhoto(page);
  await back.getByRole("radio", { name: "Damaged" }).check();
  await back.getByRole("checkbox", { name: "Yes. I hereby grant consent to the HAU-USC." }).check();
  await back.getByRole("button", { name: "Review and return" }).click();
  await expect(back.getByRole("alert")).toContainText("Say what's damaged.");
  await back.getByLabel("What's damaged?").fill("Leg is loose");
  // The return starts as the borrower; someone else handing it back says who they are (Codex review on PR 22).
  await expect(back.locator(".ss-who")).toContainText("Maria Santos");
  await expect(back.getByLabel("Your full name")).toBeHidden();
  await back.getByRole("button", { name: "Not you? Change" }).click();
  await expect(back.getByLabel("Your full name")).toHaveValue("Maria Santos");
  await expect(back.getByLabel("Remember me on this phone")).not.toBeChecked();
  await identify(back, "Pedro Reyes", "22000222");
  await back.getByRole("checkbox", { name: "Yes. I hereby grant consent to the HAU-USC." }).check();
  await back.getByRole("button", { name: "Review and return" }).click();
  await expect(back.locator(".ss-summary")).toContainText("Damaged: Leg is loose");
  await expect(back.locator(".ss-summary")).toContainText("Pedro Reyes");
  await expect(back.locator(".ss-summary")).toContainText("22000222");
  await back.getByRole("button", { name: "Confirm return" }).click();
  await expect(page.getByRole("dialog", { name: "Saved on this phone" })).toBeVisible();
});

test("a remembered person shows as a card with Not you? Change, a different person is not remembered, and forgetting is in My activity", async ({ page }) => {
  await serve(page, small);
  await page.goto("/self-service?do=take&item=ITM-0002");
  let sheet = page.getByRole("dialog", { name: "Bottled Water" });
  await identify(sheet, "Maria Santos", "21000115");
  await sheet.getByRole("checkbox", { name: "Yes. I hereby grant consent to the HAU-USC." }).check();
  await sheet.getByRole("button", { name: "Review and take" }).click();
  await sheet.getByRole("button", { name: "Confirm take" }).click();
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByText(/^Good (morning|afternoon|evening), Maria\.$/)).toBeVisible();

  // Next time: a card, no typing.
  await page.goto("/self-service?do=take&item=ITM-0002");
  sheet = page.getByRole("dialog", { name: "Bottled Water" });
  await expect(sheet.locator(".ss-who")).toContainText("Maria Santos");
  await expect(sheet.locator(".ss-who")).toContainText("ID 21000115");
  await expect(sheet.getByLabel("Your full name")).toBeHidden();
  // A remembered person still shows a photo every time: the card is who, the photo is the proof.
  await sheet.getByRole("checkbox", { name: "Yes. I hereby grant consent to the HAU-USC." }).check();
  await sheet.getByRole("button", { name: "Review and take" }).click();
  await expect(sheet.getByRole("alert")).toContainText("Take a photo holding the item.");
  // Not you? The fields come back; this person is not remembered when they say so.
  await sheet.getByRole("button", { name: "Not you? Change" }).click();
  await expect(sheet.getByLabel("Your full name")).toBeFocused();
  await identify(sheet, "Pedro Reyes", "22000222");
  await sheet.getByLabel("Remember me on this phone").uncheck();
  await sheet.getByRole("checkbox", { name: "Yes. I hereby grant consent to the HAU-USC." }).check();
  await sheet.getByRole("button", { name: "Review and take" }).click();
  await expect(sheet.locator(".ss-summary")).toContainText("Pedro Reyes");
  await expect(sheet.locator(".ss-summary")).toContainText("22000222");
  await sheet.getByRole("button", { name: "Confirm take" }).click();
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByText(/, Maria\.$/)).toBeVisible();

  // Forgetting is one visible button; the next form starts empty.
  await page.getByRole("link", { name: /^My activity/ }).click();
  await page.getByText("This phone", { exact: true }).click();
  await expect(page.locator(".ss-more")).toContainText("Remembered here: Maria Santos");
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "Forget me on this phone" }).click();
  await expect(page.locator(".ss-more")).toContainText("Nobody is remembered on this phone");
  await page.goto("/self-service?do=take&item=ITM-0002");
  await expect(page.getByRole("dialog", { name: "Bottled Water" }).getByLabel("Your full name")).toHaveValue("");
});

for (const [action, item, title] of [["take", "ITM-0002", "Bottled Water"], ["use", "ITM-0003", "A4 Bond Paper"]] as const) {
  test(`${action}: a full name, an eight-digit student ID number, a photo and consent are each asked for, in that order, before the check`, async ({ page }) => {
    await serve(page, small);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/self-service?do=${action}&item=${item}`);
    const sheet = page.getByRole("dialog", { name: title });
    const review = sheet.getByRole("button", { name: `Review and ${action}` });
    // A text field with the number keypad; nothing in the field cuts the ID short (V1.16.4 §4.5).
    await expect(sheet.getByLabel("Student ID number")).not.toHaveAttribute("pattern", /.*/);
    await expect(sheet.getByLabel("Student ID number")).toHaveAttribute("maxlength", "30");
    await expect(sheet.getByLabel("Student ID number")).toHaveAttribute("inputmode", "numeric");
    await review.click();
    await expect(sheet.getByRole("alert")).toContainText("Please enter your full name.");
    await sheet.getByLabel("Your full name").fill("Maria Santos");
    await review.click();
    await expect(sheet.getByRole("alert")).toContainText("Enter the Student ID number.");
    // Seven digits and nine are each refused in the same words; the Worker refuses both too.
    for (const short of ["1234567", "123456789"]) {
      await sheet.getByLabel("Student ID number").fill(short);
      await review.click();
      await expect(sheet.getByRole("alert")).toContainText("A Student ID has exactly 8 digits.");
    }
    await sheet.getByLabel("Student ID number").fill("21000115");
    await review.click();
    await expect(sheet.getByRole("alert")).toContainText("Take a photo holding the item.");
    // Nothing is saved until the check is confirmed.
    expect(await page.evaluate(() => new Promise<number>((resolve) => { const open = indexedDB.open("logistics-hub"); open.onsuccess = () => { const count = open.result.transaction("events").objectStore("events").count(); count.onsuccess = () => resolve(count.result); }; }))).toBe(0);
    await attachPhoto(sheet);
    // Then consent to the Data Privacy Waiver Statement, last (V1.16.8).
    await review.click();
    await expect(sheet.getByRole("alert")).toContainText("Tick “Yes” to give your consent");
    await sheet.getByRole("checkbox", { name: "Yes. I hereby grant consent to the HAU-USC." }).check();
    await review.click();
    await expect(sheet.locator(".ss-summary")).toContainText("Maria Santos");
    await expect(sheet.locator(".ss-summary")).toContainText("21000115");
    await expect(sheet.getByRole("img", { name: "The photo you are sending" })).toBeVisible();
  });
}

test("a phone that remembers an ID that is not eight digits asks again instead of trusting it", async ({ page }) => {
  await serve(page, small);
  await page.goto("/self-service");
  await expect(page.locator(".ss-card").first()).toBeVisible();
  await page.evaluate(() => new Promise<void>((resolve) => {
    const open = indexedDB.open("logistics-hub");
    open.onsuccess = () => { const put = open.result.transaction("meta", "readwrite").objectStore("meta").put({ name: "Maria Santos", studentId: "21-0001" }, "profile"); put.onsuccess = () => resolve(); };
  }));
  await page.goto("/self-service?do=take&item=ITM-0002");
  const sheet = page.getByRole("dialog", { name: "Bottled Water" });
  // The name is kept for typing less; the old ID is not offered as if it were valid.
  await expect(sheet.getByLabel("Student ID number")).toBeVisible();
  await expect(sheet.getByLabel("Student ID number")).toHaveValue("");
  await expect(sheet.getByLabel("Your full name")).toHaveValue("Maria Santos");
  await attachPhoto(sheet);
  await sheet.getByRole("checkbox", { name: "Yes. I hereby grant consent to the HAU-USC." }).check();
  await sheet.getByRole("button", { name: "Review and take" }).click();
  await expect(sheet.getByRole("alert")).toContainText("Enter the Student ID number.");
});

test("a USC-only item asks for a reason and the same identity and photo as every other action", async ({ page }) => {
  await serve(page, [{ ...small[0], audience: "USC_STAFF_ONLY" }]);
  await page.goto("/self-service?do=borrow&item=ITM-0001");
  const sheet = page.getByRole("dialog", { name: "Folding Table" });
  await expect(sheet.getByLabel("Student ID number")).toHaveAttribute("required", "");
  await sheet.getByLabel("Full name of the person using it").fill("Jose Ramos");
  await sheet.getByRole("checkbox", { name: "Yes. I hereby grant consent to the HAU-USC." }).check();
  await sheet.getByRole("button", { name: "Review and borrow" }).click();
  await expect(sheet.getByRole("alert")).toContainText("Enter the Student ID number.");
  await sheet.getByLabel("Student ID number").fill("21000115");
  await sheet.getByRole("checkbox", { name: "Yes. I hereby grant consent to the HAU-USC." }).check();
  await sheet.getByRole("button", { name: "Review and borrow" }).click();
  await expect(sheet.getByRole("alert")).toContainText("Say what it's for.");
  await sheet.getByLabel("Specific reason").fill("Stage setup");
  await sheet.getByRole("checkbox", { name: "Yes. I hereby grant consent to the HAU-USC." }).check();
  await sheet.getByRole("button", { name: "Review and borrow" }).click();
  await expect(sheet.getByRole("alert")).toContainText("Take a photo holding the item.");
  await attachPhoto(sheet);
  await sheet.getByRole("checkbox", { name: "Yes. I hereby grant consent to the HAU-USC." }).check();
  await sheet.getByRole("button", { name: "Review and borrow" }).click();
  await expect(sheet.locator(".ss-summary")).toContainText("USC use: Stage setup");
  await expect(sheet.locator(".ss-summary")).toContainText("21000115");
});

test("closing a form opened from a direct link shows the item's page and stays in Self-Service", async ({ page }) => {
  await serve(page, small);
  await page.goto("/self-service?do=borrow&item=ITM-0001");
  const sheet = page.getByRole("dialog", { name: "Folding Table" });
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(sheet).toBeHidden();
  await expect(page).toHaveURL(/\/self-service\?do=item&item=ITM-0001$/);
  await expect(page.getByRole("heading", { name: "Folding Table", level: 1 })).toBeVisible();
  // Escape and the backdrop end up in the same place.
  await page.getByRole("link", { name: /^Borrow/ }).click();
  await expect(sheet).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/\/self-service\?do=item&item=ITM-0001$/);
  await expect(page.getByRole("heading", { name: "Folding Table", level: 1 })).toBeVisible();
});

/*
 * V1.16.8 (Earl, 2026-11-04): the Data Privacy Waiver Statement, in Earl's words exactly. These are typed here from his document, not
 * read from the source, so any change to a word fails this test.
 */
const WAIVER = {
  lede: "By proceeding with this survey/form, you consent to the collection, processing, and use of your personal information in accordance with the Data Privacy Act of the Philippines (Republic Act No. 10173) and related regulations.",
  sections: [
    ["Purpose and Scope:", "The information you provide will be collected, used, and processed only for the purpose of improving the experience of the participants, organizers, beneficiaries, partners, and concerned individuals on activities and services organized in Holy Angel University. Your data may be shared with relevant personnel or third-party service providers solely for these purposes and in line with applicable confidentiality and security measures."],
    ["Data Collection and Use:", "The personal data we collect includes your name, contact details, and other identifiable information necessary. We are committed to using this information responsibly, and it will only be accessed by authorized personnel as necessary to fulfill the stated purpose."],
    ["Data Protection:", "All personal data you provide will be treated with the utmost confidentiality and will be stored securely in compliance with data protection standards to prevent unauthorized access, use, or disclosure."],
    ["Data Retention and Disposal:", "Your personal data will be retained only for as long as necessary to fulfill the purposes stated in this waiver and to comply with legal obligations. Once these purposes are met, we will securely delete or anonymize your data."]
  ]
};

test("the form carries the Data Privacy Waiver Statement word for word, and nothing is checked before consent is given (V1.16.8)", async ({ page }) => {
  await serve(page, small);
  await page.goto("/self-service?do=borrow&item=ITM-0001");
  const sheet = page.getByRole("dialog", { name: "Folding Table" });
  const privacy = sheet.getByRole("region", { name: "Data Privacy Waiver Statement" });
  await expect(privacy.locator(".ss-privacy__lede")).toHaveText(WAIVER.lede);
  const consent = privacy.getByRole("checkbox", { name: "Yes. I hereby grant consent to the HAU-USC." });
  const review = sheet.getByRole("button", { name: "Review and borrow" });
  await expect(consent).not.toBeChecked();
  // The button looks as if it is waiting, and says so to a screen reader, but pressing it still says what is missing.
  await expect(review).toHaveAttribute("data-waiting", "");
  await expect(review).toHaveAccessibleDescription("Needs your consent to the Data Privacy Waiver Statement.");
  await sheet.getByLabel("Your full name").fill("Maria Santos");
  await sheet.getByLabel("Student ID number").fill("21000115");
  await sheet.getByLabel("Specific reason").fill("Class report");
  await attachPhoto(page);
  await review.click();
  await expect(sheet.getByRole("alert")).toContainText("Tick “Yes” to give your consent to the Data Privacy Waiver Statement.");
  await expect(consent).toBeFocused();
  await expect(sheet.getByRole("heading", { name: "Check before you send" })).toHaveCount(0);

  // The full statement opens over the form, word for word, and closing it leaves the form as it was.
  const read = privacy.getByRole("button", { name: "Read full statement" });
  await read.click();
  const statement = page.getByRole("dialog", { name: "Data Privacy Waiver Statement" });
  await expect(statement).toBeVisible();
  const paragraphs = statement.locator(".sheet__body p");
  await expect(paragraphs).toHaveText([WAIVER.lede, ...WAIVER.sections.map(([, text]) => text)]);
  await expect(statement.locator(".sheet__body h3")).toHaveText(WAIVER.sections.map(([heading]) => heading));
  await statement.getByRole("button", { name: "Close statement" }).click();
  await expect(statement).toHaveCount(0);
  await expect(read).toBeFocused();
  await expect(sheet.getByLabel("Specific reason")).toHaveValue("Class report");
  // Escape closes the statement only, never the form under it.
  await read.click();
  await expect(statement).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(statement).toHaveCount(0);
  await expect(sheet).toBeVisible();

  // No takes consent back.
  await consent.check();
  await expect(review).not.toHaveAttribute("data-waiting");
  await expect(review).toHaveAccessibleDescription("");
  await privacy.getByRole("button", { name: "No, I would not give my consent to the HAU-USC." }).click();
  await expect(consent).not.toBeChecked();
  await expect(review).toHaveAttribute("data-waiting", "");
  await expect(sheet.getByRole("alert")).toContainText("Consent not given, so this can't be sent.");

  // With consent, the check says it was given.
  await consent.check();
  await review.click();
  await expect(sheet.getByRole("heading", { name: "Check before you send" })).toBeFocused();
  await expect(sheet.locator(".ss-summary")).toContainText("Data privacyConsent given");
});

test.describe("contextual help", () => {
  const open = async (page: Page) => {
    await serve(page, small);
    await page.goto("/self-service?do=borrow&item=ITM-0001");
    return page.getByRole("dialog", { name: "Folding Table" });
  };

  test("opens on hover after a short delay, stays while the pointer is on it, and closes on leaving", async ({ page }) => {
    const sheet = await open(page);
    const trigger = sheet.getByRole("button", { name: "About the photo" });
    // Settle the sheet's scroll first: a note closes when its sheet scrolls, on purpose.
    await trigger.scrollIntoViewIfNeeded();
    await page.waitForTimeout(150);
    await trigger.hover();
    await expect(sheet.locator(".help__note")).toContainText("Only Logistics staff can see it");
    await expect(trigger).toHaveAttribute("aria-expanded", "true");
    await sheet.locator(".help__note").hover();
    await page.waitForTimeout(500);
    await expect(sheet.locator(".help__note")).toBeVisible();
    await page.mouse.move(5, 5);
    await expect(sheet.locator(".help__note")).toHaveCount(0);
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
  });

  test("opens on keyboard focus, is announced as a status, closes with Escape and leaves focus on its button, and a second Escape closes the sheet", async ({ page }) => {
    const sheet = await open(page);
    const trigger = sheet.getByRole("button", { name: "About the photo" });
    await trigger.focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await expect(trigger).toBeFocused();
    await expect(sheet.locator(".help__note")).toBeVisible();
    // The note sits inside a status region, so a screen reader says it when it opens.
    await expect(sheet.locator("[role=status]", { has: page.locator(".help__note") })).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(sheet.locator(".help__note")).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await expect(sheet).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(sheet.locator(".help__note")).toBeVisible();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "Folding Table" })).toHaveCount(0);
  });

  test.describe("touch", () => {
    test.use({ hasTouch: true });

    test("opens and closes on tap, closes on a tap elsewhere, and its target is at least 24 by 24 CSS pixels with 44 around it", async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 640 });
      const sheet = await open(page);
      const trigger = sheet.getByRole("button", { name: "About the student ID" });
      const box = (await trigger.boundingBox())!;
      expect(box.width).toBeGreaterThanOrEqual(24);
      expect(box.height).toBeGreaterThanOrEqual(24);
      const hit = await trigger.evaluate((node) => { const ring = getComputedStyle(node, "::before"); return [parseFloat(ring.width), parseFloat(ring.height)]; });
      expect(hit[0]).toBeGreaterThanOrEqual(44);
      expect(hit[1]).toBeGreaterThanOrEqual(44);
      // Finish layout before opening: scrolling and resizing intentionally close a note.
      await trigger.scrollIntoViewIfNeeded();
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
      await trigger.tap();
      const note = sheet.locator(".help__note");
      await expect(note).toContainText("Logistics keeps a record of who has each item");
      // The note stays inside the screen, even from a field near the edge.
      const place = (await note.boundingBox())!;
      expect(place.x).toBeGreaterThanOrEqual(0);
      expect(place.x + place.width).toBeLessThanOrEqual(320);
      await trigger.tap();
      await expect(note).toHaveCount(0);
      await trigger.tap();
      await sheet.getByRole("heading", { name: "Folding Table" }).tap();
      await expect(note).toHaveCount(0);
    });
  });

  test("only one note is open at a time", async ({ page }) => {
    const sheet = await open(page);
    // A tall screen keeps both in view: scrolling a sheet closes an open note on purpose.
    await page.setViewportSize({ width: 820, height: 1600 });
    const student = sheet.getByRole("button", { name: "About the student ID" });
    const photo = sheet.getByRole("button", { name: "About the photo" });
    // Since V1.16.8 Individual use shows its reason field, so the form is taller than the sheet. Both buttons must be inside the
    // sheet body before the first press, so neither press has to scroll the body: scrolling closes an open note on purpose.
    // The sheet can still settle its own scroll while it draws, so this waits until both stay in view across two frames.
    const bothInView = () => sheet.evaluate(async (dialog) => {
      const body = dialog.querySelector<HTMLElement>(".sheet__body")!;
      const rect = (label: string) => dialog.querySelector<HTMLElement>(`[aria-label="${label}"]`)!.getBoundingClientRect();
      // In view means inside the body's scroll padding too: a press or a focus scrolls anything that sits in that band.
      const pad = getComputedStyle(body), above = parseFloat(pad.scrollPaddingTop) + 8, below = parseFloat(pad.scrollPaddingBottom) + 8;
      const fits = () => { const frame = body.getBoundingClientRect(), top = rect("About the student ID"), end = rect("About the photo");
        return top.top >= frame.top + above && end.bottom <= frame.bottom - below; };
      if (!fits()) body.scrollTop += rect("About the student ID").top - body.getBoundingClientRect().top - above - 8;
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      return fits();
    });
    await expect.poll(bothInView).toBe(true);
    await expect.poll(bothInView).toBe(true);
    // Pressed where they are, like a person would: a locator click may scroll its target first, and that scroll closes the note.
    const press = async (button: typeof student) => { const box = (await button.boundingBox())!; await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2); };
    await press(student);
    await expect(sheet.locator(".help__note")).toContainText("Logistics keeps a record");
    await press(photo);
    await expect(sheet.locator(".help__note")).toHaveCount(1);
    await expect(sheet.locator(".help__note")).toContainText("Only Logistics staff can see it");
  });
});

test("an offline phone keeps browsing from what it saved, and an item gone from the catalog says so on its page", async ({ page, context }) => {
  await serve(page, small);
  await page.goto("/self-service");
  await expect(page.locator(".ss-card")).toHaveCount(3);
  await context.setOffline(true);
  await page.getByRole("link", { name: /^Return/ }).click();
  await page.getByRole("button", { name: "Back" }).click();
  await page.locator(".ss-card", { hasText: "Bottled Water" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Bottled Water" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Take", exact: true })).toBeVisible();
  await context.setOffline(false);
  await page.goto("/self-service?do=item&item=ITM-9999");
  await expect(page.getByText("This item isn't offered in Self-Service right now.")).toBeVisible();
});

/*
 * V1.15 (no durable write claims success before the commit): the receipt of a Take says "Saved on this phone" while the record is
 * only on the phone, and only says "Taken" once Logistics has it. A record Logistics did not accept loses its tick.
 */
const RECEIPTS = [
  { result: { outcome: "accepted" }, heading: "Taken", mark: "done", line: "Sent to Logistics" },
  { result: { outcome: "review", message: "A limit was reached. Staff will check it." }, heading: "Staff will check it", mark: "review", line: "A limit was reached. Staff will check it." },
  { result: { outcome: "rejected", message: "This item is not offered right now." }, heading: "Not recorded", mark: "bad", line: "Not recorded: This item is not offered right now." }
] as const;

for (const { result, heading, mark, line } of RECEIPTS) {
  test(`a Take's receipt says saved while the server has not answered, then "${heading}" when it ${result.outcome === "accepted" ? "accepts" : result.outcome === "review" ? "holds it" : "refuses"} it`, async ({ page }) => {
    await serve(page, small);
    let release: () => void = () => undefined;
    const answered = new Promise<void>((resolve) => { release = resolve; });
    let asked = 0;
    await page.route("**/api/self-service/sync", async (route) => {
      asked += 1;
      const id = /"v":2,"id":"([^"]+)"/.exec(route.request().postData() ?? "")![1];
      await answered;
      await route.fulfill({ contentType: "application/json", body: JSON.stringify({ revision: 8, results: [{ id, ...result }] }) });
    });
    await page.goto("/self-service?do=take&item=ITM-0002");
    const sheet = page.getByRole("dialog", { name: "Bottled Water" });
    await identify(sheet, "Maria Santos");
    await sheet.getByRole("checkbox", { name: "Yes. I hereby grant consent to the HAU-USC." }).check();
    await sheet.getByRole("button", { name: "Review and take" }).click();
    await sheet.getByRole("button", { name: "Confirm take" }).click();

    // Asked, not answered: saved on the phone, a waiting mark, no word that anything was taken.
    const receipt = page.getByRole("dialog", { name: "Saved on this phone" });
    await expect(receipt.locator(".ss-receipt__sync")).toContainText("sending…");
    await expect.poll(() => asked).toBeGreaterThan(0);
    await expect(receipt.locator(".ss-receipt__mark")).toHaveClass(/ss-receipt__mark--wait/);
    await expect(page.getByRole("heading", { name: "Taken" })).toHaveCount(0);
    await page.waitForTimeout(500);
    await expect(receipt.getByRole("heading", { name: "Saved on this phone" })).toBeVisible();

    // Answered: the receipt now says what happened.
    release();
    const settled = page.getByRole("dialog", { name: heading });
    await expect(settled).toBeVisible();
    await expect(settled.locator(".ss-receipt__sync")).toContainText(line);
    await expect(settled.locator(".ss-receipt__mark")).toHaveClass(new RegExp(`ss-receipt__mark--${mark}`));
    await expect(settled.getByRole("button", { name: "Done" })).toBeFocused();
  });
}
