import type { CityData, CSeg } from './parse';
import type { SchemInput } from './schematic';
import type { LineRef } from './context';
import { hasVehicle } from './access';
import { nearestOnLine, type XY } from './geo';

export const RAIL_MODES = ['train', 'metro', 'monorail', 'tram'] as const;
export type RailMode = typeof RAIL_MODES[number];
export type TrackSlice = { id: number; a: number; b: number; from: number; to: number };
export type RailAnchor = { station: number } | { track: number; offset: number };
export interface RailStation { id: number; name: string; modes: RailMode[] }
export interface PhysicalRange {
  key: string; ref: LineRef; fromStop: number; toStop: number; fromName: string; toName: string;
  stations: number[]; direction: 'forward' | 'reverse'; distance: number; coverage: number; defaultSelected: boolean; slices: TrackSlice[]; pieces: { hop: number; piece: number; from: number; to: number }[]; pieceStops?: {from?:number;to?:number}[]; pieceLengths?:number[];
}
export type MemberPiece = { hop: number; piece: number; slice: TrackSlice };
export type RidePiece = MemberPiece & { length: number; /** Full length of recorded station/platform track, if applicable. */ stationTrackLength?:number; fromStation?: string; toStation?: string };
export interface PhysicalMember { key: string; ref: LineRef; enabled: boolean; grade: string; pieces?: MemberPiece[]; stations?: number[] }
export interface PhysicalPath { path: TrackSlice[]; sourceId?: number; direction?: 'forward'|'reverse' }
export interface PhysicalLine {
  id: string; name: string; mode: RailMode; operatorId: string | null; color?: string; path: TrackSlice[]; paths?: PhysicalPath[]; members: PhysicalMember[];
}
export interface PhysicalCandidate { sourceId?: number; direction?: 'forward'|'reverse'; path: TrackSlice[]; distance: number; geometry: XY[][]; matches: PhysicalRange[] }
/** Each selected route remains ordered and independently traversable. Only membership/rendering uses the union. */
export const physicalPaths = (line: Pick<PhysicalLine,'path'|'paths'>): PhysicalPath[] => line.paths?.length ? line.paths : [{path:line.path}];
export function unionTrackSlices(paths: PhysicalPath[]): TrackSlice[] {
  const buckets=new Map<string,TrackSlice[]>();
  for(const {path} of paths)for(const slice of path){const key=[slice.id,slice.a,slice.b].join(':');const arr=buckets.get(key)??[];arr.push(slice);buckets.set(key,arr);}
  const out:TrackSlice[]=[];
  for(const slices of buckets.values()){
    const first=slices[0],forward=first.to>first.from;
    const ranges=slices.map(s=>[Math.min(s.from,s.to),Math.max(s.from,s.to)]).sort((a,b)=>a[0]-b[0]), merged:number[][]=[];
    for(const r of ranges){const last=merged.at(-1);if(last&&r[0]<=last[1]+1e-6)last[1]=Math.max(last[1],r[1]);else merged.push([...r]);}
    for(const [lo,hi] of merged)out.push({...first,from:forward?lo:hi,to:forward?hi:lo});
  }
  return out;
}
export const physicalSlices = (line: Pick<PhysicalLine,'path'|'paths'>) => line.paths?.length && line.paths.length>1 ? unionTrackSlices(line.paths) : line.path;
interface Track { id: number; a: number; b: number; pts: XY[]; length: number; stationTrack:boolean; modes: Map<RailMode, Set<1 | -1>>; observed: Map<RailMode, Set<1 | -1>> }
interface RunPart { hop: number; piece: number; fromStop: number; toStop: number; slice: TrackSlice }
export interface PhysicalRun { ref: LineRef; parts: RunPart[]; stops: number[] }
interface Snap { track: number; offset: number }
interface Edge { to: string; slice: TrackSlice; cost: number; key: string }

