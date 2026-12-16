import * as React from "react";
import { SlidersHorizontal, X } from "lucide-react";
import { BULK_LIMIT, ITEM_STATUSES, STOCK_AREAS, UNSORTED_CATEGORY } from "../../catalog-policy";
import { type PlaceList } from "../../catalogue-places";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Input, Select } from "../../components/ui/input";
import { Sheet } from "../../components/ui/sheet";
import { api, failure, label, plural, toast } from "../../ui";

export type DockSelectedItem = {
  id: string;
  name: string;
  updatedAt: string | null;
  category: string;
  stockArea: string | null;
  locationId: string | null;
  status?: string;
  needsReview: boolean;
  itemType: string;
};

type Action = "CATEGORY" | "MOVE" | "STOCK_AREA" | "ITEM_TYPE" | "STATUS" | "REVIEWED" | "MULTI";
type Answer = { applied: number; unchanged: number; skipped: Array<{ id: string; name: string; reason: string }> };

const TITLES: Record<Action, string> = {
  CATEGORY: "Set category",
  MOVE: "Move to place",
  STOCK_AREA: "Set stock area",
  ITEM_TYPE: "Set item type",
  STATUS: "Set status",
  REVIEWED: "Mark reviewed",
  MULTI: "Batch edit"
};

const QUICK_BUTTONS: Array<[Action, string]> = [
  ["CATEGORY", "Category"],
  ["MOVE", "Move to…"],
  ["ITEM_TYPE", "Type"],
  ["STOCK_AREA", "Area"],
  ["STATUS", "Status"],
  ["REVIEWED", "Mark reviewed"]
];

