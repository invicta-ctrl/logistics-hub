import "./admin.css";
import { DEPARTMENTS, type DepartmentCode } from "./directory-policy";
import { ACCESS_HINT, accessChoices, accessTag, bindCopy, canManage, oneTime } from "./account-ui";
import { adminPage, confirmImpact, verdict } from "./admin-frame";
import { type Access, type Role, accessLabel, forgetSession, loadSession, sessionAccess, shell } from "./staff-shell";
import { type Html, api, emptyState, failure, formatDateTime, html, icon, mount, navigate, onLeave, plural, setMessage, sheet as createSheet, sheetContent, shrinkPhoto, toast, working, stillShown } from "./ui";
import { formEdits, trackEdits } from "./unsaved";
import { ListPager, landOn, onLayoutChange } from "./pager";

type Row = {
  id: string; username: string; displayName: string; role: Role; access: Access;
  active: boolean; mustChangePassword: boolean; createdAt: string; lastLoginAt: string | null; openSessions: number;
  department?: string | null; position?: string | null; personId?: string | null; hasAvatar?: boolean;
};

const accountDept = (row: Row): string =>
  row.department ?? (row.access in DEPARTMENTS ? row.access : row.access === "OWNER" || row.access === "ADMIN" || row.access === "DOL_DIRECTOR" ? "DoL" : "OFFICER");
const deptLabel = (code: string): string => code === "OFFICER" ? "Officers" : DEPARTMENTS[code as DepartmentCode] ?? code;

/* ---------- Administration > Staff ---------- */

/** What each choice of role lets a person do, in the order the role menu offers them (the server decides; this only explains). */
const ROLE_GUIDE: ReadonlyArray<{ role: string; can: string }> = [
  { role: "DoL Staff", can: "Use the Logistics Hub: items, stock, loans, Self-Service review and activity." },
  { role: "DoL Director", can: "The same as DoL Staff, for now." },
  { role: "Other department staff and officers", can: "Sign in to their own account only. The Logistics Hub stays closed to them." },
  { role: "Owner", can: "Everything, including Administration, other owners' accounts, recovery and removing old personal details." }
];

/** What changing an account's role does to that person, before it is saved. */
function roleImpact(from: Access, to: Access): string {
  if (from === to) return "";
  const hub = (access: Access) => access === "DoL" || access === "DOL_DIRECTOR" || access === "ADMIN" || access === "OWNER";
  const admin = (access: Access) => access === "ADMIN" || access === "OWNER";
  const effects = [
    hub(from) && !hub(to) ? "They lose access to the Logistics Hub's items, stock and loans." : "",
    !hub(from) && hub(to) ? "They gain access to the Logistics Hub's items, stock and loans." : "",
    admin(from) && !admin(to) ? "They lose Administration." : "",
    !admin(from) && admin(to) ? "They gain Administration, including every account." : ""
  ].filter(Boolean);
  return [`${accessLabel(from)} → ${accessLabel(to)}. They are signed out everywhere and sign in again with the new role.`, ...effects].join(" ");
}

