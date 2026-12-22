// Shared pure policy for the customizable Personal Homespace (zero DOM, D1, or Node imports).

export const HOMESPACE_WIDGETS = [
  { id: "attention", label: "Needs attention", description: "Live queue of items, loans, and checks waiting on staff." },
  { id: "team_tasks", label: "Team tasks", description: "Shared DoL tasks assigned to you and the team." },
  { id: "team_calendar", label: "Team schedule", description: "Upcoming team events, task due dates, and loan returns." },
  { id: "team_pages", label: "Pinned team pages", description: "Shared Team workspace notes pinned for quick access." },
  { id: "quick_actions", label: "Quick shortcuts", description: "One-tap jumps to your most-used workspaces." },
  { id: "my_id", label: "My USC ID", description: "Your linked USC profile and instant 3D ID card." },
  { id: "assist", label: "Assist & cleanup", description: "Consolidation suggestions across Catalog, Loans, and Printing." },
  { id: "resumable", label: "Continue work", description: "Open place checks you can resume." },
  { id: "insights", label: "Insights", description: "Patterns from the Hub's records." }
] as const;

export type HomespaceWidgetId = typeof HOMESPACE_WIDGETS[number]["id"];
export const HOMESPACE_LAYOUTS = ["balanced", "focus", "dense"] as const;
export type HomespaceLayout = typeof HOMESPACE_LAYOUTS[number];
export const HOMESPACE_DENSITIES = ["comfortable", "compact"] as const;
export type HomespaceDensity = typeof HOMESPACE_DENSITIES[number];
export const HOMESPACE_MOODS = ["classic", "paper", "minimal", "forest"] as const;
export type HomespaceMood = typeof HOMESPACE_MOODS[number];

export const HOMESPACE_LAYOUT_META: Record<HomespaceLayout, { label: string; hint: string }> = {
  balanced: { label: "Balanced", hint: "Multi-column grid" },
  focus: { label: "Focus", hint: "Single column" },
  dense: { label: "Dense", hint: "Compact 5-up grid" }
};
export const HOMESPACE_DENSITY_META: Record<HomespaceDensity, { label: string; hint: string }> = {
  comfortable: { label: "Comfortable", hint: "Airy spacing" },
  compact: { label: "Compact", hint: "Tighter rows" }
};
export const HOMESPACE_THEME_META: Record<HomespaceMood, { label: string; hint: string }> = {
  classic: { label: "Classic", hint: "Warm paper & maroon" },
  paper: { label: "Paper", hint: "Soft tinted header" },
  minimal: { label: "Minimal", hint: "Borderless clean" },
  forest: { label: "Forest", hint: "Calm sage tint" }
};

export const QUICK_SHORTCUTS = [
  { id: "items", label: "All items", href: "/staff/items" },
  { id: "loans", label: "Loans", href: "/staff/loans" },
  { id: "team", label: "Team workspace", href: "/staff/team" },
  { id: "stock", label: "Low stock", href: "/staff/stock" },
  { id: "self-service", label: "Self-Service", href: "/staff/self-service" },
  { id: "operations", label: "Print & Ops", href: "/staff/operations" },
  { id: "assist", label: "Assist", href: "/staff/assist" },
  { id: "locations", label: "Locations", href: "/staff/locations" }
] as const;

export type HomespacePrefs = {
  layout: HomespaceLayout;
  density: HomespaceDensity;
  mood: HomespaceMood;
  greetingNote: string;
  widgets: Array<{ id: HomespaceWidgetId; visible: boolean }>;
  shortcuts: string[];
};

const VALID_WIDGET_IDS = new Set<string>(HOMESPACE_WIDGETS.map((w) => w.id));
const VALID_SHORTCUT_IDS = new Set<string>(QUICK_SHORTCUTS.map((s) => s.id));

export function defaultHomespacePrefs(): HomespacePrefs {
  return {
    layout: "balanced",
    density: "comfortable",
    mood: "classic",
    greetingNote: "",
    widgets: [
      { id: "quick_actions", visible: true },
      { id: "attention", visible: true },
      { id: "team_tasks", visible: true },
      { id: "team_calendar", visible: true },
      { id: "team_pages", visible: true },
      { id: "my_id", visible: true },
      { id: "assist", visible: true },
      { id: "resumable", visible: true },
      { id: "insights", visible: false }
    ],
    shortcuts: ["items", "loans", "team", "assist"]
  };
}

export function parseHomespacePrefs(raw: unknown): HomespacePrefs {
  const defaults = defaultHomespacePrefs();
  if (!raw || typeof raw !== "object") return defaults;
  const obj = raw as Record<string, unknown>;
  const layout = HOMESPACE_LAYOUTS.includes(obj.layout as HomespaceLayout) ? (obj.layout as HomespaceLayout) : defaults.layout;
  const density = HOMESPACE_DENSITIES.includes(obj.density as HomespaceDensity) ? (obj.density as HomespaceDensity) : defaults.density;
  const mood = HOMESPACE_MOODS.includes(obj.mood as HomespaceMood) ? (obj.mood as HomespaceMood) : defaults.mood;
  const greetingNote = typeof obj.greetingNote === "string" ? obj.greetingNote.trim().slice(0, 80) : "";

  const seen = new Set<HomespaceWidgetId>();
  const widgets: HomespacePrefs["widgets"] = [];
  if (Array.isArray(obj.widgets)) {
    for (const item of obj.widgets) {
      if (!item || typeof item !== "object") continue;
      const id = (item as { id?: unknown }).id;
      const visible = (item as { visible?: unknown }).visible;
      if (typeof id === "string" && VALID_WIDGET_IDS.has(id) && !seen.has(id as HomespaceWidgetId)) {
        seen.add(id as HomespaceWidgetId);
        widgets.push({ id: id as HomespaceWidgetId, visible: visible !== false });
      }
    }
  }
  for (const w of defaults.widgets) {
    if (!seen.has(w.id)) widgets.push({ ...w });
  }

  const shortcuts: string[] = [];
  if (Array.isArray(obj.shortcuts)) {
    for (const s of obj.shortcuts) {
      if (typeof s === "string" && VALID_SHORTCUT_IDS.has(s) && !shortcuts.includes(s)) shortcuts.push(s);
      if (shortcuts.length >= 8) break;
    }
  }

  return {
    layout,
    density,
    mood,
    greetingNote,
    widgets,
    shortcuts: shortcuts.length ? shortcuts : defaults.shortcuts
  };
}
