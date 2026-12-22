import { sweepExpiredPrintTempFiles } from "./printing";
import { handleAdminRoutes } from "./routes/admin";
import { offerReview } from "./ai-review";
import { EXPORT_ROWS, activityCsv, activityEtag, activityPage, activityProbe, activityTag, exportName, parseActivityQuery, readActivityEtag } from "./activity";
import { type Account, accessOf, changeOwnPassword, clearThrottle, hubAccess, isAdmin, recoverOwner, recoveryStatus, revokeAccountSessions, revokeRecoveryKey, rotateRecoveryKey, sweepStale, throttled, updateSelf } from "./accounts";
import { json, sizes } from "./http";
import { classifyError, costLine, measuredD1, measuredR2, newRequestId, serverTiming, startCost } from "./measure";
import { type AiRunner, MAX_PHOTO_BYTES, assistStatus, keepBoth, photoName, recheckCapturedPhoto, recheckWaiting, setAssist } from "./ambient-assist";
import { applyConsolidation, consolidationOverview, recognizeItem } from "./assist-consolidate";
import { getHomespacePrefs, saveHomespacePrefs } from "./homespace";
import { createTeamEvent, createTeamPage, createTeamTask, deleteTeamEvent, deleteTeamPage, deleteTeamTask, getTeamWorkspaceSettings, listTeamPages, saveTeamWorkspaceSettings, teamOverview, updateTeamEvent, updateTeamPage, updateTeamTask } from "./team-workspace";
import { attention, attentionSummary, reviewIdentity, reviewReturn, selfServiceToCheck } from "./attention";
import { auditDetail, auditReview, auditState, finishAudit, itemFreshness, observe, resolveObservation, startAudit, updateAudit } from "./audits";
import { bulkUpdate } from "./bulk";
import { insights, resumable } from "./home";
import { capture, capturedBy, catalogueSnapshot, catalogueState, finishSession, sessionDetail, setSessionPlace, startSession, unreviewed } from "./catalogue";
import { updateItemVisual } from "./item-visuals";
import { type ImagesRunner, acceptCutout, cleanupOn, cleanupStatus, cutoutPicture, hasCutout, makeCutout, removeCutout } from "./item-cutout";
import { dropObjects, itemPhoto, photoDerivatives, publicThumb, putItemPhoto, removeItemPhoto } from "./item-media";
import { linkItems, linksOf, unlinkItems } from "./item-relations";
import { checkKit, createKit, createTemplate, kitDetail, kitList, kitsOfItem, recentlyCatalogued, templateDetail, updateKit, updateTemplate } from "./kits";
import { searchIndex } from "./search-index";
import { kitPicture, putKitPhoto, removeKitPhoto } from "./kit-media";
import { locationPicture, publicLocationPicture, putLocationPhoto, removeLocationPhoto } from "./location-media";
import { reportLocation, resolveReport } from "./location-reports";
import { createLocation, deleteLocation, locationList, moveItems, updateLocation } from "./locations";
import { openUnitAction } from "./open-units";
import { InputError, audit, catalogRevision, createItem, historyCursor, itemDetail, itemHistory, parseItemInput, parseStockSettings, publicCatalog, recordMovement, staffInventory, updateItem, mergeItem, requireCurrentItem } from "./inventory";
import { createSession, hashPassword, readCookie, verifyPassword, verifySession } from "./session";
import { closeLoan, createLoan, loanPhoto, loanThumb, loansOverview, officeDay, saveLoanThumb } from "./loans";
import { selfServiceState } from "./settings";
import { staffDirectory } from "./staff-directory-routes";
import { lookupStudentBorrower, syncStudentDirectory } from "./student-directory";
import { linkedPerson, linkedPersonMeta, ownIdDetail, ownIdMedia, putOwnAvatar, removeOwnAvatar } from "./staff-directory";
import { openReorder, stockOverview, updateReorder } from "./stock";
import { heldPhoto, networkOf, readBatch, resolveReview, reviewDecisions, selfServiceCatalog, selfServiceRecords, selfServiceReview, syncEvents } from "./self-service";
import { operationsOverview, printingJobDetail } from "./operations";
import { listPrintPaperItems, printClaimPhoto, recordPrintCorrection, recordPrintPayment, recordPublicPrintClaim, retryPublicPrintEmail, retryStaffPrintEmail, submitPrintJob, updatePrintFulfillment, updatePrintPages, updatePublicPrintPages } from "./printing";

export type Env = {
  DB: D1Database;
  ASSETS: Fetcher;
  EVIDENCE: R2Bucket;
  /** Item profile photos: a separate bucket from loan evidence, so a fault in one route cannot reach the other. */
  CATALOG_MEDIA: R2Bucket;
  /** Official USC ID scans (V1.3): their own bucket, reached only through the Staff Directory's Administration routes. */
  STAFF_IDS: R2Bucket;
  SESSION_SECRET?: string;
  /** Workers AI (ambient-assist.ts). Absent in unit tests; under `wrangler dev --local` it refuses every call. Either way every assist stays silent. */
  AI?: AiRunner;
  /** Cloudflare Images (item-cutout.ts). Absent unless the deployment adds the binding; then picture cleanup is simply not offered. */
  IMAGES?: ImagesRunner;
  /** Optional read-only student directory feed URL & bearer key (student-directory.ts). */
  STUDENT_DIRECTORY_SOURCE_URL?: string;
  STUDENT_DIRECTORY_API_KEY?: string;
  /** Server-side printing email delivery (Resend HTTP API in production, optional mock mode in tests/local dev). */
  RESEND_API_KEY?: string;
  PRINT_EMAIL_FROM?: string;
  PRINT_EMAIL_TO?: string;
  PRINT_EMAIL_MODE?: string;
  PRINT_EMAIL_MOCK_FAIL?: string;
};

/** The same current switch, binding and allowance apply before and after a photo save. */
async function photoCleanupState(env: Env, account: Account) {
  const status = await cleanupStatus(env.DB, env.IMAGES);
  const allowance = status.sentThisMonth < status.monthlyCap;
  const cleanable = status.on && status.available && allowance;
  return { cleanable, canEnable: !status.on && status.available && allowance && account.role === "OWNER",
    cleanupReason: !status.available ? "Background removal is unavailable right now." : !status.on ? "Background removal is off." : !allowance ? "This month's background removal allowance is used." : "" };
}

/** Phones keep anything waiting and show the maintenance screen on this answer (offline-sync.ts). */
const selfServicePaused = () => json({ error: "Self-Service is under maintenance. Please ask DoL staff in person.", maintenance: true }, 503);

/**
 * Closed to this request (the setting in Administration: phones show the maintenance screen and nothing new is recorded):
 * everyone, except an administrator testing it from Administration (admin.ts), whose records are held as tests.
 */
async function selfServiceClosed(request: Request, env: Env): Promise<boolean> {
  if (await selfServiceState(env.DB) === "open") return false;
  if (request.headers.get("x-self-service-test") !== "1") return true;
  const account = await accountFor(request, env);
  return !account || !isAdmin(account) || account.mustChangePassword;
}

const SESSION_NAME = "lh_staff_session";
const SESSION_DURATION_MS = 8 * 60 * 60 * 1000;
/**
 * Offline cataloguing (V1.6). A lease is a `staff_sessions` row whose id starts `CL-` (a full session's id is a plain UUID). Only
 * someone signed in with a full session can take one, for the device they are on; it travels in its own cookie, signed with its own
 * key, and lets that device keep cataloguing, and send what it catalogued, without a password until it expires (see leaseMayUse).
 * Being a session row, every way a session ends (sign out everywhere, a password change or reset, a change of role or access,
 * deactivation, owner recovery) ends it too; signing out on the device ends it there.
 */
