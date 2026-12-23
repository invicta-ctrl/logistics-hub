// Shared pure policy for the Notion/AFFiNE-style Team & Shared Workspace (zero DOM, D1, or Node imports).

export const TEAM_COVER_STYLES = ["maroon", "warm-paper", "forest", "slate", "minimal"] as const;
export type TeamCoverStyle = typeof TEAM_COVER_STYLES[number];

export const TEAM_TASK_VIEWS = ["list", "board", "calendar", "table"] as const;
export type TeamTaskView = typeof TEAM_TASK_VIEWS[number];

export const TEAM_SECTIONS = ["members", "announcement", "quickLinks", "pages", "tasks", "calendar"] as const;
export type TeamSectionId = typeof TEAM_SECTIONS[number];

export const TEAM_BLOCK_TYPES = [
  "heading1",
  "heading2",
  "paragraph",
  "todo",
  "bullet",
  "callout",
  "code",
  "divider",
  "link"
] as const;
export type TeamBlockType = typeof TEAM_BLOCK_TYPES[number];

export type TeamBlock = {
  id: string;
  type: TeamBlockType;
  text: string;
  checked?: boolean;
  href?: string;
};

export type TeamQuickLink = {
  id: string;
  label: string;
  href: string;
};

export type TeamWorkspaceSettings = {
  title: string;
  tagline: string;
  icon: string;
  coverStyle: TeamCoverStyle;
  pinnedAnnouncement: string;
  defaultTaskView: TeamTaskView;
  quickLinks: TeamQuickLink[];
  visibleSections: TeamSectionId[];
};

export const TEAM_EVENT_COLORS = ["maroon", "gold", "forest", "cobalt", "plum", "slate"] as const;
export type TeamEventColor = typeof TEAM_EVENT_COLORS[number];

export const TEAM_EVENT_COLOR_META: Record<TeamEventColor, { label: string; dot: string; chip: string; bar: string }> = {
  maroon: { label: "Maroon", dot: "bg-[#7a1d24] dark:bg-[#ef7480]", chip: "bg-[#7a1d24]/12 text-[#5a1419] border-[#7a1d24]/25 dark:bg-[#ef7480]/20 dark:text-[#ffb4bc] dark:border-[#ef7480]/40", bar: "bg-[#7a1d24] dark:bg-[#ef7480]" },
  gold: { label: "Gold", dot: "bg-[#b45309] dark:bg-[#f7cf73]", chip: "bg-[#b45309]/12 text-[#92400e] border-[#b45309]/25 dark:bg-[#f7cf73]/20 dark:text-[#fde6a6] dark:border-[#f7cf73]/40", bar: "bg-[#b45309] dark:bg-[#f7cf73]" },
  forest: { label: "Forest", dot: "bg-[#1f5c3a] dark:bg-[#7be8b1]", chip: "bg-[#1f5c3a]/12 text-[#164229] border-[#1f5c3a]/25 dark:bg-[#7be8b1]/20 dark:text-[#b2f5d3] dark:border-[#7be8b1]/40", bar: "bg-[#1f5c3a] dark:bg-[#7be8b1]" },
  cobalt: { label: "Cobalt", dot: "bg-[#1d4ed8] dark:bg-[#7ab3ff]", chip: "bg-[#1d4ed8]/12 text-[#1e3a8a] border-[#1d4ed8]/25 dark:bg-[#7ab3ff]/20 dark:text-[#bfdbfe] dark:border-[#7ab3ff]/40", bar: "bg-[#1d4ed8] dark:bg-[#7ab3ff]" },
  plum: { label: "Plum", dot: "bg-[#6d28d9] dark:bg-[#c4a1ff]", chip: "bg-[#6d28d9]/12 text-[#4c1d95] border-[#6d28d9]/25 dark:bg-[#c4a1ff]/20 dark:text-[#e2d2ff] dark:border-[#c4a1ff]/40", bar: "bg-[#6d28d9] dark:bg-[#c4a1ff]" },
  slate: { label: "Slate", dot: "bg-[#475569] dark:bg-[#cbd5e1]", chip: "bg-[#475569]/12 text-[#1e293b] border-[#475569]/25 dark:bg-[#cbd5e1]/20 dark:text-[#e2e8f0] dark:border-[#cbd5e1]/40", bar: "bg-[#475569] dark:bg-[#cbd5e1]" }
};

export function parseEventTags(raw: unknown): string[] {
  const source: string[] = Array.isArray(raw)
    ? raw.filter((item): item is string => typeof item === "string")
    : typeof raw === "string"
      ? raw.split(",")
      : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of source) {
    const clean = item.trim().replace(/\s+/g, " ").slice(0, 24);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= 6) break;
  }
  return out;
}

