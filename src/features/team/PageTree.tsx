import * as React from "react";
import { ChevronDown, ChevronRight, FileText, Home, Pin, Plus, Trash2 } from "lucide-react";
import { Button } from "../../components/ui/button";

export type TeamPageSummary = {
  id: string;
  parentId: string | null;
  title: string;
  icon: string | null;
  pinned: boolean;
  sortOrder: number;
};

type PageTreeProps = {
  pages: TeamPageSummary[];
  activePageId: string | null;
  onSelectOverview: () => void;
  onSelectPage: (id: string) => void;
  onCreatePage: (parentId: string | null) => void;
  onTogglePin: (page: TeamPageSummary) => void;
  onDeletePage: (page: TeamPageSummary) => void;
};

export function PageTree({
  pages,
  activePageId,
  onSelectOverview,
  onSelectPage,
  onCreatePage,
  onTogglePin,
  onDeletePage
}: PageTreeProps) {
  const [expanded, setExpanded] = React.useState<Record<string, boolean>>({});
  const byParent = React.useMemo(() => {
    const map = new Map<string | null, TeamPageSummary[]>();
    for (const page of pages) {
      const key = page.parentId && pages.some((p) => p.id === page.parentId) ? page.parentId : null;
      const list = map.get(key) ?? [];
      list.push(page);
      map.set(key, list);
    }
    return map;
  }, [pages]);

  const pinnedPages = React.useMemo(() => pages.filter((p) => p.pinned), [pages]);

  const renderNode = (page: TeamPageSummary, depth: number, visited: Set<string>): React.ReactNode => {
    if (depth >= 12 || visited.has(page.id)) return null;
    const nextVisited = new Set(visited);
    nextVisited.add(page.id);
    const children = byParent.get(page.id) ?? [];
    const hasChildren = children.length > 0;
    const isExpanded = expanded[page.id] ?? true;
    const isActive = activePageId === page.id;

    return (
      <li key={page.id} className="grid gap-0.5">
        <div
          className={`group flex items-center gap-1 rounded-lg px-1.5 py-1 text-xs transition-colors ${
            isActive ? "bg-brand-tint/70 font-semibold text-brand" : "text-ink hover:bg-hover"
          }`}
          style={{ paddingLeft: `${depth * 12 + 6}px` }}
        >
          {hasChildren ? (
            <button
              type="button"
              onClick={() => setExpanded((prev) => ({ ...prev, [page.id]: !isExpanded }))}
              aria-label={isExpanded ? `Collapse ${page.title}` : `Expand ${page.title}`}
              className="grid h-5 w-5 shrink-0 place-items-center rounded text-faint hover:bg-surface hover:text-ink cursor-pointer"
            >
              {isExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
            </button>
          ) : (
            <span className="h-5 w-5 shrink-0" aria-hidden="true" />
          )}
          <button
            type="button"
            onClick={() => onSelectPage(page.id)}
            className="flex min-w-0 flex-1 items-center gap-1.5 py-0.5 text-left cursor-pointer"
          >
            <span className="shrink-0 text-sm" aria-hidden="true">
              {page.icon || <FileText className="h-3.5 w-3.5 text-muted" />}
            </span>
            <span className="truncate">{page.title}</span>
          </button>
          <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
            <button
              type="button"
              onClick={() => onCreatePage(page.id)}
              aria-label={`Add sub-page under ${page.title}`}
              title="Add sub-page"
              className="grid h-5 w-5 place-items-center rounded text-muted hover:bg-surface hover:text-ink cursor-pointer"
            >
              <Plus className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={() => onTogglePin(page)}
              aria-label={page.pinned ? `Unpin ${page.title}` : `Pin ${page.title}`}
              title={page.pinned ? "Unpin" : "Pin"}
              className={`grid h-5 w-5 place-items-center rounded hover:bg-surface cursor-pointer ${
                page.pinned ? "text-brand" : "text-muted hover:text-ink"
              }`}
            >
              <Pin className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={() => onDeletePage(page)}
              aria-label={`Archive ${page.title}`}
              title="Archive page"
              className="grid h-5 w-5 place-items-center rounded text-muted hover:bg-surface hover:text-bad cursor-pointer"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          </div>
        </div>
        {hasChildren && isExpanded ? (
          <ul className="grid gap-0.5">{children.map((child) => renderNode(child, depth + 1, nextVisited))}</ul>
        ) : null}
      </li>
    );
  };

  const rootPages = byParent.get(null) ?? [];

  return (
    <aside className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-3" aria-label="Team workspace pages">
      <button
        type="button"
        onClick={onSelectOverview}
        className={`flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-semibold transition-colors cursor-pointer ${
          activePageId === null ? "bg-brand-tint text-brand" : "text-ink hover:bg-hover"
        }`}
      >
        <Home className="h-3.5 w-3.5 shrink-0" />
        <span>Workspace overview</span>
      </button>

      {pinnedPages.length ? (
        <div className="space-y-1">
          <p className="px-2 text-[11px] font-semibold uppercase tracking-wider text-faint">Pinned</p>
          <ul className="grid gap-0.5">
            {pinnedPages.map((p) => (
              <li key={`pin-${p.id}`}>
                <button
                  type="button"
                  onClick={() => onSelectPage(p.id)}
                  className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors cursor-pointer ${
                    activePageId === p.id ? "bg-brand-tint/70 font-semibold text-brand" : "text-ink hover:bg-hover"
                  }`}
                >
                  <span aria-hidden="true">{p.icon || "📄"}</span>
                  <span className="truncate">{p.title}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="space-y-1">
        <div className="flex items-center justify-between px-2">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-faint">Shared pages</p>
          <Button type="button" variant="ghost" size="sm" onClick={() => onCreatePage(null)} className="h-6 px-1.5 text-xs">
            <Plus className="h-3 w-3" />
            New
          </Button>
        </div>
        {rootPages.length ? (
          <ul className="grid gap-0.5">{rootPages.map((p) => renderNode(p, 0, new Set()))}</ul>
        ) : (
          <p className="px-2 py-2 text-xs text-muted">No shared pages yet. Create one to write notes, SOPs, or checklists.</p>
        )}
      </div>
    </aside>
  );
}
