import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
const ForceGraph2D = lazy(() => import("react-force-graph-2d"));
import GraphLegend from "./GraphLegend";
import VersionPanel from "./VersionPanel";
import type { GraphData, GraphLink, GraphNode } from "./types";
import {
  buildPromptHubGraph,
  buildScriptHubGraph,
  getNodeColor,
  getNodeRadius,
  paintNode,
  resolveGraphNode,
} from "./graphRender";
import { enrichPromptHistoryChains } from "./promptHistory";
import { LEGEND_TYPE_ORDER, NODE_COLORS } from "./types";

const LINK_COLORS: Record<string, string> = {
  has_turn: "#a78bfa",
  contains: "#c4b5fd",
  prompted: "#38bdf8",
  responded_with: "#22d3ee",
  has_prompt_history: "#60a5fa",
  has_prompt: "#3b82f6",
  next_prompt: "#2563eb",
  next_turn: "#a78bfa",
  has_script: "#fbbf24",
  has_version: "#f59e0b",
  next_version: "#f59e0b",
  introduced: "#fcd34d",
  declares: "#a3e635",
  snapshot_of: "#94a3b8",
  relates_to: "#94a3b8",
  filtered_layout: "#334155",
};

function linkRelation(link: GraphLink): string {
  return (link as GraphLink & { relation?: string }).relation ?? "";
}

function linkColor(link: GraphLink): string {
  const rel = linkRelation(link);
  return LINK_COLORS[rel] ?? "#64748b";
}

function linkWidth(link: GraphLink): number {
  const rel = linkRelation(link);
  if (rel === "has_turn" || rel === "contains") return 2.5;
  if (rel === "prompted" || rel === "responded_with") return 2;
  if (
    rel === "has_prompt_history" ||
    rel === "has_prompt" ||
    rel === "next_prompt" ||
    rel === "next_turn"
  ) {
    return 2.5;
  }
  if (
    rel === "has_script" ||
    rel === "has_version" ||
    rel === "next_version" ||
    rel === "introduced"
  ) {
    return 2.5;
  }
  if (rel === "declares") return 1.5;
  return 1.5;
}

const API = import.meta.env.VITE_API_URL || "/api";

/** Maps filter dropdown values to captured event `kind` strings. */
const KIND_ALIASES: Record<string, string[]> = {
  prompt: ["user_prompt"],
  response: ["assistant_response"],
  file: ["file_uploaded"],
  code: ["code_generated"],
  enhancement: ["enhancement_request"],
};

/** Hidden from Graph filter dropdown only (still in All types + legend). */
const GRAPH_FILTER_DROPDOWN_EXCLUDED = new Set([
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
  "decision",
  "constraint",
  "enhancement",
  "issue",
  "improvement",
  "semantic",
]);

const graphFilterDropdownOptions = Object.keys(NODE_COLORS).filter(
  (key) => !GRAPH_FILTER_DROPDOWN_EXCLUDED.has(key),
);

function linkEndpointId(endpoint: string | GraphNode): string {
  return typeof endpoint === "string" ? endpoint : endpoint.id;
}

type ForceGraphHandle = {
  zoomToFit?: (durationMs?: number, padding?: number) => void;
  d3ReheatSimulation?: () => void;
  graphData?: () => {
    nodes: Array<{
      id?: string;
      x?: number;
      y?: number;
      fx?: number;
      fy?: number;
    }>;
  };
};

function graphLinkKey(link: GraphLink): string {
  return `${linkEndpointId(link.source)}|${linkEndpointId(link.target)}|${linkRelation(link)}`;
}

function releasePinnedNodes(fg: ForceGraphHandle | null) {
  fg?.graphData?.()?.nodes?.forEach((node) => {
    node.fx = undefined;
    node.fy = undefined;
  });
}

const BRANCH_CHAIN_RELATIONS = new Set([
  "has_prompt",
  "next_prompt",
  "has_prompt_history",
  "has_script",
  "has_version",
  "next_version",
  "prompted",
  "responded_with",
  "has_turn",
  "next_turn",
  "declares",
  "introduced",
  "snapshot_of",
]);

