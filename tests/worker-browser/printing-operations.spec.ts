import { expect, test } from "@playwright/test";

const PDF_BYTES = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF");

async function signInOwner(page: import("@playwright/test").Page) {
  await page.goto("/staff");
  const origin = new URL(page.url()).origin;
  const res = await page.request.post("/api/staff/login", {
    headers: { origin },
    data: { username: process.env.E2E_OWNER_USERNAME, password: process.env.E2E_OWNER_PASSWORD }
  });
  expect(res.ok()).toBe(true);
}

test.describe("Printing system & Unified Operations Tracking", () => {
  test("public /print guided submission, PWA manifest, retry on failed email, and /staff/operations payments & balances", async ({ page }) => {
    // 0. Verify /print ships its own installable web app manifest
    const printHtml = await (await page.request.get("/print")).text();
    expect(printHtml).toContain('rel="manifest" href="/print.webmanifest"');
    const manifestRes = await page.request.get("/print.webmanifest");
    expect(manifestRes.status()).toBe(200);
    const manifest = await manifestRes.json() as { id?: string; start_url?: string; display?: string };
    expect(manifest).toMatchObject({ id: "/print", start_url: "/print", display: "standalone" });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/print");
    await expect(page.getByRole("heading", { name: "Printing submission" })).toBeVisible();

    // Step 1 of 5: Purpose (Personal use selected by default)
    await expect(page.locator(".duo-progress__label")).toHaveText("Step 1 of 5");
    await page.getByRole("button", { name: "Continue" }).click();

    // Step 2 of 5: Identity
    await expect(page.locator(".duo-progress__label")).toHaveText("Step 2 of 5");
    await page.getByLabel("Full name").fill("Elena Cruz");
    await page.getByLabel("Student ID number").fill("20241234");
    await page.getByRole("button", { name: "Continue" }).click();

    // Step 3 of 5: Files & pages (trigger simulated email failure via __fail_email__)
    await expect(page.locator(".duo-progress__label")).toHaveText("Step 3 of 5");
    await page.locator("#print-file").setInputFiles({
      name: "slides__fail_email__.pdf",
      mimeType: "application/pdf",
      buffer: PDF_BYTES
    });
    await page.getByLabel("Number of pages").fill("3");
    await page.getByRole("button", { name: "Continue" }).click();

    // Step 4 of 5: Print style & paper
    await expect(page.locator(".duo-progress__label")).toHaveText("Step 4 of 5");
    await page.getByText("Full-coloured print").click();
    await expect(page.locator("#print-estimate-value")).toHaveText("₱21");
    await page.getByRole("button", { name: "Continue" }).click();

    // Step 5 of 5: Review & send
    await expect(page.locator(".duo-progress__label")).toHaveText("Step 5 of 5");
    await expect(page.locator("#print-summary-slot")).toContainText("Full-coloured print");
    await expect(page.locator("#print-summary-slot")).toContainText("slides__fail_email__.pdf");
    await page.getByRole("button", { name: "Send for printing" }).click();

    await expect(page.getByRole("heading", { name: "Email delivery did not complete" })).toBeVisible();
    const retryBtn = page.getByRole("button", { name: "Retry email delivery" });
    await expect(retryBtn).toBeVisible();

    // 2. Jump back to Files step, remove the failed file, attach a clean file, and submit confirmed receipt
    await page.getByRole("button", { name: "Change files" }).click();
    await expect(page.locator(".duo-progress__label")).toHaveText("Step 3 of 5");
    await page.getByRole("button", { name: "Remove slides__fail_email__.pdf" }).click();
    await page.locator("#print-file").setInputFiles({
      name: "slides.pdf",
      mimeType: "application/pdf",
      buffer: PDF_BYTES
    });
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.locator(".duo-progress__label")).toHaveText("Step 4 of 5");
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.locator(".duo-progress__label")).toHaveText("Step 5 of 5");
    await page.getByRole("button", { name: "Send for printing" }).click();
    await expect(page.getByRole("heading", { name: "Sent to printing desk" })).toBeVisible();
    await expect(page.locator(".print-status")).toContainText("PR-");
    await expect(page.locator(".print-status")).toContainText("₱21");

    // 3. Sign in to /staff/operations and verify KPIs, payment recording, fulfillment, balance, and QR poster
    await page.setViewportSize({ width: 1280, height: 800 });
    await signInOwner(page);
    await page.goto("/staff/operations");
    await expect(page.getByRole("heading", { name: "Operations & transactions" })).toBeVisible();
    await expect(page.locator(".op-kpis")).toContainText("Printing transactions");
    await expect(page.locator(".op-kpis")).toContainText("Borrowing & lending");

    // Switch to Printing jobs tab and manage Elena's job
    await page.getByRole("button", { name: "Printing jobs" }).click();
    const manageBtn = page.getByRole("button", { name: "Details & payments" }).first();
    await expect(manageBtn).toBeVisible();
    await manageBtn.click();

    await expect(page.locator("#op-sheet")).toBeVisible();
    await page.locator("#sheet-fulfillment-status").selectOption("COMPLETED");
    await page.getByRole("button", { name: "Save fulfillment status" }).click();
    await expect(page.getByText("Fulfillment status saved.")).toBeVisible();

    // Record partial payment of ₱10
    await page.locator("#sheet-payment-amount").fill("10");
    await page.getByRole("button", { name: "Record payment" }).click();
    await expect(page.locator("#op-sheet")).toContainText("Partially paid");
    await expect(page.locator("#op-sheet")).toContainText("₱11");
    await page.getByRole("button", { name: "Close" }).click();

    // Individual balances tab shows Elena's remaining ₱32 balance (₱21 failed job + ₱21 sent job - ₱10 paid)
    await page.getByRole("button", { name: "Individual balances" }).click();
    await expect(page.locator("#op-body")).toContainText("20241234");
    await expect(page.locator("#op-body")).toContainText("₱32 owed");

    // Printing QR poster displays dedicated /qr/logistics-printing.svg
    await page.getByRole("button", { name: "Printing QR poster" }).click();
    const qrImg = page.locator(".op-poster__qr");
    await expect(qrImg).toHaveAttribute("src", "/qr/logistics-printing.svg");
    const qrResponse = await page.request.get("/qr/logistics-printing.svg");
    expect(qrResponse.status()).toBe(200);
  });

  test("responsive layout has no horizontal overflow across 320, 390, 768, and 1280 px", async ({ page }) => {
    for (const width of [320, 390, 768, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto("/print");
      await expect(page.getByRole("heading", { name: "Printing submission" })).toBeVisible();
      const overflowPrint = await page.evaluate(() => {
        const extra = document.documentElement.scrollWidth - window.innerWidth;
        if (extra <= 1) return "";
        const bad = [...document.querySelectorAll("*")].filter((el) => el.getBoundingClientRect().right > window.innerWidth + 1).slice(0, 5)
          .map((el) => `${el.tagName}.${[...el.classList].join(".")}@${Math.round(el.getBoundingClientRect().right)}`);
        return `extra=${extra} bad=[${bad.join(",")}]`;
      });
      expect(overflowPrint, `/print overflow at ${width}px`).toBe("");
    }

    await signInOwner(page);
    for (const width of [320, 390, 768, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto("/staff/operations");
      await expect(page.getByRole("heading", { name: "Operations & transactions" })).toBeVisible();
      const overflowOps = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
      expect(overflowOps, `/staff/operations overflow at ${width}px`).toBe(false);
    }
  });
});
