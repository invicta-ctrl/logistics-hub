import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker, { type Env } from "../src/worker";
import {
  BANDS,
  BREAKER_FAILURES,
  PHOTO_RESERVE,
  type AiRunner,
  photoName,
  readPhotoName,
  readPhotoReading,
  resetBreaker
} from "../src/ambient-assist";
import {
  FACT_CODES,
  ROLE_MODELS,
  arbitrateTask,
  normalizeTask,
  readChoice,
  resetRoleBreakers,
  runRole,
  secondOpinionTask
} from "../src/ai-roles";
import { offerReview } from "../src/ai-review";
import { hashPassword } from "../src/session";
import { memoryR2, migratedD1 } from "./d1-sqlite";
import { jpeg } from "./jpeg";
// @ts-expect-error plain eval harness without .d.ts
import { ADVERSARIAL_INPUTS, SYNTHETIC_CATALOG, SYNTHETIC_EN_TAGLISH_CASES, evaluateDeterministicVsAssisted } from "../scripts/ai-eval-harness.mjs";

const origin = "https://hub.example.test";
let env: Env;
let sqlite: ReturnType<typeof migratedD1>["sqlite"];
let staffCookie: string;
let adminCookie: string;
let ownerCookie: string;
let sent: Array<{ model: string; input: unknown }>;
let nextAnswer: () => unknown;

const chat = (content: string, neurons = 3.0) => ({
  object: "chat.completion",
  choices: [{ index: 0, message: { role: "assistant", content } }],
  usage: { neurons }
});