const rounded = (n: number) => Math.round(n * 1e6) / 1e6;
const keyAt = (t: Track, offset: number) => offset <= 1e-6 ? 'n' + t.a : offset >= 1 - 1e-6 ? 'n' + t.b : 's' + t.id + ':' + rounded(offset);
const len = (p: XY[]) => p.slice(1).reduce((sum, q, i) => sum + Math.hypot(q[0] - p[i][0], q[1] - p[i][1]), 0);
const same = (a: number, b: number) => Math.abs(a - b) <= 2e-6;
const modeOf = (name: string): RailMode | undefined => (/Metro|Subway/i.test(name) ? 'metro' : /Monorail/i.test(name) ? 'monorail' : /Tram/i.test(name) ? 'tram' : /Train|Rail/i.test(name) ? 'train' : undefined);
const vehicles: Record<RailMode, string> = { train: 'Train', metro: 'Metro', monorail: 'Monorail', tram: 'Tram' };

function projected(track: Track, p: XY) {
  const hit = nearestOnLine(p, track.pts);
  return { offset: track.length > 0 ? rounded(Math.max(0, Math.min(1, hit.along / track.length))) : 0, distance: hit.d };
}

function clip(t: Track, from: number, to: number): XY[] {
  const lo = Math.min(from, to) * t.length, hi = Math.max(from, to) * t.length;
  const result: XY[] = []; let d = 0;
  for (let i = 1; i < t.pts.length; i++) {
    const a = t.pts[i - 1], b = t.pts[i], span = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (span > 0 && d + span >= lo && d <= hi) {
      const lerp = (y: number): XY => [a[0] + (b[0] - a[0]) * y, a[1] + (b[1] - a[1]) * y];
      const p = lerp(Math.max(0, (lo - d) / span)), q = lerp(Math.min(1, (hi - d) / span));
      if (!result.length) result.push(p);
      result.push(q);
    }
    d += span;
    if (d > hi) break;
  }
  return from <= to ? result : result.reverse();
}

function minHeap() {
  const queue: { key: string; cost: number }[] = [];
  return {
    push(key: string, cost: number) {
      let i = queue.push({ key, cost }) - 1;
      while (i > 0) { const p = (i - 1) >> 1; if (queue[p].cost <= cost) break; queue[i] = queue[p]; i = p; }
      queue[i] = { key, cost };
    },
    pop() {
      if (!queue.length) return null;
      const first = queue[0], end = queue.pop()!;
      if (!queue.length) return first;
      let i = 0;
      while (true) { const a = i * 2 + 1, b = a + 1; if (a >= queue.length) break; const child = b < queue.length && queue[b].cost < queue[a].cost ? b : a; if (queue[child].cost >= end.cost) break; queue[i] = queue[child]; i = child; }
      queue[i] = end; return first;
    },
  };
}

export class PhysicalNetwork {
  private tracks = new Map<number, Track>();
  readonly runs: PhysicalRun[] = [];
  private stopSnaps = new Map<string, Snap[]>();
  private stationStops = new Map<number, Map<RailMode, number[]>>();
  private names = new Map<number, string>();
  readonly stations: RailStation[] = [];

