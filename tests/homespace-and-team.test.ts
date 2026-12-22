import { beforeEach, describe, expect, it } from "vitest";
import worker, { type Env } from "../src/worker";
import { hashPassword } from "../src/session";
import { parseTeamBlocks, parseTeamWorkspaceSettings } from "../src/team-workspace-policy";
import { memoryR2, migratedD1 } from "./d1-sqlite";

const origin = "https://hub.example.test";
let env: Env;
let sqlite: ReturnType<typeof migratedD1>["sqlite"];
let staffCookie: string;
let officerCookie: string;

const as = (cookie: string, path: string, method = "GET", body?: unknown) =>
  worker.fetch(
    new Request(`${origin}${path}`, {
      method,
      headers: { origin, cookie, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body)
    }),
    env
  );

async function seedAccount(id: string, username: string, role: string, group?: string) {
  sqlite.prepare("INSERT INTO staff_accounts(id, username, display_name, password_hash, role) VALUES(?, ?, ?, ?, ?)")
    .run(id, username, username, await hashPassword("correct horse battery"), role);
  if (group) {
    sqlite.prepare("INSERT INTO system_settings(key, value, updated_at) VALUES(?, ?, ?)").run(`account_access:${id}`, group, new Date().toISOString());
  }
  const res = await worker.fetch(new Request(`${origin}/api/staff/login`, {
    method: "POST",
    headers: { origin, "content-type": "application/json", "cf-connecting-ip": `ip-${username}` },
    body: JSON.stringify({ username, password: "correct horse battery" })
  }), env);
  return res.headers.get("set-cookie")!.split(";")[0]!;
}

beforeEach(async () => {
  const db = migratedD1();
  sqlite = db.sqlite;
  env = {
    DB: db.d1,
    EVIDENCE: memoryR2().bucket,
    CATALOG_MEDIA: memoryR2().bucket,
    STAFF_IDS: memoryR2().bucket,
    ASSETS: { fetch: async () => new Response("asset") } as unknown as Fetcher,
    SESSION_SECRET: "test-secret"
  };
  staffCookie = await seedAccount("ACC-DOL", "dol.staff", "STAFF");
  officerCookie = await seedAccount("ACC-OFF", "other.officer", "STAFF", "OFFICER");
});

