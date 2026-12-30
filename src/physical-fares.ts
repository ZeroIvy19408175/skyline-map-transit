import { physicalPaths, physicalSlices } from './physical-lines';
import type { Leg } from './router';
import type { PhysicalLine, PhysicalMember, TrackSlice } from './physical-lines';

export interface SectionPart {
  names: string[]; lineIds: string[]; grades: string[]; seconds: number; stops: number; stopNames: string[]; estimatedTime: boolean; operatorId: string | null; distance: number; conflict: boolean; assigned: boolean; startStation?: string; endStation?: string;
}
const eps = 1e-6;
const overlap = (a: TrackSlice, b: TrackSlice) => {
  if (a.id !== b.id || a.a !== b.a || a.b !== b.b) return null;
  const lo = Math.max(Math.min(a.from, a.to), Math.min(b.from, b.to)), hi = Math.min(Math.max(a.from, a.to), Math.max(b.from, b.to));
  return hi - lo > eps ? [lo, hi] : null;
};
/** A platform-scale terminal overlap is not an additional passenger line.
 * Require a recorded platform track, one member station equal to the actual
 * boarding/alighting stop, a contiguous clip at that end of its one hop, and
 * the opposite edge of the clip at the named corridor's terminal geometry.
 * Genuine mid-ride or long non-stop corridor intervals remain chargeable. */