export async function staffAccounts(): Promise<void> {
  const onPage = stillShown();
  const session = await adminPage("staff", {
    title: "Staff",
    lede: (session) => session.role === "OWNER" ? "Manage staff accounts and department access." : "Manage staff accounts.",
    actions: html`<a class="button button--secondary" href="/staff/admin/directory" data-route aria-label="Open the Staff Directory">${icon("idCard")}USC Directory</a><button class="button button--primary" type="button" id="new-account">${icon("plus")}New account</button>`,
    body: () => html`
    <div id="staff-verdict">${verdict("ok", "Reading the accounts…")}</div>
    <section class="admin-block" aria-labelledby="accounts-title">
      <div class="admin-toolbar">
        <div class="dept-pills" id="dept-pills" role="group" aria-label="Filter by department"></div>
        <div class="admin-toolbar__search"><label class="visually-hidden" for="accounts-search">Search accounts</label><input id="accounts-search" type="search" autocomplete="off" placeholder="Search name, username, or role…" /></div>
      </div>
      <h2 id="accounts-title" class="visually-hidden">Accounts by department</h2>
      <div id="accounts"><div class="dept-section" aria-hidden="true">${Array.from({ length: 5 }, () => html`<div class="admin-skeleton-row"><span class="skeleton skeleton--text"></span><span class="skeleton skeleton--text"></span><span class="skeleton skeleton--text"></span><span class="skeleton skeleton--text"></span><span class="skeleton skeleton--text"></span></div>`)}</div></div>
    </section>
    <details class="hint-details">
      <summary>Role permissions guide</summary>
      <dl class="guide">${ROLE_GUIDE.map((entry) => html`<div><dt>${entry.role}</dt><dd>${entry.can}</dd></div>`)}</dl>
    </details>
    <dialog class="sheet" id="sheet" aria-labelledby="sheet-title"></dialog>`
  });
  if (!session) return;

  const sheet = document.querySelector<HTMLDialogElement>("#sheet")!;
  let rows: Row[] = [];
  let activeDept = "ALL";
  let query = "";
  bindCopy(sheet);
  // What the open sheet's forms hold that is not saved (V1.16.4 §4.7); a form already answered (created, reset) holds nothing.
  let edited: () => boolean = () => false;
  const panel = createSheet(sheet, { dirty: () => edited(), onClose: () => { edited = () => false; } });
  const close = () => panel.close(true);

  async function load(): Promise<void> {
    try {
      const { accounts } = await api<{ accounts: Row[] }>("/api/staff/admin/accounts");
      if (!onPage()) return;
      rows = accounts;
      // The verdict counts only what the Worker returned: accounts, how many are active, and who must still set a password.
      const enabled = accounts.filter((row) => row.active).length;
      const pending = accounts.filter((row) => row.active && row.mustChangePassword).length;
      mount(document.querySelector("#staff-verdict")!, verdict(pending ? "warn" : "ok",
        `${plural(accounts.length, "account")}, ${enabled === accounts.length ? "all active" : `${enabled} active`}.`,
        pending ? `${pending === 1 ? "One person" : `${pending} people`} must still set a password at first sign-in.` : "All active accounts have passwords set."));
      drawAccounts();
    } catch (error) {
      if (!onPage()) return;
      mount(document.querySelector("#staff-verdict")!, verdict("warn", "The accounts could not be read.", failure(error)));
      mount(document.querySelector("#accounts")!, emptyState("Accounts could not be loaded", failure(error), "", "error", 3));
    }
  }

  /** Accounts separated by department and paginated at 12 rows per page. */
  const pager = new ListPager("page", "Account pages", true, 12);
  function drawAccounts(): void {
    const deptCounts = new Map<string, number>();
    for (const row of rows) {
      const d = accountDept(row);
      deptCounts.set(d, (deptCounts.get(d) ?? 0) + 1);
    }
    const depts = [...deptCounts.keys()].sort((a, b) => (a === "DoL" ? -1 : b === "DoL" ? 1 : a.localeCompare(b)));
    if (activeDept !== "ALL" && !deptCounts.has(activeDept)) activeDept = "ALL";
    mount(document.querySelector("#dept-pills")!, html`
      <button type="button" class="dept-pill" data-dept="ALL" aria-pressed="${String(activeDept === "ALL")}">All <span class="dept-pill__count">${rows.length}</span></button>
      ${depts.map((d) => html`<button type="button" class="dept-pill" data-dept="${d}" aria-pressed="${String(activeDept === d)}"><span class="dept-dot dept-${d}" aria-hidden="true"></span>${d} <span class="dept-pill__count">${deptCounts.get(d)}</span></button>`)}
    `);

    const q = query.trim().toLowerCase();
    const filtered = rows.filter((row) => {
      if (activeDept !== "ALL" && accountDept(row) !== activeDept) return false;
      if (!q) return true;
      return `${row.displayName} ${row.username} ${accessLabel(row.access)} ${deptLabel(accountDept(row))} ${row.position ?? ""}`.toLowerCase().includes(q);
    });
    pager.ask(`${activeDept}:${q}`);
    const page = pager.slice(filtered);
    if (!page.rows.length) {
      mount(document.querySelector("#accounts")!, emptyState("No matching accounts", "Try a different department or search term.", "", "", 3));
      return;
    }

    const grouped = new Map<string, Row[]>();
    for (const row of page.rows) {
      const d = accountDept(row);
      const list = grouped.get(d) ?? [];
      list.push(row);
      grouped.set(d, list);
    }
    const orderedGroups = [...grouped.entries()].sort(([a], [b]) => (a === "DoL" ? -1 : b === "DoL" ? 1 : a.localeCompare(b)));

    mount(document.querySelector("#accounts")!, html`<div class="dept-sections">${orderedGroups.map(([dept, members]) => html`
      <section class="dept-section" aria-label="${deptLabel(dept)} accounts">
        <header class="dept-section__head">
          <h3 class="dept-section__title"><span class="dept-dot dept-${dept}" aria-hidden="true"></span>${deptLabel(dept)}</h3>
          <span class="dept-section__count">${plural(deptCounts.get(dept) ?? members.length, "account")}</span>
        </header>
        <div class="data-table-wrap data-table-wrap--responsive"><table class="data-table data-table--static">
          <caption class="visually-hidden">${deptLabel(dept)} accounts</caption>
          <thead><tr><th scope="col">Account</th><th scope="col">Role</th><th scope="col">Status</th><th scope="col">Last sign-in</th><th scope="col" class="col-qty">Sessions</th><th scope="col"><span class="visually-hidden">Actions</span></th></tr></thead>
          <tbody>${members.map((row) => html`<tr>
            <td><span class="cell-strong">${row.displayName}${row.id === session!.id ? html` <span class="muted">(you)</span>` : ""}</span><span class="cell-sub mono">${row.username}${row.position ? ` · ${row.position}` : ""}</span></td>
            <td>${accessTag(row.access)}</td>
            <td><span class="tags">${row.active ? html`<span class="tag tag--ok">Active</span>` : html`<span class="tag tag--bad">Disabled</span>`}${row.mustChangePassword ? html`<span class="tag tag--warn">Must set password</span>` : ""}</span></td>
            <td>${row.lastLoginAt ? formatDateTime(row.lastLoginAt) : html`<span class="muted">Never</span>`}</td>
            <td class="col-qty">${row.openSessions}</td>
            <td class="col-actions">${canManage(session!, row) && row.id !== session!.id ? html`<button type="button" class="button button--secondary button--sm" data-manage="${row.id}">Manage</button>` : row.id === session!.id ? html`<a class="button button--secondary button--sm" href="/staff/account" data-route>My account</a>` : html`<span class="muted">Owner only</span>`}</td>
          </tr>`)}</tbody>
        </table></div>
      </section>`)}</div>${page.footer}`);
  }

  function sheetShell(kicker: string, title: string, body: Html): void {
    mount(sheet, sheetContent(kicker, title, body));
    panel.open();
  }

  const passwordFields = (prefix: string) => html`<fieldset class="segmented segmented--2"><legend class="visually-hidden">Password</legend>
      <label><input type="radio" name="${prefix}-mode" value="generate" checked /><span>Generate one</span></label>
      <label><input type="radio" name="${prefix}-mode" value="custom" /><span>Type one</span></label></fieldset>
    <div class="field" data-custom hidden><label for="${prefix}-password">Temporary password</label><input id="${prefix}-password" name="password" type="password" autocomplete="new-password" minlength="12" /><p class="field__hint">At least 12 characters. They must change it at first sign-in.</p></div>`;
  const bindPasswordFields = (form: HTMLFormElement, prefix: string) => form.addEventListener("change", () => {
    form.querySelector<HTMLElement>("[data-custom]")!.hidden = new FormData(form).get(`${prefix}-mode`) !== "custom";
  });
  const passwordPayload = (form: HTMLFormElement, prefix: string) => new FormData(form).get(`${prefix}-mode`) === "custom" ? { password: String(new FormData(form).get("password")) } : { generate: true };

  function openCreate(): void {
    sheetShell("New account", "Create an account", html`<form class="form" id="create-form" novalidate>
      <div class="field-grid"><div class="field"><label for="c-name">Display name</label><input id="c-name" name="displayName" required maxlength="80" autocomplete="off" /></div>
      <div class="field"><label for="c-username">Username</label><input id="c-username" name="username" required maxlength="64" autocapitalize="none" spellcheck="false" autocomplete="off" /></div></div>
      <div class="field"><label for="c-role">Role</label><select id="c-role" name="access" aria-describedby="c-role-hint">${accessChoices(session!).map((access) => html`<option value="${access}">${accessLabel(access)}</option>`)}</select>
        <p class="field__hint" id="c-role-hint">${ACCESS_HINT}</p></div>
      ${passwordFields("c")}
      <div class="form-alert" id="create-alert" role="alert" hidden></div>
      <div class="form-actions"><button class="button button--primary" type="submit">Create account</button></div>
    </form><div id="create-result"></div>`);
    const form = sheet.querySelector<HTMLFormElement>("#create-form")!;
    const edits = formEdits(form);
    edited = () => !form.hidden && edits.dirty();
    bindPasswordFields(form, "c");
    form.querySelector<HTMLInputElement>("#c-name")!.focus();
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const values = new FormData(form);
      const settle = working(form);
      try {
        const result = await api<{ username: string; generatedPassword: string | null }>("/api/staff/admin/accounts", { method: "POST", body: JSON.stringify({ displayName: values.get("displayName"), username: values.get("username"), access: values.get("access"), ...passwordPayload(form, "c") }) });
        // The sheet went with the page: say what happened, and that a temporary password was never seen.
        if (!onPage()) { toast(`Account ${result.username} created.${result.generatedPassword ? " Its temporary password was not shown: reset it to get a new one." : ""}`); return; }
        form.hidden = true;
        mount(sheet.querySelector("#create-result")!, html`${result.generatedPassword ? oneTime(`Temporary password for ${result.username}`, result.generatedPassword, "Shown once and never stored. Give it to them privately; they must choose their own password at first sign-in.") : html`<p class="callout">${icon("check")}<span>Account created. They must replace the temporary password at first sign-in.</span></p>`}
          <div class="form-actions"><button type="button" class="button button--secondary" data-close>Done</button></div>`);
        toast(`Account ${result.username} created.`);
        await load();
      } catch (error) { if (onPage()) setMessage(sheet.querySelector("#create-alert")!, failure(error)); } finally { settle(); }
    });
  }

  function openManage(row: Row): void {
    // An account whose role is no longer offered (Administrator) keeps it in the list until changed.
    const choices = accessChoices(session!).includes(row.access) ? accessChoices(session!) : [row.access, ...accessChoices(session!)];
    sheetShell(`${accessLabel(row.access)} · ${row.username}`, row.displayName, html`
      <form class="form form-section" id="profile-form" novalidate>
        <h3 class="form-section__title">Profile and role</h3>
        <div class="field-grid"><div class="field"><label for="m-name">Display name</label><input id="m-name" name="displayName" value="${row.displayName}" maxlength="80" /></div>
        <div class="field"><label for="m-username">Username</label><input id="m-username" name="username" value="${row.username}" maxlength="64" autocapitalize="none" spellcheck="false" /></div></div>
        <div class="field"><label for="m-role">Role</label><select id="m-role" name="access" aria-describedby="m-role-hint">${choices.map((access) => html`<option value="${access}" ${access === row.access ? html`selected` : ""}>${accessLabel(access)}</option>`)}</select><p class="field__hint" id="m-role-hint">${ACCESS_HINT}</p></div>
        <p class="field__hint">Changing the username or role signs them out everywhere.</p>
        <p class="impact-note" id="m-impact" role="status" hidden></p>
        <div class="form-alert" id="profile-alert" role="alert" hidden></div>
        <div class="form-actions"><button class="button button--primary" type="submit">Save</button></div>
      </form>
      <form class="form form-section" id="password-form" novalidate>
        <h3 class="form-section__title">Reset password</h3>
        <p class="field__hint">The current password stops working immediately and they are signed out. They choose their own at next sign-in.</p>
        ${passwordFields("p")}
        <div class="form-alert" id="password-alert" role="alert" hidden></div>
        <div class="form-actions"><button class="button button--secondary" type="submit">Reset password</button></div>
        <div id="password-result"></div>
      </form>
      <div class="form-section">
        <h3 class="form-section__title">Access</h3>
        <p class="field__hint">${row.openSessions ? `${plural(row.openSessions, "open session")}.` : "No open sessions."} Last sign-in: ${row.lastLoginAt ? formatDateTime(row.lastLoginAt) : "never"}.</p>
        <div class="form-alert" id="access-alert" role="alert" hidden></div>
        <div class="form-actions form-actions--start">
          <button class="button button--secondary" type="button" id="revoke">Sign out everywhere</button>
          <button class="button ${row.active ? "button--danger" : "button--primary"}" type="button" id="toggle-active">${row.active ? "Disable account" : "Enable account"}</button>
        </div>
      </div>`);
    const profile = sheet.querySelector<HTMLFormElement>("#profile-form")!;
    // The consequence of a different role, in words, before it is saved.
    const impact = sheet.querySelector<HTMLElement>("#m-impact")!;
    sheet.querySelector<HTMLSelectElement>("#m-role")!.addEventListener("change", (event) => {
      const text = roleImpact(row.access, (event.target as HTMLSelectElement).value as Access);
      impact.textContent = text;
      impact.hidden = !text;
    });
    profile.addEventListener("submit", async (event) => {
      event.preventDefault();
      const values = new FormData(profile);
      if (values.get("access") !== row.access) {
        const confirmed = await confirmImpact({ kicker: `${accessLabel(row.access)} · ${row.username}`, title: `Change the role of ${row.displayName}?`, impact: html`<p>${roleImpact(row.access, values.get("access") as Access)}</p>`, confirm: "Change role" });
        if (!confirmed) return;
      }
      const settle = working(profile);
      try {
        const result = await api<{ changed: number; sessionsRevoked?: boolean }>(`/api/staff/admin/accounts/${encodeURIComponent(row.id)}`, { method: "PATCH", body: JSON.stringify({ displayName: values.get("displayName"), username: values.get("username"), access: values.get("access") }) });
        toast(result.changed ? `Saved${result.sessionsRevoked ? "; they were signed out" : ""}.` : "No changes to save.");
        close();
        await load();
      } catch (error) { if (onPage()) setMessage(sheet.querySelector("#profile-alert")!, failure(error)); } finally { settle(); }
    });
    const reset = sheet.querySelector<HTMLFormElement>("#password-form")!;
    const profileEdits = formEdits(profile);
    const resetEdits = formEdits(reset);
    edited = () => profileEdits.dirty() || resetEdits.dirty();
    bindPasswordFields(reset, "p");
    reset.addEventListener("submit", async (event) => {
      event.preventDefault();
      const settle = working(reset);
      try {
        const result = await api<{ generatedPassword: string | null }>(`/api/staff/admin/accounts/${encodeURIComponent(row.id)}/password`, { method: "POST", body: JSON.stringify(passwordPayload(reset, "p")) });
        if (!onPage()) { toast(`Password reset for ${row.username}.${result.generatedPassword ? " The temporary password was not shown: reset it again to get a new one." : ""}`); return; }
        mount(sheet.querySelector("#password-result")!, result.generatedPassword
          ? oneTime(`New temporary password for ${row.username}`, result.generatedPassword, "Shown once and never stored. They must choose their own password at next sign-in.")
          : html`<p class="callout">${icon("check")}<span>Password reset. They must choose their own at next sign-in.</span></p>`);
        resetEdits.reset();
        toast(`Password reset for ${row.username}.`);
        void load();
      } catch (error) { if (onPage()) setMessage(sheet.querySelector("#password-alert")!, failure(error)); } finally { settle(); }
    });
    sheet.querySelector("#revoke")!.addEventListener("click", async (event) => {
      const button = event.currentTarget as HTMLButtonElement;
      const confirmed = await confirmImpact({ kicker: `${accessLabel(row.access)} · ${row.username}`, title: `Sign ${row.displayName} out everywhere?`, impact: html`<p>${row.openSessions ? `${plural(row.openSessions, "open session")} end now.` : "They have no open sessions."} They can sign in again with their password.</p>`, confirm: "Sign out everywhere" });
      if (!confirmed) return;
      const settle = working(button);
      try { await api(`/api/staff/admin/accounts/${encodeURIComponent(row.id)}/sessions/revoke`, { method: "POST" }); toast(`${row.username} was signed out everywhere.`); close(); await load(); }
      catch (error) { if (onPage()) setMessage(sheet.querySelector("#access-alert")!, failure(error)); }
      finally { settle(); }
    });
    sheet.querySelector("#toggle-active")!.addEventListener("click", async (event) => {
      const button = event.currentTarget as HTMLButtonElement;
      if (row.active && !await confirmImpact({ kicker: `${accessLabel(row.access)} · ${row.username}`, title: `Disable ${row.displayName}?`, impact: html`<p>They are signed out now and cannot sign in until the account is enabled again. Their loans, history and Staff Directory record stay as they are.</p>`, confirm: "Disable account", danger: true })) return;
      const settle = working(button);
      try { await api(`/api/staff/admin/accounts/${encodeURIComponent(row.id)}`, { method: "PATCH", body: JSON.stringify({ active: !row.active }) }); toast(`${row.username} ${row.active ? "disabled" : "enabled"}.`); close(); await load(); }
      catch (error) { if (onPage()) setMessage(sheet.querySelector("#access-alert")!, failure(error)); }
      finally { settle(); }
    });
  }

  document.querySelector("#new-account")!.addEventListener("click", openCreate);
  document.querySelector("#dept-pills")?.addEventListener("click", (event) => {
    const btn = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-dept]");
    if (!btn) return;
    activeDept = btn.dataset.dept!;
    drawAccounts();
  });
  let searchTimer = 0;
  document.querySelector<HTMLInputElement>("#accounts-search")?.addEventListener("input", (event) => {
    const val = (event.target as HTMLInputElement).value;
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(() => { query = val; drawAccounts(); }, 100);
  });
  const accountsList = document.querySelector<HTMLElement>("#accounts")!;
  onLeave(onLayoutChange(() => { if (rows.length) drawAccounts(); }));
  accountsList.addEventListener("click", (event) => {
    const turned = pager.handle(event.target as HTMLElement);
    if (turned) { drawAccounts(); landOn(accountsList, turned, () => [...accountsList.querySelectorAll<HTMLElement>("tbody [data-manage], tbody a.button")]); return; }
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-manage]");
    const row = rows.find((entry) => entry.id === button?.dataset.manage);
    if (row) openManage(row);
  });
  await load();
}

