export type ServicePattern = 'unspecified' | 'local' | 'rapid' | 'express';
export interface ServiceGroup { id: string; name: string }
export interface ServiceSuggestion { name: string; lines: [number, number]; kind: 'opposite-loop' | 'variant' }
interface ServiceTopology { id: number; name: string; mode: string; stations: number[]; segments: Set<number> }

const suffix = /(?:\s*[（(\[【]\s*(?:clockwise|counter[ -]?clockwise|cw|ccw|local|rapid|express|limited express|내선순환|외선순환|내선|외선|완행|각역정차|급행|특급|内回り|外回り|各駅停車|快速|急行|特急)\s*[)）\]】]|\s+[-–—]?\s*(?:clockwise|counter[ -]?clockwise|cw|ccw|local|rapid|express|limited express|내선순환|외선순환|내선|외선|완행|각역정차|급행|특급|内回り|外回り|各駅停車|快速|急行|特急))$/iu;
function baseName(name: string) {
  let n = name.normalize('NFKC').trim();
  for (;;) {
    const next = n.replace(suffix, '').trim();
    if (next === n) return n;
    n = next;
  }
}
const signature = (name: string) => baseName(name).toLocaleLowerCase('en').replace(/\s+/g, ' ');
function cycle(stations: number[]) {
  const s = stations.filter((v, i) => !i || v !== stations[i - 1]);
  if (s.length > 1 && s[0] === s.at(-1)) s.pop();
  return s;
}
export function oppositeLoops(a: number[], b: number[]): boolean {
  const x = cycle(a), y = cycle(b), n = x.length;
  if (n < 3 || n !== y.length || new Set(x).size !== n || new Set(y).size !== n) return false;
  const p = y.indexOf(x[0]);
  return p >= 0 && x.every((v, i) => v === y[(p - i + n) % n]);
}
function sharedOrder(a: number[], b: number[]) {
  const x = new Set(a), y = new Set(b);
  const aa = cycle(a).filter((s) => y.has(s)), bb = cycle(b).filter((s) => x.has(s));
  const common = new Set(aa);
  if (common.size < 3) return false;
  const bbSet = new Set(bb);
  const aaUnique = [...new Set(aa.filter((s) => bbSet.has(s)))];
  const bbUnique = [...new Set(bb.filter((s) => common.has(s)))];
  if (aaUnique.length !== bbUnique.length || aaUnique.length < 3) return false;
  const p = bbUnique.indexOf(aaUnique[0]), n = aaUnique.length;
  return aaUnique.every((v, i) => v === bbUnique[(p + i) % n]) ||
    aaUnique.every((v, i) => v === bbUnique[(p - i + n) % n]);
}
export function suggestServices(lines: ServiceTopology[]): ServiceSuggestion[] {
  const out: ServiceSuggestion[] = [];
  const groups = new Map<string, ServiceTopology[]>();
  for (const l of lines) {
    if (!['train', 'metro', 'monorail', 'tram'].includes(l.mode)) continue;
    const key = l.mode + ':' + signature(l.name);
    if (key.endsWith(':') || !l.segments.size) continue;
    const g = groups.get(key) ?? []; g.push(l); groups.set(key, g);
  }
  for (const g of groups.values()) for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) {
    const a = g[i], b = g[j], shorter = a.segments.size <= b.segments.size ? a.segments : b.segments, longer = shorter === a.segments ? b.segments : a.segments;
    let shared = 0; for (const seg of shorter) if (longer.has(seg)) shared++;
    if (shared < 2 || shared / shorter.size < 0.55) continue;
    const reverse = oppositeLoops(a.stations, b.stations);
    if (!reverse && !sharedOrder(a.stations, b.stations)) continue;
    out.push({ name: baseName(a.name), lines: [a.id, b.id], kind: reverse ? 'opposite-loop' : 'variant' });
    if (out.length >= 200) return out;
  }
  return out;
}
