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
  test("public /print submission, retry on failed email, and /staff/operations payments & balances", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/print");
    await expect(page.getByRole("heading", { name: "Printing submission" })).toBeVisible();

    await page.getByLabel("Full name").fill("Elena Cruz");
    await page.getByLabel("Student ID number").fill("20241234");
    await page.getByText("Full-coloured print").click();
    await page.getByLabel("Number of pages").fill("3");
    await expect(page.locator("#print-estimate-value")).toHaveText("₱21");
    await expect(page.locator("#print-summary-slot")).toContainText("Full-coloured print");

    // 1. Trigger simulated email failure first via __fail_email__ filename, then test retry
    await page.locator("#print-file").setInputFiles({
      name: "slides__fail_email__.pdf",
      mimeType: "application/pdf",
      buffer: PDF_BYTES
    });
    await expect(page.locator("#print-summary-slot")).toContainText("slides__fail_email__.pdf");
    await page.getByRole("button", { name: "Send for printing" }).click();

    await expect(page.getByRole("heading", { name: "Email delivery did not complete" })).toBeVisible();
    const retryBtn = page.getByRole("button", { name: "Retry email delivery" });
    await expect(retryBtn).toBeVisible();

    // 2. Remove the failed file, submit a clean file and verify confirmed receipt
    await page.getByRole("button", { name: "Retry email delivery" }).waitFor();
    await page.getByRole("button", { name: "Remove slides__fail_email__.pdf" }).click();
    await page.locator("#print-file").setInputFiles({
      name: "slides.pdf",
      mimeType: "application/pdf",
      buffer: PDF_BYTES
    });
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
