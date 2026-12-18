import * as React from "react";
import { Camera, Check, Sparkles, ArrowRight } from "lucide-react";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../../components/ui/card";
import { Input } from "../../components/ui/input";
import { Skeleton } from "../../components/ui/skeleton";
import { TabsList, TabsTrigger } from "../../components/ui/tabs";
import { api, expired, failure, live, navigate, shrinkPhoto, toast } from "../../ui";

type Domain = "ALL" | "CATALOG" | "SELF_SERVICE" | "LOANS" | "PRINTING";

type ConsolidationCard = {
  id: string;
  domain: Exclude<Domain, "ALL">;
  kind: string;
  title: string;
  summary: string;
  observed: string;
  suggested: string;
  confidence: "HIGH" | "MEDIUM";
  action: { type: string; payload: Record<string, unknown> };
  href: string;
};

type ConsolidationAnswer = {
  counts: { total: number; catalog: number; selfService: number; loans: number; printing: number };
  cards: ConsolidationCard[];
};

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
  PRINTING: "Printing"
};

export function AssistPage() {
  const [domain, setDomain] = React.useState<Domain>("ALL");
  const [data, setData] = React.useState<ConsolidationAnswer | null>(null);
  const statusRef = React.useRef<HTMLParagraphElement | null>(null);
  const [busyId, setBusyId] = React.useState<string | null>(null);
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

  async function handleCard(card: ConsolidationCard, dismiss: boolean) {
    setBusyId(card.id);
    try {
      if (dismiss) {
        await api("/api/staff/assist/consolidation/apply", { method: "POST", body: JSON.stringify({ type: "DISMISS", id: card.id }) });
        toast("Suggestion dismissed.");
      } else {
        await api("/api/staff/assist/consolidation/apply", { method: "POST", body: JSON.stringify({ type: card.action.type, id: card.id, payload: card.action.payload }) });
        toast("Consolidated.");
      }
      await pollRef.current?.refresh();
    } catch (err) {
      toast(failure(err), "error");
    } finally {
      setBusyId(null);
    }
  }

  const counts = data?.counts ?? { total: 0, catalog: 0, selfService: 0, loans: 0, printing: 0 };
  const countMap: Record<Domain, number> = {
    ALL: counts.total,
    CATALOG: counts.catalog,
    SELF_SERVICE: counts.selfService,
    LOANS: counts.loans,
    PRINTING: counts.printing
  };
  const visible = data ? (domain === "ALL" ? data.cards : data.cards.filter((c) => c.domain === domain)) : [];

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
        <TabsList aria-label="Filter suggestions">
          {(Object.keys(DOMAIN_LABELS) as Domain[]).map((d) => (
            <TabsTrigger key={d} active={domain === d} onClick={() => setDomain(d)}>
              {DOMAIN_LABELS[d]}
              <span className="rounded-full bg-paper px-1.5 py-0.2 text-[11px] tabular-nums text-muted">{countMap[d]}</span>
            </TabsTrigger>
          ))}
        </TabsList>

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
            <p className="text-sm font-medium text-ink">Nothing to consolidate here</p>
            <p className="mt-1 text-xs text-muted">No pending duplicates, mismatched categories, or unlinked records in this view.</p>
          </Card>
        ) : (
          <div className="grid gap-2.5">
            {visible.map((card) => (
              <Card key={card.id} className="flex flex-col justify-between gap-3 p-4 sm:flex-row sm:items-center">
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge>{DOMAIN_LABELS[card.domain]}</Badge>
                    <Badge variant={card.confidence === "HIGH" ? "ok" : "brand"}>
                      {card.confidence === "HIGH" ? "High match" : "Suggested"}
                    </Badge>
                  </div>
                  <h3 className="text-sm font-semibold text-ink">{card.title}</h3>
                  <p className="text-xs text-muted">{card.summary}</p>
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="rounded-md bg-subtle px-2 py-0.5 text-muted">{card.observed}</span>
                    <ArrowRight className="h-3.5 w-3.5 text-faint" />
                    <span className="rounded-md bg-ok-tint px-2 py-0.5 font-medium text-ok">{card.suggested}</span>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {card.action.type === "REVIEW_ITEM" ? (
                    <Button
                      size="sm"
                      onClick={() => navigate(card.href)}
                    >
                      Open
                    </Button>
                  ) : (
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={busyId === card.id}
                      onClick={() => void handleCard(card, false)}
                    >
                      <Check className="h-3.5 w-3.5" />
                      Apply
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busyId === card.id}
                    onClick={() => void handleCard(card, true)}
                  >
                    Dismiss
                  </Button>
                </div>
              </Card>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