export const TEAM_ICONS = ["dol-logo", "🏛️", "📦", "📋", "🧭", "⚡", "🗂️", "🛠️", "📅"] as const;

export function defaultTeamWorkspaceSettings(): TeamWorkspaceSettings {
  return {
    title: "Department of Logistics",
    tagline: "Shared tasks, calendar, and living operational notes across all DoL staff.",
    icon: "dol-logo",
    coverStyle: "maroon",
    pinnedAnnouncement: "",
    defaultTaskView: "list",
    quickLinks: [
      { id: "ql-items", label: "All items", href: "/staff/items" },
      { id: "ql-loans", label: "Loans", href: "/staff/loans" },
      { id: "ql-operations", label: "Print & Ops", href: "/staff/operations" },
      { id: "ql-assist", label: "Assist & cleanup", href: "/staff/assist" }
    ],
    visibleSections: ["members", "announcement", "quickLinks", "pages", "tasks", "calendar"]
  };
}

const SAFE_INTERNAL_PATH = /^\/(?!\/)/;
const SAFE_STAFF_PATH = /^\/staff(\/|$|\?)/;

export function parseTeamWorkspaceSettings(raw: unknown): TeamWorkspaceSettings {
  const defaults = defaultTeamWorkspaceSettings();
  if (!raw || typeof raw !== "object") return defaults;
  const obj = raw as Record<string, unknown>;
  const title = typeof obj.title === "string" && obj.title.trim() ? obj.title.trim().slice(0, 80) : defaults.title;
  const tagline = typeof obj.tagline === "string" ? obj.tagline.trim().slice(0, 180) : defaults.tagline;
  const icon = typeof obj.icon === "string" && obj.icon.trim() ? obj.icon.trim().slice(0, 8) : defaults.icon;
  const coverStyle = TEAM_COVER_STYLES.includes(obj.coverStyle as TeamCoverStyle)
    ? (obj.coverStyle as TeamCoverStyle)
    : defaults.coverStyle;
  const pinnedAnnouncement =
    typeof obj.pinnedAnnouncement === "string" ? obj.pinnedAnnouncement.trim().slice(0, 240) : "";
  const defaultTaskView = TEAM_TASK_VIEWS.includes(obj.defaultTaskView as TeamTaskView)
    ? (obj.defaultTaskView as TeamTaskView)
    : defaults.defaultTaskView;

  const quickLinks: TeamQuickLink[] = [];
  if (Array.isArray(obj.quickLinks)) {
    for (const item of obj.quickLinks) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const label = typeof rec.label === "string" ? rec.label.trim().slice(0, 48) : "";
      const href = typeof rec.href === "string" && SAFE_STAFF_PATH.test(rec.href.trim()) ? rec.href.trim().slice(0, 160) : "";
      if (label && href) {
        const id = typeof rec.id === "string" && rec.id.trim() ? rec.id.trim().slice(0, 32) : `ql-${quickLinks.length + 1}`;
        quickLinks.push({ id, label, href });
      }
      if (quickLinks.length >= 10) break;
    }
  }

  const visibleSections: TeamSectionId[] = [];
  if (Array.isArray(obj.visibleSections)) {
    for (const s of obj.visibleSections) {
      if (typeof s === "string" && (TEAM_SECTIONS as readonly string[]).includes(s) && !visibleSections.includes(s as TeamSectionId)) {
        visibleSections.push(s as TeamSectionId);
      }
    }
  }

  return {
    title,
    tagline,
    icon,
    coverStyle,
    pinnedAnnouncement,
    defaultTaskView,
    quickLinks: Array.isArray(obj.quickLinks) ? quickLinks : defaults.quickLinks,
    visibleSections: visibleSections.length ? visibleSections : defaults.visibleSections
  };
}

export function parseTeamBlocks(raw: unknown): TeamBlock[] {
  if (!Array.isArray(raw)) return [];
  const blocks: TeamBlock[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const type = (TEAM_BLOCK_TYPES as readonly string[]).includes(String(rec.type))
      ? (rec.type as TeamBlockType)
      : "paragraph";
    const id = typeof rec.id === "string" && rec.id.trim() ? rec.id.trim().slice(0, 48) : `blk-${blocks.length + 1}`;
    const text = typeof rec.text === "string" ? rec.text.slice(0, 2000) : "";
    const block: TeamBlock = { id, type, text };
    if (type === "todo") block.checked = Boolean(rec.checked);
    if (type === "link" && typeof rec.href === "string" && SAFE_INTERNAL_PATH.test(rec.href.trim())) {
      block.href = rec.href.trim().slice(0, 200);
    }
    blocks.push(block);
    if (blocks.length >= 200) break;
  }
  return blocks;
}
