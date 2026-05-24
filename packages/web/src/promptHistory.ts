import type { GraphData, GraphLink, GraphNode } from "./types";

function linkEndpointId(endpoint: string | GraphNode): string {
  return typeof endpoint === "string" ? endpoint : endpoint.id;
}

export function formatPromptVersionLabel(
  content: string,
  index: number,
  isBase: boolean,
): string {
  const snippet =
    content.length > 72 ? `${content.slice(0, 72)}...` : content.trim();
  if (isBase) return `${snippet} (initial)`;
  return `${snippet} (v${index + 1})`;
}

/** Ensure All Types includes thread -> prompt hub -> initial -> consecutive prompts. */
export function enrichPromptHistoryChains(
  graph: GraphData,
  threadId: string,
): GraphData {
  const prompts = graph.nodes
    .filter((n) => n.node_type === "prompt" || n.kind === "user_prompt")
    .sort((a, b) => {
      const ai = (a as GraphNode & { index?: number }).index ?? 0;
      const bi = (b as GraphNode & { index?: number }).index ?? 0;
      return ai - bi;
    });
  if (prompts.length === 0) return graph;

  const hasChain = graph.links.some((l) => {
    const rel = l.relation ?? "";
    return rel === "next_prompt" || rel === "has_prompt";
  });
  if (hasChain) return graph;

  const hubId = `prompt:${threadId}:history`;
  const nodes = [...graph.nodes];
  const links: GraphLink[] = graph.links.map((l) => ({
    source: linkEndpointId(l.source),
    target: linkEndpointId(l.target),
    relation: l.relation,
  }));

  if (!nodes.some((n) => n.id === hubId)) {
    nodes.push({
      id: hubId,
      label: "Prompt history",
      node_type: "prompt_hub",
      source: "EXTRACTED",
    });
    links.push({
      source: threadId,
      target: hubId,
      relation: "has_prompt_history",
    });
  }

  let prevId = hubId;
  for (let idx = 0; idx < prompts.length; idx++) {
    const prompt = prompts[idx];
    const isBase = idx === 0;
    const content = prompt.full_content ?? prompt.label ?? "";
    const label = formatPromptVersionLabel(content, idx, isBase);
    const nodeIdx = nodes.findIndex((n) => n.id === prompt.id);
    if (nodeIdx >= 0) {
      nodes[nodeIdx] = { ...nodes[nodeIdx], label, is_base: isBase };
    }
    links.push({
      source: prevId,
      target: prompt.id,
      relation: idx === 0 ? "has_prompt" : "next_prompt",
    });
    prevId = prompt.id;
  }

  const turnIds = prompts
    .map((p) => `turn:${p.id}`)
    .filter((id) => nodes.some((n) => n.id === id));
  for (let i = 0; i < turnIds.length - 1; i++) {
    const src = turnIds[i];
    const tgt = turnIds[i + 1];
    const exists = links.some(
      (l) =>
        linkEndpointId(l.source) === src &&
        linkEndpointId(l.target) === tgt &&
        l.relation === "next_turn",
    );
    if (!exists) {
      links.push({ source: src, target: tgt, relation: "next_turn" });
    }
  }

  return { ...graph, nodes, links };
}
