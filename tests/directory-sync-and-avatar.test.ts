import { beforeEach, describe, expect, it } from "vitest";
import worker, { type Env } from "../src/worker";
import { hashPassword } from "../src/session";
import { memoryR2, migratedD1 } from "./d1-sqlite";
import { jpeg } from "./jpeg";

const origin = "https://hub.example.test";
let env: Env;
let sqlite: ReturnType<typeof migratedD1>["sqlite"];
let ownerCookie: string;
let staffCookie: string;
let officerCookie: string;

const as = (cookie: string, path: string, method = "GET", body?: unknown) =>
  worker.fetch(
    new Request(`${origin}${path}`, {
      method,
      headers: { origin, cookie, ...(body instanceof FormData ? {} : { "content-type": "application/json" }) },
      body: body instanceof FormData ? body : body === undefined ? undefined : JSON.stringify(body)
    }),
    env
  );

async function seedAccount(id: string, username: string, role: string, accessGroup?: string) {
  sqlite.prepare("INSERT INTO staff_accounts(id, username, display_name, password_hash, role) VALUES(?, ?, ?, ?, ?)")
    .run(id, username, username, await hashPassword("correct horse battery"), role);
  if (accessGroup) {
    sqlite.prepare("INSERT INTO system_settings(key, value, updated_at) VALUES(?, ?, ?)").run(`account_access:${id}`, accessGroup, new Date().toISOString());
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
  ownerCookie = await seedAccount("ACC-OWNER", "owner.sync", "OWNER");
  staffCookie = await seedAccount("ACC-STAFF", "staff.sync", "STAFF");
  officerCookie = await seedAccount("ACC-OFFICER", "officer.sync", "STAFF", "OFFICER");
});

