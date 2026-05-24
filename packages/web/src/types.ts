export type GraphNode = {
  id: string;
  label?: string;
  node_type?: string;
  kind?: string;
  full_content?: string;
  source?: string;
  file_rel?: string;
  version_id?: string;
  is_base?: boolean;
  library_name?: string;
  library_version?: string;
  source_content?: string;
};

export type GraphLink = {
  source: string | GraphNode;
  target: string | GraphNode;
  relation?: string;
};

export type GraphData = {
  nodes: GraphNode[];
  links: GraphLink[];
  graph?: { thread_id?: string; title?: string };
  summary?: Record<string, number>;
};

export type VersionEntry = {
  id: string;
  created_at: string;
  generation_id?: string;
  source?: string;
  files: string[];
  versioned_names?: Record<string, string>;
};

export type CompareResult = {
  file: string;
  left: { version_id: string; content: string };
  right: { version_id: string; content: string };
};

export type DiffRow = {
  type: "same" | "diff" | "left-only" | "right-only";
  left?: string;
  right?: string;
  leftNum?: number;
  rightNum?: number;
};

const SHELL_EXT = new Set(["sh", "bash", "zsh"]);
const TS_EXT = new Set(["ts", "tsx", "js", "jsx", "mjs", "cjs", "vue", "svelte"]);
const PY_EXT = new Set(["py"]);
const NODE_MANIFEST = new Set(["package.json", "package-lock.json"]);

type FileKind = "python" | "shell" | "tsx" | "node_module";

function fileKindFromRel(fileRel: string): FileKind | null {
  const name = fileRel.split("/").pop()?.toLowerCase() ?? "";
  if (NODE_MANIFEST.has(name)) return "node_module";
  const dot = name.lastIndexOf(".");
  const ext = dot >= 0 ? name.slice(dot + 1) : "";
  if (PY_EXT.has(ext)) return "python";
  if (SHELL_EXT.has(ext)) return "shell";
  if (TS_EXT.has(ext)) return "tsx";
  return null;
}

/** Resolve display type from node_type + file path (for script/library colors). */
export function getNodeDisplayType(node: GraphNode): string {
  const t = node.node_type ?? "semantic";
  const rel = node.file_rel ?? "";

  if (t === "library") {
    const manifest = rel.split("/").pop()?.toLowerCase() ?? "";
    return manifest === "package.json" ? "library_node" : "library_python";
  }

  if (t === "manifest_version") return "node_module_version";

  if (t === "script" || t === "script_version") {
    const kind = rel ? fileKindFromRel(rel) : null;
    const versioned = t === "script_version";
    if (kind === "python") {
      return versioned ? "script_version_python" : "script_python";
    }
    if (kind === "shell") {
      return versioned ? "script_version_shell" : "script_shell";
    }
    if (kind === "tsx") {
      return versioned ? "script_version_tsx" : "script_tsx";
    }
    if (kind === "node_module") {
      return versioned ? "node_module_version" : "node_module";
    }
    return t;
  }

  return t;
}

/** Distinct colors per graph node type (shown in graph + legend). */
export const NODE_COLORS: Record<string, string> = {
  thread: "#4f46e5",
  turn: "#7c3aed",
  prompt_hub: "#1d4ed8",
  prompt: "#2563eb",
  response: "#0891b2",
  script_hub: "#b45309",
  script_python: "#16a34a",
  script_version_python: "#4ade80",
  script_shell: "#c2410c",
  script_version_shell: "#fb923c",
  script_tsx: "#2563eb",
  script_version_tsx: "#60a5fa",
  node_module: "#ca8a04",
  node_module_version: "#facc15",
  library_python: "#9333ea",
  library_node: "#d946ef",
  script: "#ca8a04",
  script_version: "#facc15",
  manifest_version: "#f97316",
  library: "#84cc16",
  file: "#d97706",
  code: "#059669",
  decision: "#db2777",
  constraint: "#dc2626",
  enhancement: "#a855f7",
  accepted_change: "#15803d",
  rejected_change: "#ea580c",
  issue: "#991b1b",
  improvement: "#0d9488",
  semantic: "#64748b",
};

export const NODE_TYPE_LABELS: Record<string, string> = {
  thread: "Thread (main)",
  turn: "Conversation turn",
  prompt_hub: "Prompt (center hub)",
  prompt: "User prompt",
  response: "Assistant response",
  script_hub: "Script (center hub)",
  script_python: "Python script",
  script_version_python: "Python script version",
  script_shell: "Shell script",
  script_version_shell: "Shell script version",
  script_tsx: "TypeScript / TSX / JS",
  script_version_tsx: "TypeScript / TSX version",
  node_module: "Node module (package.json)",
  node_module_version: "Node module version",
  library_python: "Python library",
  library_node: "Node / npm package",
  script: "Script file name",
  script_version: "Script version",
  manifest_version: "Package manifest version",
  library: "Library dependency",
  file: "Uploaded file",
  code: "Code change",
  decision: "Decision",
  constraint: "Constraint",
  enhancement: "Enhancement request",
  accepted_change: "Accepted change",
  rejected_change: "Rejected change",
  issue: "Known issue",
  improvement: "Future improvement",
  semantic: "Inferred (semantic)",
};

/** Legend order (conversation + script/file kinds). */
export const LEGEND_TYPE_ORDER = [
  "thread",
  "turn",
  "prompt_hub",
  "prompt",
  "response",
  "script_hub",
  "script_python",
  "script_version_python",
  "script_shell",
  "script_version_shell",
  "script_tsx",
  "script_version_tsx",
  "node_module",
  "node_module_version",
  "library_python",
  "library_node",
  "file",
  "code",
  "decision",
  "constraint",
  "enhancement",
  "accepted_change",
  "rejected_change",
  "issue",
  "improvement",
  "semantic",
];

export function getNodeColor(node: GraphNode): string {
  return NODE_COLORS[getNodeDisplayType(node)] ?? NODE_COLORS.semantic;
}
