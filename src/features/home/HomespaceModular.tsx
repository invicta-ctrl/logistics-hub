import * as React from "react";
import { ArrowDown, ArrowUp, Check, IdCard, Sparkles } from "lucide-react";
import { Button } from "../../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../../components/ui/card";
import { Input, Select } from "../../components/ui/input";
import { Sheet } from "../../components/ui/sheet";
import { Switch } from "../../components/ui/switch";
import {
  HOMESPACE_DENSITIES,
  HOMESPACE_LAYOUTS,
  HOMESPACE_MOODS,
  HOMESPACE_WIDGETS,
  type HomespacePrefs,
  QUICK_SHORTCUTS,
  defaultHomespacePrefs,
  parseHomespacePrefs
} from "../../homespace-policy";
import { type Session } from "../../staff-shell";
import { api, expired, failure, formatDate, live, navigate, toast } from "../../ui";

type HomeTeamData = {
  tasks: Array<{ id: string; title: string; status: string; dueDate: string | null; assigneeName: string | null }>;
  events: Array<{ id: string; title: string; eventDate: string; startTime: string | null }>;
};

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
  const [draft, setDraft] = React.useState<HomespacePrefs>(() => defaultHomespacePrefs());
  const [saving, setSaving] = React.useState(false);
  const onPrefsAppliedRef = React.useRef(onPrefsApplied);
  onPrefsAppliedRef.current = onPrefsApplied;
  const prefsRef = React.useRef(prefs);
  prefsRef.current = prefs;
  const prefsPollRef = React.useRef<{ refresh: () => Promise<void> } | null>(null);
  const teamPollRef = React.useRef<{ refresh: () => Promise<void> } | null>(null);

  React.useEffect(() => {
    const prefsPoll = live<{ prefs: HomespacePrefs }>("/api/staff/home/preferences", {
      interval: 120_000,
      onData: (res) => {
        if (!res?.prefs) return;
        const parsed = parseHomespacePrefs(res.prefs);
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
      setDraft(JSON.parse(JSON.stringify(prefsRef.current)) as HomespacePrefs);
      setSheetOpen(true);
    };
    const btn = document.querySelector("#home-customize");
    btn?.addEventListener("click", onOpenPersonalize);
    return () => {
      prefsPoll.stop();
      teamPoll.stop();
      btn?.removeEventListener("click", onOpenPersonalize);
    };
  }, []);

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

  async function savePrefs(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const saved = await api<{ prefs: HomespacePrefs }>("/api/staff/home/preferences", {
        method: "PUT",
        body: JSON.stringify(draft)
      });
      setPrefs(saved.prefs);
      onPrefsApplied(saved.prefs);
      setSheetOpen(false);
      toast("Homespace saved.");
      void prefsPollRef.current?.refresh();
    } catch (err) {
      toast(failure(err), "error");
    } finally {
      setSaving(false);
    }
  }

  const gridCols =
    prefs.layout === "focus"
      ? "grid-cols-1"
      : prefs.layout === "dense"
      ? "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-2.5"
      : "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3";

  const cards: React.ReactNode[] = [];
  for (const w of prefs.widgets) {
    if (!w.visible) continue;
    if (w.id === "quick_actions") {
      const pins = prefs.shortcuts
        .map((id) => QUICK_SHORTCUTS.find((s) => s.id === id))
        .filter((x): x is NonNullable<typeof x> => Boolean(x));
      if (pins.length) {
        cards.push(
          <Card key="quick_actions" className={prefs.density === "compact" ? "p-3" : ""}>
            <CardHeader className={prefs.density === "compact" ? "p-0 pb-2" : undefined}>
              <CardTitle>Pinned shortcuts</CardTitle>
              <button type="button" onClick={() => navigate("/staff/team")} className="inline-flex items-center justify-center text-xs font-medium text-brand hover:underline cursor-pointer">
                Team
              </button>
            </CardHeader>
            <CardContent className={prefs.density === "compact" ? "p-0" : undefined}>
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
        <Card key="team_tasks" className={prefs.density === "compact" ? "p-3" : ""}>
          <CardHeader className={prefs.density === "compact" ? "p-0 pb-2" : undefined}>
            <CardTitle>Team tasks</CardTitle>
            <button type="button" onClick={() => navigate("/staff/team")} className="inline-flex items-center justify-center text-xs font-medium text-brand hover:underline cursor-pointer">
              Open all
            </button>
          </CardHeader>
          <CardContent className={prefs.density === "compact" ? "p-0" : undefined}>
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
        <Card key="team_calendar" className={prefs.density === "compact" ? "p-3" : ""}>
          <CardHeader className={prefs.density === "compact" ? "p-0 pb-2" : undefined}>
            <CardTitle>Team schedule</CardTitle>
            <button type="button" onClick={() => navigate("/staff/team")} className="inline-flex items-center justify-center text-xs font-medium text-brand hover:underline cursor-pointer">
              Calendar
            </button>
          </CardHeader>
          <CardContent className={prefs.density === "compact" ? "p-0" : undefined}>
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
    } else if (w.id === "my_id" && session.directory) {
      cards.push(
        <Card key="my_id" className={prefs.density === "compact" ? "p-3" : ""}>
          <CardHeader className={prefs.density === "compact" ? "p-0 pb-2" : undefined}>
            <CardTitle>My USC ID</CardTitle>
            <Button
              size="sm"
              onClick={() => void import("../../staff-ids").then((m) => m.openMyCard()).catch(() => toast("Could not open your USC ID.", "error"))}
            >
              <IdCard className="h-3.5 w-3.5" />
              Open card
            </Button>
          </CardHeader>
          <CardContent className={prefs.density === "compact" ? "p-0" : undefined}>
            <p className="text-xs text-muted">
              {session.directory.name}
              {session.directory.position ? ` · ${session.directory.position}` : ""}
            </p>
          </CardContent>
        </Card>
      );
    } else if (w.id === "assist") {
      cards.push(
        <Card key="assist" className={prefs.density === "compact" ? "p-3" : ""}>
          <CardHeader className={prefs.density === "compact" ? "p-0 pb-2" : undefined}>
            <CardTitle>Assist &amp; cleanup</CardTitle>
            <Button size="sm" onClick={() => navigate("/staff/assist")}>
              <Sparkles className="h-3.5 w-3.5" />
              Open
            </Button>
          </CardHeader>
          <CardContent className={prefs.density === "compact" ? "p-0" : undefined}>
            <p className="text-xs text-muted">Consolidate duplicates, categories, and directory links.</p>
          </CardContent>
        </Card>
      );
    }
  }

  return (
    <>
      {cards.length ? <div className={`grid ${gridCols}`}>{cards}</div> : null}

      <Sheet open={sheetOpen} onOpenChange={setSheetOpen} kicker="Personalize" title="Customize your Homespace">
        <form onSubmit={(e) => void savePrefs(e)} className="grid gap-5">
          <div className="grid gap-1.5">
            <label htmlFor="hp-note" className="text-xs font-medium text-ink">
              Personal note (optional)
            </label>
            <Input
              id="hp-note"
              maxLength={80}
              value={draft.greetingNote}
              onChange={(e) => setDraft({ ...draft, greetingNote: e.target.value })}
              placeholder="e.g. Inventory week · Focus on Loans"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="grid gap-1.5">
              <label htmlFor="hp-layout" className="text-xs font-medium text-ink">
                Layout
              </label>
              <Select
                id="hp-layout"
                value={draft.layout}
                onChange={(e) => setDraft({ ...draft, layout: e.target.value as HomespacePrefs["layout"] })}
              >
                {HOMESPACE_LAYOUTS.map((l) => (
                  <option key={l} value={l}>
                    {l[0]!.toUpperCase() + l.slice(1)}
                  </option>
                ))}
              </Select>
            </div>
            <div className="grid gap-1.5">
              <label htmlFor="hp-density" className="text-xs font-medium text-ink">
                Density
              </label>
              <Select
                id="hp-density"
                value={draft.density}
                onChange={(e) => setDraft({ ...draft, density: e.target.value as HomespacePrefs["density"] })}
              >
                {HOMESPACE_DENSITIES.map((d) => (
                  <option key={d} value={d}>
                    {d[0]!.toUpperCase() + d.slice(1)}
                  </option>
                ))}
              </Select>
            </div>
            <div className="grid gap-1.5">
              <label htmlFor="hp-mood" className="text-xs font-medium text-ink">
                Theme mood
              </label>
              <Select
                id="hp-mood"
                value={draft.mood}
                onChange={(e) => setDraft({ ...draft, mood: e.target.value as HomespacePrefs["mood"] })}
              >
                {HOMESPACE_MOODS.map((m) => (
                  <option key={m} value={m}>
                    {m[0]!.toUpperCase() + m.slice(1)}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-semibold text-ink">Widgets &amp; order</p>
            <div className="divide-y divide-border rounded-xl border border-border bg-paper px-3">
              {draft.widgets.map((w, idx) => {
                const meta = HOMESPACE_WIDGETS.find((x) => x.id === w.id)!;
                return (
                  <div key={w.id} className="flex items-center justify-between gap-3 py-2.5">
                    <div className="flex items-center gap-3 min-w-0">
                      <Switch
                        checked={w.visible}
                        aria-label={`Toggle ${meta.label}`}
                        onCheckedChange={(checked) => {
                          const next = draft.widgets.map((item) => (item.id === w.id ? { ...item, visible: checked } : item));
                          setDraft({ ...draft, widgets: next });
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
                        onClick={() => {
                          const next = [...draft.widgets];
                          [next[idx - 1], next[idx]] = [next[idx]!, next[idx - 1]!];
                          setDraft({ ...draft, widgets: next });
                        }}
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        disabled={idx === draft.widgets.length - 1}
                        aria-label={`Move ${meta.label} down`}
                        onClick={() => {
                          const next = [...draft.widgets];
                          [next[idx], next[idx + 1]] = [next[idx + 1]!, next[idx]!];
                          setDraft({ ...draft, widgets: next });
                        }}
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-semibold text-ink">Pinned shortcuts</p>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_SHORTCUTS.map((s) => {
                const pinned = draft.shortcuts.includes(s.id);
                return (
                  <button
                    key={s.id}
                    type="button"
                    aria-pressed={pinned}
                    onClick={() => {
                      const next = pinned ? draft.shortcuts.filter((x) => x !== s.id) : [...draft.shortcuts, s.id];
                      setDraft({ ...draft, shortcuts: next });
                    }}
                    className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors cursor-pointer ${
                      pinned ? "border-brand bg-brand text-on-brand" : "border-border-strong bg-surface text-muted hover:text-ink"
                    }`}
                  >
                    {s.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 pt-2">
            <Button variant="ghost" onClick={() => setDraft(defaultHomespacePrefs())}>
              Reset
            </Button>
            <Button type="submit" variant="primary" disabled={saving}>
              {saving ? "Saving…" : "Save homespace"}
            </Button>
          </div>
        </form>
      </Sheet>
    </>
  );
}