  constructor(city: CityData, schem?: SchemInput, stopNames = new Map<number, string>()) {
    this.names = stopNames;
    const segById = new Map(city.segs.map((s) => [s.id, s])), paths = new Map<string, CSeg>();
    for (const seg of city.segs) if (seg.path && !city.extras?.inferredLegs?.has(seg.id)) paths.set(seg.sn + ':' + seg.en, seg);
    const used = new Map<number, Set<RailMode>>();
    for (const tr of city.transports) {
      const mode = modeOf(tr.type); if (!mode) continue;
      tr.stops.forEach((a, i) => { for (const id of paths.get(a + ':' + tr.stops[(i + 1) % tr.stops.length])?.path ?? []) {
        const modes = used.get(id) ?? new Set<RailMode>(); modes.add(mode); used.set(id, modes);
      } });
    }
    for (const seg of city.segs) {
      if (seg.path || seg.pts.length < 2 || seg.sn === seg.en || !city.nodes.has(seg.sn) || !city.nodes.has(seg.en)) continue;
      const laneTypes = city.segTypes.get(seg.name)?.lanes ?? [], modes = new Map<RailMode, Set<1 | -1>>();
      for (const mode of RAIL_MODES) {
        const lanes = laneTypes.filter((l) => hasVehicle(l.vType, vehicles[mode]) && /Vehicle/.test(l.type));
        const directions = new Set<1 | -1>();
        for (const l of lanes) {
          if (['Forward', 'Both', 'AvoidBackward'].includes(l.dir)) directions.add(1);
          if (['Backward', 'Both', 'AvoidForward'].includes(l.dir)) directions.add(-1);
        }
        if (directions.size || used.get(seg.id)?.has(mode)) modes.set(mode, directions);
      }
      if (!modes.size) continue;
      const pts = seg.pts.map((p): XY => [p.x, p.z]);
      const a = city.nodes.get(seg.sn)!, b = city.nodes.get(seg.en)!;
      if (Math.hypot(pts[0][0] - a.x, pts[0][1] - a.z) + Math.hypot(pts.at(-1)![0] - b.x, pts.at(-1)![1] - b.z) >
          Math.hypot(pts[0][0] - b.x, pts[0][1] - b.z) + Math.hypot(pts.at(-1)![0] - a.x, pts.at(-1)![1] - a.z)) pts.reverse();
      const length = len(pts);
      // A recorded segment can connect distinct node IDs at identical coordinates.
      // Preserve the explicit topological edge, but never invent an edge between nearby nodes.
      if (length > 0.01 || (length === 0 && a.x === b.x && a.y === b.y && a.z === b.z && !!used.get(seg.id)?.size)) this.tracks.set(seg.id, { id: seg.id, a: seg.sn, b: seg.en, pts, length, stationTrack:/station[ _-]*tracks?|tracks?[ _-]*station/i.test(seg.name+' '+seg.icls), modes, observed: new Map() });
    }
    for (const tr of city.transports) {
      const mode = modeOf(tr.type); if (!mode) continue;
      const parts: RunPart[] = [];
      tr.stops.forEach((fromStop, hop) => {
        const toStop = tr.stops[(hop + 1) % tr.stops.length], a = city.nodes.get(fromStop), b = city.nodes.get(toStop);
        const ids = paths.get(fromStop + ':' + toStop)?.path?.filter((id, i, all) => !i || all[i - 1] !== id) ?? [];
        if (!a || !b || !ids.length || ids.some((id) => !segById.has(id) || !this.tracks.get(id)?.modes.has(mode))) return;
        const tracks = ids.map((id) => this.tracks.get(id)!);
        const choices = [1, -1].flatMap((initial) => {
          let previous: number | null = null;
          const slices: TrackSlice[] = [];
          for (let i = 0; i < tracks.length; i++) {
            const t = tracks[i], fwd: boolean = i === 0 ? initial === 1 : t.a === previous;
            if (i && (fwd ? t.a : t.b) !== previous) return [];
            const start = i === 0 ? projected(t, [a.x, a.z]) : null, end = i === tracks.length - 1 ? projected(t, [b.x, b.z]) : null;
            const from = start?.offset ?? (fwd ? 0 : 1), to = end?.offset ?? (fwd ? 1 : 0);
            if ((start && start.distance > 80) || (end && end.distance > 80) || (fwd ? to < from - 1e-6 : from < to - 1e-6)) return [];
            slices.push({ id: t.id, a: t.a, b: t.b, from, to });
            previous = fwd ? t.b : t.a;
          }
          const score = slices.reduce((n, s) => n + Math.abs(s.from - s.to) * this.tracks.get(s.id)!.length, 0);
          return [{ slices, score }];
        }).sort((a, b) => a.score - b.score);
        const found = choices[0];
        if (!found) return;
        const first = found.slices[0], last = found.slices.at(-1)!;
        const snap = (id: number, s: Snap) => {
          const key = mode + ':' + id, snaps = this.stopSnaps.get(key) ?? [];
          if (!snaps.some((v) => v.track === s.track && same(v.offset, s.offset))) snaps.push(s);
          this.stopSnaps.set(key, snaps);
        };
        snap(fromStop, { track: first.id, offset: first.from }); snap(toStop, { track: last.id, offset: last.to });
        found.slices.forEach((slice, piece) => {
          const t = this.tracks.get(slice.id)!, observed = t.observed.get(mode) ?? new Set<1 | -1>();
          if (same(slice.from, slice.to)) return;
          observed.add(slice.to > slice.from ? 1 : -1); t.observed.set(mode, observed);
          parts.push({ hop, piece, fromStop, toStop, slice });
        });
      });
      if (parts.length) this.runs.push({ ref: { id: tr.id, name: tr.name, mode }, parts, stops: tr.stops });
    }
    for (const line of schem?.lines ?? []) {
      const mode = RAIL_MODES.find((m) => m === line.mode); if (!mode) continue;
      line.stations.forEach((station, i) => {
        const stop = line.stopIds[i]; if (!this.stopSnaps.has(mode + ':' + stop)) return;
        const byMode = this.stationStops.get(station) ?? new Map<RailMode, number[]>();
        const ids = byMode.get(mode) ?? []; if (!ids.includes(stop)) ids.push(stop);
        byMode.set(mode, ids); this.stationStops.set(station, byMode);
      });
    }
    for (const [id, byMode] of this.stationStops) this.stations.push({ id, name: schem?.stations[id]?.name ?? '', modes: [...byMode.keys()] });
  }

