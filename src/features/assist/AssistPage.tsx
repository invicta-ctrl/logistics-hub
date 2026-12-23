import * as React from "react";
import { Camera, Check, Pencil, RotateCcw, Sparkles, ArrowRight } from "lucide-react";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../../components/ui/card";
import { Input } from "../../components/ui/input";
import { Skeleton } from "../../components/ui/skeleton";
import { TabsList, TabsTrigger } from "../../components/ui/tabs";
import { api, expired, failure, live, navigate, shrinkPhoto, toast } from "../../ui";

type Domain = "ALL" | "CATALOG" | "SELF_SERVICE" | "LOANS" | "PRINTING" | "DISMISSED";

type ConsolidationCard = {
  id: string;
  domain: Exclude<Domain, "ALL" | "DISMISSED">;
  kind: string;
  title: string;
  summary: string;
  reason?: string;
  observed: string;
  suggested: string;
  confidence: "HIGH" | "MEDIUM";
  action: { type: string; payload: Record<string, unknown> };
  href: string;
};

type ConsolidationAnswer = {
  counts: { total: number; catalog: number; selfService: number; loans: number; printing: number; dismissed?: number };
  categories?: string[];
  cards: ConsolidationCard[];
  dismissedCards?: ConsolidationCard[];
};

type EditDraft = {
  category?: string;
  itemType?: "Consumable" | "Loanable";
  consumptionMode?: "WHOLE_UNIT" | "OPEN_UNIT";
  unit?: string;
  to?: string;
  resolvedName?: string;
};

const EDITABLE_ACTIONS = new Set(["APPLY_ITEM_DEFAULTS", "NORMALIZE_CATEGORY", "CONFIRM_SS_IDENTITY"]);

const SELECT_CLASS =
  "flex h-9 w-full rounded-lg border border-border-strong bg-surface px-2.5 text-sm text-ink shadow-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/30 disabled:cursor-not-allowed disabled:opacity-50";

type RecognizeAnswer = {
  query: string;
  vision: { name: string | null; brand: string | null; model: string | null; packaging: string | null; outcome: string } | null;
  matches: Array<{ id: string; name: string; category: string; unit: string; itemType: string; score: number; usageCount: number }>;
};

const DOMAIN_LABELS: Record<Domain, string> = {
  ALL: "All",
  CATALOG: "Catalog",
  SELF_SERVICE: "Self-Service",
  LOANS: "Loans",
  PRINTING: "Printing",
  DISMISSED: "Dismissed"
};

const BATCH_CHUNK_SIZE = 25;

