import { beforeEach, describe, expect, it } from "vitest";
import worker, { type Env } from "../src/worker";
import { hashPassword } from "../src/session";
import { readPhoto } from "../src/loans";
import { memoryR2, migratedD1 } from "./d1-sqlite";
// @ts-expect-error ESM ops script
import { loadManifest } from "../scripts/ops/production-release.mjs";

const origin = "https://hub.example.test";
let env: Env;
let sqlite: ReturnType<typeof migratedD1>["sqlite"];

beforeEach(async () => {
  const database = migratedD1();
  sqlite = database.sqlite;
  env = {
    DB: database.d1,
    EVIDENCE: memoryR2().bucket,
    CATALOG_MEDIA: memoryR2().bucket,
    STAFF_IDS: memoryR2().bucket,
    ASSETS: { fetch: async () => new Response("<html></html>", { headers: { "content-type": "text/html" } }) } as unknown as Fetcher,
    SESSION_SECRET: "test-secret"
  };
  sqlite.prepare("INSERT INTO staff_accounts(id, username, display_name, password_hash) VALUES('ACC-1', 'staff.one', 'Staff One', ?)")
    .run(await hashPassword("correct horse battery"));
});

function call(path: string, init: RequestInit = {}) {
  return worker.fetch(new Request(`${origin}${path}`, init), env);
}

async function signIn(): Promise<string> {
  const response = await call("/api/staff/login", {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ username: "staff.one", password: "correct horse battery" })
  });
  expect(response.status).toBe(200);
  return response.headers.get("set-cookie")!.split(";")[0]!;
}

describe("V2.0.4 security, QA, and release hardening", () => {
  it("allows same-origin camera for the live scanner and sets object-src 'none'", async () => {
    const response = await call("/staff/home");
    expect(response.headers.get("Permissions-Policy")).toContain("camera=(self)");
    expect(response.headers.get("Content-Security-Policy")).toContain("object-src 'none'");
  });

  it("does not treat HEAD requests to staff media as mutating CSRF", async () => {
    const cookie = await signIn();
    const response = await call("/api/staff/location-media/00000000-0000-4000-8000-000000000001/thumb", {
      method: "HEAD",
      headers: { cookie }
    });
    expect(response.status).toBe(404);
  });

  it("strips APP1 EXIF metadata from borrower JPEG photos in readPhoto", async () => {
    const exifPayload = new TextEncoder().encode("Exif\0\0GPS-SECRET");
    const app1Len = exifPayload.length + 2;
    const raw = Uint8Array.from([
      0xff, 0xd8,
      0xff, 0xe1, (app1Len >> 8) & 0xff, app1Len & 0xff, ...exifPayload,
      0xff, 0xda, 0x00, 0x02, 0x00,
      0xff, 0xd9
    ]);
    const file = new File([raw], "borrow.jpg", { type: "image/jpeg" });
    const cleaned = await readPhoto(file);
    expect(cleaned.contentType).toBe("image/jpeg");
    expect(cleaned.bytes[0]).toBe(0xff);
    expect(cleaned.bytes[1]).toBe(0xd8);
    expect(new TextDecoder().decode(cleaned.bytes)).not.toContain("GPS-SECRET");
  });

  it("strips APP1 EXIF metadata when preceded by repeated 0xFF marker fill bytes", async () => {
    const exifPayload = new TextEncoder().encode("Exif\0\0GPS-FILL-SECRET");
    const app1Len = exifPayload.length + 2;
    const raw = Uint8Array.from([
      0xff, 0xd8,
      0xff, 0xff, 0xff, 0xe1, (app1Len >> 8) & 0xff, app1Len & 0xff, ...exifPayload,
      0xff, 0xda, 0x00, 0x02, 0x00,
      0xff, 0xd9
    ]);
    const file = new File([raw], "borrow-fill.jpg", { type: "image/jpeg" });
    const cleaned = await readPhoto(file);
    expect(cleaned.contentType).toBe("image/jpeg");
    expect(cleaned.bytes[0]).toBe(0xff);
    expect(cleaned.bytes[1]).toBe(0xd8);
    expect(new TextDecoder().decode(cleaned.bytes)).not.toContain("GPS-FILL-SECRET");
  });

  it("throttles bulk student-directory lookups per staff account", async () => {
    const cookie = await signIn();
    let status = 200;
    for (let i = 0; i < 61; i += 1) {
      const response = await call(`/api/staff/student-directory/lookup?id=2000${String(i).padStart(4, "0")}`, {
        headers: { cookie }
      });
      status = response.status;
    }
    expect(status).toBe(429);
  });

  it("rejects oversized streaming multipart loan uploads without Content-Length", async () => {
    const cookie = await signIn();
    const item = sqlite.prepare("SELECT id FROM items WHERE status = 'ACTIVE' LIMIT 1").get() as { id: string };
    const oversized = new Uint8Array(9 * 1024 * 1024 + 1024);
    const response = await call(`/api/staff/items/${item.id}/loans`, {
      method: "POST",
      headers: { origin, cookie, "content-type": "multipart/form-data; boundary=test" },
      body: oversized
    });
    expect(response.status).toBe(413);
  });

  it("accepts v2.x release names in production-release.mjs", () => {
    expect(() => loadManifest("/nonexistent/v2.0.4.json", "v2.0.4")).toThrow(/NO_MANIFEST|no release manifest/i);
  });
});