  private directions(t: Track, mode: RailMode) {
    const base = t.modes.get(mode), observed = t.observed.get(mode);
    if (!base) return new Set<1 | -1>();
    return base.size === 2 || !observed?.size ? base : observed;
  }

  pick(mode: RailMode, p: XY): { anchor: RailAnchor; distance: number } | null {
    let best: { anchor: RailAnchor; distance: number } | null = null;
    for (const track of this.tracks.values()) {
      if (track.length === 0 || !this.directions(track, mode).size) continue;
      const hit = projected(track, p);
      if (hit.distance <= 100 && (!best || hit.distance < best.distance)) best = { anchor: { track: track.id, offset: hit.offset }, distance: hit.distance };
    }
    return best;
  }

  private snaps(anchor: RailAnchor, mode: RailMode): Snap[] {
    if ('station' in anchor) return (this.stationStops.get(anchor.station)?.get(mode) ?? []).flatMap((id) => this.stopSnaps.get(mode + ':' + id) ?? []);
    const t = this.tracks.get(anchor.track);
    return t && t.length > 0 && this.directions(t, mode).size && Number.isFinite(anchor.offset) && anchor.offset >= 0 && anchor.offset <= 1 ? [{ track: t.id, offset: rounded(anchor.offset) }] : [];
  }

  private graph(mode: RailMode, anchors: RailAnchor[]) {
    const targets = anchors.map((a) => this.snaps(a, mode));
    const splits = new Map<number, number[]>();
    for (const a of targets.flat()) { const t = splits.get(a.track) ?? [0, 1]; t.push(a.offset); splits.set(a.track, t); }
    const graph = new Map<string, Edge[]>();
    const add = (from: string, edge: Edge) => { const xs = graph.get(from) ?? []; xs.push(edge); graph.set(from, xs); };
    for (const t of this.tracks.values()) {
      const ds = this.directions(t, mode); if (!ds.size) continue;
      const cuts = [...new Set((splits.get(t.id) ?? [0, 1]).map(rounded))].sort((a, b) => a - b);
      for (let i = 1; i < cuts.length; i++) {
        const a = cuts[i - 1], b = cuts[i], u = keyAt(t, a), v = keyAt(t, b);
        if (u === v) continue;
        const addDir = (from: number, to: number, start: string, end: string) => add(start, { to: end, cost: Math.abs(to - from) * t.length, key: t.id + ':' + from + ':' + to, slice: { id: t.id, a: t.a, b: t.b, from, to } });
        if (ds.has(1)) addDir(a, b, u, v);
        if (ds.has(-1)) addDir(b, a, v, u);
      }
    }
    return { graph, targets: targets.map((xs) => new Set(xs.flatMap((s) => { const t = this.tracks.get(s.track); return t ? [keyAt(t, s.offset)] : []; }))) };
  }

