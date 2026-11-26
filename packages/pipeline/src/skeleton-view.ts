import type { Skeleton, SkelNode } from "./egress";

/** Human-readable rendering of exactly what would be sent (for the consent screen). One line per node. */
export function renderSkeleton(s: Skeleton): string {
  const lines = [`site: ${s.host}`, `path: ${s.path}`];
  const walk = (n: SkelNode, depth: number) => {
    const parts = [n.t + (n.r ? `[${n.r}]` : "") + (n.c ? "." + n.c.join(".") : "")];
    if (n.l) parts.push(`label: ${n.l}`);
    if (n.x) parts.push(n.x);
    if (n.n) parts.push(`× ${n.n}`);
    lines.push("  ".repeat(depth) + parts.join("  "));
    n.k?.forEach((c) => walk(c, depth + 1));
  };
  walk(s.root, 0);
  return lines.join("\n");
}
