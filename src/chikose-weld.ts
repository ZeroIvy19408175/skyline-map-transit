// Private Sendai map-only service overlay; NEVER modifies CSL or game track data.
import type { CityData } from './parse';
export interface Weld {from:number;fromStop:number;joinStop:number;to:number;toJoin:number;toStop:number}
export function chikoseWelds(city:Pick<CityData,'name'|'nodes'|'transports'>):Weld[]{
 if(city.name!=='Sendai')return [];
 const a=city.transports.find(t=>t.id===241&&t.name==='Shinbundang Line'&&t.type==='Metro');
 const b=city.transports.find(t=>t.id===134&&t.name==='Sendai Automated Tramways'&&t.type==='Metro');
 if(!a||!b)return [];
 const sameSequence=(stops:number[],trip:number[])=>stops.some((_,i)=>trip.every((id,k)=>id===stops[(i+k)%stops.length]));
 if(!sameSequence(a.stops,[7268,11567,7247])||!sameSequence(b.stops,[10818,10905,10892]))return [];
 const x=city.nodes.get(11567),y=city.nodes.get(10905);
 if(!x||!y||Math.abs(x.x-401.555878)>3||Math.abs(x.z-1567.42358)>3||Math.abs(y.x-421.0862)>3||Math.abs(y.z-1552.20435)>3||Math.abs(x.y-y.y)>1)return [];
 return [{from:241,fromStop:7268,joinStop:11567,to:134,toJoin:10905,toStop:10892},
         {from:134,fromStop:10818,joinStop:10905,to:241,toJoin:11567,toStop:7247}];
}

export interface WeldPattern {id:number;name:string;join:number;added:number;oldStops:number;terminal:number}
export interface WeldOverlay {
  version:1; retired:134; patterns:WeldPattern[];satColor?:string;
  /** Derived physical SAT corridor, used to keep source operator settings as a map-only section. */
  satFallback?: import('./physical-lines').PhysicalLine;
}

/** Replace the two terminal round trips by one through round trip for each original
 * Shinbundang service. Only copied transit route pseudo-segments are added. */
export function overlayChikoseServices(city:CityData):CityData {
  if(city.privateWeld||chikoseWelds(city).length!==2)return city;
  const sat=city.transports.find(t=>t.id===134)!;
  const line36=city.transports.find(t=>t.id===36&&t.type==='Metro'&&t.name==='Shinbundang Line (Thru Service to Shonan Tramways)');
  const line241=city.transports.find(t=>t.id===241)!;
  if(!line36||sat.stops[0]!==10905||sat.stops.at(-1)!==10818||!sat.stops.includes(14896))return city;
  const source=[{line:line36,joinStop:6801,prev:15964,next:31196,terminal:16075},{line:line241,joinStop:11567,prev:7268,next:7247,terminal:16258}];
  const paths=new Map(city.segs.filter(s=>s.path?.length).map(s=>[s.sn+','+s.en,s] as const));
  const physicalIds=new Set(city.segs.filter(s=>!s.path).map(s=>s.id));
  const path=(a:number,b:number)=>paths.get(a+','+b);
  const first=path(10905,10892),last=path(10818,10905);
  if(!first?.path?.includes(28314)||!last?.path?.includes(28314))return city;
  // Require the entire local service path from the real export, not a fabricated missing arc.
  if(sat.stops.some((id,k)=>!path(id,sat.stops[(k+1)%sat.stops.length])?.path?.every(p=>physicalIds.has(p))))return city;
  if(source.some(({line,joinStop,prev,next,terminal})=>{
    const k=line.stops.indexOf(joinStop),a=city.nodes.get(joinStop),b=city.nodes.get(11567);
    return k<=0||line.stops[k-1]!==prev||line.stops[k+1]!==next||!line.stops.includes(terminal)||!a||!b||Math.hypot(a.x-b.x,a.z-b.z)>1||
      !path(prev,joinStop)?.path?.includes(28314)||!path(joinStop,next)?.path?.includes(28314);
  }))return city;
  let id=city.segs.reduce((m,s)=>Math.max(m,s.id),0)+1;
  const copied:CityData['segs']=[], patterns:WeldPattern[]=[], replacement=new Map<number,CityData['transports'][number]>();
  for(const {line,joinStop,terminal} of source){
    const join=line.stops.indexOf(joinStop),n=city.nodes.get(joinStop)!;
    const clone=(s:CityData['segs'][number],sn:number,en:number)=>({...s,id:id++,sn,en,pts:[city.nodes.get(sn)!,city.nodes.get(en)!],path:[...s.path!]});
    copied.push(clone(first,joinStop,10892),clone(last,10818,joinStop));
    const stops=[...line.stops.slice(0,join+1),...sat.stops.slice(1),joinStop,...line.stops.slice(join+1)];
    patterns.push({id:line.id,name:line.name,join,added:sat.stops.length,oldStops:line.stops.length,terminal});
    replacement.set(line.id,{...line,stops});
  }
  return {...city,segs:[...city.segs,...copied],transports:city.transports.filter(t=>t.id!==134).map(t=>replacement.get(t.id)??t),
    privateWeld:{version:1,retired:134,patterns,satColor:'#'+sat.color.map(v=>v.toString(16).padStart(2,'0')).join('')}};
}

export function satPhysicalFallback(meta:WeldOverlay,runs:import('./physical-lines').PhysicalRun[]):import('./physical-lines').PhysicalLine|undefined {
  const members=meta.patterns.flatMap(p=>{
    const run=runs.find(r=>r.ref.id===p.id);if(!run)return [];
    const parts=run.parts.filter(q=>q.hop>=p.join&&q.hop<p.join+p.added);
    if(!parts.length)return [];
    return [{key:'welded-sat-'+p.id,ref:run.ref,enabled:true,grade:'Local',pieces:parts.map(({hop,piece,slice})=>({hop,piece,slice})),stations:[...new Set(parts.flatMap(q=>[q.fromStop,q.toStop]))]}];
  });
  if(!members.length)return;
  const paths=members.flatMap(m=>m.pieces.map(p=>p.slice));
  const path=[...new Map(paths.map(p=>[JSON.stringify(p),p])).values()];
  return {id:'chikose-sat-local',name:'SAT',mode:'metro',operatorId:null,color:meta.satColor,path,members};
}
