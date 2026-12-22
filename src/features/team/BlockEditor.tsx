import * as React from "react";
import {
  ArrowDown,
  ArrowUp,
  Check,
  Code2,
  ExternalLink,
  GripVertical,
  Heading1,
  Heading2,
  List,
  ListChecks,
  MessageSquareQuote,
  Minus,
  Pilcrow,
  Plus,
  Trash2
} from "lucide-react";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { type TeamBlock, type TeamBlockType } from "../../team-workspace-policy";
import { navigate } from "../../ui";

const BLOCK_CATALOG: Array<{ type: TeamBlockType; label: string; hint: string; icon: React.ReactNode }> = [
  { type: "paragraph", label: "Text", hint: "Plain paragraph", icon: <Pilcrow className="h-3.5 w-3.5" /> },
  { type: "heading1", label: "Heading 1", hint: "Large section title", icon: <Heading1 className="h-3.5 w-3.5" /> },
  { type: "heading2", label: "Heading 2", hint: "Medium section title", icon: <Heading2 className="h-3.5 w-3.5" /> },
  { type: "todo", label: "To-do list", hint: "Interactive checkbox", icon: <ListChecks className="h-3.5 w-3.5" /> },
  { type: "bullet", label: "Bulleted list", hint: "Simple list item", icon: <List className="h-3.5 w-3.5" /> },
  { type: "callout", label: "Callout", hint: "Highlighted team note", icon: <MessageSquareQuote className="h-3.5 w-3.5" /> },
  { type: "code", label: "Code", hint: "Monospace snippet", icon: <Code2 className="h-3.5 w-3.5" /> },
  { type: "divider", label: "Divider", hint: "Visual separator", icon: <Minus className="h-3.5 w-3.5" /> },
  { type: "link", label: "Hub link", hint: "Link to a Hub route", icon: <ExternalLink className="h-3.5 w-3.5" /> }
];

type BlockEditorProps = {
  pageId: string;
  title: string;
  icon: string | null;
  blocks: TeamBlock[];
  saveStatus: "idle" | "saving" | "saved" | "error";
  onChangeTitle: (title: string) => void;
  onChangeIcon: (icon: string) => void;
  onChangeBlocks: (blocks: TeamBlock[]) => void;
};

const QUICK_ICONS = ["📄", "📋", "📦", "🧭", "📌", "✅", "🛠️", "🏛️"];

