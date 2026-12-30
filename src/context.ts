// Additional context: facts the player knows but CSLMap exports leave out
// (currency, toll fees, transit fares, transfer rules). Stored per city in
// IndexedDB, never written into the map file.
//
// Entries are lists of { ref, data }: `ref` remembers how to find the entity
// again (id, name, position) so an updated export of the same city keeps its
// fees even when the game renumbered a booth or a line. Entries that match
// nothing in the current export are kept, not dropped, and the editor shows them.
// A new kind of context is a new list with its own ref + matcher.
import { locale } from './i18n';
import type { ServiceGroup, ServicePattern } from './service-groups';
import { RAIL_MODES, type PhysicalLine, type PhysicalPath, type TrackSlice, type PhysicalMember, type RailMode } from './physical-lines';

export interface Currency { code: string; symbol: string; decimals: number; position: 'before' | 'after'; space: boolean }
/** +amount for every started `everyKm` beyond the previous threshold, up to `uptoKm` (null = no limit) */
export interface FareTier { everyKm: number; amount: number; uptoKm: number | null }
export interface FareRule { base: number; includedKm: number; tiers: FareTier[] }
export interface FareOperator { id: string; name: string; rule: FareRule | null; logo?: string }
export const validOperatorLogo = (v: unknown): v is string => typeof v === 'string' && v.length <= 180000 && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(v);
/**
 * separate:   every boarding pays its full fare (the game's own behaviour);
 * max:        one ticket per journey: transfers only pay the difference up to the dearest ride;
 * integrated: one fare per journey: the highest base fare, plus the distance surcharge
 *             of that line applied to the whole distance ridden.
 * A journey ends when a transfer is outside the window or past the transfer limit.
 */
export type LegacyTransferMode = 'separate' | 'max' | 'integrated';
export interface TransferRule { mode: LegacyTransferMode | 'operators'; windowMin: number | null; maxTransfers: number | null; fallbackMode?: LegacyTransferMode; policyVersion?: 2 }
export const unassignedTransferMode = (tr: TransferRule): LegacyTransferMode => tr.mode === 'operators' ? tr.fallbackMode ?? 'separate' : tr.mode;
export const perOperatorPricing = (tr: TransferRule) => tr.mode === 'operators' || tr.policyVersion !== 2;

export interface TollRef { id: number; name: string; x: number; z: number }
export interface LineRef { id: number; name: string; mode: string }
export interface ThroughRef { from: LineRef; to: LineRef; fromStop: number; joinStop: number; toStop: number }
/** A named passenger line can be a whole-service grouping, a clipped through corridor,
 * or both. Whole-service membership and section membership are intentionally different. */
export interface LineDefinition {
  id: string; name: string; lines: LineRef[]; corridor?: PhysicalLine;
}
export type SharedLineGroup = { name: string; lines: LineRef[]; definitionId?: string };
export interface CityContext {
  format: 'skyline-atlas-context'; schema: 1;
  city: string; updated: string;
  currency: Currency;
  /** fee for booths without their own (booths with no building in the export are excluded) */
  tollDefault: number | null;
  tolls: { ref: TollRef; fee: number }[];
  /** fare for every line of a mode (bus, metro…) without its own */
  fareDefaults: Record<string, FareRule>;
  fares: { ref: LineRef; rule: FareRule }[];
  operators: FareOperator[];
  operatorLines: { ref: LineRef; operatorId: string }[];
  serviceGroups: ServiceGroup[];
  serviceLines: { ref: LineRef; groupId: string | null; pattern: ServicePattern; destination: string }[];
  throughLinks: ThroughRef[];
  physicalLines: PhysicalLine[];
  privateWeldVersion?: 1;
  transfer: TransferRule;
  /** game lines that stand for one line (line-groups.ts) */
  groups?: SharedLineGroup[];
  /** One authoritative list; legacy group and physical arrays are compatibility projections. */
  lineDefinitions?: LineDefinition[];
}

