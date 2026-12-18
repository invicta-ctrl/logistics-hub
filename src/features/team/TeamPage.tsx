import * as React from "react";
import { Check, ChevronLeft, ChevronRight, Plus, X } from "lucide-react";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../../components/ui/card";
import { Input, Select, Textarea } from "../../components/ui/input";
import { Sheet } from "../../components/ui/sheet";
import { Skeleton } from "../../components/ui/skeleton";
import { TabsList, TabsTrigger } from "../../components/ui/tabs";
import { initials, type Session } from "../../staff-shell";
import { api, expired, failure, formatDate, live, navigate, toast } from "../../ui";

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
  startTime: string | null;
  endTime: string | null;
  category: string;
  ownerId: string | null;
  ownerName: string | null;
};

type LinkedLoan = {
  id: string;
  itemName: string;
  borrowerName: string;
  returnBy: string;
};

type TeamAnswer = {
  members: TeamMember[];
  tasks: TeamTask[];
  events: TeamEvent[];
  linkedLoans: LinkedLoan[];
};

type TaskFilter = "ALL" | "MINE" | "OPEN" | "DONE";

const ISO_TODAY = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" }).format(new Date());
const MONTH_FMT = new Intl.DateTimeFormat("en-PH", { month: "long", year: "numeric", timeZone: "Asia/Manila" });
const NEXT_STATUS: Record<TeamTask["status"], TeamTask["status"]> = { OPEN: "IN_PROGRESS", IN_PROGRESS: "DONE", DONE: "OPEN" };
const STATUS_LABEL: Record<TeamTask["status"], string> = { OPEN: "Open", IN_PROGRESS: "In progress", DONE: "Done" };