/** Sewing-thread edges only — never through the thread hub. */
function isBranchTraversalEdge(link: GraphLink, threadId: string): boolean {
  const rel = linkRelation(link);
  const src = linkEndpointId(link.source);
  const tgt = linkEndpointId(link.target);
  if (src === threadId || tgt === threadId) return false;
  if (BRANCH_CHAIN_RELATIONS.has(rel)) return true;
  return rel === "contains";
}

function collectBranchNodeIds(
  startId: string,
  data: GraphData,
  threadId: string,
): Set<string> {
  const ids = new Set<string>([startId]);
  const queue = [startId];
  const byNode = new Map<string, GraphLink[]>();

  for (const link of data.links) {
    if (!isBranchTraversalEdge(link, threadId)) continue;
    const src = linkEndpointId(link.source);
    const tgt = linkEndpointId(link.target);
    if (!byNode.has(src)) byNode.set(src, []);
    if (!byNode.has(tgt)) byNode.set(tgt, []);
    byNode.get(src)!.push(link);
    byNode.get(tgt)!.push(link);
  }

  while (queue.length > 0) {
    const id = queue.shift()!;
    for (const link of byNode.get(id) ?? []) {
      const next =
        linkEndpointId(link.source) === id
          ? linkEndpointId(link.target)
          : linkEndpointId(link.source);
      if (ids.has(next)) continue;
      ids.add(next);
      queue.push(next);
    }
  }

  return ids;
}

function collectBranchSimNodes(
  dragged: SimNode,
  data: GraphData,
  threadId: string,
  liveGraph: GraphData,
): Set<SimNode> {
  const branchIds = collectBranchNodeIds(dragged.id, data, threadId);
  const branchNodes = new Set<SimNode>();
  branchNodes.add(dragged);

  for (const node of liveGraph.nodes as SimNode[]) {
    if (node.id && branchIds.has(node.id)) branchNodes.add(node);
  }

  for (const link of liveGraph.links) {
    const src = link.source;
    const tgt = link.target;
    const srcNode = typeof src === "object" ? (src as SimNode) : null;
    const tgtNode = typeof tgt === "object" ? (tgt as SimNode) : null;
    if (srcNode?.id && branchIds.has(srcNode.id)) branchNodes.add(srcNode);
    if (tgtNode?.id && branchIds.has(tgtNode.id)) branchNodes.add(tgtNode);
  }

  return branchNodes;
}

/** Rigid-group drag: update x/y (link paint) and fx/fy (simulation pin). */
function translateBranchNodes(
  dragged: SimNode,
  branchNodes: Set<SimNode>,
  translate: { x: number; y: number },
) {
  for (const node of branchNodes) {
    if (node === dragged) continue;
    const nx = (node.x ?? 0) + translate.x;
    const ny = (node.y ?? 0) + translate.y;
    node.x = nx;
    node.y = ny;
    node.fx = nx;
    node.fy = ny;
    node.vx = 0;
    node.vy = 0;
  }
}

type SimNode = GraphNode & {
  x?: number;
  y?: number;
  fx?: number;
  fy?: number;
  vx?: number;
  vy?: number;
  __initialDragPos?: { x: number; y: number };
};

type DragBranchState = {
  branchNodes: Set<SimNode>;
};

function nodeMatchesFilter(node: GraphNode, filter: string): boolean {
  if (node.node_type === filter || node.kind === filter) return true;
  const aliases = KIND_ALIASES[filter];
  return Boolean(aliases && node.kind && aliases.includes(node.kind));
}

