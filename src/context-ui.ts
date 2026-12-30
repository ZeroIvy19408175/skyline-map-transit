import { definitionColorOptions, corridorColor } from './transit-strokes';
// The additional-context store for the open city, and its editor sheet
// (currency, toll fees, transit fares, transfers, backup).
import type { BuiltCity } from './build';
import { projectWeldContext } from './chikose-weld-context';
import type { Route, Leg } from './router';
import { sectionParts, countOperatorChanges } from './physical-fares';
import { fromLngLat } from './geo';
import { iconDataUrl } from './icons';
import { bottomSheet } from './sheet';
import type { ServicePattern, ServiceSuggestion } from './service-groups';
import type { ThroughCandidate } from './through';
import { groupPhysicalRanges, groupMembers, reconcilePhysicalRanges } from './physical-range-groups';
import { RAIL_MODES, physicalPaths, type PhysicalPath, type RailMode, type RailAnchor, type RailStation, type PhysicalCandidate, type PhysicalLine, type PhysicalMember } from './physical-lines';
import type { XY } from './geo';
import { t, tn, getLang, locale } from './i18n';
import {
  CURRENCIES, emptyContext, validOperatorLogo, unassignedTransferMode, perOperatorPricing, fmtMoney, fareFor, journeyFare, tollTotal, matchTolls, matchLines,
  sanitizeContext, loadContext, saveContext, definitionRefs, newDefinitionId, migrateLineDefinitions, syncDefinitionViews, type LineDefinition, type CityContext, type Currency, type FareRule, type FareOperator, type TollRef, type LineRef, type FareResult, type TransferRule, type LegacyTransferMode,
} from './context';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
// i18n-keys
const UNASSIGNED_MODE_LABEL = 'Unassigned {mode} lines';
const ALL_MODE_LABEL = 'All {mode} lines';
const MODE_LABEL: Record<string, string> = { bus: 'Bus', tram: 'Tram', metro: 'Metro', train: 'Train', monorail: 'Monorail', ferry: 'Ferry', cablecar: 'Cable car', other: 'Other' };
// end i18n-keys
const modeLabel = (m: string) => (MODE_LABEL[m] ? t(MODE_LABEL[m]) : m);
const SERVICE_PATTERNS: ServicePattern[] = ['unspecified', 'local', 'rapid', 'express'];
export const patternLabel = (p: ServicePattern) => p === 'local' ? t('Local service') : p === 'rapid' ? t('Rapid service') : p === 'express' ? t('Express service') : t('Unspecified');
export const serviceDescription = (v: { group: string | null; pattern: ServicePattern } | null) => v ? [v.group, v.pattern !== 'unspecified' ? patternLabel(v.pattern) : ''].filter(Boolean).join(' · ') : '';
const MODE_ORDER = ['train', 'metro', 'monorail', 'tram', 'bus', 'ferry', 'cablecar', 'other'];

export interface Booth extends TollRef { road: string; unconfirmed: boolean }
export interface CityLine extends LineRef { color: string; stopNames?: string[]; shape?: 'both' | 'loop' }
export type Source = 'own' | 'default' | 'operator' | null;
export interface TollCost { total: number; missing: number; fees: { booth: number; name: string; fee: number | null; source: Source }[] }
export interface FareCost extends FareResult { rides: { name: string; color: string; mode: string; km: number; source: Source; operator: string | null; operatorId?: string; logo?: string; through: boolean; conflict?: boolean; grade?: string; assigned?: boolean }[] }

/** Short human summary of a fare rule, in the city currency. */
export function describeRule(r: FareRule, c: Currency): string {
  const m = (v: number) => fmtMoney(v, c);
  const parts = [r.tiers.length ? t('{fee} up to {km} km', { fee: m(r.base), km: r.includedKm }) : m(r.base)];
  let from = r.includedKm;
  for (const ti of r.tiers) {
    const v = { fee: m(ti.amount), every: ti.everyKm, km: ti.uptoKm ?? 0 };
    parts.push(ti.uptoKm !== null ? t('+{fee} per {every} km to {km} km', v) : from ? t('+{fee} per {every} km after', v) : t('+{fee} per {every} km', v));
    from = ti.uptoKm ?? from;
  }
  return parts.join(', ');
}

