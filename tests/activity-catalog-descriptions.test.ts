import { expect, it } from "vitest";
import { activityCsv, activityPage, parseActivityQuery } from "../src/activity";
import { ACTIVITY_TITLES } from "../src/catalog-policy";
import { migratedD1 } from "./d1-sqlite";

it("reports specific catalog actions from historical audit rows without exposing raw details", async () => {
  const { d1, sqlite } = migratedD1();
  try {
    sqlite.prepare("INSERT INTO items(id, name, category, item_type, unit) VALUES(?, ?, 'SUPPLIES', 'Loanable', 'piece')").run("ITM-TEST-ACTIVITY", "Fixture Table");
    const cases = [
      ["AI_REVIEW_OFFERED", "CATALOGUE", "AR-fixture", {}, "requested a catalog suggestion"],
      ["AI_REVIEW_RESOLVED", "CATALOGUE", "AR-fixture", { outcome: "ABSTAIN", observed: "synthetic fixture text" }, "completed a catalog suggestion check without a suggestion"],
      ["AI_REVIEW_FEEDBACK", "CATALOGUE", "AR-fixture", { decision: "CORRECT", observed: "synthetic fixture text" }, "corrected a catalog suggestion"],
      ["AI_KNOWLEDGE_DECIDED", "CATALOGUE", "KP-fixture", { decision: "APPROVE", status: "AWAITING_CODE_REVIEW" }, "approved a catalog knowledge proposal for code review"],
      ["ITEM_CUTOUT_ADDED", "ITEM", "ITM-TEST-ACTIVITY", {}, "removed the background from a photo of Fixture Table"],
      ["ITEM_CUTOUT_REMOVED", "ITEM", "ITM-TEST-ACTIVITY", {}, "removed the background-removed photo of Fixture Table"],
      ["POSSIBLE_DUPLICATE_KEPT", "ITEM", "ITM-TEST-ACTIVITY", {}, "kept Fixture Table as a separate item"],
      ["HISTORICAL_CATALOG_ACTION", "CATALOGUE", "legacy", {}, "HISTORICAL_CATALOG_ACTION"]
    ] as const;
    const insert = sqlite.prepare("INSERT INTO audit_log(id, created_at, action, entity_type, entity_id, details_json) VALUES(?, ?, ?, ?, ?, ?)");
    for (const [index, [action, entity, id, details]] of cases.entries()) {
      insert.run("SPECIFIC-" + index, "2099-01-01T05:59:00.000Z", action, entity, id, JSON.stringify(details));
    }
    const result = await activityPage(d1, false, { filters: { source: "CATALOG", from: "2099-01-01", to: "2099-01-01" }, cursor: null, limit: 50 });
    expect(result.events).toHaveLength(cases.length);
    for (const [action, , , , description] of cases) {
      const event = result.events.find((entry) => entry.type === action)!;
      expect(event.summary).toContain(description);
      expect(event.summary).not.toContain("Change by");
      expect(event.stockChanged).toBe(false);
    }
    const csv = activityCsv(result.events, false);
    expect(csv).toContain("corrected a catalog suggestion");
    expect(JSON.stringify(result) + csv).not.toContain("synthetic fixture text");
    const filtered = await activityPage(d1, false, { filters: { type: "AI_REVIEW_FEEDBACK" }, cursor: null, limit: 50 });
    expect(filtered.events.map((event) => event.type)).toEqual(["AI_REVIEW_FEEDBACK"]);
  } finally {
    sqlite.close();
  }
});

it("registers every newly described catalog action for the type filter", () => {
  for (const action of ["AI_REVIEW_OFFERED", "AI_REVIEW_RESOLVED", "AI_REVIEW_FEEDBACK", "AI_KNOWLEDGE_DECIDED", "ITEM_CUTOUT_ADDED", "ITEM_CUTOUT_REMOVED", "POSSIBLE_DUPLICATE_KEPT"]) {
    expect(ACTIVITY_TITLES[action], action).toBeTruthy();
    expect(parseActivityQuery(new URLSearchParams({ type: action })).filters.type).toBe(action);
  }
});