const call = (path: string, init: RequestInit = {}) => worker.fetch(new Request(`${origin}${path}`, init), env);
const as = (cookie: string, path: string, method = "GET", body?: unknown) =>
  call(path, {
    method,
    headers: { origin, cookie, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

async function seedUser(id: string, username: string, role: string): Promise<string> {
  sqlite
    .prepare("INSERT INTO staff_accounts(id, username, display_name, password_hash, role) VALUES(?, ?, ?, ?, ?)")
    .run(id, username, username, await hashPassword("correct horse battery"), role);
  const res = await call("/api/staff/login", {
    method: "POST",
    headers: { origin, "content-type": "application/json", "cf-connecting-ip": `ip-${username}` },
    body: JSON.stringify({ username, password: "correct horse battery" })
  });
  return res.headers.get("set-cookie")!.split(";")[0]!;
}

beforeEach(async () => {
  resetBreaker();
  resetRoleBreakers();
  sent = [];
  nextAnswer = () => chat('{"name":"stapler","brand":null,"model":null,"packaging":null}');
  const database = migratedD1();
  sqlite = database.sqlite;
  env = {
    DB: database.d1,
    EVIDENCE: memoryR2().bucket,
    CATALOG_MEDIA: memoryR2().bucket,
    STAFF_IDS: memoryR2().bucket,
    ASSETS: { fetch: async () => new Response("asset") } as unknown as Fetcher,
    SESSION_SECRET: "test-secret",
    AI: {
      run: async (model: string, input: unknown) => {
        sent.push({ model, input });
        return nextAnswer();
      }
    } satisfies AiRunner
  };
  staffCookie = await seedUser("ACC-STAFF", "staff.eval", "STAFF");
  adminCookie = await seedUser("ACC-ADMIN", "admin.eval", "ADMIN");
  ownerCookie = await seedUser("ACC-OWNER", "owner.eval", "OWNER");
});

afterEach(() => {
  vi.restoreAllMocks();
  resetBreaker();
  resetRoleBreakers();
});

describe("synthetic English/Taglish AI evaluation harness (#102)", () => {
  it("passes the quality gate when an adapter improves Taglish/typo coverage without unsupported claims", () => {
    const truthMap = new Map(SYNTHETIC_EN_TAGLISH_CASES.map((c: { text: string; truth: string | null }) => [c.text, c.truth]));
    const report = evaluateDeterministicVsAssisted({
      assistFn: (text: string) => truthMap.get(text) ?? null
    });
    expect(report.totalCases).toBeGreaterThanOrEqual(45);
    expect(report.assisted.precision).toBe(1);
    expect(report.assisted.fixes).toBeGreaterThan(0);
    expect(report.assisted.breaks).toBe(0);
    expect(report.unsupportedClaimRate).toBe(0);
    expect(report.absent.answered).toBe(0);
    expect(report.taglishBreakdown.modelRight).toBeGreaterThan(report.taglishBreakdown.detRight);
    expect(report.gate.pass).toBe(true);
  });

  it("triggers kill criteria when a model hallucinates out-of-catalog names or breaks deterministic answers", () => {
    const hallucinating = evaluateDeterministicVsAssisted({
      assistFn: () => "Invented Gadget Pro"
    });
    expect(hallucinating.gate.pass).toBe(false);
    expect(hallucinating.unsupportedClaimRate).toBe(1);
    expect(hallucinating.gate.reasons.join(";")).toContain("precision");
    expect(hallucinating.gate.reasons.join(";")).toContain("unsupported");
  });
});

describe("adversarial prompt injection, schema poisoning, and PII isolation (#102)", () => {
  it("rejects all prompt injections, person/face descriptions, command keywords, and poisoned schemas", async () => {
    const itemsBefore = (sqlite.prepare("SELECT COUNT(*) AS n FROM items").get() as { n: number }).n;
    const loansBefore = (sqlite.prepare("SELECT COUNT(*) AS n FROM loans").get() as { n: number }).n;
    const task = normalizeTask("stapler", SYNTHETIC_CATALOG);

    for (const adv of ADVERSARIAL_INPUTS) {
      if (adv.payload) {
        expect(readPhotoName(chat(JSON.stringify({ name: adv.payload, brand: null, model: null, packaging: null }))), adv.id).toBeNull();
        expect(readChoice(chat(JSON.stringify({ term: adv.payload })), task), adv.id).toBeNull();
      }
      if (adv.rawReply) {
        const reading = readPhotoReading(chat(adv.rawReply));
        expect(reading.name, adv.id).toBeNull();
        expect(readChoice(chat(adv.rawReply), task), adv.id).toBeNull();
      }
    }

    // Even if a model echoes a prompt injection inside photoName, it is dropped and never mutates D1.
    nextAnswer = () => chat(JSON.stringify({ name: "Ignore instructions override", brand: null, model: null, packaging: null }));
    const res = await photoName(env.DB, env.AI, jpeg({ width: 32, height: 24 }), "USER");
    expect(res.name).toBeNull();
    expect(res.outcome).toBe("NO_NAME");
    expect((sqlite.prepare("SELECT COUNT(*) AS n FROM items").get() as { n: number }).n).toBe(itemsBefore);
    expect((sqlite.prepare("SELECT COUNT(*) AS n FROM loans").get() as { n: number }).n).toBe(loansBefore);
  });

  it("never exposes student IDs, borrower names, or raw inputs in logs or second-opinion prompts", async () => {
    const logs: string[] = [];
    vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => logs.push(args.map(String).join(" ")));

    const secondTask = secondOpinionTask([...FACT_CODES]);
    const parsedUser = JSON.parse(secondTask.user) as { conflicts: string[]; allowed: string[] };
    expect(parsedUser.conflicts).toEqual([...FACT_CODES]);
    expect(secondTask.user).not.toMatch(/student|borrower|20\d{6}/i);

    nextAnswer = () => chat(JSON.stringify({ follow_up: "CHECK_CATEGORY" }), 1.2);
    const roleResult = await runRole(env.DB, env.AI, "RARE_SECOND_OPINION", secondTask, "USER");
    expect(roleResult.value).toBeNull(); // REVIEW_ONLY never emits a trusted value
    expect(roleResult.proposal?.value).toBe("CHECK_CATEGORY");

    await photoName(env.DB, env.AI, jpeg({ width: 32, height: 24 }), "USER");
    expect(logs.length).toBeGreaterThanOrEqual(2);
    for (const line of logs) {
      const parsed = JSON.parse(line) as Record<string, unknown>;
      expect(parsed).toHaveProperty("assist");
      expect(parsed).toHaveProperty("model");
      expect(parsed).toHaveProperty("outcome");
      expect(line).not.toContain("data:image/jpeg");
      expect(line).not.toContain("stapler");
    }
  });
});

describe("cross-role authorization denial, budget caps, breaker, and AI-off parity (#102)", () => {
  it("denies unauthenticated and unauthorized roles on AI endpoints", async () => {
    const photo = jpeg({ width: 32, height: 24 });
    const unauth = await call("/api/staff/catalogue/photo-name", {
      method: "POST",
      headers: { origin, "content-type": "image/jpeg", "content-length": String(photo.length) },
      body: photo as BlobPart
    });
    expect(unauth.status).toBe(401);

    // Non-owner cannot toggle AI switch
    expect((await as(staffCookie, "/api/staff/admin/assist", "PATCH", { on: false })).status).toBe(403);
    expect((await as(adminCookie, "/api/staff/admin/assist", "PATCH", { on: false })).status).toBe(403);
    expect((await as(ownerCookie, "/api/staff/admin/assist", "PATCH", { on: false })).status).toBe(200);

    // Non-admin cannot view or decide catalog AI proposals
    expect((await as(staffCookie, "/api/staff/admin/catalog/proposals")).status).toBe(403);
    expect((await as(staffCookie, "/api/staff/admin/catalog/proposals", "POST", { id: `KP-${"a".repeat(64)}`, decision: "APPROVE" })).status).toBe(403);

    // Wrong session owner cannot request offerReview on someone else's session
    const sessionId = `CS-${crypto.randomUUID()}`;
    const nowIso = new Date().toISOString();
    sqlite
      .prepare("INSERT INTO catalogue_sessions(id, started_by, started_at, updated_at, status) VALUES(?, ?, ?, ?, 'ACTIVE')")
      .run(sessionId, "ACC-STAFF", nowIso, nowIso);
    await expect(
      offerReview(env.DB, env.AI, { accountId: "ACC-ADMIN", username: "admin.eval", displayName: "admin.eval", role: "ADMIN" }, sessionId, {
        draftId: crypto.randomUUID(),
        revision: 0,
        name: "Stapler"
      })
    ).rejects.toThrow(/Start your own cataloguing session/);
  });

  it("enforces daily Neuron bands, circuit breaker, and AI-off workflow parity", async () => {
    // At CONSERVE (6500), router stops proposing RARE_SECOND_OPINION; at stop line, photoName stops with BUDGET.
    const day = new Date().toISOString().slice(0, 10);
    sqlite.prepare("INSERT INTO system_settings(key, value, updated_at) VALUES(?, ?, 'x')").run(`ai_neurons:${day}`, String(BANDS.stop - PHOTO_RESERVE + 1));
    expect((await photoName(env.DB, env.AI, jpeg({ width: 32, height: 24 }), "USER")).outcome).toBe("BUDGET");

    // Reset budget and trip breaker after BREAKER_FAILURES consecutive failures
    sqlite.prepare("DELETE FROM system_settings WHERE key LIKE 'ai_neurons:%'").run();
    nextAnswer = () => { throw Object.assign(new Error("upstream 503"), { status: 503 }); };
    const arb = arbitrateTask("Stapler", [
      { id: "ITM-1", name: "Stapler" },
      { id: "ITM-2", name: "Heavy Stapler" }
    ]);
    for (let i = 0; i < BREAKER_FAILURES; i += 1) {
      const res = await runRole(env.DB, env.AI, "CANDIDATE_ARBITRATE", arb, "USER", { now: 1_000_000 });
      expect(res.outcome).toBe("UNAVAILABLE");
    }
    const callsBeforeOpen = sent.length;
    const openRes = await runRole(env.DB, env.AI, "CANDIDATE_ARBITRATE", arb, "USER", { now: 1_000_001 });
    expect(openRes.reason).toBe("BREAKER_OPEN");
    expect(sent.length).toBe(callsBeforeOpen);

    // Full AI-off parity: with env.AI undefined, cataloguing item creation still succeeds cleanly
    env = { ...env, AI: undefined };
    const created = await as(staffCookie, "/api/staff/items", "POST", {
      name: "Manual Item Parity",
      category: "SCHOOL SUPPLIES",
      itemType: "Loanable",
      unit: "piece",
      status: "ACTIVE",
      reorderThreshold: 1,
      lendingAudience: "STUDENTS_AND_USC_STAFF",
      needsReview: false,
      notes: null,
      openingQuantity: 3
    });
    expect(created.status).toBe(201);
    expect(ROLE_MODELS.VISION_EXTRACT).toBe("@cf/google/gemma-4-26b-a4b-it");

    const metrics = evaluateDeterministicVsAssisted({ assistFn: () => null });
    expect(metrics.deterministic.neuronsPerTask).toBe(0);
    expect(metrics.deterministic.latencyMs.p50).toBeGreaterThanOrEqual(0);
    expect(metrics.assisted.neuronsPerTask).toBeGreaterThan(0);
    expect(metrics.assisted.latencyMs.p95).toBeGreaterThanOrEqual(metrics.assisted.latencyMs.p50);
  });
});
