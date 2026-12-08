import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker, { type Env } from "../src/worker";
import { classifyError, costLine, newRequestId, startCost } from "../src/measure";
import { hashPassword } from "../src/session";
import { memoryR2, migratedD1 } from "./d1-sqlite";

const origin = "https://hub.example.test";
let env: Env;
let sqlite: ReturnType<typeof migratedD1>["sqlite"];
let staffCookie: string;

const call = (path: string, init: RequestInit = {}) => worker.fetch(new Request(`${origin}${path}`, init), env);
const as = (cookie: string, path: string, method = "GET") => call(path, { method, headers: { origin, cookie } });

beforeEach(async () => {
  const database = migratedD1();
  sqlite = database.sqlite;
  env = {
    DB: database.d1,
    EVIDENCE: memoryR2().bucket,
    CATALOG_MEDIA: memoryR2().bucket,
    STAFF_IDS: memoryR2().bucket,
    ASSETS: { fetch: async () => new Response("asset") } as unknown as Fetcher,
    SESSION_SECRET: "test-secret"
  };
  sqlite
    .prepare("INSERT INTO staff_accounts(id, username, display_name, password_hash, role) VALUES(?, ?, ?, ?, ?)")
    .run("ACC-OBS", "obs.staff", "Obs Staff", await hashPassword("correct horse battery"), "STAFF");
  const login = await call("/api/staff/login", {
    method: "POST",
    headers: { origin, "content-type": "application/json", "cf-connecting-ip": "ip-obs" },
    body: JSON.stringify({ username: "obs.staff", password: "correct horse battery" })
  });
  staffCookie = login.headers.get("set-cookie")!.split(";")[0]!;
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("RTV3-01-F4 observability & correlation contract (#101)", () => {
  it("generates 12-hex request IDs and classifies errors cleanly", () => {
    const id = newRequestId();
    expect(id).toMatch(/^[0-9a-f]{12}$/);
    expect(classifyError(null, 401)).toBe("AUTH");
    expect(classifyError(null, 403)).toBe("FORBIDDEN");
    expect(classifyError(null, 404)).toBe("NOT_FOUND");
    expect(classifyError(null, 409)).toBe("CONFLICT");
    expect(classifyError(null, 429)).toBe("RATE_LIMITED");
    expect(classifyError(null, 400)).toBe("INPUT");
    expect(classifyError(new Error("D1_ERROR: SQLITE_BUSY"))).toBe("DATABASE");
    expect(classifyError(new Error("R2 bucket unreachable"))).toBe("STORAGE");
    expect(classifyError(new Error("fetch timeout"))).toBe("UPSTREAM");
    expect(classifyError(new Error("unexpected"))).toBe("INTERNAL");

    const cost = startCost();
    expect(costLine("/api/staff/inventory", "GET", 304, null, cost, { requestId: id })).toBeNull();
    expect(costLine("/api/staff/inventory", "GET", 403, null, cost, { requestId: id, errorClass: "FORBIDDEN" })).toMatchObject({
      event: "staff_request",
      requestId: id,
      errorClass: "FORBIDDEN",
      status: 403
    });
  });

  it("attaches X-Request-Id to public and staff API responses and logs structured staff telemetry without PII", async () => {
    const logs: Array<Record<string, unknown>> = [];
    vi.spyOn(console, "log").mockImplementation((entry: unknown) => {
      if (entry && typeof entry === "object") logs.push(entry as Record<string, unknown>);
    });

    const pub = await call("/api/public/catalog");
    expect(pub.status).toBe(200);
    expect(pub.headers.get("x-request-id")).toMatch(/^[0-9a-f]{12}$/);

    const unauth = await call("/api/staff/session");
    expect(unauth.status).toBe(401);
    const unauthId = unauth.headers.get("x-request-id");
    expect(unauthId).toMatch(/^[0-9a-f]{12}$/);
    expect(logs.at(-1)).toMatchObject({ event: "staff_request", route: "signed-out", status: 401, requestId: unauthId, errorClass: "AUTH" });

    const ok = await as(staffCookie, "/api/staff/inventory");
    expect(ok.status).toBe(200);
    const okId = ok.headers.get("x-request-id");
    expect(okId).toMatch(/^[0-9a-f]{12}$/);
    expect(ok.headers.get("server-timing")).toMatch(/^d1;dur=\d+;desc="\d+ calls"/);
    expect(logs.at(-1)).toMatchObject({ event: "staff_request", route: "/api/staff/inventory", status: 200, requestId: okId });
    expect(logs.at(-1)).not.toHaveProperty("errorClass");
  });

  it("logs typed failure classes with requestId and returns a safe support reference on unexpected 500 errors", async () => {
    const errors: Array<{ tag: unknown; data: Record<string, unknown> }> = [];
    vi.spyOn(console, "error").mockImplementation((tag: unknown, data: unknown) => {
      errors.push({ tag, data: (data ?? {}) as Record<string, unknown> });
    });

    env.DB = {
      prepare: () => {
        throw new Error("D1_ERROR: secret-table-internal-detail");
      }
    } as unknown as D1Database;

    const res = await call("/api/public/catalog?secret=abc");
    expect(res.status).toBe(500);
    const reqId = res.headers.get("x-request-id");
    expect(reqId).toMatch(/^[0-9a-f]{12}$/);
    const body = (await res.json()) as { error: string; requestId: string };
    expect(body).toEqual({ error: "The service is temporarily unavailable.", requestId: reqId });
    expect(JSON.stringify(body)).not.toContain("secret-table-internal-detail");

    expect(errors.at(-1)).toMatchObject({
      tag: "request_failed",
      data: { requestId: reqId, path: "/api/public/catalog", errorClass: "DATABASE" }
    });
  });
});
