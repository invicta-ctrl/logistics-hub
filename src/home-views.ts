import { type Html, emptyState, formatDate, html, icon, mount, plural } from "./ui";

export type HomeView = "list" | "table" | "board" | "calendar";
export type CoordinatorUrgency = "NOW" | "SOON" | "LATER";
export type CoordinatorEntry = {
  key: string;
  reason: string;
  source: string;
  urgency: CoordinatorUrgency;
  basis?: string;
  title: string;
  why: string;
  since?: string | null;
  href: string;
  action: string;
};
export type CoordinatorCheck = {
  id: string;
  place: string | null;
  status: string;
  expected: number;
  startedAt: string;
  updatedAt: string;
};
export type CalendarLoan = {
  id: string;
  itemName: string;
  borrowerName: string;
  quantity: number;
  unit: string;
  returnBy: string | null;
  status: string;
};
export type PersonalCalendarTask = {
  id: string;
  title: string;
  status: string;
  dueDate: string | null;
};
export type CoordinatorState = {
  view: Exclude<HomeView, "list">;
  source: string;
  includeLater: boolean;
  sortBy: "urgency" | "source" | "date";
  month: string; // YYYY-MM
  selectedDate: string; // YYYY-MM-DD
  onViewChange: (view: HomeView) => void;
};

const SOURCES = ["All", "Loans", "Stock", "Locations", "Kits", "Catalog", "Self-Service"] as const;
const URGENCY_RANK: Record<CoordinatorUrgency, number> = { NOW: 0, SOON: 1, LATER: 2 };
const URGENCY_LABEL: Record<CoordinatorUrgency, string> = { NOW: "Now", SOON: "Soon", LATER: "Routine" };
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTH_FMT = new Intl.DateTimeFormat("en-PH", { month: "long", year: "numeric", timeZone: "Asia/Manila" });
const DAY_FULL_FMT = new Intl.DateTimeFormat("en-PH", { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "Asia/Manila" });
const ISO_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" });

/** Normalizes an ISO timestamp or YYYY-MM-DD string to Manila YYYY-MM-DD. */
function toManilaDay(value: string | null | undefined): string | null {
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) return null;
  return ISO_DAY.format(new Date(parsed));
}

function pillMarkup(urgency: CoordinatorUrgency): Html {
  const cls = urgency === "LATER" ? "home-pill--later" : `home-pill--${urgency.toLowerCase()}`;
  return html`<span class="home-pill ${cls}">${URGENCY_LABEL[urgency]}</span>`;
}

function filterToolbar(entries: CoordinatorEntry[], state: CoordinatorState): Html {
  return html`<div class="home-filters" role="group" aria-label="Filter by area">${SOURCES.map((source) => {
    const count = source === "All" ? entries.length : entries.filter((entry) => entry.source === source).length;
    if (source !== "All" && count === 0) return "";
    const active = state.source === source;
    return html`<button type="button" class="chip ${active ? "is-active" : ""}" data-coord-source="${source}" aria-pressed="${String(active)}">${source}<span class="chip__count">${count}</span></button>`;
  })}</div>`;
}

function filteredEntries(entries: CoordinatorEntry[], state: CoordinatorState): CoordinatorEntry[] {
  return state.source === "All" ? entries : entries.filter((entry) => entry.source === state.source);
}

/* ---------- 1. Coordinator Table ---------- */