// ------------------------------------------------------------------ store
export function createContextStore() {
  let ctx: CityContext | null = null;
  let activeWeld: BuiltCity['meta']['privateWeld'];
  let booths: Booth[] = [], lines: CityLine[] = [], serviceSuggestions: ServiceSuggestion[] = [], throughCandidates: ThroughCandidate[] = [], physicalStations: RailStation[] = [];
  let tollIdx = new Map<number, number>(), lineIdx = new Map<number, number>(), operatorLineIdx = new Map<number, number>(), serviceLineIdx = new Map<number, number>(), throughIdx = new Map<string, number>();
  let unmatched = { tolls: [] as number[], fares: [] as number[], operatorLines: [] as number[], serviceLines: [] as number[], throughLinks: [] as number[] };
  /** groups with two lines or more on this map: `i` is the place in ctx.groups, `at` in this list */
  let groups: { i: number; at: number; id: string; name: string; lines: number[]; whole: number[]; corridor?: PhysicalLine }[] = [];
  /** those that came with a shared city. They stand until the reader makes or changes one: from then on this browser has its own */
  let given: CityContext['groups'];
  const definitions = () => ctx?.groups === undefined && given ? migrateLineDefinitions(given, ctx?.physicalLines ?? []) : ctx?.lineDefinitions ?? [];
  const materialize = () => { if (ctx && ctx.groups === undefined) { ctx.lineDefinitions = definitions(); syncDefinitionViews(ctx, true); } };
  const refOf = (l: CityLine): LineRef => ({ id: l.id, name: l.name, mode: l.mode });
  const listeners = new Set<(origin?: string) => void>();
  let attachId = 0;
  let stationServices = new Map<number, Set<number>>();

  function reindex() {
    if (!ctx) return;
    const tm = matchTolls(ctx.tolls, booths), f = matchLines(ctx.fares, lines), ol = matchLines(ctx.operatorLines, lines), sl = matchLines(ctx.serviceLines, lines);
    tollIdx = new Map([...tm.byEntry].map(([i, id]) => [id, i]));
    lineIdx = new Map([...f.byEntry].map(([i, id]) => [id, i]));
    operatorLineIdx = new Map([...ol.byEntry].map(([i, id]) => [id, i]));
    serviceLineIdx = new Map([...sl.byEntry].map(([i, id]) => [id, i]));
    unmatched = { tolls: tm.unmatched, fares: f.unmatched, operatorLines: ol.unmatched, serviceLines: sl.unmatched, throughLinks: [] };
    throughIdx = new Map();
    const throughByKey = new Map(throughCandidates.map((c) => [c.key, c]));
    const refOf = (l: CityLine): LineRef => ({ id: l.id, name: l.name, mode: l.mode });
    ctx.throughLinks.forEach((ref, i) => {
      const from = matchLines([{ ref: ref.from }], lines).byEntry.get(0), to = matchLines([{ ref: ref.to }], lines).byEntry.get(0);
      const key = [from, ref.fromStop, ref.joinStop, to, ref.toStop].join(':');
      if (from === undefined || to === undefined || !throughByKey.has(key) || throughIdx.has(key)) { unmatched.throughLinks.push(i); return; }
      throughIdx.set(key, i);
      ref.from = refOf(lines.find((l) => l.id === from)!); ref.to = refOf(lines.find((l) => l.id === to)!);
    });
    // refresh refs so the next export keeps finding them under their current ids
    for (const [id, i] of tollIdx) { const b = booths.find((x) => x.id === id)!; ctx.tolls[i].ref = { id: b.id, name: b.name, x: b.x, z: b.z }; }
    for (const [id, i] of lineIdx) { const l = lines.find((x) => x.id === id)!; ctx.fares[i].ref = { id: l.id, name: l.name, mode: l.mode }; }
    for (const [id, i] of operatorLineIdx) { const l = lines.find((x) => x.id === id)!; ctx.operatorLines[i].ref = { id: l.id, name: l.name, mode: l.mode }; }
    for (const [id, i] of serviceLineIdx) { const l = lines.find((x) => x.id === id)!; ctx.serviceLines[i].ref = { id: l.id, name: l.name, mode: l.mode }; }
    regroup();
  }
  function regroup() {
    const all = definitions();
    groups = [];
    all.forEach((d, i) => {
      const match = matchLines(d.lines.map(ref => ({ref})), lines).byEntry;
      const whole: number[] = [];
      d.lines.forEach((ref, j) => {
        const l = lines.find(x => x.id === match.get(j)); if (!l) return;
        d.lines[j] = refOf(l); whole.push(l.id);
      });
      // Geometry membership keeps raw service identities: do not remap clipped pieces to
      // a newly renumbered service without validating its track/hop data.
      const clipped = d.corridor?.members.filter(m => m.enabled && lines.some(l => l.id === m.ref.id && l.mode === m.ref.mode)).map(m => m.ref.id) ?? [];
      const ids = [...new Set([...whole, ...clipped])];
      if (ids.length > 1 || (d.corridor && ids.length)) groups.push({ i, at: groups.length, id: d.id, name: d.name, lines: ids, whole, corridor: d.corridor });
    });
  }
  const emit = (origin?: string) => listeners.forEach((f) => f(origin));
  async function commit(origin?: string) { if (!ctx) return; if(activeWeld)ctx=projectWeldContext(ctx,activeWeld); syncDefinitionViews(ctx); reindex(); emit(origin); await saveContext(ctx); }

  return {
    on: (f: (origin?: string) => void) => listeners.add(f),
    get ctx() { return ctx; },
    get booths() { return booths; },
    get lines() { return lines; },
    get groups() { return groups; },
    get definitions() { return definitions(); },
    /** A shared map retains upstream whole-service grouping, not private tariff/track metadata. */
    toShare(before?: CityContext['groups']): CityContext['groups'] {
      return ctx?.groups || !before ? groups.filter(g => g.whole.length > 1).map(g => ({ name: g.name, lines: g.whole.map(id => refOf(lines.find(x => x.id === id)!)) })) : before;
    },
    groupOf: (line: number) => groups.find(g => g.whole.includes(line)),
    groupsOf: (line: number) => groups.filter(g => g.lines.includes(line)),
    definitionById: (id: string) => definitions().find(d => d.id === id),
    /** Whole-service group editor compatibility, with the same definition ID as its corridor. */
    setGroup(i: number | null, name: string, ids: number[]) {
      if (!ctx) return;
      materialize();
      const all = ctx.lineDefinitions!, here = new Set(lines.map(l => l.id)), refs = ids.flatMap(id => lines.find(l => l.id === id) ?? []).map(refOf);
      const target = i === null ? undefined : all[i];
      for (const d of all) if (d !== target) d.lines = d.lines.filter(r => !refs.some(x => x.id === r.id && x.name === r.name));
      if (target) {
        target.lines = refs.length ? [...refs, ...target.lines.filter(r => !here.has(r.id))] : [];
        if (refs.length) target.name = name;
      } else if (refs.length > 1) all.push({ id: newDefinitionId(all), name, lines: refs });
      ctx.lineDefinitions = all.filter(d => d.corridor || d.lines.length > 1);
      syncDefinitionViews(ctx, true);
      return commit();
    },
    saveDefinition(data: { id?: string; name: string; ids: number[]; corridor?: Omit<PhysicalLine,'id'|'name'> }, origin?: string) {
      if (!ctx || !data.name.trim()) return;
      materialize();
      const all = ctx.lineDefinitions!;
      const inputIds = new Set([...data.ids,...(data.corridor?.members.filter(m=>m.enabled).map(m=>m.ref.id)??[])]);
      const matches=all.filter(d=>d.name.normalize('NFKC').trim().toLowerCase()===data.name.normalize('NFKC').trim().toLowerCase()&&definitionRefs(d).some(r=>inputIds.has(r.id)));
      const merged=!data.id&&matches.length===1?matches[0]:undefined;
      const id = data.id ?? merged?.id ?? newDefinitionId(all), old = all.find(d => d.id === id);
      if(merged?.corridor&&!data.corridor) data={...data,corridor:merged.corridor};
      if (data.corridor && (!data.corridor.path.length || data.corridor.path.length > 10000 || (data.corridor.operatorId && !ctx.operators.some(o => o.id === data.corridor!.operatorId)))) return;
      const refs = [...new Set([...data.ids,...(merged?.lines.map(r=>r.id)??[])])].flatMap(id => lines.find(l => l.id === id) ?? []).map(refOf);
      const unmatched = old?.lines.filter(r => !lines.some(l => l.id === r.id)) ?? [];
      if (!data.corridor && refs.length + unmatched.length < 2) return;
      for(const d of all) if(d !== old) d.lines = d.lines.filter(r => !refs.some(x => x.id === r.id && x.name === r.name));
      const name = data.name.trim().slice(0, 200);
      const next: LineDefinition = { id, name, lines: [...refs, ...unmatched], ...(data.corridor ? {corridor:{...structuredClone(data.corridor),id,name}} : {}) };
      if (old) all[all.indexOf(old)] = next; else all.push(next);
      ctx.lineDefinitions = all.filter(d => d.corridor || d.lines.length > 1);
      syncDefinitionViews(ctx, true);
      return commit(origin);
    },
    removeDefinition(id: string, origin?: string) {
      if (!ctx) return;
      materialize(); ctx.lineDefinitions = ctx.lineDefinitions!.filter(d => d.id !== id);
      syncDefinitionViews(ctx, true); return commit(origin);
    },
    get unmatched() { return unmatched; },
    get serviceSuggestions() { return serviceSuggestions; },
    get throughCandidates() { return throughCandidates; },
    get physicalStations() { return physicalStations; },
    stationOperators(stopIds: number[], allowedLines?: number[]) {
      if (!ctx) return [];
      const stops = new Set(stopIds), services = new Set<number>(), ids = new Set<string>();
      for (const sid of stops) for (const id of stationServices.get(sid) ?? []) if (!allowedLines || allowedLines.includes(id)) services.add(id);
      for (const id of services) {
        const matches = ctx.physicalLines.filter(p => p.members.some(m => m.enabled && m.ref.id === id && m.stations?.some(sid => stops.has(sid))));
        if (matches.length) for (const line of matches) { if (line.operatorId) ids.add(line.operatorId); }
        else { const op = this.lineOperator(id); if (op) ids.add(op.id); }
      }
      return ctx.operators.filter(o => ids.has(o.id));
    },
    savePhysicalLine(data: Omit<PhysicalLine,'id'> & { id?: string }, origin?: string) {
      const old = data.id && definitions().find(d => d.id === data.id);
      const {id,name,...corridor}=data;
      return this.saveDefinition({id,name,ids:old ? old.lines.map(r=>r.id) : [],corridor},origin);
    },
    removePhysicalLine(id: string, origin?: string) {
      if (!ctx) return;
      materialize(); const d = ctx.lineDefinitions!.find(d => d.id === id); if (!d) return;
      delete d.corridor; ctx.lineDefinitions = ctx.lineDefinitions!.filter(d => d.corridor || d.lines.length > 1);
      syncDefinitionViews(ctx, true); return commit(origin);
    },
    throughKeys: () => [...throughIdx.keys()],
    toggleThrough(key: string, enabled: boolean, origin?: string) {
      if (!ctx) return;
      const candidate = throughCandidates.find((c) => c.key === key), i = throughIdx.get(key);
      if (!candidate) return;
      if (!enabled) { if (i !== undefined) ctx.throughLinks.splice(i, 1); }
      else if (i === undefined) {
        const from = lines.find((l) => l.id === candidate.fromLine), to = lines.find((l) => l.id === candidate.toLine);
        if (!from || !to) return;
        ctx.throughLinks.push({ from: { id: from.id, name: from.name, mode: from.mode }, to: { id: to.id, name: to.name, mode: to.mode },
          fromStop: candidate.fromStop, joinStop: candidate.joinStop, toStop: candidate.toStop });
      }
      return commit(origin);
    },
    currency: (): Currency => ctx?.currency ?? emptyContext('').currency,
    money(v: number) { return fmtMoney(v, this.currency()); },

    /** another city is on the map: the groups were the last one's (`attach` reads its own) */
    leave() { groups = []; given = undefined; },
    async attach(city: BuiltCity, from?: CityContext['groups'], demo?: unknown) {
      const id = ++attachId;
      given = from;
      booths = city.sources.places.features.filter((f) => f.properties.kind === 'toll').map((f) => {
        const p = f.properties as any, [x, z] = fromLngLat(...((f.geometry as any).coordinates as [number, number]));
        return { id: +p.id, name: p.named ? String(p.name) : '', x, z, road: String(p.roads || '').split(' · ')[0], unconfirmed: !!p.unconfirmed };
      });
      serviceSuggestions = city.meta.serviceSuggestions ?? [];
      throughCandidates = city.meta.throughCandidates ?? [];
      physicalStations = city.meta.physicalStations ?? [];
      stationServices = new Map((city.meta.stationServices ?? []).map(([sid, ids]) => [sid, new Set(ids)]));
      for (const line of city.schem?.lines ?? []) for (const sid of line.stopIds) {
        const set = stationServices.get(sid) ?? new Set<number>(); set.add(line.id); stationServices.set(sid, set);
      }
      lines = city.meta.lines.filter((l) => l.type !== 'tour' && l.type !== 'air').map((l) => ({ id: l.id, name: l.name, mode: l.type, color: l.color, stopNames: l.serviceStopNames ?? l.stopNames, shape: l.shape }));
      const saved = await loadContext(city.meta.name,!!city.meta.privateWeld);
      if (id !== attachId) return; // another city opened meanwhile
      activeWeld=city.meta.privateWeld;
      ctx = saved ? sanitizeContext(saved, city.meta.name) : demo ? sanitizeContext(demo, city.meta.name) : emptyContext(city.meta.name);
      if(city.meta.privateWeld)ctx=projectWeldContext(ctx,city.meta.privateWeld);
      syncDefinitionViews(ctx); reindex(); emit();
    },

    tollFee(booth: number): { fee: number | null; source: Source } {
      const i = tollIdx.get(booth);
      if (ctx && i !== undefined) return { fee: ctx.tolls[i].fee, source: 'own' };
      const b = booths.find((x) => x.id === booth);
      if (ctx && ctx.tollDefault !== null && b && !b.unconfirmed) return { fee: ctx.tollDefault, source: 'default' };
      return { fee: null, source: null };
    },
    setTollFee(booth: number, fee: number | null, origin?: string) {
      if (!ctx) return;
      const i = tollIdx.get(booth), b = booths.find((x) => x.id === booth);
      if (!b) return;
      if (fee === null) { if (i !== undefined) ctx.tolls.splice(i, 1); }
      else if (i !== undefined) ctx.tolls[i].fee = fee;
      else ctx.tolls.push({ ref: { id: b.id, name: b.name, x: b.x, z: b.z }, fee });
      return commit(origin);
    },
    setTollDefault(fee: number | null, origin?: string) { if (ctx) { ctx.tollDefault = fee; return commit(origin); } },

    lineService(line: number) {
      const i = serviceLineIdx.get(line);
      const entry = ctx && i !== undefined ? ctx.serviceLines[i] : null;
      return entry ? { ...entry, group: ctx!.serviceGroups.find((g) => g.id === entry.groupId)?.name ?? null } : null;
    },
    addServiceGroup(name: string, members: number[] = [], origin?: string) {
      if (!ctx || !name.trim() || ctx.serviceGroups.length >= 1000) return;
      let n = 1;
      while (ctx.serviceGroups.some((g) => g.id === 'svc-' + n)) n++;
      const groupId = 'svc-' + n;
      ctx.serviceGroups.push({ id: groupId, name: name.trim().slice(0, 200) });
      for (const id of members) {
        const l = lines.find((l) => l.id === id), i = serviceLineIdx.get(id);
        if (!l) continue;
        if (i !== undefined) { if (ctx.serviceLines[i].groupId === null) ctx.serviceLines[i].groupId = groupId; }
        else ctx.serviceLines.push({ ref: { id, name: l.name, mode: l.mode }, groupId, pattern: 'unspecified', destination: '' });
      }
      return commit(origin);
    },
    renameServiceGroup(id: string, name: string, origin?: string) {
      const g = ctx?.serviceGroups.find((g) => g.id === id);
      if (g && name.trim()) { g.name = name.trim().slice(0, 200); return commit(origin); }
    },
    removeServiceGroup(id: string, origin?: string) {
      if (!ctx) return;
      ctx.serviceGroups = ctx.serviceGroups.filter((g) => g.id !== id);
      for (const l of ctx.serviceLines) if (l.groupId === id) l.groupId = null;
      ctx.serviceLines = ctx.serviceLines.filter((l) => l.groupId !== null || l.pattern !== 'unspecified' || l.destination);
      return commit(origin);
    },
    setServiceLine(line: number, data: { groupId: string | null; pattern: ServicePattern }, origin?: string) {
      if (!ctx) return;
      const l = lines.find((l) => l.id === line), i = serviceLineIdx.get(line);
      if (!l || (data.groupId !== null && !ctx.serviceGroups.some((g) => g.id === data.groupId))) return;
      const destination = i !== undefined ? ctx.serviceLines[i].destination : '';
      if (data.groupId === null && data.pattern === 'unspecified' && !destination) { if (i !== undefined) ctx.serviceLines.splice(i, 1); }
      else {
        const entry = { ref: { id: l.id, name: l.name, mode: l.mode }, ...data, destination };
        if (i !== undefined) ctx.serviceLines[i] = entry; else ctx.serviceLines.push(entry);
      }
      return commit(origin);
    },
    lineOperator(line: number): FareOperator | null {
      const i = operatorLineIdx.get(line);
      return ctx && i !== undefined ? ctx.operators.find((op) => op.id === ctx!.operatorLines[i].operatorId) ?? null : null;
    },
    addOperator(name: string, origin?: string) {
      if (!ctx || !name.trim() || ctx.operators.length >= 1000) return;
      let n = 1;
      while (ctx.operators.some((op) => op.id === 'op-' + n)) n++;
      if (!ctx.operators.length && ctx.transfer.policyVersion !== 2) ctx.transfer = { ...ctx.transfer, mode: 'operators', fallbackMode: unassignedTransferMode(ctx.transfer), policyVersion: 2 };
      ctx.operators.push({ id: 'op-' + n, name: name.trim().slice(0, 200), rule: null });
      return commit(origin);
    },
    renameOperator(id: string, name: string, origin?: string) {
      const op = ctx?.operators.find((op) => op.id === id);
      if (op && name.trim()) { op.name = name.trim().slice(0, 200); return commit(origin); }
    },
    setOperatorLogo(id: string, logo: string | null, origin?: string) {
      const op = ctx?.operators.find((op) => op.id === id);
      if (!op || (logo !== null && !validOperatorLogo(logo))) return;
      if (logo) op.logo = logo; else delete op.logo;
      return commit(origin);
    },
    setOperatorRule(id: string, rule: FareRule | null, origin?: string) {
      const op = ctx?.operators.find((op) => op.id === id);
      if (op) { op.rule = rule; return commit(origin); }
    },
    removeOperator(id: string, origin?: string) {
      if (!ctx) return;
      ctx.operators = ctx.operators.filter((op) => op.id !== id);
      for (const line of ctx.physicalLines) if (line.operatorId === id) line.operatorId = null;
      ctx.operatorLines = ctx.operatorLines.filter((l) => l.operatorId !== id);
      return commit(origin);
    },
    assignOperator(line: number, operatorId: string | null, origin?: string) {
      if (!ctx) return;
      const l = lines.find((x) => x.id === line), i = operatorLineIdx.get(line);
      if (!l || (operatorId !== null && !ctx.operators.some((op) => op.id === operatorId))) return;
      if (operatorId === null) { if (i !== undefined) ctx.operatorLines.splice(i, 1); }
      else if (i !== undefined) ctx.operatorLines[i].operatorId = operatorId;
      else ctx.operatorLines.push({ ref: { id: l.id, name: l.name, mode: l.mode }, operatorId });
      return commit(origin);
    },
    lineRule(line: number): { rule: FareRule | null; source: Source } {
      const operator = this.lineOperator(line);
      if (operator) return { rule: operator.rule, source: 'operator' };
      const i = lineIdx.get(line);
      if (ctx && i !== undefined) return { rule: ctx.fares[i].rule, source: 'own' };
      const l = lines.find((x) => x.id === line);
      const d = l && ctx?.fareDefaults[l.mode];
      return d ? { rule: d, source: 'default' } : { rule: null, source: null };
    },
    setLineRule(line: number, rule: FareRule | null, origin?: string) {
      if (!ctx) return;
      const i = lineIdx.get(line), l = lines.find((x) => x.id === line);
      if (!l) return;
      if (rule === null) { if (i !== undefined) ctx.fares.splice(i, 1); }
      else if (i !== undefined) ctx.fares[i].rule = rule;
      else ctx.fares.push({ ref: { id: l.id, name: l.name, mode: l.mode }, rule });
      return commit(origin);
    },
    setModeDefault(mode: string, rule: FareRule | null, origin?: string) {
      if (!ctx) return;
      if (rule) ctx.fareDefaults[mode] = rule; else delete ctx.fareDefaults[mode];
      return commit(origin);
    },
    setCurrency(c: Currency, origin?: string) { if (ctx) { ctx.currency = c; return commit(origin); } },
    setTransfer(tr: TransferRule, origin?: string) { if (ctx) { ctx.transfer = tr; return commit(origin); } },
    removeUnmatched() {
      if (!ctx) return;
      const dt = new Set(unmatched.tolls), df = new Set(unmatched.fares);
      ctx.tolls = ctx.tolls.filter((_, i) => !dt.has(i)); ctx.fares = ctx.fares.filter((_, i) => !df.has(i));
      const dol = new Set(unmatched.operatorLines);
      ctx.operatorLines = ctx.operatorLines.filter((_, i) => !dol.has(i));
      const dsl = new Set(unmatched.serviceLines);
      ctx.serviceLines = ctx.serviceLines.filter((_, i) => !dsl.has(i));
      return commit();
    },
    reset() { if (ctx) { ctx = { ...emptyContext(ctx.city), currency: ctx.currency, groups: ctx.groups }; syncDefinitionViews(ctx); return commit(); } },
    exportJson: () => JSON.stringify(ctx, null, 2),
    /** replaces this city's context with the file's (validated) content; returns the file's city name */
    importJson(text: string) {
      if (!ctx) throw new Error(t('Open a city first'));
      const raw = JSON.parse(text);
      const had = ctx.groups;
      ctx = sanitizeContext(raw, ctx.city);
      if(ctx.groups===undefined && had){ctx.groups=had;ctx.lineDefinitions=migrateLineDefinitions(had,ctx.physicalLines);syncDefinitionViews(ctx);} // legacy files say nothing about groups
      void commit();
      return typeof raw.city === 'string' ? raw.city : '';
    },

    /** toll fees along a driving route */
    tollCost(r: Route): TollCost | null {
      if (!r.tolls?.length) return null;
      const fees = r.tolls.map((tp) => ({ booth: tp.booth, name: tp.name, ...this.tollFee(tp.booth) }));
      return { ...tollTotal(fees.map((f) => f.fee)), fees };
    },
    /** fare of a transit route: ride distance along the line, transfers by the city's rule */
    rideSections(l: Leg) { return sectionParts(l, ctx?.physicalLines ?? []); },
    transitCounts(r: Route) {
      const legs = r.legs.filter(l => l.kind === 'ride' && l.line);
      const operators = legs.flatMap(l => this.rideSections(l).map(p => p.conflict ? null : p.assigned ? p.operatorId : this.lineOperator(l.line!.id)?.id ?? null));
      return { transfers: Math.max(0, legs.filter(l => !l.through).length - 1), ...countOperatorChanges(operators) };
    },
    fareCost(r: Route): FareCost | null {
      if (!ctx || r.mode !== 'transit') return null;
      let elapsed = 0;
      const rides: FareCost['rides'] = [], input: Parameters<typeof journeyFare>[0] = [];
      for (const l of r.legs) {
        if (l.kind === 'ride' && l.line) {
          const parts = perOperatorPricing(ctx.transfer) ? this.rideSections(l) : sectionParts(l, []);
          let offset = 0;
          for (const [i, part] of parts.entries()) {
            const op = part.assigned ? ctx.operators.find((o) => o.id === part.operatorId) : this.lineOperator(l.line.id);
            const rr = part.assigned ? { rule: op?.rule ?? null, source: op ? 'operator' as const : null } : this.lineRule(l.line.id);
            const group=this.groupOf(l.line.id), corridor=ctx.physicalLines.find(p=>p.id===part.lineIds[0]);
            const name=part.names.join(' / ')||group?.name||l.line.name, km=part.distance/1000;
            const color=corridor?corridorColor(corridor,lines,activeWeld?.satColor):group?.corridor?corridorColor(group.corridor,lines,activeWeld?.satColor):lines.find(x=>x.id===group?.whole[0])?.color??l.line.color;
            const boardAt = elapsed + (l.wait ?? 0) + (l.dist > 0 ? offset / l.dist * (l.ride ?? 0) : 0);
            const { rule, source } = part.conflict ? { rule: null, source: null } : rr;
            input.push({ operatorId: op?.id, label: name, mode: l.line.mode, km, boardAt, rule });
            rides.push({ name, color, mode: l.line.mode, km, source, operator: op?.name ?? null, operatorId: op?.id, logo: op?.logo, through: i > 0 || !!l.through, conflict: part.conflict, grade: part.grades.join(' / '), assigned: part.assigned });
            offset += part.distance;
          }
        }
        elapsed += l.time;
      }
      if (!input.length) return null;
      return { ...journeyFare(input, ctx.transfer), rides };
    },
  };
}
export type ContextStore = ReturnType<typeof createContextStore>;