export function BatchDock({
  items,
  places,
  categories,
  refresh,
  keepOnly,
  clear
}: {
  items: DockSelectedItem[];
  places: PlaceList;
  categories: string[];
  refresh: () => Promise<void>;
  keepOnly: (ids: string[]) => void;
  clear: () => void;
}) {
  const [action, setAction] = React.useState<Action | null>(null);
  const [category, setCategory] = React.useState("");
  const [locationId, setLocationId] = React.useState("");
  const [stockArea, setStockArea] = React.useState<string>("");
  const [itemType, setItemType] = React.useState<string>("");
  const [status, setStatus] = React.useState<string>("");
  const [markReviewed, setMarkReviewed] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [progress, setProgress] = React.useState("");
  const [errorMsg, setErrorMsg] = React.useState("");
  const [skipped, setSkipped] = React.useState<Answer["skipped"]>([]);

  if (!items.length) return null;

  function openAction(next: Action) {
    setAction(next);
    setCategory("");
    setLocationId("");
    setStockArea(next === "STOCK_AREA" ? STOCK_AREAS[0] : "");
    setItemType(next === "ITEM_TYPE" ? "Loanable" : "");
    setStatus(next === "STATUS" ? ITEM_STATUSES[0] : "");
    setMarkReviewed(false);
    setErrorMsg("");
    setSkipped([]);
    setProgress("");
  }

  const placeEntries = [...places.paths.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const moveChangeCount = locationId ? items.filter((i) => i.locationId !== locationId).length : 0;
  const reviewEligibleCount = items.filter(
    (i) => i.needsReview && i.itemType !== "NEEDS_REVIEW" && i.category && i.category !== UNSORTED_CATEGORY
  ).length;
  const reviewUnclassifiedCount = items.filter((i) => i.itemType === "NEEDS_REVIEW").length;
  const reviewUnsortedCount = items.filter(
    (i) => i.needsReview && i.itemType !== "NEEDS_REVIEW" && (!i.category || i.category === UNSORTED_CATEGORY)
  ).length;
  const reviewAlreadyCount = items.filter((i) => !i.needsReview && i.itemType !== "NEEDS_REVIEW").length;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!action) return;
    const changes: Record<string, unknown> = {};
    if (action === "MULTI") {
      if (category.trim()) changes.category = category.trim();
      if (locationId) changes.locationId = locationId;
      if (itemType) changes.itemType = itemType;
      if (stockArea) changes.stockArea = stockArea;
      if (status) changes.status = status;
      if (markReviewed) changes.markReviewed = true;
      if (!Object.keys(changes).length) {
        setErrorMsg("Choose at least one field to update.");
        return;
      }
    } else if (action === "CATEGORY" && !category.trim()) {
      setErrorMsg("Type or choose a category.");
      return;
    } else if (action === "MOVE" && !locationId) {
      setErrorMsg("Choose a place.");
      return;
    }

    setSubmitting(true);
    setErrorMsg("");
    let applied = 0;
    const allSkipped: Answer["skipped"] = [];
    try {
      for (let at = 0; at < items.length; at += BULK_LIMIT) {
        const piece = items.slice(at, at + BULK_LIMIT);
        const value =
          action === "CATEGORY"
            ? category.trim()
            : action === "MOVE"
            ? locationId
            : action === "STOCK_AREA"
            ? stockArea
            : action === "ITEM_TYPE"
            ? itemType
            : action === "STATUS"
            ? status
            : undefined;
        const bodyPayload =
          action === "MULTI"
            ? { action: "MULTI", changes, items: piece.map(({ id, updatedAt }) => ({ id, updatedAt })) }
            : { action, ...(action === "REVIEWED" ? {} : { value }), items: piece.map(({ id, updatedAt }) => ({ id, updatedAt })) };
        const answer = await api<Answer>("/api/staff/items/bulk", { method: "POST", body: JSON.stringify(bodyPayload) });
        applied += answer.applied;
        allSkipped.push(...answer.skipped);
        setProgress(`Working… ${Math.min(items.length, at + BULK_LIMIT)} of ${items.length}`);
      }
      await refresh();
      keepOnly(allSkipped.map((entry) => entry.id));
      toast(`${applied ? plural(applied, "item") : "Nothing"} changed${allSkipped.length ? `, ${allSkipped.length} skipped` : ""}.`);
      if (!allSkipped.length) setAction(null);
      else setSkipped(allSkipped);
    } catch (err) {
      setErrorMsg(`${applied ? `${plural(applied, "item")} updated before this stopped. ` : ""}${failure(err)}`);
      await refresh();
    } finally {
      setSubmitting(false);
      setProgress("");
    }
  }

  return (
    <>
      <div
        role="region"
        aria-label="Selected items"
        className="fixed bottom-5 left-1/2 z-40 flex max-w-[min(calc(100vw-1.5rem),62rem)] -translate-x-1/2 flex-wrap items-center gap-2 rounded-2xl border border-border-strong bg-surface/95 px-3.5 py-2.5 shadow-xl backdrop-blur-md"
      >
        <p className="m-0 flex items-center gap-1.5 pr-1 text-xs font-medium text-ink whitespace-nowrap tabular-nums" role="status">
          <Badge variant="brand">{items.length.toLocaleString()}</Badge>{" "}
          selected
        </p>
        <div className="flex flex-wrap items-center gap-1.5">
          {QUICK_BUTTONS.map(([act, text]) => (
            <Button key={act} size="sm" onClick={() => openAction(act)}>
              {text}
            </Button>
          ))}
          <span className="mx-0.5 h-5 w-px bg-border" aria-hidden="true" />
          <Button variant="primary" size="sm" onClick={() => openAction("MULTI")}>
            <SlidersHorizontal className="h-3.5 w-3.5" />
            Batch edit
          </Button>
          <Button variant="ghost" size="sm" onClick={clear} aria-label="Clear selection">
            <X className="h-3.5 w-3.5" />
            Clear
          </Button>
        </div>
      </div>

      <Sheet
        id="bulk-sheet"
        open={Boolean(action)}
        onOpenChange={(open) => {
          if (!open) setAction(null);
        }}
        kicker="Batch edit"
        title={action ? `${TITLES[action]} · ${plural(items.length, "item")}` : ""}
      >
        {action ? (
          <form onSubmit={(e) => void handleSubmit(e)} className="grid gap-4">
            <datalist id="dock-categories">
              {categories.map((cat) => (
                <option key={cat} value={cat} />
              ))}
            </datalist>

            {action === "CATEGORY" ? (
              <div className="grid gap-1.5">
                <label htmlFor="dock-cat" className="text-xs font-medium text-ink">
                  Category
                </label>
                <Input
                  id="dock-cat"
                  list="dock-categories"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  maxLength={100}
                  placeholder="e.g. Office Supplies"
                />
                <p className="text-xs text-muted">Pick an existing category or type a new one.</p>
              </div>
            ) : null}

            {action === "MOVE" ? (
              <div className="grid gap-1.5">
                <label htmlFor="dock-place" className="text-xs font-medium text-ink">
                  Move them to
                </label>
                <Select id="dock-place" value={locationId} onChange={(e) => setLocationId(e.target.value)}>
                  <option value="">Choose a place</option>
                  {placeEntries.map(([id, path]) => (
                    <option key={id} value={id}>
                      {path}
                    </option>
                  ))}
                </Select>
              </div>
            ) : null}

            {action === "STOCK_AREA" ? (
              <div className="grid gap-2">
                <p className="text-xs font-medium text-ink">Stock area</p>
                {STOCK_AREAS.map((area) => (
                  <label key={area} className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm cursor-pointer">
                    <input type="radio" name="dock-area" value={area} checked={stockArea === area} onChange={() => setStockArea(area)} />
                    <span className="font-medium">{label(area)}</span>
                  </label>
                ))}
              </div>
            ) : null}

            {action === "ITEM_TYPE" ? (
              <div className="grid gap-2">
                <p className="text-xs font-medium text-ink">How these items are used</p>
                {(["Loanable", "Consumable"] as const).map((t) => (
                  <label key={t} className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm cursor-pointer">
                    <input type="radio" name="dock-type" value={t} checked={itemType === t} onChange={() => setItemType(t)} />
                    <span className="font-medium">{t === "Loanable" ? "Borrow (Loanable)" : "Take (Consumable)"}</span>
                  </label>
                ))}
              </div>
            ) : null}

            {action === "STATUS" ? (
              <div className="grid gap-2">
                <p className="text-xs font-medium text-ink">Status</p>
                {ITEM_STATUSES.map((st) => (
                  <label key={st} className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm cursor-pointer">
                    <input type="radio" name="dock-status" value={st} checked={status === st} onChange={() => setStatus(st)} />
                    <span className="font-medium">{label(st)}</span>
                  </label>
                ))}
              </div>
            ) : null}

            {action === "REVIEWED" ? (
              <p className="text-xs text-muted">
                Marks selected items as checked against physical stock. Items without a category or still marked{" "}
                {UNSORTED_CATEGORY} are skipped.
              </p>
            ) : null}

            {action === "MULTI" ? (
              <div className="grid gap-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="grid gap-1">
                    <label htmlFor="m-cat" className="text-xs font-medium text-ink">
                      Category
                    </label>
                    <Input id="m-cat" list="dock-categories" value={category} onChange={(e) => setCategory(e.target.value)} placeholder="Leave unchanged" />
                  </div>
                  <div className="grid gap-1">
                    <label htmlFor="m-place" className="text-xs font-medium text-ink">
                      Place
                    </label>
                    <Select id="m-place" value={locationId} onChange={(e) => setLocationId(e.target.value)}>
                      <option value="">Leave unchanged</option>
                      {placeEntries.map(([id, path]) => (
                        <option key={id} value={id}>
                          {path}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div className="grid gap-1">
                    <label htmlFor="m-type" className="text-xs font-medium text-ink">
                      Type
                    </label>
                    <Select id="m-type" value={itemType} onChange={(e) => setItemType(e.target.value)}>
                      <option value="">Leave unchanged</option>
                      <option value="Loanable">Borrow (Loanable)</option>
                      <option value="Consumable">Take (Consumable)</option>
                    </Select>
                  </div>
                  <div className="grid gap-1">
                    <label htmlFor="m-area" className="text-xs font-medium text-ink">
                      Stock area
                    </label>
                    <Select id="m-area" value={stockArea} onChange={(e) => setStockArea(e.target.value)}>
                      <option value="">Leave unchanged</option>
                      {STOCK_AREAS.map((area) => (
                        <option key={area} value={area}>
                          {label(area)}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div className="grid gap-1">
                    <label htmlFor="m-status" className="text-xs font-medium text-ink">
                      Status
                    </label>
                    <Select id="m-status" value={status} onChange={(e) => setStatus(e.target.value)}>
                      <option value="">Leave unchanged</option>
                      {ITEM_STATUSES.map((st) => (
                        <option key={st} value={st}>
                          {label(st)}
                        </option>
                      ))}
                    </Select>
                  </div>
                </div>
                <label className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-xs cursor-pointer">
                  <input type="checkbox" checked={markReviewed} onChange={(e) => setMarkReviewed(e.target.checked)} />
                  <span>
                    <strong>Mark reviewed</strong> — confirm details against physical stock
                  </span>
                </label>
              </div>
            ) : null}

            <div id="bulk-preview" className="rounded-lg border border-border bg-subtle/60 px-3 py-2 text-xs text-muted space-y-1">
              {action === "MOVE" ? (
                <p>
                  {locationId
                    ? `${plural(moveChangeCount, "item")} will change to ${places.paths.get(locationId) ?? ""}. `
                    : "Choose a place to see how many items will move. "}
                  Quantities are not changed.
                </p>
              ) : action === "REVIEWED" ? (
                <>
                  <p>{plural(reviewEligibleCount, "item")} will change.</p>
                  {reviewUnclassifiedCount > 0 ? (
                    <p>{plural(reviewUnclassifiedCount, "item")} will be skipped until it is classified.</p>
                  ) : null}
                  {reviewUnsortedCount > 0 ? (
                    <p>{plural(reviewUnsortedCount, "item")} will be skipped until given a category.</p>
                  ) : null}
                  {reviewAlreadyCount > 0 ? (
                    <p>{plural(reviewAlreadyCount, "item")} already reviewed.</p>
                  ) : null}
                  <p>Quantities are not changed.</p>
                </>
              ) : (
                <p>{plural(items.length, "item")} selected. Quantities are not changed.</p>
              )}
            </div>

            {errorMsg ? (
              <p role="alert" className="rounded-lg border border-bad/30 bg-bad-tint px-3 py-2 text-xs text-bad">
                {errorMsg}
              </p>
            ) : null}

            {skipped.length ? (
              <div className="rounded-lg border border-warn/30 bg-warn-tint px-3 py-2 text-xs text-warn">
                <p className="font-semibold">{plural(skipped.length, "item")} skipped (still selected):</p>
                <ul className="mt-1 list-disc pl-4">
                  {skipped.map((s) => (
                    <li key={s.id}>
                      {s.name}: {s.reason}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="ghost" onClick={() => setAction(null)}>
                {skipped.length ? "Close" : "Cancel"}
              </Button>
              {!skipped.length ? (
                <Button
                  type="submit"
                  variant="primary"
                  disabled={submitting || (action === "MOVE" && (!locationId || moveChangeCount === 0)) || (action === "REVIEWED" && reviewEligibleCount === 0)}
                >
                  {submitting
                    ? progress || "Updating…"
                    : action === "MOVE"
                    ? `Move ${plural(moveChangeCount, "item")}`
                    : `Apply to ${plural(items.length, "item")}`}
                </Button>
              ) : null}
            </div>
          </form>
        ) : null}
      </Sheet>
    </>
  );
}
