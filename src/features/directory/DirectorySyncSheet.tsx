import * as React from "react";
import { AlertTriangle, Upload } from "lucide-react";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Card } from "../../components/ui/card";
import { Textarea } from "../../components/ui/input";
import { Sheet } from "../../components/ui/sheet";
import { api, failure, plural, toast } from "../../ui";

type SyncPreview = {
  totalIncoming: number;
  unchangedCount: number;
  add: Array<{ name: string; department: string; position: string | null; officer: boolean; hasStudentId: boolean }>;
  update: Array<{ id: string; name: string; department: string; fields: string[] }>;
  deactivate: Array<{ id: string; name: string; department: string; hasId: boolean; hasActiveAccount: boolean }>;
  flaggedAccounts: Array<{ personId: string; personName: string; accountId: string; username: string; role: string }>;
};

export function DirectorySyncSheet({
  open,
  onOpenChange,
  onSynced
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSynced: () => Promise<void>;
}) {
  const [raw, setRaw] = React.useState("");
  const [preview, setPreview] = React.useState<SyncPreview | null>(null);
  const [checking, setChecking] = React.useState(false);
  const [applying, setApplying] = React.useState(false);
  const [error, setError] = React.useState("");

  async function runPreview() {
    if (!raw.trim()) {
      setError("Choose a roster file or paste roster data first.");
      return;
    }
    setChecking(true);
    setError("");
    try {
      const diff = await api<SyncPreview>("/api/staff/admin/directory/sync/preview", {
        method: "POST",
        body: JSON.stringify({ raw: raw.trim() })
      });
      setPreview(diff);
    } catch (err) {
      setError(failure(err));
    } finally {
      setChecking(false);
    }
  }

  async function applySync(e: React.FormEvent) {
    e.preventDefault();
    if (!raw.trim() || !preview) return;
    setApplying(true);
    setError("");
    try {
      const res = await api<{ added: number; updated: number; deactivated: number; idsRemoved: number }>(
        "/api/staff/admin/directory/sync/apply",
        { method: "POST", body: JSON.stringify({ raw: raw.trim() }) }
      );
      toast(`Directory synced: ${res.added} added, ${res.updated} updated, ${res.deactivated} deactivated.`);
      onOpenChange(false);
      await onSynced();
    } catch (err) {
      setError(failure(err));
    } finally {
      setApplying(false);
    }
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange} kicker="Owner · Staff Directory" title="Sync USC 2627 Roster">
      <form onSubmit={(e) => void applySync(e)} className="grid gap-4">
        <p className="text-xs text-muted">
          Upload the exported roster JSON/CSV or paste rows from the USC 2627 Official sheet. Members not in the list are
          deactivated and their stored ID scans are removed.
        </p>

        <div className="grid gap-1.5">
          <label htmlFor="sync-file-input" className="text-xs font-medium text-ink">
            Roster file (JSON or CSV)
          </label>
          <input
            id="sync-file-input"
            type="file"
            accept=".json,.csv,.tsv,application/json,text/csv"
            className="text-xs text-muted file:mr-3 file:rounded-lg file:border file:border-border-strong file:bg-surface file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-ink"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              setRaw(await file.text());
              setPreview(null);
            }}
          />
        </div>

        <div className="grid gap-1.5">
          <label htmlFor="sync-raw-text" className="text-xs font-medium text-ink">
            Or paste roster JSON / sheet rows
          </label>
          <Textarea
            id="sync-raw-text"
            rows={5}
            value={raw}
            onChange={(e) => {
              setRaw(e.target.value);
              setPreview(null);
            }}
            placeholder="Paste JSON or tab/comma-separated rows from the Official tab…"
          />
        </div>

        {error ? (
          <p role="alert" className="rounded-lg border border-bad/30 bg-bad-tint px-3 py-2 text-xs text-bad">
            {error}
          </p>
        ) : null}

        {preview ? (
          <Card className="p-3.5 space-y-2.5">
            <p className="text-xs text-ink">
              <strong>{preview.totalIncoming}</strong> entries in roster · <strong>{preview.unchangedCount}</strong> unchanged
            </p>
            <div className="flex flex-wrap gap-1.5">
              <Badge variant="ok">+{preview.add.length} Add</Badge>
              <Badge variant="brand">{preview.update.length} Update</Badge>
              <Badge variant="warn">{preview.deactivate.length} Deactivate &amp; clear ID</Badge>
            </div>
            {preview.flaggedAccounts.length ? (
              <div className="flex items-start gap-2 rounded-lg border border-warn/30 bg-warn-tint px-3 py-2 text-xs text-warn">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <p className="font-semibold">
                    {plural(preview.flaggedAccounts.length, "active sign-in")} belong to people not in this roster:
                  </p>
                  <ul className="mt-1 list-disc pl-4">
                    {preview.flaggedAccounts.map((a) => (
                      <li key={a.accountId}>
                        {a.personName} (<span className="font-mono">{a.username}</span>)
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            ) : null}
          </Card>
        ) : null}

        <div className="flex justify-end gap-2 pt-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={() => void runPreview()} disabled={checking}>
            <Upload className="h-3.5 w-3.5" />
            {checking ? "Checking…" : "Preview diff"}
          </Button>
          {preview ? (
            <Button type="submit" variant="primary" disabled={applying}>
              {applying ? "Syncing…" : "Apply sync"}
            </Button>
          ) : null}
        </div>
      </form>
    </Sheet>
  );
}
