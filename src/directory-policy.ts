// The USC Staff Directory's fixed vocabulary, shared by the Worker (validation) and the browser (labels, import preflight).

/** USC offices and departments in the council's own order, by the codes the official ID archive uses. */
export const DEPARTMENTS = {
  OfP: "Office of the President",
  OVP: "Office of the Vice President",
  SEC: "Office of the Secretary-General",
  DoF: "Department of Finance",
  DEM: "Department of Events Management",
  DoL: "Department of Logistics",
  DCES: "Department of Community Extension Services",
  DPC: "Department of Public Communications",
  DHR: "Department of Human Resources",
  DBR: "Department of Business Relations"
} as const;
export type DepartmentCode = keyof typeof DEPARTMENTS;
export const DEPARTMENT_CODES = Object.keys(DEPARTMENTS) as DepartmentCode[];

const BY_UPPER = new Map(DEPARTMENT_CODES.map((code) => [code.toUpperCase(), code]));
/** A department code however the archive capitalised it ("DOL", "dol", "DoL"), or null when it is not one of ours. */
export const departmentCode = (value: string): DepartmentCode | null => BY_UPPER.get(value.trim().toUpperCase()) ?? null;

/**
 * The identity part of a scan's file name, reduced to what cannot vary by typing: accents and case dropped, and every run of
 * spaces, underscores, dots or dashes made one space ("Dela_Cruz", "dela cruz" and "DELA-CRUZ" are the same person).
 */
export const normalizeIdentity = (raw: string): string =>
  raw.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * How a person is recognised in an imported archive: normalised identity and department, never the surname alone. Spaces
 * do not count, so DelaCruz, Dela_Cruz and "Dela Cruz" are one person (a file named without the space once made a
 * second entry for someone already in the directory).
 */
export const sourceKey = (identity: string, department: DepartmentCode): string => `${normalizeIdentity(identity).replace(/ /g, "")}|${department}`;

const HEADER_ALIASES: Record<string, DepartmentCode> = {
  "office of the president": "OfP",
  "office of the vice president": "OVP",
  "office of the secretariat": "SEC",
  "office of the secretary-general": "SEC",
  "office of the secretary general": "SEC",
  "department of finance": "DoF",
  "department of events management": "DEM",
  "department of logistics": "DoL",
  "department of community extension services": "DCES",
  "department of public communications": "DPC",
  "department of human resources": "DHR",
  "department of business relations": "DBR"
};

/** Maps a department code or full section title (including "Office of the Secretariat") to its canonical code. */
export function mapDepartmentHeader(raw: string): DepartmentCode | null {
  const direct = departmentCode(raw);
  if (direct) return direct;
  return HEADER_ALIASES[raw.trim().toLowerCase().replace(/\s+/g, " ")] ?? null;
}

export type RosterEntry = {
  name: string;
  department: DepartmentCode;
  position: string | null;
  officer: boolean;
  studentId: string | null;
};

/** Converts `"Last, First Middle"` to `"First Middle Last"`, collapsing extra whitespace. */
export function formatRosterName(raw: string): string {
  const cleaned = raw.trim().replace(/\s+/g, " ");
  const comma = cleaned.indexOf(",");
  if (comma > 0) {
    const last = cleaned.slice(0, comma).trim();
    const first = cleaned.slice(comma + 1).trim();
    return first ? `${first} ${last}` : last;
  }
  return cleaned;
}

const cleanStudentId = (raw: unknown): string | null => {
  if (typeof raw !== "string" && typeof raw !== "number") return null;
  const digits = String(raw).trim().replace(/\s+/g, "");
  return /^\d{8}$/.test(digits) ? digits : null;
};