const definitionName = (v: string) => v.normalize('NFKC').trim().toLocaleLowerCase();
export const definitionRefs = (d: LineDefinition): LineRef[] => {
  const refs = new Map<number, LineRef>();
  for (const ref of [...d.lines, ...(d.corridor?.members.filter(m => m.enabled).map(m => m.ref) ?? [])]) if (!refs.has(ref.id)) refs.set(ref.id, ref);
  return [...refs.values()];
};
export const newDefinitionId = (defs: LineDefinition[]) => {
  let n = 1; while (defs.some(d => d.id === 'line-' + n)) n++; return 'line-' + n;
};
/** Migrate only unambiguous equal-name records with a real common service.
 * Never infer a through corridor from a name or from group membership. */
export function migrateLineDefinitions(groups: SharedLineGroup[] | undefined, physical: PhysicalLine[]): LineDefinition[] {
  const defs: LineDefinition[] = physical.map(corridor => ({ id: corridor.id, name: corridor.name, lines: [], corridor }));
  for (const group of groups ?? []) {
    const candidates = defs.filter(d => d.corridor && definitionName(d.name) === definitionName(group.name) &&
      d.corridor.members.some(m => group.lines.some(ref => ref.id === m.ref.id && ref.mode === m.ref.mode)));
    const direct = group.definitionId && defs.find(d => d.id === group.definitionId);
    const hit = direct || (candidates.length === 1 ? candidates[0] : undefined);
    if (hit) hit.lines = [...new Map([...hit.lines, ...group.lines].map(ref => [ref.id, ref])).values()];
    else {
      const id = group.definitionId && !defs.some(d => d.id === group.definitionId) ? group.definitionId : newDefinitionId(defs);
      defs.push({ id, name: group.name, lines: group.lines });
    }
  }
  return defs;
}
/** Maintain the old interfaces for route physics, fare/timetable and upstream share readers. */
export function syncDefinitionViews(c: CityContext, localGroups = c.groups !== undefined) {
  if (!c.lineDefinitions) c.lineDefinitions = migrateLineDefinitions(c.groups, c.physicalLines);
  for (const d of c.lineDefinitions) if (d.corridor) {
    d.corridor.id = d.id; d.corridor.name = d.name;
  }
  c.physicalLines = c.lineDefinitions.flatMap(d => d.corridor ? [d.corridor] : []);
  if (localGroups) c.groups = c.lineDefinitions.filter(d => d.lines.length > 1).map(d => ({ name: d.name, definitionId: d.id, lines: d.lines }));
}
export const CURRENCIES: Currency[] = [
  { code: 'KRW', symbol: '₩', decimals: 0, position: 'before', space: false },
  { code: 'USD', symbol: '$', decimals: 2, position: 'before', space: false },
  { code: 'EUR', symbol: '€', decimals: 2, position: 'after', space: true },
  { code: 'JPY', symbol: '¥', decimals: 0, position: 'before', space: false },
  { code: 'GBP', symbol: '£', decimals: 2, position: 'before', space: false },
  { code: 'RUB', symbol: '₽', decimals: 2, position: 'after', space: true },
  { code: 'CEL', symbol: '₡', decimals: 2, position: 'before', space: false },
];

export function defaultCurrency(lang = typeof navigator !== 'undefined' ? navigator.language : 'en-US'): Currency {
  const l = lang.toLowerCase();
  const code = l.startsWith('ko') ? 'KRW' : l.startsWith('ja') ? 'JPY' : l.startsWith('ru') ? 'RUB' : l === 'en-gb' ? 'GBP' : /^(de|fr|es|it|nl|pt-pt|fi|el|sk|sl|et|lv|lt)/.test(l) ? 'EUR' : 'USD';
  return { ...CURRENCIES.find((c) => c.code === code)! };
}

