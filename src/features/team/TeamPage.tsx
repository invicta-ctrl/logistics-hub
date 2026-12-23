import * as React from "react";
import {
  Calendar as CalendarIcon,
  Check,
  ChevronLeft,
  ChevronRight,
  Columns3,
  List as ListIcon,
  Megaphone,
  Pencil,
  Plus,
  SlidersHorizontal,
  Table2,
  X
} from "lucide-react";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../../components/ui/card";
import { Input, Select, Textarea } from "../../components/ui/input";
import { Sheet } from "../../components/ui/sheet";
import { Skeleton } from "../../components/ui/skeleton";
import { Switch } from "../../components/ui/switch";
import { TabsList, TabsTrigger } from "../../components/ui/tabs";
import { initials, type Session } from "../../staff-shell";
import {
  TEAM_COVER_STYLES,
  TEAM_EVENT_COLOR_META,
  TEAM_EVENT_COLORS,
  TEAM_ICONS,
  TEAM_SECTIONS,
  TEAM_TASK_VIEWS,
  type TeamBlock,
  type TeamCoverStyle,
  type TeamEventColor,
  type TeamSectionId,
  type TeamTaskView,
  type TeamWorkspaceSettings,
  defaultTeamWorkspaceSettings
} from "../../team-workspace-policy";
import { api, expired, failure, formatDate, live, navigate, toast } from "../../ui";
import { BlockEditor } from "./BlockEditor";
import { PageTree, type TeamPageSummary } from "./PageTree";

type TeamMember = {
  id: string;
  username: string;
  displayName: string;
  access: string;
  personId: string | null;
  position: string | null;
  hasAvatar: boolean;
};

type TeamTask = {
  id: string;
  title: string;
  notes: string | null;
  status: "OPEN" | "IN_PROGRESS" | "DONE";
  priority: "LOW" | "NORMAL" | "URGENT";
  dueDate: string | null;
  assigneeId: string | null;
  assigneeName: string | null;
  linkedHref: string | null;
  createdAt: string;
};

type TeamEvent = {
  id: string;
  title: string;
  notes: string | null;
  eventDate: string;
  endDate: string | null;
  startTime: string | null;
  endTime: string | null;
  category: string;
  color: TeamEventColor | null;
  tags: string[];
  ownerId: string | null;
  ownerName: string | null;
};

type LinkedLoan = {
  id: string;
  itemName: string;
  borrowerName: string;
  returnBy: string;
};

type TeamWikiPage = TeamPageSummary & {
  coverStyle: string | null;
  blocks: TeamBlock[];
  createdAt: string;
  updatedAt: string;
};

type TeamAnswer = {
  members: TeamMember[];
  tasks: TeamTask[];
  events: TeamEvent[];
  linkedLoans: LinkedLoan[];
  settings?: TeamWorkspaceSettings;
  pages?: TeamWikiPage[];
};

type TaskFilter = "ALL" | "MINE" | "OPEN" | "DONE";

type TeamCheck = {
  id: string;
  place: string | null;
  status: string;
  expected: number;
  startedAt: string;
  updatedAt: string;
};

type TeamAttentionSummary = {
  urgentCount: number;
  datedEntries: Array<{ key: string; title: string; source: string; urgency: string; why: string; since: string; href: string }>;
};

type CalendarFilter = "ALL" | "EVENTS" | "TASKS" | "LOANS" | "CHECKS";

const ISO_TODAY = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" }).format(new Date());
const MONTH_FMT = new Intl.DateTimeFormat("en-PH", { month: "long", year: "numeric", timeZone: "Asia/Manila" });
const NEXT_STATUS: Record<TeamTask["status"], TeamTask["status"]> = { OPEN: "IN_PROGRESS", IN_PROGRESS: "DONE", DONE: "OPEN" };
const STATUS_LABEL: Record<TeamTask["status"], string> = { OPEN: "Open", IN_PROGRESS: "In progress", DONE: "Done" };

const COVER_CLASSES: Record<TeamCoverStyle, string> = {
  maroon: "bg-gradient-to-r from-[#5a1419] via-[#7a1d24] to-[#9a3412] text-white",
  "warm-paper": "bg-gradient-to-r from-[#ede6dc] via-[#f5f0e8] to-[#e6ddd0] dark:from-[#2b201c] dark:via-[#241b18] dark:to-[#1e1715] text-ink border border-border",
  forest: "bg-gradient-to-r from-[#18452c] via-[#1f5c3a] to-[#2e734c] text-white",
  slate: "bg-gradient-to-r from-[#1e293b] via-[#334155] to-[#475569] text-white",
  minimal: "bg-surface border border-border text-ink"
};

const SECTION_LABELS: Record<TeamSectionId, string> = {
  members: "Team members strip",
  announcement: "Pinned announcement",
  quickLinks: "Quick links bar",
  pages: "Pinned pages",
  tasks: "Team tasks",
  calendar: "Shared calendar"
};