function renderTable(entries: CoordinatorEntry[], state: CoordinatorState): Html {
  const scoped = filteredEntries(entries, state);
  const routineCount = scoped.filter((entry) => entry.urgency === "LATER").length;
  const visible = (state.includeLater ? scoped : scoped.filter((entry) => entry.urgency !== "LATER")).slice().sort((a, b) => {
    if (state.sortBy === "source") return a.source.localeCompare(b.source) || URGENCY_RANK[a.urgency] - URGENCY_RANK[b.urgency];
    if (state.sortBy === "date") return (toManilaDay(b.since) ?? "").localeCompare(toManilaDay(a.since) ?? "") || URGENCY_RANK[a.urgency] - URGENCY_RANK[b.urgency];
    return URGENCY_RANK[a.urgency] - URGENCY_RANK[b.urgency] || a.source.localeCompare(b.source);
  });

  return html`
    <div class="home-group__head">
      <div>
        <h2>Coordinator table</h2>
        <p class="muted home-coord__sub">${plural(visible.length, "task")} shown${state.source !== "All" ? ` in ${state.source}` : ""}.</p>
      </div>
      <div class="home-group__tools">
        ${routineCount ? html`<button type="button" class="button button--secondary button--sm" data-coord-later aria-pressed="${String(state.includeLater)}">${state.includeLater ? "Hide routine work" : `Include routine work (${routineCount})`}</button>` : ""}
        <div class="sort-toggle" role="group" aria-label="Sort table">
          <button type="button" data-coord-sort="urgency" aria-pressed="${String(state.sortBy === "urgency")}">Urgency</button>
          <button type="button" data-coord-sort="source" aria-pressed="${String(state.sortBy === "source")}">Area</button>
          <button type="button" data-coord-sort="date" aria-pressed="${String(state.sortBy === "date")}">Date</button>
        </div>
      </div>
    </div>
    ${filterToolbar(entries, state)}
    ${visible.length ? html`<div class="data-table-wrap"><table class="data-table">
      <thead><tr><th scope="col">Task or item</th><th scope="col">Area</th><th scope="col">Reason</th><th scope="col">Date</th><th scope="col">Action</th></tr></thead>
      <tbody>${visible.map((entry) => {
        const day = toManilaDay(entry.since);
        return html`<tr>
          <td><div class="coord-table__title">${entry.title} ${pillMarkup(entry.urgency)}</div>${entry.basis ? html`<div class="home-row__basis">${entry.basis}</div>` : ""}</td>
          <td><span class="tag">${entry.source}</span></td>
          <td>${entry.why}</td>
          <td>${day ? formatDate(day) : "—"}</td>
          <td><a class="text-link" href="${entry.href}" data-route>${entry.action}</a></td>
        </tr>`;
      })}</tbody>
    </table></div>` : emptyState("Nothing matches this filter", "Try another area or include routine work.", "", "", 3)}`;
}

/* ---------- 2. Team Coordinator Tasking Board ---------- */

function boardCard(entry: CoordinatorEntry): Html {
  const day = toManilaDay(entry.since);
  return html`<article class="coord-card">
    <div class="coord-card__top">${pillMarkup(entry.urgency)}<span class="tag">${entry.source}</span></div>
    <h4 class="coord-card__title">${entry.title}</h4>
    <p class="coord-card__why">${entry.why}</p>
    <div class="coord-card__foot">
      <span class="muted">${day ? formatDate(day) : "Needs review"}</span>
      <a class="home-row__go" href="${entry.href}" data-route>${entry.action}${icon("next")}</a>
    </div>
  </article>`;
}

function renderBoard(entries: CoordinatorEntry[], checks: CoordinatorCheck[], state: CoordinatorState): Html {
  const scoped = filteredEntries(entries, state);
  const now = scoped.filter((entry) => entry.urgency === "NOW");
  const soon = scoped.filter((entry) => entry.urgency === "SOON");
  const later = scoped.filter((entry) => entry.urgency === "LATER");

  return html`
    <div class="home-group__head">
      <div>
        <h2>Personal tasking board</h2>
        <p class="muted home-coord__sub">Organized by urgency and your active place checks.</p>
      </div>
      <div class="home-group__tools">
        <a class="button button--secondary button--sm" href="/staff/attention" data-route>Open attention queue ${icon("next")}</a>
      </div>
    </div>
    ${filterToolbar(entries, state)}
    <div class="coord-board">
      <section class="coord-col" aria-labelledby="coord-col-now">
        <header class="coord-col__head"><h3 id="coord-col-now">Act now</h3><span class="nav-badge">${now.length}</span></header>
        <div class="coord-col__cards">${now.length ? now.map(boardCard) : html`<p class="muted coord-col__empty">Nothing urgent right now.</p>`}</div>
      </section>
      <section class="coord-col" aria-labelledby="coord-col-soon">
        <header class="coord-col__head"><h3 id="coord-col-soon">Act soon</h3><span class="nav-badge">${soon.length}</span></header>
        <div class="coord-col__cards">${soon.length ? soon.map(boardCard) : html`<p class="muted coord-col__empty">Nothing queued for soon.</p>`}</div>
      </section>
      <section class="coord-col" aria-labelledby="coord-col-later">
        <header class="coord-col__head"><h3 id="coord-col-later">When there is time</h3><span class="nav-badge">${later.length}</span></header>
        <div class="coord-col__cards">${later.length ? later.slice(0, 12).map(boardCard) : html`<p class="muted coord-col__empty">No routine backlog.</p>`}${later.length > 12 ? html`<a class="text-link coord-col__more" href="/staff/attention?urgency=LATER" data-route>View all ${later.length} routine tasks</a>` : ""}</div>
      </section>
      <section class="coord-col" aria-labelledby="coord-col-checks">
        <header class="coord-col__head"><h3 id="coord-col-checks">In progress · Place checks</h3><span class="nav-badge">${checks.length}</span></header>
        <div class="coord-col__cards">${checks.length ? checks.map((check) => html`<article class="coord-card">
          <div class="coord-card__top"><span class="tag tag--brand">${check.status === "PAUSED" ? "Paused" : "Open"}</span><span class="tag">Locations</span></div>
          <h4 class="coord-card__title">Check of ${check.place ?? "a place"}</h4>
          <p class="coord-card__why">${plural(check.expected, "item")} expected</p>
          <div class="coord-card__foot">
            <span class="muted">${formatDate(toManilaDay(check.updatedAt) ?? "")}</span>
            <a class="home-row__go" href="/staff/locations?check=${check.id}" data-route>Resume${icon("next")}</a>
          </div>
        </article>`) : html`<p class="muted coord-col__empty">No active place checks.</p>`}</div>
      </section>
    </div>`;
}