  private shortest(graph: Map<string, Edge[]>, targets: Set<string>[], banned: Set<string>) {
    if (targets.length < 2 || targets.some((t) => !t.size)) return null;
    const count = targets.length, dist = new Map<string, number>(), prev = new Map<string, { k: string; edge: Edge }>(), heap = minHeap();
    const stateKey = (node: string, stage: number) => stage + '|' + node;
    for (const node of targets[0]) { const k = stateKey(node, 1); dist.set(k, 0); heap.push(k, 0); }
    let target = '';
    for (let v = heap.pop(); v; v = heap.pop()) {
      if (v.cost !== dist.get(v.key)) continue;
      const [s, node] = v.key.split('|'), stage = +s;
      if (stage === count) { target = v.key; break; }
      for (const edge of graph.get(node) ?? []) {
        if (banned.has(edge.key)) continue;
        const next = stateKey(edge.to, targets[stage].has(edge.to) ? stage + 1 : stage), cost = v.cost + edge.cost;
        if (cost >= (dist.get(next) ?? Infinity)) continue;
        dist.set(next, cost); prev.set(next, { k: v.key, edge }); heap.push(next, cost);
      }
    }
    if (!target) return null;
    const path: Edge[] = [];
    for (let k = target; prev.has(k);) { const p = prev.get(k)!; path.unshift(p.edge); k = p.k; }
    return path.length ? { path, distance: dist.get(target)! } : null;
  }

  private recordedPaths(mode: RailMode, anchors: RailAnchor[]) {
    const snaps = anchors.map((a) => this.snaps(a, mode));
    const out: { path: TrackSlice[]; sourceId: number; distance: number }[] = [], seen = new Set<string>();
    if (snaps.some((xs) => !xs.length)) return out;
    for (const run of this.runs.filter((r) => r.ref.mode === mode)) {
      for (let i = 0; i < run.parts.length; i++) {
        const part = run.parts[i].slice;
        for (const start of snaps[0].filter((s) => s.track === part.id && s.offset >= Math.min(part.from, part.to) - 1e-6 && s.offset <= Math.max(part.from, part.to) + 1e-6)) {
          let stage = 1, distance = 0, previous: string | null = null;
          const path: TrackSlice[] = [];
          for (let j = 0; j < run.parts.length; j++) {
            const p = run.parts[(i + j) % run.parts.length].slice, t = this.tracks.get(p.id)!;
            const from = j ? p.from : start.offset;
            if (previous && previous !== keyAt(t, from)) break;
            let to = p.to, cursor = from, fwd = to >= from;
            while (stage < snaps.length) {
              const hit = snaps[stage].filter((s) => s.track === p.id && (fwd ? s.offset >= cursor - 1e-6 && s.offset <= to + 1e-6 : s.offset <= cursor + 1e-6 && s.offset >= to - 1e-6) && (distance > 1e-6 || Math.abs(s.offset - from) > 1e-6)).sort((a, b) => fwd ? a.offset - b.offset : b.offset - a.offset)[0];
              if (!hit) break;
              cursor = hit.offset;
              if (++stage === snaps.length) { to = hit.offset; break; }
            }
            if (!same(from, to)) {
              const last = path.at(-1);
              if (last?.id === p.id && same(last.to, from) && Math.sign(last.to - last.from) === Math.sign(to - from)) last.to = to;
              else path.push({ ...p, from, to });
              distance += Math.abs(to - from) * t.length;
            }
            if (stage === snaps.length) {
              const sig = JSON.stringify(path);
              if (path.length && !seen.has(sig)) { out.push({ path, sourceId: run.ref.id, distance }); seen.add(sig); }
              break;
            }
            previous = keyAt(t, to);
          }
        }
      }
    }
    return out.sort((a, b) => a.distance - b.distance).slice(0, 6);
  }

