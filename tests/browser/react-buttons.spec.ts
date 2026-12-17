import { expect, test, type Page } from "@playwright/test";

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
  directory: null
};

const TEAM_DATA = {
  members: [
    { id: "ACC-OWNER", username: "owner.sample", displayName: "Owner Sample", access: "DoL", personId: null, position: "Director", hasAvatar: false }
  ],
  tasks: [],
  events: [],
  linkedLoans: [],
  openChecks: []
};

const contrastRatio = (page: Page, selector: string) =>
  page.locator(selector).first().evaluate((el) => {
    const parse = (value: string) => (value.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
    const luminance = ([r, g, b]: number[]) => {
      const [x, y, z] = [r, g, b].map((channel) => {
        const c = channel! / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * x! + 0.7152 * y! + 0.0722 * z!;
    };
    const style = getComputedStyle(el);
    const fg = parse(style.color);
    const bg = parse(style.backgroundColor);
    const [hi, lo] = [luminance(fg), luminance(bg)].sort((a, b) => b - a);
    return {
      color: style.color,
      backgroundColor: style.backgroundColor,
      ratio: (hi! + 0.05) / (lo! + 0.05)
    };
  });

test("React primary buttons on /staff/team have crisp on-brand contrast and live status settles", async ({ page }) => {
  await page.route("**/api/staff/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/staff/session") {
      await route.fulfill({ json: SESSION });
      return;
    }
    if (url.pathname === "/api/staff/attention/summary") {
      await route.fulfill({ json: { needsAction: 0, bySource: {}, groups: [] } });
      return;
    }
    if (url.pathname === "/api/staff/team") {
      await route.fulfill({ headers: { etag: 'W/"team-1"' }, json: TEAM_DATA });
      return;
    }
    await route.fulfill({ json: {} });
  });

  await page.goto("/staff/team");
  const addEventBtn = page.getByRole("button", { name: "Add event" });
  const addTaskBtn = page.getByRole("button", { name: "Add", exact: true });
  await expect(addEventBtn).toBeVisible();
  await expect(addTaskBtn).toBeVisible();

  const lightEvent = await contrastRatio(page, 'button:has-text("Add event")');
  expect(lightEvent.color).toBe("rgb(255, 255, 255)");
  expect(lightEvent.backgroundColor).toBe("rgb(122, 20, 25)");
  expect(lightEvent.ratio).toBeGreaterThanOrEqual(4.5);

  const lightAdd = await contrastRatio(page, 'button[type="submit"]:has-text("Add")');
  expect(lightAdd.color).toBe("rgb(255, 255, 255)");
  expect(lightAdd.backgroundColor).toBe("rgb(122, 20, 25)");
  expect(lightAdd.ratio).toBeGreaterThanOrEqual(4.5);

  await expect(page.locator(".live-status")).toHaveText(/Updated /);

  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
  const darkEvent = await contrastRatio(page, 'button:has-text("Add event")');
  expect(darkEvent.color).toBe("rgb(31, 10, 13)");
  expect(darkEvent.ratio).toBeGreaterThanOrEqual(4.5);
});