/** a money input with the city's currency symbol on its side */
export function moneyField(store: ContextStore, attrs: string, v: number | null, ph = '') {
  const c = store.currency(), sym = `<i>${esc(c.symbol)}</i>`;
  const step = c.decimals ? (1 / 10 ** c.decimals).toString() : '1';
  return `<span class="money${c.position === 'after' ? ' after' : ''}">${c.position === 'before' ? sym : ''}<input type="number" inputmode="decimal" min="0" step="${step}" ${attrs} value="${v ?? ''}" placeholder="${esc(ph)}">${c.position === 'after' ? sym : ''}</span>`;
}
/** parse a money input: blank → null, rounded to the currency's decimals */
export function parseMoney(store: ContextStore, s: string): number | null {
  if (s.trim() === '') return null;
  const v = Number(s), k = 10 ** store.currency().decimals;
  return Number.isFinite(v) && v >= 0 ? Math.round(v * k) / k : null;
}

// ------------------------------------------------------------------ editor sheet

type Tab = 'currency' | 'tolls' | 'operators' | 'fares' | 'physical' | 'backup';
const svg = (d: string) => `<svg viewBox="0 0 24 24"><path d="${d}"/></svg>`;
const CLOSE = 'M19 6.4 17.6 5 12 10.6 6.4 5 5 6.4 10.6 12 5 17.6 6.4 19l5.6-5.6 5.6 5.6 1.4-1.4-5.6-5.6z';