export function emptyContext(city: string): CityContext {
  return { format: 'skyline-atlas-context', schema: 1, city, updated: new Date().toISOString(), currency: defaultCurrency(), tollDefault: null, tolls: [], fareDefaults: {}, fares: [], operators: [], operatorLines: [], serviceGroups: [], serviceLines: [], throughLinks: [], physicalLines: [], transfer: { mode: 'separate', windowMin: 30, maxTransfers: 4 } };
}

export function fmtMoney(v: number, c: Currency): string {
  const n = Math.abs(v).toLocaleString(locale(), { minimumFractionDigits: c.decimals, maximumFractionDigits: c.decimals });
  const s = c.position === 'before' ? `${c.symbol}${c.space ? ' ' : ''}${n}` : `${n}${c.space ? ' ' : ''}${c.symbol}`;
  return v < 0 ? '−' + s : s;
}

// ------------------------------------------------------------------ fares

const EPS = 1e-9;
/** Fare for riding `km` on a line with this rule. */
export function fareFor(r: FareRule, km: number): number {
  let total = r.base, from = r.includedKm;
  for (const t of r.tiers) {
    const to = t.uptoKm ?? Infinity;
    if (to <= from) continue;
    const part = Math.min(km, to) - from;
    if (part > EPS && t.everyKm > 0) total += Math.ceil(part / t.everyKm - EPS) * t.amount;
    from = to;
  }
  return total;
}

export interface Ride { label: string; mode: string; km: number; /** seconds from departure to boarding (estimated) */ boardAt: number; rule: FareRule | null; operatorId?: string }
export interface FareItem { ride: number; full: number | null; charged: number | null; transfer: boolean }
export interface FareResult { total: number; items: FareItem[]; missing: number[] }

export function journeyFare(rides: Ride[], tr: TransferRule): FareResult {
  const mode = unassignedTransferMode(tr), useOperators = perOperatorPricing(tr);
  const items: FareItem[] = rides.map((r, i) => ({ ride: i, full: r.rule ? fareFor(r.rule, r.km) : null, charged: null, transfer: false }));
  const missing = rides.map((r, i) => (r.rule ? -1 : i)).filter((i) => i >= 0);
  const groupFare = (g: number[]) => {
    if (mode === 'max') return Math.max(...g.map((i) => items[i].full!));
    // integrated: the highest base fare's line sets the distance schedule for the whole journey
    const top = g.reduce((a, i) => (rides[i].rule!.base > rides[a].rule!.base ? i : a), g[0]);
    return fareFor(rides[top].rule!, g.reduce((s, i) => s + rides[i].km, 0));
  };
  let group: number[] = [];
  let operator: string | undefined, operatorKm = 0;
  for (const [i, ride] of rides.entries()) {
    if (useOperators && ride.operatorId) {
      group = [];
      if (!ride.rule) { operator = undefined; operatorKm = 0; continue; }
      const sameOperator = operator === ride.operatorId;
      const before = sameOperator ? fareFor(ride.rule, operatorKm) : 0;
      operatorKm = (sameOperator ? operatorKm : 0) + ride.km;
      items[i].charged = Math.max(0, fareFor(ride.rule, operatorKm) - before);
      items[i].transfer = sameOperator;
      operator = ride.operatorId;
      continue;
    }
    operator = undefined; operatorKm = 0;
    if (!ride.rule) continue;
    const start = group[0];
    const joins = mode !== 'separate' && group.length > 0
      && (tr.maxTransfers === null || group.length <= tr.maxTransfers)
      && (tr.windowMin === null || rides[i].boardAt - rides[start].boardAt <= tr.windowMin * 60 + EPS);
    if (!joins) { group = [i]; items[i].charged = items[i].full; continue; }
    const before = groupFare(group);
    group.push(i);
    items[i].charged = Math.max(0, groupFare(group) - before);
    items[i].transfer = true;
  }
  return { total: items.reduce((s, it) => s + (it.charged ?? 0), 0), items, missing };
}

export function tollTotal(fees: (number | null)[]) {
  return { total: fees.reduce<number>((s, f) => s + (f ?? 0), 0), missing: fees.filter((f) => f === null).length };
}