/* ---------- My account ---------- */

export async function myAccount(): Promise<void> {
  const onPage = stillShown();
  const session = await loadSession("account");
  if (!session) return;
  document.title = "My account · Staff workspace";
  const recovery = session.recovery;
  let configured = Boolean(recovery?.configured);
  const meta = session.directoryMeta;
  const vQuery = meta?.avatarVersion ? `?v=${encodeURIComponent(meta.avatarVersion)}` : "";
  const avatarUrl = meta?.hasAvatar ? `/api/staff/me/id/avatar${vQuery}` : meta?.hasId ? "/api/staff/me/id/face" : null;
  const avatarInitials = session.displayName.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]!.toUpperCase()).join("") || "?";
  const deptName = session.directory ? (DEPARTMENTS[session.directory.department as DepartmentCode] ?? session.directory.department) : null;

  shell(session, "account", html`
    <header class="page-header">
      <div><h1>My account</h1><p>Personal profile, sign-in security, and USC ID access.</p></div>
    </header>
    ${session.hub === false && !session.mustChangePassword ? html`<div class="callout callout--action">${icon("info")}<p><strong>Your sign-in is set up as ${accessLabel(sessionAccess(session))}.</strong> Logistics Hub inventory tools are limited to Department of Logistics staff; manage your account and USC ID here.</p></div>` : ""}
    ${session.mustChangePassword ? html`<div class="callout callout--action" role="alert">${icon("alert")}<p><strong>Choose your own password to continue.</strong> Replace your temporary password to unlock the workspace.</p></div>` : ""}
    <section class="account-hero" aria-label="Profile overview">
      <div class="account-hero__identity">
        <span class="account-hero__avatar" aria-hidden="true">${avatarInitials}${avatarUrl ? html`<img class="avatar__img" src="${avatarUrl}" alt="" decoding="async" />` : ""}</span>
        <div class="account-hero__meta">
          <div class="account-hero__title"><h2>${session.displayName}</h2>${accessTag(sessionAccess(session))}</div>
          <p class="account-hero__sub"><span class="mono">${session.username}</span>${session.directory ? html` · ${session.directory.position ? `${session.directory.position} · ` : ""}${deptName}` : " · No linked directory record"}</p>
          ${meta?.studentId ? html`<p class="account-hero__id mono">Student ID ${meta.studentId}</p>` : ""}
        </div>
      </div>
      <div class="account-hero__actions">
        ${session.directory ? html`
          <label class="button button--secondary button--sm">${icon("camera")}${meta?.hasAvatar ? "Change photo" : "Upload photo"}<input type="file" accept="image/*" hidden data-own-avatar /></label>
          ${meta?.hasAvatar ? html`<button class="button button--ghost button--sm" type="button" data-own-avatar-remove>Remove photo</button>` : ""}
          <button class="button button--primary button--sm" type="button" id="view-my-id">${icon("idCard")}View 3D USC ID</button>
          ${meta?.studentId ? html`<button class="button button--ghost button--sm" type="button" data-copy="${meta.studentId}">Copy ID</button>` : ""}
        ` : html`<span class="muted">Link your sign-in in USC Directory to upload a profile photo or view your 3D ID.</span>`}
      </div>
    </section>
    <div class="account-grid">
      <div class="account-col">
        ${session.mustChangePassword ? "" : html`
        <form class="panel form" id="profile-form" novalidate>
          <h2 class="panel__title">Profile</h2>
          <div class="field-grid">
            <div class="field"><label for="name">Display name</label><input id="name" name="displayName" value="${session.displayName}" maxlength="80" /></div>
            <div class="field"><label for="username">Username</label><input id="username" name="username" value="${session.username}" maxlength="64" autocapitalize="none" spellcheck="false" /></div>
          </div>
          <p class="field__hint">Changing your username signs out other devices.</p>
          <div class="form-alert" id="profile-alert" role="alert" hidden></div>
          <div class="form-actions"><button class="button button--primary" type="submit">Save profile</button></div>
        </form>`}
        <form class="panel form" id="password-form" novalidate>
          <h2 class="panel__title">Password</h2>
          <div class="field"><label for="current">Current password</label><input id="current" name="currentPassword" type="password" autocomplete="current-password" required /></div>
          <div class="field-grid">
            <div class="field"><label for="next">New password</label><input id="next" name="newPassword" type="password" autocomplete="new-password" minlength="12" required aria-describedby="next-hint" /></div>
            <div class="field"><label for="repeat">Repeat new password</label><input id="repeat" name="repeat" type="password" autocomplete="new-password" required /></div>
          </div>
          <p class="field__hint" id="next-hint">At least 12 characters.</p>
          <div class="form-alert" id="password-alert" role="alert" hidden></div>
          <div class="form-actions"><button class="button button--primary" type="submit">Change password</button></div>
        </form>
      </div>
      <div class="account-col">
        ${session.mustChangePassword ? "" : html`
        <section class="panel" aria-labelledby="sessions-title">
          <h2 class="panel__title" id="sessions-title">Active sessions</h2>
          <p class="field__hint">End every session except this device.</p>
          <div class="form-actions form-actions--start"><button class="button button--secondary" type="button" id="revoke-others">Sign out other devices</button></div>
        </section>`}
        ${session.role === "OWNER" && !session.mustChangePassword ? html`
        <section class="panel" aria-labelledby="recovery-title">
          <h2 class="panel__title" id="recovery-title">Owner recovery key</h2>
          <p class="recovery-status">${recovery?.configured ? html`<span class="tag tag--ok">Configured</span> since ${formatDateTime(recovery.createdAt!)}` : html`<span class="tag tag--warn">Not configured</span>`}</p>
          <p class="field__hint">One-time offline reset key for owner access. Store it in a password manager or pair via Owner Console.</p>
          <div class="form-alert" id="recovery-alert" role="alert" hidden></div>
          <div class="form-actions form-actions--start">
            <button class="button button--secondary" type="button" id="rotate-key">${recovery?.configured ? "Replace recovery key" : "Create recovery key"}</button>
            ${recovery?.configured ? html`<button class="button button--danger" type="button" id="revoke-key">Revoke recovery key</button>` : ""}
          </div>
          <div id="recovery-result"></div>
        </section>` : ""}
      </div>
    </div>`);
  // The page area stays from page to page (V1.16.5), so this listener leaves with the page.
  onLeave(bindCopy(document.querySelector("#main-content")!));
  document.querySelector("#view-my-id")?.addEventListener("click", () => {
    void import("./staff-ids").then((module) => module.openMyCard()).catch(() => toast("Could not open your USC ID.", "error"));
  });
  document.querySelector<HTMLInputElement>("[data-own-avatar]")?.addEventListener("change", async (event) => {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (!file) return;
    try {
      const blob = await shrinkPhoto(file, 400_000, 900, 0.84);
      const fd = new FormData();
      fd.append("avatar", new File([blob], "avatar.jpg", { type: "image/jpeg" }));
      await api("/api/staff/me/id/avatar", { method: "PUT", body: fd });
      toast("Profile photo updated.");
      forgetSession();
      if (onPage()) navigate("/staff/account", true);
    } catch (error) {
      toast(failure(error), "error");
    }
  });
  document.querySelector("[data-own-avatar-remove]")?.addEventListener("click", async () => {
    try {
      await api("/api/staff/me/id/avatar", { method: "DELETE" });
      toast("Profile photo removed.");
      forgetSession();
      if (onPage()) navigate("/staff/account", true);
    } catch (error) {
      toast(failure(error), "error");
    }
  });

  const passwordForm = document.querySelector<HTMLFormElement>("#password-form")!;
  const profileForm = document.querySelector<HTMLFormElement>("#profile-form");
  // A half-typed password or profile change asks before any way out (V1.16.4 §4.7); a saved one clears or leaves the page.
  const passwordEdits = formEdits(passwordForm);
  const profileEdits = profileForm ? formEdits(profileForm) : null;
  onLeave(trackEdits(() => passwordEdits.dirty() || Boolean(profileEdits?.dirty())));
  passwordForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const values = new FormData(passwordForm);
    const alert = passwordForm.querySelector<HTMLElement>("#password-alert")!;
    if (values.get("newPassword") !== values.get("repeat")) { setMessage(alert, "The new passwords do not match."); passwordForm.querySelector<HTMLInputElement>("#repeat")!.focus(); return; }
    const settle = working(passwordForm);
    try {
      await api("/api/staff/me/password", { method: "POST", body: JSON.stringify({ currentPassword: values.get("currentPassword"), newPassword: values.get("newPassword") }) });
      toast("Password changed. Your other devices were signed out.");
      forgetSession();
      if (!onPage()) return;
      if (session.mustChangePassword) navigate("/staff/home", true);
      else { passwordForm.reset(); setMessage(alert, ""); }
    } catch (error) { setMessage(alert, failure(error)); } finally { settle(); }
  });

  document.querySelector<HTMLFormElement>("#profile-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget as HTMLFormElement;
    const values = new FormData(form);
    const settle = working(form);
    try {
      const result = await api<{ changed: number }>("/api/staff/me", { method: "PATCH", body: JSON.stringify({ displayName: values.get("displayName"), username: values.get("username") }) });
      toast(result.changed ? "Profile saved." : "No changes to save.");
      if (!result.changed) return;
      forgetSession();
      if (!onPage()) return;
      // The page is drawn again for the new name, unless a password is half typed: a redraw would empty it without asking.
      if (passwordEdits.dirty()) profileEdits?.reset();
      else navigate("/staff/account", true);
    } catch (error) { if (onPage()) setMessage(form.querySelector("#profile-alert")!, failure(error)); } finally { settle(); }
  });

  document.querySelector("#revoke-others")?.addEventListener("click", async () => {
    try { await api("/api/staff/me/sessions/revoke", { method: "POST" }); toast("Your other devices were signed out."); }
    catch (error) { toast(failure(error), "error"); }
  });

  document.querySelector("#rotate-key")?.addEventListener("click", async () => {
    if (configured && !window.confirm("Replace your recovery key? The current one (including a paired computer's copy) stops working.")) return;
    try {
      const { recoveryKey } = await api<{ recoveryKey: string }>("/api/staff/me/recovery-key", { method: "POST" });
      configured = true;
      // The key is shown once, on this page. Left meanwhile, it was never seen: saying so beats a key no one has.
      if (!onPage()) { toast("A new recovery key was issued but not shown, and the previous one no longer works. Open My account and replace it again.", "error"); return; }
      mount(document.querySelector("#recovery-result")!, oneTime("Your owner recovery key", recoveryKey, "Shown once. Store it offline (print it, or save it in a password manager). Anyone holding it can reset your owner password, so keep it private. Re-pair the Owner Console if you use it."));
      toast("New recovery key issued. The previous key no longer works.");
    } catch (error) { if (onPage()) setMessage(document.querySelector("#recovery-alert")!, failure(error)); }
  });

  document.querySelector("#revoke-key")?.addEventListener("click", async () => {
    if (!window.confirm("Revoke your recovery key? You will have no way to recover a forgotten owner password until you create a new one.")) return;
    try {
      await api("/api/staff/me/recovery-key", { method: "DELETE" });
      toast("Recovery key revoked.");
      // Shown in place, so a half-typed password or profile change stays as it is.
      configured = false;
      if (!onPage()) return;
      mount(document.querySelector(".recovery-status")!, html`<span class="tag tag--warn">Not configured</span>`);
      document.querySelector("#rotate-key")!.textContent = "Create recovery key";
      document.querySelector("#revoke-key")?.remove();
      document.querySelector<HTMLElement>("#rotate-key")!.focus();
    } catch (error) { if (onPage()) setMessage(document.querySelector("#recovery-alert")!, failure(error)); }
  });
}
