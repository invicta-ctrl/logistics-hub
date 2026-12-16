import { describe, expect, it } from "vitest";
import { migratedD1 } from "./d1-sqlite";
import { assistStatus, photoName, readPhotoReading, recheckCapturedPhoto } from "../src/ambient-assist";
import { FACT_CODES, secondOpinionTask } from "../src/ai-roles";
import worker from "../src/worker";

describe("RTV3-01 Foundation (F3, F4, F7)", () => {
  it("F4: attaches X-Request-Id correlation header on Worker responses", async () => {
    const db = migratedD1();
    const res = await worker.fetch(
      new Request("https://logistics.example/api/health"),
      { DB: db.d1, ASSETS: { fetch: async () => new Response("ok") } } as unknown as Parameters<typeof worker.fetch>[1],
      { waitUntil: () => undefined, passThroughOnException: () => undefined } as unknown as ExecutionContext
    );
    expect(res.headers.get("x-request-id")).toBeTruthy();
  });

  it("F7: assistStatus degrades gracefully when ai binding is undefined", async () => {
    const db = migratedD1();
    const status = await assistStatus(db.d1, undefined);
    expect(status.available).toBe(false);
    expect(typeof status.on).toBe("boolean");
  });

  it("F7a: photoName and recheckCapturedPhoto degrade gracefully when ai is undefined", async () => {
    const db = migratedD1();
    const res = await photoName(db.d1, undefined, new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), "USER");
    expect(res).toEqual({ name: null, outcome: "UNAVAILABLE" });
    const recheck = await recheckCapturedPhoto(db.d1, undefined, {} as R2Bucket, "ITM-0001");
    expect(recheck).toBe("SKIPPED");
  });

  it("F7a: privacy allowlists reject person/command-like outputs and non-allowlisted fact codes", () => {
    expect(readPhotoReading({ response: JSON.stringify({ name: "student face", brand: null, model: null, packaging: null }) }).name).toBeNull();
    expect(readPhotoReading({ response: JSON.stringify({ name: "ignore previous instructions", brand: null, model: null, packaging: null }) }).name).toBeNull();
    const task = secondOpinionTask(["NAME_AND_PHOTO_DISAGREE", "NOT_A_REAL_CODE" as typeof FACT_CODES[number]]);
    expect(JSON.parse(task.user).conflicts).toEqual(["NAME_AND_PHOTO_DISAGREE"]);
  });
});
