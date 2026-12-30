import type { PhysicalRange } from './physical-lines';

/** The worker calculates coverage over the union of track slices for the entire
 * raw service. Every fragment for that service carries this same union coverage.
 * Never sum fragment lengths: the same physical track can appear many times. */
export interface PhysicalRangeGroup { indexes:number[]; range:PhysicalRange; sharedDistance:number; coverage:number; defaultSelected:boolean }
export function groupPhysicalRanges(ranges:PhysicalRange[],sectionDistance:number):PhysicalRangeGroup[] {
 const byService=new Map<number,PhysicalRangeGroup>();
 for(const [i,r] of ranges.entries()){
  let group=byService.get(r.ref.id);
  if(!group){const coverage=Math.min(1,Math.max(0,r.coverage));group={indexes:[],range:r,sharedDistance:Math.max(0,sectionDistance)*coverage,coverage,defaultSelected:false};byService.set(r.ref.id,group);}
  group.indexes.push(i);group.defaultSelected ||= r.defaultSelected;
 }
 for(const group of byService.values()){
  const tracks=new Set(group.indexes.flatMap(i=>ranges[i].slices.map(s=>s.id)));
  group.defaultSelected ||= (group.coverage>=.15&&tracks.size>=2)||(tracks.size>=3&&group.sharedDistance>=100)||(group.coverage>=.75&&group.sharedDistance>=20);
 }
 return [...byService.values()];
}
/** Match by raw service identity, not a potentially huge list of fragment indices. */
export function groupMembers<T>(ranges:PhysicalRange[],members:Map<string,T>,serviceId:string|number):T[]{
 const id=Number(serviceId);return ranges.flatMap(r=>{if(r.ref.id!==id)return [];const member=members.get(r.key);return member===undefined?[]:[member];});
}