/** Include turn/thread (or contains parent) so filtered view matches All Types layout. */
function expandFilteredNodeIds(graph: GraphData, filter: string, seedIds: Set<string>): Set<string> {
  const ids = new Set(seedIds);

  if (filter === "prompt") {
    for (const l of graph.links) {
      const rel = linkRelation(l);
      const src = linkEndpointId(l.source);
      const tgt = linkEndpointId(l.target);
      if (rel === "prompted" && ids.has(tgt)) ids.add(src);
    }
    for (const l of graph.links) {
      const rel = linkRelation(l);
      const src = linkEndpointId(l.source);
      const tgt = linkEndpointId(l.target);
      if (rel === "has_turn" && ids.has(tgt)) ids.add(src);
    }
    return ids;
  }

  if (filter === "response") {
    for (const l of graph.links) {
      const rel = linkRelation(l);
      const src = linkEndpointId(l.source);
      const tgt = linkEndpointId(l.target);
      if (rel === "responded_with" && ids.has(tgt)) ids.add(src);
    }
    for (const l of graph.links) {
      const rel = linkRelation(l);
      const src = linkEndpointId(l.source);
      const tgt = linkEndpointId(l.target);
      if (rel === "has_turn" && ids.has(tgt)) ids.add(src);
    }
    return ids;
  }

  for (const l of graph.links) {
    const rel = linkRelation(l);
    const src = linkEndpointId(l.source);
    const tgt = linkEndpointId(l.target);
    if (rel === "contains" && ids.has(tgt)) ids.add(src);
  }
  return ids;
}

function applyFixedLayout(
  nodes: GraphNode[],
  links: GraphLink[],
  width: number,
  height: number,
): GraphData {
  const padX = 90;
  const padY = 70;
  const usableW = Math.max(width - padX * 2, 240);
  const usableH = Math.max(height - padY * 2, 180);
  const cols = Math.max(1, Math.ceil(Math.sqrt(nodes.length)));
  const rows = Math.max(1, Math.ceil(nodes.length / cols));
  const cellW = usableW / cols;
  const cellH = usableH / rows;

  const laidOutNodes = nodes.map((n, i) => ({
    ...n,
    fx: padX + (i % cols) * cellW + cellW / 2,
    fy: padY + Math.floor(i / cols) * cellH + cellH / 2,
  }));

  const laidOutLinks = links.map((l) => ({
    source: linkEndpointId(l.source),
    target: linkEndpointId(l.target),
    relation: linkRelation(l),
  }));

  return { nodes: laidOutNodes, links: laidOutLinks };
}

function buildTypeFilteredGraph(
  graph: GraphData,
  filter: string,
  width: number,
  height: number,
): GraphData {
  const seedIds = new Set(
    graph.nodes.filter((n) => nodeMatchesFilter(n, filter)).map((n) => n.id),
  );
  if (seedIds.size === 0) return { nodes: [], links: [] };

  const ids = expandFilteredNodeIds(graph, filter, seedIds);
  const nodes = graph.nodes
    .filter((n) => ids.has(n.id))
    .sort((a, b) => {
      const ai = (a as GraphNode & { index?: number }).index ?? 0;
      const bi = (b as GraphNode & { index?: number }).index ?? 0;
      return ai - bi;
    });

  let links = graph.links.filter(
    (l) =>
      ids.has(linkEndpointId(l.source)) && ids.has(linkEndpointId(l.target)),
  );

  const primary = graph.nodes.filter((n) => nodeMatchesFilter(n, filter));
  if (primary.length > 1 && links.length === 0) {
    links = primary.slice(0, -1).map((n, i) => ({
      source: n.id,
      target: primary[i + 1].id,
      relation: "filtered_layout",
    }));
  }

  return applyFixedLayout(nodes, links, width, height);
}