/* ---------- 3. Personal Calendar ---------- */

type CalendarEvent = {
  id: string;
  kind: "now" | "soon" | "loan" | "check";
  label: string;
  title: string;
  meta: string;
  href: string;
  action: string;
};

function renderCalendar(
  entries: CoordinatorEntry[],
  checks: CoordinatorCheck[],
  loans: CalendarLoan[],
  state: CoordinatorState,
  personalTasks: PersonalCalendarTask[] = []
): Html {
  const byDay = new Map<string, CalendarEvent[]>();
  const push = (day: string | null, event: CalendarEvent) => {
    if (!day) return;
    const list = byDay.get(day) ?? [];
    list.push(event);
    byDay.set(day, list);
  };

  let undatedCount = 0;
  for (const task of personalTasks) {
    if (task.status === "DONE" || !task.dueDate) continue;
    push(toManilaDay(task.dueDate), {
      id: `task-${task.id}`,
      kind: "now",
      label: "My task",
      title: task.title,
      meta: "Assigned to you",
      href: "/staff/team",
      action: "Open task"
    });
  }
  for (const entry of entries) {
    const day = toManilaDay(entry.since);
    if (!day) { undatedCount += 1; continue; }
    push(day, {
      id: entry.key,
      kind: entry.urgency === "NOW" ? "now" : "soon",
      label: entry.source,
      title: entry.title,
      meta: entry.why,
      href: entry.href,
      action: entry.action
    });
  }
  for (const loan of loans) {
    if (loan.status !== "OUT" || !loan.returnBy) continue;
    push(toManilaDay(loan.returnBy), {
      id: `loan-${loan.id}`,
      kind: "loan",
      label: "Loan due",
      title: `${loan.itemName} (${loan.quantity} ${loan.unit})`,
      meta: `Borrower: ${loan.borrowerName}`,
      href: `/staff/loans?loan=${loan.id}`,
      action: "Open the loan"
    });
  }
  for (const check of checks) {
    push(toManilaDay(check.updatedAt) ?? toManilaDay(check.startedAt), {
      id: `check-${check.id}`,
      kind: "check",
      label: check.status === "PAUSED" ? "Paused check" : "Open check",
      title: `Check of ${check.place ?? "a place"}`,
      meta: `${plural(check.expected, "item")} expected`,
      href: `/staff/locations?check=${check.id}`,
      action: "Resume"
    });
  }

  const [yearStr, monthStr] = state.month.split("-");
  const year = Number(yearStr);
  const monthIndex = Number(monthStr) - 1;
  const firstDay = new Date(Date.UTC(year, monthIndex, 1, 12, 0, 0));
  const startWeekday = firstDay.getUTCDay();
  const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0, 12, 0, 0)).getUTCDate();
  const todayStr = ISO_DAY.format(new Date());
  const cells: Array<{ dayStr: string | null; dayNum: number | null }> = [];
  for (let i = 0; i < startWeekday; i += 1) cells.push({ dayStr: null, dayNum: null });
  for (let d = 1; d <= daysInMonth; d += 1) {
    const dayStr = `${yearStr}-${monthStr}-${String(d).padStart(2, "0")}`;
    cells.push({ dayStr, dayNum: d });
  }
  while (cells.length % 7 !== 0) cells.push({ dayStr: null, dayNum: null });

  const selectedEvents = byDay.get(state.selectedDate) ?? [];
  const selectedLabel = DAY_FULL_FMT.format(new Date(`${state.selectedDate}T12:00:00+08:00`));

  return html`
    <div class="home-group__head">
      <div>
        <h2>Personal calendar</h2>
        <p class="muted home-coord__sub">Your assigned tasks, active place checks, and upcoming follow-ups.</p>
      </div>
      <div class="home-group__tools">
        <a class="button button--secondary button--sm" href="/staff/team" data-route>Shared team calendar ${icon("next")}</a>
        <button type="button" class="button button--secondary button--sm" data-cal-nav="-1" aria-label="Previous month">Previous</button>
        <strong class="coord-cal__month">${MONTH_FMT.format(firstDay)}</strong>
        <button type="button" class="button button--secondary button--sm" data-cal-nav="1" aria-label="Next month">Next</button>
        <button type="button" class="button button--ghost button--sm" data-cal-today>Today</button>
      </div>
    </div>
    <div class="coord-cal">
      <div class="coord-cal__grid-wrap">
        <div class="coord-cal__weekdays" aria-hidden="true">${WEEKDAYS.map((w) => html`<span>${w}</span>`)}</div>
        <div class="coord-cal__grid" aria-label="${MONTH_FMT.format(firstDay)}">${cells.map((cell) => {
          if (!cell.dayStr || cell.dayNum === null) return html`<span class="coord-cal__pad" aria-hidden="true"></span>`;
          const events = byDay.get(cell.dayStr) ?? [];
          const selected = state.selectedDate === cell.dayStr;
          const isCurrent = todayStr === cell.dayStr;
          return html`<button type="button" class="coord-cal__day ${selected ? "is-selected" : ""} ${isCurrent ? "is-current" : ""}" data-cal-day="${cell.dayStr}" aria-pressed="${String(selected)}" aria-label="${cell.dayNum} ${MONTH_FMT.format(firstDay)}, ${plural(events.length, "item")}">
            <span class="coord-cal__num">${cell.dayNum}</span>
            ${events.length ? html`<span class="coord-cal__dots" aria-hidden="true">${events.slice(0, 3).map((ev) => html`<span class="coord-cal__dot coord-cal__dot--${ev.kind}"></span>`)}${events.length > 3 ? html`<span class="coord-cal__more">+${events.length - 3}</span>` : ""}</span>` : ""}
          </button>`;
        })}</div>
      </div>
      <aside class="coord-cal__agenda" aria-label="Selected day agenda">
        <h3 class="coord-cal__agenda-title">${selectedLabel}</h3>
        ${selectedEvents.length ? html`<ul class="home-list">${selectedEvents.map((ev) => html`<li><a class="home-row" href="${ev.href}" data-route>
          <span class="coord-cal__dot coord-cal__dot--${ev.kind}" aria-hidden="true"></span>
          <span class="home-row__text"><span class="home-row__title-line"><span class="home-row__title">${ev.title}</span><span class="tag">${ev.label}</span></span><span class="home-row__meta">${ev.meta}</span></span>
          <span class="home-row__go">${ev.action}${icon("next")}</span>
        </a></li>`)}</ul>` : html`<p class="muted">Nothing scheduled on this date.</p>`}
        ${undatedCount ? html`<p class="muted coord-cal__undated">${plural(undatedCount, "undated stock or catalog task")} in the queue. <button type="button" class="text-link" data-coord-switch="board">Open tasking board</button></p>` : ""}
      </aside>
    </div>`;
}