const LEASE_NAME = "lh_catalogue_lease";
const LEASE_PREFIX = "CL-";
const LEASE_DURATION_MS = 7 * 24 * 60 * 60 * 1000;
const leaseKey = (secret: string) => `catalogue-lease:${secret}`;
/** Attention: "Keep both" on a possible duplicate found from a synced photo (ambient-assist.ts). */
const KEEP_BOTH_PATH = /^\/api\/staff\/attention\/possible-duplicate\/(ITM-[A-Za-z0-9-]{1,24})$/;
const ITEM_PATH = /^\/api\/staff\/items\/(ITM-[A-Za-z0-9-]{1,24})(\/movements|\/loans|\/open-units|\/photo|\/cutout|\/location-report|\/visual|\/merge|\/history|\/settings)?$/;
const LOCATION_PATH = /^\/api\/staff\/locations\/(LOC-\d{4,})(\/photo|\/move-items)?$/;
const RELATION_PATH = /^\/api\/staff\/items\/(ITM-[A-Za-z0-9-]{1,24})\/links(?:\/(ITM-[A-Za-z0-9-]{1,24}))?$/;
const KIT_PATH = /^\/api\/staff\/kits\/(KIT-\d{4,})(\/photo|\/checks)?$/;
const KIT_MEDIA_PATH = /^\/api\/staff\/kit-media\/([0-9a-f-]{36})\/([a-z]{1,10})$/;
const TEMPLATE_PATH = /^\/api\/staff\/kit-templates\/(KTP-\d{4,})$/;
const LOCATION_MEDIA_PATH = /^\/api\/staff\/location-media\/([0-9a-f-]{36})\/([a-z]{1,10})$/;
const REPORT_PATH = /^\/api\/staff\/location-reports\/([0-9a-f-]{36})\/resolve$/;
/** Self-Service shows a shared place's picture by id and size. */
const PUBLIC_LOCATION_MEDIA_PATH = /^\/api\/public\/location-media\/([0-9a-f-]{36})\/([a-z]{1,10})$/;
const CATALOGUE_PATH = /^\/api\/staff\/catalogue\/sessions\/(CS-[0-9a-f-]{36})(\/captures|\/finish|\/unreviewed)?$/;
const AUDIT_PATH = /^\/api\/staff\/audits\/(LA-[0-9a-f-]{36})(\/observations|\/finish|\/review)?$/;
const RESOLVE_PATH = /^\/api\/staff\/audits\/observations\/([0-9a-f-]{36})\/resolve$/;
const ITEM_ID = /^ITM-[A-Za-z0-9-]{1,24}$/;
const MEDIA_PATH = /^\/api\/staff\/media\/([0-9a-f-]{36})\/([a-z]{1,10})$/;
/** Only sanitized selected-crop derivatives are public; the uncropped display/full cutout remain staff-only. */
const PUBLIC_THUMB_PATH = /^\/api\/public\/media\/([0-9a-f-]{36})\/(thumb|detail)$/;
const LOAN_PATH = /^\/api\/staff\/loans\/(LN-[A-Za-z0-9-]{1,60})\/(return|photo|thumb|review)$/;
const REORDER_PATH = /^\/api\/staff\/reorders\/(RO-[A-Za-z0-9-]{1,60})$/;
const REVIEW_PATH = /^\/api\/staff\/self-service\/([0-9a-f-]{36})\/(resolve|photo|identity)$/;
/** A sync carries at most a few compressed photos; anything larger is not from the app. */
const MAX_SYNC_BYTES = 12 * 1024 * 1024;
/** Printing uploads cap at 10 MB for the file plus multipart framing. */
const MAX_PRINT_BODY = 11 * 1024 * 1024;
const PRINT_OP_DETAIL_PATH = /^\/api\/staff\/operations\/printing\/(PRN-[0-9a-f-]{36})$/;
const PRINT_ACTION_PATH = /^\/api\/staff\/printing\/(PRN-[0-9a-f-]{36})\/(fulfillment|pages|payments|corrections|retry-email|claim-photo)$/;
const TEAM_TASK_PATH = /^\/api\/staff\/team\/tasks\/(TSK-[0-9a-f-]{36})$/;
const TEAM_EVENT_PATH = /^\/api\/staff\/team\/events\/(EVT-[0-9a-f-]{36})$/;
const TEAM_PAGE_PATH = /^\/api\/staff\/team\/pages\/(PAG-[0-9a-f-]{36})$/;
/** One display, two small and two detail JPEGs, plus bounded form framing. */
const MAX_PHOTO_BODY = 2_300_000;
// Paths still usable while an account must replace a password someone else set.
const PASSWORD_CHANGE_ALLOWED = new Set(["/api/staff/session", "/api/staff/me/password"]);
/** What a sign-in without Logistics Hub access may still do: see and look after its own account. */
const OWN_ACCOUNT_PATHS = new Set(["/api/staff/session", "/api/staff/me", "/api/staff/me/password", "/api/staff/me/sessions/revoke", "/api/staff/me/id", "/api/staff/me/id/front", "/api/staff/me/id/back", "/api/staff/me/id/thumb", "/api/staff/me/id/face", "/api/staff/me/id/avatar"]);
const OWN_ID_MEDIA_PATH = /^\/api\/staff\/me\/id\/(front|back|thumb|face|avatar)$/;
let dummyHash: Promise<string> | undefined;

function secureHeaders(response: Response, url: URL, requestId?: string): Response {
  const headers = new Headers(response.headers);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  // Only this site may frame a page: Administration shows Self-Service in a test panel.
  headers.set("X-Frame-Options", "SAMEORIGIN");
  headers.set("Permissions-Policy", "camera=(self), microphone=(), geolocation=()");
  headers.set("Content-Security-Policy", "default-src 'self'; style-src 'self'; font-src 'self'; script-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'");
  if (url.protocol === "https:") headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  if (url.pathname.startsWith("/staff") || url.pathname.startsWith("/api/")) headers.set("X-Robots-Tag", "noindex, nofollow");
  if (requestId && url.pathname.startsWith("/api/")) headers.set("X-Request-Id", requestId);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function sameOrigin(request: Request, url: URL): boolean {
  return request.headers.get("Origin") === url.origin;
}

function cookie(value: string, maxAge: number, secure: boolean): string {
  return `${SESSION_NAME}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure ? "; Secure" : ""}`;
}

/** The lease is only ever needed by staff API calls, so no page request carries it. */
function leaseCookie(value: string, maxAge: number, secure: boolean): string {
  return `${LEASE_NAME}=${value}; Path=/api/staff/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure ? "; Secure" : ""}`;
}

/** Reads a multipart request with a hard streaming byte ceiling (works even when Content-Length is omitted on HTTP/2). */
async function readCappedFormData(request: Request, maxBytes: number, tooLargeMessage: string): Promise<FormData | null> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) throw new InputError(413, tooLargeMessage);
  if (!request.body) return request.formData().catch(() => null);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new InputError(413, tooLargeMessage);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { merged.set(chunk, offset); offset += chunk.byteLength; }
  const headers = new Headers();
  const contentType = request.headers.get("content-type");
  if (contentType) headers.set("content-type", contentType);
  return new Response(merged, { headers }).formData().catch(() => null);
}

const clientKey = (request: Request, purpose: string) => `${purpose}:${networkOf(request)}`;

/**
 * Activity has no catalog revision to go by (it also reads the audit log and renames), so its ETag is a
 * digest of this reader's own answer. The query runs on every refresh; only the body is saved on a 304.
 */
async function activity(request: Request, db: D1Database, account: Account, url: URL): Promise<Response> {
  const admin = isAdmin(account);
  const query = parseActivityQuery(url.searchParams);
  const sent = readActivityEtag(request.headers.get("If-None-Match"));
  const probe = await activityProbe(db, admin, query);
  const unchanged = (etag: string) => new Response(null, { status: 304, headers: { etag, "cache-control": "no-store" } });
  // Nothing that could change this page has moved since the tag was made: answered without reading the page (V1.16.4 §4.8).
  if (sent?.probe === probe) return unchanged(activityEtag(sent.digest, probe));
  const result = await activityPage(db, admin, query);
  const etag = activityEtag(await activityTag(admin, query, result), probe);
  // Something moved but not on this page (another reader's events, a hidden account event): still unchanged here.
  if (sent?.digest === etag.slice(1, 26)) return unchanged(etag);
  return json(result, 200, { etag });
}

/**
 * The CSV of exactly the filtered list, newest first, up to EXPORT_ROWS. A POST because it writes its
 * own audit entry (who, when, which filters, how many rows) before any byte leaves; so it is
 * same-origin like every staff write, limited per account, and never cached.
 */