// ------------------------------------------------------------------ matching entries to the current export

/** Booth ids matched by each saved toll entry (index → booth id), and the indices that matched nothing. */
export function matchTolls(saved: { ref: TollRef }[], booths: TollRef[]): { byEntry: Map<number, number>; unmatched: number[] } {
  const near = (a: TollRef, b: TollRef) => Math.hypot(a.x - b.x, a.z - b.z);
  const taken = new Set<number>(), byEntry = new Map<number, number>();
  const pass = (pick: (r: TollRef) => TollRef | undefined) => saved.forEach((e, i) => {
    if (byEntry.has(i)) return;
    const b = pick(e.ref);
    if (b && !taken.has(b.id)) { taken.add(b.id); byEntry.set(i, b.id); }
  });
  pass((r) => booths.find((b) => b.id === r.id && near(b, r) < 40));                        // same booth
  pass((r) => (r.name ? booths.filter((b) => b.name === r.name && !taken.has(b.id)) : []).length === 1 ? booths.find((b) => b.name === r.name) : undefined); // renumbered, same name
  pass((r) => booths.filter((b) => !taken.has(b.id) && near(b, r) < 40).sort((a, b) => near(a, r) - near(b, r))[0]); // rebuilt in place
  return { byEntry, unmatched: saved.map((_, i) => i).filter((i) => !byEntry.has(i)) };
}

export function matchLines(saved: { ref: LineRef }[], lines: LineRef[]): { byEntry: Map<number, number>; unmatched: number[] } {
  const taken = new Set<number>(), byEntry = new Map<number, number>();
  const pass = (pick: (r: LineRef) => LineRef | undefined) => saved.forEach((e, i) => {
    if (byEntry.has(i)) return;
    const l = pick(e.ref);
    if (l && !taken.has(l.id)) { taken.add(l.id); byEntry.set(i, l.id); }
  });
  pass((r) => lines.find((l) => l.id === r.id && l.name === r.name));
  pass((r) => { const c = lines.filter((l) => l.name === r.name && l.mode === r.mode && !taken.has(l.id)); return c.length === 1 ? c[0] : undefined; });
  pass((r) => lines.find((l) => l.id === r.id && l.mode === r.mode)); // renamed in game
  return { byEntry, unmatched: saved.map((_, i) => i).filter((i) => !byEntry.has(i)) };
}

// ------------------------------------------------------------------ import validation (files come from anywhere)