export function renderCoordinatorView(
  container: HTMLElement,
  entries: CoordinatorEntry[],
  checks: CoordinatorCheck[],
  loans: CalendarLoan[],
  state: CoordinatorState,
  onStateChange: (patch: Partial<CoordinatorState>) => void,
  personalTasks: PersonalCalendarTask[] = []
): void {
  const content = state.view === "table"
    ? renderTable(entries, state)
    : state.view === "board"
      ? renderBoard(entries, checks, state)
      : renderCalendar(entries, checks, loans, state, personalTasks);
  mount(container, content);

  container.onclick = (event) => {
    const target = event.target as HTMLElement;
    const sourceBtn = target.closest<HTMLElement>("[data-coord-source]");
    if (sourceBtn) { onStateChange({ source: sourceBtn.dataset.coordSource! }); return; }
    if (target.closest("[data-coord-later]")) { onStateChange({ includeLater: !state.includeLater }); return; }
    const sortBtn = target.closest<HTMLElement>("[data-coord-sort]");
    if (sortBtn) { onStateChange({ sortBy: sortBtn.dataset.coordSort as CoordinatorState["sortBy"] }); return; }
    const dayBtn = target.closest<HTMLElement>("[data-cal-day]");
    if (dayBtn) { onStateChange({ selectedDate: dayBtn.dataset.calDay! }); return; }
    const navBtn = target.closest<HTMLElement>("[data-cal-nav]");
    if (navBtn) {
      const [y, m] = state.month.split("-").map(Number);
      const next = new Date(Date.UTC(y, m - 1 + Number(navBtn.dataset.calNav), 1, 12, 0, 0));
      const nextMonth = `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}`;
      onStateChange({ month: nextMonth, selectedDate: `${nextMonth}-01` });
      return;
    }
    if (target.closest("[data-cal-today]")) {
      const today = ISO_DAY.format(new Date());
      onStateChange({ month: today.slice(0, 7), selectedDate: today });
      return;
    }
    const switchBtn = target.closest<HTMLElement>("[data-coord-switch]");
    if (switchBtn) state.onViewChange(switchBtn.dataset.coordSwitch as HomeView);
  };
}
