import * as React from "react";
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronRight,
  FileText,
  GripVertical,
  IdCard,
  RotateCcw,
  Sparkles
} from "lucide-react";
import { Button } from "../../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../../components/ui/card";
import { Input } from "../../components/ui/input";
import { Sheet } from "../../components/ui/sheet";
import { Switch } from "../../components/ui/switch";
import { TabsList, TabsTrigger } from "../../components/ui/tabs";
import {
  HOMESPACE_DENSITIES,
  HOMESPACE_DENSITY_META,
  HOMESPACE_LAYOUTS,
  HOMESPACE_LAYOUT_META,
  HOMESPACE_MOODS,
  HOMESPACE_THEME_META,
  HOMESPACE_WIDGETS,
  type HomespacePrefs,
  QUICK_SHORTCUTS,
  defaultHomespacePrefs,
  parseHomespacePrefs
} from "../../homespace-policy";
import { type Session } from "../../staff-shell";
import { api, expired, failure, formatDate, live, navigate, toast } from "../../ui";
import { trackEdits } from "../../unsaved";

type HomeTeamData = {
  tasks: Array<{ id: string; title: string; status: string; dueDate: string | null; assigneeName: string | null }>;
  events: Array<{ id: string; title: string; eventDate: string; startTime: string | null }>;
  pages?: Array<{ id: string; title: string; icon: string | null; pinned: boolean; updatedAt: string }>;
};

type SaveState = "idle" | "saving" | "saved" | "error";
type PersonalizeTab = "appearance" | "widgets" | "shortcuts";

const HOMESPACE_PRESETS: Array<{
  id: string;
  label: string;
  hint: string;
  layout: HomespacePrefs["layout"];
  density: HomespacePrefs["density"];
  mood: HomespacePrefs["mood"];
}> = [
  { id: "balanced", label: "Balanced", hint: "Warm paper & multi-column", layout: "balanced", density: "comfortable", mood: "classic" },
  { id: "deep-focus", label: "Deep focus", hint: "Single column, airy spacing", layout: "focus", density: "comfortable", mood: "paper" },
  { id: "command", label: "Command center", hint: "Compact 5-up dense grid", layout: "dense", density: "compact", mood: "minimal" }
];

function LayoutPreview({ layout }: { layout: HomespacePrefs["layout"] }) {
  if (layout === "focus") {
    return (
      <div className="grid gap-1 rounded-md border border-border/70 bg-paper p-1.5" aria-hidden="true">
        <div className="h-2.5 w-full rounded-sm bg-brand/25 transition-all duration-200" />
        <div className="h-2.5 w-4/5 rounded-sm bg-border-strong/50 transition-all duration-200" />
      </div>
    );
  }
  if (layout === "dense") {
    return (
      <div className="grid grid-cols-3 gap-1 rounded-md border border-border/70 bg-paper p-1.5" aria-hidden="true">
        <div className="h-2.5 rounded-sm bg-brand/25 transition-all duration-200" />
        <div className="h-2.5 rounded-sm bg-border-strong/50 transition-all duration-200" />
        <div className="h-2.5 rounded-sm bg-border-strong/50 transition-all duration-200" />
        <div className="h-2.5 rounded-sm bg-border-strong/50 transition-all duration-200" />
        <div className="h-2.5 rounded-sm bg-brand/20 transition-all duration-200" />
        <div className="h-2.5 rounded-sm bg-border-strong/50 transition-all duration-200" />
      </div>
    );
  }
  return (
    <div className="grid grid-cols-2 gap-1 rounded-md border border-border/70 bg-paper p-1.5" aria-hidden="true">
      <div className="h-3 rounded-sm bg-brand/25 transition-all duration-200" />
      <div className="h-3 rounded-sm bg-border-strong/50 transition-all duration-200" />
      <div className="col-span-2 h-2 rounded-sm bg-border-strong/40 transition-all duration-200" />
    </div>
  );
}