  candidates(mode: RailMode, anchors: RailAnchor[]): PhysicalCandidate[] {
    if (anchors.length < 2 || anchors.length > 8) return [];
    const { graph, targets } = this.graph(mode, anchors), first = this.shortest(graph, targets, new Set());
    const seeds = this.recordedPaths(mode, anchors);
    if (!first) return seeds.flatMap((r) => { const result = this.inspect(mode, r.path); return result ? [{ ...result, sourceId: r.sourceId }] : []; }).slice(0, 5);
    const found = [first], seen = new Set([first.path.map((e) => e.key).join('|')]);
    const tested = new Set<string>();
    for (let i = 0; i < Math.min(found.length, 3) && found.length < 9; i++) {
      const path = found[i].path, step = Math.max(1, Math.ceil(path.length / 14));
      for (let k = 0; k < path.length; k += step) {
        const key = path[k].key; if (tested.has(key)) continue; tested.add(key);
        const alt = this.shortest(graph, targets, new Set([key]));
        if (!alt || alt.distance > first.distance * 2.5 + 1000) continue;
        const sig = alt.path.map((e) => e.key).join('|'); if (!seen.has(sig)) { found.push(alt); seen.add(sig); }
      }
    }
    const paths = found.sort((a, b) => a.distance - b.distance).slice(0, 5).flatMap((candidate) => {
      const path: TrackSlice[] = [];
      for (const edge of candidate.path) {
        const s = edge.slice, last = path.at(-1);
        if (last?.id === s.id && same(last.to, s.from) && Math.sign(last.to - last.from) === Math.sign(s.to - s.from)) last.to = s.to;
        else path.push({ ...s });
      }
      const result = this.inspect(mode, path); return result ? [result] : [];
    });
    const combined = new Map<string, PhysicalCandidate>();
    for (const seed of seeds.filter((r) => r.distance <= first.distance * 2.5 + 1000)) { const result = this.inspect(mode, seed.path); if (result) combined.set(JSON.stringify(seed.path), { ...result, sourceId: seed.sourceId }); }
    for (const candidate of paths) if (!combined.has(JSON.stringify(candidate.path))) combined.set(JSON.stringify(candidate.path), candidate);
    return [...combined.values()].slice(0, 5);
  }

  candidatePaths(mode:RailMode,anchors:RailAnchor[]):PhysicalCandidate[]{
    return [...this.candidates(mode,anchors).map(c=>({...c,direction:'forward' as const})),...this.candidates(mode,[...anchors].reverse()).map(c=>({...c,direction:'reverse' as const}))];
  }

  combine(mode:RailMode,paths:PhysicalPath[]):PhysicalCandidate|null{
    if(!paths.length||paths.length>30)return null;
    if(paths.length===1)return this.inspect(mode,paths[0].path);
    if(paths.some(p=>!this.inspect(mode,p.path)))return null;
    const path=unionTrackSlices(paths),distance=path.reduce((sum,s)=>sum+Math.abs(s.from-s.to)*this.tracks.get(s.id)!.length,0);
    return {path,distance,geometry:this.geometry(path),matches:this.matches(mode,path)};
  }

  geometry(path: TrackSlice[]): XY[][] {
    return path.flatMap((s) => { const t = this.tracks.get(s.id); return t && t.length > 0 && t.a === s.a && t.b === s.b ? [clip(t, s.from, s.to)] : []; });
  }

  ridePieces(id: number, hops: number[]): RidePiece[] | undefined {
    const run = this.runs.find((r) => r.ref.id === id);
    if (!run || !hops.length) return;
    const out: RidePiece[] = [];
    for (const hop of hops) {
      const parts = run.parts.filter((p) => p.hop === hop && this.tracks.get(p.slice.id)!.length > 0);
      if (!parts.length) return;
      for (const [i, p] of parts.entries()){const track=this.tracks.get(p.slice.id)!;out.push({ hop, piece: p.piece, slice: p.slice, length: Math.abs(p.slice.to - p.slice.from) * track.length,...(track.stationTrack?{stationTrackLength:track.length}:{}),
        ...(i === 0 && this.names.get(p.fromStop) ? { fromStation: this.names.get(p.fromStop) } : {}),
        ...(i === parts.length - 1 && this.names.get(p.toStop) ? { toStation: this.names.get(p.toStop) } : {}) });}
    }
    return out;
  }