async function activityExport(db: D1Database, account: Account, url: URL): Promise<Response> {
  const { filters } = parseActivityQuery(url.searchParams);
  if (await throttled(db, `activity-export:${account.accountId}`, 10, 10 * 60_000)) return json({ error: "Too many exports in a short time. Please wait a few minutes." }, 429, { "retry-after": "600" });
  const { events, nextCursor } = await activityPage(db, isAdmin(account), { filters, cursor: null, limit: EXPORT_ROWS });
  const truncated = nextCursor !== null;
  await audit(db, account.accountId, "ACTIVITY_EXPORTED", "EXPORT", "ACTIVITY", { rows: events.length, truncated, filters }).run();
  return new Response(activityCsv(events, truncated), { headers: {
    "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${exportName(new Date())}"`, "cache-control": "private, no-store",
    "x-export-rows": String(events.length), "x-export-truncated": truncated ? "1" : "0"
  } });
}

/** Answers 304 when the client already holds the current catalog revision. */
/**
 * Attention is derived from everything staff change, so it is answered from the catalog revision like the pages it summarizes; the hour is
 * added because some of it moves with the clock (a held record becomes urgent, a loan falls due) without anyone writing. Before this, every
 * open staff page recomputed it, ledger and all, every minute.
 */
const hourSalt = () => `-${new Date().toISOString().slice(0, 13)}`;

async function revisioned(request: Request, db: D1Database, load: () => Promise<object>, salt = "", cache = "no-store"): Promise<Response> {
  const revision = await catalogRevision(db);
  const etag = `"r${revision}${salt}"`;
  // Compression at the edge may turn a strong ETag into a weak validator for the same revision.
  if (request.headers.get("If-None-Match")?.replace(/^W\//, "") === etag) return new Response(null, { status: 304, headers: { etag, "cache-control": cache } });
  return json({ revision, ...await load() }, 200, { etag, "cache-control": cache });
}

type SignedIn = Account & { expiresAt: number };

/**
 * The account behind the full session cookie, or (`lease`) behind this device's offline cataloguing lease. Neither can pass as the
 * other: each cookie is signed with its own key and must name its own kind of row.
 */
async function signedIn(request: Request, env: Env, lease = false): Promise<SignedIn | null> {
  const secret = env.SESSION_SECRET && (lease ? leaseKey(env.SESSION_SECRET) : env.SESSION_SECRET);
  const session = await verifySession(readCookie(request, lease ? LEASE_NAME : SESSION_NAME), secret);
  if (!session || session.id.startsWith(LEASE_PREFIX) !== lease) return null;
  const row = await env.DB.prepare(`SELECT a.id AS accountId, s.id AS sessionId, a.display_name AS displayName, a.username, a.role, a.must_change_password AS mustChangePassword, g.value AS "group", s.expires_at AS expiresAt
    FROM staff_sessions s JOIN staff_accounts a ON a.id = s.account_id LEFT JOIN system_settings g ON g.key = 'account_access:' || a.id
    WHERE s.id = ? AND s.revoked_at IS NULL AND s.expires_at > ? AND a.active = 1`)
    .bind(session.id, Date.now()).first<Omit<SignedIn, "mustChangePassword"> & { mustChangePassword: number }>();
  return row ? { ...row, mustChangePassword: row.mustChangePassword === 1 } : null;
}

const accountFor = (request: Request, env: Env) => signedIn(request, env);
const leaseFor = (request: Request, env: Env) => signedIn(request, env, true);

/** What an offline cataloguing lease may do without a full session: catalogue, and nothing else. */
function leaseMayUse(method: string, path: string): boolean {
  // The Catalogue page, answered with this member's own open session only (staffApi).
  if (path === "/api/staff/catalogue") return method === "GET";
  if (path === "/api/staff/catalogue/offline") return method === "GET" || method === "DELETE";
  if (path === "/api/staff/catalogue/snapshot") return method === "GET";
  if (path === "/api/staff/catalogue/sessions") return method === "POST";
  if (path === "/api/staff/catalogue/photo-name") return method === "POST";
  const session = CATALOGUE_PATH.exec(path);
  if (session) return session[2] === undefined ? method === "GET" || method === "PATCH" : (session[2] === "/captures" || session[2] === "/finish") && method === "POST";
  // Checking a place (V1.7): its own checks, observed and finished offline alike. Settling what a check found changes stock or a
  // record, so it needs a full sign-in.
  if (path === "/api/staff/audits") return method === "GET" || method === "POST";
  const check = AUDIT_PATH.exec(path);
  if (check) return check[2] === undefined ? method === "GET" || method === "PATCH" : (check[2] === "/observations" || check[2] === "/finish") && method === "POST";
  // The first photo of an item this account catalogued; staffApi checks the item.
  return ITEM_PATH.exec(path)?.[2] === "/photo" && method === "PUT";
}

const endSession = (db: D1Database, id: string) => db.prepare("UPDATE staff_sessions SET revoked_at = CURRENT_TIMESTAMP WHERE id = ? AND revoked_at IS NULL").bind(id);

/** Whether this device may catalogue offline (until `expiresAt`), and as whom. */
const offlineView = (account: SignedIn, signedIn: boolean, expiresAt: number | null) => ({
  signedIn, lease: expiresAt === null ? null : { expiresAt },
  account: { id: account.accountId, displayName: account.displayName, username: account.username, role: account.role, access: accessOf(account.role, account.group) }
});

/** The Catalogue asks on every visit it can make online. */
async function offlineState(request: Request, env: Env, account: SignedIn, leased: boolean): Promise<Response> {
  const lease = leased ? account : await leaseFor(request, env);
  return json(offlineView(account, !leased, lease?.accountId === account.accountId ? lease.expiresAt : null));
}

/** Turns offline cataloguing on for this device, or extends it: a signed-in visit keeps the lease a full week ahead. */
async function enableOffline(request: Request, env: Env, url: URL, account: SignedIn): Promise<Response> {
  const current = await leaseFor(request, env);
  const expiresAt = Date.now() + LEASE_DURATION_MS;
  let id = current?.accountId === account.accountId ? current.sessionId : "";
  if (id && !(await env.DB.prepare("UPDATE staff_sessions SET expires_at = ? WHERE id = ? AND revoked_at IS NULL").bind(expiresAt, id).run()).meta.changes) id = "";
  if (!id) {
    id = `${LEASE_PREFIX}${crypto.randomUUID()}`;
    await env.DB.batch([
      // A device holds one lease: one left here by someone else ends now.
      ...(current ? [endSession(env.DB, current.sessionId)] : []),
      env.DB.prepare("INSERT INTO staff_sessions (id, expires_at, account_id) VALUES (?, ?, ?)").bind(id, expiresAt, account.accountId),
      audit(env.DB, account.accountId, "CATALOGUE_OFFLINE_ON", "ACCOUNT", account.accountId, { username: account.username, until: new Date(expiresAt).toISOString() })
    ]);
  }
  const token = await createSession({ id, subject: account.accountId, role: "CATALOGUE", exp: expiresAt }, leaseKey(env.SESSION_SECRET!));
  return json(offlineView(account, true, expiresAt), 200, { "set-cookie": leaseCookie(token, LEASE_DURATION_MS / 1000, url.protocol === "https:") });
}

/** Turns offline cataloguing off for this device. Whatever it has not sent stays on it until someone signs in there. */
async function disableOffline(request: Request, env: Env, url: URL, account: SignedIn, leased: boolean): Promise<Response> {
  const lease = leased ? account : await leaseFor(request, env);
  if (lease?.accountId === account.accountId) {
    await env.DB.batch([endSession(env.DB, lease.sessionId), audit(env.DB, account.accountId, "CATALOGUE_OFFLINE_OFF", "ACCOUNT", account.accountId, { username: account.username })]);
  }
  return json({ ok: true }, 200, { "set-cookie": leaseCookie("", 0, url.protocol === "https:") });
}

async function login(request: Request, env: Env, url: URL): Promise<Response> {
  if (!sameOrigin(request, url)) return json({ error: "Invalid request origin." }, 403);
  if (await throttled(env.DB, clientKey(request, "login"), 5, 60_000)) return json({ error: "Too many attempts. Please wait a minute before trying again." }, 429);
  if (!env.SESSION_SECRET) return json({ error: "Staff sign-in is not configured for this environment." }, 503);
  const body = await request.json().catch(() => null) as { username?: unknown; password?: unknown } | null;
  const username = typeof body?.username === "string" ? body.username.trim() : "";
  const password = typeof body?.password === "string" ? body.password : "";
  if (!username || !password || username.length > 64 || password.length > 256) return json({ error: "Enter your username and password." }, 400);
  // Beside the per-network limit: guessing one account from many networks. It only ever waits out its window.
  const userKey = `login-user:${username.toLowerCase()}`;
  if (await throttled(env.DB, userKey, 20, 15 * 60_000)) return json({ error: "Too many attempts for this account. Please wait a few minutes before trying again." }, 429, { "retry-after": "900" });
  const account = await env.DB.prepare("SELECT id, role, password_hash AS passwordHash, must_change_password AS mustChangePassword FROM staff_accounts WHERE username = ? AND active = 1")
    .bind(username).first<{ id: string; role: string; passwordHash: string; mustChangePassword: number }>();
  // Verify against a throwaway hash for unknown users so timing does not reveal which usernames exist.
  const valid = await verifyPassword(password, account?.passwordHash ?? await (dummyHash ??= hashPassword(crypto.randomUUID())));
  if (!account || !valid) return json({ error: "That username and password were not accepted." }, 401);
  const id = crypto.randomUUID();
  const expiresAt = Date.now() + SESSION_DURATION_MS;
  const token = await createSession({ id, subject: account.id, role: account.role, exp: expiresAt }, env.SESSION_SECRET);
  const priorSession = await verifySession(readCookie(request, SESSION_NAME), env.SESSION_SECRET);
  await env.DB.batch([
    ...(priorSession ? [endSession(env.DB, priorSession.id)] : []),
    env.DB.prepare("INSERT INTO staff_sessions (id, expires_at, account_id) VALUES (?, ?, ?)").bind(id, expiresAt, account.id),
    env.DB.prepare("UPDATE staff_accounts SET last_login_at = ? WHERE id = ?").bind(new Date().toISOString(), account.id)
  ]);
  await clearThrottle(env.DB, clientKey(request, "login"), userKey);
  await sweepStale(env.DB);
  const secure = url.protocol === "https:";
  const response = json({ ok: true, mustChangePassword: account.mustChangePassword === 1 }, 200, { "set-cookie": cookie(token, SESSION_DURATION_MS / 1000, secure) });
  // Someone else's offline cataloguing lease left on this device ends now: when this sign-in lapses, the device must not act as them.
  const lease = await verifySession(readCookie(request, LEASE_NAME), leaseKey(env.SESSION_SECRET));
  if (lease && lease.subject !== account.id) {
    await endSession(env.DB, lease.id).run();
    response.headers.append("set-cookie", leaseCookie("", 0, secure));
  }
  return response;
}

/** Signing out on a device also ends offline cataloguing there; anything not yet sent stays on the device for the next sign-in. */
async function logout(request: Request, env: Env, url: URL): Promise<Response> {
  if (!sameOrigin(request, url)) return json({ error: "Invalid request origin." }, 403);
  const session = await verifySession(readCookie(request, SESSION_NAME), env.SESSION_SECRET);
  const lease = await verifySession(readCookie(request, LEASE_NAME), env.SESSION_SECRET && leaseKey(env.SESSION_SECRET));
  const ended = [session, lease].filter((each) => each !== null).map((each) => endSession(env.DB, each.id));
  if (ended.length) await env.DB.batch(ended);
  const secure = url.protocol === "https:";
  const response = json({ ok: true }, 200, { "set-cookie": cookie("", 0, secure) });
  response.headers.append("set-cookie", leaseCookie("", 0, secure));
  return response;
}

let buildRead: Promise<string | null> | null = null;
/**
 * The release this Worker serves: the version in its own deploy's build record, read once per isolate (an isolate never outlives its
 * deploy). A staff tab on an older release reloads at its next page move (V1.16.4 §4.8). Unknown is null, and tried again next time.
 */
function runningBuild(env: Env, origin: string): Promise<string | null> {
  buildRead ??= Promise.resolve()
    .then(() => env.ASSETS.fetch(new Request(new URL("/build.json", origin))))
    .then(async (response) => response.ok ? (await response.json() as { version?: unknown }).version : null)
    .then((version) => typeof version === "string" ? version : null, () => null)
    .then((version) => { if (!version) buildRead = null; return version; });
  return buildRead;
}

async function staffApi(request: Request, env: Env, url: URL, ctx?: ExecutionContext): Promise<Response> {
  const mutating = request.method !== "GET" && request.method !== "HEAD";
  if (mutating && !sameOrigin(request, url)) return json({ error: "Invalid request origin." }, 403);
  const path = url.pathname;
  const method = request.method;
  const full = await accountFor(request, env);
  const account = full ?? (leaseMayUse(method, path) ? await leaseFor(request, env) : null);
  if (!account) return json({ error: "Your staff session has ended. Please sign in again." }, 401);
  /** Signed in only by this device's offline cataloguing lease, not a full session. */
  const leased = !full;
  const body = () => request.json().catch(() => null);
  /** Work nobody waits for: after the response where the runtime allows it, inline in tests. Its failure is never the request's. */
  const afterwards = async (work: Promise<unknown>) => { const quiet = work.catch(() => undefined); if (ctx) ctx.waitUntil(quiet); else await quiet; };
  if (account.mustChangePassword && !PASSWORD_CHANGE_ALLOWED.has(path)) return json({ error: "Set a new password before continuing.", code: "PASSWORD_CHANGE_REQUIRED" }, 403);
  // Staff of other departments and officers sign in to their own account only (Earl, 2026-10-03).
  if (!hubAccess(account) && !OWN_ACCOUNT_PATHS.has(path)) return json({ error: "The Logistics Hub is for the Department of Logistics. Your sign-in opens your account only.", code: "NO_HUB_ACCESS" }, 403);

  if (path === "/api/staff/session" && method === "GET") {
    const { accountId, sessionId, group, expiresAt, ...profile } = account;
    const fullView = !account.mustChangePassword && hubAccess(account);
    // Every staff page starts here, so its reads go together rather than one after another (V1.16.4 §4.8).
    const [reviews, recovery, state, directory, directoryMeta, build] = await Promise.all([fullView ? selfServiceToCheck(env.DB) : Promise.resolve(0), recoveryStatus(env.DB, account), fullView ? selfServiceState(env.DB) : Promise.resolve("open"), linkedPerson(env.DB, accountId), linkedPersonMeta(env.DB, accountId), runningBuild(env, url.origin)]);
    return json({ authenticated: true, id: accountId, ...profile, access: accessOf(account.role, group), hub: hubAccess(account), recovery, selfServiceReviews: reviews, ...(fullView ? { selfServiceClosed: state === "paused" } : {}), directory, directoryMeta, build });
  }
  if (path === "/api/staff/me" && method === "PATCH") return json(await updateSelf(env.DB, account, await body()));
  if (path === "/api/staff/me/password" && method === "POST") return json(await changeOwnPassword(env.DB, account, await body()));
  if (path === "/api/staff/me/sessions/revoke" && method === "POST") return json(await revokeAccountSessions(env.DB, account, account.accountId));
  if (path === "/api/staff/me/recovery-key" && method === "POST") return json(await rotateRecoveryKey(env.DB, account));
  if (path === "/api/staff/me/recovery-key" && method === "DELETE") return json(await revokeRecoveryKey(env.DB, account));
  if (path === "/api/staff/me/id" && method === "GET") return json(await ownIdDetail(env.DB, account), 200, { "cache-control": "private, no-store" });
  const ownIdMediaMatch = OWN_ID_MEDIA_PATH.exec(path);
  if (ownIdMediaMatch && method === "GET") return ownIdMedia(env.DB, env.STAFF_IDS, account, ownIdMediaMatch[1]!);
  if (path === "/api/staff/me/id/avatar" && method === "PUT") {
    const form = await readCappedFormData(request, MAX_PHOTO_BYTES + 16_384, "That profile photo is too large.");
    if (!form) throw new InputError(400, "Invalid upload.");
    return json(await putOwnAvatar(env.DB, env.STAFF_IDS, account, form));
  }
  if (path === "/api/staff/me/id/avatar" && method === "DELETE") return json(await removeOwnAvatar(env.DB, env.STAFF_IDS, account));

  if (path.startsWith("/api/staff/admin/")) {
    return handleAdminRoutes({
      request,
      env,
      url,
      path,
      method,
      account,
      json,
      handleDirectory: () => staffDirectory(request, env, account, url),
      getAssistStatus: () => assistStatus(env.DB, env.AI),
      updateAssist: (input) => setAssist(env.DB, account, input)
    });
  }

  if (path === "/api/staff/student-directory/lookup" && method === "GET") {
    if (await throttled(env.DB, `student-lookup:${account.accountId}`, 60, 10 * 60_000)) return json({ error: "Too many student lookups. Please wait a few minutes." }, 429);
    const result = await lookupStudentBorrower(env.DB, url.searchParams.get("id"));
    return json(result, result.ok ? 200 : 400, { "cache-control": "private, no-store" });
  }
  if (path === "/api/staff/inventory" && method === "GET") return revisioned(request, env.DB, async () => {
    const [inventory, locations] = await Promise.all([staffInventory(env.DB), locationList(env.DB)]);
    return { ...inventory, locations };
  });
  if (path === "/api/staff/locations" && method === "GET") return revisioned(request, env.DB, async () => ({ locations: await locationList(env.DB) }));
  if (path === "/api/staff/search" && method === "GET") return revisioned(request, env.DB, () => searchIndex(env.DB));
  if (path === "/api/staff/locations" && method === "POST") return json(await createLocation(env.DB, account, await body()), 201);
  const place = LOCATION_PATH.exec(path);
  if (place && !place[2] && method === "PATCH") return json(await updateLocation(env.DB, account, place[1]!, await body()));
  if (place && !place[2] && method === "DELETE") {
    const { deleted, photoId } = await deleteLocation(env.DB, account, place[1]!, url.searchParams.get("expected"));
    if (photoId) await dropObjects(env.CATALOG_MEDIA, photoId, "locations");
    return json({ deleted });
  }
  if (place?.[2] === "/move-items" && method === "POST") return json(await moveItems(env.DB, account, place[1]!, await body()));
  if (place?.[2] === "/photo" && method === "PUT") {
    const form = await readCappedFormData(request, MAX_PHOTO_BODY, "That photo is too large.");
    if (!form) throw new InputError(400, "Invalid photo form.");
    return json(await putLocationPhoto(env.DB, env.CATALOG_MEDIA, account, place[1]!, form));
  }
  if (place?.[2] === "/photo" && method === "DELETE") return json(await removeLocationPhoto(env.DB, env.CATALOG_MEDIA, account, place[1]!, url.searchParams.get("expected")));
  const picture = LOCATION_MEDIA_PATH.exec(path);
  if (picture && (method === "GET" || method === "HEAD")) {
    const response = await locationPicture(env.CATALOG_MEDIA, picture[1]!, picture[2]!, request.headers.get("if-none-match"));
    return method === "HEAD" ? new Response(null, { status: response.status, headers: response.headers }) : response;
  }
  const resolving = REPORT_PATH.exec(path);
  if (resolving && method === "POST") return json(await resolveReport(env.DB, account, resolving[1]!, await body()));
  if (path === "/api/staff/kits" && method === "GET") return revisioned(request, env.DB, () => kitList(env.DB), officeDay());
  if (path === "/api/staff/kits" && method === "POST") return json(await createKit(env.DB, account, await body()), 201);
  if (path === "/api/staff/kit-recent" && method === "GET") return json(await recentlyCatalogued(env.DB));
  const kit = KIT_PATH.exec(path);
  if (kit && !kit[2] && method === "GET") return json(await kitDetail(env.DB, kit[1]!));
  if (kit && !kit[2] && method === "PATCH") return json(await updateKit(env.DB, account, kit[1]!, await body()));
  if (kit?.[2] === "/checks" && method === "POST") { const checked = await checkKit(env.DB, account, kit[1]!, await body()); return json(checked, checked.replayed ? 200 : 201); }
  if (kit?.[2] === "/photo" && method === "PUT") {
    const form = await readCappedFormData(request, MAX_PHOTO_BODY, "That photo is too large.");
    if (!form) throw new InputError(400, "Invalid photo form.");
    return json(await putKitPhoto(env.DB, env.CATALOG_MEDIA, account, kit[1]!, form));
  }
  if (kit?.[2] === "/photo" && method === "DELETE") return json(await removeKitPhoto(env.DB, env.CATALOG_MEDIA, account, kit[1]!, url.searchParams.get("expected")));
  const kitMedia = KIT_MEDIA_PATH.exec(path);
  if (kitMedia && method === "GET") return kitPicture(env.CATALOG_MEDIA, kitMedia[1]!, kitMedia[2]!);
  if (path === "/api/staff/kit-templates" && method === "POST") return json(await createTemplate(env.DB, account, await body()), 201);
  const template = TEMPLATE_PATH.exec(path);
  if (template && method === "GET") return json(await templateDetail(env.DB, template[1]!));
  if (template && method === "PATCH") return json(await updateTemplate(env.DB, account, template[1]!, await body()));
  if (path === "/api/staff/catalogue" && method === "GET") {
    const state = await catalogueState(env.DB, account);
    // A lease sees only its member's own open session: who else is cataloguing and what waits for review need a sign-in.
    return json(leased ? { session: state.session, others: [], reviewLater: { total: 0, items: [] } } : state);
  }
  if (path === "/api/staff/catalogue/offline" && method === "GET") return offlineState(request, env, account, leased);
  if (path === "/api/staff/catalogue/offline" && method === "POST") return enableOffline(request, env, url, account);
  if (path === "/api/staff/catalogue/offline" && method === "DELETE") return disableOffline(request, env, url, account, leased);
  if (path === "/api/staff/catalogue/snapshot" && method === "GET") return revisioned(request, env.DB, () => catalogueSnapshot(env.DB));
  const offerSession = /^\/api\/staff\/catalogue\/sessions\/(CS-[0-9a-f-]{36})\/ai-offer$/.exec(path);
  if (offerSession && method === "POST") {
    if (await throttled(env.DB, `ai-offer:${account.accountId}`, 60, 60 * 60_000)) return json({ error: "Too many suggestion requests. Please try again later." }, 429);
    return json(await offerReview(env.DB, env.AI, account, offerSession[1]!, await body()), 200, { "cache-control": "private, no-store" });
  }
  if (path === "/api/staff/catalogue/photo-name" && method === "POST") {
    if (await throttled(env.DB, `ai-photo:${account.accountId}`, 60, 60 * 60_000)) return json({ error: "Too many photo scans. Please wait a little before scanning more." }, 429);
    // One catalogue photo, as the device prepared it: refuse anything larger before reading it.
    const size = Number(request.headers.get("content-length"));
    if (!Number.isFinite(size) || size <= 0) throw new InputError(411, "Missing content length.");
    if (size > MAX_PHOTO_BYTES) throw new InputError(413, "That photo is too large.");
    const { name, reading, outcome } = await photoName(env.DB, env.AI, new Uint8Array(await request.arrayBuffer()), "USER");
    return json({ name, brand: reading?.brand ?? null, model: reading?.model ?? null, packaging: reading?.packaging ?? null, outcome }, 200, { "cache-control": "private, no-store" });
  }
  if (path === "/api/staff/catalogue/sessions" && method === "POST") { const started = await startSession(env.DB, account, await body()); return json(started, started.resumed ? 200 : 201); }
  const session = CATALOGUE_PATH.exec(path);
  if (session && !session[2] && method === "GET") {
    const detail = await sessionDetail(env.DB, account, session[1]!);
    // Any Logistics member may read a session; a lease, only its own member's.
    if (leased && !detail.session.mine) throw new InputError(403, "Sign in again to see someone else's session.");
    const state = await photoCleanupState(env, account);
    return json({ ...detail, photoCleanup: leased ? { cleanable: false, canEnable: false, cleanupReason: "Sign in to remove backgrounds." } : state });
  }
  if (session && !session[2] && method === "PATCH") return json(await setSessionPlace(env.DB, account, session[1]!, await body()));
  if (session?.[2] === "/unreviewed" && method === "GET") return json(await unreviewed(env.DB, session[1]!));
  if (session?.[2] === "/finish" && method === "POST") return json(await finishSession(env.DB, account, session[1]!));
  if (session?.[2] === "/captures" && method === "POST") {
    const saved = await capture(env.DB, account, session[1]!, await body(), !leased);
    return "duplicates" in saved ? json({ error: "This may already be in the catalog.", ...saved }, 409) : json(saved, saved.replayed ? 200 : 201);
  }
  if (path === "/api/staff/audits" && method === "GET") {
    const state = await auditState(env.DB, account);
    // A lease sees only its member's own checks: who else is checking and what was finished need a sign-in.
    return json(leased ? { mine: state.mine, others: [], finished: [] } : state);
  }
  if (path === "/api/staff/audits" && method === "POST") { const started = await startAudit(env.DB, account, await body()); return json(started, started.resumed ? 200 : 201); }
  const check = AUDIT_PATH.exec(path);
  if (check && !check[2] && method === "GET") {
    const detail = await auditDetail(env.DB, account, check[1]!);
    if (leased && !detail.audit.mine) throw new InputError(403, "Sign in again to see someone else's check.");
    return json(detail);
  }
  if (check && !check[2] && method === "PATCH") return json(await updateAudit(env.DB, account, check[1]!, await body()));
  if (check?.[2] === "/observations" && method === "POST") { const seen = await observe(env.DB, account, check[1]!, await body()); return json(seen, seen.replayed ? 200 : 201); }
  if (check?.[2] === "/finish" && method === "POST") return json(await finishAudit(env.DB, account, check[1]!));
  if (check?.[2] === "/review" && method === "GET") return json(await auditReview(env.DB, account, check[1]!));
  const settling = RESOLVE_PATH.exec(path);
  if (settling && method === "POST") return json(await resolveObservation(env.DB, account, settling[1]!, await body()));
  if (path === "/api/staff/items/bulk" && method === "POST") return json(await bulkUpdate(env.DB, account, await body()));
  // Pantry's 30-day use moves with the clock as well as with writes, so the validator carries the hour (V1.16.4 §4.3).
  if (path === "/api/staff/stock" && method === "GET") return revisioned(request, env.DB, () => stockOverview(env.DB), hourSalt());
  if (path === "/api/staff/loans" && method === "GET") return revisioned(request, env.DB, () => loansOverview(env.DB));
  if (path === "/api/staff/self-service" && method === "GET") return revisioned(request, env.DB, () => selfServiceReview(env.DB));
  if (path === "/api/staff/self-service/records" && method === "GET") return json(await selfServiceRecords(env.DB, url.searchParams.get("cursor")), 200, { "cache-control": "private, no-store" });
  if (path === "/api/staff/activity" && method === "GET") return activity(request, env.DB, account, url);
  if (path === "/api/staff/activity/export" && method === "POST") return activityExport(env.DB, account, url);
  if (path === "/api/staff/operations" && method === "GET") {
    return json(await operationsOverview(env.DB, url.searchParams), 200, { "cache-control": "private, no-store" });
  }
  const printDetail = PRINT_OP_DETAIL_PATH.exec(path);
  if (printDetail && method === "GET") {
    return json(await printingJobDetail(env.DB, printDetail[1]!), 200, { "cache-control": "private, no-store" });
  }
  const printAction = PRINT_ACTION_PATH.exec(path);
  if (printAction?.[2] === "fulfillment" && method === "PATCH") {
    return json(await updatePrintFulfillment(env.DB, account, printAction[1]!, await body()));
  }
  if (printAction?.[2] === "pages" && method === "PATCH") {
    return json(await updatePrintPages(env.DB, account, printAction[1]!, await body()));
  }
  if (printAction?.[2] === "payments" && method === "POST") {
    return json(await recordPrintPayment(env.DB, account, printAction[1]!, await body()), 201);
  }
  if (printAction?.[2] === "corrections" && method === "POST") {
    if (!isAdmin(account)) return json({ error: "Financial corrections require an administrator or owner account." }, 403);
    return json(await recordPrintCorrection(env.DB, account, printAction[1]!, await body()), 201);
  }
  if (printAction?.[2] === "retry-email" && method === "POST") {
    const result = await retryStaffPrintEmail(env.DB, env.EVIDENCE, env, account, printAction[1]!);
    return json(result.body, result.status);
  }
  if (printAction?.[2] === "claim-photo" && method === "GET") {
    return printClaimPhoto(env.DB, env.EVIDENCE, printAction[1]!);
  }
  if (path === "/api/staff/reorders" && method === "POST") return json(await openReorder(env.DB, account, await body()), 201);
  const review = REVIEW_PATH.exec(path);
  if (review?.[2] === "resolve" && method === "POST") return json(await resolveReview(env.DB, env.EVIDENCE, account, review[1]!, await body()));
  if (review?.[2] === "photo" && method === "GET") return heldPhoto(env.DB, env.EVIDENCE, review[1]!);
  if (review?.[2] === "identity" && method === "POST") return json(await reviewIdentity(env.DB, account, review[1]!, await body()));
  const loan = LOAN_PATH.exec(path);
  if (loan?.[2] === "return" && method === "POST") return json(await closeLoan(env.DB, account, loan[1]!, await body()));
  if (loan?.[2] === "photo" && method === "GET") return loanPhoto(env.DB, env.EVIDENCE, loan[1]!);
  if (loan?.[2] === "thumb" && method === "GET") return loanThumb(env.DB, env.EVIDENCE, loan[1]!);
  if (loan?.[2] === "thumb" && method === "PUT") return saveLoanThumb(env.DB, env.EVIDENCE, loan[1]!, request);
  if (loan?.[2] === "review" && method === "POST") return json(await reviewReturn(env.DB, account, loan[1]!));
  if (path === "/api/staff/attention" && method === "GET") return revisioned(request, env.DB, () => attention(env.DB), hourSalt());
  const keeping = KEEP_BOTH_PATH.exec(path);
  if (keeping && method === "POST") return json(await keepBoth(env.DB, account, keeping[1]!));
  if (path === "/api/staff/attention/summary" && method === "GET") return revisioned(request, env.DB, () => attentionSummary(env.DB), hourSalt());
  if (path === "/api/staff/home" && method === "GET") return json(await resumable(env.DB, account));
  if (path === "/api/staff/home/preferences" && method === "GET") {
    const result = await getHomespacePrefs(env.DB, account.accountId);
    const etag = `W/"prefs-${account.accountId}-${result.updatedAt ?? "default"}"`;
    if (request.headers.get("if-none-match") === etag) {
      return new Response(null, { status: 304, headers: { etag, "cache-control": "private, no-store" } });
    }
    return json(result, 200, { etag, "cache-control": "private, no-store" });
  }
  if (path === "/api/staff/home/preferences" && method === "PUT") return json(await saveHomespacePrefs(env.DB, account, await body()));
  if (path === "/api/staff/assist/consolidation" && method === "GET") return revisioned(request, env.DB, () => consolidationOverview(env.DB), hourSalt(), "private, no-store");
  if (path === "/api/staff/assist/consolidation/apply" && method === "POST") return json(await applyConsolidation(env.DB, account, await body()));
  if (path === "/api/staff/assist/recognize" && method === "POST") {
    const contentType = request.headers.get("content-type") ?? "";
    if (contentType.startsWith("multipart/form-data")) {
      const form = await readCappedFormData(request, MAX_PHOTO_BYTES + 16_384, "That photo is too large.");
      if (!form) throw new InputError(400, "Invalid recognition form.");
      const photo = form.get("photo");
      const photoBytes = photo instanceof File && photo.size > 0 ? new Uint8Array(await photo.arrayBuffer()) : undefined;
      const query = typeof form.get("query") === "string" ? String(form.get("query")) : "";
      return json(await recognizeItem(env.DB, env.AI, { query, photoBytes }), 200, { "cache-control": "private, no-store" });
    }
    const input = await body() as { query?: unknown } | null;
    return json(await recognizeItem(env.DB, env.AI, { query: typeof input?.query === "string" ? input.query : "" }), 200, { "cache-control": "private, no-store" });
  }
  if (path === "/api/staff/team" && method === "GET") return revisioned(request, env.DB, () => teamOverview(env.DB), hourSalt(), "private, no-store");
  if (path === "/api/staff/team/tasks" && method === "POST") return json(await createTeamTask(env.DB, account, await body()), 201);
  const teamTask = TEAM_TASK_PATH.exec(path);
  if (teamTask && method === "PATCH") return json(await updateTeamTask(env.DB, account, teamTask[1]!, await body()));
  if (teamTask && method === "DELETE") return json(await deleteTeamTask(env.DB, account, teamTask[1]!));
  if (path === "/api/staff/team/events" && method === "POST") return json(await createTeamEvent(env.DB, account, await body()), 201);
  const teamEvent = TEAM_EVENT_PATH.exec(path);
  if (teamEvent && method === "PATCH") return json(await updateTeamEvent(env.DB, account, teamEvent[1]!, await body()));
  if (teamEvent && method === "DELETE") return json(await deleteTeamEvent(env.DB, account, teamEvent[1]!));
  if (path === "/api/staff/team/settings" && method === "GET") return json(await getTeamWorkspaceSettings(env.DB), 200, { "cache-control": "private, no-store" });
  if (path === "/api/staff/team/settings" && method === "PUT") return json(await saveTeamWorkspaceSettings(env.DB, account, await body()));
  if (path === "/api/staff/team/pages" && method === "GET") return json({ pages: await listTeamPages(env.DB) }, 200, { "cache-control": "private, no-store" });
  if (path === "/api/staff/team/pages" && method === "POST") return json(await createTeamPage(env.DB, account, await body()), 201);
  const teamPage = TEAM_PAGE_PATH.exec(path);
  if (teamPage && method === "PATCH") return json(await updateTeamPage(env.DB, account, teamPage[1]!, await body()));
  if (teamPage && method === "DELETE") return json(await deleteTeamPage(env.DB, account, teamPage[1]!));
  // Optional insights follow current records after each visit; nothing else waits on this read. Their windows move with the clock,
  // so the validator is the revision and the hour, like Attention's (V1.16.4 §4.8).
  if (path === "/api/staff/home/insights" && method === "GET") return revisioned(request, env.DB, () => insights(env.DB), hourSalt(), "private, no-store");
  const reorder = REORDER_PATH.exec(path);
  if (reorder && method === "PATCH") return json(await updateReorder(env.DB, account, reorder[1]!, await body()));
  if (path === "/api/staff/items" && method === "POST") {
    const input = await body() as Record<string, unknown> | null;
    const opening = input?.openingQuantity ?? 0;
    if (typeof opening !== "number" || !Number.isInteger(opening) || opening < 0 || opening > 100_000) throw new InputError(400, "Opening quantity must be a whole number from 0 to 100000.");
    return json(await createItem(env.DB, account, parseItemInput(input), opening), 201);
  }
  const media = MEDIA_PATH.exec(path);
  if (media && method === "GET") return media[2] === "cutout" || media[2] === "pending" ? cutoutPicture(env.CATALOG_MEDIA, media[1]!, media[2] === "pending") : itemPhoto(env.CATALOG_MEDIA, media[1]!, media[2]!, request.headers.get("if-none-match"), Boolean(url.searchParams.get("p")));
  const match = ITEM_PATH.exec(path);
  // A movement asks this itself, together with its restock entry, to stay within its calls (inventory.ts recordMovement).
  if (match && method !== "GET" && match[2] !== "/merge" && match[2] !== "/movements") await requireCurrentItem(env.DB, match[1]!);
  if (match?.[2] === "/merge" && method === "POST") return json(await mergeItem(env.DB, account, match[1]!, await body()));
  if (match?.[2] === "/history" && method === "GET") return json(await itemHistory(env.DB, match[1]!, historyCursor(url.searchParams.get("before"))));
  if (match && !match[2] && method === "GET") {
    // Everything about the item at once, then its photo's stored sizes once the photo is known: two waits (V1.16.4 §4.8).
    const [detail, freshness, kits, links, photoCleanup] = await Promise.all([itemDetail(env.DB, match[1]!), itemFreshness(env.DB, match[1]!), kitsOfItem(env.DB, match[1]!),
      linksOf(env.DB, match[1]!), photoCleanupState(env, account)]);
    // Whether this photo has a cleaned picture, and whether cleaning is offered at all (the Images binding is present).
    const derivatives = detail.item.photo ? await photoDerivatives(env.CATALOG_MEDIA, detail.item.photo.id) : null;
    return json({ ...detail, item: { ...detail.item, photoCleanup, photo: detail.item.photo ? { ...detail.item.photo, ...derivatives, ...photoCleanup } : null }, freshness, kits, links });
  }
  if (match && !match[2] && method === "PATCH") {
    const input = await body() as Record<string, unknown> | null;
    return json(await updateItem(env.DB, account, match[1]!, parseItemInput(input), input?.updatedAt));
  }
  if (match?.[2] === "/settings" && method === "PATCH") {
    const input = await body() as Record<string, unknown> | null;
    return json(await updateItem(env.DB, account, match[1]!, parseStockSettings(input), input?.updatedAt));
  }
  if (match?.[2] === "/visual" && method === "PATCH") return json(await updateItemVisual(env.DB, account, match[1]!, await body()));
  if (match?.[2] === "/movements" && method === "POST") return json(await recordMovement(env.DB, account, match[1]!, await body()));
  if (match?.[2] === "/location-report" && method === "POST") return json(await reportLocation(env.DB, account, match[1]!, await body()), 201);
  if (match?.[2] === "/photo" && method === "PUT") {
    // Refuse an oversized bundle of display and selected-crop JPEGs while streaming.
    const form = await readCappedFormData(request, MAX_PHOTO_BODY, "That photo is too large.");
    if (!form) throw new InputError(400, "Invalid photo form.");
    // On a lease, only the first photo of an item this account catalogued.
    if (leased && (form.get("expected") !== "" || !await capturedBy(env.DB, account.accountId, match[1]!))) throw new InputError(403, "Sign in again to change this item's photo.");
    const saved = await putItemPhoto(env.DB, env.CATALOG_MEDIA, account, match[1]!, form);
    // A capture whose photo was not checked when it was taken (offline, or the check failed) is checked once, now that its record and
    // first photo are saved. The save above has already answered; this cannot change it.
    // Then up to two earlier captures whose check could not run yet (AI was off, out of allowance or failing) get theirs.
    if (form.get("recheck") === "1" && form.get("expected") === "") await afterwards(recheckCapturedPhoto(env.DB, env.AI, env.CATALOG_MEDIA, match[1]!).then(() => recheckWaiting(env.DB, env.AI, env.CATALOG_MEDIA)));
    return json({ updatedAt: saved.updatedAt, photo: { ...saved.photo, ...await photoCleanupState(env, account) } });
  }
  if (match?.[2] === "/photo" && method === "DELETE") return json(await removeItemPhoto(env.DB, env.CATALOG_MEDIA, account, match[1]!, url.searchParams.get("expected")));
  if (match?.[2] === "/cutout" && method === "POST") {
    let form: FormData | undefined;
    let input: { expected?: unknown; accept?: unknown } | null;
    if (request.headers.get("content-type")?.startsWith("multipart/form-data")) {
      form = await readCappedFormData(request, 600_000, "Those thumbnails are too large.") ?? undefined;
      if (!form) throw new InputError(400, "Invalid thumbnail form.");
      input = { expected: form.get("expected"), accept: form.get("accept") === "1" };
    } else input = await body() as { expected?: unknown; accept?: unknown } | null;
    // Repairing an already accepted photo's thumbnail sends nothing to Images, even with the switch off.
    if (input?.accept === true) {
      if (!await cleanupOn(env.DB) && !(typeof input.expected === "string" && await hasCutout(env.CATALOG_MEDIA, input.expected))) throw new InputError(503, "Picture cleanup is turned off.");
      return json(await acceptCutout(env.DB, env.CATALOG_MEDIA, account, match[1]!, input.expected, form));
    }
    if (form) throw new InputError(400, "Confirm the cleaned thumbnail before saving it.");
    if (await throttled(env.DB, `cutout:${account.accountId}`, 30, 24 * 60 * 60_000)) return json({ error: "Daily picture cleanup limit reached for your account." }, 429);
    return json(await makeCutout(env.DB, env.CATALOG_MEDIA, env.IMAGES, account, match[1]!, input?.expected));
  }
  if (match?.[2] === "/cutout" && method === "DELETE") return json(await removeCutout(env.DB, env.CATALOG_MEDIA, account, match[1]!, url.searchParams.get("expected"), url.searchParams.get("pending")));
  if (match?.[2] === "/open-units" && method === "POST") return json(await openUnitAction(env.DB, account, match[1]!, await body()));
  if (match?.[2] === "/loans" && method === "POST") {
    const form = await readCappedFormData(request, 9 * 1024 * 1024, "That loan form is too large.");
    if (!form) throw new InputError(400, "Invalid loan form.");
    return json(await createLoan(env.DB, env.EVIDENCE, account, match[1]!, form), 201);
  }
  const relation = RELATION_PATH.exec(path);
  if (relation && !relation[2] && method === "POST") return json(await linkItems(env.DB, account, relation[1]!, await body()), 201);
  if (relation?.[2] && method === "DELETE") return json(await unlinkItems(env.DB, account, relation[1]!, relation[2]));
  const known = match || keeping || relation || kit || kitMedia || template || session || media || reorder || loan || review || place || picture || resolving || check || settling || offerSession || printDetail || printAction || ownIdMediaMatch || teamTask || teamEvent || teamPage || ["/api/staff/session", "/api/staff/inventory", "/api/staff/stock", "/api/staff/loans", "/api/staff/self-service", "/api/staff/self-service/records", "/api/staff/activity", "/api/staff/activity/export", "/api/staff/operations", "/api/staff/reorders", "/api/staff/attention", "/api/staff/attention/summary", "/api/staff/home", "/api/staff/home/preferences", "/api/staff/home/insights", "/api/staff/assist/consolidation", "/api/staff/assist/consolidation/apply", "/api/staff/assist/recognize", "/api/staff/team", "/api/staff/team/tasks", "/api/staff/team/events", "/api/staff/team/settings", "/api/staff/team/pages", "/api/staff/items", "/api/staff/items/bulk", "/api/staff/catalogue", "/api/staff/catalogue/offline", "/api/staff/catalogue/snapshot", "/api/staff/catalogue/sessions", "/api/staff/catalogue/photo-name", "/api/staff/audits", "/api/staff/student-directory/lookup", "/api/staff/locations", "/api/staff/search", "/api/staff/kits", "/api/staff/kit-recent", "/api/staff/kit-templates", "/api/staff/me", "/api/staff/me/password", "/api/staff/me/sessions/revoke", "/api/staff/me/recovery-key", "/api/staff/me/id"].includes(path);
  return json({ error: known ? "Method not allowed." : "Not found." }, known ? 405 : 404);
}

/**
 * Phone self-service sync: public and anonymous, so same-origin, size-capped and rate-limited
 * per network and per phone (by events, not requests). A 429 just makes the phone retry later.
 */
async function selfServiceSync(request: Request, env: Env, url: URL): Promise<Response> {
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405, { allow: "POST" });
  if (!sameOrigin(request, url)) return json({ error: "Invalid request origin." }, 403);
  if (await selfServiceClosed(request, env)) return selfServicePaused();
  const size = Number(request.headers.get("content-length"));
  if (!size) return json({ error: "Missing content length." }, 411);
  if (size > MAX_SYNC_BYTES) return json({ error: "Too much at once." }, 413);
  const busy = () => json({ error: "Too many records at once. They are safe on your phone and will be sent shortly." }, 429, { "retry-after": "60" });
  const network = networkOf(request);
  // Requests are counted before anything is parsed; records are counted once the batch is read.
  if (await throttled(env.DB, `self-service-requests:${network}`, 120, 10 * 60_000)) return busy();
  const form = await request.formData().catch(() => null);
  if (!form) throw new InputError(400, "Malformed sync request.");
  const batch = { ...readBatch(form), network, clientTag: await networkTag(network, env) };
  const weight = batch.events.length;
  if (await throttled(env.DB, `self-service:${network}`, 300, 10 * 60_000, weight) || await throttled(env.DB, `self-service-device:${batch.deviceId}`, 100, 10 * 60_000, weight)) return busy();
  // Phones choose their own device ids, so old throttle rows are swept now and then.
  if (Math.random() < 0.02) await sweepStale(env.DB);
  return json(await syncEvents(env.DB, env.EVIDENCE, batch, (id) => form.get(`photo:${id}`)));
}

/**
 * A phone's "I can’t find it" / "Location looks wrong": public and anonymous, so same-origin, tiny, rate-limited per network,
 * only for an item Self-Service offers, and no free text but the reporter's name. It records an attention signal (location-reports.ts) and changes
 * nothing else. In the Administration test panel nothing is recorded.
 */
async function selfServiceLocationReport(request: Request, env: Env, url: URL): Promise<Response> {
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405, { allow: "POST" });
  if (!sameOrigin(request, url)) return json({ error: "Invalid request origin." }, 403);
  if (await selfServiceClosed(request, env)) return selfServicePaused();
  const size = Number(request.headers.get("content-length"));
  if (!size) return json({ error: "Missing content length." }, 411);
  if (size > 1024) return json({ error: "Too much at once." }, 413);
  const network = networkOf(request);
  if (await throttled(env.DB, `location-report:${network}`, 10, 10 * 60_000)) return json({ error: "Too many reports at once. Please ask DoL staff in person." }, 429, { "retry-after": "600" });
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  const itemId = body?.itemId;
  if (typeof itemId !== "string" || !ITEM_ID.test(itemId)) throw new InputError(400, "Choose an item.");
  if (request.headers.get("x-self-service-test") === "1") return json({ id: body?.id ?? null, recorded: false, test: true });
  return json(await reportLocation(env.DB, null, itemId, body, await networkTag(network, env)), 201);
}

/**
 * A short keyed hash of the sender's network, so staff can see that records came from the same
 * place without anyone storing or seeing the address itself. None without the signing secret.
 */
async function networkTag(network: string, env: Env): Promise<string | null> {
  if (!env.SESSION_SECRET) return null;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.SESSION_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const digest = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`self-service network:${network}`)));
  return [...digest.subarray(0, 4)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Owner recovery: public, same-origin, throttled, and able to do exactly one thing. */
async function recovery(request: Request, env: Env, url: URL): Promise<Response> {
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405, { allow: "POST" });
  if (!sameOrigin(request, url)) return json({ error: "Invalid request origin." }, 403);
  if (await throttled(env.DB, clientKey(request, "recovery"), 5, 15 * 60_000)) return json({ error: "Too many recovery attempts. Please wait 15 minutes." }, 429);
  return json(await recoverOwner(env.DB, await request.json().catch(() => null)));
}

async function route(request: Request, env: Env, url: URL, ctx?: ExecutionContext, requestId?: string): Promise<Response> {
  const path = url.pathname;
  if (path === "/api/public/catalog") {
    // It says whether Self-Service is open (V1.16.8), so an item's sheet on the Lending Hub can offer to record it there.
    // The catalog and the setting are read together, not one after the other (V1.16.9): each D1 call is a round trip.
    return request.method === "GET" ? revisionedEdgeCache(request, env.DB, ctx, 15, async () => {
      const [catalog, selfService] = await Promise.all([publicCatalog(env.DB), selfServiceState(env.DB)]);
      return { ...catalog, selfService };
    }, true) : json({ error: "Method not allowed." }, 405, { allow: "GET" });
  }
  const thumb = PUBLIC_THUMB_PATH.exec(path);
  if (thumb) {
    return request.method === "GET" ? publicThumb(env.DB, env.CATALOG_MEDIA, thumb[1]!, request.headers.get("If-None-Match"), async () => await selfServiceState(env.DB) === "open", thumb[2] as "thumb" | "detail") : json({ error: "Method not allowed." }, 405, { allow: "GET" });
  }
  const locationPictureMatch = PUBLIC_LOCATION_MEDIA_PATH.exec(path);
  if (locationPictureMatch) {
    return request.method === "GET" ? publicLocationPicture(env.DB, env.CATALOG_MEDIA, locationPictureMatch[1]!, locationPictureMatch[2]!, request.headers.get("If-None-Match"), async () => await selfServiceState(env.DB) === "open") : json({ error: "Method not allowed." }, 405, { allow: "GET" });
  }
  if (path === "/api/staff/login" || path === "/api/staff/logout") {
    if (request.method !== "POST") return json({ error: "Method not allowed." }, 405, { allow: "POST" });
    return path === "/api/staff/login" ? login(request, env, url) : logout(request, env, url);
  }
  if (path === "/api/recovery/owner") return recovery(request, env, url);
  if (path === "/api/self-service/catalog") {
    if (request.method !== "GET") return json({ error: "Method not allowed." }, 405, { allow: "GET" });
    if (await selfServiceClosed(request, env)) return selfServicePaused();
    if (request.headers.get("x-self-service-test") === "1") {
      return revisioned(request, env.DB, () => selfServiceCatalog(env.DB), "", "private, no-store");
    }
    return revisionedEdgeCache(request, env.DB, ctx, 15, () => selfServiceCatalog(env.DB), true, "no-store");
  }
  if (path === "/api/self-service/sync") return selfServiceSync(request, env, url);
  if (path === "/api/self-service/location-report") return selfServiceLocationReport(request, env, url);
  if (path === "/api/self-service/decisions") {
    return request.method === "GET" ? json(await reviewDecisions(env.DB, url.searchParams.get("ids"))) : json({ error: "Method not allowed." }, 405, { allow: "GET" });
  }
  if (path === "/api/public/printing/papers") {
    return request.method === "GET"
      ? revisionedEdgeCache(request, env.DB, ctx, 30, async () => ({ papers: await listPrintPaperItems(env.DB) }), false)
      : json({ error: "Method not allowed." }, 405, { allow: "GET" });
  }
  if (path === "/api/public/printing/submit") {
    if (request.method !== "POST") return json({ error: "Method not allowed." }, 405, { allow: "POST" });
    if (!sameOrigin(request, url)) return json({ error: "Invalid request origin." }, 403);
    if (await throttled(env.DB, clientKey(request, "print-submit"), 20, 10 * 60_000)) {
      return json({ error: "Too many printing submissions from this network. Please wait a few minutes." }, 429, { "retry-after": "600" });
    }
    const form = await readCappedFormData(request, MAX_PRINT_BODY, "The file is too large. Keep uploads under 10 MB.");
    if (!form) throw new InputError(400, "Invalid printing submission.");
    const result = await submitPrintJob(env.DB, env.EVIDENCE, env, form);
    return json(result.body, result.status);
  }
  if (path === "/api/public/printing/retry") {
    if (request.method !== "POST") return json({ error: "Method not allowed." }, 405, { allow: "POST" });
    if (!sameOrigin(request, url)) return json({ error: "Invalid request origin." }, 403);
    if (await throttled(env.DB, clientKey(request, "print-retry"), 20, 10 * 60_000)) {
      return json({ error: "Too many retry attempts. Please wait a few minutes." }, 429, { "retry-after": "600" });
    }
    const result = await retryPublicPrintEmail(env.DB, env.EVIDENCE, env, await request.json().catch(() => null));
    return json(result.body, result.status);
  }
  if (path === "/api/public/printing/pages") {
    if (request.method !== "POST") return json({ error: "Method not allowed." }, 405, { allow: "POST" });
    if (!sameOrigin(request, url)) return json({ error: "Invalid request origin." }, 403);
    if (await throttled(env.DB, clientKey(request, "print-pages"), 30, 10 * 60_000)) {
      return json({ error: "Too many page updates from this network. Please wait a few minutes." }, 429, { "retry-after": "600" });
    }
    const result = await updatePublicPrintPages(env.DB, await request.json().catch(() => null));
    return json(result.body, result.status);
  }
  if (path === "/api/public/printing/claim") {
    if (request.method !== "POST") return json({ error: "Method not allowed." }, 405, { allow: "POST" });
    if (!sameOrigin(request, url)) return json({ error: "Invalid request origin." }, 403);
    if (await throttled(env.DB, clientKey(request, "print-claim"), 30, 10 * 60_000)) {
      return json({ error: "Too many claim updates from this network. Please wait a few minutes." }, 429, { "retry-after": "600" });
    }
    const result = await recordPublicPrintClaim(env.DB, env.EVIDENCE, await request.formData());
    return json(result.body, result.status);
  }
  if (path.startsWith("/api/staff/")) return measuredStaffApi(request, env, url, ctx, requestId);
  if (path.startsWith("/api/")) return json({ error: "Not found." }, 404);
  // Items lived at /staff/inventory until V1.1; keep saved links and bookmarks working.
  // The build's record is for Administration's System page, read inside the Worker; the public has no use for it.
  if (path === "/build.json") return json({ error: "Not found." }, 404);
  if (path === "/staff/inventory") return Response.redirect(new URL(`/staff/items${url.search}`, url), 301);
  // Every staff page below /staff requires a live session before any HTML is served, except the Catalogue: it also opens on a
  // device's offline cataloguing lease (and offline, from the service worker), so the page itself decides. A signed-in visit to
  // the login page goes straight to the workspace.
  if (path.startsWith("/staff/") && path !== "/staff/catalogue") {
    const account = await accountFor(request, env);
    if (!account) return Response.redirect(new URL("/staff", url), 302);
    if (path.startsWith("/staff/admin") && !isAdmin(account)) return Response.redirect(new URL("/staff/items", url), 302);
  }
  if (path === "/staff" && request.method === "GET" && await accountFor(request, env)) return Response.redirect(new URL("/staff/home", url), 302);
  return assetCaching(await env.ASSETS.fetch(request), path);
}

/**
 * The route as a cost line records it: only the short lower-case words a route is made of, anything else (a record id, text a caller
 * typed) as ":id". A request that is signed out, refused before or at its route's gate (another origin, a password to change, no Hub
 * access, not an administrator), or finds nothing (no such route or record) is logged without its address at all.
 */
const routeOf = (path: string, status: number) => status === 401 ? "signed-out" : status === 403 ? "refused" : status === 404 ? "not-found"
  : path.split("/").map((part) => (/^[a-z-]{0,40}$/.test(part) ? part : ":id")).join("/");

/**
 * A staff request with its cost measured (V1.16.4 §4.8.6): its own view of D1 and the buckets counts and times each wait, the answer
 * carries `Server-Timing`, and every write and every read that sent a body logs one structured line. An expected refusal is answered
 * here, so it is measured and logged like any answer; anything else fails as before.
 */
async function measuredStaffApi(request: Request, env: Env, url: URL, ctx?: ExecutionContext, requestId?: string): Promise<Response> {
  const cost = startCost();
  const bucket = (binding: R2Bucket | undefined) => (binding ? measuredR2(binding, cost) : binding) as R2Bucket;
  const measured: Env = { ...env, DB: measuredD1(env.DB, cost), CATALOG_MEDIA: bucket(env.CATALOG_MEDIA), EVIDENCE: bucket(env.EVIDENCE), STAFF_IDS: bucket(env.STAFF_IDS) };
  let response: Response;
  let caught: unknown = null;
  try {
    response = await staffApi(request, measured, url, ctx);
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    caught = error;
    response = json({ error: error.message }, error.status);
  }
  const errorClass = response.status >= 400 ? classifyError(caught, response.status) : null;
  const line = costLine(routeOf(url.pathname, response.status), request.method, response.status, sizes.get(response) ?? null, cost, { requestId, errorClass });
  if (line) console.log(line);
  const headers = new Headers(response.headers);
  headers.set("Server-Timing", serverTiming(cost));
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

/**
 * Build files under /assets/ are named by their content, so browsers may keep them for a year.
 * The service worker script must always be revalidated, or installed phones would miss updates.
 */
function assetCaching(response: Response, path: string): Response {
  const cacheControl = path.startsWith("/assets/")
    ? "public, max-age=31536000, immutable"
    : path === "/sw.js"
      ? "no-cache"
      : path.startsWith("/brand/") || path.startsWith("/icons/") || path === "/touch-icon.png"
        ? "public, max-age=604800, stale-while-revalidate=86400"
        : path.startsWith("/qr/") || path.endsWith(".webmanifest")
          ? "public, max-age=86400, stale-while-revalidate=86400"
          : path === "/theme-boot.js"
            ? "public, max-age=3600, stale-while-revalidate=86400"
            : null;
  const manifest = path.endsWith(".webmanifest");
  if (!response.ok || (!cacheControl && !manifest)) return response;
  const headers = new Headers(response.headers);
  if (cacheControl) headers.set("cache-control", cacheControl);
  if (manifest) headers.set("content-type", "application/manifest+json");
  return new Response(response.body, { status: response.status, headers });
}

async function revisionedEdgeCache(
  request: Request,
  db: D1Database,
  ctx: ExecutionContext | undefined,
  ttlSeconds: number,
  load: () => Promise<object>,
  includeRevision: boolean,
  clientCacheControl?: string
): Promise<Response> {
  const revision = await catalogRevision(db);
  const etag = `"r${revision}"`;
  const edgeCacheControl = `public, max-age=${ttlSeconds}`;
  const cacheControl = clientCacheControl ?? `public, max-age=0, s-maxage=${ttlSeconds}, stale-while-revalidate=${ttlSeconds * 2}`;
  if (request.headers.get("If-None-Match")?.replace(/^W\//, "") === etag) {
    return new Response(null, { status: 304, headers: { etag, "cache-control": cacheControl } });
  }
  const storage = (globalThis as { caches?: { default?: Cache } }).caches?.default;
  const reqUrl = new URL(request.url);
  const cacheKey = storage ? new Request(`${reqUrl.origin}${reqUrl.pathname}?__rev=${revision}`, { method: "GET" }) : null;
  if (storage && cacheKey) {
    const hit = await storage.match(cacheKey).catch(() => undefined);
    if (hit) {
      const headers = new Headers(hit.headers);
      headers.set("cache-control", cacheControl);
      return new Response(hit.body, { status: hit.status, statusText: hit.statusText, headers });
    }
  }
  const payload = includeRevision ? { revision, ...await load() } : await load();
  const response = json(payload, 200, {
    etag,
    "cache-control": cacheControl
  });
  if (storage && cacheKey && response.status === 200) {
    const edgeHeaders = new Headers(response.headers);
    edgeHeaders.set("cache-control", edgeCacheControl);
    const edgeResponse = new Response(response.clone().body, { status: response.status, statusText: response.statusText, headers: edgeHeaders });
    const put = storage.put(cacheKey, edgeResponse).catch(() => undefined);
    if (ctx) ctx.waitUntil(put);
    else await put;
  }
  return response;
}

export default {
  async fetch(request: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const requestId = newRequestId();
    try {
      return secureHeaders(await route(request, env, url, ctx, requestId), url, requestId);
    } catch (error) {
      if (error instanceof InputError) return secureHeaders(json({ error: error.message }, error.status), url, requestId);
      console.error("request_failed", { requestId, path: routeOf(url.pathname, 500), errorClass: classifyError(error) });
      return secureHeaders(json({ error: "The service is temporarily unavailable.", requestId }, 500), url, requestId);
    }
  },
  async scheduled(_controller: ScheduledController, env: Env): Promise<void> {
    await sweepExpiredPrintTempFiles(env.DB, env.EVIDENCE).catch((error: unknown) => { console.error("scheduled_print_temp_sweep_failed", { errorClass: classifyError(error) }); });
    if (!env.STUDENT_DIRECTORY_SOURCE_URL?.trim()) return;
    await syncStudentDirectory(env.DB, null, { env }).catch((error: unknown) => { console.error("scheduled_student_directory_sync_failed", { errorClass: classifyError(error) }); });
  }
} satisfies ExportedHandler<Env>;