export function TeamPage({ session }: { session: Session }) {
  const today = React.useMemo(() => ISO_TODAY(), []);
  const [data, setData] = React.useState<TeamAnswer | null>(null);
  const statusRef = React.useRef<HTMLParagraphElement | null>(null);
  const [filter, setFilter] = React.useState<TaskFilter>("ALL");
  const [currentMonth, setCurrentMonth] = React.useState(today.slice(0, 7));
  const [selectedDay, setSelectedDay] = React.useState(today);

  const [taskTitle, setTaskTitle] = React.useState("");
  const [taskAssignee, setTaskAssignee] = React.useState("");
  const [taskDue, setTaskDue] = React.useState("");
  const [addingTask, setAddingTask] = React.useState(false);

  const [eventSheetOpen, setEventSheetOpen] = React.useState(false);
  const [evTitle, setEvTitle] = React.useState("");
  const [evDate, setEvDate] = React.useState(today);
  const [evTime, setEvTime] = React.useState("");
  const [evCategory, setEvCategory] = React.useState("GENERAL");
  const [evNotes, setEvNotes] = React.useState("");
  const [savingEvent, setSavingEvent] = React.useState(false);

  const pollRef = React.useRef<{ refresh: () => Promise<void> } | null>(null);

  React.useEffect(() => {
    document.title = "Team · Logistics Hub";
    const poll = live<TeamAnswer>("/api/staff/team", {
      interval: 20_000,
      status: () => statusRef.current,
      onData: (next) => setData(next),
      onError: (err) => {
        if (err.status === 401) expired();
      }
    });
    pollRef.current = poll;
    return () => poll.stop();
  }, []);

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

  async function cycleTask(task: TeamTask) {
    try {
      await api(`/api/staff/team/tasks/${encodeURIComponent(task.id)}`, {
        method: "PATCH",
        body: JSON.stringify({ status: NEXT_STATUS[task.status] })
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

  async function saveEvent(e: React.FormEvent) {
    e.preventDefault();
    if (!evTitle.trim()) return;
    setSavingEvent(true);
    try {
      await api("/api/staff/team/events", {
        method: "POST",
        body: JSON.stringify({
          title: evTitle.trim(),
          eventDate: evDate,
          startTime: evTime || null,
          category: evCategory,
          notes: evNotes.trim() || null
        })
      });
      setEventSheetOpen(false);
      setEvTitle("");
      setEvTime("");
      setEvNotes("");
      await pollRef.current?.refresh();
      toast("Event added.");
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
  const visibleTasks = (data?.tasks ?? []).filter((t) => {
    if (filter === "MINE") return t.assigneeId === session.id && t.status !== "DONE";
    if (filter === "OPEN") return t.status !== "DONE";
    if (filter === "DONE") return t.status === "DONE";
    return true;
  });

  const [year, month] = currentMonth.split("-").map(Number) as [number, number];
  const firstDay = new Date(Date.UTC(year, month - 1, 1));
  const startGrid = new Date(Date.UTC(year, month - 1, 1 - firstDay.getUTCDay()));
  const eventDays = new Set(data?.events.map((e) => e.eventDate) ?? []);
  const taskDays = new Set(data?.tasks.filter((t) => t.status !== "DONE" && t.dueDate).map((t) => t.dueDate!) ?? []);
  const loanDays = new Set(data?.linkedLoans.map((l) => l.returnBy.slice(0, 10)) ?? []);

  const dayEvents = (data?.events ?? []).filter((e) => e.eventDate === selectedDay);
  const dayTasks = (data?.tasks ?? []).filter((t) => t.dueDate === selectedDay && t.status !== "DONE");
  const dayLoans = (data?.linkedLoans ?? []).filter((l) => l.returnBy.slice(0, 10) === selectedDay);

  const shiftMonth = (delta: number) => {
    const next = new Date(Date.UTC(year, month - 1 + delta, 1));
    setCurrentMonth(next.toISOString().slice(0, 7));
  };

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-4">
        <div>
          <h1 className="font-serif text-3xl font-medium tracking-tight text-ink">DoL Team</h1>
          <p className="mt-1 text-sm text-muted">
            {data
              ? `${data.members.length} DoL members · ${openCount} open ${openCount === 1 ? "task" : "tasks"} · ${data.events.length} scheduled ${data.events.length === 1 ? "event" : "events"}.`
              : "Shared tasks and calendar across all Department of Logistics accounts."}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <p ref={statusRef} className="live-status text-xs font-medium text-faint" aria-live="polite">Connecting…</p>
          <Button
            variant="primary"
            onClick={() => {
              setEvDate(selectedDay);
              setEventSheetOpen(true);
            }}
          >
            <Plus className="h-4 w-4" />
            Add event
          </Button>
        </div>
      </header>

      {data ? (
        <div className="flex flex-wrap items-center gap-2" aria-label="Department of Logistics team">
          {data.members.map((m) => (
            <span key={m.id} className="inline-flex items-center gap-2 rounded-full border border-border bg-surface py-1 pr-3 pl-1 text-xs font-medium text-ink">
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
          <Skeleton className="h-8 w-28 rounded-full" />
        </div>
      )}

      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[1.15fr_1fr]">
        <Card>
          <CardHeader>
            <CardTitle>Tasks</CardTitle>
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
            ) : (
              <ul className="grid gap-2">
                {visibleTasks.map((task) => (
                  <li
                    key={task.id}
                    className={`grid grid-cols-[auto_1fr_auto] items-start gap-3 rounded-lg border border-border bg-paper px-3 py-2.5 transition-colors hover:border-border-strong hover:bg-surface ${task.status === "DONE" ? "opacity-65" : ""}`}
                  >
                    <button
                      type="button"
                      onClick={() => void cycleTask(task)}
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
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => void removeTask(task.id)}
                      aria-label={`Delete ${task.title}`}
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Shared calendar</CardTitle>
            <div className="flex items-center gap-1">
              <Button variant="ghost" size="icon" onClick={() => shiftMonth(-1)} aria-label="Previous month">
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <span className="min-w-32 text-center text-xs font-semibold text-ink">{MONTH_FMT.format(firstDay)}</span>
              <Button variant="ghost" size="icon" onClick={() => shiftMonth(1)} aria-label="Next month">
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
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
                return (
                  <button
                    key={iso}
                    type="button"
                    onClick={() => setSelectedDay(iso)}
                    className={`grid min-h-11 content-between rounded-lg border p-1 text-left text-xs tabular-nums transition-colors cursor-pointer ${
                      selected
                        ? "border-brand bg-brand-tint text-brand font-semibold"
                        : "border-border bg-paper text-ink hover:border-border-strong hover:bg-surface"
                    } ${outside ? "opacity-45" : ""}`}
                  >
                    <span>{d.getUTCDate()}</span>
                    <span className="flex flex-wrap gap-0.5">
                      {eventDays.has(iso) ? <span className="h-1.5 w-1.5 rounded-full bg-brand" title="Team event" /> : null}
                      {taskDays.has(iso) ? <span className="h-1.5 w-1.5 rounded-full bg-gold" title="Task due" /> : null}
                      {loanDays.has(iso) ? <span className="h-1.5 w-1.5 rounded-full bg-ok" title="Loan return" /> : null}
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
                  onClick={() => {
                    setEvDate(selectedDay);
                    setEventSheetOpen(true);
                  }}
                >
                  <Plus className="h-3.5 w-3.5" />
                  Event on this day
                </Button>
              </div>
              {!dayEvents.length && !dayTasks.length && !dayLoans.length ? (
                <p className="text-xs text-muted">Nothing scheduled for this day.</p>
              ) : (
                <div className="grid gap-1.5">
                  {dayEvents.map((ev) => (
                    <div key={ev.id} className="flex items-center justify-between gap-2 rounded-lg bg-subtle px-2.5 py-1.5 text-xs">
                      <span>
                        <strong className="text-ink">{ev.title}</strong>
                        {ev.startTime ? ` · ${ev.startTime}` : ""} <Badge>{ev.category}</Badge>
                      </span>
                      <Button variant="ghost" size="icon" onClick={() => void removeEvent(ev.id)} aria-label={`Delete ${ev.title}`}>
                        <X className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  ))}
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
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      <Sheet open={eventSheetOpen} onOpenChange={setEventSheetOpen} kicker="DoL Team" title="New calendar event">
        <form onSubmit={(e) => void saveEvent(e)} className="grid gap-4">
          <div className="grid gap-1.5">
            <label htmlFor="ev-title" className="text-xs font-medium text-ink">
              Title
            </label>
            <Input id="ev-title" value={evTitle} onChange={(e) => setEvTitle(e.target.value)} maxLength={140} required />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <label htmlFor="ev-date" className="text-xs font-medium text-ink">
                Date
              </label>
              <Input id="ev-date" type="date" value={evDate} onChange={(e) => setEvDate(e.target.value)} required />
            </div>
            <div className="grid gap-1.5">
              <label htmlFor="ev-time" className="text-xs font-medium text-ink">
                Start time (optional)
              </label>
              <Input id="ev-time" type="time" value={evTime} onChange={(e) => setEvTime(e.target.value)} />
            </div>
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
            <Button variant="ghost" onClick={() => setEventSheetOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={savingEvent}>
              {savingEvent ? "Saving…" : "Save event"}
            </Button>
          </div>
        </form>
      </Sheet>
    </div>
  );
}