function splitCsvLine(line: string, delimiter: string): string[] {
  const out: string[] = [];
  let current = "";
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!;
    if (ch === '"') {
      if (quoted && line[i + 1] === '"') { current += '"'; i += 1; }
      else quoted = !quoted;
    } else if (ch === delimiter && !quoted) {
      out.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  out.push(current.trim());
  return out;
}

/**
 * Parses a USC Directory roster from JSON (`{ entries: [...] }` or `[...]`) or CSV/TSV (either flat columns
 * or the Google Sheets `Official` section-grouped format), deduplicating `Core` officers into their home department.
 */
export function parseDirectoryRoster(rawInput: unknown): RosterEntry[] {
  const byName = new Map<string, RosterEntry>();
  const coreFallback = new Map<string, { position: string | null; studentId: string | null }>();

  const addEntry = (entry: { name: string; department: DepartmentCode; position: string | null; officer: boolean; studentId: string | null }) => {
    const name = formatRosterName(entry.name);
    if (!name) return;
    const key = normalizeIdentity(name);
    const prev = byName.get(key);
    const core = coreFallback.get(key);
    byName.set(key, {
      name,
      department: entry.department,
      position: entry.position || prev?.position || core?.position || null,
      officer: entry.officer || prev?.officer || Boolean(core),
      studentId: entry.studentId || prev?.studentId || core?.studentId || null
    });
  };

  if (typeof rawInput === "object" && rawInput !== null) {
    const list = Array.isArray(rawInput) ? rawInput : (rawInput as { entries?: unknown }).entries;
    if (!Array.isArray(list)) return [];
    for (const item of list) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const name = typeof rec.name === "string" ? rec.name : typeof rec.fullName === "string" ? rec.fullName : "";
      const dept = typeof rec.department === "string" ? mapDepartmentHeader(rec.department) : null;
      if (!name.trim() || !dept) continue;
      const pos = typeof rec.position === "string" && rec.position.trim() ? rec.position.trim().slice(0, 80) : null;
      const officer = rec.officer === true || /^(President|Vice President|Secretary-General|Director\b)/i.test(pos ?? "");
      addEntry({ name, department: dept, position: pos, officer, studentId: cleanStudentId(rec.studentId) });
    }
    return [...byName.values()];
  }

  if (typeof rawInput !== "string") return [];
  const text = rawInput.trim();
  if (!text) return [];
  if (text.startsWith("{") || text.startsWith("[")) {
    try { return parseDirectoryRoster(JSON.parse(text)); } catch { return []; }
  }

  const lines = text.split(/\r?\n/).filter((line) => line.trim());
  const delimiter = lines.some((line) => line.includes("\t")) ? "\t" : ",";
  let section: DepartmentCode | "CORE" | null = null;
  let flatCols: { name: number; dept: number; pos: number; sid: number; officer: number } | null = null;

  for (const line of lines) {
    const cols = splitCsvLine(line, delimiter);
    const nonEmpty = cols.filter(Boolean);
    if (nonEmpty.length === 1) {
      const title = nonEmpty[0]!;
      if (/^core$/i.test(title)) { section = "CORE"; continue; }
      const dept = mapDepartmentHeader(title);
      if (dept) { section = dept; flatCols = null; continue; }
    }
    const lower = cols.map((c) => c.toLowerCase());
    if (lower.includes("full name") || lower.includes("name")) {
      const nameIdx = lower.findIndex((c) => c === "full name" || c === "name");
      const deptIdx = lower.findIndex((c) => c === "department" || c === "dept");
      const posIdx = lower.findIndex((c) => c === "position" || c === "role");
      const sidIdx = lower.findIndex((c) => c === "student number" || c === "student id" || c === "studentid");
      const offIdx = lower.findIndex((c) => c === "officer");
      if (!section && nameIdx >= 0 && deptIdx >= 0) {
        flatCols = { name: nameIdx, dept: deptIdx, pos: posIdx, sid: sidIdx, officer: offIdx };
      }
      continue;
    }
    if (flatCols) {
      const name = cols[flatCols.name] ?? "";
      const dept = mapDepartmentHeader(cols[flatCols.dept] ?? "");
      if (!name || !dept) continue;
      const pos = (flatCols.pos >= 0 ? cols[flatCols.pos] : "")?.trim() || null;
      const sid = flatCols.sid >= 0 ? cleanStudentId(cols[flatCols.sid]) : null;
      const offVal = flatCols.officer >= 0 ? (cols[flatCols.officer] ?? "").toLowerCase() : "";
      const officer = offVal === "1" || offVal === "true" || offVal === "yes" || /^(President|Vice President|Secretary-General|Director\b)/i.test(pos ?? "");
      addEntry({ name, department: dept, position: pos, officer, studentId: sid });
      continue;
    }
    if (!section) continue;
    const pos = (cols[1] ?? "").trim() || null;
    const name = (cols[2] ?? "").trim();
    if (!name) continue;
    const sid = cleanStudentId(cols[6]);
    const officer = section === "CORE" || /^(President|Vice President|Secretary-General|Director\b)/i.test(pos ?? "");
    if (section === "CORE") {
      coreFallback.set(normalizeIdentity(formatRosterName(name)), { position: pos, studentId: sid });
    } else {
      addEntry({ name, department: section, position: pos, officer, studentId: sid });
    }
  }
  return [...byName.values()];
}