export function stationThroatOverlap(leg:Leg,line:PhysicalLine,member:PhysicalMember):boolean{
  const pieces=leg.physicalPieces, stops=leg.stopIds, hops=leg.hopIndices;
  if(!pieces?.length||!stops?.length||!hops?.length||member.stations?.length!==1||!member.pieces?.length||!line.path.length)return false;
  const tol=.05;
  const terminal=physicalPaths(line).flatMap(({path})=>[{s:path[0],offset:path[0].from},{s:path.at(-1)!,offset:path.at(-1)!.to}]);
  const corridor=physicalSlices(line);
  for(const atStart of [true,false]){
    const endpoint=atStart?stops[0]:stops.at(-1),hop=atStart?hops[0]:hops.at(-1);
    if(member.stations[0]!==endpoint||!member.pieces.every(p=>p.hop===hop))continue;
    const edge=atStart?pieces[0]:pieces.at(-1)!;
    if(!edge.stationTrackLength||edge.hop!==hop)continue;
    const hs=pieces.filter(p=>p.hop===hop);
    const ranges:{start:number;end:number;s:TrackSlice;from:number;to:number}[]=[];
    let total=0;
    for(const p of hs){
      const span=Math.abs(p.slice.to-p.slice.from);
      if(span<=eps)continue;
      for(const m of member.pieces.filter(m=>m.hop===p.hop&&m.piece===p.piece)){
        const inter=overlap(p.slice,m.slice);if(!inter)continue;
        for(const q of corridor){
          const common=overlap(q,m.slice);if(!common)continue;
          const lo=Math.max(inter[0],common[0]),hi=Math.min(inter[1],common[1]);if(hi-lo<=eps)continue;
          const from=p.slice.to>p.slice.from?lo:hi,to=p.slice.to>p.slice.from?hi:lo;
          const start=total+Math.abs(from-p.slice.from)/span*p.length,end=total+Math.abs(to-p.slice.from)/span*p.length;
          ranges.push({start,end,s:p.slice,from,to});
        }
      }
      total+=p.length;
    }
    ranges.sort((a,b)=>a.start-b.start||a.end-b.end);if(!ranges.length)continue;
    const first=ranges[0];let last=first,contiguous=true;
    for(const r of ranges.slice(1)){if(r.start>last.end+tol){contiguous=false;break;}if(r.end>last.end)last=r;}
    const length=last.end-first.start;
    if(!contiguous||length<=tol||length>edge.stationTrackLength+tol||total-length<=tol)continue;
    if(atStart?first.start>tol:total-last.end>tol)continue;
    const far=atStart?last:first,at=atStart?far.to:far.from;
    if(!terminal.some(t=>t.s.id===far.s.id&&t.s.a===far.s.a&&t.s.b===far.s.b&&Math.abs(t.offset-at)<2e-6))continue;
    return true;
  }
  return false;
}
export function sectionParts(leg: Leg, lines: PhysicalLine[]): SectionPart[] {
  const fallback = (): SectionPart[] => [{ names: [], lineIds:[], grades: [], seconds:leg.ride??leg.time, stops:leg.stops??0,stopNames:(leg.stopNames??[]).slice(1),estimatedTime:false,operatorId: null, distance: leg.dist, conflict: false, assigned: false }];
  if (!leg.line || !leg.physicalPieces?.length) return fallback();
  const candidates = lines.filter((l) => l.mode === leg.line!.mode).flatMap((l) => l.members.filter((m) => m.enabled && m.ref.id === leg.line!.id && m.ref.mode === leg.line!.mode && m.pieces?.length&&!stationThroatOverlap(leg,l,m)).map((m) => ({ l, m })));
  if (!candidates.length) return fallback();
  const corridors=new Map(lines.map(l=>[l,physicalSlices(l)]));
  const total = leg.physicalPieces.reduce((a, p) => a + p.length, 0), result: SectionPart[] = [];
  if (!(total > 0)) return fallback();
  const hopLengths=new Map<number,number>();
  for(const p of leg.physicalPieces)hopLengths.set(p.hop,(hopLengths.get(p.hop)??0)+p.length);
  const hopTime=new Map((leg.hopIndices??[]).map((hop,i)=>[hop,leg.hopRideTimes?.[i]]));
  const totalSeconds=leg.ride??leg.time;
  const exact=!!leg.hopRideTimes&&leg.hopRideTimes.length===leg.hopIndices?.length&&leg.physicalPieces.every(p=>hopTime.get(p.hop)!>=0)&&Math.abs(leg.hopRideTimes.reduce((a,b)=>a+b,0)-totalSeconds)<1e-5;
  let hopIndex=0;
  for (const [pieceIndex,p] of leg.physicalPieces.entries()) {
    const s = p.slice, lo = Math.min(s.from, s.to), hi = Math.max(s.from, s.to);
    const hits = candidates.flatMap(({ l, m }) => m.pieces!.filter((q) => q.hop === p.hop && q.piece === p.piece).flatMap((q) => {
      const match = overlap(s, q.slice);
      if (!match) return [];
      return corridors.get(l)!.flatMap((k) => {
        const shared = overlap(k, q.slice);
        if (!shared) return [];
        const lo = Math.max(match[0], shared[0]), hi = Math.min(match[1], shared[1]);
        return hi - lo > eps ? [{ l, m, lo, hi }] : [];
      });
    }));
    const cuts = [...new Set([lo, hi, ...hits.flatMap((h) => [h.lo, h.hi])])].sort((a, b) => s.from < s.to ? a - b : b - a);
    for (let i = 1; i < cuts.length; i++) {
      const a = cuts[i - 1], b = cuts[i], center = (a + b) / 2;
      if (Math.abs(a - b) < eps) continue;
      const active = hits.filter((h) => center > h.lo && center < h.hi);
      const names = [...new Set(active.map((h) => h.l.name))].sort(), lineIds=[...new Set(active.map(h=>h.l.id))].sort(), grades = [...new Set(active.map((h) => h.m.grade).filter(Boolean))].sort();
      const ops = [...new Set(active.map((h) => h.l.operatorId))], assigned = active.length > 0, conflict = ops.length > 1;
      const fraction=Math.abs(a-b)/(hi-lo), endHop=i===cuts.length-1&&leg.physicalPieces[pieceIndex+1]?.hop!==p.hop;
      const seconds=exact?(hopTime.get(p.hop)??0)*p.length/(hopLengths.get(p.hop)||1)*fraction:totalSeconds*p.length/total*fraction;
      const stopName=endHop?(leg.stopNames?.[hopIndex+1]??p.toStation):undefined;
      const piece: SectionPart = { names,lineIds,grades,seconds,stops:endHop?1:0,stopNames:stopName?[stopName]:[],estimatedTime:!exact||cuts.length>2, operatorId: ops.length === 1 ? ops[0] : null, distance: p.length * Math.abs(a - b) / (hi - lo) * leg.dist / total, conflict, assigned, ...(Math.abs(a - s.from) < eps && p.fromStation ? { startStation: p.fromStation } : {}), ...(Math.abs(b - s.to) < eps && p.toStation ? { endStation: p.toStation } : {}) };
      const prior = result.at(-1);
      if (prior && prior.operatorId === piece.operatorId && prior.conflict === piece.conflict && prior.assigned === piece.assigned && JSON.stringify(prior.lineIds)===JSON.stringify(piece.lineIds) && JSON.stringify(prior.names) === JSON.stringify(piece.names) && JSON.stringify(prior.grades) === JSON.stringify(piece.grades)) { prior.distance += piece.distance; prior.seconds+=piece.seconds;prior.stops+=piece.stops;prior.stopNames.push(...piece.stopNames);prior.estimatedTime||=piece.estimatedTime;prior.endStation = piece.endStation; }
      else result.push(piece);
      if(endHop)hopIndex++;
    }
  }
  for(let i=1;i<result.length;i++){if(!result[i-1].endStation||!result[i].startStation){result[i-1].estimatedTime=true;result[i].estimatedTime=true;}}
  if(result.length){const delta=totalSeconds-result.reduce((n,s)=>n+s.seconds,0);result[result.length-1].seconds+=delta;}
  return result.length ? result : fallback();
}

export function countOperatorChanges(operators: (string | null)[]) {
  let changes = 0;
  for (let i = 1; i < operators.length; i++) {
    if (operators[i - 1] && operators[i] && operators[i - 1] !== operators[i]) changes++;
  }
  return { changes, complete: operators.length > 0 && operators.every(Boolean), known: operators.some(Boolean) };
}
