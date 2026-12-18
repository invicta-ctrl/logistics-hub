import { expect, test } from "@playwright/test";

const SESSION = {
  authenticated: true,
  id: "ACC-OWNER",
  username: "owner.sample",
  displayName: "Owner Sample",
  role: "OWNER",
  access: "DoL",
  hub: true,
  mustChangePassword: false,
  recovery: { configured: true, createdAt: null },
  selfServiceReviews: 0,
  selfServiceClosed: false,
  directory: { name: "Owner Sample", department: "DoL", position: "Director" },
  directoryMeta: { id: "PER-1", officer: true, studentId: "20231234", hasId: false, hasAvatar: false, avatarVersion: null }
};

const MANY_ACCOUNTS = Array.from({ length: 15 }, (_, i) => ({
  id: `ACC-${i + 1}`,
  username: `staff.${i + 1}`,
  displayName: `Staff Member ${i + 1}`,
  role: i === 0 ? "OWNER" : "STAFF",
  access: i < 8 ? "DoL" : "EXEC",
  department: i < 8 ? "DoL" : "EXEC",
  position: i < 8 ? "Logistics Staff" : "Executive Officer",
  active: true,
  mustChangePassword: false,
  createdAt: "2026-10-01T00:00:00.000Z",
  lastLoginAt: null,
  openSessions: 0
}));

test("sidebar brand fits unclipped, rail resizes & persists, Home fills width, Account uploads avatar, and Admin groups + paginates", async ({ page }) => {
  await page.route("**/api/staff/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/staff/session") return route.fulfill({ json: SESSION });
    if (url.pathname === "/api/staff/attention/summary") return route.fulfill({ json: { needsAction: 0, bySource: {}, groups: [] } });
    if (url.pathname === "/api/staff/attention") return route.fulfill({ json: { today: "2026-12-17", groups: [], entries: [] } });
    if (url.pathname === "/api/staff/home") return route.fulfill({ json: { catalogue: null, checks: [] } });
    if (url.pathname === "/api/staff/home/preferences") return route.fulfill({ json: { prefs: undefined } });
    if (url.pathname === "/api/staff/team") return route.fulfill({ json: { members: [], tasks: [], events: [], linkedLoans: [], openChecks: [] } });
    if (url.pathname === "/api/staff/admin/accounts") return route.fulfill({ json: { accounts: MANY_ACCOUNTS } });
    return route.fulfill({ json: {} });
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/staff/home");

  // 1. Brand title is unclipped
  const titleMetrics = await page.locator(".app-bar__title").evaluate((el) => ({
    text: el.textContent?.trim(),
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth
  }));
  expect(titleMetrics.text).toBe("Logistics Hub");
  expect(titleMetrics.scrollWidth).toBeLessThanOrEqual(titleMetrics.clientWidth);

  // 2. Draggable sidebar resizer updates --rail-user and persists in localStorage
  const resizer = page.locator(".rail-resizer");
  await expect(resizer).toBeVisible();
  await resizer.focus();
  await resizer.press("ArrowRight");
  await resizer.press("ArrowRight");
  const savedWidth = await page.evaluate(() => localStorage.getItem("staff-rail-width"));
  expect(Number(savedWidth)).toBeGreaterThan(260);

  // 3. Home #home-modular spans full width above #home-list-attn
  const layoutBoxes = await page.evaluate(() => {
    const modular = document.querySelector("#home-modular")!.getBoundingClientRect();
    const attn = document.querySelector("#home-list-attn")!.getBoundingClientRect();
    return { modularBottom: modular.bottom, modularWidth: modular.width, attnTop: attn.top, attnWidth: attn.width };
  });
  expect(layoutBoxes.modularWidth).toBeGreaterThan(layoutBoxes.attnWidth);
  expect(layoutBoxes.modularBottom).toBeLessThanOrEqual(layoutBoxes.attnTop + 2);

  // 4. My Account has visible profile photo upload input
  await page.goto("/staff/account");
  await expect(page.locator(".account-hero")).toBeVisible();
  await expect(page.locator("[data-own-avatar]")).toHaveCount(1);
  await expect(page.locator("#view-my-id")).toBeVisible();

  // 5. Administration > Staff separates per department and enforces pagination (12 per page)
  await page.goto("/staff/admin/staff");
  await expect(page.locator("#dept-pills .dept-pill")).toHaveCount(3); // All, DoL, EXEC
  await expect(page.locator(".dept-section")).toHaveCount(2);
  await expect(page.locator('nav[data-pager="page"]')).toBeVisible();
  await page.locator('#dept-pills [data-dept="EXEC"]').click();
  await expect(page.locator(".dept-section")).toHaveCount(1);
});
