import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { buildDiffRows } from "./diff";
import type { CompareResult, DiffRow, VersionEntry } from "./types";

const API = import.meta.env.VITE_API_URL || "/api";

type Props = {
  threadId: string;
};

function scriptLabel(path: string): string {
  const parts = path.split("/");
  return parts[parts.length - 1] || path;
}

function versionOptionLabel(v: VersionEntry, file: string): string {
  return v.versioned_names?.[file] ?? v.id;
}

export default function VersionPanel({ threadId }: Props) {
  const [versions, setVersions] = useState<VersionEntry[]>([]);
  const [file, setFile] = useState("");
  const [versionA, setVersionA] = useState("");
  const [versionB, setVersionB] = useState("");
  const [compare, setCompare] = useState<CompareResult | null>(null);
  const [diffRows, setDiffRows] = useState<DiffRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const loadVersions = useCallback(async () => {
    if (!threadId) return;
    setError("");
    const res = await fetch(`${API}/threads/${threadId}/versions`);
    if (!res.ok) {
      setVersions([]);
      setError("Could not load versions.");
      return;
    }
    const data = await res.json();
    setVersions(data.versions ?? []);
  }, [threadId]);

  useEffect(() => {
    loadVersions();
    const t = setInterval(loadVersions, 5000);
    return () => clearInterval(t);
  }, [loadVersions]);

  const allScripts = useMemo(() => {
    const files = new Set<string>();
    for (const v of versions) {
      for (const f of v.files) files.add(f);
    }
    return Array.from(files).sort((a, b) => a.localeCompare(b));
  }, [versions]);

  const versionsForFile = useMemo(() => {
    if (!file) return [];
    return versions
      .filter((v) => v.files.includes(file))
      .sort(
        (a, b) =>
          new Date(a.created_at).getTime() - new Date(b.created_at).getTime(),
      );
  }, [versions, file]);

  useEffect(() => {
    if (allScripts.length && !allScripts.includes(file)) {
      setFile(allScripts[0]);
    }
  }, [allScripts, file]);

  const lastFileRef = useRef<string | null>(null);

  useEffect(() => {
    if (!file) {
      setVersionA("");
      setVersionB("");
      setCompare(null);
      setDiffRows([]);
      lastFileRef.current = null;
      return;
    }
    if (versionsForFile.length === 0) {
      setVersionA("");
      setVersionB("");
      return;
    }

    const fileChanged = file !== lastFileRef.current;
    const needDefaults =
      !versionA || !versionsForFile.some((v) => v.id === versionA);
    if (fileChanged || needDefaults) {
      lastFileRef.current = file;
      setVersionA(versionsForFile[0].id);
      setVersionB(versionsForFile[versionsForFile.length - 1].id);
      setCompare(null);
      setDiffRows([]);
    }
  }, [file, versionsForFile, versionA]);

  const runCompare = useCallback(async () => {
    if (!threadId || !versionA || !versionB || !file) return;
    if (versionA === versionB) {
      setError("Select two different versions to compare.");
      setCompare(null);
      setDiffRows([]);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const q = new URLSearchParams({ a: versionA, b: versionB, file });
      const res = await fetch(
        `${API}/threads/${threadId}/versions/compare?${q}`,
      );
      if (!res.ok) throw new Error("Compare failed");
      const data: CompareResult = await res.json();
      setCompare(data);
      setDiffRows(buildDiffRows(data.left.content, data.right.content));
    } catch {
      setError("Could not load comparison.");
      setCompare(null);
      setDiffRows([]);
    } finally {
      setLoading(false);
    }
  }, [threadId, versionA, versionB, file]);

  const selectedA = versions.find((v) => v.id === versionA);
  const selectedB = versions.find((v) => v.id === versionB);

  return (
    <div className="versions-panel">
      <div className="versions-toolbar">
        <h2>Script versions</h2>
        <button type="button" onClick={loadVersions}>
          Refresh
        </button>
      </div>

      <div className="versions-layout">
        <aside className="versions-list">
          <h3>Scripts</h3>
          {allScripts.length === 0 ? (
            <p className="muted">No versions yet. Edit or generate scripts in Cursor.</p>
          ) : (
            <ul>
              {allScripts.map((scriptPath) => (
                <li key={scriptPath}>
                  <button
                    type="button"
                    className={
                      scriptPath === file ? "version-item active" : "version-item"
                    }
                    onClick={() => setFile(scriptPath)}
                  >
                    <strong>{scriptLabel(scriptPath)}</strong>
                    <span className="script-path">{scriptPath}</span>
                    <span className="file-count">
                      {
                        versions.filter((v) => v.files.includes(scriptPath))
                          .length
                      }{" "}
                      version(s)
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </aside>

        <section className="versions-compare">
          <div className="compare-controls">
            <label>
              Script file
              <select
                value={file}
                onChange={(e) => setFile(e.target.value)}
                disabled={allScripts.length === 0}
              >
                <option value="">Select script…</option>
                {allScripts.map((scriptPath) => (
                  <option key={scriptPath} value={scriptPath}>
                    {scriptLabel(scriptPath)} — {scriptPath}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Version A (older)
              <select
                value={versionA}
                onChange={(e) => setVersionA(e.target.value)}
                disabled={!file || versionsForFile.length === 0}
              >
                <option value="">Select…</option>
                {versionsForFile.map((v) => (
                  <option key={v.id} value={v.id}>
                    {versionOptionLabel(v, file)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Version B (newer)
              <select
                value={versionB}
                onChange={(e) => setVersionB(e.target.value)}
                disabled={!file || versionsForFile.length === 0}
              >
                <option value="">Select…</option>
                {versionsForFile.map((v) => (
                  <option key={v.id} value={v.id}>
                    {versionOptionLabel(v, file)}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              onClick={runCompare}
              disabled={loading || !file || !versionA || !versionB}
            >
              {loading ? "Comparing…" : "Compare"}
            </button>
          </div>

          {file && versionsForFile.length > 0 && (
            <p className="muted version-hint">
              {versionsForFile.length} snapshot(s) for{" "}
              <strong>{scriptLabel(file)}</strong>
            </p>
          )}

          {error && <p className="error">{error}</p>}

          {compare && versionA !== versionB && (
            <>
              <div className="compare-header">
                <span>{versionOptionLabel(selectedA!, file)} ← older</span>
                <span>{file}</span>
                <span>newer → {versionOptionLabel(selectedB!, file)}</span>
              </div>
              <div className="diff-legend-bar">
                <span className="diff-legend-item same">Unchanged</span>
                <span className="diff-legend-item diff">Changed</span>
                <span className="diff-legend-item left-only">Deleted (older)</span>
                <span className="diff-legend-item right-only">Added (newer)</span>
              </div>
              <DiffCompareView
                rows={diffRows}
                olderLabel={versionOptionLabel(selectedA!, file)}
                newerLabel={versionOptionLabel(selectedB!, file)}
              />
            </>
          )}
        </section>
      </div>
    </div>
  );
}

type DiffCompareProps = {
  rows: DiffRow[];
  olderLabel: string;
  newerLabel: string;
};

function DiffCompareView({ rows, olderLabel, newerLabel }: DiffCompareProps) {
  return (
    <div className="diff-scroll">
      <div className="diff-header-row">
        <div className="diff-pane-title">Older — {olderLabel}</div>
        <div className="diff-pane-title">Newer — {newerLabel}</div>
      </div>
      {rows.map((row, i) => (
        <div className="diff-row" key={i}>
          <DiffCell side="left" row={row} />
          <DiffCell side="right" row={row} />
        </div>
      ))}
    </div>
  );
}

function DiffCell({ side, row }: { side: "left" | "right"; row: DiffRow }) {
  const text = side === "left" ? row.left : row.right;
  const num = side === "left" ? row.leftNum : row.rightNum;
  const isEmpty = text === undefined;

  let rowClass = row.type;
  if (isEmpty) {
    if (row.type === "left-only") rowClass = "empty-pad left-gap";
    else if (row.type === "right-only") rowClass = "empty-pad right-gap";
    else rowClass = "empty-pad";
  }

  return (
    <div className={`diff-cell ${rowClass}`}>
      <span className="ln">{num ?? ""}</span>
      <code>{isEmpty ? "" : text}</code>
    </div>
  );
}

