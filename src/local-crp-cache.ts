// Only used for local developer/native CRP cache; no change to public .skysave.
import { pack, unpack, gzip } from './skysave';
import { gunzip } from './gunzip';
import type { SimData } from './sim';
export type SidecarKind='people'|'scenery';
export interface LocalCacheInfo{
 id:string; mapFile:string; fingerprint:string; savedAt:string|null;
 people:boolean; scenery:boolean; follow?:SimData['follow']; hauls?:SimData['hauls'];
}
const MAGIC=new TextEncoder().encode('SKYLCL1\0');
const MAX=96*1024*1024;
export async function encodeLocalSidecar(kind:SidecarKind,info:Pick<LocalCacheInfo,'fingerprint'|'savedAt'>,value:unknown){
 const bin:Uint8Array[]=[];const hdr=new TextEncoder().encode(JSON.stringify(pack({kind,...info,value},bin,{n:0})));
 const len=new Uint8Array(4);new DataView(len.buffer).setUint32(0,hdr.length,true);
 const bytes=await gzip([len,hdr,...bin]);const out=new Uint8Array(MAGIC.length+bytes.length);out.set(MAGIC);out.set(bytes,MAGIC.length);return out;
}
export async function decodeLocalSidecar(bytes:Uint8Array,kind:SidecarKind,info:Pick<LocalCacheInfo,'fingerprint'|'savedAt'>):Promise<unknown>{
 if(!MAGIC.every((x,i)=>bytes[i]===x))throw new Error('bad local sidecar');
 const raw=await gunzip(bytes.subarray(MAGIC.length),MAX),n=new DataView(raw.buffer,raw.byteOffset,4).getUint32(0,true);
 if(n>16*1024*1024||n+4>raw.length)throw new Error('bad local sidecar header');
 const bin=raw.subarray(n+4),body=unpack(JSON.parse(new TextDecoder().decode(raw.subarray(4,n+4))),bin,{left:bin.length}) as {kind:SidecarKind;fingerprint:string;savedAt:string|null;value:unknown};
 if(body.kind!==kind||body.fingerprint!==info.fingerprint||body.savedAt!==info.savedAt)throw new Error('local sidecar mismatch');
 return body.value;
}
export async function getLocalCache():Promise<LocalCacheInfo|null>{
 if(!['localhost','127.0.0.1','[::1]'].includes(location.hostname))return null;
 try{const r=await fetch('/api/crp-cache/info',{cache:'no-store'});return r.ok?await r.json():null;}catch{return null;}
}
export const cacheUrl=(info:LocalCacheInfo,kind:'save'|SidecarKind)=>'/api/crp-cache/'+encodeURIComponent(info.id)+'/'+kind;
