import { formatPromptVersionLabel } from "./promptHistory";
import type { GraphData, GraphLink, GraphNode } from "./types";
import { getNodeColor, getNodeDisplayType } from "./types";

function linkEndpointId(endpoint: string | GraphNode): string {
  return typeof endpoint === "string" ? endpoint : endpoint.id;
}

function isPromptNode(node: GraphNode): boolean {
  return node.node_type === "prompt" || node.kind === "user_prompt";
}

function promptSortKey(node: GraphNode): number {
  const ext = node as GraphNode & { prompt_index?: number; index?: number };
  return ext.prompt_index ?? ext.index ?? 0;
}

function withFixedPosition(
  node: GraphNode,
  x: number,
  y: number,
): GraphNode & { x: number; y: number; fx: number; fy: number } {
  return { ...node, fx: x, fy: y, x, y };
}

/** Ordered user prompts: follow has_prompt / next_prompt chain, else sort by index. */
function collectOrderedPrompts(graph: GraphData, threadId: string): GraphNode[] {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const historyHubId = `prompt:${threadId}:history`;

  const walkFrom = (startId: string): GraphNode[] => {
    const chain: GraphNode[] = [];
    let current = startId;
    const visited = new Set<string>();
    while (true) {
      const link = graph.links.find((l) => {
        const rel = l.relation ?? "";
        return (
          linkEndpointId(l.source) === current &&
          (rel === "has_prompt" || rel === "next_prompt")
        );
      });
      if (!link) break;
      const nextId = linkEndpointId(link.target);
      if (visited.has(nextId)) break;
      visited.add(nextId);
      const node = byId.get(nextId);
      if (!node || !isPromptNode(node)) break;
      chain.push(node);
      current = nextId;
    }
    return chain;
  };

  const fromHistory = walkFrom(historyHubId);
  if (fromHistory.length > 0) return fromHistory;

  const fromHub = walkFrom(`hub:prompt:${threadId}`);
  if (fromHub.length > 0) return fromHub;

  const fromTurns: GraphNode[] = [];
  const seen = new Set<string>();
  for (const l of graph.links) {
    if ((l.relation ?? "") !== "prompted") continue;
    const tgt = linkEndpointId(l.target);
    const node = byId.get(tgt);
    if (!node || !isPromptNode(node) || seen.has(tgt)) continue;
    seen.add(tgt);
    fromTurns.push(node);
  }
  if (fromTurns.length > 0) {
    return fromTurns.sort((a, b) => promptSortKey(a) - promptSortKey(b));
  }

  return graph.nodes
    .filter(isPromptNode)
    .sort((a, b) => promptSortKey(a) - promptSortKey(b));
}

export { getNodeColor } from "./types";

/** Merge simulation node position with source graph metadata (keeps node_type for colors). */
export function resolveGraphNode(
  simNode: GraphNode & { x?: number; y?: number },
  sourceNodes: GraphNode[],
): GraphNode & { x?: number; y?: number } {
  const full = sourceNodes.find((n) => n.id === simNode.id);
  return {
    ...(full ?? simNode),
    x: simNode.x,
    y: simNode.y,
  };
}

export function getNodeRadius(node: GraphNode): number {
  const t = getNodeDisplayType(node);
  if (t === "script_hub" || t === "prompt_hub" || t === "thread") return 14;
  if (
    t === "script" ||
    t === "script_python" ||
    t === "script_shell" ||
    t === "script_tsx" ||
    t === "node_module"
  ) {
    return 9;
  }
  if (t === "prompt" || t === "response") return 8;
  if (
    t === "script_version" ||
    t === "manifest_version" ||
    t.startsWith("script_version_") ||
    t === "node_module_version"
  ) {
    return 7;
  }
  if (t === "library" || t === "library_python" || t === "library_node") return 5;
  if (t === "turn") return 7;
  return 6;
}

export function paintNode(
  node: GraphNode & { x?: number; y?: number },
  ctx: CanvasRenderingContext2D,
  sourceNodes?: GraphNode[],
): void {
  const resolved = sourceNodes ? resolveGraphNode(node, sourceNodes) : node;
  const x = resolved.x ?? 0;
  const y = resolved.y ?? 0;
  const r = getNodeRadius(resolved);
  const color = getNodeColor(resolved);

  ctx.beginPath();
  ctx.arc(x, y, r, 0, 2 * Math.PI, false);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.strokeStyle = "rgba(15, 23, 42, 0.9)";
  ctx.lineWidth = 2;
  ctx.stroke();

  if (resolved.node_type === "script_hub" || resolved.node_type === "prompt_hub") {
    ctx.fillStyle = "#f8fafc";
    ctx.font = "bold 11px Inter, system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(resolved.label ?? "Hub", x, y);
  }
}

