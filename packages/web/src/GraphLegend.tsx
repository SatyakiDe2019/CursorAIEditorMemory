import { NODE_COLORS, NODE_TYPE_LABELS } from "./types";

type Props = {
  /** Node types present in the current graph view (ordered). */
  types: string[];
};

export default function GraphLegend({ types }: Props) {
  if (types.length === 0) return null;

  return (
    <div className="graph-legend">
      <h2>Color legend</h2>
      <ul className="legend-list">
        {types.map((type) => (
          <li key={type}>
            <span
              className="legend-swatch"
              style={{ background: NODE_COLORS[type] ?? "#94a3b8" }}
              aria-hidden
            />
            <span className="legend-label">
              {NODE_TYPE_LABELS[type] ?? type.replace(/_/g, " ")}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
