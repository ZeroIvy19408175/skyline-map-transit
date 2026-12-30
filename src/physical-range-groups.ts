import type { PhysicalRange, PhysicalMember, MemberPiece } from './physical-lines';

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

/** Preserve imported mixed settings when a larger union joins previously independent ranges.
 * Use current editor fragments before historical ones, and split only at actual overlapping
 * per-hop slice boundaries. No new path is invented and equal settings coalesce. */
export function reconcilePhysicalRanges(ranges:PhysicalRange[],distance:number,current:PhysicalMember[],historical:PhysicalMember[]){
 const defaults=new Map(groupPhysicalRanges(ranges,distance).map(g=>[g.range.ref.id,g.defaultSelected]));
 const exact=new Map(current.map(m=>[m.key,m]));
 const indexed=(ms:PhysicalMember[])=>{const by=new Map<string,{member:PhysicalMember;piece:MemberPiece}[]>();for(const member of ms)for(const piece of member.pieces??[]){const k=[member.ref.id,member.ref.mode,piece.hop,piece.piece,piece.slice.id,piece.slice.a,piece.slice.b].join(':');const a=by.get(k)??[];a.push({member,piece});by.set(k,a);}return by;};
 const recent=indexed(current),prior=indexed(historical);
 const output:PhysicalRange[]=[],members=new Map<string,PhysicalMember>(),eps=1e-6;
 const add=(r:PhysicalRange,enabled:boolean,grade:string)=>{output.push(r);members.set(r.key,{key:r.key,ref:r.ref,enabled,grade,stations:r.stations,pieces:r.pieces.map((p,i)=>({hop:p.hop,piece:p.piece,slice:r.slices[i]}))});};
 for(const r of ranges){
  const prev=exact.get(r.key)??(!current.some(m=>m.ref.id===r.ref.id&&m.ref.mode===r.ref.mode)?historical.find(m=>m.key===r.key):undefined);
  if(prev){add(r,prev.enabled,prev.grade);continue;}
  const defaultEnabled=defaults.get(r.ref.id)??r.defaultSelected;
  type Atom={slice:PhysicalRange['slices'][number];piece:PhysicalRange['pieces'][number];stops:{from?:number;to?:number};length:number;enabled:boolean;grade:string};
  const atoms:Atom[]=[];
  for(const [i,p] of r.pieces.entries()){
   const s=r.slices[i],lo=Math.min(s.from,s.to),hi=Math.max(s.from,s.to),k=[r.ref.id,r.ref.mode,p.hop,p.piece,s.id,s.a,s.b].join(':');
   const overlaps=(xs:ReturnType<typeof indexed>)=>(xs.get(k)??[]).flatMap(({member,piece})=>{const a=Math.max(lo,Math.min(piece.slice.from,piece.slice.to)),b=Math.min(hi,Math.max(piece.slice.from,piece.slice.to));return b-a>eps?[{a,b,member}]:[];});
   const now=overlaps(recent),old=overlaps(prior),cuts=[...new Set([lo,hi,...now.flatMap(x=>[x.a,x.b]),...old.flatMap(x=>[x.a,x.b])])].sort((a,b)=>s.from<s.to?a-b:b-a);
   for(let j=1;j<cuts.length;j++){
    const from=cuts[j-1],to=cuts[j],mid=(from+to)/2;if(Math.abs(from-to)<=eps)continue;
    const hits=now.filter(h=>h.a<mid&&h.b>mid),matches=hits.length?hits:old.filter(h=>h.a<mid&&h.b>mid);
    // Contradictory imported records at the same position remain separate
    // settings; matching fares still deduplicate by the physical line id.
    const settings=matches.length?[...new Map(matches.map(h=>[JSON.stringify([h.member.enabled,h.member.grade]),h.member])).values()]:[{enabled:defaultEnabled,grade:''}];
    for(const m of settings)atoms.push({slice:{...s,from,to},piece:{...p,from,to},stops:{...(Math.abs(from-s.from)<=eps&&r.pieceStops?.[i]?.from!==undefined?{from:r.pieceStops[i].from}:{}),...(Math.abs(to-s.to)<=eps&&r.pieceStops?.[i]?.to!==undefined?{to:r.pieceStops[i].to}:{})},length:(r.pieceLengths?.[i]??r.distance/Math.max(1,r.pieces.length))*Math.abs(to-from)/Math.max(eps,hi-lo),enabled:m.enabled,grade:m.grade});
   }
  }
  if(!atoms.length){add(r,defaultEnabled,'');continue;}
  if(atoms.every(a=>a.enabled===atoms[0].enabled&&a.grade===atoms[0].grade)){add(r,atoms[0].enabled,atoms[0].grade);continue;}
  const chunks:Atom[][]=[];for(const a of atoms){const last=chunks.at(-1);if(last&&last[0].enabled===a.enabled&&last[0].grade===a.grade)last.push(a);else chunks.push([a]);}
  for(const [i,chunk] of chunks.entries()){
   const first=chunk[0];
   const key=r.key+':m'+i;
   add({...r,key,slices:chunk.map(a=>a.slice),pieces:chunk.map(a=>a.piece),pieceStops:chunk.map(a=>a.stops),pieceLengths:chunk.map(a=>a.length),stations:[...new Set(chunk.flatMap(a=>[a.stops.from,a.stops.to].filter((v):v is number=>v!==undefined)))],distance:chunk.reduce((n,a)=>n+a.length,0)},first.enabled,first.grade);
  }
 }
 return {ranges:output,members};
}
