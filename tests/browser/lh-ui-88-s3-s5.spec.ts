import { expect, test, type Page } from "@playwright/test";

// LH-UI-88 S3 & S5 visual polish: Kits, Locations, Self-Service review, and Administration System
// maintain 320-1280px overflow-free responsive layout, D3 IBM Plex Sans on staff stats, D7 760px alignment,
// and D10 5-cell wrapping admin tabs without sideways scroll.

async function mockStaffSession(page: Page) {
  await page.route("**/api/staff/session", (route) =>
    route.fulfill({
      json: {
        authenticated: true,
        id: "ACC-1",
        username: "owner.one",
        displayName: "Owner One",
        role: "OWNER",
        access: "OWNER",
        hub: true,
        mustChangePassword: false,
        recovery: null,
        selfServiceReviews: 1,
        selfServiceClosed: false,
        directory: null,
        build: { version: "6116f9e7cb61" }
      }
    })
  );
  await page.route("**/api/staff/attention", (route) =>
    route.fulfill({ json: { revision: 1, total: 0, overdue: 0, dueToday: 0, low: 0, out: 0, unclassified: 0, reviews: 0, duplicatePhotos: 0 } })
  );
}

for (const width of [320, 390, 768, 1280]) {
  test(`S3 Kits & Locations & Self-Service review stay overflow-free at ${width}px`, async ({ page }) => {
    await mockStaffSession(page);
    await page.route("**/api/staff/kits", (route) =>
      route.fulfill({
        headers: { etag: '"r1"' },
        json: {
          revision: 1,
          kits: [
            {
              id: "KIT-0001",
              name: "Stage Audio Kit",
              description: "Microphones and cables",
              locationId: "LOC-0001",
              place: "Storage Room > Shelf A",
              templateId: null,
              templateName: null,
              active: true,
              updatedAt: "2026-12-01T00:00:00.000Z",
              photo: null,
              lastCheckedAt: "2026-12-01T00:00:00.000Z",
              lastCheckedBy: "Owner One",
              state: "READY",
              ready: 3,
              total: 3
            }
          ],
          templates: []
        }
      })
    );
    await page.route("**/api/staff/kits/KIT-0001", (route) =>
      route.fulfill({
        json: {
          kit: {
            id: "KIT-0001",
            name: "Stage Audio Kit",
            description: "Microphones and cables",
            locationId: "LOC-0001",
            place: "Storage Room > Shelf A",
            templateId: null,
            templateName: null,
            active: true,
            updatedAt: "2026-12-01T00:00:00.000Z",
            photo: null,
            lastCheckedAt: "2026-12-01T00:00:00.000Z",
            lastCheckedBy: "Owner One",
            state: "READY",
            ready: 3,
            total: 3
          },
          components: [],
          checks: [],
          lastCheck: {
            id: "CHK-1",
            checkedAt: "2026-12-01T00:00:00.000Z",
            checkedBy: "Owner One",
            note: null,
            okCount: 3,
            flaggedCount: 0,
            uncheckedCount: 0,
            observations: []
          }
        }
      })
    );
    await page.route("**/api/staff/locations", (route) =>
      route.fulfill({
        headers: { etag: '"r1"' },
        json: {
          revision: 1,
          locations: [
            {
              id: "LOC-0001",
              name: "Storage Room",
              parentId: null,
              directions: "Beside the main student council desk",
              visibility: "SELF_SERVICE",
              active: true,
              itemCount: 4,
              openReports: 0,
              photo: null
            }
          ]
        }
      })
    );
    await page.route("**/api/staff/self-service", (route) =>
      route.fulfill({
        headers: { etag: '"r1"' },
        json: {
          revision: 1,
          open: [
            {
              id: "11111111-1111-4111-8111-111111111111",
              type: "BORROW",
              itemId: "ITM-0001",
              itemName: "Gaffer Tape",
              unit: "roll",
              quantity: 1,
              personName: "Example Borrower",
              studentId: "21000115",
              purpose: "USC",
              reason: "Event setup",
              returnOutcome: null,
              note: null,
              returnBy: null,
              occurredAt: "2026-12-01T08:00:00.000Z",
              receivedAt: "2026-12-01T08:00:00.000Z",
              deviceTime: "2026-12-01T08:00:00.000Z",
              loanId: null,
              applied: 0,
              review: "NEW_ITEM",
              hasPhoto: 0,
              resolvedAt: null,
              resolutionNote: null,
              resolvedBy: null,
              device: "dev-1",
              network: "net-1"
            }
          ],
          stockIssues: [],
          recent: [],
          candidates: [],
          locationReports: [],
          enabledItems: 1
        }
      })
    );

    await page.setViewportSize({ width, height: 844 });
    await page.goto("/staff/kits");
    await expect(page.locator(".kit-row")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

    await page.goto("/staff/locations");
    await expect(page.locator(".place-row")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

    await page.goto("/staff/self-service");
    await expect(page.locator(".review-card")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}

test("S5 Administration System wraps 5-cell tabs without sideways scroll in light and dark mode", async ({ page }) => {
  await mockStaffSession(page);
  await page.route("**/api/staff/admin/system", (route) =>
    route.fulfill({
      json: {
        checkedAt: "2026-12-09T00:00:00.000Z",
        build: {
          version: "6116f9e7cb61",
          commit: "b35b2d2c16bbb48e3c6b134de07627cc8530e56e",
          builtAt: "2026-12-09T00:00:00.000Z",
          migrations: ["0001_core.sql"],
          product: { version: "V1.16.20", sourceCommit: "b35b2d2c16bbb48e3c6b134de07627cc8530e56e", changes: ["Note one.", "Note two."] }
        },
        database: { ok: true, ms: 2, migrations: { applied: 31, latest: "0031_retention_photo_cleanup.sql", latestAppliedAt: "2026-12-08T00:00:00.000Z", pending: [] } },
        storage: [
          { id: "EVIDENCE", label: "Loan photos", holds: "Photos taken when something is lent.", ok: true, ms: 4 },
          { id: "CATALOG_MEDIA", label: "Catalog pictures", holds: "Item and place pictures.", ok: true, ms: 3 },
          { id: "STAFF_IDS", label: "Staff ID scans", holds: "Official ID scans.", ok: true, ms: 3 }
        ],
        selfService: "open",
        assist: { on: true, available: true, neuronsToday: 12, band: "NORMAL", stopAt: 9500 },
        cleanup: { on: false, available: true, sentThisMonth: 0, monthlyCap: 500 }
      }
    })
  );

  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto("/staff/admin");
  await expect(page.locator("#system-summary")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);

  const tabsOverflow = await page.locator(".admin-tabs").evaluate((el) => el.scrollWidth > el.clientWidth);
  expect(tabsOverflow).toBe(false);

  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});