export function TeamPage({ session }: { session: Session }) {
  const today = React.useMemo(() => ISO_TODAY(), []);
  const [data, setData] = React.useState<TeamAnswer | null>(null);
  const statusRef = React.useRef<HTMLParagraphElement | null>(null);
  const [filter, setFilter] = React.useState<TaskFilter>("ALL");
  const [taskView, setTaskView] = React.useState<TeamTaskView>("list");
  const [currentMonth, setCurrentMonth] = React.useState(today.slice(0, 7));
  const [selectedDay, setSelectedDay] = React.useState(today);
  const [calFilter, setCalFilter] = React.useState<CalendarFilter>("ALL");
  const [teamChecks, setTeamChecks] = React.useState<TeamCheck[]>([]);
  const [teamAttention, setTeamAttention] = React.useState<TeamAttentionSummary>({ urgentCount: 0, datedEntries: [] });

  const [settings, setSettings] = React.useState<TeamWorkspaceSettings>(() => defaultTeamWorkspaceSettings());
  const [customizeOpen, setCustomizeOpen] = React.useState(false);
  const [settingsSaveState, setSettingsSaveState] = React.useState<"idle" | "saving" | "saved" | "error">("idle");
  const settingsTimerRef = React.useRef<number | null>(null);
  const settingsInitializedRef = React.useRef(false);

  const [activePageId, setActivePageId] = React.useState<string | null>(() => {
    const p = new URLSearchParams(window.location.search).get("page");
    return p || null;
  });
  const [pageDraft, setPageDraft] = React.useState<{ title: string; icon: string | null; blocks: TeamBlock[] } | null>(null);
  const [pageSaveState, setPageSaveState] = React.useState<"idle" | "saving" | "saved" | "error">("idle");
  const pageTimerRef = React.useRef<number | null>(null);

  const [dragTaskId, setDragTaskId] = React.useState<string | null>(null);
  const [taskTitle, setTaskTitle] = React.useState("");
  const [taskAssignee, setTaskAssignee] = React.useState("");
  const [taskDue, setTaskDue] = React.useState("");
  const [addingTask, setAddingTask] = React.useState(false);

  const [eventSheetOpen, setEventSheetOpen] = React.useState(false);
  const [editingEventId, setEditingEventId] = React.useState<string | null>(null);
  const [evTitle, setEvTitle] = React.useState("");
  const [evDate, setEvDate] = React.useState(today);
  const [evMultiDay, setEvMultiDay] = React.useState(false);
  const [evEndDate, setEvEndDate] = React.useState(today);
  const [evTime, setEvTime] = React.useState("");
  const [evEndTime, setEvEndTime] = React.useState("");
  const [evCategory, setEvCategory] = React.useState("GENERAL");
  const [evColor, setEvColor] = React.useState<TeamEventColor>("maroon");
  const [evTags, setEvTags] = React.useState<string[]>([]);
  const [evTagInput, setEvTagInput] = React.useState("");
  const [evNotes, setEvNotes] = React.useState("");
  const [savingEvent, setSavingEvent] = React.useState(false);

  const pollRef = React.useRef<{ refresh: () => Promise<void> } | null>(null);

  React.useEffect(() => {
    document.title = "Team · Logistics Hub";
    const poll = live<TeamAnswer>("/api/staff/team", {
      interval: 20_000,
      status: () => statusRef.current,
      onData: (next) => {
        setData(next);
        if (next.settings && !settingsInitializedRef.current) {
          settingsInitializedRef.current = true;
          setSettings(next.settings);
          setTaskView(next.settings.defaultTaskView);
        }
      },
      onError: (err) => {
        if (err.status === 401) expired();
      }
    });
    pollRef.current = poll;
    void api<{ checks?: TeamCheck[] }>("/api/staff/home")
      .then((res) => {
        if (res?.checks) setTeamChecks(res.checks);
      })
      .catch(() => undefined);
    void api<{
      groups?: Array<{ byUrgency: { NOW: number; SOON: number } }>;
      entries?: Array<{ key: string; title: string; source: string; urgency: string; why: string; since?: string | null; href: string }>;
    }>("/api/staff/attention")
      .then((res) => {
        const urgentCount = (res?.groups ?? []).reduce((sum, g) => sum + (g.byUrgency?.NOW ?? 0) + (g.byUrgency?.SOON ?? 0), 0);
        const datedEntries = (res?.entries ?? [])
          .filter((e): e is typeof e & { since: string } => Boolean(e.since && /^\d{4}-\d{2}-\d{2}/.test(e.since)))
          .map((e) => ({ ...e, since: e.since.slice(0, 10) }));
        setTeamAttention({ urgentCount, datedEntries });
      })
      .catch(() => undefined);
    return () => {
      if (settingsTimerRef.current !== null) window.clearTimeout(settingsTimerRef.current);
      if (pageTimerRef.current !== null) window.clearTimeout(pageTimerRef.current);
      poll.stop();
    };
  }, []);

  const pages = data?.pages ?? [];
  const activePage = React.useMemo(
    () => (activePageId ? pages.find((p) => p.id === activePageId) ?? null : null),
    [pages, activePageId]
  );

  React.useEffect(() => {
    if (activePage) {
      setPageDraft({ title: activePage.title, icon: activePage.icon, blocks: activePage.blocks });
      setPageSaveState("idle");
    } else {
      setPageDraft(null);
    }
  }, [activePageId]);

  const updateSettingsLive = (next: TeamWorkspaceSettings) => {
    setSettings(next);
    setSettingsSaveState("saving");
    if (settingsTimerRef.current !== null) window.clearTimeout(settingsTimerRef.current);
    settingsTimerRef.current = window.setTimeout(() => {
      settingsTimerRef.current = null;
      void api("/api/staff/team/settings", {
        method: "PUT",
        body: JSON.stringify(next)
      })
        .then(() => setSettingsSaveState("saved"))
        .catch((err) => {
          setSettingsSaveState("error");
          toast(failure(err), "error");
        });
    }, 350);
  };

  const schedulePageSave = (pageId: string, draft: { title: string; icon: string | null; blocks: TeamBlock[] }) => {
    setPageDraft(draft);
    setPageSaveState("saving");
    if (pageTimerRef.current !== null) window.clearTimeout(pageTimerRef.current);
    pageTimerRef.current = window.setTimeout(() => {
      pageTimerRef.current = null;
      void api(`/api/staff/team/pages/${encodeURIComponent(pageId)}`, {
        method: "PATCH",
        body: JSON.stringify(draft)
      })
        .then(() => {
          setPageSaveState("saved");
          void pollRef.current?.refresh();
        })
        .catch((err) => {
          setPageSaveState("error");
          toast(failure(err), "error");
        });
    }, 400);
  };

  async function createPage(parentId: string | null) {
    try {
      const created = await api<{ id: string }>("/api/staff/team/pages", {
        method: "POST",
        body: JSON.stringify({
          title: "Untitled page",
          parentId,
          icon: "📄",
          blocks: [{ id: `blk-${crypto.randomUUID().slice(0, 8)}`, type: "paragraph", text: "" }]
        })
      });
      await pollRef.current?.refresh();
      setActivePageId(created.id);
      toast("Page created.");
    } catch (err) {
      toast(failure(err), "error");
    }
  }

  async function togglePinPage(page: TeamPageSummary) {
    try {
      await api(`/api/staff/team/pages/${encodeURIComponent(page.id)}`, {
        method: "PATCH",
        body: JSON.stringify({ pinned: !page.pinned })
      });
      await pollRef.current?.refresh();
    } catch (err) {
      toast(failure(err), "error");
    }
  }

  async function archivePage(page: TeamPageSummary) {
    try {
      await api(`/api/staff/team/pages/${encodeURIComponent(page.id)}`, { method: "DELETE" });
      if (activePageId === page.id) setActivePageId(null);
      await pollRef.current?.refresh();
      toast("Page archived.");
    } catch (err) {
      toast(failure(err), "error");
    }
  }

  async function addTask(e: React.FormEvent) {
    e.preventDefault();
    const title = taskTitle.trim();
    if (!title) return;
    setAddingTask(true);
    try {
      await api("/api/staff/team/tasks", {
        method: "POST",
        body: JSON.stringify({ title, assigneeId: taskAssignee || null, dueDate: taskDue || null })
      });
      setTaskTitle("");
      setTaskDue("");
      await pollRef.current?.refresh();
      toast("Task added.");
    } catch (err) {
      toast(failure(err), "error");
    } finally {
      setAddingTask(false);
    }
  }

  async function setTaskStatus(task: TeamTask, status: TeamTask["status"]) {
    if (task.status === status) return;
    try {
      await api(`/api/staff/team/tasks/${encodeURIComponent(task.id)}`, {
        method: "PATCH",
        body: JSON.stringify({ status })
      });
      await pollRef.current?.refresh();
    } catch (err) {
      toast(failure(err), "error");
    }
  }

  async function removeTask(id: string) {
    try {
      await api(`/api/staff/team/tasks/${encodeURIComponent(id)}`, { method: "DELETE" });
      await pollRef.current?.refresh();
      toast("Task removed.");
    } catch (err) {
      toast(failure(err), "error");
    }
  }

  function openNewEvent(date: string) {
    setEditingEventId(null);
    setEvTitle("");
    setEvDate(date);
    setEvMultiDay(false);
    setEvEndDate(date);
    setEvTime("");
    setEvEndTime("");
    setEvCategory("GENERAL");
    setEvColor("maroon");
    setEvTags([]);
    setEvTagInput("");
    setEvNotes("");
    setEventSheetOpen(true);
  }

  function openEditEvent(ev: TeamEvent) {
    setEditingEventId(ev.id);
    setEvTitle(ev.title);
    setEvDate(ev.eventDate);
    setEvMultiDay(Boolean(ev.endDate && ev.endDate > ev.eventDate));
    setEvEndDate(ev.endDate ?? ev.eventDate);
    setEvTime(ev.startTime ?? "");
    setEvEndTime(ev.endTime ?? "");
    setEvCategory(ev.category);
    setEvColor(ev.color ?? "maroon");
    setEvTags(ev.tags ?? []);
    setEvTagInput("");
    setEvNotes(ev.notes ?? "");
    setEventSheetOpen(true);
  }

  function addEventTag(raw: string) {
    const clean = raw.replace(/,/g, "").trim().slice(0, 24);
    if (!clean) return;
    setEvTags((prev) => {
      if (prev.length >= 6 || prev.some((t) => t.toLowerCase() === clean.toLowerCase())) return prev;
      return [...prev, clean];
    });
    setEvTagInput("");
  }

  async function saveEvent(e: React.FormEvent) {
    e.preventDefault();
    if (!evTitle.trim()) return;
    if (evMultiDay && evEndDate < evDate) {
      toast("End date must be on or after the start date.", "error");
      return;
    }
    const finalTags = evTagInput.trim()
      ? [...evTags, evTagInput.trim().slice(0, 24)].filter((t, i, arr) => arr.findIndex((x) => x.toLowerCase() === t.toLowerCase()) === i).slice(0, 6)
      : evTags;
    setSavingEvent(true);
    try {
      const payload = {
        title: evTitle.trim(),
        eventDate: evDate,
        endDate: evMultiDay && evEndDate > evDate ? evEndDate : null,
        startTime: evTime || null,
        endTime: evEndTime || null,
        category: evCategory,
        color: evColor,
        tags: finalTags,
        notes: evNotes.trim() || null
      };
      if (editingEventId) {
        await api(`/api/staff/team/events/${encodeURIComponent(editingEventId)}`, {
          method: "PATCH",
          body: JSON.stringify(payload)
        });
        toast("Event updated.");
      } else {
        await api("/api/staff/team/events", {
          method: "POST",
          body: JSON.stringify(payload)
        });
        toast("Event added.");
      }
      setEventSheetOpen(false);
      setEditingEventId(null);
      setEvTitle("");
      setEvTime("");
      setEvEndTime("");
      setEvTags([]);
      setEvTagInput("");
      setEvNotes("");
      await pollRef.current?.refresh();
    } catch (err) {
      toast(failure(err), "error");
    } finally {
      setSavingEvent(false);
    }
  }

  async function removeEvent(id: string) {
    try {
      await api(`/api/staff/team/events/${encodeURIComponent(id)}`, { method: "DELETE" });
      await pollRef.current?.refresh();
      toast("Event removed.");
    } catch (err) {
      toast(failure(err), "error");
    }
  }

  const openCount = data?.tasks.filter((t) => t.status !== "DONE").length ?? 0;
  const doneCount = data?.tasks.filter((t) => t.status === "DONE").length ?? 0;
  const totalTasks = data?.tasks.length ?? 0;
  const completionPct = totalTasks ? Math.round((doneCount / totalTasks) * 100) : 100;
  const urgentTaskCount = data?.tasks.filter((t) => t.status !== "DONE" && t.priority === "URGENT").length ?? 0;

  const weekEnd = React.useMemo(() => {
    const d = new Date(`${today}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + 7);
    return d.toISOString().slice(0, 10);
  }, [today]);

  const upcoming7DaysCount = React.useMemo(() => {
    const evs = (data?.events ?? []).filter((e) => {
      const end = e.endDate && e.endDate > e.eventDate ? e.endDate : e.eventDate;
      return end >= today && e.eventDate <= weekEnd;
    }).length;
    const tasksDue = (data?.tasks ?? []).filter((t) => t.status !== "DONE" && t.dueDate && t.dueDate >= today && t.dueDate <= weekEnd).length;
    const loansDue = (data?.linkedLoans ?? []).filter((l) => l.returnBy.slice(0, 10) >= today && l.returnBy.slice(0, 10) <= weekEnd).length;
    return evs + tasksDue + loansDue;
  }, [data, today, weekEnd]);

  const memberWorkload = React.useMemo(() => {
    const counts = new Map<string, { name: string; open: number }>();
    for (const t of data?.tasks ?? []) {
      if (t.status === "DONE") continue;
      const key = t.assigneeId ?? "__unassigned";
      const name = t.assigneeName ?? "Unassigned";
      const cur = counts.get(key) ?? { name, open: 0 };
      cur.open += 1;
      counts.set(key, cur);
    }
    return [...counts.values()].sort((a, b) => b.open - a.open).slice(0, 5);
  }, [data]);

  const visibleTasks = (data?.tasks ?? []).filter((t) => {
    if (filter === "MINE") return t.assigneeId === session.id && t.status !== "DONE";
    if (filter === "OPEN") return t.status !== "DONE";
    if (filter === "DONE") return t.status === "DONE";
    return true;
  });

  const [year, month] = currentMonth.split("-").map(Number) as [number, number];
  const firstDay = new Date(Date.UTC(year, month - 1, 1));
  const startGrid = new Date(Date.UTC(year, month - 1, 1 - firstDay.getUTCDay()));
  const eventOccursOnDay = (ev: TeamEvent, iso: string) => {
    const end = ev.endDate && ev.endDate > ev.eventDate ? ev.endDate : ev.eventDate;
    return iso >= ev.eventDate && iso <= end;
  };
  const taskDays = new Set(data?.tasks.filter((t) => t.status !== "DONE" && t.dueDate).map((t) => t.dueDate!) ?? []);
  const loanDays = new Set(data?.linkedLoans.map((l) => l.returnBy.slice(0, 10)) ?? []);
  const checkDays = new Set([
    ...teamChecks.map((c) => (c.updatedAt || c.startedAt).slice(0, 10)),
    ...teamAttention.datedEntries.map((e) => e.since)
  ]);

  const showEvents = calFilter === "ALL" || calFilter === "EVENTS";
  const showTasks = calFilter === "ALL" || calFilter === "TASKS";
  const showLoans = calFilter === "ALL" || calFilter === "LOANS";
  const showChecks = calFilter === "ALL" || calFilter === "CHECKS";

  const dayEvents = showEvents ? (data?.events ?? []).filter((e) => eventOccursOnDay(e, selectedDay)) : [];
  const dayTasks = showTasks ? (data?.tasks ?? []).filter((t) => t.dueDate === selectedDay && t.status !== "DONE") : [];
  const dayLoans = showLoans ? (data?.linkedLoans ?? []).filter((l) => l.returnBy.slice(0, 10) === selectedDay) : [];
  const dayChecks = showChecks ? teamChecks.filter((c) => (c.updatedAt || c.startedAt).slice(0, 10) === selectedDay) : [];
  const dayAttn = showChecks ? teamAttention.datedEntries.filter((e) => e.since === selectedDay) : [];

  const shiftMonth = (delta: number) => {
    const next = new Date(Date.UTC(year, month - 1 + delta, 1));
    setCurrentMonth(next.toISOString().slice(0, 7));
  };

  const hasSection = (id: TeamSectionId) => settings.visibleSections.includes(id);
  const darkCover = settings.coverStyle === "maroon" || settings.coverStyle === "forest" || settings.coverStyle === "slate";
  const renderWorkspaceIcon = (icon: string, imgClass: string) =>
    icon === "dol-logo" ? (
      <img src="/brand/dol-mark.png" alt="Department of Logistics logo" className={`${imgClass} object-contain`} />
    ) : (
      icon
    );

  return (
    <div className="space-y-5">
      <header className={`rounded-2xl p-5 transition-colors ${COVER_CLASSES[settings.coverStyle]}`}>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <span className={`grid h-12 w-12 shrink-0 place-items-center rounded-xl text-2xl ${darkCover ? "bg-white/15" : "bg-black/10"}`} aria-hidden="true">
              {renderWorkspaceIcon(settings.icon, "h-8 w-8")}
            </span>
            <div>
              <h1 className="font-serif text-3xl font-medium tracking-tight">{settings.title}</h1>
              <p className="mt-1 text-sm opacity-90">{settings.tagline}</p>
              <p className="mt-1 text-xs opacity-80">
                {data
                  ? `${data.members.length} DoL members · ${openCount} open ${openCount === 1 ? "task" : "tasks"} · ${data.events.length} scheduled ${data.events.length === 1 ? "event" : "events"} · ${pages.length} shared ${pages.length === 1 ? "page" : "pages"}`
                  : "Shared tasks, calendar, and living docs across all Department of Logistics accounts."}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <p ref={statusRef} className={`live-status text-xs font-medium ${darkCover ? "!text-white/90" : "text-muted"}`} aria-live="polite">
              Connecting…
            </p>
            <Button type="button" variant="secondary" size="sm" onClick={() => setCustomizeOpen(true)}>
              <SlidersHorizontal className="h-3.5 w-3.5" />
              Customize workspace
            </Button>
            <Button
              variant="primary"
              size="sm"
              className={darkCover ? "border border-white/35 shadow-sm" : undefined}
              onClick={() => openNewEvent(selectedDay)}
            >
              <Plus className="h-3.5 w-3.5" />
              Add event
            </Button>
          </div>
        </div>
      </header>

      {hasSection("announcement") && settings.pinnedAnnouncement ? (
        <div className="flex items-center gap-2.5 rounded-xl border border-brand/30 bg-brand-tint/50 px-4 py-2.5 text-sm text-ink">
          <Megaphone className="h-4 w-4 shrink-0 text-brand" />
          <p className="font-medium">{settings.pinnedAnnouncement}</p>
        </div>
      ) : null}

      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[240px_minmax(0,1fr)]">
        <PageTree
          pages={pages}
          activePageId={activePageId}
          onSelectOverview={() => setActivePageId(null)}
          onSelectPage={(id) => setActivePageId(id)}
          onCreatePage={(parentId) => void createPage(parentId)}
          onTogglePin={(page) => void togglePinPage(page)}
          onDeletePage={(page) => void archivePage(page)}
        />

        {activePage && pageDraft ? (
          <BlockEditor
            pageId={activePage.id}
            title={pageDraft.title}
            icon={pageDraft.icon}
            blocks={pageDraft.blocks}
            saveStatus={pageSaveState}
            onChangeTitle={(title) => schedulePageSave(activePage.id, { ...pageDraft, title })}
            onChangeIcon={(icon) => schedulePageSave(activePage.id, { ...pageDraft, icon })}
            onChangeBlocks={(blocks) => schedulePageSave(activePage.id, { ...pageDraft, blocks })}
          />
        ) : (
          <div className="space-y-5 min-w-0">
            <section aria-label="Team operational dashboard" className="grid grid-cols-2 gap-3 xl:grid-cols-4">
              <div className="rounded-xl border border-border bg-surface p-3.5">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-faint">Task completion</p>
                <div className="mt-1 flex items-baseline justify-between gap-2">
                  <span className="text-2xl font-semibold tracking-tight tabular-nums text-ink">{completionPct}%</span>
                  <span className="text-xs tabular-nums text-muted">
                    {doneCount}/{totalTasks} done
                  </span>
                </div>
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-subtle" aria-hidden="true">
                  <div className="h-full rounded-full bg-ok transition-all" style={{ width: `${completionPct}%` }} />
                </div>
                <p className="mt-1.5 text-[11px] text-muted">
                  {openCount} open{urgentTaskCount ? ` · ${urgentTaskCount} urgent` : ""}
                </p>
              </div>
              <div className="rounded-xl border border-border bg-surface p-3.5">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-faint">Next 7 days</p>
                <p className="mt-1 text-2xl font-semibold tracking-tight tabular-nums text-ink">{upcoming7DaysCount}</p>
                <p className="mt-1 text-[11px] text-muted">Shared events, tasks due &amp; returns</p>
              </div>
              <button
                type="button"
                onClick={() => navigate("/staff/attention")}
                className={`rounded-xl border p-3.5 text-left transition-colors cursor-pointer ${
                  teamAttention.urgentCount > 0
                    ? "border-brand/35 bg-brand-tint/45 hover:bg-brand-tint/65"
                    : "border-border bg-surface hover:bg-hover"
                }`}
              >
                <p className="text-[11px] font-semibold uppercase tracking-wider text-faint">Shared queue</p>
                <p className={`mt-1 text-2xl font-semibold tracking-tight tabular-nums ${teamAttention.urgentCount > 0 ? "text-brand" : "text-ink"}`}>
                  {teamAttention.urgentCount}
                </p>
                <p className="mt-1 text-[11px] text-muted">
                  {teamChecks.length ? `${teamChecks.length} active place ${teamChecks.length === 1 ? "check" : "checks"}` : "Urgent items waiting on DoL"}
                </p>
              </button>
              <div className="rounded-xl border border-border bg-surface p-3.5">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-faint">Team &amp; docs</p>
                <p className="mt-1 text-2xl font-semibold tracking-tight tabular-nums text-ink">{data?.members.length ?? 0}</p>
                <p className="mt-1 text-[11px] text-muted">
                  Active DoL members · {pages.length} shared {pages.length === 1 ? "page" : "pages"}
                </p>
              </div>
            </section>

            {memberWorkload.length > 0 ? (
              <div className="rounded-xl border border-border bg-surface px-4 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
                  <p className="text-xs font-semibold text-ink">Open task workload</p>
                  <span className="text-[11px] tabular-nums text-muted">{openCount} active across team</span>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-5">
                  {memberWorkload.map((entry) => {
                    const pct = openCount ? Math.max(8, Math.round((entry.open / openCount) * 100)) : 0;
                    return (
                      <div key={entry.name} className="space-y-1">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="truncate font-medium text-ink">{entry.name}</span>
                          <span className="tabular-nums text-muted">{entry.open}</span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-subtle" aria-hidden="true">
                          <div className="h-full rounded-full bg-brand/75" style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}

            {hasSection("members") ? (
              data ? (
                <div className="flex flex-wrap items-center gap-2" aria-label="Department of Logistics team">
                  {data.members.map((m) => (
                    <span
                      key={m.id}
                      className="inline-flex items-center gap-2 rounded-full border border-border bg-surface py-1 pr-3 pl-1 text-xs font-medium text-ink"
                    >
                      <span className="grid h-6 w-6 place-items-center rounded-full bg-brand-tint text-[11px] font-semibold text-brand">
                        {initials(m.displayName)}
                      </span>
                      {m.displayName}
                    </span>
                  ))}
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2" aria-hidden="true">
                  <Skeleton className="h-8 w-36 rounded-full" />
                  <Skeleton className="h-8 w-32 rounded-full" />
                  <Skeleton className="h-8 w-40 rounded-full" />
                </div>
              )
            ) : null}

            <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[1.2fr_1fr]">
              {hasSection("tasks") ? (
                <Card>
                  <CardHeader className="flex-wrap gap-2">
                    <CardTitle>Tasks</CardTitle>
                    <div className="flex flex-wrap items-center gap-2">
                      <TabsList aria-label="Task view">
                        <TabsTrigger active={taskView === "list"} onClick={() => setTaskView("list")}>
                          <ListIcon className="h-3.5 w-3.5" />
                          List
                        </TabsTrigger>
                        <TabsTrigger active={taskView === "board"} onClick={() => setTaskView("board")}>
                          <Columns3 className="h-3.5 w-3.5" />
                          Board
                        </TabsTrigger>
                        <TabsTrigger active={taskView === "table"} onClick={() => setTaskView("table")}>
                          <Table2 className="h-3.5 w-3.5" />
                          Table
                        </TabsTrigger>
                        <TabsTrigger active={taskView === "calendar"} onClick={() => setTaskView("calendar")}>
                          <CalendarIcon className="h-3.5 w-3.5" />
                          Due
                        </TabsTrigger>
                      </TabsList>
                      <TabsList aria-label="Filter tasks">
                        {(
                          [
                            ["ALL", "All"],
                            ["MINE", "Mine"],
                            ["OPEN", "Open"],
                            ["DONE", "Done"]
                          ] as const
                        ).map(([key, label]) => (
                          <TabsTrigger key={key} active={filter === key} onClick={() => setFilter(key)}>
                            {label}
                          </TabsTrigger>
                        ))}
                      </TabsList>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <form onSubmit={(e) => void addTask(e)} className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_auto_auto_auto]">
                      <Input
                        type="text"
                        value={taskTitle}
                        onChange={(e) => setTaskTitle(e.target.value)}
                        placeholder="Add a team task…"
                        maxLength={140}
                        required
                      />
                      <Select aria-label="Assign to" value={taskAssignee} onChange={(e) => setTaskAssignee(e.target.value)}>
                        <option value="">Unassigned</option>
                        {(data?.members ?? []).map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.displayName}
                          </option>
                        ))}
                      </Select>
                      <Input type="date" aria-label="Due date" value={taskDue} onChange={(e) => setTaskDue(e.target.value)} />
                      <Button type="submit" variant="primary" size="sm" disabled={addingTask}>
                        <Plus className="h-3.5 w-3.5" />
                        Add
                      </Button>
                    </form>

                    {!data ? (
                      <div className="space-y-2" aria-hidden="true">
                        {[1, 2, 3].map((n) => (
                          <div key={n} className="grid grid-cols-[auto_1fr_auto] items-center gap-3 rounded-lg border border-border bg-paper px-3 py-2.5">
                            <Skeleton className="h-6 w-6 rounded-md" />
                            <div className="space-y-1.5">
                              <Skeleton className="h-4 w-3/5" />
                              <Skeleton className="h-3 w-2/5" />
                            </div>
                            <Skeleton className="h-7 w-7 rounded-md" />
                          </div>
                        ))}
                      </div>
                    ) : !visibleTasks.length ? (
                      <div className="rounded-lg border border-dashed border-border py-8 text-center">
                        <p className="text-sm font-medium text-ink">No tasks here</p>
                        <p className="mt-1 text-xs text-muted">Add a task above to coordinate with the team.</p>
                      </div>
                    ) : taskView === "board" ? (
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                        {(["OPEN", "IN_PROGRESS", "DONE"] as const).map((col) => {
                          const colTasks = visibleTasks.filter((t) => t.status === col);
                          return (
                            <div
                              key={col}
                              onDragOver={(e) => e.preventDefault()}
                              onDrop={(e) => {
                                e.preventDefault();
                                const t = visibleTasks.find((item) => item.id === dragTaskId);
                                setDragTaskId(null);
                                if (t) void setTaskStatus(t, col);
                              }}
                              className="space-y-2 rounded-xl border border-border bg-paper p-2.5"
                            >
                              <div className="flex items-center justify-between px-1">
                                <span className="text-xs font-semibold text-ink">{STATUS_LABEL[col]}</span>
                                <Badge>{colTasks.length}</Badge>
                              </div>
                              <div className="grid gap-2">
                                {colTasks.map((task) => (
                                  <div
                                    key={task.id}
                                    draggable
                                    onDragStart={() => setDragTaskId(task.id)}
                                    onDragEnd={() => setDragTaskId(null)}
                                    className="cursor-grab rounded-lg border border-border bg-surface p-2.5 text-xs shadow-xs active:cursor-grabbing"
                                  >
                                    <p className="font-medium text-ink">{task.title}</p>
                                    <p className="mt-1 text-[11px] text-muted">
                                      {task.assigneeName ?? "Unassigned"}
                                      {task.dueDate ? ` · ${formatDate(task.dueDate)}` : ""}
                                    </p>
                                  </div>
                                ))}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : taskView === "table" ? (
                      <div className="overflow-x-auto rounded-lg border border-border">
                        <table className="w-full text-left text-xs">
                          <thead className="border-b border-border bg-paper text-muted">
                            <tr>
                              <th className="px-3 py-2 font-semibold">Task</th>
                              <th className="px-3 py-2 font-semibold">Status</th>
                              <th className="px-3 py-2 font-semibold">Assignee</th>
                              <th className="px-3 py-2 font-semibold">Due</th>
                              <th className="px-3 py-2 font-semibold text-right">Action</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-border">
                            {visibleTasks.map((task) => (
                              <tr key={task.id} className="hover:bg-paper">
                                <td className="px-3 py-2 font-medium text-ink">{task.title}</td>
                                <td className="px-3 py-2">
                                  <button
                                    type="button"
                                    onClick={() => void setTaskStatus(task, NEXT_STATUS[task.status])}
                                    className="rounded-full border border-border bg-surface px-2 py-0.5 text-[11px] font-medium hover:border-brand cursor-pointer"
                                  >
                                    {STATUS_LABEL[task.status]}
                                  </button>
                                </td>
                                <td className="px-3 py-2 text-muted">{task.assigneeName ?? "Unassigned"}</td>
                                <td className="px-3 py-2 text-muted">{task.dueDate ? formatDate(task.dueDate) : "—"}</td>
                                <td className="px-3 py-2 text-right">
                                  <Button variant="ghost" size="icon" onClick={() => void removeTask(task.id)} aria-label={`Delete ${task.title}`}>
                                    <X className="h-3.5 w-3.5" />
                                  </Button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <ul className="grid gap-2">
                        {(taskView === "calendar" ? visibleTasks.filter((t) => Boolean(t.dueDate)) : visibleTasks).map((task) => (
                          <li
                            key={task.id}
                            className={`grid grid-cols-[auto_1fr_auto] items-start gap-3 rounded-lg border border-border bg-paper px-3 py-2.5 transition-colors hover:border-border-strong hover:bg-surface ${task.status === "DONE" ? "opacity-65" : ""}`}
                          >
                            <button
                              type="button"
                              onClick={() => void setTaskStatus(task, NEXT_STATUS[task.status])}
                              aria-label={`Change status for ${task.title} (${STATUS_LABEL[task.status]})`}
                              className={`mt-0.5 grid h-6 w-6 place-items-center rounded-md border transition-transform active:scale-90 cursor-pointer ${
                                task.status === "DONE"
                                  ? "border-ok bg-ok text-white"
                                  : task.status === "IN_PROGRESS"
                                  ? "border-warn bg-warn-tint text-warn"
                                  : "border-border-strong bg-surface text-ink"
                              }`}
                            >
                              {task.status === "DONE" ? <Check className="h-3.5 w-3.5" /> : task.status === "IN_PROGRESS" ? <span className="text-xs font-bold">•</span> : null}
                            </button>
                            <div className="min-w-0">
                              <p className={`text-sm font-medium text-ink ${task.status === "DONE" ? "line-through" : ""}`}>{task.title}</p>
                              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
                                {task.priority === "URGENT" ? <Badge variant="bad">Urgent</Badge> : null}
                                <span>{task.assigneeName ?? "Unassigned"}</span>
                                {task.dueDate ? <span>Due {formatDate(task.dueDate)}</span> : null}
                              </div>
                            </div>
                            <Button variant="ghost" size="icon" onClick={() => void removeTask(task.id)} aria-label={`Delete ${task.title}`}>
                              <X className="h-4 w-4" />
                            </Button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </CardContent>
                </Card>
              ) : null}

              {hasSection("calendar") ? (
                <Card id="calendar">
                  <CardHeader className="flex-wrap gap-2">
                    <div>
                      <CardTitle>Shared calendar</CardTitle>
                      <p className="mt-0.5 text-xs text-muted">Unified team events, due tasks, loan returns &amp; place checks</p>
                    </div>
                    <div className="flex items-center gap-1">
                      <Button variant="ghost" size="sm" onClick={() => { setCurrentMonth(today.slice(0, 7)); setSelectedDay(today); }}>
                        Today
                      </Button>
                      <Button variant="ghost" size="icon" onClick={() => shiftMonth(-1)} aria-label="Previous month">
                        <ChevronLeft className="h-4 w-4" />
                      </Button>
                      <span className="min-w-28 text-center text-xs font-semibold text-ink">{MONTH_FMT.format(firstDay)}</span>
                      <Button variant="ghost" size="icon" onClick={() => shiftMonth(1)} aria-label="Next month">
                        <ChevronRight className="h-4 w-4" />
                      </Button>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <TabsList aria-label="Filter shared calendar">
                        {(
                          [
                            ["ALL", "All"],
                            ["EVENTS", "Events"],
                            ["TASKS", "Tasks"],
                            ["LOANS", "Loans"],
                            ["CHECKS", "Checks"]
                          ] as const
                        ).map(([key, label]) => (
                          <TabsTrigger key={key} active={calFilter === key} onClick={() => setCalFilter(key)}>
                            {label}
                          </TabsTrigger>
                        ))}
                      </TabsList>
                      <button
                        type="button"
                        onClick={() => navigate("/staff/home?view=calendar")}
                        className="text-xs font-medium text-brand hover:underline cursor-pointer"
                      >
                        Personal calendar
                      </button>
                    </div>
                    <div className="grid grid-cols-7 gap-1">
                      {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
                        <div key={d} className="pb-1 text-center text-[11px] font-semibold text-faint">
                          {d}
                        </div>
                      ))}
                      {Array.from({ length: 42 }, (_, i) => {
                        const d = new Date(startGrid.getTime() + i * 86_400_000);
                        const iso = d.toISOString().slice(0, 10);
                        const outside = iso.slice(0, 7) !== currentMonth;
                        const selected = iso === selectedDay;
                        const isToday = iso === today;
                        const cellEvents = showEvents ? (data?.events ?? []).filter((e) => eventOccursOnDay(e, iso)) : [];
                        return (
                          <button
                            key={iso}
                            type="button"
                            onClick={() => setSelectedDay(iso)}
                            className={`grid min-h-12 content-between rounded-lg border p-1 text-left text-xs tabular-nums transition-colors cursor-pointer ${
                              selected
                                ? "border-brand bg-brand-tint text-brand font-semibold"
                                : isToday
                                ? "border-brand/60 bg-surface text-ink font-semibold"
                                : "border-border bg-paper text-ink hover:border-border-strong hover:bg-surface"
                            } ${outside ? "opacity-45" : ""}`}
                          >
                            <span>{d.getUTCDate()}</span>
                            <span className="flex flex-col gap-0.5">
                              {cellEvents.slice(0, 2).map((ev) => {
                                const swatch = TEAM_EVENT_COLOR_META[ev.color ?? "maroon"];
                                const isSpan = Boolean(ev.endDate && ev.endDate > ev.eventDate);
                                return (
                                  <span
                                    key={ev.id}
                                    title={`${ev.title}${isSpan ? ` (${formatDate(ev.eventDate)} – ${formatDate(ev.endDate!)})` : ""}`}
                                    className={`block h-1.5 rounded-full ${swatch.bar} ${isSpan ? "w-full" : "w-3/4"}`}
                                  />
                                );
                              })}
                              <span className="flex flex-wrap gap-0.5">
                                {cellEvents.length > 2 ? <span className="text-[9px] leading-none text-muted">+{cellEvents.length - 2}</span> : null}
                                {showTasks && taskDays.has(iso) ? <span className="h-1.5 w-1.5 rounded-full bg-gold" title="Task due" /> : null}
                                {showLoans && loanDays.has(iso) ? <span className="h-1.5 w-1.5 rounded-full bg-ok" title="Loan return" /> : null}
                                {showChecks && checkDays.has(iso) ? <span className="h-1.5 w-1.5 rounded-full bg-bad" title="Place check or attention item" /> : null}
                              </span>
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    <div className="space-y-2 border-t border-border pt-3">
                      <div className="flex items-center justify-between gap-2">
                        <strong className="text-xs font-semibold text-ink">{formatDate(selectedDay)}</strong>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => openNewEvent(selectedDay)}
                        >
                          <Plus className="h-3.5 w-3.5" />
                          Event on this day
                        </Button>
                      </div>
                      {!dayEvents.length && !dayTasks.length && !dayLoans.length && !dayChecks.length && !dayAttn.length ? (
                        <p className="text-xs text-muted">Nothing scheduled for this day.</p>
                      ) : (
                        <div className="grid gap-1.5">
                          {dayEvents.map((ev) => {
                            const swatch = TEAM_EVENT_COLOR_META[ev.color ?? "maroon"];
                            const isMulti = Boolean(ev.endDate && ev.endDate > ev.eventDate);
                            const timeLabel = ev.startTime
                              ? ev.endTime
                                ? `${ev.startTime} – ${ev.endTime}`
                                : ev.startTime
                              : null;
                            return (
                              <div key={ev.id} className="flex items-start justify-between gap-2 rounded-lg border border-border bg-subtle px-2.5 py-2 text-xs">
                                <div className="min-w-0 space-y-1">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${swatch.dot}`} aria-hidden="true" />
                                    <strong className="text-ink">{ev.title}</strong>
                                    {timeLabel ? <span className="text-muted">· {timeLabel}</span> : null}
                                    <Badge>{ev.category}</Badge>
                                  </div>
                                  {isMulti ? (
                                    <p className="text-[11px] text-muted">
                                      Multi-day: {formatDate(ev.eventDate)} – {formatDate(ev.endDate!)}
                                    </p>
                                  ) : null}
                                  {ev.tags?.length ? (
                                    <div className="flex flex-wrap gap-1">
                                      {ev.tags.map((tag) => (
                                        <span key={tag} className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${swatch.chip}`}>
                                          #{tag}
                                        </span>
                                      ))}
                                    </div>
                                  ) : null}
                                  {ev.notes ? <p className="text-[11px] text-muted line-clamp-2">{ev.notes}</p> : null}
                                </div>
                                <div className="flex shrink-0 items-center gap-0.5">
                                  <Button variant="ghost" size="icon" onClick={() => openEditEvent(ev)} aria-label={`Edit ${ev.title}`}>
                                    <Pencil className="h-3.5 w-3.5" />
                                  </Button>
                                  <Button variant="ghost" size="icon" onClick={() => void removeEvent(ev.id)} aria-label={`Delete ${ev.title}`}>
                                    <X className="h-3.5 w-3.5" />
                                  </Button>
                                </div>
                              </div>
                            );
                          })}
                          {dayTasks.map((t) => (
                            <div key={t.id} className="flex items-center justify-between gap-2 rounded-lg bg-subtle px-2.5 py-1.5 text-xs">
                              <span>
                                Task due: <strong className="text-ink">{t.title}</strong>
                              </span>
                              <Badge variant="warn">{t.assigneeName ?? "Team"}</Badge>
                            </div>
                          ))}
                          {dayLoans.map((l) => (
                            <div key={l.id} className="flex items-center justify-between gap-2 rounded-lg bg-subtle px-2.5 py-1.5 text-xs">
                              <span>
                                Return due: <strong className="text-ink">{l.itemName}</strong> ({l.borrowerName})
                              </span>
                              <button
                                type="button"
                                onClick={() => navigate("/staff/loans")}
                                className="text-xs font-medium text-brand hover:underline cursor-pointer"
                              >
                                Loans
                              </button>
                            </div>
                          ))}
                          {dayChecks.map((chk) => (
                            <div key={chk.id} className="flex items-center justify-between gap-2 rounded-lg bg-subtle px-2.5 py-1.5 text-xs">
                              <span>
                                Place check: <strong className="text-ink">{chk.place ?? "A place"}</strong> ({chk.expected} expected)
                              </span>
                              <button
                                type="button"
                                onClick={() => navigate(`/staff/locations?check=${encodeURIComponent(chk.id)}`)}
                                className="text-xs font-medium text-brand hover:underline cursor-pointer"
                              >
                                Resume
                              </button>
                            </div>
                          ))}
                          {dayAttn.map((entry) => (
                            <div key={entry.key} className="flex items-center justify-between gap-2 rounded-lg bg-subtle px-2.5 py-1.5 text-xs">
                              <span className="min-w-0 truncate">
                                <strong className="text-ink">{entry.title}</strong> · {entry.why}
                              </span>
                              <button
                                type="button"
                                onClick={() => navigate(entry.href)}
                                className="shrink-0 text-xs font-medium text-brand hover:underline cursor-pointer"
                              >
                                Open
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </CardContent>
                </Card>
              ) : null}
            </div>
          </div>
        )}
      </div>

      <Sheet open={customizeOpen} onOpenChange={setCustomizeOpen} kicker="Shared Workspace" title="Customize Team workspace">
        <div className="grid gap-5">
          <div className="flex items-center justify-between rounded-lg border border-border bg-paper px-3 py-2 text-xs">
            <span className="text-muted">Auto-save is on for all DoL members.</span>
            <span className="font-semibold text-ok">
              {settingsSaveState === "saving" ? "Saving…" : settingsSaveState === "error" ? "Save failed" : settingsSaveState === "saved" ? "Saved" : "Ready"}
            </span>
          </div>

          <div className="grid gap-1.5">
            <label htmlFor="tw-title" className="text-xs font-medium text-ink">Workspace title</label>
            <Input
              id="tw-title"
              maxLength={80}
              value={settings.title}
              onChange={(e) => updateSettingsLive({ ...settings, title: e.target.value })}
            />
          </div>

          <div className="grid gap-1.5">
            <label htmlFor="tw-tagline" className="text-xs font-medium text-ink">Tagline</label>
            <Input
              id="tw-tagline"
              maxLength={180}
              value={settings.tagline}
              onChange={(e) => updateSettingsLive({ ...settings, tagline: e.target.value })}
            />
          </div>

          <div className="grid gap-1.5">
            <label htmlFor="tw-announce" className="text-xs font-medium text-ink">Pinned announcement</label>
            <Input
              id="tw-announce"
              maxLength={240}
              placeholder="e.g., Inventory count this Friday at 2:00 PM"
              value={settings.pinnedAnnouncement}
              onChange={(e) => updateSettingsLive({ ...settings, pinnedAnnouncement: e.target.value })}
            />
          </div>

          <div className="space-y-2">
            <p className="text-xs font-semibold text-ink">Workspace icon</p>
            <div className="flex flex-wrap gap-1.5">
              {TEAM_ICONS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  aria-label={emoji === "dol-logo" ? "Department of Logistics logo" : `Icon ${emoji}`}
                  onClick={() => updateSettingsLive({ ...settings, icon: emoji })}
                  className={`grid h-9 w-9 place-items-center rounded-lg border text-lg cursor-pointer ${
                    settings.icon === emoji ? "border-brand bg-brand-tint" : "border-border bg-surface hover:bg-hover"
                  }`}
                >
                  {renderWorkspaceIcon(emoji, "h-6 w-6")}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-semibold text-ink">Cover banner</p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {TEAM_COVER_STYLES.map((style) => (
                <button
                  key={style}
                  type="button"
                  onClick={() => updateSettingsLive({ ...settings, coverStyle: style })}
                  className={`rounded-xl border p-2 text-left text-xs font-medium capitalize cursor-pointer ${
                    settings.coverStyle === style ? "border-brand ring-1 ring-brand" : "border-border"
                  }`}
                >
                  <div className={`mb-1.5 h-6 w-full rounded-md ${COVER_CLASSES[style]}`} />
                  {style.replace("-", " ")}
                </button>
              ))}
            </div>
          </div>

          <div className="grid gap-1.5">
            <label htmlFor="tw-view" className="text-xs font-medium text-ink">Default task view</label>
            <Select
              id="tw-view"
              value={settings.defaultTaskView}
              onChange={(e) => {
                const nextView = e.target.value as TeamTaskView;
                setTaskView(nextView);
                updateSettingsLive({ ...settings, defaultTaskView: nextView });
              }}
            >
              {TEAM_TASK_VIEWS.map((v) => (
                <option key={v} value={v}>
                  {v[0]!.toUpperCase() + v.slice(1)}
                </option>
              ))}
            </Select>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-semibold text-ink">Visible sections</p>
            <div className="divide-y divide-border rounded-xl border border-border bg-paper px-3">
              {TEAM_SECTIONS.filter((sec) => sec !== "quickLinks").map((sec) => {
                const visible = settings.visibleSections.includes(sec);
                return (
                  <div key={sec} className="flex items-center justify-between py-2">
                    <span className="text-xs font-medium text-ink">{SECTION_LABELS[sec]}</span>
                    <Switch
                      checked={visible}
                      aria-label={`Toggle ${SECTION_LABELS[sec]}`}
                      onCheckedChange={(checked) => {
                        const next = checked
                          ? [...settings.visibleSections, sec]
                          : settings.visibleSections.filter((s) => s !== sec);
                        updateSettingsLive({ ...settings, visibleSections: next });
                      }}
                    />
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </Sheet>

      <Sheet
        open={eventSheetOpen}
        onOpenChange={(open) => {
          setEventSheetOpen(open);
          if (!open) setEditingEventId(null);
        }}
        kicker="DoL Team"
        title={editingEventId ? "Edit calendar event" : "New calendar event"}
      >
        <form onSubmit={(e) => void saveEvent(e)} className="grid gap-4">
          <div className="grid gap-1.5">
            <label htmlFor="ev-title" className="text-xs font-medium text-ink">
              Title
            </label>
            <Input id="ev-title" value={evTitle} onChange={(e) => setEvTitle(e.target.value)} maxLength={140} required />
          </div>
          <div className="flex items-center justify-between rounded-lg border border-border bg-paper px-3 py-2">
            <div>
              <p className="text-xs font-medium text-ink">Multi-day event</p>
              <p className="text-[11px] text-muted">Span this event across multiple calendar days.</p>
            </div>
            <Switch
              checked={evMultiDay}
              aria-label="Multi-day event"
              onCheckedChange={(checked) => {
                setEvMultiDay(checked);
                if (checked && evEndDate < evDate) setEvEndDate(evDate);
              }}
            />
          </div>
          <div className={`grid grid-cols-1 gap-3 ${evMultiDay ? "sm:grid-cols-2" : ""}`}>
            <div className="grid gap-1.5">
              <label htmlFor="ev-date" className="text-xs font-medium text-ink">
                {evMultiDay ? "Start date" : "Date"}
              </label>
              <Input
                id="ev-date"
                type="date"
                value={evDate}
                onChange={(e) => {
                  const next = e.target.value;
                  setEvDate(next);
                  if (evEndDate < next) setEvEndDate(next);
                }}
                required
              />
            </div>
            {evMultiDay ? (
              <div className="grid gap-1.5">
                <label htmlFor="ev-end-date" className="text-xs font-medium text-ink">
                  End date
                </label>
                <Input id="ev-end-date" type="date" min={evDate} value={evEndDate} onChange={(e) => setEvEndDate(e.target.value)} required />
              </div>
            ) : null}
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <label htmlFor="ev-time" className="text-xs font-medium text-ink">
                Start time (optional)
              </label>
              <Input id="ev-time" type="time" value={evTime} onChange={(e) => setEvTime(e.target.value)} />
            </div>
            <div className="grid gap-1.5">
              <label htmlFor="ev-end-time" className="text-xs font-medium text-ink">
                End time (optional)
              </label>
              <Input id="ev-end-time" type="time" value={evEndTime} onChange={(e) => setEvEndTime(e.target.value)} />
            </div>
          </div>
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-ink">Color</p>
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Event color">
              {TEAM_EVENT_COLORS.map((colorKey) => {
                const meta = TEAM_EVENT_COLOR_META[colorKey];
                const active = evColor === colorKey;
                return (
                  <button
                    key={colorKey}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setEvColor(colorKey)}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                      active ? "border-brand bg-brand-tint/40 ring-1 ring-brand text-ink" : "border-border bg-surface text-muted hover:text-ink"
                    }`}
                  >
                    <span className={`h-2.5 w-2.5 rounded-full ${meta.dot}`} aria-hidden="true" />
                    {meta.label}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="grid gap-1.5">
            <label htmlFor="ev-tag-input" className="text-xs font-medium text-ink">
              Tags (optional, up to 6)
            </label>
            <div className="flex gap-2">
              <Input
                id="ev-tag-input"
                maxLength={24}
                placeholder="Type a tag and press Enter"
                value={evTagInput}
                onChange={(e) => setEvTagInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === ",") {
                    e.preventDefault();
                    addEventTag(evTagInput);
                  }
                }}
              />
              <Button type="button" variant="secondary" size="sm" onClick={() => addEventTag(evTagInput)} disabled={evTags.length >= 6 || !evTagInput.trim()}>
                Add
              </Button>
            </div>
            {evTags.length ? (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {evTags.map((tag) => (
                  <span key={tag} className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium ${TEAM_EVENT_COLOR_META[evColor].chip}`}>
                    #{tag}
                    <button
                      type="button"
                      aria-label={`Remove tag ${tag}`}
                      onClick={() => setEvTags((prev) => prev.filter((t) => t !== tag))}
                      className="opacity-70 hover:opacity-100 cursor-pointer"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
            ) : null}
          </div>
          <div className="grid gap-1.5">
            <label htmlFor="ev-cat" className="text-xs font-medium text-ink">
              Category
            </label>
            <Select id="ev-cat" value={evCategory} onChange={(e) => setEvCategory(e.target.value)}>
              <option value="GENERAL">General</option>
              <option value="INVENTORY">Inventory</option>
              <option value="EVENT">Event</option>
              <option value="DEADLINE">Deadline</option>
              <option value="SHIFT">Shift</option>
            </Select>
          </div>
          <div className="grid gap-1.5">
            <label htmlFor="ev-notes" className="text-xs font-medium text-ink">
              Notes (optional)
            </label>
            <Textarea id="ev-notes" rows={3} maxLength={1000} value={evNotes} onChange={(e) => setEvNotes(e.target.value)} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => { setEventSheetOpen(false); setEditingEventId(null); }}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={savingEvent}>
              {savingEvent ? "Saving…" : editingEventId ? "Update event" : "Save event"}
            </Button>
          </div>
        </form>
      </Sheet>
    </div>
  );
}