function DensityPreview({ density }: { density: HomespacePrefs["density"] }) {
  const compact = density === "compact";
  return (
    <div
      className={`grid rounded-md border border-border/70 bg-paper transition-all duration-200 ${compact ? "gap-0.5 p-1" : "gap-1.5 p-2"}`}
      aria-hidden="true"
    >
      <div className={`w-full rounded-sm bg-brand/25 transition-all duration-200 ${compact ? "h-1.5" : "h-2.5"}`} />
      <div className={`w-3/4 rounded-sm bg-border-strong/50 transition-all duration-200 ${compact ? "h-1.5" : "h-2.5"}`} />
    </div>
  );
}

function ThemePreview({ mood }: { mood: HomespacePrefs["mood"] }) {
  const styles: Record<HomespacePrefs["mood"], { bg: string; bar: string; dot: string }> = {
    classic: { bg: "bg-[#faf8f5] border-[#d6cfc7]", bar: "bg-[#7a1d24]", dot: "bg-[#b45309]" },
    paper: { bg: "bg-[#f3efe8] border-[#cfc6ba]", bar: "bg-[#5c161b]", dot: "bg-[#78716c]" },
    minimal: { bg: "bg-white border-[#e5e5e5]", bar: "bg-[#262626]", dot: "bg-[#a3a3a3]" },
    forest: { bg: "bg-[#f1f6f2] border-[#b7d1be]", bar: "bg-[#1f5c3a]", dot: "bg-[#4d7c5f]" }
  };
  const s = styles[mood];
  return (
    <div className={`flex items-center gap-1.5 rounded-md border p-1.5 transition-all duration-200 ${s.bg}`} aria-hidden="true">
      <span className={`h-4 w-1.5 rounded-full ${s.bar}`} />
      <div className="grid flex-1 gap-1">
        <span className={`h-1.5 w-3/4 rounded-full ${s.bar} opacity-75`} />
        <span className={`h-1.5 w-1/2 rounded-full ${s.dot} opacity-60`} />
      </div>
    </div>
  );
}