export default function App() {
  const [threads, setThreads] = useState<string[]>([]);
  const [threadId, setThreadId] = useState("");
  const [graph, setGraph] = useState<GraphData | null>(null);
  const [selected, setSelected] = useState<GraphNode | null>(null);
  const [selectedLinkKey, setSelectedLinkKey] = useState<string | null>(null);
  const [layoutSimulating, setLayoutSimulating] = useState(true);
  const [prompt, setPrompt] = useState("");
  const [filter, setFilter] = useState<string>("all");
  const [error, setError] = useState("");
  const [view, setView] = useState<"graph" | "versions">("graph");
  const graphPanelRef = useRef<HTMLElement>(null);
  const fgRef = useRef<ForceGraphHandle | null>(null);
  const dragBranchRef = useRef<DragBranchState | null>(null);
  const fixedFilterZoomKeyRef = useRef("");
  const [graphSimDone, setGraphSimDone] = useState(false);
  const [graphSize, setGraphSize] = useState({ w: 800, h: 560 });
  const [detailContent, setDetailContent] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [loadingThreads, setLoadingThreads] = useState(true);

  const loadThreads = useCallback(async () => {
    try {
      const res = await fetch(`${API}/threads`);
      if (!res.ok) {
        throw new Error(
          `API returned ${res.status}. Start the API: npm run dev:api`,
        );
      }
      const ids: string[] = await res.json();
      setThreads(ids);
      setError("");
      if (!threadId && ids.length) setThreadId(ids[0]);
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Cannot reach API at /api. Run npm run dev:api from the repo root.",
      );
    } finally {
      setLoadingThreads(false);
    }
  }, [threadId]);

  const loadGraph = useCallback(async (id: string) => {
    if (!id) return;
    setError("");
    const res = await fetch(`${API}/threads/${id}/graph`);
    if (!res.ok) {
      setError("Graph not found. Capture context in your editor first.");
      setGraph(null);
      return;
    }
    const data: GraphData = await res.json();
    setGraph((prev) => {
      if (prev && JSON.stringify(prev) === JSON.stringify(data)) return prev;
      return data;
    });
  }, []);

  const loadPrompt = useCallback(async (id: string) => {
    const res = await fetch(`${API}/threads/${id}/enhancement-prompt`);
    if (res.ok) {
      const { prompt: p } = await res.json();
      setPrompt(p);
    }
  }, []);

  useEffect(() => {
    loadThreads();
  }, [loadThreads]);

  useEffect(() => {
    if (threadId) {
      setGraphSimDone(false);
      setLayoutSimulating(true);
      setSelected(null);
      setSelectedLinkKey(null);
      loadGraph(threadId);
      loadPrompt(threadId);
    }
  }, [threadId, loadGraph, loadPrompt]);

  useLayoutEffect(() => {
    setGraphSimDone(false);
    setLayoutSimulating(true);
    setSelected(null);
    setSelectedLinkKey(null);
  }, [filter]);

  useLayoutEffect(() => {
    if (filter !== "all" && GRAPH_FILTER_DROPDOWN_EXCLUDED.has(filter)) {
      setFilter("all");
    }
  }, [filter]);

  const releasePinnedNodesAndReheat = useCallback(() => {
    if (filter !== "all") return;
    releasePinnedNodes(fgRef.current);
    fgRef.current?.d3ReheatSimulation?.();
    setGraphSimDone(false);
    setLayoutSimulating(true);
  }, [filter]);

  const forceGraphData = useMemo(() => {
    if (!graph) return { nodes: [], links: [] };
    if (!threadId) return graph;
    return enrichPromptHistoryChains(graph, threadId);
  }, [graph, threadId]);

  const filteredData = useMemo(() => {
    if (!graph) return { nodes: [], links: [] };
    if (filter === "all") {
      return forceGraphData;
    }
    if (filter === "script" && threadId) {
      return buildScriptHubGraph(graph, threadId, graphSize.w, graphSize.h);
    }
    if (filter === "prompt" && threadId) {
      return buildPromptHubGraph(forceGraphData, threadId, graphSize.w, graphSize.h);
    }
    return buildTypeFilteredGraph(graph, filter, graphSize.w, graphSize.h);
  }, [graph, filter, threadId, graphSize.w, graphSize.h, forceGraphData]);

  const summary = graph?.summary ?? {};
  const useForceLayout = filter === "all";

  const highlightedNodeIds = useMemo(() => {
    const ids = new Set<string>();
    if (selected?.id) ids.add(selected.id);
    if (selectedLinkKey) {
      for (const l of filteredData.links) {
        if (graphLinkKey(l) !== selectedLinkKey) continue;
        ids.add(linkEndpointId(l.source));
        ids.add(linkEndpointId(l.target));
      }
    }
    return ids;
  }, [selected?.id, selectedLinkKey, filteredData.links]);

  const nodeCount = filteredData.nodes.length;

  useEffect(() => {
    if (view !== "graph") return;
    const el = graphPanelRef.current;
    if (!el) return;

    const update = () => {
      const panelW = el.clientWidth;
      const panelH = el.clientHeight;
      if (filter !== "all") {
        let h = Math.max(panelH, 280);
        if (filter === "prompt") {
          const promptCount = graph
            ? graph.nodes.filter(
                (n) => n.node_type === "prompt" || n.kind === "user_prompt",
              ).length
            : 0;
          h = Math.max(panelH, (promptCount + 1) * 42 + 80);
        }
        setGraphSize({
          w: Math.max(panelW, 320),
          h,
        });
        return;
      }
      const spreadW = Math.max(panelW, Math.min(1400, nodeCount * 48 + 120));
      const spreadH = Math.max(panelH, Math.min(1000, nodeCount * 36 + 100));
      setGraphSize({ w: spreadW, h: spreadH });
    };

    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [view, nodeCount, filter, graph]);

  useEffect(() => {
    if (filter === "all" || view !== "graph" || !threadId) return;
    if (filteredData.nodes.length === 0) return;
    const zoomKey = `${threadId}-${filter}-${filteredData.nodes.length}`;
    if (fixedFilterZoomKeyRef.current === zoomKey) return;
    fixedFilterZoomKeyRef.current = zoomKey;
    const id = window.setTimeout(() => {
      fgRef.current?.zoomToFit?.(400, 48);
    }, 120);
    return () => window.clearTimeout(id);
  }, [filter, view, threadId, filteredData.nodes.length]);

  useEffect(() => {
    if (!selected || !threadId) {
      setDetailContent(null);
      setDetailLoading(false);
      return;
    }

    if (selected.node_type === "library") {
      setDetailContent(null);
      setDetailLoading(false);
      return;
    }

    const isVersionNode =
      selected.node_type === "script_version" ||
      selected.node_type === "manifest_version";

    if (!isVersionNode || !selected.file_rel || !selected.version_id) {
      setDetailContent(null);
      setDetailLoading(false);
      return;
    }

    if (selected.source_content) {
      setDetailContent(selected.source_content);
      setDetailLoading(false);
      return;
    }

    const ac = new AbortController();
    setDetailLoading(true);
    const q = new URLSearchParams({ path: selected.file_rel });
    fetch(
      `${API}/threads/${threadId}/versions/${encodeURIComponent(selected.version_id)}/file?${q}`,
      { signal: ac.signal },
    )
      .then(async (res) => {
        if (!res.ok) throw new Error("not found");
        const data = await res.json();
        setDetailContent(data.content ?? "");
      })
      .catch(() => setDetailContent(null))
      .finally(() => setDetailLoading(false));

    return () => ac.abort();
  }, [selected, threadId]);

  return (
    <div className="app">
      <header className="header">
        <h1>InbuiltMemory</h1>
        <p className="subtitle">Thread context knowledge graph</p>
        <div className="controls">
          <select value={threadId} onChange={(e) => setThreadId(e.target.value)}>
            <option value="">Select thread…</option>
            {threads.map((t) => (
              <option key={t} value={t}>
                {t.slice(0, 12)}…
              </option>
            ))}
          </select>
          {view === "graph" && (
            <select
              value={filter}
              onChange={(e) => {
                setGraphSimDone(false);
                setFilter(e.target.value);
              }}
            >
              <option value="all">All types</option>
              {graphFilterDropdownOptions.map((k) => (
                <option key={k} value={k}>
                  {k.replace(/_/g, " ")}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={() => {
              if (view === "versions") return;
              if (threadId) loadGraph(threadId);
            }}
          >
            Refresh
          </button>
          <div className="view-tabs">
            <button
              type="button"
              className={view === "graph" ? "tab active" : "tab"}
              onClick={() => setView("graph")}
            >
              Graph
            </button>
            <button
              type="button"
              className={view === "versions" ? "tab active" : "tab"}
              onClick={() => setView("versions")}
            >
              Versions
            </button>
          </div>
        </div>
        {loadingThreads && <p className="subtitle">Loading threads…</p>}
        {error && <p className="error">{error}</p>}
        {!loadingThreads && threads.length === 0 && !error && (
          <p className="subtitle">
            No threads yet. Capture context in Cursor, then refresh.
          </p>
        )}
      </header>

      <main className={view === "versions" ? "main main-wide" : "main main-graph"}>
        {view === "versions" ? (
          <VersionPanel threadId={threadId} />
        ) : (
        <section className="graph-panel" ref={graphPanelRef}>
          {filteredData.nodes.length > 0 ? (
            <div
              className="graph-scroll"
              style={{ width: graphSize.w, height: graphSize.h }}
            >
              <Suspense fallback={<div className="empty">Loading graph…</div>}>
                <ForceGraph2D
                  ref={fgRef}
                  key={`${threadId}-${filter}`}
                  width={graphSize.w}
                  height={graphSize.h}
                  graphData={filteredData}
                  enableNodeDrag={useForceLayout}
                  autoPauseRedraw={!useForceLayout}
                  d3AlphaDecay={0.0228}
                  d3VelocityDecay={0.4}
                  d3AlphaMin={useForceLayout ? 0.001 : 0}
                  warmupTicks={
                    useForceLayout && !graphSimDone
                      ? 80
                      : useForceLayout
                        ? 0
                        : 1
                  }
                  cooldownTicks={useForceLayout ? Number.POSITIVE_INFINITY : 0}
                  onEngineStop={() => {
                    if (!useForceLayout) return;
                    setGraphSimDone(true);
                    setLayoutSimulating(false);
                  }}
                  onNodeDrag={(n, translate) => {
                    if (!useForceLayout || !threadId) return;
                    const dragged = n as SimNode;
                    if (dragged.x == null || dragged.y == null) return;

                    if (!dragBranchRef.current) {
                      const liveGraph =
                        (fgRef.current?.graphData?.() as GraphData | undefined) ??
                        forceGraphData;
                      const branchNodes = collectBranchSimNodes(
                        dragged,
                        forceGraphData,
                        threadId,
                        liveGraph,
                      );
                      dragBranchRef.current = { branchNodes };
                      fgRef.current?.d3ReheatSimulation?.();
                      const full =
                        graph?.nodes.find((item) => item.id === dragged.id) ??
                        dragged;
                      setSelected(full);
                      setSelectedLinkKey(null);
                    }

                    const state = dragBranchRef.current;
                    if (!state) return;

                    translateBranchNodes(dragged, state.branchNodes, translate);
                  }}
                  onNodeDragEnd={(n) => {
                    const state = dragBranchRef.current;
                    dragBranchRef.current = null;
                    if (!state || !useForceLayout) return;
                    const dragged = n as SimNode;
                    for (const node of state.branchNodes) {
                      if (node === dragged) continue;
                      node.fx = undefined;
                      node.fy = undefined;
                    }
                  }}
                  nodeLabel={(n) => {
                    const node = resolveGraphNode(
                      n as GraphNode & { x?: number; y?: number },
                      filteredData.nodes,
                    );
                    return node.label ?? node.id;
                  }}
                  nodeVal={(n) =>
                    getNodeRadius(
                      resolveGraphNode(
                        n as GraphNode,
                        filteredData.nodes,
                      ),
                    )
                  }
                  nodeColor={(n) =>
                    getNodeColor(
                      resolveGraphNode(n as GraphNode, filteredData.nodes),
                    )
                  }
                  nodeCanvasObject={(n, ctx) => {
                    const simNode = n as GraphNode & { x?: number; y?: number };
                    const node = resolveGraphNode(simNode, filteredData.nodes);
                    paintNode(simNode, ctx, filteredData.nodes);
                    if (!highlightedNodeIds.has(node.id)) return;
                    const x = simNode.x ?? 0;
                    const y = simNode.y ?? 0;
                    const r = getNodeRadius(node) + 5;
                    ctx.beginPath();
                    ctx.arc(x, y, r, 0, 2 * Math.PI);
                    ctx.strokeStyle =
                      selected?.id === node.id ? "#facc15" : "#fde68a";
                    ctx.lineWidth = selected?.id === node.id ? 3 : 2;
                    ctx.stroke();
                  }}
                  nodeCanvasObjectMode={() => "replace"}
                  nodePointerAreaPaint={(n, color, ctx) => {
                    const node = resolveGraphNode(
                      n as GraphNode & { x?: number; y?: number },
                      filteredData.nodes,
                    );
                    const r = getNodeRadius(node) + 3;
                    ctx.fillStyle = color;
                    ctx.beginPath();
                    ctx.arc(node.x ?? 0, node.y ?? 0, r, 0, 2 * Math.PI);
                    ctx.fill();
                  }}
                  linkColor={(l) => {
                    const link = l as GraphLink;
                    if (selectedLinkKey && graphLinkKey(link) === selectedLinkKey) {
                      return "#facc15";
                    }
                    return linkColor(link);
                  }}
                  linkWidth={(l) => {
                    const link = l as GraphLink;
                    if (selectedLinkKey && graphLinkKey(link) === selectedLinkKey) {
                      return 3.5;
                    }
                    return linkWidth(link);
                  }}
                  linkDirectionalArrowLength={(l) =>
                    linkRelation(l as GraphLink) === "filtered_layout" ? 0 : 6
                  }
                  linkDirectionalArrowRelPos={1}
                  linkDirectionalArrowColor={(l) => linkColor(l as GraphLink)}
                  onNodeClick={(n) => {
                    const clicked = n as GraphNode;
                    const full =
                      graph?.nodes.find((node) => node.id === clicked.id) ??
                      clicked;
                    setSelected(full);
                    setSelectedLinkKey(null);
                    releasePinnedNodesAndReheat();
                  }}
                  onLinkClick={(link) => {
                    const l = link as GraphLink;
                    setSelectedLinkKey(graphLinkKey(l));
                    const srcId = linkEndpointId(l.source);
                    const full = graph?.nodes.find((node) => node.id === srcId);
                    if (full) setSelected(full);
                    releasePinnedNodesAndReheat();
                  }}
                  backgroundColor="#1e293b"
                />
              </Suspense>
            </div>
          ) : (
            <div className="empty">No graph data yet</div>
          )}
        </section>
        )}

        {view === "graph" && (
        <aside className="sidebar">
          <GraphLegend types={LEGEND_TYPE_ORDER} />
          <h2>Context summary</h2>
          <ul className="summary">
            {Object.entries(summary).map(([k, v]) =>
              v > 0 ? (
                <li key={k}>
                  <span>{k.replace(/_/g, " ")}</span>
                  <strong>{v}</strong>
                </li>
              ) : null,
            )}
          </ul>

          {selected && (
            <div className="detail">
              <h3>{selected.label ?? selected.node_type}</h3>
              {selected.node_type === "library" ? (
                <p className="library-detail">
                  <span className="library-name">{selected.library_name}</span>
                  <span className="library-version">@{selected.library_version}</span>
                </p>
              ) : selected.node_type === "script_version" ||
                selected.node_type === "manifest_version" ? (
                detailLoading ? (
                  <p className="detail-muted">Loading…</p>
                ) : detailContent != null ? (
                  <pre className="code-preview">{detailContent}</pre>
                ) : (
                  <p className="detail-muted">Source not available for this snapshot.</p>
                )
              ) : (
                <p>{selected.full_content ?? selected.label}</p>
              )}
            </div>
          )}

          <h2>Enhancement prompt</h2>
          <pre className="prompt">{prompt || "No enhancement context yet."}</pre>
          <button
            type="button"
            onClick={() => navigator.clipboard.writeText(prompt)}
            disabled={!prompt}
          >
            Copy for next thread
          </button>
        </aside>
        )}
      </main>
    </div>
  );
}
