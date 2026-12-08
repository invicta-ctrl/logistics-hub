import { expect, test } from "@playwright/test";

// LH-STUDENT-01 UI integration: staff loan form exact-ID autofill + manual fallback,
// and Administration > System Student directory status card.

test("staff loan form autofills borrower name on exact student ID match and supports manual fallback", async ({ page }) => {
  await page.route("**/api/staff/session", (route) =>
    route.fulfill({
      json: {
        authenticated: true,
        id: "ACC-1",
        username: "staff.one",
        displayName: "Staff One",
        role: "STAFF",
        access: "STAFF",
        hub: true,
        mustChangePassword: false,
        recovery: null,
        selfServiceReviews: 0,
        selfServiceClosed: false,
        directory: null
      }
    })
  );
  await page.route("**/api/staff/loans", (route) =>
    route.fulfill({
      headers: { etag: '"r1"' },
      json: { revision: 1, today: "2026-12-09", open: [], closed: [], borrowers: [], items: [], totals: [], known: [] }
    })
  );
  await page.route("**/api/staff/inventory", (route) =>
    route.fulfill({
      headers: { etag: '"r1"' },
      json: {
        revision: 1,
        items: [
          {
            id: "ITM-0001",
            name: "Gaffer Tape",
            unit: "roll",
            onHand: 5,
            status: "ACTIVE",
            itemType: "Loanable",
            lendingAudience: "STUDENTS_AND_USC_STAFF"
          }
        ],
        categories: ["SUPPLIES"],
        locations: [],
        units: ["roll"]
      }
    })
  );
  await page.route("**/api/staff/student-directory/lookup?id=00123456", (route) =>
    route.fulfill({
      json: {
        ok: true,
        errorCode: null,
        match: { studentId: "00123456", fullName: "Synthetic Matched Student", eligible: true, generation: 1 },
        manualFallbackAllowed: false
      }
    })
  );
  await page.route("**/api/staff/student-directory/lookup?id=99999999", (route) =>
    route.fulfill({
      json: {
        ok: true,
        errorCode: "UNKNOWN_ID",
        match: null,
        manualFallbackAllowed: true
      }
    })
  );

  await page.setViewportSize({ width: 1280, height: 844 });
  await page.goto("/staff/loans");
  await page.locator("[data-lend]").click();
  const idInput = page.locator('#lend-sheet input[name="studentId"]');
  const nameInput = page.locator('#lend-sheet input[name="borrowerName"]');
  const idHint = page.locator('#lend-sheet [id$="-studentId-hint"]');
  await expect(idInput).toBeVisible();

  await idInput.fill("00123456");
  await expect(nameInput).toHaveValue("Synthetic Matched Student");
  await expect(idHint).toHaveText("Matched in student directory");

  // Unknown ID offers manual fallback without blocking typing
  await nameInput.fill("");
  await idInput.fill("99999999");
  await expect(idHint).toContainText("Not in directory");
  await nameInput.fill("Manual Walk-In Borrower");
  await expect(nameInput).toHaveValue("Manual Walk-In Borrower");
});

test("Administration System renders Student directory status cleanly without raw enum text", async ({ page }) => {
  await page.route("**/api/staff/session", (route) =>
    route.fulfill({
      json: {
        authenticated: true,
        id: "ACC-1",
        username: "admin.one",
        displayName: "Admin One",
        role: "ADMIN",
        access: "ADMIN",
        hub: true,
        mustChangePassword: false,
        recovery: null,
        selfServiceReviews: 0,
        selfServiceClosed: false,
        directory: null
      }
    })
  );
  await page.route("**/api/staff/admin/system", (route) =>
    route.fulfill({
      json: {
        checkedAt: "2026-12-09T00:00:00.000Z",
        build: null,
        database: { ok: true, ms: 2, migrations: { applied: 32, latest: "0032_student_directory.sql", latestAppliedAt: "2026-12-09T00:00:00.000Z", pending: [] } },
        storage: [
          { id: "EVIDENCE", label: "Loan photos", holds: "Loan photos.", ok: true, ms: 2 },
          { id: "CATALOG_MEDIA", label: "Catalog pictures", holds: "Item pictures.", ok: true, ms: 2 },
          { id: "STAFF_IDS", label: "Staff ID scans", holds: "Official ID scans.", ok: true, ms: 2 }
        ],
        selfService: "open",
        assist: { on: true, available: true, neuronsToday: 0, band: "NORMAL", stopAt: 9500 },
        cleanup: { on: false, available: true, sentThisMonth: 0, monthlyCap: 500 },
        studentDirectory: {
          configured: true,
          schemaReady: true,
          generation: 3,
          activeCount: 412,
          lastSyncedAt: "2026-12-09T00:00:00.000Z",
          lastStatus: "OK",
          lastErrorCode: null
        }
      }
    })
  );

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/staff/admin");
  await expect(page.locator("#student-directory-title")).toHaveText("Student directory");
  await expect(page.locator("body")).toContainText("412 active student records");
  await expect(page.locator("#student-directory-sync")).toBeVisible();
});
