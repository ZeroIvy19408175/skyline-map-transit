export interface ThroughCandidate {
  key: string;
  fromLine: number; toLine: number;
  fromStop: number; joinStop: number; toStop: number;
  fromName: string; joinName: string; toName: string;
  mapOnly?: true; toJoinStop?: number;
}
export function continuousHeading(inbound: readonly [number, number][], outbound: readonly [number, number][]): boolean {
  const end = inbound.at(-1), start = outbound[0];
  if (!end || !start || Math.hypot(end[0] - start[0], end[1] - start[1]) > 8) return false;
  const prev = [...inbound.slice(0, -1)].reverse().find((p) => Math.hypot(end[0] - p[0], end[1] - p[1]) > 2);
  const next = outbound.slice(1).find((p) => Math.hypot(start[0] - p[0], start[1] - p[1]) > 2);
  if (!prev || !next) return false;
  const u = [end[0] - prev[0], end[1] - prev[1]], v = [next[0] - start[0], next[1] - start[1]];
  return (u[0] * v[0] + u[1] * v[1]) / (Math.hypot(...u) * Math.hypot(...v)) >= 0.25;
}
