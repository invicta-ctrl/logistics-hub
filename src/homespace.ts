import { type Account } from "./accounts";
import { defaultHomespacePrefs, parseHomespacePrefs } from "./homespace-policy";
import { InputError } from "./inventory";

export async function getHomespacePrefs(db: D1Database, accountId: string) {
  const row = await db.prepare("SELECT layout_json AS layoutJson, updated_at AS updatedAt FROM staff_homespace_prefs WHERE account_id = ?")
    .bind(accountId).first<{ layoutJson: string; updatedAt: string }>();
  if (!row) return { prefs: defaultHomespacePrefs(), updatedAt: null };
  try {
    return { prefs: parseHomespacePrefs(JSON.parse(row.layoutJson)), updatedAt: row.updatedAt };
  } catch {
    return { prefs: defaultHomespacePrefs(), updatedAt: row.updatedAt };
  }
}

export async function saveHomespacePrefs(db: D1Database, actor: Account, input: unknown) {
  if (!input || typeof input !== "object") throw new InputError(400, "Invalid homespace preferences.");
  const prefs = parseHomespacePrefs(input);
  const now = new Date().toISOString();
  await db.prepare(`INSERT INTO staff_homespace_prefs(account_id, layout_json, updated_at) VALUES(?1, ?2, ?3)
    ON CONFLICT(account_id) DO UPDATE SET layout_json = ?2, updated_at = ?3`)
    .bind(actor.accountId, JSON.stringify(prefs), now).run();
  return { prefs, updatedAt: now };
}