  runGeometry(id: number, key?: string, section?: PhysicalLine): XY[][] {
    const run = this.runs.find((r) => r.ref.id === id);
    if (!run) return [];
    if (key && section) {
      const match = this.matches(section.mode, physicalSlices(section)).find((r) => r.key === key);
      if (match) return this.geometry(match.slices);
    }
    return this.geometry(run.parts.map((p) => p.slice));
  }

  inspect(mode: RailMode, path: TrackSlice[]): PhysicalCandidate | null {
    if (!path.length || path.length > 10000) return null;
    let distance = 0, prev: string | null = null;
    for (const s of path) {
      const t = this.tracks.get(s.id);
      if (!t || t.a !== s.a || t.b !== s.b || ![s.from, s.to].every((n) => Number.isFinite(n) && n >= 0 && n <= 1) || same(s.from, s.to) ||
          !this.directions(t, mode).has(s.to > s.from ? 1 : -1) || (prev && prev !== keyAt(t, s.from))) return null;
      prev = keyAt(t, s.to); distance += Math.abs(s.from - s.to) * t.length;
    }
    return { path, distance, geometry: this.geometry(path), matches: this.matches(mode, path) };
  }

  matches(mode: RailMode, path: TrackSlice[]): PhysicalRange[] {
    const byTrack = new Map<number, TrackSlice[]>();
    for (const s of path) { const xs = byTrack.get(s.id) ?? []; xs.push(s); byTrack.set(s.id, xs); }
    const matches: PhysicalRange[] = [];
    const sectionDistance = path.reduce((sum, p) => sum + Math.abs(p.to - p.from) * (this.tracks.get(p.id)?.length ?? 0), 0);
    for (const run of this.runs.filter((r) => r.ref.mode === mode)) {
      const hopBounds = new Map<number, [RunPart, RunPart]>();
      for (const part of run.parts) {
        const before = hopBounds.get(part.hop);
        if (before) before[1] = part; else hopBounds.set(part.hop, [part, part]);
      }
      const chunks: { parts: RunPart[]; direction: 'forward' | 'reverse' }[] = [];
      let current: typeof chunks[number] | null = null;
      let previous: RunPart | null = null;
      for (const part of run.parts) {
        const s = part.slice, choices = (byTrack.get(s.id) ?? []).filter((p) => p.a === s.a && p.b === s.b).flatMap((p) => {
          const lo = Math.max(Math.min(s.from, s.to), Math.min(p.from, p.to)), hi = Math.min(Math.max(s.from, s.to), Math.max(p.from, p.to));
          return hi - lo > 1e-6 ? [{ lo, hi, direction: (s.to > s.from) === (p.to > p.from) ? 'forward' as const : 'reverse' as const }] : [];
        });
        const fwd = s.to > s.from;
        const sorted = choices.sort((a, b) => fwd ? a.lo - b.lo : b.hi - a.hi);
        const merged: typeof sorted = [];
        for (const hit of sorted) { const last = merged.at(-1); if (last && hit.direction === last.direction && hit.lo <= last.hi + 1e-6 && hit.hi >= last.lo - 1e-6) { last.lo = Math.min(last.lo, hit.lo); last.hi = Math.max(last.hi, hit.hi); } else merged.push({ ...hit }); }
        if (!merged.length) { current = null; previous = part; continue; }
        for (const hit of merged) {
          const slice = { ...s, from: rounded(fwd ? hit.lo : hit.hi), to: rounded(fwd ? hit.hi : hit.lo) };
          const previousSlice = current?.parts.at(-1)?.slice, beforeTrack = previousSlice && this.tracks.get(previousSlice.id), nowTrack = this.tracks.get(slice.id);
          const adjacent = previous && (previous.hop === part.hop && previous.piece + 1 === part.piece || previous.hop + 1 === part.hop && part.piece === 0);
          const samePiece = current?.parts.at(-1)?.hop === part.hop && current?.parts.at(-1)?.piece === part.piece;
          const connected = previousSlice && beforeTrack && nowTrack && keyAt(beforeTrack, previousSlice.to) === keyAt(nowTrack, slice.from);
          if (!current || current.direction !== hit.direction || (!adjacent && !samePiece) || !connected) { current = { parts: [], direction: hit.direction }; chunks.push(current); }
          current.parts.push({ ...part, slice });
        }
        previous = part;
        if (!same(current!.parts.at(-1)!.slice.to, s.to)) current = null;
      }
      const last = chunks.at(-1), first = chunks[0];
      if (last && first !== last && first.direction === last.direction) {
        const a = last.parts.at(-1)!, b = first.parts[0], x = this.tracks.get(a.slice.id)!, y = this.tracks.get(b.slice.id)!;
        if (a.hop === run.stops.length - 1 && b.hop === 0 && b.piece === 0 && keyAt(x, a.slice.to) === keyAt(y, b.slice.from)) {
          first.parts = [...last.parts, ...first.parts]; chunks.pop();
        }
      }
      const union = new Map<number, [number, number][]>();
      for (const chunk of chunks) for (const p of chunk.parts) {
        const ranges = union.get(p.slice.id) ?? []; ranges.push([Math.min(p.slice.from, p.slice.to), Math.max(p.slice.from, p.slice.to)]); union.set(p.slice.id, ranges);
      }
      let shared = 0;
      for (const [id, ranges] of union) {
        const merged: [number, number][] = [];
        for (const range of ranges.sort((a, b) => a[0] - b[0])) { const last = merged.at(-1); if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]); else merged.push([...range]); }
        shared += merged.reduce((sum, r) => sum + (r[1] - r[0]) * this.tracks.get(id)!.length, 0);
      }
      const coverage = sectionDistance ? Math.min(1, shared / sectionDistance) : 0;
      for (const chunk of chunks) {
        const distance = chunk.parts.reduce((sum, p) => sum + Math.abs(p.slice.to - p.slice.from) * this.tracks.get(p.slice.id)!.length, 0);
        const distinct = new Set(chunk.parts.map((p) => p.slice.id)).size;
        const defaultSelected = (coverage >= 0.15 && distinct >= 2 || distinct >= 3 && distance >= 100 || sectionDistance > 0 && distance / sectionDistance >= 0.75 && distance >= 20);
        const a = chunk.parts[0], b = chunk.parts.at(-1)!, key = [run.ref.id, a.fromStop, a.hop, a.piece, a.slice.from, b.toStop, b.hop, b.piece, b.slice.to, chunk.direction].join(':');
        matches.push({ key, ref: run.ref, direction: chunk.direction, distance, coverage, defaultSelected, fromStop: a.fromStop, toStop: b.toStop, fromName: this.names.get(a.fromStop) ?? '', toName: this.names.get(b.toStop) ?? '',
          stations: [...new Set(chunk.parts.flatMap(p => {
          const all = hopBounds.get(p.hop)!;
          const ids: number[] = [];
          if (all[0]?.piece === p.piece && same(all[0].slice.from, p.slice.from)) ids.push(p.fromStop);
          if (all.at(-1)?.piece === p.piece && same(all.at(-1)!.slice.to, p.slice.to)) ids.push(p.toStop);
          return ids;
        }))], slices: chunk.parts.map((p) => p.slice), pieces: chunk.parts.map((p) => ({ hop: p.hop, piece: p.piece, from: p.slice.from, to: p.slice.to })),
          pieceStops:chunk.parts.map(p=>{const b=hopBounds.get(p.hop)!;return {...(b[0].piece===p.piece&&same(b[0].slice.from,p.slice.from)?{from:p.fromStop}:{}),...(b[1].piece===p.piece&&same(b[1].slice.to,p.slice.to)?{to:p.toStop}:{})};}),
          pieceLengths:chunk.parts.map(p=>Math.abs(p.slice.to-p.slice.from)*this.tracks.get(p.slice.id)!.length) });
      }
    }
    return matches;
  }
}