function sortVersionNodes(a: GraphNode, b: GraphNode): number {
  if (a.is_base && !b.is_base) return -1;
  if (!a.is_base && b.is_base) return 1;
  const ai = (a as GraphNode & { index?: number }).index ?? 0;
  const bi = (b as GraphNode & { index?: number }).index ?? 0;
  if (ai !== bi) return ai - bi;
  return (a.version_id ?? a.id).localeCompare(b.version_id ?? b.id);
}

/** Script filter: center "Script" hub → file names → version chain per file. */
export function buildScriptHubGraph(
  graph: GraphData,
  threadId: string,
  width: number,
  height: number,
): GraphData {
  const hubId = `hub:script:${threadId}`;
  const cx = width / 2;
  const cy = height / 2;

  const anchors = graph.nodes.filter((n) => n.node_type === "script");
  const versions = graph.nodes.filter(
    (n) => n.node_type === "script_version" || n.node_type === "manifest_version",
  );
  const libraries = graph.nodes.filter((n) => n.node_type === "library");

  const nodeMap = new Map<string, GraphNode>();
  const links: GraphLink[] = [];

  const hub: GraphNode = {
    id: hubId,
    label: "Script",
    node_type: "script_hub",
  };
  nodeMap.set(hubId, { ...hub, fx: cx, fy: cy });

  const ringR = Math.min(width, height) * 0.2;
  const count = Math.max(anchors.length, 1);

  anchors.forEach((anchor, i) => {
    const angle = (2 * Math.PI * i) / count - Math.PI / 2;
    const ax = cx + ringR * Math.cos(angle);
    const ay = cy + ringR * Math.sin(angle);
    nodeMap.set(anchor.id, { ...anchor, fx: ax, fy: ay });
    links.push({ source: hubId, target: anchor.id, relation: "has_script" });

    const chain = versions
      .filter((v) => v.file_rel === anchor.file_rel)
      .sort(sortVersionNodes);

    let prevId = anchor.id;
    chain.forEach((ver, j) => {
      const dist = ringR + 95 + j * 72;
      const vx = cx + dist * Math.cos(angle);
      const vy = cy + dist * Math.sin(angle);
      nodeMap.set(ver.id, { ...ver, fx: vx, fy: vy });
      links.push({
        source: prevId,
        target: ver.id,
        relation: prevId === anchor.id ? "has_version" : "next_version",
      });
      prevId = ver.id;
    });
  });

  const placedIds = new Set(nodeMap.keys());
  for (const lib of libraries) {
    if (!lib.file_rel) continue;
    const parentVer = versions.find(
      (v) =>
        v.file_rel === lib.file_rel &&
        v.version_id &&
        lib.version_id &&
        v.version_id === lib.version_id,
    );
    if (!parentVer || !placedIds.has(parentVer.id)) continue;
    const parent = nodeMap.get(parentVer.id)!;
    const px = (parent.fx as number) ?? cx;
    const py = (parent.fy as number) ?? cy;
    const libAngle = Math.atan2(py - cy, px - cx) + 0.35;
    const libDist = Math.hypot(px - cx, py - cy) + 55;
    nodeMap.set(lib.id, {
      ...lib,
      fx: cx + libDist * Math.cos(libAngle),
      fy: cy + libDist * Math.sin(libAngle),
    });
    links.push({ source: parentVer.id, target: lib.id, relation: "declares" });
  }

  return {
    nodes: Array.from(nodeMap.values()),
    links,
  };
}

/** Prompt filter: center hub → full prompt history chain through the latest. */
export function buildPromptHubGraph(
  graph: GraphData,
  threadId: string,
  width: number,
  height: number,
): GraphData {
  const hubId = `hub:prompt:${threadId}`;
  const cx = width / 2;
  const cy = height / 2;

  const prompts = collectOrderedPrompts(graph, threadId);

  const nodeMap = new Map<string, GraphNode>();
  const links: GraphLink[] = [];

  const slotCount = prompts.length + 1;
  const spacing = Math.max(
    36,
    Math.min(88, (height - 120) / Math.max(slotCount - 1, 1)),
  );
  const totalSpan = spacing * (slotCount - 1);
  let y = cy - totalSpan / 2;

  nodeMap.set(
    hubId,
    withFixedPosition(
      {
        id: hubId,
        label: "Prompt",
        node_type: "prompt_hub",
      },
      cx,
      y,
    ),
  );

  let prevId = hubId;
  prompts.forEach((prompt, idx) => {
    y += spacing;
    const isBase = idx === 0;
    const content = prompt.full_content ?? prompt.label ?? "";
    const label = formatPromptVersionLabel(content, idx, isBase);
    nodeMap.set(
      prompt.id,
      withFixedPosition(
        {
          ...prompt,
          label,
          is_base: isBase,
        },
        cx,
        y,
      ),
    );
    links.push({
      source: prevId,
      target: prompt.id,
      relation: idx === 0 ? "has_prompt" : "next_prompt",
    });
    prevId = prompt.id;
  });

  return {
    nodes: Array.from(nodeMap.values()),
    links,
  };
}
