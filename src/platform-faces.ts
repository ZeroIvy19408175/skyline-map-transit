import type { CNode, CSeg, CSegType } from './parse';
import { nearestOnLine, type XY } from './geo';
import { hasVehicle } from './access';
export interface PlatformFace { key:string;track:number;at:XY;level:number;axis:number;lane:number }
export function platformFace(node:CNode|undefined,outgoing:number[],incoming:number[],segments:Map<number,CSeg>,types:Map<string,CSegType>,mode:string):PlatformFace|undefined{
 if(!node)return;
 const vehicle=mode==='train'?'Train':mode==='metro'?'Metro':mode==='tram'?'Tram':mode==='monorail'?'Monorail':'';if(!vehicle)return;
 const candidates=[...new Set([...outgoing.slice(0,3),...incoming.slice(-3)])].flatMap(id=>{
  const seg=segments.get(id);if(!seg||seg.path||seg.pts.length<2)return [];
  const lanes=types.get(seg.name)?.lanes.filter(l=>/Vehicle/.test(l.type)&&hasVehicle(l.vType,vehicle))??[];
  const pts=seg.pts.map(p=>[p.x,p.z] as XY),hit=nearestOnLine([node.x,node.z],pts),p=seg.pts[hit.i],q=seg.pts[hit.i+1];
  const dx=q.x-p.x,dz=q.z-p.z,length=Math.hypot(dx,dz);if(length<.01)return [];
  const cross=((node.x-hit.pt[0])*(-dz)+(node.z-hit.pt[1])*dx)/length;
  const y=p.y+(q.y-p.y)*Math.min(1,Math.hypot(hit.pt[0]-p.x,hit.pt[1]-p.z)/length),elev=Math.abs(y-node.y);
  if(elev>8||hit.d>Math.max(6,seg.width*.65))return [];
  const lane=lanes.length?lanes.reduce((a,b)=>Math.abs(a.pos-cross)<=Math.abs(b.pos-cross)?a:b).pos:Math.round(cross);
  const axis=(Math.atan2(dz,dx)+Math.PI)%Math.PI;
  return [{face:{key:seg.id+':'+lane,track:seg.id,at:[node.x,node.z] as XY,level:node.y,axis,lane},score:hit.d+elev+(/station/i.test(seg.name+' '+seg.icls)?0:20)}];
 });
 candidates.sort((a,b)=>a.score-b.score||a.face.track-b.face.track);return candidates[0]?.face;
}
export function sameCorridor(a:PlatformFace,b:PlatformFace):boolean{
 const delta=Math.abs(a.axis-b.axis),angle=Math.min(delta,Math.PI-delta);return Math.abs(a.level-b.level)<8&&angle<Math.PI/6;
}