describe("Personal Homespace & Shared DoL Team Workspace", () => {
  it("persists per-account Homespace preferences in D1 and blocks non-hub accounts", async () => {
    expect((await as(officerCookie, "/api/staff/home/preferences")).status).toBe(403);

    const defRes = await as(staffCookie, "/api/staff/home/preferences");
    expect(defRes.status).toBe(200);
    const defData = await defRes.json() as { prefs: { layout: string; density: string } };
    expect(defData.prefs.layout).toBe("balanced");

    const saveRes = await as(staffCookie, "/api/staff/home/preferences", "PUT", {
      layout: "dense",
      density: "compact",
      mood: "paper",
      greetingNote: "Inventory week",
      widgets: [{ id: "team_tasks", visible: true }, { id: "attention", visible: false }],
      shortcuts: ["team", "items"]
    });
    expect(saveRes.status).toBe(200);

    const reloadRes = await as(staffCookie, "/api/staff/home/preferences");
    const reloaded = await reloadRes.json() as { prefs: { layout: string; density: string; mood: string; greetingNote: string } };
    expect(reloaded.prefs).toMatchObject({ layout: "dense", density: "compact", mood: "paper", greetingNote: "Inventory week" });
  });

  it("manages shared DoL tasks and calendar events linked to DoL hub accounts", async () => {
    expect((await as(officerCookie, "/api/staff/team")).status).toBe(403);

    const taskRes = await as(staffCookie, "/api/staff/team/tasks", "POST", {
      title: "Audit storeroom shelf A",
      priority: "URGENT",
      dueDate: "2026-12-20",
      assigneeId: "ACC-DOL"
    });
    expect(taskRes.status).toBe(201);
    const { id: taskId } = await taskRes.json() as { id: string };

    const eventRes = await as(staffCookie, "/api/staff/team/events", "POST", {
      title: "DoL General Inventory",
      eventDate: "2026-12-20",
      startTime: "09:00",
      category: "INVENTORY"
    });
    expect(eventRes.status).toBe(201);
    const { id: eventId } = await eventRes.json() as { id: string };

    const overviewRes = await as(staffCookie, "/api/staff/team");
    expect(overviewRes.status).toBe(200);
    const overview = await overviewRes.json() as {
      members: Array<{ id: string }>;
      tasks: Array<{ id: string; status: string }>;
      events: Array<{ id: string }>;
      linkedLoans: unknown[];
      openChecks: unknown[];
    };
    expect(overview.members.map((m) => m.id)).toEqual(["ACC-DOL"]);
    expect(overview.tasks).toHaveLength(1);
    expect(overview.events).toHaveLength(1);
    expect(Array.isArray(overview.linkedLoans)).toBe(true);
    expect(Array.isArray(overview.openChecks)).toBe(true);

    expect((await as(staffCookie, `/api/staff/team/tasks/${taskId}`, "PATCH", { status: "DONE" })).status).toBe(200);
    expect((await as(staffCookie, `/api/staff/team/events/${eventId}`, "DELETE")).status).toBe(200);
  });

  it("returns an ETag and 304 Not Modified on GET /api/staff/home/preferences", async () => {
    const first = await as(staffCookie, "/api/staff/home/preferences");
    expect(first.status).toBe(200);
    const etag1 = first.headers.get("etag");
    expect(etag1).toBeTruthy();

    const notModified = await worker.fetch(
      new Request(`${origin}/api/staff/home/preferences`, {
        headers: { origin, cookie: staffCookie, "if-none-match": etag1! }
      }),
      env
    );
    expect(notModified.status).toBe(304);

    const saved = await as(staffCookie, "/api/staff/home/preferences", "PUT", { layout: "dense" });
    expect(saved.status).toBe(200);

    const afterSave = await worker.fetch(
      new Request(`${origin}/api/staff/home/preferences`, {
        headers: { origin, cookie: staffCookie, "if-none-match": etag1! }
      }),
      env
    );
    expect(afterSave.status).toBe(200);
    expect(afterSave.headers.get("etag")).not.toBe(etag1);
  });

  it("manages shared Team workspace settings and Notion/AFFiNE-style nested pages & blocks", async () => {
    expect((await as(officerCookie, "/api/staff/team/settings")).status).toBe(403);

    const putSettings = await as(staffCookie, "/api/staff/team/settings", "PUT", {
      title: "DoL Operations HQ",
      tagline: "Shared SOPs & daily coordination",
      icon: "📦",
      coverStyle: "forest",
      pinnedAnnouncement: "Count shelf B before 5 PM",
      defaultTaskView: "board",
      quickLinks: [{ id: "ql-1", label: "Loans", href: "/staff/loans" }],
      visibleSections: ["members", "announcement", "pages", "tasks", "calendar"]
    });
    expect(putSettings.status).toBe(200);

    const rootPageRes = await as(staffCookie, "/api/staff/team/pages", "POST", {
      title: "Receiving SOP",
      icon: "📋",
      pinned: true,
      blocks: [
        { id: "b1", type: "heading1", text: "Intake Steps" },
        { id: "b2", type: "todo", text: "Verify item count", checked: false }
      ]
    });
    expect(rootPageRes.status).toBe(201);
    const rootPage = await rootPageRes.json() as { id: string };

    const childPageRes = await as(staffCookie, "/api/staff/team/pages", "POST", {
      title: "Damage Escalation",
      parentId: rootPage.id,
      blocks: [{ id: "b3", type: "callout", text: "Log in Attention immediately" }]
    });
    expect(childPageRes.status).toBe(201);
    const childPage = await childPageRes.json() as { id: string };

    const patchRes = await as(staffCookie, `/api/staff/team/pages/${rootPage.id}`, "PATCH", {
      title: "Receiving & Intake SOP",
      blocks: [
        { id: "b1", type: "heading1", text: "Intake Steps" },
        { id: "b2", type: "todo", text: "Verify item count", checked: true }
      ]
    });
    expect(patchRes.status).toBe(200);

    const overviewRes = await as(staffCookie, "/api/staff/team");
    expect(overviewRes.status).toBe(200);
    const overview = await overviewRes.json() as {
      settings: { title: string; coverStyle: string; defaultTaskView: string };
      pages: Array<{ id: string; parentId: string | null; title: string; pinned: boolean; blocks: Array<{ checked?: boolean }> }>;
    };
    expect(overview.settings.title).toBe("DoL Operations HQ");
    expect(overview.settings.coverStyle).toBe("forest");
    expect(overview.settings.defaultTaskView).toBe("board");
    expect(overview.pages).toHaveLength(2);
    const updatedRoot = overview.pages.find((p) => p.id === rootPage.id)!;
    expect(updatedRoot.title).toBe("Receiving & Intake SOP");
    expect(updatedRoot.pinned).toBe(true);
    expect(updatedRoot.blocks[1]?.checked).toBe(true);
    expect(overview.pages.find((p) => p.id === childPage.id)?.parentId).toBe(rootPage.id);

    // Deleting root archives both root and its child page.
    expect((await as(staffCookie, `/api/staff/team/pages/${rootPage.id}`, "DELETE")).status).toBe(200);
    const listAfter = await (await as(staffCookie, "/api/staff/team/pages")).json() as { pages: unknown[] };
    expect(listAfter.pages).toHaveLength(0);
  });

  it("includes team_pages widget in default Homespace preferences", async () => {
    const defRes = await as(staffCookie, "/api/staff/home/preferences");
    const defData = await defRes.json() as { prefs: { widgets: Array<{ id: string; visible: boolean }> } };
    expect(defData.prefs.widgets.some((w) => w.id === "team_pages" && w.visible)).toBe(true);
  });

  it("rejects unsafe link URLs in Team workspace policy parsers", () => {
    const blocks = parseTeamBlocks([
      { id: "ok", type: "link", text: "Items", href: "/staff/items" },
      { id: "bad-proto", type: "link", text: "Bad", href: "//evil.example/phish" },
      { id: "bad-js", type: "link", text: "JS", href: "javascript:alert(1)" }
    ]);
    expect(blocks[0]?.href).toBe("/staff/items");
    expect(blocks[1]?.href).toBeUndefined();
    expect(blocks[2]?.href).toBeUndefined();

    const settings = parseTeamWorkspaceSettings({
      quickLinks: [
        { id: "ok", label: "Loans", href: "/staff/loans" },
        { id: "bad-prefix", label: "Evil", href: "/staff-evil" },
        { id: "bad-proto", label: "Proto", href: "//evil.example" }
      ]
    });
    expect(settings.quickLinks).toEqual([{ id: "ok", label: "Loans", href: "/staff/loans" }]);
  });

  it("prevents parent cycles, rejects missing parents, and archives descendants recursively", async () => {
    const a = await (await as(staffCookie, "/api/staff/team/pages", "POST", { title: "Root A" })).json() as { id: string };
    const b = await (await as(staffCookie, "/api/staff/team/pages", "POST", { title: "Child B", parentId: a.id })).json() as { id: string };
    const c = await (await as(staffCookie, "/api/staff/team/pages", "POST", { title: "Grandchild C", parentId: b.id })).json() as { id: string };

    // Cycle A -> B -> A must be rejected.
    expect((await as(staffCookie, `/api/staff/team/pages/${a.id}`, "PATCH", { parentId: b.id })).status).toBe(400);
    // Missing parent must be rejected.
    expect((await as(staffCookie, `/api/staff/team/pages/${a.id}`, "PATCH", { parentId: "PAG-00000000-0000-4000-8000-000000000000" })).status).toBe(400);
    // Archiving A must archive B and C recursively.
    expect((await as(staffCookie, `/api/staff/team/pages/${a.id}`, "DELETE")).status).toBe(200);
    const listAfter = await (await as(staffCookie, "/api/staff/team/pages")).json() as { pages: Array<{ id: string }> };
    expect(listAfter.pages.map((p) => p.id)).toEqual([]);
    expect(c.id).toBeTruthy();
  });

  it("defaults workspace icon to DoL logo and supports multi-day, colored, tagged, editable events", async () => {
    const defSettings = parseTeamWorkspaceSettings({});
    expect(defSettings.icon).toBe("dol-logo");

    const badDate = await as(staffCookie, "/api/staff/team/events", "POST", {
      title: "Inverted range",
      eventDate: "2026-12-25",
      endDate: "2026-12-20"
    });
    expect(badDate.status).toBe(400);

    const createdRes = await as(staffCookie, "/api/staff/team/events", "POST", {
      title: "University Days",
      eventDate: "2026-12-22",
      endDate: "2026-12-25",
      startTime: "08:00",
      endTime: "17:00",
      category: "EVENT",
      color: "gold",
      tags: ["Campus", "logistics", "campus"]
    });
    expect(createdRes.status).toBe(201);
    const { id } = await createdRes.json() as { id: string };

    const overview = await (await as(staffCookie, "/api/staff/team")).json() as {
      events: Array<{ id: string; endDate: string | null; color: string | null; tags: string[]; startTime: string | null; endTime: string | null }>;
    };
    const ev = overview.events.find((e) => e.id === id);
    expect(ev).toMatchObject({
      endDate: "2026-12-25",
      color: "gold",
      tags: ["Campus", "logistics"],
      startTime: "08:00",
      endTime: "17:00"
    });

    const patchRes = await as(staffCookie, `/api/staff/team/events/${id}`, "PATCH", {
      title: "University Days Extended",
      endDate: "2026-12-26",
      color: "forest",
      tags: ["Updated"]
    });
    expect(patchRes.status).toBe(200);

    const after = await (await as(staffCookie, "/api/staff/team")).json() as {
      events: Array<{ id: string; title: string; endDate: string | null; color: string | null; tags: string[] }>;
    };
    expect(after.events.find((e) => e.id === id)).toMatchObject({
      title: "University Days Extended",
      endDate: "2026-12-26",
      color: "forest",
      tags: ["Updated"]
    });
  });
});
