import assert from 'node:assert/strict';
import { chikoseWelds } from '../src/chikose-weld';
import { Router } from '../src/router';
import type { CityData,CNode,CSeg,CSegType } from '../src/parse';
const pts:number[][]=[[7268,169,97,1114],[11567,401.555878,90.56051,1567.42358],[7247,166,97,1117],[16258,-1461,143,-4557],[10818,799,97,1847],[10905,421.0862,90.56051,1552.20435],[10892,802,97,1845],[14896,4988,111,3160]];
const nodes=new Map<number,CNode>(pts.map(([id,x,y,z])=>[id,{id,x,y,z,ug:false,srv:'PublicTransport',subsrv:'PublicTransportMetro',dist:0,og:true,elev:0}]));
for(const [id,x,y,z] of pts){const r=id+50000;nodes.set(r,{id:r,x,y,z:z+10,ug:false,srv:'Road',subsrv:'None',dist:0,og:true,elev:0});}
const rail:CSegType={name:'Metro Track',highway:false,lanes:[{type:'Vehicle',vType:'Metro',dir:'Both',pos:0,width:4,speed:2.5}]};
const road:CSegType={name:'Basic Road',highway:false,lanes:[{type:'Pedestrian',vType:'None',dir:'Both',pos:0,width:2,speed:.25}]};
let next=1;const seg=(a:number,b:number,type:string,path:number[]|null=null):CSeg=>({id:next++,sn:a,en:b,name:type,icls:type,width:8,customName:'',path,pts:[nodes.get(a)!,nodes.get(b)!]});
const transports:CityData['transports']=[{id:241,name:'Shinbundang Line',type:'Metro',color:[247,40,102],stops:[16258,7268,11567,7247]},{id:134,name:'Sendai Automated Tramways',type:'Metro',color:[1,2,3],stops:[10905,10892,14896,10818]}];
const segs:CSeg[]=[];for(const t of transports){for(let i=0;i<t.stops.length;i++){const a=t.stops[i],b=t.stops[(i+1)%t.stops.length],r=seg(a,b,rail.name);segs.push(r,seg(a,b,'Route',[r.id]),seg(a+50000,b+50000,road.name));}}
const city:CityData={name:'Sendai',generated:'',seaLevel:0,nodes,segs,buildings:[],segTypes:new Map([[rail.name,rail],[road.name,road]]),districts:[],parks:[],transports,height:new Float32Array(4),water:new Float32Array(4),terrainSize:2,forest:new Uint8Array(4),forestSize:2};
assert.equal(chikoseWelds(city).length,2);
assert.deepEqual(chikoseWelds({...city,name:'Other'}),[]);
assert.deepEqual(chikoseWelds({...city,transports:transports.slice(1)}),[]);
const names=new Map([[16258,'Kichijoji'],[7268,'Marunouchi'],[7247,'Marunouchi'],[11567,'Sangonomiya'],[10905,'Sangonomiya'],[10892,'Crossing'],[10818,'Crossing'],[14896,'Matsudo']]);
const router=new Router(city,names);
const options=router.throughCandidates().filter(c=>c.mapOnly);
assert.equal(options.length,2);
const lines=router.timetable();
assert.deepEqual(lines[0].headsigns?.[1],{to:'Matsudo'});
assert.deepEqual(lines[1].headsigns?.[3],{to:'Kichijoji'});
const from:[number,number]=[-1461,-4547], to:[number,number]=[4988,3170];
for(const [a,b] of [[from,to],[to,from]] as const){
 const r=router.route(a,b,'transit')[0];assert.ok(r);const rides=r.legs.filter(l=>l.line);
 assert.equal(rides.length,2); assert.equal(rides[1].through,true);assert.equal(rides[1].wait,0);assert.equal(rides[1].transferWalk,0);
 assert.ok(rides[1].onboardDwell!>35);assert.equal(r.time,r.legs.reduce((a,b)=>a+b.time,0));
 console.log('weld',rides.map(x=>x.line!.id),r.time,rides[1].onboardDwell);
}
console.log('private Chikose map-only weld checks passed');