describe("USC 2627 Directory sync, standalone avatars, and self-access My USC ID", () => {
  it("previews and applies 2627 roster sync: adds new members, updates existing, soft-deactivates removed, and removes their ID scans", async () => {
    const now = new Date().toISOString();
    const oldId = "PER-11111111-1111-4111-8111-111111111111";
    const keepId = "PER-22222222-2222-4222-8222-222222222222";
    const oldMedia = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

    sqlite.prepare("INSERT INTO staff_directory(id, full_name, department, position, officer, student_id, active, account_id, created_at, updated_at) VALUES(?, ?, ?, ?, 0, ?, 1, ?, ?, ?)")
      .run(oldId, "Sample Removed Member", "DoL", "Staff", "20900001", "ACC-STAFF", now, now);
    sqlite.prepare("INSERT INTO staff_id_cards(person_id, media_id, front_width, front_height, back_width, back_height, created_at) VALUES(?, ?, 100, 100, 100, 100, ?)")
      .run(oldId, oldMedia, now);
    sqlite.prepare("INSERT INTO staff_directory(id, full_name, department, position, officer, student_id, active, created_at, updated_at) VALUES(?, ?, ?, ?, 0, ?, 1, ?, ?)")
      .run(keepId, "Sample Existing Member", "DoL", "Old Role", "20900002", now, now);

    // Non-owner cannot sync
    expect((await as(staffCookie, "/api/staff/admin/directory/sync/preview", "POST", { entries: [] })).status).toBe(403);

    const roster = {
      entries: [
        { name: "Member, Sample Existing", department: "DoL", position: "Executive Staff", officer: false, studentId: "20900002" },
        { name: "Director, Sample New", department: "SEC", position: "Secretary-General", officer: true, studentId: "20900003" }
      ]
    };

    const previewRes = await as(ownerCookie, "/api/staff/admin/directory/sync/preview", "POST", roster);
    expect(previewRes.status).toBe(200);
    const preview = await previewRes.json() as { add: unknown[]; update: unknown[]; deactivate: Array<{ id: string }>; flaggedAccounts: Array<{ accountId: string }> };
    expect(preview.add).toHaveLength(1);
    expect(preview.update).toHaveLength(1);
    expect(preview.deactivate).toHaveLength(1);
    expect(preview.deactivate[0]!.id).toBe(oldId);
    expect(preview.flaggedAccounts).toHaveLength(1);
    expect(preview.flaggedAccounts[0]!.accountId).toBe("ACC-STAFF");

    const applyRes = await as(ownerCookie, "/api/staff/admin/directory/sync/apply", "POST", roster);
    expect(applyRes.status).toBe(200);
    const applied = await applyRes.json() as { added: number; updated: number; deactivated: number; idsRemoved: number };
    expect(applied).toMatchObject({ added: 1, updated: 1, deactivated: 1, idsRemoved: 1 });

    const oldRow = sqlite.prepare("SELECT active FROM staff_directory WHERE id = ?").get(oldId) as { active: number };
    expect(oldRow.active).toBe(0);
    const oldCard = sqlite.prepare("SELECT * FROM staff_id_cards WHERE person_id = ?").get(oldId);
    expect(oldCard).toBeUndefined();
  });

  it("supports standalone profile photos without ID scans and lets linked users open only their own USC ID", async () => {
    const createRes = await as(ownerCookie, "/api/staff/admin/directory", "POST", {
      name: "Sample Officer Portrait",
      department: "OfP",
      position: "Officer",
      officer: true,
      studentId: "20912345"
    });
    expect(createRes.status).toBe(201);
    const { id } = await createRes.json() as { id: string };

    // Upload standalone avatar without any ID card
    const fd = new FormData();
    fd.append("avatar", new File([jpeg({ width: 64, height: 64 })], "portrait.jpg", { type: "image/jpeg" }));
    const putAvatarRes = await as(ownerCookie, `/api/staff/admin/directory/${id}/avatar`, "PUT", fd);
    expect(putAvatarRes.status).toBe(200);

    // Admin can fetch avatar
    const getAvatarRes = await as(ownerCookie, `/api/staff/admin/directory/${id}/avatar`);
    expect(getAvatarRes.status).toBe(200);
    expect(getAvatarRes.headers.get("cache-control")).toBe("private, no-store");

    // Staff cannot fetch admin directory avatar
    expect((await as(staffCookie, `/api/staff/admin/directory/${id}/avatar`)).status).toBe(403);

    // Link officer account to this profile
    expect((await as(ownerCookie, `/api/staff/admin/directory/${id}/account`, "PUT", { accountId: "ACC-OFFICER" })).status).toBe(200);

    // Non-hub officer CAN view their own linked USC ID + avatar via /api/staff/me/id
    const ownRes = await as(officerCookie, "/api/staff/me/id");
    expect(ownRes.status).toBe(200);
    const ownData = await ownRes.json() as { person: { id: string; hasAvatar: boolean; hasId: boolean }; card: null };
    expect(ownData.person.id).toBe(id);
    expect(ownData.person.hasAvatar).toBe(true);
    expect(ownData.card).toBeNull();

    const ownAvatarRes = await as(officerCookie, "/api/staff/me/id/avatar");
    expect(ownAvatarRes.status).toBe(200);

    // Linked user can replace and remove their own avatar via /api/staff/me/id/avatar
    const replaceFd = new FormData();
    replaceFd.append("avatar", new File([jpeg({ width: 64, height: 64 })], "me.jpg", { type: "image/jpeg" }));
    const selfPut = await worker.fetch(
      new Request(`${origin}/api/staff/me/id/avatar`, { method: "PUT", headers: { origin, cookie: officerCookie }, body: replaceFd }),
      env
    );
    expect(selfPut.status).toBe(200);
    expect((await selfPut.json() as { hasAvatar: boolean }).hasAvatar).toBe(true);

    const selfDel = await as(officerCookie, "/api/staff/me/id/avatar", "DELETE");
    expect(selfDel.status).toBe(200);
    expect((await selfDel.json() as { hasAvatar: boolean }).hasAvatar).toBe(false);
    expect((await as(officerCookie, "/api/staff/me/id/avatar")).status).toBe(404);

    // Unlinked staff cannot view or upload any USC ID via /api/staff/me/id
    expect((await as(staffCookie, "/api/staff/me/id")).status).toBe(404);
    const unlinkedFd = new FormData();
    unlinkedFd.append("avatar", new File([jpeg({ width: 64, height: 64 })], "me.jpg", { type: "image/jpeg" }));
    const unlinkedPut = await worker.fetch(
      new Request(`${origin}/api/staff/me/id/avatar`, { method: "PUT", headers: { origin, cookie: staffCookie }, body: unlinkedFd }),
      env
    );
    expect(unlinkedPut.status).toBe(404);
  });
});
