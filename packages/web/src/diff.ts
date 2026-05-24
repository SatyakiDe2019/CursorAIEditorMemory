import type { DiffRow } from "./types";

/** LCS-based line diff with paired modifications shown as `diff` rows. */
export function buildDiffRows(left: string, right: string): DiffRow[] {
  const a = left.split("\n");
  const b = right.split("\n");
  const n = a.length;
  const m = b.length;

  const dp: number[][] = Array.from({ length: n + 1 }, () =>
    Array<number>(m + 1).fill(0),
  );

  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }

  const raw: DiffRow[] = [];
  let i = 0;
  let j = 0;
  let leftNum = 0;
  let rightNum = 0;

  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) {
      leftNum++;
      rightNum++;
      raw.push({
        type: "same",
        left: a[i],
        right: b[j],
        leftNum,
        rightNum,
      });
      i++;
      j++;
    } else if (j < m && (i >= n || dp[i][j + 1] >= dp[i + 1][j])) {
      rightNum++;
      raw.push({ type: "right-only", right: b[j], rightNum });
      j++;
    } else if (i < n) {
      leftNum++;
      raw.push({ type: "left-only", left: a[i], leftNum });
      i++;
    }
  }

  return coalesceModifications(raw);
}

/** Merge adjacent delete+insert into a single changed (`diff`) row. */
function coalesceModifications(rows: DiffRow[]): DiffRow[] {
  const out: DiffRow[] = [];
  let idx = 0;

  while (idx < rows.length) {
    const cur = rows[idx];
    const next = rows[idx + 1];

    if (cur.type === "left-only" && next?.type === "right-only") {
      out.push({
        type: "diff",
        left: cur.left,
        right: next.right,
        leftNum: cur.leftNum,
        rightNum: next.rightNum,
      });
      idx += 2;
      continue;
    }

    if (cur.type === "right-only" && next?.type === "left-only") {
      out.push({
        type: "diff",
        left: next.left,
        right: cur.right,
        leftNum: next.leftNum,
        rightNum: cur.rightNum,
      });
      idx += 2;
      continue;
    }

    out.push(cur);
    idx++;
  }

  return out;
}
