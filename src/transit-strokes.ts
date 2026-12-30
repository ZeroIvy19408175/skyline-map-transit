import type { FC } from './build';
import { physicalSlices, type PhysicalLine, type TrackSlice } from './physical-lines';
import { fromLngLat, type XY } from './geo';
import { tone } from './schematic-render';
type Feature=FC['features'][number];
export interface VisualGroup {at:number;id?:string;name:string;color?:string;lines:number[]}
export interface VisualLine {id:number;color:string}
export function serviceColorOptions(lines:(VisualLine&{name:string})[],current:string){
 const seen=new Set<string>();const options:{color:string;name:string}[]=[];
 for(const l of lines){const color=valid(l.color)?.toLowerCase();if(!color||seen.has(color))continue;seen.add(color);options.push({color,name:l.name});}
 const chosen=valid(current)?.toLowerCase();if(chosen&&!seen.has(chosen))options.unshift({color:chosen,name:chosen});
 return options;
}
/** Pick colours only from member services of the current named definition, never the city's entire palette. */
export function definitionColorOptions(lines:(VisualLine&{name:string})[], ids:Iterable<number>){
 const selected=new Set(ids);
 return serviceColorOptions(lines.filter(l=>selected.has(l.id)),'');
}
const valid=(v:string|undefined)=>v&&/^#[0-9a-f]{6}$/i.test(v)?v:undefined;
const lo=(s:TrackSlice)=>Math.min(s.from,s.to),hi=(s:TrackSlice)=>Math.max(s.from,s.to), eps=1e-6;
const key=(id:number,mode:string)=>`${id}:${mode==='bus'||mode==='tour'?'road':'rail'}`;
function clip(points:XY[],from:number,to:number):XY[]{
 if(from<=eps&&to>=1-eps)return points;
 const scene=points.map(p=>fromLngLat(...p)),lens=scene.slice(1).map((p,i)=>Math.hypot(p[0]-scene[i][0],p[1]-scene[i][1])),total=lens.reduce((s,v)=>s+v,0);
 if(!total)return points;
 const out:XY[]=[];let run=0;
 for(const [i,len] of lens.entries()){
  if(len>0&&run+len>=from*total&&run<=to*total){
   const a=points[i],b=points[i+1],interp=(v:number):XY=>[a[0]+(b[0]-a[0])*v,a[1]+(b[1]-a[1])*v];
   const start=interp(Math.max(0,Math.min(1,(from*total-run)/len))),end=interp(Math.max(0,Math.min(1,(to*total-run)/len)));
   if(!out.length)out.push(start);out.push(end);
  }
  run+=len;if(run>to*total)break;
 }
 return out;
}
interface Corridor {id:string;name:string;color:string;by:Map<number,[number,number][]>}
function physicalColors(physical:PhysicalLine[],colors:Map<number,string>,satColor?:string){
 return new Map(physical.map(p=>[p.id,valid(p.color)??((p.id==='chikose-sat-local'||/^SAT$|^Sendai Automated Tramways$/i.test(p.name))?valid(satColor):undefined)??p.members.filter(m=>m.enabled).map(m=>colors.get(m.ref.id)).find(Boolean)??'#777777']));
}
export function corridorColor(p:PhysicalLine,lines:VisualLine[],satColor?:string){return physicalColors([p],new Map(lines.map(l=>[l.id,l.color])),satColor).get(p.id)!;}
/** Build display-only strokes: never mutate the raw transit source, routes or fares. */
export function transitStrokes(source:FC,groups:VisualGroup[],physical:PhysicalLine[],lines:VisualLine[],satColor?:string):FC{
 if(!groups.length&&!physical.length)return source;
 const colors=new Map(lines.map(l=>[l.id,l.color])),owned=physicalColors(physical,colors,satColor);
 const groupOf=new Map<number,VisualGroup>();for(const group of groups)for(const id of group.lines)if(!groupOf.has(id))groupOf.set(id,group);
 const corridors=new Map<number,Corridor[]>();
 for(const p of physical){
  const pathBy=new Map<number,TrackSlice[]>();for(const s of physicalSlices(p)){const xs=pathBy.get(s.id)??[];xs.push(s);pathBy.set(s.id,xs);}
  const bySeg=new Map<number,Corridor>();
  for(const m of p.members)if(m.enabled)for(const piece of m.pieces??[]){const s=piece.slice;
   for(const path of pathBy.get(s.id)??[]){if(path.a!==s.a||path.b!==s.b)continue;const a=Math.max(lo(path),lo(s)),b=Math.min(hi(path),hi(s));if(b-a<=eps)continue;
    let c=bySeg.get(s.id);if(!c){c={id:p.id,name:p.name,color:owned.get(p.id)!,by:new Map()};bySeg.set(s.id,c);const cs=corridors.get(s.id)??[];cs.push(c);corridors.set(s.id,cs);}
    const xs=c.by.get(m.ref.id)??[];xs.push([a,b]);c.by.set(m.ref.id,xs);
   }
  }
 }
 const buckets=new Map<string,Feature[]>();for(const f of source.features){const k=key(Number(f.properties.seg),String(f.properties.mode));const bucket=buckets.get(k)??[];bucket.push(f);buckets.set(k,bucket);}
 const features:Feature[]=[];
 for(const bucket of buckets.values()){
  const cs=corridors.get(Number(bucket[0].properties.seg))??[];
  if(!cs.length&&!bucket.some(f=>groupOf.has(Number(f.properties.line)))){features.push(...bucket);continue;}
  const points=new Set([0,1]);for(const c of cs)for(const f of bucket)if(!f.properties.est)for(const [a,b] of c.by.get(Number(f.properties.line))??[]){
   // Old in-memory maps may not carry canonical orientation. Never guess a clipped part.
   if(f.properties.trackReverse===undefined&&(a>eps||b<1-eps))continue;
   points.add(Math.round(a*1e6)/1e6);points.add(Math.round(b*1e6)/1e6);
  }
  const cuts=[...points].sort((a,b)=>a-b);
  for(let i=1;i<cuts.length;i++){
   const a=cuts[i-1],b=cuts[i];if(b-a<=eps)continue;const mid=(a+b)/2;
   const strokes=new Map<string,{members:Feature[];owner?:Corridor;group?:VisualGroup}>();
   for(const f of bucket){const id=Number(f.properties.line),owner=!f.properties.est?cs.find(c=>(c.by.get(id)??[]).some(([x,y])=>(f.properties.trackReverse!==undefined||x<=eps&&y>=1-eps)&&x<=mid&&mid<=y)):undefined;
    const group=!owner&&!f.properties.est?groupOf.get(id):undefined, k=owner?'p:'+owner.id:group?'g:'+group.at:'r:'+id;
    const stroke=strokes.get(k)??{members:[],owner,group};stroke.members.push(f);strokes.set(k,stroke);
   }
   const out=[...strokes.values()].sort((x,y)=>Math.min(...x.members.map(f=>Number(f.properties.offset)))-Math.min(...y.members.map(f=>Number(f.properties.offset))));
   for(const [j,s] of out.entries()){
    const ids=s.members.map(f=>Number(f.properties.line)),rep=s.group?s.members.find(f=>Number(f.properties.line)===s.group!.lines[0])??s.members[0]:s.members[0];
    const color=s.owner?.color??(s.group?valid(s.group.color)??colors.get(s.group.lines[0]):undefined)??String(rep.properties.color);
    const reverse=rep.properties.trackReverse===true,coordinates=clip(rep.geometry.coordinates as XY[],reverse?1-b:a,reverse?1-a:b);
    if(coordinates.length<2)continue;
    const estimatedGroup=rep.properties.est?groupOf.get(Number(rep.properties.line)):undefined;
    const properties={...rep.properties,color,tone:tone(color),offset:j-(out.length-1)/2,n:out.length,members:'|'+ids.join('|')+'|',...(s.owner?{physicalId:s.owner.id,definitionId:s.owner.id,name:s.owner.name}:s.group?{groupAt:s.group.at,definitionId:s.group.id??String(s.group.at),name:s.group.name}:estimatedGroup?{definitionId:estimatedGroup.id??String(estimatedGroup.at)}:{})};
    features.push({...rep,properties,geometry:{...rep.geometry,coordinates}});
   }
  }
 }
 return {...source,features};
}