export function AssistPage() {
  const [domain, setDomain] = React.useState<Domain>("ALL");
  const [data, setData] = React.useState<ConsolidationAnswer | null>(null);
  const statusRef = React.useRef<HTMLParagraphElement | null>(null);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [batchBusy, setBatchBusy] = React.useState(false);
  const [batchProgress, setBatchProgress] = React.useState<{ mode: "apply" | "dismiss" | "restore"; done: number; total: number } | null>(null);
  const cancelBatchRef = React.useRef(false);
  const [selectedIds, setSelectedIds] = React.useState<Set<string>>(() => new Set());
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [draft, setDraft] = React.useState<EditDraft>({});
  const [editError, setEditError] = React.useState<string | null>(null);
  const [query, setQuery] = React.useState("");
  const [recognizing, setRecognizing] = React.useState(false);
  const [recResult, setRecResult] = React.useState<RecognizeAnswer | null>(null);
  const pollRef = React.useRef<{ refresh: () => Promise<void> } | null>(null);

  React.useEffect(() => {
    document.title = "Assist · Logistics Hub";
    const poll = live<ConsolidationAnswer>("/api/staff/assist/consolidation", {
      interval: 30_000,
      status: () => statusRef.current,
      onData: (next) => setData(next),
      onError: (err) => {
        if (err.status === 401) expired();
      }
    });
    pollRef.current = poll;
    return () => poll.stop();
  }, []);

  async function runRecognize(photoFile?: File) {
    const q = query.trim();
    if (!q && !photoFile) return;
    setRecognizing(true);
    try {
      let res: RecognizeAnswer;
      if (photoFile) {
        const blob = await shrinkPhoto(photoFile, 390_000, 640, 0.8);
        const fd = new FormData();
        if (q) fd.append("query", q);
        fd.append("photo", new File([blob], "item.jpg", { type: "image/jpeg" }));
        res = await api<RecognizeAnswer>("/api/staff/assist/recognize", { method: "POST", body: fd });
      } else {
        res = await api<RecognizeAnswer>("/api/staff/assist/recognize", { method: "POST", body: JSON.stringify({ query: q }) });
      }
      setRecResult(res);
    } catch (err) {
      toast(failure(err), "error");
    } finally {
      setRecognizing(false);
    }
  }

  function startEdit(card: ConsolidationCard) {
    if (editingId === card.id) {
      setEditingId(null);
      setDraft({});
      setEditError(null);
      return;
    }
    const p = card.action.payload;
    if (card.action.type === "APPLY_ITEM_DEFAULTS") {
      setDraft({
        category: typeof p.category === "string" ? p.category : "",
        itemType: p.itemType === "Loanable" ? "Loanable" : "Consumable",
        consumptionMode: p.itemType === "Loanable" ? "WHOLE_UNIT" : p.consumptionMode === "OPEN_UNIT" ? "OPEN_UNIT" : "WHOLE_UNIT",
        unit: typeof p.unit === "string" ? p.unit : "piece"
      });
    } else if (card.action.type === "NORMALIZE_CATEGORY") {
      setDraft({ to: typeof p.to === "string" ? p.to : "" });
    } else if (card.action.type === "CONFIRM_SS_IDENTITY") {
      setDraft({ resolvedName: typeof p.resolvedName === "string" ? p.resolvedName : "" });
    }
    setEditError(null);
    setEditingId(card.id);
  }

  async function handleCard(card: ConsolidationCard, mode: "apply" | "dismiss" | "restore", overrides?: EditDraft) {
    setBusyId(card.id);
    setEditError(null);
    try {
      if (mode === "dismiss") {
        await api("/api/staff/assist/consolidation/apply", { method: "POST", body: JSON.stringify({ type: "DISMISS", id: card.id }) });
        toast("Suggestion dismissed. You can restore it anytime under Dismissed.");
      } else if (mode === "restore") {
        await api("/api/staff/assist/consolidation/apply", { method: "POST", body: JSON.stringify({ type: "RESTORE", id: card.id }) });
        toast("Suggestion restored.");
      } else {
        const body: Record<string, unknown> = { type: card.action.type, id: card.id, payload: card.action.payload };
        if (overrides) body.overrides = overrides;
        await api("/api/staff/assist/consolidation/apply", { method: "POST", body: JSON.stringify(body) });
        if (domain === "DISMISSED") {
          await api("/api/staff/assist/consolidation/apply", { method: "POST", body: JSON.stringify({ type: "RESTORE", id: card.id }) }).catch(() => undefined);
        }
        toast(overrides ? "Updated and applied." : "Consolidated.");
      }
      if (editingId === card.id) {
        setEditingId(null);
        setDraft({});
      }
      setSelectedIds((prev) => {
        if (!prev.has(card.id)) return prev;
        const next = new Set(prev);
        next.delete(card.id);
        return next;
      });
      await pollRef.current?.refresh();
    } catch (err) {
      const msg = failure(err);
      if (overrides) setEditError(msg);
      toast(msg, "error");
    } finally {
      setBusyId(null);
    }
  }

  async function handleRestoreAll() {
    setBatchBusy(true);
    try {
      await api("/api/staff/assist/consolidation/apply", { method: "POST", body: JSON.stringify({ type: "RESTORE_ALL" }) });
      setSelectedIds(new Set());
      toast("All dismissed suggestions restored.");
      await pollRef.current?.refresh();
    } catch (err) {
      toast(failure(err), "error");
    } finally {
      setBatchBusy(false);
    }
  }

  async function handleBatchAction(mode: "apply" | "dismiss" | "restore") {
    const targets = visible.filter((c) => selectedIds.has(c.id) && (mode !== "apply" || c.action.type !== "REVIEW_ITEM"));
    if (!targets.length) return;
    cancelBatchRef.current = false;
    setBatchBusy(true);
    setBatchProgress({ mode, done: 0, total: targets.length });
    let totalApplied = 0;
    let totalFailed = 0;
    let processed = 0;
    let stoppedEarly = false;
    try {
      for (let i = 0; i < targets.length; i += BATCH_CHUNK_SIZE) {
        if (cancelBatchRef.current) {
          stoppedEarly = true;
          break;
        }
        const slice = targets.slice(i, i + BATCH_CHUNK_SIZE);
        const items = slice.map((c) =>
          mode === "dismiss"
            ? { type: "DISMISS", id: c.id }
            : mode === "restore"
            ? { type: "RESTORE", id: c.id }
            : { type: c.action.type, id: c.id, payload: c.action.payload }
        );
        const res = await api<{ applied: number; failed: number }>("/api/staff/assist/consolidation/apply", {
          method: "POST",
          body: JSON.stringify({ type: "APPLY_BATCH", items })
        });
        totalApplied += res.applied;
        totalFailed += res.failed;
        processed += slice.length;
        setBatchProgress({ mode, done: processed, total: targets.length });
        const chunkIds = new Set(slice.map((c) => c.id));
        setSelectedIds((prev) => {
          const next = new Set(prev);
          for (const id of chunkIds) next.delete(id);
          return next;
        });
      }
      const verb = mode === "dismiss" ? "dismissed" : mode === "restore" ? "restored" : "applied";
      if (stoppedEarly) {
        toast(`Stopped after ${totalApplied} ${verb}. Remaining items stay selected.`);
      } else if (totalFailed) {
        toast(`${totalApplied} ${verb}, ${totalFailed} could not be updated.`);
      } else {
        toast(`${totalApplied} ${totalApplied === 1 ? "suggestion" : "suggestions"} ${verb}.`);
      }
      await pollRef.current?.refresh();
    } catch (err) {
      const verb = mode === "dismiss" ? "dismissed" : mode === "restore" ? "restored" : "applied";
      toast(
        totalApplied > 0
          ? `${totalApplied} ${verb} before error: ${failure(err)}`
          : failure(err),
        "error"
      );
      if (totalApplied > 0) await pollRef.current?.refresh();
    } finally {
      cancelBatchRef.current = false;
      setBatchBusy(false);
      setBatchProgress(null);
    }
  }

  const categories = data?.categories ?? [];

  const counts = data?.counts ?? { total: 0, catalog: 0, selfService: 0, loans: 0, printing: 0, dismissed: 0 };
  const dismissedList = data?.dismissedCards ?? [];
  const dismissedCount = counts.dismissed ?? dismissedList.length;
  const countMap: Record<Domain, number> = {
    ALL: counts.total,
    CATALOG: counts.catalog,
    SELF_SERVICE: counts.selfService,
    LOANS: counts.loans,
    PRINTING: counts.printing,
    DISMISSED: dismissedCount
  };
  const visible = data
    ? domain === "DISMISSED"
      ? dismissedList
      : domain === "ALL"
      ? data.cards
      : data.cards.filter((c) => c.domain === domain)
    : [];
  const selectableVisible = visible.filter((c) => domain === "DISMISSED" || c.action.type !== "REVIEW_ITEM");
  const selectedInView = selectableVisible.filter((c) => selectedIds.has(c.id));
  const allSelected = selectableVisible.length > 0 && selectedInView.length === selectableVisible.length;
  const applicableSelectedCount = selectedInView.filter((c) => c.action.type !== "REVIEW_ITEM").length;

  function toggleCardSelection(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleSelectAll() {
    if (allSelected) {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const c of selectableVisible) next.delete(c.id);
        return next;
      });
    } else {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const c of selectableVisible) next.add(c.id);
        return next;
      });
    }
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-4">
        <div>
          <h1 className="font-serif text-3xl font-medium tracking-tight text-ink">Assist</h1>
          <p className="mt-1 text-sm text-muted">
            {data
              ? counts.total
                ? `${counts.total} ${counts.total === 1 ? "record" : "records"} ready to consolidate.`
                : "Records across Catalog, Self-Service, Loans, and Printing look clean."
              : "Scanning records for matches and cleanup…"}
          </p>
        </div>
        <p ref={statusRef} className="live-status text-xs font-medium text-faint" aria-live="polite">Connecting…</p>
      </header>

      <Card>
        <CardHeader>
          <CardTitle>Smart recognize</CardTitle>
          <span className="text-xs text-muted">Name, Taglish term, or photo</span>
        </CardHeader>
        <CardContent className="space-y-3">
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void runRecognize();
            }}
          >
            <Input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="e.g. bondpaper, pentel, ext cord, mic…"
              className="flex-1 min-w-[14rem]"
            />
            <label className="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-border-strong bg-surface px-3 text-[13px] font-medium text-ink hover:bg-hover active:scale-[0.98]">
              <Camera className="h-4 w-4" />
              Photo
              <input
                type="file"
                accept="image/*"
                hidden
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void runRecognize(file);
                }}
              />
            </label>
            <Button type="submit" variant="primary" size="sm" disabled={recognizing}>
              <Sparkles className="h-3.5 w-3.5" />
              {recognizing ? "Matching…" : "Match"}
            </Button>
          </form>

          {recResult ? (
            <div className="space-y-2 pt-1">
              {recResult.vision?.name ? (
                <p className="text-xs text-muted">
                  Photo read: <strong className="text-ink">{recResult.vision.name}</strong>
                  {recResult.vision.brand ? ` · ${recResult.vision.brand}` : ""}
                  {recResult.vision.model ? ` ${recResult.vision.model}` : ""}
                </p>
              ) : null}
              {recResult.matches.length ? (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {recResult.matches.map((m) => (
                    <a
                      key={m.id}
                      href={`/staff/items?item=${encodeURIComponent(m.id)}`}
                      onClick={(e) => {
                        e.preventDefault();
                        navigate(`/staff/items?item=${encodeURIComponent(m.id)}`);
                      }}
                      className="grid gap-0.5 rounded-lg border border-border bg-subtle px-3 py-2 text-ink no-underline transition-colors hover:border-border-strong hover:bg-surface"
                    >
                      <span className="text-sm font-medium">{m.name}</span>
                      <span className="text-xs text-muted">
                        {m.category} · {m.itemType} ({m.unit})
                      </span>
                    </a>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-muted">No close catalog matches for “{recResult.query}”.</p>
              )}
            </div>
          ) : null}
        </CardContent>
      </Card>

      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <TabsList aria-label="Filter suggestions">
            {(Object.keys(DOMAIN_LABELS) as Domain[]).map((d) => (
              <TabsTrigger key={d} active={domain === d} onClick={() => setDomain(d)}>
                {DOMAIN_LABELS[d]}
                <span className="rounded-full bg-paper px-1.5 py-0.2 text-[11px] tabular-nums text-muted">{countMap[d]}</span>
              </TabsTrigger>
            ))}
          </TabsList>
          {domain === "DISMISSED" && dismissedCount > 0 ? (
            <Button variant="secondary" size="sm" disabled={batchBusy} onClick={() => void handleRestoreAll()}>
              <RotateCcw className="h-3.5 w-3.5" />
              Restore all ({dismissedCount})
            </Button>
          ) : null}
        </div>

        {data && selectableVisible.length > 0 ? (
          <div className="space-y-2.5 rounded-xl border border-border bg-surface px-3.5 py-2.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="inline-flex cursor-pointer items-center gap-2.5 text-xs font-medium text-ink">
                <input
                  type="checkbox"
                  className="h-4 w-4 rounded border-border-strong accent-brand cursor-pointer"
                  checked={allSelected}
                  disabled={batchBusy}
                  onChange={toggleSelectAll}
                />
                <span>
                  Select all ({selectableVisible.length})
                </span>
                {selectedInView.length > 0 ? (
                  <span className="rounded-full bg-brand-tint px-2 py-0.5 text-[11px] font-semibold tabular-nums text-brand">
                    {selectedInView.length} selected
                  </span>
                ) : null}
              </label>
              <div className="flex flex-wrap items-center gap-2">
                {batchProgress ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => { cancelBatchRef.current = true; }}
                  >
                    Stop
                  </Button>
                ) : (
                  <>
                    {applicableSelectedCount > 0 ? (
                      <Button
                        variant="primary"
                        size="sm"
                        disabled={batchBusy}
                        onClick={() => void handleBatchAction("apply")}
                      >
                        <Check className="h-3.5 w-3.5" />
                        Apply selected ({applicableSelectedCount})
                      </Button>
                    ) : null}
                    {selectedInView.length > 0 && domain === "DISMISSED" ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={batchBusy}
                        onClick={() => void handleBatchAction("restore")}
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        Restore selected ({selectedInView.length})
                      </Button>
                    ) : null}
                    {selectedInView.length > 0 && domain !== "DISMISSED" ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={batchBusy}
                        onClick={() => void handleBatchAction("dismiss")}
                      >
                        Dismiss selected
                      </Button>
                    ) : null}
                    {selectedInView.length > 0 ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={batchBusy}
                        onClick={() => setSelectedIds(new Set())}
                      >
                        Clear
                      </Button>
                    ) : null}
                  </>
                )}
              </div>
            </div>
            {batchProgress ? (
              <div className="space-y-1" role="status" aria-live="polite">
                <div className="flex items-center justify-between text-xs text-muted">
                  <span>
                    {batchProgress.mode === "dismiss"
                      ? "Dismissing"
                      : batchProgress.mode === "restore"
                      ? "Restoring"
                      : "Applying"}{" "}
                    in safe batches of {BATCH_CHUNK_SIZE}…
                  </span>
                  <span className="font-semibold tabular-nums text-ink">
                    {batchProgress.done} / {batchProgress.total}
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-subtle" aria-hidden="true">
                  <div
                    className="h-full rounded-full bg-brand transition-[width] duration-200"
                    style={{ width: `${Math.max(4, Math.round((batchProgress.done / batchProgress.total) * 100))}%` }}
                  />
                </div>
              </div>
            ) : null}
          </div>
        ) : null}

        {!data ? (
          <div className="space-y-2.5" aria-hidden="true">
            {[1, 2, 3].map((n) => (
              <Card key={n} className="p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex-1 space-y-2">
                    <div className="flex items-center gap-2">
                      <Skeleton className="h-5 w-20 rounded-full" />
                      <Skeleton className="h-4 w-48" />
                    </div>
                    <Skeleton className="h-3.5 w-3/4" />
                  </div>
                  <Skeleton className="h-8 w-28 rounded-lg" />
                </div>
              </Card>
            ))}
          </div>
        ) : !visible.length ? (
          <Card className="p-8 text-center">
            <p className="text-sm font-medium text-ink">
              {domain === "DISMISSED" ? "No dismissed suggestions" : "Nothing to consolidate here"}
            </p>
            <p className="mt-1 text-xs text-muted">
              {domain === "DISMISSED"
                ? "Suggestions you dismiss stay accessible here so you can restore or apply them later."
                : "No pending duplicates, mismatched categories, or unlinked records in this view."}
            </p>
          </Card>
        ) : (
          <div className="grid gap-2.5">
            {categories.length > 0 ? (
              <datalist id="assist-category-options">
                {categories.map((cat) => (
                  <option key={cat} value={cat} />
                ))}
              </datalist>
            ) : null}
            {visible.map((card) => {
              const isEditing = editingId === card.id;
              const canEdit = EDITABLE_ACTIONS.has(card.action.type);
              const isBusy = busyId === card.id || batchBusy;
              const isSelectable = domain === "DISMISSED" || card.action.type !== "REVIEW_ITEM";
              const isSelected = selectedIds.has(card.id);
              return (
                <Card
                  key={card.id}
                  style={{ contentVisibility: "auto", containIntrinsicSize: "auto 128px" }}
                  className={`flex flex-col gap-3 p-4 transition-colors ${isSelected ? "border-brand bg-brand-tint/35" : ""}`}
                >
                  <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                    <div className="flex min-w-0 items-start gap-3">
                      {isSelectable ? (
                        <input
                          type="checkbox"
                          aria-label={`Select ${card.title}`}
                          checked={isSelected}
                          onChange={() => toggleCardSelection(card.id)}
                          className="mt-1 h-4 w-4 shrink-0 rounded border-border-strong accent-brand cursor-pointer"
                        />
                      ) : null}
                      <div className="min-w-0 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge>{DOMAIN_LABELS[card.domain]}</Badge>
                          <Badge variant={card.confidence === "HIGH" ? "ok" : "brand"}>
                            {card.confidence === "HIGH" ? "High match" : "Suggested"}
                          </Badge>
                          {domain === "DISMISSED" ? <Badge variant="warn">Dismissed</Badge> : null}
                        </div>
                        <h3 className="text-sm font-semibold text-ink">{card.title}</h3>
                        <p className="text-xs text-muted">{card.summary}</p>
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="rounded-md bg-subtle px-2 py-0.5 text-muted">{card.observed}</span>
                          <ArrowRight className="h-3.5 w-3.5 text-faint" />
                          <span className="rounded-md bg-ok-tint px-2 py-0.5 font-medium text-ok">{card.suggested}</span>
                        </div>
                      </div>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      {card.action.type === "REVIEW_ITEM" ? (
                        <Button
                          size="sm"
                          onClick={() => navigate(card.href)}
                        >
                          Open
                        </Button>
                      ) : (
                        <>
                          {!isEditing ? (
                            <Button
                              variant="primary"
                              size="sm"
                              disabled={isBusy}
                              onClick={() => void handleCard(card, "apply")}
                            >
                              <Check className="h-3.5 w-3.5" />
                              Apply
                            </Button>
                          ) : null}
                          {canEdit ? (
                            <Button
                              variant="secondary"
                              size="sm"
                              disabled={isBusy}
                              aria-expanded={isEditing}
                              onClick={() => startEdit(card)}
                            >
                              <Pencil className="h-3.5 w-3.5" />
                              {isEditing ? "Close" : "Edit"}
                            </Button>
                          ) : null}
                        </>
                      )}
                      {domain === "DISMISSED" ? (
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={isBusy}
                          onClick={() => void handleCard(card, "restore")}
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          Restore
                        </Button>
                      ) : (
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={isBusy}
                          onClick={() => void handleCard(card, "dismiss")}
                        >
                          Dismiss
                        </Button>
                      )}
                    </div>
                  </div>

                  {isEditing ? (
                    <form
                      className="space-y-3 rounded-lg border border-border bg-subtle p-3"
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (card.action.type === "APPLY_ITEM_DEFAULTS") {
                          const category = (draft.category ?? "").trim();
                          const unit = (draft.unit ?? "").trim();
                          const itemType = draft.itemType === "Loanable" ? "Loanable" : "Consumable";
                          const consumptionMode = itemType === "Loanable" ? "WHOLE_UNIT" : draft.consumptionMode === "OPEN_UNIT" ? "OPEN_UNIT" : "WHOLE_UNIT";
                          if (!category || category.toUpperCase() === "UNSORTED") {
                            setEditError("Enter a valid category (not UNSORTED).");
                            return;
                          }
                          if (!unit) {
                            setEditError("Enter a unit (e.g. piece, bottle, ream).");
                            return;
                          }
                          void handleCard(card, "apply", { category, itemType, consumptionMode, unit });
                        } else if (card.action.type === "NORMALIZE_CATEGORY") {
                          const to = (draft.to ?? "").trim();
                          if (!to || to.toUpperCase() === "UNSORTED") {
                            setEditError("Enter a valid target category.");
                            return;
                          }
                          void handleCard(card, "apply", { to });
                        } else if (card.action.type === "CONFIRM_SS_IDENTITY") {
                          const resolvedName = (draft.resolvedName ?? "").trim();
                          if (!resolvedName) {
                            setEditError("Enter the confirmed person name.");
                            return;
                          }
                          void handleCard(card, "apply", { resolvedName });
                        }
                      }}
                    >
                      {card.action.type === "APPLY_ITEM_DEFAULTS" ? (
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                          <div className="space-y-1">
                            <label htmlFor={`edit-cat-${card.id}`} className="block text-xs font-medium text-muted">
                              Category
                            </label>
                            <Input
                              id={`edit-cat-${card.id}`}
                              list="assist-category-options"
                              value={draft.category ?? ""}
                              onChange={(e) => setDraft((d) => ({ ...d, category: e.target.value }))}
                              placeholder="e.g. Office Supplies"
                            />
                          </div>
                          <div className="space-y-1">
                            <label htmlFor={`edit-type-${card.id}`} className="block text-xs font-medium text-muted">
                              Item type
                            </label>
                            <select
                              id={`edit-type-${card.id}`}
                              className={SELECT_CLASS}
                              value={draft.itemType ?? "Consumable"}
                              onChange={(e) => {
                                const nextType = e.target.value === "Loanable" ? "Loanable" : "Consumable";
                                setDraft((d) => ({
                                  ...d,
                                  itemType: nextType,
                                  consumptionMode: nextType === "Loanable" ? "WHOLE_UNIT" : d.consumptionMode ?? "WHOLE_UNIT"
                                }));
                              }}
                            >
                              <option value="Consumable">Consumable</option>
                              <option value="Loanable">Loanable</option>
                            </select>
                          </div>
                          <div className="space-y-1">
                            <label htmlFor={`edit-mode-${card.id}`} className="block text-xs font-medium text-muted">
                              How it is used
                            </label>
                            <select
                              id={`edit-mode-${card.id}`}
                              className={SELECT_CLASS}
                              disabled={draft.itemType === "Loanable"}
                              value={draft.itemType === "Loanable" ? "WHOLE_UNIT" : draft.consumptionMode ?? "WHOLE_UNIT"}
                              onChange={(e) =>
                                setDraft((d) => ({
                                  ...d,
                                  consumptionMode: e.target.value === "OPEN_UNIT" ? "OPEN_UNIT" : "WHOLE_UNIT"
                                }))
                              }
                            >
                              <option value="WHOLE_UNIT">Used whole</option>
                              <option value="OPEN_UNIT">Used gradually</option>
                            </select>
                          </div>
                          <div className="space-y-1">
                            <label htmlFor={`edit-unit-${card.id}`} className="block text-xs font-medium text-muted">
                              Unit
                            </label>
                            <Input
                              id={`edit-unit-${card.id}`}
                              value={draft.unit ?? ""}
                              onChange={(e) => setDraft((d) => ({ ...d, unit: e.target.value }))}
                              placeholder="e.g. piece, bottle, ream"
                            />
                          </div>
                        </div>
                      ) : card.action.type === "NORMALIZE_CATEGORY" ? (
                        <div className="max-w-sm space-y-1">
                          <label htmlFor={`edit-to-${card.id}`} className="block text-xs font-medium text-muted">
                            Target category name
                          </label>
                          <Input
                            id={`edit-to-${card.id}`}
                            list="assist-category-options"
                            value={draft.to ?? ""}
                            onChange={(e) => setDraft((d) => ({ ...d, to: e.target.value }))}
                            placeholder="e.g. Office Supplies"
                          />
                        </div>
                      ) : (
                        <div className="max-w-sm space-y-1">
                          <label htmlFor={`edit-name-${card.id}`} className="block text-xs font-medium text-muted">
                            Confirmed name
                          </label>
                          <Input
                            id={`edit-name-${card.id}`}
                            value={draft.resolvedName ?? ""}
                            onChange={(e) => setDraft((d) => ({ ...d, resolvedName: e.target.value }))}
                            placeholder="Full name"
                          />
                        </div>
                      )}

                      {editError ? (
                        <p className="text-xs font-medium text-bad" role="alert">
                          {editError}
                        </p>
                      ) : null}

                      <div className="flex flex-wrap items-center gap-2">
                        <Button type="submit" variant="primary" size="sm" disabled={isBusy}>
                          <Check className="h-3.5 w-3.5" />
                          Edit &amp; apply
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={isBusy}
                          onClick={() => {
                            setEditingId(null);
                            setDraft({});
                            setEditError(null);
                          }}
                        >
                          Cancel
                        </Button>
                      </div>
                    </form>
                  ) : null}
                </Card>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