export function createContextEditor(store: ContextStore, hooks: { flyTo: (x: number, z: number) => void; toast: (s: string) => void; onOpen: () => void; physicalRequest: (message: object) => void; physicalPreview: (geometry: XY[][], kind: 'section' | 'service') => void; physicalClear: () => void }) {
  const el = document.createElement('aside');
  el.id = 'ctx'; el.className = 'card'; el.hidden = true;
  el.innerHTML = '<div class="ctx-wrap"></div>';
  document.body.appendChild(el);
  const wrap = el.querySelector('.ctx-wrap') as HTMLElement;
  const sheet = bottomSheet(el, { scroll: () => (el.querySelector('.ctx-body') as HTMLElement) ?? wrap, snaps: ['half', 'full'], peek: () => 0, onDismiss: () => close() });
  const st = { tab: 'tolls' as Tab, editing: '' as string, q: '', draft: null as FareRule | null };

  const phys = { id: null as string | null, editing: false, name: '', color: '' as string, mode: 'metro' as string, whole: new Set<number>(), track: true, reselect:false, operatorId: null as string | null, anchors: [null, null] as (RailAnchor | null)[], candidates: [] as PhysicalCandidate[], chosen: new Set<number>(), combined: null as PhysicalCandidate|null, history: new Map<string,PhysicalMember>(),
    members: new Map<string, PhysicalMember>(), unmatched: [] as PhysicalMember[], request: 0, action: '', picking: -1, error: false, busy: false };
  const resetPhysical = () => {
    phys.id = null; phys.editing = false; phys.name = '';phys.color=''; phys.mode = 'metro'; phys.whole.clear(); phys.track=true;phys.reselect=false; phys.operatorId = null; phys.anchors = [null, null];
    phys.candidates = []; phys.chosen.clear(); phys.combined=null; phys.history.clear(); phys.members.clear(); phys.unmatched = []; phys.picking = -1; phys.error = false; phys.busy = false; phys.request++; hooks.physicalClear();
  };
  const editDefinition = (id:string) => {
    const d=store.definitionById(id); if(!d)return;
    resetPhysical();phys.id=d.id;phys.editing=true;phys.name=d.name;phys.whole=new Set(d.lines.map(r=>r.id));
    const l=d.corridor;phys.track=!!l;phys.mode=l?.mode??d.lines[0]?.mode??'metro';
    if(l){phys.operatorId=l.operatorId;phys.color=l.color??'';phys.members=new Map(l.members.map(m=>[m.key,structuredClone(m)]));phys.history=new Map(phys.members);physicalRequest('physicalInspect',{paths:physicalPaths(l)});}
  };
  const readPhysical = () => {
    phys.name = el.querySelector<HTMLInputElement>('[data-physical-name]')?.value ?? phys.name;
    phys.color=el.querySelector<HTMLInputElement>('[data-physical-color]')?.value.trim()??phys.color;
    const value = el.querySelector<HTMLSelectElement>('[data-physical-operator]')?.value;
    if (value !== undefined) phys.operatorId = value || null;
  };
  const physicalRequest = (action: string, data: object) => {
    phys.action = action; phys.busy = true; phys.error = false;
    hooks.physicalRequest({ type: action, id: ++phys.request, mode: phys.mode, ...data }); render();
  };
  const selectedPaths = ():PhysicalPath[] => [...phys.chosen].sort((a,b)=>a-b).flatMap(i=>{const p=phys.candidates[i];return p?[{path:p.path,...(p.sourceId!==undefined?{sourceId:p.sourceId}:{}),...(p.direction?{direction:p.direction}:{})}]:[];});
  const combineSelection=()=>{
    for(const [k,m] of phys.members)phys.history.set(k,structuredClone(m));
    phys.combined=null;
    if(!phys.chosen.size){phys.members.clear();hooks.physicalClear();return render();}
    return physicalRequest('physicalCombine',{paths:selectedPaths()});
  };
  const applyCombined=(candidate:PhysicalCandidate, saved:PhysicalMember[]=[])=>{
    phys.combined=candidate;
    const result=reconcilePhysicalRanges(candidate.matches,candidate.distance,[...phys.members.values()],[...phys.history.values(),...saved]);
    phys.members=result.members;
    phys.combined={...candidate,matches:result.ranges};
    phys.unmatched=saved.filter(m=>!phys.members.has(m.key)&&!candidate.matches.some(r=>r.ref.id===m.ref.id));
    hooks.physicalPreview(candidate.geometry,'section');
  };
  const cur = () => store.currency();
  const moneyIn = (attrs: string, v: number | null, ph = '') => moneyField(store, attrs, v, ph);
  const money = (s: string) => parseMoney(store, s);

  let renderedTab: Tab | null = null;
  function render() {
    const c = store.ctx;
    if (!c) { wrap.innerHTML = ''; return; }
    // re-rendering replaces the scroll area: keep the reader's place unless the tab changed
    const keep = renderedTab === st.tab ? wrap.querySelector('.ctx-body')?.scrollTop ?? 0 : 0;
    renderedTab = st.tab;
    const tabs: [Tab, string][] = [['tolls', t('Tolls')], ['operators', t('Operators')], ['fares', t('Transit fares')], ['physical', t('Through-running lines')], ['currency', t('Currency')], ['backup', t('Backup')]];
    wrap.innerHTML = `
      <div class="ctx-head" data-sheet-drag><div><b>${t('Tolls, fares & currency')}</b></div>
        <button class="icon-btn" data-close aria-label="${t('Close')}">${svg(CLOSE)}</button></div>
      <div class="ctx-tabs" role="tablist">${tabs.map(([tb, l]) => `<button role="tab" data-tab="${tb}" class="${st.tab === tb ? 'on' : ''}">${l}</button>`).join('')}</div>
      <div class="ctx-body">${st.tab === 'currency' ? currencyTab() : st.tab === 'tolls' ? tollsTab() : st.tab === 'operators' ? faresTab(true) : st.tab === 'fares' ? faresTab() : st.tab === 'physical' ? physicalTab() : backupTab()}</div>`;
    for(const checkbox of wrap.querySelectorAll<HTMLInputElement>('[data-physical-mixed]'))checkbox.indeterminate=true;
    if (keep) wrap.querySelector('.ctx-body')!.scrollTop = keep;
  }

  // ---------------------------------------------------------------- currency
  function currencyTab() {
    const c = cur();
    const preset = CURRENCIES.find((p) => p.code === c.code && p.symbol === c.symbol);
    return `<p class="ctx-intro">${t('Used for every toll and fare in this city.')}</p>
      <div class="ctx-presets">${CURRENCIES.map((p) => `<button class="chip-btn${preset?.code === p.code ? ' on' : ''}" data-preset="${p.code}"><b>${esc(p.symbol)}</b> ${p.code}</button>`).join('')}<button class="chip-btn${preset ? '' : ' on'}" data-preset="custom">${t('Custom')}</button></div>
      <div class="ctx-form">
        <label>${t('Code')}<input data-cur="code" value="${esc(c.code)}" maxlength="12"></label>
        <label>${t('Symbol')}<input data-cur="symbol" value="${esc(c.symbol)}" maxlength="8"></label>
        <label>${t('Decimals')}<select data-cur="decimals">${[0, 1, 2, 3].map((d) => `<option ${c.decimals === d ? 'selected' : ''}>${d}</option>`).join('')}</select></label>
        <label>${t('Symbol position')}<select data-cur="position"><option value="before" ${c.position === 'before' ? 'selected' : ''}>${t('Before amount')}</option><option value="after" ${c.position === 'after' ? 'selected' : ''}>${t('After amount')}</option></select></label>
        <label class="ctx-check"><input type="checkbox" data-cur="space" ${c.space ? 'checked' : ''}> ${t('Space between symbol and amount')}</label>
      </div>
      <div class="ctx-preview"><span class="muted small">${t('Preview')}</span><b>${esc(fmtMoney(1234.5, c))}</b><b>${esc(fmtMoney(1450, c))}</b></div>`;
  }

  // ---------------------------------------------------------------- tolls
  const boothName = (b: Booth) => b.name || (b.unconfirmed ? t('Toll lanes') : t('Toll booth'));
  const boothCount = () => { const own = store.booths.filter((b) => store.tollFee(b.id).source === 'own').length; return tn(store.booths.length, '{n} booth', '{n} booths') + (own ? ` · ${t('{n} with their own fee', { n: own })}` : ''); };
  function tollsTab() {
    const c = store.ctx!, bs = store.booths;
    if (!bs.length) return `<div class="ctx-empty">${t('This city has no toll booths.')}</div>${orphanNote()}`;
    const q = st.q.toLowerCase();
    const list = bs.filter((b) => !q || boothName(b).toLowerCase().includes(q) || b.road.toLowerCase().includes(q));
    return `<p class="ctx-intro">${t('Map files don\'t include tolls. Directions add the ones you set here.')}</p>
      <div class="ctx-row ctx-default"><div><b>${t('Default fee')}</b><div class="muted small">${t('For booths without their own fee')}</div></div>${moneyIn('data-toll-default', c.tollDefault, t('Not set'))}</div>
      <div class="ctx-sub"><span>${boothCount()}</span>${bs.length > 6 ? `<input type="search" class="ctx-search" data-q placeholder="${t('Filter booths')}" value="${esc(st.q)}">` : ''}</div>
      <div class="ctx-list">${list.map((b) => {
        const own = store.tollFee(b.id), def = c.tollDefault;
        return `<div class="ctx-row" data-booth-row="${b.id}"><button class="ctx-name" data-fly="${b.x},${b.z}" title="${t('Show on map')}"><span><b>${esc(b.name || b.road || t('Unnamed road'))}</b>${b.name || b.unconfirmed ? `<span class="muted small">${esc([b.name && (b.road || t('Unnamed road')), b.unconfirmed && t('no booth building')].filter(Boolean).join(' · '))}</span>` : ''}</span></button>
          ${moneyIn(`data-booth="${b.id}"`, own.source === 'own' ? own.fee : null, def !== null && !b.unconfirmed ? t('{fee} default', { fee: fmtMoney(def, cur()) }) : '')}</div>`;
      }).join('') || `<div class="ctx-empty">${t('No booth matches.')}</div>`}</div>${orphanNote()}`;
  }

  // ---------------------------------------------------------------- fares
  function ruleEditor(key: string, r: FareRule, canRemove: string) {
    const kmIn = (attr: string, v: number | null, ph = '') => `<span class="km"><input type="number" inputmode="decimal" min="0" step="0.1" ${attr} value="${v ?? ''}" placeholder="${ph}"><i>km</i></span>`;
    const samples = [3, 10, 20, 40].map((km) => `<span><small>${km} km</small>${esc(fmtMoney(fareFor(r, km), cur()))}</span>`).join('');
    return `<div class="rule-ed" data-rule="${esc(key)}">
      <div class="re-line"><span>${t('Base fare')}</span>${moneyIn('data-f="base"', r.base)}</div>
      <div class="re-line"><span>${t('Base fare covers the first')}</span>${kmIn('data-f="included"', r.includedKm)}</div>
      ${r.tiers.map((ti, i) => `<div class="re-tier"><span>${t('then +')}</span>${moneyIn(`data-t="${i}" data-k="amount"`, ti.amount)}<span>${t('every')}</span>${kmIn(`data-t="${i}" data-k="everyKm"`, ti.everyKm)}<span>${t('up to')}</span>${kmIn(`data-t="${i}" data-k="uptoKm"`, ti.uptoKm, t('no limit'))}<button class="icon-btn sm" data-del-tier="${i}" aria-label="${t('Remove surcharge')}">${svg(CLOSE)}</button></div>`).join('')}
      <button class="link-btn" data-add-tier>${t('+ Add distance surcharge')}</button>
      <div class="re-samples" title="${t('Fare for a single ride of this length')}">${samples}</div>
      <div class="re-actions">${canRemove ? `<button class="pill ghost" data-rule-remove>${canRemove}</button>` : ''}<span></span><button class="pill ghost" data-rule-cancel>${t('Cancel')}</button><button class="pill primary" data-rule-save>${t('Save')}</button></div>
    </div>`;
  }
  function faresTab(operatorsOnly = false) {
    const c = store.ctx!, tr = c.transfer, fallbackMode = unassignedTransferMode(tr);
    const modes = MODE_ORDER.filter((m) => store.lines.some((l) => l.mode === m));
    if (!operatorsOnly && !modes.length) return `<div class="ctx-empty">${t('This city has no transit lines.')}</div>${orphanNote()}`;
    const fareTxt = (r: FareRule | null) => (r ? esc(describeRule(r, cur())) : `<span class="muted">${t('Not set')}</span>`);
    const transfer = `<div class="ctx-card"><b>${t('Transfers')}</b>
      <div class="seg" role="radiogroup">${([['separate', t('Pay every ride')], ['max', t('One ticket')], ['integrated', t('Distance-integrated')], ['operators', t('Per Operators')]] as const).map(([m, l]) => `<button role="radio" data-tmode="${m}" class="${tr.mode === m ? 'on' : ''}" aria-checked="${tr.mode === m}">${l}</button>`).join('')}</div>
      <p class="muted small">${tr.mode === 'operators' ? t('Pay one distance-based fare per continuous operator segment, even when changing vehicles within the same operator.') : tr.mode === 'separate' ? t('Each boarding pays its line’s full fare, as in the base game.') : tr.mode === 'max' ? t('A journey pays once: a transfer to a dearer line pays only the difference.') : t('A journey pays the highest base fare once, plus that line’s distance surcharge over the total distance ridden (like Seoul’s integrated fares).')}</p>
      ${tr.mode === 'operators' ? `<div class="ctx-form"><label>${t('Unassigned line policy')}<select data-tfallback><option value="separate" ${fallbackMode === 'separate' ? 'selected' : ''}>${t('Pay every ride')}</option><option value="max" ${fallbackMode === 'max' ? 'selected' : ''}>${t('One ticket')}</option><option value="integrated" ${fallbackMode === 'integrated' ? 'selected' : ''}>${t('Distance-integrated')}</option></select></label></div>` : ''}
      ${fallbackMode === 'separate' ? '' : `<div class="ctx-form two"><label>${t('Transfer window')}<span class="km"><input type="number" min="0" data-tw value="${tr.windowMin ?? ''}" placeholder="${t('no limit')}"><i>${t('min')}</i></span></label><label>${t('Max transfers')}<input type="number" min="0" max="20" data-tm value="${tr.maxTransfers ?? ''}" placeholder="${t('no limit')}"></label></div><p class="muted small">${t('Measured from the first boarding, using the estimated travel times.')}</p>`}
    </div>`;
    const lineRow = (l: CityLine) => {
      const k = 'line:' + l.id, r = store.lineRule(l.id), op = store.lineOperator(l.id), def = c.fareDefaults[l.mode];
      return `<div class="ctx-row fare-row" id="ctx-line-${l.id}"><div><span class="bullet" style="background:${l.color}"></span><b>${esc(l.name)}</b><div class="small">${op ? esc(op.name) : r.source === 'own' ? fareTxt(r.rule) : r.source === 'default' ? `<span class="muted">${t('Uses the default')}</span>` : `<span class="muted">${t('Not set')}</span>`}</div></div><div class="ctx-fare-controls">${c.operators.length ? `<select data-line-op="${l.id}" aria-label="${esc(t('Operator for {line}', { line: l.name }))}"><option value="">${t('No operator')}</option>${c.operators.map((o) => `<option value="${esc(o.id)}" ${op?.id === o.id ? 'selected' : ''}>${esc(o.name)}</option>`).join('')}</select>` : ''}${op || st.editing === k ? '' : `<button class="pill" data-edit="${k}">${r.source === 'own' ? t('Edit') : t('Custom fare')}</button>`}</div></div>
        ${!op && st.editing === k ? ruleEditor(k, st.draft!, r.source === 'own' ? (def ? t('Use default') : t('Remove fare')) : '') : ''}`;
    };
    const operatorCards = operatorsOnly ? c.operators.map((op) => {
      const key = 'operator:' + op.id, members = store.lines.filter((l) => store.lineOperator(l.id)?.id === op.id);
      const physical = c.physicalLines.filter(l => l.operatorId === op.id);
      const memberIds = new Set([...members.map(l => l.id), ...physical.flatMap(l => l.members.filter(m => m.enabled).map(m => m.ref.id))]);
      return `<div class="ctx-group"><div class="ctx-row fare-row default"><div><b>${op.logo ? `<img class="operator-logo" src="${esc(op.logo)}" alt="">` : ''}${esc(op.name)}</b><div class="small">${fareTxt(op.rule)} · ${tn(memberIds.size, '{n} line', '{n} lines')}</div></div>${st.editing === key ? '' : `<button class="pill" data-edit="${key}">${op.rule ? t('Edit') : t('Set fare')}</button>`}</div>
        ${st.editing === key ? ruleEditor(key, st.draft!, op.rule ? t('Remove fare') : '') : ''}
        <div class="ctx-row ctx-operator-edit"><label><span class="muted small">${t('Operator name')}</span><input data-op-name="${esc(op.id)}" maxlength="200" value="${esc(op.name)}"></label><button class="link-btn" data-rename-op="${esc(op.id)}">${t('Save')}</button><button class="link-btn" data-remove-op="${esc(op.id)}">${t('Remove operator')}</button></div>
        <div class="ctx-row"><label class="pill">${t('Operator logo')}<input type="file" data-op-logo="${esc(op.id)}" accept="image/png,image/jpeg,image/webp" hidden></label>${op.logo ? `<button class="link-btn" data-remove-logo="${esc(op.id)}">${t('Remove logo')}</button>` : ''}</div>
        <div class="ctx-gh"><b>${t('Physical lines')}</b></div>${physical.map(l => `<div class="ctx-row"><b>${esc(l.name)}</b><span class="muted small">${esc(modeLabel(l.mode))}</span></div>`).join('') || `<div class="ctx-empty">${t('No physical lines yet.')}</div>`}
        ${members.map(lineRow).join('')}</div>`;
    }).join('') : '';
    if (operatorsOnly) return `<p class="ctx-intro">${t('Group lines by operator, or set fares for unassigned lines by mode and by line. Distance surcharges use the distance actually ridden along the line.')}</p>
      <div class="ctx-card"><b>${t('Operators')}</b><p class="muted small">${t('With Per Operators selected, consecutive rides on the same operator share one base fare. Other policies use the line fare for each boarding.')}</p>
        <div class="ctx-operator-add"><input data-new-op maxlength="200" aria-label="${t('Operator name')}" placeholder="${t('Operator name')}"><button class="pill primary" data-add-op>${t('Add operator')}</button></div></div>
      ${operatorCards}${transfer}<button class="pill" data-tab="fares">${t('Transit fares')}</button>${orphanNote()}`;
    return `<p class="ctx-intro">${t('Group lines by operator, or set fares for unassigned lines by mode and by line. Distance surcharges use the distance actually ridden along the line.')}</p><button class="pill primary" data-tab="operators">${t('Operators')} · ${t('Set fare')}</button>${transfer}
      ${modes.map((m) => {
        const ls = store.lines.filter((l) => l.mode === m && !store.lineOperator(l.id)).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
        const dk = 'mode:' + m, def = c.fareDefaults[m] ?? null;
        return `<div class="ctx-group"><div class="ctx-gh"><img src="${iconDataUrl(m)}" alt=""><b>${esc(modeLabel(m))}</b><span class="muted small">${tn(ls.length, '{n} line', '{n} lines')}</span></div>
          <div class="ctx-row fare-row default"><div><b>${esc(t(c.operators.length ? UNASSIGNED_MODE_LABEL : ALL_MODE_LABEL, { mode: getLang() === 'en' ? modeLabel(m).toLowerCase() : modeLabel(m) }))}</b><div class="small">${fareTxt(def)}</div></div>${st.editing === dk ? '' : `<button class="pill" data-edit="${dk}">${def ? t('Edit') : t('Set fare')}</button>`}</div>
          ${st.editing === dk ? ruleEditor(dk, st.draft!, def ? t('Remove default') : '') : ''}
          ${ls.map(lineRow).join('')}</div>`;
      }).join('')}${orphanNote()}`;
  }

  const colorChoices = () => definitionColorOptions(store.lines,[...phys.whole,...[...phys.members.values()].filter(m=>m.enabled).map(m=>m.ref.id)]);
  const paletteButtons = () => colorChoices().map(o=>`<button type="button" class="ctx-line-swatch" data-line-color="${o.color}" aria-label="${o.color}" aria-pressed="${o.color===phys.color.toLowerCase()}" style="background:${o.color}"></button>`).join('') || `<span class="muted small">${t('Select member services to choose a colour.')}</span>`;
  const updatePalette = () => {const palette=el.querySelector<HTMLElement>('.ctx-line-palette'); if(palette)palette.innerHTML=paletteButtons();};
  function physicalTab() {
    const c = store.ctx!;
    const items = store.definitions.map(d => {
      const l=d.corridor, op = c.operators.find(o => o.id === l?.operatorId), refs=definitionRefs(d);
      return `<div class="ctx-row"><div><b>${esc(d.name)}</b><div class="muted small">${l ? esc(op?.name || t('No operator'))+' · ' : ''}${esc(modeLabel(l?.mode??refs[0]?.mode??'other'))} · ${tn(refs.length, '{n} service', '{n} services')}</div></div><button class="pill" data-physical-edit="${esc(d.id)}">${t('Edit')}</button></div>`;
    }).join('');
    if (!phys.editing) return `<p class="ctx-intro">${t('Define a through-running line by its actual track section; group its operating services here.')}</p><div class="ctx-row ctx-default"><b>${t('Through-running lines')}</b><button class="pill primary" data-physical-new>${t('Add through-running line')}</button></div>${items || `<div class="ctx-empty">${t('No lines defined yet.')}</div>`}`;
    const old=phys.id ? store.definitionById(phys.id) : undefined;
    const rail=RAIL_MODES.includes(phys.mode as RailMode);
    const stations = store.physicalStations.filter((s) => s.modes.includes(phys.mode as RailMode)).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    const anchors = old && old.corridor && !phys.reselect ? `<div class="ctx-row"><b>${t('Through-running track section')}</b><button class="pill" data-line-reselect>${t('Change track route')}</button></div>` : `<div class="ctx-card"><b>${t('Through-running track section')}</b>${phys.anchors.map((v, i) => `<div class="ctx-physical-anchor"><label><span class="muted small">${i === 0 ? t('Start station or track') : i === phys.anchors.length - 1 ? t('End station or track') : t('Waypoint')}</span><select data-physical-anchor="${i}"><option value="">${t('Choose station')}</option>${v && 'track' in v ? `<option value="track" selected>${t('Track {n}', { n: v.track })}</option>` : ''}${stations.map((s) => `<option value="${s.id}" ${v && 'station' in v && v.station === s.id ? 'selected' : ''}>${esc(s.name || t('Stop {n}', { n: s.id }))}</option>`).join('')}</select></label><button class="pill" data-physical-pick="${i}">${phys.picking === i ? t('Select on map') : t('Pick track on map')}</button>${i > 0 && i < phys.anchors.length - 1 ? `<button class="icon-btn sm" aria-label="${t('Remove')}" data-physical-drop-anchor="${i}">${svg(CLOSE)}</button>` : ''}</div>`).join('')}
      ${phys.anchors.length < 8 ? `<button class="link-btn" data-physical-via>${t('Add waypoint')}</button>` : ''}
      <button class="pill primary" data-physical-find ${phys.busy || phys.anchors.some((a) => !a) ? 'disabled' : ''}>${t('Find track routes')}</button>${phys.picking >= 0 ? `<p class="muted small">${t('Click a real rail segment on the map.')}</p>` : ''}</div>`;
    const candidate = phys.combined;
    const candidates = phys.candidates.length ? `<div class="ctx-card"><b>${t('Track route candidates')}</b><p class="muted small">${t('Select multiple track routes, including either direction.')}</p><div class="muted small">${phys.chosen.size} / ${phys.candidates.length}${candidate ? ' · '+(candidate.distance/1000).toFixed(2)+' km' : ''}</div><button class="link-btn" data-physical-select-all>${t('Select all')}</button><button class="link-btn" data-physical-add-path>${t('Add another path')}</button>${phys.candidates.map((r, i) => `<button class="ctx-physical-candidate${phys.chosen.has(i) ? ' on' : ''}" aria-pressed="${phys.chosen.has(i)}" data-physical-choice="${i}"><span>${phys.chosen.has(i)?'✓ ':''}${t('Route {n}', { n: i + 1 })}${r.direction ? ' · '+t(r.direction==='forward'?'Forward':'Reverse') : ''}${r.sourceId !== undefined ? ` · ${t('Recorded service #{n}', { n: r.sourceId })}` : ''}</span><b>${(r.distance / 1000).toFixed(2)} km</b><small>${tn(r.path.length, '{n} track section', '{n} track sections')}</small></button>`).join('')}</div>` : '';
    const ranges = candidate ? `<div class="ctx-card"><b>${t('Services using this track')}</b><p class="muted small">${t('Each service is shown once. Its checkbox controls every overlapping range; use Show service path to inspect the whole route.')}</p>${groupPhysicalRanges(candidate.matches,candidate.distance).map(({range:r,sharedDistance,coverage}) => {
      const id=r.ref.id,members=groupMembers(candidate.matches,phys.members,id);
      const enabled=members.every(m=>m.enabled),mixed=members.some(m=>m.enabled)&&!enabled;
      const grade=members.every(m=>m.grade===members[0]?.grade)?members[0]?.grade??'':'';
      return `<div class="ctx-physical-range"><div class="ctx-physical-range-top"><label><input type="checkbox" data-physical-member="${id}" ${enabled?'checked':''} ${mixed?'data-physical-mixed':''}><b>#${id} · ${esc(r.ref.name)}</b></label><button class="link-btn" data-physical-run="${id}">${t('Show service path')}</button></div><div class="muted small">${(sharedDistance / 1000).toFixed(2)} km · ${t('{n}% shared track', { n: Math.round(coverage * 100) })}</div><input data-physical-grade="${id}" maxlength="200" aria-label="${t('Service class')}" placeholder="${t('Service class')}" value="${esc(grade)}"></div>`;
    }).join('') || `<div class="ctx-empty">${t('No recorded service overlaps this track.')}</div>`}
      <button class="link-btn" data-physical-preview-section>${t('Show physical line')}</button></div>` : '';
    const colorPicker=`<div class="ctx-physical-colors"><div class="ctx-line-palette" role="group" aria-label="${t('Colour')}">${paletteButtons()}</div><input data-physical-color maxlength="7" pattern="#[0-9a-fA-F]{6}" placeholder="#RRGGBB" aria-label="${t('Colour')}" value="${esc(phys.color)}"></div>`;
    const whole=store.lines.filter(l=>l.mode===phys.mode).sort((a,b)=>Number(phys.whole.has(b.id))-Number(phys.whole.has(a.id))||a.name.localeCompare(b.name,undefined,{numeric:true}));
    const wholePicker=`<details class="ctx-card"${!phys.track?' open':''}><summary><b>${t('Whole-service members')}</b> · ${phys.whole.size}</summary><div class="lg-pick">${whole.map(l=>`<label><input type="checkbox" data-whole-service="${l.id}"${phys.whole.has(l.id)?' checked':''}><i class="swatch" style="background:${l.color}"></i><span>${esc(l.name)}</span></label>`).join('')}</div></details>`;
    return `<div class="ctx-row ctx-default"><button class="pill" data-physical-cancel>${t('Back')}</button><b>${phys.id ? t('Edit through-running line') : t('Add through-running line')}</b></div>
      <div class="ctx-form ctx-physical-form"><label>${t('Name')}<input data-physical-name maxlength="200" value="${esc(phys.name)}"></label><label>${t('Mode')}<select data-physical-mode ${old?.corridor ? 'disabled' : ''}>${[...new Set([...RAIL_MODES,...store.lines.map(l=>l.mode)])].map(m => `<option value="${m}" ${phys.mode === m ? 'selected' : ''}>${esc(modeLabel(m))}</option>`).join('')}</select></label>
      ${rail&&!old?.corridor?`<label class="ctx-check"><input type="checkbox" data-line-track${!phys.track?' checked':''}> ${t('Group whole services without a track section')}</label>`:''}
      ${phys.track&&rail?`<label>${t('Colour')}${colorPicker}</label><label>${t('Operator')}<select data-physical-operator><option value="">${t('No operator')}</option>${c.operators.map((o) => `<option value="${esc(o.id)}" ${phys.operatorId === o.id ? 'selected' : ''}>${esc(o.name)}</option>`).join('')}</select></label>`:''}</div>
      ${phys.track&&rail?anchors+(phys.busy?`<div class="ctx-empty">${t('Finding track routes…')}</div>`:'')+(phys.error?`<div class="ctx-empty">${t('No compatible track route found.')}</div>`:'')+candidates+ranges:''}${wholePicker}
      <div class="ctx-row">${phys.id ? `<button class="pill danger" data-physical-remove>${t('Remove line')}</button>` : ''}<button class="pill primary" data-physical-save ${(phys.track ? !!candidate : phys.whole.size>=2) && !phys.busy ? '' : 'disabled'}>${t('Save')}</button></div>`;
  }

  // ---------------------------------------------------------------- backup
  function backupTab() {
    const c = store.ctx!;
    const nd = Object.keys(c.fareDefaults).length;
    const n = c.tolls.length + c.fares.length + nd + c.operators.length + c.operatorLines.length + c.serviceGroups.length + c.serviceLines.length + c.throughLinks.length + c.physicalLines.length + (c.tollDefault !== null ? 1 : 0);
    const big = (k: number, one: string, other: string) => `<span>${tn(k, one, other).replace(k.toLocaleString(locale()), `<b>${k.toLocaleString(locale())}</b>`)}</span>`;
    return `<p class="ctx-intro">${t('Prices are kept in this browser and stay when you open a newer map of the same city. Export them to back them up or share them.')}</p>
      <div class="ctx-card"><div class="ctx-stats">${big(c.tolls.length, '{n} toll fee', '{n} toll fees')}${big(c.fares.length, '{n} line fare', '{n} line fares')}${big(nd, '{n} mode default', '{n} mode defaults')}${big(c.operators.length, '{n} operator', '{n} operators')}${big(c.operatorLines.length, '{n} operator assignment', '{n} operator assignments')}${big(store.definitions.length, '{n} line', '{n} lines')}</div>
      <div class="muted small">${t('Last changed {date}', { date: new Date(c.updated).toLocaleString(locale()) })}</div></div>
      <div class="ctx-actions"><button class="pill primary" data-export ${n || c.groups?.length ? '' : 'disabled'}>${t('Export JSON')}</button><label class="pill">${t('Import JSON')}<input type="file" accept=".json,application/json" data-import hidden></label><button class="pill danger" data-reset ${n ? '' : 'disabled'}>${t('Clear all')}</button></div>
      ${orphanNote()}`;
  }
  function orphanNote() {
    const u = store.unmatched, n = u.tolls.length + u.fares.length + u.operatorLines.length + u.serviceLines.length;
    if (!n) return '';
    const names = [...u.tolls.map((i) => store.ctx!.tolls[i].ref.name || t('unnamed booth')), ...u.fares.map((i) => store.ctx!.fares[i].ref.name), ...u.operatorLines.map((i) => store.ctx!.operatorLines[i].ref.name), ...u.serviceLines.map((i) => store.ctx!.serviceLines[i].ref.name)].slice(0, 6);
    return `<div class="ctx-orphans"><b>${tn(n, '{n} saved price not found in this export', '{n} saved prices not found in this export')}</b><div class="small">${names.map(esc).join(', ')}${n > 6 ? '…' : ''}. ${t('They are kept in case the booth or line comes back.')}</div><button class="link-btn" data-drop-orphans>${t('Remove them')}</button></div>`;
  }

  // ---------------------------------------------------------------- events
  const ruleFromEditor = (box: HTMLElement): FareRule => {
    const val = (s: string) => (box.querySelector(s) as HTMLInputElement | null)?.value ?? '';
    const n = (s: string) => { const v = Number(val(s)); return val(s).trim() !== '' && Number.isFinite(v) && v >= 0 ? v : null; };
    return {
      base: money(val('[data-f="base"]')) ?? 0,
      includedKm: n('[data-f="included"]') ?? 0,
      tiers: st.draft!.tiers.map((_, i) => ({ amount: money(val(`[data-t="${i}"][data-k="amount"]`)) ?? 0, everyKm: n(`[data-t="${i}"][data-k="everyKm"]`) ?? 0, uptoKm: n(`[data-t="${i}"][data-k="uptoKm"]`) })),
    };
  };
  el.addEventListener('click', async (e) => {
    const tg = e.target as HTMLElement, c = store.ctx;
    if (!c) return;
    if (tg.closest('[data-close]')) return close();
    const tab = (tg.closest('[data-tab]') as HTMLElement | null)?.dataset.tab as Tab | undefined;
    if (tab) { if (st.tab === 'physical' && tab !== 'physical') resetPhysical(); st.tab = tab; st.editing = ''; st.q = ''; return render(); }
    const fly = (tg.closest('[data-fly]') as HTMLElement | null)?.dataset.fly;
    if (fly) { const [x, z] = fly.split(',').map(Number); sheet.to('half'); return hooks.flyTo(x, z); }
    const preset = (tg.closest('[data-preset]') as HTMLElement | null)?.dataset.preset;
    if (preset) { const p = CURRENCIES.find((x) => x.code === preset); await store.setCurrency(p ? { ...p } : { ...cur(), code: 'CUSTOM' }, 'ed'); render(); if (!p) (el.querySelector('[data-cur="symbol"]') as HTMLInputElement)?.select(); return; }
    const tm = (tg.closest('[data-tmode]') as HTMLElement | null)?.dataset.tmode as TransferRule['mode'] | undefined;
    if (tm) { const fallbackMode = unassignedTransferMode(c.transfer); await store.setTransfer({ ...c.transfer, mode: tm, policyVersion: 2, ...(tm === 'operators' ? { fallbackMode } : {}) }, 'ed'); return render(); }
    if (tg.closest('[data-physical-new]')) { resetPhysical(); phys.editing = true; return render(); }
    const editPhysical = tg.closest<HTMLElement>('[data-physical-edit]')?.dataset.physicalEdit;
    if (editPhysical) {
      editDefinition(editPhysical); return render();
    }
    if(tg.closest('[data-line-reselect]')){if(phys.busy)return;readPhysical();phys.reselect=true;phys.anchors=[null,null];return render();}
    if (tg.closest('[data-physical-cancel]')) { resetPhysical(); return render(); }
    const pick = tg.closest<HTMLElement>('[data-physical-pick]')?.dataset.physicalPick;
    if (pick !== undefined) { if(phys.busy)return;readPhysical(); phys.picking = +pick; phys.request++; return render(); }
    const removeVia = tg.closest<HTMLElement>('[data-physical-drop-anchor]')?.dataset.physicalDropAnchor;
    if (removeVia !== undefined) { readPhysical(); phys.anchors.splice(+removeVia, 1); phys.picking = -1; return render(); }
    if (tg.closest('[data-physical-via]')) { readPhysical(); phys.anchors.splice(phys.anchors.length - 1, 0, null); return render(); }
    if (tg.closest('[data-physical-find]')) {
      readPhysical(); if (phys.anchors.some((v) => !v)) return;
      phys.picking = -1;
      return physicalRequest('physicalCandidates', { anchors: phys.anchors });
    }
    const choice = tg.closest<HTMLElement>('[data-physical-choice]')?.dataset.physicalChoice;
    if (choice !== undefined) { readPhysical(); if(phys.busy)return;const i=+choice;if(phys.chosen.has(i))phys.chosen.delete(i);else if(phys.chosen.size<30)phys.chosen.add(i);return combineSelection(); }
    if(tg.closest('[data-physical-select-all]')){readPhysical();if(phys.busy)return;phys.chosen=new Set(phys.candidates.slice(0,30).map((_,i)=>i));return combineSelection();}
    if(tg.closest('[data-physical-add-path]')){if(phys.busy)return;readPhysical();phys.reselect=true;phys.anchors=[null,null];return render();}
    const run = tg.closest<HTMLElement>('[data-physical-run]')?.dataset.physicalRun;
    if (run !== undefined) { readPhysical(); const id=Number(run); if (phys.combined?.matches.some(r=>r.ref.id===id)) physicalRequest('physicalRun', { run:id }); return; }
    if (tg.closest('[data-physical-preview-section]')) { const p = phys.combined; if (p) hooks.physicalPreview(p.geometry, 'section'); return; }
    const swatch=tg.closest<HTMLElement>('[data-line-color]')?.dataset.lineColor;
    if(swatch){readPhysical();phys.color=swatch;return render();}
    if (tg.closest('[data-physical-save]')) {
      readPhysical(); const candidate = phys.combined;
      if (phys.color&&!/^#[0-9a-f]{6}$/i.test(phys.color)){el.querySelector<HTMLInputElement>('[data-physical-color]')?.reportValidity();return;}
      if ((phys.track&&!candidate) || (!phys.track&&phys.whole.size<2) || !phys.name.trim()) { el.querySelector<HTMLInputElement>('[data-physical-name]')?.focus(); return; }
      await store.saveDefinition({id:phys.id??undefined,name:phys.name,ids:[...phys.whole],...(phys.track&&candidate?{corridor:{mode:phys.mode as RailMode,operatorId:phys.operatorId,...(phys.color?{color:phys.color}:{}),path:selectedPaths()[0].path,...(selectedPaths().length>1||selectedPaths()[0].sourceId!==undefined||selectedPaths()[0].direction!==undefined?{paths:selectedPaths()}:{}),members:[...phys.members.values(),...phys.unmatched]}}:{})},'ed');
      resetPhysical(); return render();
    }
    if (tg.closest('[data-physical-remove]') && phys.id) {
      if (!confirm(t('Remove this line? Its service routes will not change.'))) return;
      await store.removeDefinition(phys.id, 'ed'); resetPhysical(); return render();
    }
    const removeLogo = tg.closest<HTMLElement>('[data-remove-logo]')?.dataset.removeLogo;
    if (removeLogo) { await store.setOperatorLogo(removeLogo, null, 'ed'); return render(); }
    if (tg.closest('[data-add-op]')) {
      const input = el.querySelector<HTMLInputElement>('[data-new-op]')!;
      if (!input.value.trim()) { input.focus(); return; }
      st.editing = ''; await store.addOperator(input.value, 'ed'); return render();
    }
    const rename = (tg.closest<HTMLElement>('[data-rename-op]'))?.dataset.renameOp;
    if (rename) {
      const input = [...el.querySelectorAll<HTMLInputElement>('[data-op-name]')].find((i) => i.dataset.opName === rename)!;
      if (!input.value.trim()) { input.focus(); return; }
      await store.renameOperator(rename, input.value, 'ed'); return render();
    }
    const remove = (tg.closest<HTMLElement>('[data-remove-op]'))?.dataset.removeOp;
    if (remove) {
      if (!confirm(t('Remove this operator? Its lines will use their previous fares.'))) return;
      st.editing = ''; await store.removeOperator(remove, 'ed'); return render();
    }
    const edit = (tg.closest('[data-edit]') as HTMLElement | null)?.dataset.edit;
    if (edit) {
      const [kind, id] = edit.split(':');
      const r = kind === 'mode' ? c.fareDefaults[id] : kind === 'operator' ? c.operators.find((op) => op.id === id)?.rule : store.lineRule(+id).rule;
      st.editing = edit; st.draft = structuredClone(r ?? { base: 0, includedKm: 0, tiers: [] });
      render(); (el.querySelector('[data-rule] input') as HTMLInputElement | null)?.select(); return;
    }
    const box = tg.closest('[data-rule]') as HTMLElement | null;
    if (box) {
      const key = box.dataset.rule!, [kind, id] = key.split(':');
      const save = (r: FareRule | null) => (kind === 'mode' ? store.setModeDefault(id, r, 'ed') : kind === 'operator' ? store.setOperatorRule(id, r, 'ed') : store.setLineRule(+id, r, 'ed'));
      if (tg.closest('[data-add-tier]')) { st.draft = ruleFromEditor(box); const last = st.draft.tiers.at(-1); st.draft.tiers.push({ amount: last?.amount ?? 0, everyKm: last?.everyKm ?? 5, uptoKm: null }); if (last && last.uptoKm === null) last.uptoKm = Math.max(st.draft.includedKm, 0) + 40; return render(); }
      const del = (tg.closest('[data-del-tier]') as HTMLElement | null)?.dataset.delTier;
      if (del !== undefined) { st.draft = ruleFromEditor(box); st.draft.tiers.splice(+del, 1); return render(); }
      if (tg.closest('[data-rule-cancel]')) { st.editing = ''; return render(); }
      if (tg.closest('[data-rule-remove]')) { st.editing = ''; await save(null); return render(); }
      if (tg.closest('[data-rule-save]')) {
        const r = ruleFromEditor(box);
        r.tiers = r.tiers.filter((x) => x.everyKm > 0);
        st.editing = ''; await save(r); return render();
      }
    }
    if (tg.closest('[data-drop-orphans]')) { if (confirm(t('Remove saved prices that match nothing in this export? This cannot be undone.'))) { await store.removeUnmatched(); render(); } return; }
    if (tg.closest('[data-export]')) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([store.exportJson()], { type: 'application/json' }));
      a.download = `${c.city.replace(/[\\/:*?"<>|]+/g, '_')}.atlas-pricing.json`; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000); return;
    }
    if (tg.closest('[data-reset]')) { if (confirm(t('Clear all toll fees and fares for {city}? This cannot be undone. Export a backup first if you may need them.', { city: c.city }))) { await store.reset(); render(); } }
  });
  // live re-render only for fare editor previews; values save on change (blur / enter)
  el.addEventListener('input', (e) => {
    const tg = e.target as HTMLInputElement;
    if (tg.matches('[data-q]')) { st.q = tg.value; const pos = tg.selectionStart; render(); const q = el.querySelector('[data-q]') as HTMLInputElement; q.focus(); q.setSelectionRange(pos, pos); return; }
    if (tg.matches('[data-physical-name]')) { phys.name = tg.value; return; }
    if(tg.matches('[data-physical-color]')){phys.color=tg.value.trim();for(const sw of el.querySelectorAll<HTMLElement>('[data-line-color]'))sw.setAttribute('aria-pressed',String(sw.dataset.lineColor===phys.color.toLowerCase()));return;}
    if (tg.matches('[data-physical-grade]')) { for(const m of groupMembers(phys.combined?.matches??[],phys.members,tg.dataset.physicalGrade!))m.grade=tg.value; return; }
    const box = tg.closest('[data-rule]') as HTMLElement | null;
    if (box) { const r = ruleFromEditor(box); box.querySelector('.re-samples')!.innerHTML = [3, 10, 20, 40].map((km) => `<span><small>${km} km</small>${esc(fmtMoney(fareFor({ ...r, tiers: r.tiers.filter((x) => x.everyKm > 0) }, km), cur()))}</span>`).join(''); }
  });
  el.addEventListener('change', async (e) => {
    const tg = e.target as HTMLInputElement, c = store.ctx;
    if (!c) return;
    if(tg.matches('[data-line-track]')){readPhysical();phys.track=!tg.checked;return render();}
    if(tg.matches('[data-whole-service]')){readPhysical();const id=Number(tg.dataset.wholeService);if(tg.checked)phys.whole.add(id);else phys.whole.delete(id);const btn=el.querySelector<HTMLButtonElement>('[data-physical-save]');if(btn)btn.disabled=phys.track?!phys.combined:phys.whole.size<2;updatePalette();return;}
    if (tg.matches('[data-physical-mode]')) {
      readPhysical(); phys.request++;phys.busy=false;phys.error=false;hooks.physicalClear();phys.mode = tg.value; phys.whole.clear();phys.candidates=[];phys.chosen.clear();phys.combined=null;phys.members.clear();phys.history.clear(); if(!RAIL_MODES.includes(phys.mode as RailMode))phys.track=false;phys.anchors = [null, null]; phys.picking = -1; return render();
    }
    if (tg.matches('[data-physical-operator]')) { phys.operatorId = tg.value || null; return; }
    if (tg.matches('[data-physical-anchor]')) {
      readPhysical(); const i = +tg.dataset.physicalAnchor!;
      if (tg.value !== 'track') phys.anchors[i] = tg.value === '' ? null : { station: +tg.value };
      phys.picking = -1; return render();
    }
    if (tg.matches('[data-physical-member]')) { for(const m of groupMembers(phys.combined?.matches??[],phys.members,tg.dataset.physicalMember!))m.enabled=tg.checked; tg.indeterminate=false; updatePalette(); return; }
    if (tg.matches('[data-line-op]')) {
      const id = +tg.dataset.lineOp!;
      st.editing = ''; await store.assignOperator(id, tg.value || null, 'ed'); render();
      el.querySelector(`[data-line-op="${id}"]`)?.scrollIntoView({ block: 'nearest' });
      return;
    }
    if (tg.matches('[data-booth]')) {
      const id = +tg.dataset.booth!;
      await store.setTollFee(id, money(tg.value), 'ed');
      const f = store.tollFee(id);
      tg.value = f.source === 'own' ? String(f.fee) : '';
      // update the count in place: a full render would steal focus from the next field
      const span = el.querySelector('.ctx-sub > span');
      if (span) span.textContent = boothCount();
      return;
    }
    if (tg.matches('[data-toll-default]')) { await store.setTollDefault(money(tg.value), 'ed'); return render(); }
    if (tg.matches('[data-cur]')) {
      const k = tg.dataset.cur as keyof Currency, next = { ...cur() } as any;
      next[k] = k === 'space' ? tg.checked : k === 'decimals' ? +tg.value : tg.value;
      if (k === 'symbol' && !String(next.symbol).trim()) return render();
      await store.setCurrency(next, 'ed'); return render();
    }
    if (tg.matches('[data-tfallback]') && ['separate', 'max', 'integrated'].includes(tg.value)) {
      await store.setTransfer({ ...c.transfer, fallbackMode: tg.value as LegacyTransferMode, policyVersion: 2 }, 'ed'); return render();
    }
    if (tg.matches('[data-tw], [data-tm]')) {
      const v = tg.value.trim() === '' ? null : Math.max(0, Math.round(+tg.value));
      await store.setTransfer({ ...c.transfer, [tg.matches('[data-tw]') ? 'windowMin' : 'maxTransfers']: v }, 'ed'); return;
    }
    if (tg.matches('[data-op-logo]') && tg.files?.[0]) {
      const f = tg.files[0], id = tg.dataset.opLogo!; tg.value = '';
      try {
        if (!['image/png', 'image/jpeg', 'image/webp'].includes(f.type) || f.size > 4000000) throw new Error();
        const bitmap = await createImageBitmap(f);
        const canvas = document.createElement('canvas'), scale = Math.min(1, 96 / Math.max(bitmap.width, bitmap.height));
        canvas.width = Math.max(1, Math.round(bitmap.width * scale)); canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height); bitmap.close();
        const logo = canvas.toDataURL('image/png'); if (!validOperatorLogo(logo)) throw new Error();
        await store.setOperatorLogo(id, logo, 'ed'); return render();
      } catch { hooks.toast(t('Could not read operator logo.')); }
      return;
    }
    if (tg.matches('[data-import]') && tg.files?.[0]) {
      const f = tg.files[0]; tg.value = '';
      try {
        const text = await f.text(), probe = JSON.parse(text);
        if (probe?.city && probe.city !== c.city && !confirm(t('This file is for “{file}”. Apply it to {city}? Booths and lines are matched by name and position.', { file: probe.city, city: c.city }))) return;
        if ((c.tolls.length || c.fares.length || Object.keys(c.fareDefaults).length || c.tollDefault !== null || c.operators.length || c.operatorLines.length || c.serviceGroups.length || c.serviceLines.length || c.throughLinks.length || c.physicalLines.length) && !confirm(t('Replace the current pricing for {city} with the file?', { city: c.city }))) return;
        store.importJson(text);
        const u = store.unmatched;
        const n = u.tolls.length + u.fares.length + u.operatorLines.length + u.serviceLines.length;
        hooks.toast(t('Imported pricing') + (n ? ' · ' + tn(n, '{n} entry matches nothing in this map', '{n} entries match nothing in this map') : ''));
        render();
      } catch (err) { hooks.toast(t('Could not import: {err}', { err: t((err as Error).message) })); }
    }
  });
  el.addEventListener('keydown', (e) => {
    const tg = e.target as HTMLElement;
    if (e.key === 'Enter' && tg.matches('[data-new-op]')) { e.preventDefault(); el.querySelector<HTMLButtonElement>('[data-add-op]')?.click(); return; }
    if (e.key === 'Enter' && tg.matches('[data-op-name]')) { e.preventDefault(); tg.closest('.ctx-operator-edit')?.querySelector<HTMLButtonElement>('[data-rename-op]')?.click(); return; }
    if (e.key === 'Enter' && tg.closest('[data-rule]')) { e.preventDefault(); (el.querySelector('[data-rule-save]') as HTMLButtonElement).click(); }
    if (e.key === 'Escape') { if (st.editing) { st.editing = ''; render(); } else close(); }
  });
  store.on((origin) => { if (!el.hidden && origin !== 'ed') render(); });

  function open(tab?: Tab, focus?: { line?: number; booth?: number; service?: number; operator?: string; definition?:string; newLine?:{name:string;ids:number[];mode:string} }) {
    if (!store.ctx) return;
    if (tab && tab !== 'physical') resetPhysical();
    if (tab) st.tab = tab;
    st.editing = ''; st.q = '';
    if(focus?.definition){st.tab='physical';editDefinition(focus.definition);}
    if(focus?.newLine){st.tab='physical';resetPhysical();phys.editing=true;phys.name=focus.newLine.name;phys.mode=focus.newLine.mode;phys.track=RAIL_MODES.includes(phys.mode as RailMode);phys.whole=new Set(focus.newLine.ids);}
    if (focus?.operator) {
      const op = store.ctx!.operators.find(o => o.id === focus.operator);
      if (op) { st.tab = 'operators'; st.editing = 'operator:' + op.id; st.draft = structuredClone(op.rule ?? { base: 0, includedKm: 0, tiers: [] }); }
    }
    if (focus?.line !== undefined) {
      const opIds = new Set(store.ctx!.physicalLines.filter(l => l.operatorId && l.members.some(m => m.enabled && m.ref.id === focus.line)).map(l => l.operatorId!));
      const raw = store.lineOperator(focus.line); if (raw) opIds.add(raw.id);
      const op = opIds.size === 1 ? store.ctx!.operators.find(o => opIds.has(o.id)) : undefined;
      st.tab = opIds.size ? 'operators' : 'fares';
      if (opIds.size <= 1) {
        const r = op ? op.rule : store.lineRule(focus.line).rule;
        st.editing = op ? 'operator:' + op.id : 'line:' + focus.line;
        st.draft = structuredClone(r ?? { base: 0, includedKm: 0, tiers: [] });
      }
    }
    el.hidden = false; hooks.onOpen(); render(); sheet.show('full');
    if (focus?.line !== undefined || focus?.operator) requestAnimationFrame(() => { (el.querySelector('[data-rule]') ?? el.querySelector(`#ctx-line-${focus.line}`))?.scrollIntoView({ block: 'center' }); (el.querySelector('[data-rule] input') as HTMLInputElement | null)?.select(); });
    if (focus?.service !== undefined) requestAnimationFrame(() => el.querySelector(`#ctx-service-${focus.service}`)?.scrollIntoView({ block: 'center' }));
    if (focus?.booth !== undefined) requestAnimationFrame(() => { const i = el.querySelector(`[data-booth="${focus.booth}"]`) as HTMLInputElement | null; i?.scrollIntoView({ block: 'center' }); i?.focus(); });
  }
  function close() { resetPhysical(); el.hidden = true; st.editing = ''; renderedTab = null; sheet.hide(); }
  return { open, close, isOpen: () => !el.hidden, refresh: () => { if (!el.hidden) render(); },
    pickPhysical(point: XY) { if (el.hidden || st.tab !== 'physical' || phys.picking < 0) return false; physicalRequest('physicalPick', { point }); return true; },
    onPhysicalMessage(m: { id: number; action: string; error?: boolean; candidates?: PhysicalCandidate[]; anchor?: { anchor: RailAnchor; distance: number }; geometry?: XY[][]; combined?:PhysicalCandidate|null }) {
      if (el.hidden || st.tab !== 'physical' || m.id !== phys.request || m.action !== phys.action) return;
      phys.busy = false;
      if (m.action === 'physicalPick') { if (m.anchor && phys.picking >= 0) { phys.anchors[phys.picking] = m.anchor.anchor; phys.picking = -1; } else phys.error = true; }
      else if (m.action === 'physicalRun') { if (m.geometry?.length) hooks.physicalPreview(m.geometry, 'service'); }
      else if(m.action==='physicalInspect'){
        if(m.combined&&m.candidates?.length&&m.candidates.every(Boolean)){
          phys.candidates=m.candidates;phys.chosen=new Set(phys.candidates.map((_,i)=>i));applyCombined(m.combined,[...phys.history.values()]);
        }else phys.error=true;
      }else if(m.action==='physicalCombine'){
        if(m.combined)applyCombined(m.combined);else phys.error=true;
      }else{
        const incoming=m.candidates??[];
        if(!incoming.length)phys.error=true;
        else{
          const wasEmpty=!phys.candidates.length;
          for(const item of incoming)if(phys.candidates.length<30&&!phys.candidates.some(c=>JSON.stringify(c.path)===JSON.stringify(item.path)))phys.candidates.push(item);
          if(wasEmpty&&phys.candidates.length){phys.chosen.add(0);return combineSelection();}
        }
      }
      if (m.error) phys.error = true;
      render();
    },
  };
}