export function BlockEditor({
  title,
  icon,
  blocks,
  saveStatus,
  onChangeTitle,
  onChangeIcon,
  onChangeBlocks
}: BlockEditorProps) {
  const [slashBlockId, setSlashBlockId] = React.useState<string | null>(null);
  const [dragIdx, setDragIdx] = React.useState<number | null>(null);
  const [dropIdx, setDropIdx] = React.useState<number | null>(null);

  const addBlock = (type: TeamBlockType, afterIndex?: number) => {
    const newBlock: TeamBlock = {
      id: `blk-${crypto.randomUUID().slice(0, 8)}`,
      type,
      text: "",
      ...(type === "todo" ? { checked: false } : {}),
      ...(type === "link" ? { href: "/staff/items" } : {})
    };
    const next = [...blocks];
    if (typeof afterIndex === "number") next.splice(afterIndex + 1, 0, newBlock);
    else next.push(newBlock);
    onChangeBlocks(next);
    setSlashBlockId(null);
  };

  const updateBlock = (id: string, patch: Partial<TeamBlock>) => {
    onChangeBlocks(blocks.map((b) => (b.id === id ? { ...b, ...patch } : b)));
  };

  const removeBlock = (id: string) => {
    onChangeBlocks(blocks.filter((b) => b.id !== id));
  };

  const moveBlock = (from: number, to: number) => {
    if (from === to || from < 0 || to < 0 || to >= blocks.length) return;
    const next = [...blocks];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved!);
    onChangeBlocks(next);
  };

  return (
    <div className="space-y-4 rounded-xl border border-border bg-surface p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 rounded-lg border border-border bg-paper p-1" role="group" aria-label="Page icon">
            {QUICK_ICONS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                onClick={() => onChangeIcon(emoji)}
                className={`grid h-6 w-6 place-items-center rounded text-sm cursor-pointer ${
                  icon === emoji ? "bg-brand-tint ring-1 ring-brand" : "hover:bg-hover"
                }`}
              >
                {emoji}
              </button>
            ))}
          </div>
        </div>
        <span
          aria-live="polite"
          className={`text-xs font-medium ${
            saveStatus === "error" ? "text-bad" : saveStatus === "saving" ? "text-warn" : "text-ok"
          }`}
        >
          {saveStatus === "saving" ? "Saving…" : saveStatus === "error" ? "Save failed" : saveStatus === "saved" ? "Saved" : "Auto-save on"}
        </span>
      </div>

      <input
        type="text"
        value={title}
        maxLength={120}
        aria-label="Page title"
        onChange={(e) => onChangeTitle(e.target.value)}
        placeholder="Untitled page"
        className="w-full border-0 bg-transparent font-serif text-3xl font-medium tracking-tight text-ink placeholder:text-faint focus:outline-none"
      />

      <div className="space-y-2">
        {blocks.map((block, idx) => {
          const isDrop = dropIdx === idx && dragIdx !== idx;
          return (
            <div
              key={block.id}
              draggable
              onDragStart={(e) => {
                setDragIdx(idx);
                e.dataTransfer.effectAllowed = "move";
              }}
              onDragOver={(e) => {
                e.preventDefault();
                if (dropIdx !== idx) setDropIdx(idx);
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (dragIdx !== null) moveBlock(dragIdx, idx);
                setDragIdx(null);
                setDropIdx(null);
              }}
              onDragEnd={() => {
                setDragIdx(null);
                setDropIdx(null);
              }}
              className={`group relative flex items-start gap-2 rounded-lg p-1.5 transition-colors ${
                isDrop ? "bg-brand-tint/40 ring-1 ring-brand" : "hover:bg-paper"
              }`}
            >
              <div className="mt-1 flex shrink-0 items-center gap-0.5">
                <span
                  className="cursor-grab text-faint opacity-0 transition-opacity group-hover:opacity-100 active:cursor-grabbing"
                  aria-hidden="true"
                  title="Drag block"
                >
                  <GripVertical className="h-4 w-4" />
                </span>
                <button
                  type="button"
                  disabled={idx === 0}
                  onClick={() => moveBlock(idx, idx - 1)}
                  aria-label="Move block up"
                  className="grid h-5 w-5 place-items-center rounded text-faint hover:bg-surface hover:text-ink disabled:opacity-30 opacity-0 transition-opacity group-hover:opacity-100 focus:opacity-100 cursor-pointer disabled:cursor-default"
                >
                  <ArrowUp className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  disabled={idx === blocks.length - 1}
                  onClick={() => moveBlock(idx, idx + 1)}
                  aria-label="Move block down"
                  className="grid h-5 w-5 place-items-center rounded text-faint hover:bg-surface hover:text-ink disabled:opacity-30 opacity-0 transition-opacity group-hover:opacity-100 focus:opacity-100 cursor-pointer disabled:cursor-default"
                >
                  <ArrowDown className="h-3 w-3" />
                </button>
              </div>

              <div className="min-w-0 flex-1">
                {block.type === "divider" ? (
                  <hr className="my-2 border-border-strong" />
                ) : block.type === "todo" ? (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => updateBlock(block.id, { checked: !block.checked })}
                      aria-label={block.checked ? "Mark incomplete" : "Mark complete"}
                      className={`grid h-5 w-5 shrink-0 place-items-center rounded border cursor-pointer ${
                        block.checked ? "border-ok bg-ok text-white" : "border-border-strong bg-surface"
                      }`}
                    >
                      {block.checked ? <Check className="h-3 w-3" /> : null}
                    </button>
                    <input
                      type="text"
                      value={block.text}
                      onChange={(e) => updateBlock(block.id, { text: e.target.value })}
                      placeholder="To-do item…"
                      className={`w-full border-0 bg-transparent text-sm text-ink focus:outline-none ${
                        block.checked ? "line-through text-muted" : ""
                      }`}
                    />
                  </div>
                ) : block.type === "bullet" ? (
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-bold text-muted" aria-hidden="true">
                      •
                    </span>
                    <input
                      type="text"
                      value={block.text}
                      onChange={(e) => updateBlock(block.id, { text: e.target.value })}
                      placeholder="List item…"
                      className="w-full border-0 bg-transparent text-sm text-ink focus:outline-none"
                    />
                  </div>
                ) : block.type === "callout" ? (
                  <div className="flex items-start gap-2 rounded-lg border border-border-strong bg-subtle px-3 py-2">
                    <span aria-hidden="true">💡</span>
                    <textarea
                      rows={2}
                      value={block.text}
                      onChange={(e) => updateBlock(block.id, { text: e.target.value })}
                      placeholder="Callout note…"
                      className="w-full resize-none border-0 bg-transparent text-sm text-ink focus:outline-none"
                    />
                  </div>
                ) : block.type === "code" ? (
                  <textarea
                    rows={3}
                    value={block.text}
                    onChange={(e) => updateBlock(block.id, { text: e.target.value })}
                    placeholder="Code or template snippet…"
                    className="w-full rounded-lg border border-border bg-paper px-3 py-2 font-mono text-xs text-ink focus:outline-none focus:ring-1 focus:ring-brand"
                  />
                ) : block.type === "link" ? (
                  <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-paper p-2">
                    <Input
                      value={block.text}
                      onChange={(e) => updateBlock(block.id, { text: e.target.value })}
                      placeholder="Link label (e.g. Low stock)"
                      className="h-8 flex-1 text-xs"
                    />
                    <Input
                      value={block.href ?? "/staff/items"}
                      onChange={(e) => updateBlock(block.id, { href: e.target.value })}
                      placeholder="/staff/..."
                      className="h-8 w-40 font-mono text-xs"
                    />
                    {block.href && /^\/(?!\/)/.test(block.href.trim()) ? (
                      <Button type="button" size="sm" variant="secondary" onClick={() => navigate(block.href!.trim())}>
                        Open
                      </Button>
                    ) : null}
                  </div>
                ) : (
                  <input
                    type="text"
                    value={block.text}
                    onChange={(e) => {
                      const val = e.target.value;
                      updateBlock(block.id, { text: val });
                      if (val === "/") setSlashBlockId(block.id);
                      else if (slashBlockId === block.id) setSlashBlockId(null);
                    }}
                    placeholder={
                      block.type === "heading1"
                        ? "Heading 1"
                        : block.type === "heading2"
                        ? "Heading 2"
                        : "Type '/' for commands or write here…"
                    }
                    className={`w-full border-0 bg-transparent text-ink placeholder:text-faint focus:outline-none ${
                      block.type === "heading1"
                        ? "font-serif text-2xl font-semibold"
                        : block.type === "heading2"
                        ? "text-lg font-semibold"
                        : "text-sm leading-relaxed"
                    }`}
                  />
                )}

                {slashBlockId === block.id ? (
                  <div className="mt-1 grid grid-cols-2 gap-1 rounded-xl border border-border bg-surface p-2 shadow-lg sm:grid-cols-3">
                    {BLOCK_CATALOG.map((item) => (
                      <button
                        key={item.type}
                        type="button"
                        onClick={() => {
                          onChangeBlocks(
                            blocks.map((b) =>
                              b.id === block.id
                                ? {
                                    ...b,
                                    type: item.type,
                                    text: "",
                                    ...(item.type === "todo" ? { checked: false } : {}),
                                    ...(item.type === "link" ? { href: "/staff/items" } : {})
                                  }
                                : b
                            )
                          );
                          setSlashBlockId(null);
                        }}
                        className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs hover:bg-hover cursor-pointer"
                      >
                        <span className="text-brand">{item.icon}</span>
                        <span>
                          <strong className="block text-ink">{item.label}</strong>
                          <span className="text-[10px] text-muted">{item.hint}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>

              <button
                type="button"
                onClick={() => removeBlock(block.id)}
                aria-label="Remove block"
                className="mt-1 grid h-6 w-6 shrink-0 place-items-center rounded text-faint opacity-0 transition-opacity hover:bg-surface hover:text-bad group-hover:opacity-100 focus:opacity-100 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-1.5 border-t border-border pt-3">
        <span className="mr-1 text-xs font-medium text-faint">Add block:</span>
        {BLOCK_CATALOG.map((item) => (
          <Button
            key={item.type}
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => addBlock(item.type)}
            className="h-7 px-2 text-xs"
          >
            <Plus className="h-3 w-3" />
            {item.label}
          </Button>
        ))}
      </div>
    </div>
  );
}