export function HomespaceModular({
  session,
  todayStr,
  onPrefsApplied
}: {
  session: Session;
  todayStr: string;
  onPrefsApplied: (prefs: HomespacePrefs) => void;
}) {
  const [prefs, setPrefs] = React.useState<HomespacePrefs>(() => defaultHomespacePrefs());
  const [team, setTeam] = React.useState<HomeTeamData | null>(null);
  const [sheetOpen, setSheetOpen] = React.useState(false);
  const [personalizeTab, setPersonalizeTab] = React.useState<PersonalizeTab>("appearance");
  const [saveState, setSaveState] = React.useState<SaveState>("idle");
  const [exitWarnOpen, setExitWarnOpen] = React.useState(false);
  const [dragIndex, setDragIndex] = React.useState<number | null>(null);
  const [dropIndex, setDropIndex] = React.useState<number | null>(null);

  const onPrefsAppliedRef = React.useRef(onPrefsApplied);
  onPrefsAppliedRef.current = onPrefsApplied;
  const prefsRef = React.useRef(prefs);
  prefsRef.current = prefs;
  const lastSavedRef = React.useRef<HomespacePrefs>(defaultHomespacePrefs());
  const saveTimerRef = React.useRef<number | null>(null);
  const inFlightRef = React.useRef<Promise<void> | null>(null);
  const pendingSaveRef = React.useRef(false);
  const saveStateRef = React.useRef<SaveState>("idle");
  saveStateRef.current = saveState;

  const prefsPollRef = React.useRef<{ refresh: () => Promise<void> } | null>(null);
  const teamPollRef = React.useRef<{ refresh: () => Promise<void> } | null>(null);

  React.useEffect(() => {
    onPrefsAppliedRef.current(prefsRef.current);
    const prefsPoll = live<{ prefs: HomespacePrefs }>("/api/staff/home/preferences", {
      interval: 120_000,
      onData: (res) => {
        if (!res?.prefs) return;
        if (pendingSaveRef.current) return;
        const parsed = parseHomespacePrefs(res.prefs);
        lastSavedRef.current = parsed;
        setPrefs(parsed);
        onPrefsAppliedRef.current(parsed);
      },
      onError: (err) => {
        if (err.status === 401) expired();
      }
    });
    const teamPoll = live<HomeTeamData>("/api/staff/team", {
      interval: 60_000,
      onData: (res) => {
        if (res?.tasks) setTeam(res);
      },
      onError: (err) => {
        if (err.status === 401) expired();
      }
    });
    prefsPollRef.current = prefsPoll;
    teamPollRef.current = teamPoll;

    const onOpenPersonalize = () => {
      setExitWarnOpen(false);
      setSheetOpen(true);
    };
    const btn = document.querySelector("#home-customize");
    btn?.addEventListener("click", onOpenPersonalize);

    const untrack = trackEdits(() => pendingSaveRef.current || saveStateRef.current === "error");

    return () => {
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
      untrack();
      prefsPoll.stop();
      teamPoll.stop();
      btn?.removeEventListener("click", onOpenPersonalize);
    };
  }, []);

  const persistPrefs = React.useCallback(async (next: HomespacePrefs): Promise<boolean> => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    pendingSaveRef.current = true;
    setSaveState("saving");
    const work = api<{ prefs: HomespacePrefs }>("/api/staff/home/preferences", {
      method: "PUT",
      body: JSON.stringify(next)
    })
      .then((saved) => {
        const parsed = parseHomespacePrefs(saved.prefs);
        lastSavedRef.current = parsed;
        pendingSaveRef.current = false;
        setSaveState("saved");
        return true;
      })
      .catch((err) => {
        pendingSaveRef.current = false;
        setSaveState("error");
        toast(failure(err), "error");
        return false;
      });
    inFlightRef.current = work.then(() => undefined);
    return work;
  }, []);

  const updatePrefsLive = React.useCallback(
    (updater: HomespacePrefs | ((prev: HomespacePrefs) => HomespacePrefs)) => {
      const next = typeof updater === "function" ? updater(prefsRef.current) : updater;
      prefsRef.current = next;
      setPrefs(next);
      onPrefsAppliedRef.current(next);
      pendingSaveRef.current = true;
      setSaveState("saving");
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null;
        void persistPrefs(prefsRef.current);
      }, 350);
    },
    [persistPrefs]
  );

  const handleRequestClose = () => {
    if (pendingSaveRef.current || saveState === "saving" || saveState === "error") {
      setExitWarnOpen(true);
      return;
    }
    setSheetOpen(false);
  };

  const handleSaveAndClose = async () => {
    const ok = await persistPrefs(prefsRef.current);
    if (ok) {
      setExitWarnOpen(false);
      setSheetOpen(false);
      toast("Homespace saved.");
    }
  };

  const handleDiscardAndClose = () => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    pendingSaveRef.current = false;
    const reverted = lastSavedRef.current;
    prefsRef.current = reverted;
    setPrefs(reverted);
    onPrefsAppliedRef.current(reverted);
    setSaveState("idle");
    setExitWarnOpen(false);
    setSheetOpen(false);
  };

  async function completeTask(id: string) {
    try {
      await api(`/api/staff/team/tasks/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify({ status: "DONE" })
      });
      toast("Task completed.");
      await teamPollRef.current?.refresh();
    } catch (err) {
      toast(failure(err), "error");
    }
  }

  const moveWidget = (fromIdx: number, toIdx: number) => {
    if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0 || toIdx >= prefsRef.current.widgets.length) return;
    updatePrefsLive((prev) => {
      const next = [...prev.widgets];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved!);
      return { ...prev, widgets: next };
    });
  };

  const gridCols =
    prefs.layout === "focus"
      ? "grid-cols-1"
      : prefs.layout === "dense"
      ? "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-2.5"
      : "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3";

  const compactCardClass = prefs.density === "compact" ? "p-3" : "";
  const compactHeadClass = prefs.density === "compact" ? "p-0 pb-2" : undefined;
  const compactBodyClass = prefs.density === "compact" ? "p-0" : undefined;

  const cards: React.ReactNode[] = [];
  for (const w of prefs.widgets) {
    if (!w.visible) continue;
    if (w.id === "quick_actions") {
      const pins = prefs.shortcuts
        .map((id) => QUICK_SHORTCUTS.find((s) => s.id === id))
        .filter((x): x is NonNullable<typeof x> => Boolean(x));
      if (pins.length) {
        cards.push(
          <Card key="quick_actions" className={`home-widget-enter ${compactCardClass}`}>
            <CardHeader className={compactHeadClass}>
              <CardTitle>Pinned shortcuts</CardTitle>
              <button
                type="button"
                onClick={() => navigate("/staff/team")}
                className="inline-flex items-center justify-center text-xs font-medium text-brand hover:underline cursor-pointer"
              >
                Team
              </button>
            </CardHeader>
            <CardContent className={compactBodyClass}>
              <div className="flex flex-wrap gap-1.5">
                {pins.map((p) => (
                  <Button key={p.id} size="sm" onClick={() => navigate(p.href)}>
                    {p.label}
                  </Button>
                ))}
              </div>
            </CardContent>
          </Card>
        );
      }
    } else if (w.id === "team_tasks" && team) {
      const openTasks = team.tasks.filter((t) => t.status !== "DONE").slice(0, 4);
      cards.push(
        <Card key="team_tasks" className={`home-widget-enter ${compactCardClass}`}>
          <CardHeader className={compactHeadClass}>
            <CardTitle>Team tasks</CardTitle>
            <button
              type="button"
              onClick={() => navigate("/staff/team")}
              className="inline-flex items-center justify-center text-xs font-medium text-brand hover:underline cursor-pointer"
            >
              Open all
            </button>
          </CardHeader>
          <CardContent className={compactBodyClass}>
            {openTasks.length ? (
              <ul className="grid gap-1.5">
                {openTasks.map((t) => (
                  <li key={t.id} className="flex items-center gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => void completeTask(t.id)}
                      aria-label={`Complete ${t.title}`}
                      className="grid h-5 w-5 shrink-0 place-items-center rounded border border-border-strong bg-surface text-brand hover:border-brand hover:bg-brand-tint active:scale-90 cursor-pointer"
                    >
                      <Check className="h-3 w-3" />
                    </button>
                    <span className="truncate">
                      <strong className="text-ink">{t.title}</strong>
                      {t.assigneeName ? ` · ${t.assigneeName}` : ""}
                      {t.dueDate ? ` · ${formatDate(t.dueDate)}` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-muted">All team tasks done.</p>
            )}
          </CardContent>
        </Card>
      );
    } else if (w.id === "team_calendar" && team) {
      const upcoming = team.events.filter((e) => e.eventDate >= todayStr).slice(0, 4);
      cards.push(
        <Card key="team_calendar" className={`home-widget-enter ${compactCardClass}`}>
          <CardHeader className={compactHeadClass}>
            <CardTitle>Team schedule</CardTitle>
            <button
              type="button"
              onClick={() => navigate("/staff/team")}
              className="inline-flex items-center justify-center text-xs font-medium text-brand hover:underline cursor-pointer"
            >
              Calendar
            </button>
          </CardHeader>
          <CardContent className={compactBodyClass}>
            {upcoming.length ? (
              <ul className="grid gap-1.5 text-xs">
                {upcoming.map((e) => (
                  <li key={e.id} className="truncate">
                    <strong className="text-ink">{formatDate(e.eventDate)}</strong> · {e.title}
                    {e.startTime ? ` (${e.startTime})` : ""}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-muted">No upcoming events.</p>
            )}
          </CardContent>
        </Card>
      );
    } else if (w.id === "team_pages" && team?.pages?.length) {
      const pinnedPages = team.pages.filter((p) => p.pinned).slice(0, 4);
      if (pinnedPages.length) {
        cards.push(
          <Card key="team_pages" className={`home-widget-enter ${compactCardClass}`}>
            <CardHeader className={compactHeadClass}>
              <CardTitle>Pinned team pages</CardTitle>
              <button
                type="button"
                onClick={() => navigate("/staff/team")}
                className="inline-flex items-center justify-center text-xs font-medium text-brand hover:underline cursor-pointer"
              >
                Workspace
              </button>
            </CardHeader>
            <CardContent className={compactBodyClass}>
              <ul className="grid gap-1">
                {pinnedPages.map((page) => (
                  <li key={page.id}>
                    <button
                      type="button"
                      onClick={() => navigate(`/staff/team?page=${encodeURIComponent(page.id)}`)}
                      className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-xs font-medium text-ink hover:bg-hover cursor-pointer"
                    >
                      <span className="shrink-0 text-sm" aria-hidden="true">
                        {page.icon || <FileText className="h-3.5 w-3.5 text-muted" />}
                      </span>
                      <span className="truncate">{page.title}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        );
      }
    } else if (w.id === "my_id" && session.directory) {
      cards.push(
        <button
          key="my_id"
          type="button"
          onMouseEnter={() => void import("../../staff-ids").then((m) => m.preloadMyCard()).catch(() => undefined)}
          onFocus={() => void import("../../staff-ids").then((m) => m.preloadMyCard()).catch(() => undefined)}
          onClick={() =>
            void import("../../staff-ids")
              .then((m) => m.openMyCard())
              .catch(() => toast("Could not open your USC ID.", "error"))
          }
          className={`home-tile home-widget-enter group flex w-full flex-col justify-between gap-2 rounded-xl border border-border bg-surface text-left transition-all hover:border-border-strong hover:bg-hover active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand cursor-pointer ${
            prefs.density === "compact" ? "p-3" : "p-4"
          }`}
        >
          <div className="flex w-full items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-sm font-semibold text-ink">
              <span className="grid h-7 w-7 place-items-center rounded-lg bg-brand-tint text-brand">
                <IdCard className="h-4 w-4" />
              </span>
              My USC ID
            </span>
            <ChevronRight className="h-4 w-4 text-faint transition-transform group-hover:translate-x-0.5 group-hover:text-ink" />
          </div>
          <p className="text-xs text-muted">
            {session.directory.name}
            {session.directory.position ? ` · ${session.directory.position}` : ""}
          </p>
        </button>
      );
    } else if (w.id === "assist") {
      cards.push(
        <button
          key="assist"
          type="button"
          onClick={() => navigate("/staff/assist")}
          className={`home-tile home-widget-enter group flex w-full flex-col justify-between gap-2 rounded-xl border border-border bg-surface text-left transition-all hover:border-border-strong hover:bg-hover active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand cursor-pointer ${
            prefs.density === "compact" ? "p-3" : "p-4"
          }`}
        >
          <div className="flex w-full items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-sm font-semibold text-ink">
              <span className="grid h-7 w-7 place-items-center rounded-lg bg-brand-tint text-brand">
                <Sparkles className="h-4 w-4" />
              </span>
              Assist &amp; cleanup
            </span>
            <ChevronRight className="h-4 w-4 text-faint transition-transform group-hover:translate-x-0.5 group-hover:text-ink" />
          </div>
          <p className="text-xs text-muted">Consolidate duplicates, categories, and directory links.</p>
        </button>
      );
    }
  }

  return (
    <>
      {cards.length ? <div className={`grid ${gridCols}`}>{cards}</div> : null}

      <Sheet
        open={sheetOpen}
        onOpenChange={(open) => {
          if (!open) handleRequestClose();
          else setSheetOpen(true);
        }}
        onRequestClose={handleRequestClose}
        kicker="Personalize"
        title="Customize your Homespace"
        backdropClassName="backdrop:bg-black/15"
      >
        <div className="flex h-full flex-col gap-4">
          <div className="flex items-center justify-between rounded-lg border border-border bg-paper px-3 py-2 text-xs">
            <span className="font-medium text-muted">Auto-save is on — changes preview live behind this panel.</span>
            <span
              aria-live="polite"
              className={`font-semibold ${
                saveState === "error" ? "text-bad" : saveState === "saving" ? "text-warn" : "text-ok"
              }`}
            >
              {saveState === "saving" ? "Saving…" : saveState === "error" ? "Save failed" : saveState === "saved" ? "Saved" : "Ready"}
            </span>
          </div>

          {exitWarnOpen ? (
            <div role="alertdialog" aria-labelledby="hp-save-warn-title" className="grid gap-3 rounded-xl border border-warn bg-warn-tint p-4">
              <div>
                <p id="hp-save-warn-title" className="text-sm font-semibold text-ink">
                  Save your work?
                </p>
                <p className="mt-0.5 text-xs text-muted">
                  {saveState === "error"
                    ? "Your latest Homespace changes could not be saved yet."
                    : "Your latest Homespace changes are still saving."}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" variant="primary" size="sm" onClick={() => void handleSaveAndClose()}>
                  Save &amp; close
                </Button>
                <Button type="button" variant="secondary" size="sm" onClick={handleDiscardAndClose}>
                  Discard changes
                </Button>
                <Button type="button" variant="ghost" size="sm" onClick={() => setExitWarnOpen(false)}>
                  Keep editing
                </Button>
              </div>
            </div>
          ) : null}

          <TabsList aria-label="Personalize sections" className="w-full justify-start">
            <TabsTrigger active={personalizeTab === "appearance"} onClick={() => setPersonalizeTab("appearance")}>
              Appearance
            </TabsTrigger>
            <TabsTrigger active={personalizeTab === "widgets"} onClick={() => setPersonalizeTab("widgets")}>
              Widgets ({prefs.widgets.filter((w) => w.visible).length}/{prefs.widgets.length})
            </TabsTrigger>
            <TabsTrigger active={personalizeTab === "shortcuts"} onClick={() => setPersonalizeTab("shortcuts")}>
              Shortcuts ({prefs.shortcuts.length})
            </TabsTrigger>
          </TabsList>

          {personalizeTab === "appearance" ? (
            <div className="grid gap-5">
              <div className="space-y-2">
                <p className="text-xs font-semibold text-ink">Quick presets</p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {HOMESPACE_PRESETS.map((preset) => {
                    const active = prefs.layout === preset.layout && prefs.density === preset.density && prefs.mood === preset.mood;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => updatePrefsLive({ ...prefs, layout: preset.layout, density: preset.density, mood: preset.mood })}
                        className={`rounded-xl border p-2.5 text-left transition-all cursor-pointer ${
                          active
                            ? "border-brand bg-brand-tint/40 ring-1 ring-brand"
                            : "border-border bg-surface hover:border-border-strong hover:bg-hover"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-xs font-semibold text-ink">{preset.label}</span>
                          {active ? <Check className="h-3.5 w-3.5 text-brand" aria-hidden="true" /> : null}
                        </div>
                        <p className="mt-0.5 text-[11px] text-muted">{preset.hint}</p>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid gap-1.5">
                <label htmlFor="hp-note" className="text-xs font-medium text-ink">
                  Personal note (optional)
                </label>
                <Input
                  id="hp-note"
                  maxLength={80}
                  value={prefs.greetingNote}
                  onChange={(e) => updatePrefsLive({ ...prefs, greetingNote: e.target.value })}
                  placeholder="e.g., Inventory week · Focus on Loans"
                />
              </div>

              <div className="space-y-2">
                <p className="text-xs font-semibold text-ink" id="hp-layout-label">
                  Layout
                </p>
                <div role="radiogroup" aria-labelledby="hp-layout-label" className="grid grid-cols-3 gap-2">
                  {HOMESPACE_LAYOUTS.map((l) => {
                    const selected = prefs.layout === l;
                    const meta = HOMESPACE_LAYOUT_META[l];
                    return (
                      <button
                        key={l}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => updatePrefsLive({ ...prefs, layout: l })}
                        className={`relative grid gap-2 rounded-xl border p-2.5 text-left transition-all cursor-pointer ${
                          selected
                            ? "border-brand bg-brand-tint/40 ring-1 ring-brand"
                            : "border-border bg-surface hover:border-border-strong hover:bg-hover"
                        }`}
                      >
                        <LayoutPreview layout={l} />
                        <div>
                          <div className="flex items-center justify-between gap-1">
                            <p className="text-xs font-semibold text-ink">{meta.label}</p>
                            {selected ? <Check className="h-3 w-3 text-brand" aria-hidden="true" /> : null}
                          </div>
                          <p className="text-[11px] text-muted">{meta.hint}</p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2">
                <p className="text-xs font-semibold text-ink" id="hp-density-label">
                  Density
                </p>
                <div role="radiogroup" aria-labelledby="hp-density-label" className="grid grid-cols-2 gap-2">
                  {HOMESPACE_DENSITIES.map((d) => {
                    const selected = prefs.density === d;
                    const meta = HOMESPACE_DENSITY_META[d];
                    return (
                      <button
                        key={d}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => updatePrefsLive({ ...prefs, density: d })}
                        className={`grid gap-2 rounded-xl border p-2.5 text-left transition-all cursor-pointer ${
                          selected
                            ? "border-brand bg-brand-tint/40 ring-1 ring-brand"
                            : "border-border bg-surface hover:border-border-strong hover:bg-hover"
                        }`}
                      >
                        <DensityPreview density={d} />
                        <div>
                          <div className="flex items-center justify-between gap-1">
                            <p className="text-xs font-semibold text-ink">{meta.label}</p>
                            {selected ? <Check className="h-3 w-3 text-brand" aria-hidden="true" /> : null}
                          </div>
                          <p className="text-[11px] text-muted">{meta.hint}</p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2">
                <p className="text-xs font-semibold text-ink" id="hp-theme-label">
                  Theme
                </p>
                <div role="radiogroup" aria-labelledby="hp-theme-label" className="grid grid-cols-2 gap-2">
                  {HOMESPACE_MOODS.map((m) => {
                    const selected = prefs.mood === m;
                    const meta = HOMESPACE_THEME_META[m];
                    return (
                      <button
                        key={m}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => updatePrefsLive({ ...prefs, mood: m })}
                        className={`grid gap-2 rounded-xl border p-2.5 text-left transition-all cursor-pointer ${
                          selected
                            ? "border-brand bg-brand-tint/40 ring-1 ring-brand"
                            : "border-border bg-surface hover:border-border-strong hover:bg-hover"
                        }`}
                      >
                        <ThemePreview mood={m} />
                        <div>
                          <div className="flex items-center justify-between gap-1">
                            <p className="text-xs font-semibold text-ink">{meta.label}</p>
                            {selected ? <Check className="h-3 w-3 text-brand" aria-hidden="true" /> : null}
                          </div>
                          <p className="text-[11px] text-muted">{meta.hint}</p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : null}

          {personalizeTab === "widgets" ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-ink">Widgets &amp; order</p>
                <span className="text-[11px] text-faint">Drag or use arrows to reorder</span>
              </div>
              <div className="divide-y divide-border rounded-xl border border-border bg-paper px-3">
                {prefs.widgets.map((w, idx) => {
                  const meta = HOMESPACE_WIDGETS.find((x) => x.id === w.id)!;
                  const isDragging = dragIndex === idx;
                  const isDropTarget = dropIndex === idx && dragIndex !== idx;
                  return (
                    <div
                      key={w.id}
                      draggable
                      onDragStart={(e) => {
                        setDragIndex(idx);
                        e.dataTransfer.effectAllowed = "move";
                        e.dataTransfer.setData("text/plain", w.id);
                      }}
                      onDragOver={(e) => {
                        e.preventDefault();
                        e.dataTransfer.dropEffect = "move";
                        if (dropIndex !== idx) setDropIndex(idx);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        if (dragIndex !== null) moveWidget(dragIndex, idx);
                        setDragIndex(null);
                        setDropIndex(null);
                      }}
                      onDragEnd={() => {
                        setDragIndex(null);
                        setDropIndex(null);
                      }}
                      className={`flex items-center justify-between gap-2 py-2.5 transition-all ${
                        isDragging ? "opacity-50" : ""
                      } ${isDropTarget ? "rounded-lg bg-brand-tint/40 ring-1 ring-brand" : ""}`}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span
                          className="cursor-grab text-faint hover:text-ink active:cursor-grabbing"
                          aria-hidden="true"
                          title="Drag to reorder"
                        >
                          <GripVertical className="h-4 w-4" />
                        </span>
                        <Switch
                          checked={w.visible}
                          aria-label={`Toggle ${meta.label}`}
                          onCheckedChange={(checked) => {
                            const next = prefs.widgets.map((item) =>
                              item.id === w.id ? { ...item, visible: checked } : item
                            );
                            updatePrefsLive({ ...prefs, widgets: next });
                          }}
                        />
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-ink">{meta.label}</p>
                          <p className="truncate text-[11px] text-muted">{meta.description}</p>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          disabled={idx === 0}
                          aria-label={`Move ${meta.label} up`}
                          onClick={() => moveWidget(idx, idx - 1)}
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          disabled={idx === prefs.widgets.length - 1}
                          aria-label={`Move ${meta.label} down`}
                          onClick={() => moveWidget(idx, idx + 1)}
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}

          {personalizeTab === "shortcuts" ? (
            <div className="space-y-3">
              <div>
                <p className="text-xs font-semibold text-ink">Pinned shortcuts</p>
                <p className="mt-0.5 text-[11px] text-muted">Choose quick-jump links displayed in your Pinned shortcuts widget.</p>
              </div>
              <div className="flex flex-wrap gap-2">
                {QUICK_SHORTCUTS.map((s) => {
                  const pinned = prefs.shortcuts.includes(s.id);
                  return (
                    <button
                      key={s.id}
                      type="button"
                      aria-pressed={pinned}
                      onClick={() => {
                        const next = pinned ? prefs.shortcuts.filter((x) => x !== s.id) : [...prefs.shortcuts, s.id];
                        updatePrefsLive({ ...prefs, shortcuts: next });
                      }}
                      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                        pinned
                          ? "border-brand bg-brand text-on-brand"
                          : "border-border-strong bg-surface text-muted hover:text-ink"
                      }`}
                    >
                      {pinned ? <Check className="h-3 w-3" aria-hidden="true" /> : null}
                      {s.label}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          <div className="mt-auto flex items-center justify-between gap-2 border-t border-border pt-3">
            <Button
              type="button"
              variant="ghost"
              onClick={() => updatePrefsLive(defaultHomespacePrefs())}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset to defaults
            </Button>
            <Button type="button" variant="primary" onClick={handleRequestClose}>
              Done
            </Button>
          </div>
        </div>
      </Sheet>
    </>
  );
}
