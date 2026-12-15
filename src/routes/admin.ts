import { type Account, createAccount, isAdmin, listAccounts, resetPassword, revokeAccountSessions, securityActivity, updateAccount } from "../accounts";
import { readJsonObject, readOptionalString } from "../api-contracts";
import { reviewProposals, decideKnowledge } from "../ai-review";
import { aliasItems, catalogCoverage } from "../catalog-admin";
import { cleanupStatus, setCleanup } from "../item-cutout";
import { setAliases } from "../inventory";
import { eraseOldDetails, retentionPreview } from "../retention";
import { setSelfService } from "../settings";
import { studentDirectoryStatus, syncStudentDirectory } from "../student-directory";
import { systemStatus } from "../system-status";
import type { Env as WorkerEnv } from "../worker";

export interface AdminRouteDeps {
  request: Request;
  env: WorkerEnv;
  url: URL;
  path: string;
  method: string;
  account: Account;
  json: (data: unknown, status?: number, extraHeaders?: Record<string, string>) => Response;
  handleDirectory: () => Promise<Response>;
  getAssistStatus: () => Promise<unknown>;
  updateAssist: (body: unknown) => Promise<unknown>;
}

const ACCOUNT_PATH = /^\/api\/staff\/admin\/accounts\/(ACC-[A-Za-z0-9-]+)(\/password|\/sessions\/revoke)?$/;
const ALIAS_PATH = /^\/api\/staff\/admin\/catalog\/aliases\/(ITM-[A-Za-z0-9-]{1,24})$/;

export async function handleAdminRoutes({ request, env, url, path, method, account, json, handleDirectory, getAssistStatus, updateAssist }: AdminRouteDeps): Promise<Response> {
  if (!isAdmin(account)) return json({ error: "Administration requires an administrator or owner account." }, 403);
  const body = () => readJsonObject(request);

  if (path === "/api/staff/admin/accounts" && method === "GET") return json(await listAccounts(env.DB));
  if (path === "/api/staff/admin/accounts" && method === "POST") return json(await createAccount(env.DB, account, await body()), 201);
  if (path === "/api/staff/admin/activity" && method === "GET") return json(await securityActivity(env.DB));
  if (path === "/api/staff/admin/self-service" && method === "PATCH") return json(await setSelfService(env.DB, account, await body()));
  if (path === "/api/staff/admin/system" && method === "GET") {
    const [system, assist, cleanup, studentDirectory] = await Promise.all([
      systemStatus(env, url.origin),
      getAssistStatus(),
      cleanupStatus(env.DB, env.IMAGES),
      studentDirectoryStatus(env.DB, env)
    ]);
    return json({ ...system, assist, cleanup, studentDirectory }, 200, { "cache-control": "private, no-store" });
  }
  if (path === "/api/staff/admin/student-directory" && method === "GET") {
    return json(await studentDirectoryStatus(env.DB, env), 200, { "cache-control": "private, no-store" });
  }
  if (path === "/api/staff/admin/student-directory/sync" && method === "POST") {
    const input = await body();
    const rawSyncId = readOptionalString(input, "syncId");
    const syncId = rawSyncId?.trim() ? rawSyncId.trim().slice(0, 64) : undefined;
    return json(await syncStudentDirectory(env.DB, account, { env, syncId }), 200, { "cache-control": "private, no-store" });
  }
  if (path === "/api/staff/admin/cleanup" && method === "PATCH") {
    if (account.role !== "OWNER") return json({ error: "Picture cleanup is turned on or off by the owner." }, 403);
    return json(await setCleanup(env.DB, account, await body()));
  }
  if (path === "/api/staff/admin/assist" && method === "PATCH") {
    if (account.role !== "OWNER") return json({ error: "AI suggestions are turned on or off by the owner." }, 403);
    return json(await updateAssist(await body()));
  }
  if (path === "/api/staff/admin/catalog/proposals" && method === "GET") return json(await reviewProposals(env.DB));
  if (path === "/api/staff/admin/catalog/proposals" && method === "POST") return json(await decideKnowledge(env.DB, account, await body()));
  if (path === "/api/staff/admin/catalog" && method === "GET") return json(await catalogCoverage(env.DB));
  if (path === "/api/staff/admin/catalog/aliases" && method === "GET") return json(await aliasItems(env.DB, url.searchParams.get("q") ?? ""));
  const names = ALIAS_PATH.exec(path);
  if (names && method === "PATCH") {
    const input = await body();
    return json(await setAliases(env.DB, account, names[1]!, input.aliases, input.updatedAt ?? null));
  }
  if (path === "/api/staff/admin/retention") {
    if (account.role !== "OWNER") return json({ error: "Removing old personal details is for the owner." }, 403);
    if (method === "GET") return json(await retentionPreview(env.DB));
    if (method === "POST") return json(await eraseOldDetails(env.DB, env.EVIDENCE, account));
    return json({ error: "Method not allowed." }, 405);
  }
  if (path.startsWith("/api/staff/admin/directory")) return handleDirectory();
  const target = ACCOUNT_PATH.exec(path);
  if (target && !target[2] && method === "PATCH") return json(await updateAccount(env.DB, account, target[1]!, await body()));
  if (target?.[2] === "/password" && method === "POST") return json(await resetPassword(env.DB, account, target[1]!, await body()));
  if (target?.[2] === "/sessions/revoke" && method === "POST") return json(await revokeAccountSessions(env.DB, account, target[1]!));
  return json({ error: target ? "Method not allowed." : "Not found." }, target ? 405 : 404);
}
