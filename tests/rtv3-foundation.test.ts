import { describe, expect, it } from "vitest";
import { migratedD1 } from "./d1-sqlite";
import { assistStatus } from "../src/ambient-assist";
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
});