const num = (v: unknown, max = 1e9): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max ? v : null);
const str = (v: unknown, max = 200) => (typeof v === 'string' ? v.slice(0, max) : '');
function rule(v: any): FareRule | null {
  if (!v || typeof v !== 'object' || num(v.base) === null) return null;
  const tiers: FareTier[] = (Array.isArray(v.tiers) ? v.tiers.slice(0, 20) : []).flatMap((t: any) => {
    const everyKm = num(t?.everyKm, 1e4), amount = num(t?.amount), uptoKm = t?.uptoKm == null ? null : num(t.uptoKm, 1e5);
    return everyKm && amount !== null && (t?.uptoKm == null || uptoKm !== null) ? [{ everyKm, amount, uptoKm }] : [];
  });
  return { base: v.base, includedKm: num(v.includedKm, 1e5) ?? 0, tiers };
}
export function sanitizeContext(v: any, city: string): CityContext {
  if (!v || typeof v !== 'object' || v.format !== 'skyline-atlas-context') throw new Error('Not a Skyline Map context file');
  const canonical = Array.isArray(v.lineDefinitions) ? v.lineDefinitions.slice(0, 2000).filter((d: any) => d && /^[a-zA-Z0-9_-]{1,64}$/.test(d.id) && typeof d.name === 'string') : undefined;
  if (canonical) {
    const seen = new Set<string>();
    const defs = canonical.filter((d: any) => !seen.has(d.id) && !!seen.add(d.id));
    v = { ...v,
      ...(v.groups !== undefined || defs.some((d: any) => Array.isArray(d.lines) && d.lines.length > 1) ? { groups: defs.map((d: any) => ({ name: d.name, definitionId: d.id, lines: d.lines })) } : {}),
      physicalLines: defs.flatMap((d: any) => d.corridor ? [{ ...d.corridor, id: d.id, name: d.name }] : [])
    };
  }
  const out = emptyContext(city);
  if(city==='Sendai'&&v?.privateWeldVersion===1)out.privateWeldVersion=1;
  const c = v.currency;
  if (c && typeof c === 'object' && str(c.symbol, 8)) out.currency = { code: str(c.code, 12) || 'CUSTOM', symbol: str(c.symbol, 8), decimals: Math.min(4, Math.round(num(c.decimals, 4) ?? 0)), position: c.position === 'after' ? 'after' : 'before', space: !!c.space };
  out.tollDefault = num(v.tollDefault);
  if (Array.isArray(v.tolls)) for (const t of v.tolls.slice(0, 10000)) {
    const fee = num(t?.fee), r = t?.ref;
    if (fee === null || !r || typeof r.id !== 'number' || typeof r.x !== 'number' || typeof r.z !== 'number') continue;
    out.tolls.push({ ref: { id: r.id, name: str(r.name), x: r.x, z: r.z }, fee });
  }
  if (v.fareDefaults && typeof v.fareDefaults === 'object') for (const [m, r] of Object.entries(v.fareDefaults).slice(0, 20)) { const ok = rule(r); if (ok && /^[a-z]{1,16}$/.test(m)) out.fareDefaults[m] = ok; }
  if (Array.isArray(v.fares)) for (const f of v.fares.slice(0, 10000)) {
    const ok = rule(f?.rule), r = f?.ref;
    if (ok && r && typeof r.id === 'number') out.fares.push({ ref: { id: r.id, name: str(r.name), mode: str(r.mode, 16) }, rule: ok });
  }
  if (Array.isArray(v.groups)) out.groups = []; // a file that says there are none
  if (Array.isArray(v.groups)) for (const g of v.groups.slice(0, 1000)) {
    const lines = (Array.isArray(g?.lines) ? g.lines.slice(0, 100) : []).flatMap((r: any) => (r && typeof r.id === 'number' ? [{ id: r.id, name: str(r.name), mode: str(r.mode, 16) }] : []));
    if (str(g?.name, 100).trim() && lines.length > 1) out.groups!.push({ name: str(g.name, 100).trim(), lines, ...(/^[a-zA-Z0-9_-]{1,64}$/.test(g.definitionId ?? '') ? { definitionId: g.definitionId } : {}) });
  }
  const operatorIds = new Set<string>();
  if (Array.isArray(v.operators)) for (const op of v.operators.slice(0, 1000)) {
    const id = str(op?.id, 64), name = str(op?.name).trim(), tariff = rule(op?.rule);
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id) || !name || operatorIds.has(id) || (op.rule !== null && !tariff)) continue;
    operatorIds.add(id);
    out.operators.push({ id, name, rule: tariff, ...(validOperatorLogo(op.logo) ? { logo: op.logo } : {}) });
  }
  const assignedIds = new Set<number>();
  if (Array.isArray(v.operatorLines)) for (const entry of v.operatorLines.slice(0, 10000)) {
    const r = entry?.ref, operatorId = entry?.operatorId;
    if (!r || !Number.isSafeInteger(r.id) || assignedIds.has(r.id) || !operatorIds.has(operatorId)) continue;
    assignedIds.add(r.id);
    out.operatorLines.push({ ref: { id: r.id, name: str(r.name), mode: str(r.mode, 16) }, operatorId });
  }
  const serviceIds = new Set<string>();
  if (Array.isArray(v.serviceGroups)) for (const group of v.serviceGroups.slice(0, 1000)) {
    const id = str(group?.id, 64), name = str(group?.name).trim();
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id) || !name || serviceIds.has(id)) continue;
    serviceIds.add(id); out.serviceGroups.push({ id, name });
  }
  const serviceLines = new Set<string>();
  if (Array.isArray(v.serviceLines)) for (const entry of v.serviceLines.slice(0, 10000)) {
    const r = entry?.ref, groupId = entry?.groupId;
    if (!r || !Number.isSafeInteger(r.id) || (groupId !== null && !serviceIds.has(groupId))) continue;
    const ref = { id: r.id, name: str(r.name), mode: str(r.mode, 16) };
    const key = JSON.stringify(ref);
    if (serviceLines.has(key)) continue;
    serviceLines.add(key);
    const pattern: ServicePattern = ['local', 'rapid', 'express'].includes(entry.pattern) ? entry.pattern : 'unspecified';
    const destination = str(entry.destination).trim();
    if (groupId !== null || pattern !== 'unspecified' || destination) out.serviceLines.push({ ref, groupId, pattern, destination });
  }
  const seenThrough = new Set<string>();
  const lineRef = (r: any): LineRef | null => r && Number.isSafeInteger(r.id) ? { id: r.id, name: str(r.name), mode: str(r.mode, 16) } : null;
  if (Array.isArray(v.throughLinks)) for (const entry of v.throughLinks.slice(0, 2000)) {
    const from = lineRef(entry?.from), to = lineRef(entry?.to);
    if (!from || !to || from.id === to.id || ![entry.fromStop, entry.joinStop, entry.toStop].every(Number.isSafeInteger)) continue;
    const ref = { from, to, fromStop: entry.fromStop, joinStop: entry.joinStop, toStop: entry.toStop };
    const key = JSON.stringify(ref);
    if (!seenThrough.has(key)) { seenThrough.add(key); out.throughLinks.push(ref); }
  }
  const physicalIds = new Set<string>();
  if (Array.isArray(v.physicalLines)) for (const entry of v.physicalLines.slice(0, 1000)) {
    const id = str(entry?.id, 64), name = str(entry?.name).trim();
    const mode = RAIL_MODES.find((m) => m === entry?.mode);
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id) || !name || !mode || physicalIds.has(id) || !Array.isArray(entry.path) || !entry.path.length || entry.path.length > 10000) continue;
    const path: TrackSlice[] = entry.path.flatMap((s: any) => [s?.id, s?.a, s?.b].every(Number.isSafeInteger) && [s?.from, s?.to].every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1) && Math.abs(s.from - s.to) > 1e-6 ? [{ id: s.id, a: s.a, b: s.b, from: s.from, to: s.to }] : []);
    if (path.length !== entry.path.length) continue;
    const paths:PhysicalPath[]=[];
    if(Array.isArray(entry.paths)){
      if(!entry.paths.length||entry.paths.length>30)continue;
      const seenPaths=new Set<string>();
      for(const item of entry.paths){
        if(!Array.isArray(item?.path)||!item.path.length||item.path.length>10000)break;
        const parsed:TrackSlice[]=item.path.flatMap((s:any)=>[s?.id,s?.a,s?.b].every(Number.isSafeInteger)&&[s?.from,s?.to].every(v=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=1)&&Math.abs(s.from-s.to)>1e-6?[{id:s.id,a:s.a,b:s.b,from:s.from,to:s.to}]:[]);
        if(parsed.length!==item.path.length)break;
        const key=JSON.stringify(parsed);if(seenPaths.has(key))break;seenPaths.add(key);
        paths.push({path:parsed,...(Number.isSafeInteger(item.sourceId)?{sourceId:item.sourceId}:{}),...(item.direction==='forward'||item.direction==='reverse'?{direction:item.direction}:{})});
      }
      if(paths.length!==entry.paths.length||JSON.stringify(paths[0].path)!==JSON.stringify(path))continue;
    }
    const memberKeys = new Set<string>(), members: PhysicalMember[] = [];
    if (Array.isArray(entry.members)) for (const m of entry.members.slice(0, 10000)) {
      const key = str(m?.key, 250), ref = lineRef(m?.ref);
      if (!key || !ref || ref.mode !== mode || memberKeys.has(key)) continue;
      const pieces = Array.isArray(m.pieces) && m.pieces.length <= 10000 ? m.pieces.flatMap((p: any) => {
        const s = p?.slice;
        return [p?.hop, p?.piece, s?.id, s?.a, s?.b].every(Number.isSafeInteger) && p.hop >= 0 && p.piece >= 0 && [s?.from, s?.to].every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1) && Math.abs(s.to - s.from) > 1e-6 ? [{ hop: p.hop, piece: p.piece, slice: { id: s.id, a: s.a, b: s.b, from: s.from, to: s.to } }] : [];
      }) : [];
      members.push({ key, ref, enabled: m.enabled === true, grade: str(m.grade).trim(), ...(pieces.length && pieces.length === m.pieces.length ? { pieces } : {}), ...(Array.isArray(m.stations) ? { stations: [...new Set<number>(m.stations.slice(0, 10000).filter(Number.isSafeInteger))] } : {}) }); memberKeys.add(key);
    }
    physicalIds.add(id);
    out.physicalLines.push({ id, name, mode, operatorId: operatorIds.has(entry.operatorId) ? entry.operatorId : null, ...(/^#[0-9a-f]{6}$/i.test(entry.color??'')?{color:entry.color}:{}), path, ...(paths.length?{paths}:{}), members });
  }
  const t = v.transfer && typeof v.transfer === 'object' ? v.transfer : {};
  const legacy = (mode: unknown): LegacyTransferMode => mode === 'max' || mode === 'integrated' ? mode : 'separate';
  const explicitOperators = t.mode === 'operators', oldOperators = t.policyVersion !== 2 && out.operators.length > 0;
  const mode = explicitOperators || oldOperators ? 'operators' : legacy(t.mode);
  out.transfer = { mode, windowMin: t.windowMin === null ? null : num(t.windowMin, 1440) ?? 30, maxTransfers: t.maxTransfers === null ? null : num(t.maxTransfers, 20) ?? 4, ...(t.policyVersion === 2 || mode === 'operators' ? { policyVersion: 2 as const } : {}),
    ...(mode === 'operators' ? { fallbackMode: legacy(explicitOperators ? t.fallbackMode : t.mode) } : {}) };
  syncDefinitionViews(out);
  return out;
}

// ------------------------------------------------------------------ storage (IndexedDB, localStorage fallback)

const DB = 'skyline-atlas', STORE = 'context';
function db(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'city' });
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db();
  return new Promise((res, rej) => { const q = fn(d.transaction(STORE, mode).objectStore(STORE)); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
}
/** Keep the private map's transformed service-index settings isolated from the raw city's context. */
const privateWeldKey=(city:string)=>city+'::private-weld-v1';
export async function loadContext(city: string, privateWeld=false): Promise<CityContext | null> {
  const read=async(key:string):Promise<CityContext|null>=>{
    try { return (await tx('readonly', (s) => s.get(key))) ?? null; }
    catch { try { const j = localStorage.getItem('atlas:ctx:' + key); return j ? JSON.parse(j) : null; } catch { return null; } }
  };
  if(privateWeld&&city==='Sendai'){const overlay=await read(privateWeldKey(city)); if(overlay)return {...overlay,city};}
  return read(city);
}
export async function saveContext(c: CityContext): Promise<void> {
  c.updated = new Date().toISOString();
  const stored=c.city==='Sendai'&&c.privateWeldVersion===1?{...c,city:privateWeldKey(c.city)}:c;
  try { await tx('readwrite', (s) => s.put(structuredClone(stored))); }
  catch { localStorage.setItem('atlas:ctx:' + stored.city, JSON.stringify(stored)); }
}
