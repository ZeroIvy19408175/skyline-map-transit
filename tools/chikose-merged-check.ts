import {continuousRides,rideTimeline,type ContinuousRide} from '../src/ride-display';
import {sectionParts,type SectionPart} from '../src/physical-fares';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {overlayChikoseServices,satPhysicalFallback} from '../src/chikose-weld';
import {projectWeldContext} from '../src/chikose-weld-context';
import {Router,type Leg} from '../src/router';
import {PhysicalNetwork,type MemberPiece} from '../src/physical-lines';
import {emptyContext} from '../src/context';
import type {CityData,CSegType,CNode,CSeg} from '../src/parse';
import {boardsFor} from '../src/service-timetable';
// Input is a local bounded slice of the user's export, not committed private city data.
const raw=JSON.parse(readFileSync(process.argv[2], 'utf8'));
const types=new Map<string,CSegType>(raw.segs.filter((s:CSeg)=>!s.path).map((s:CSeg)=>[s.name,{name:s.name,highway:false,lanes:[{type:'Vehicle',vType:'Metro',dir:'Both',pos:0,width:3,speed:2.5}]}]));
const city:CityData={...raw,nodes:new Map(raw.nodes),segTypes:types,buildings:[],districts:[],parks:[],height:new Float32Array(4),water:new Float32Array(4),terrainSize:2,forest:new Uint8Array(4),forestSize:2};
const encoded=JSON.stringify([...city.transports]);
const newCity=overlayChikoseServices(city);
assert.ok(newCity.privateWeld);
assert.equal(newCity.transports.length,2);assert.equal(JSON.stringify(city.transports),encoded);
const sat=city.transports.find(t=>t.id===134)!;
for(const p of newCity.privateWeld.patterns){
 const t=newCity.transports.find(t=>t.id===p.id)!;
 assert.equal(t.stops.length,p.oldStops+20);
 assert.deepEqual(t.stops.slice(p.join+1,p.join+20),sat.stops.slice(1));
 assert.equal(t.stops[p.join],t.stops[p.join+20]);
}
assert.strictEqual(overlayChikoseServices({...city,name:'Other'}).transports,city.transports);
assert.strictEqual(overlayChikoseServices(newCity),newCity);
const names=new Map([[11567,'Sangonomiya'],[6801,'Sangonomiya'],[10905,'Sangonomiya'],[14896,'Matsudo'],[16075,'Ofuna'],[16258,'Kichijoji']]);
const network=new PhysicalNetwork(newCity,undefined,names);
const fallback=satPhysicalFallback(newCity.privateWeld,network.runs);
assert.ok(fallback&&fallback.members.length===2,'both through services retain physical SAT corridor');
for(const p of newCity.privateWeld.patterns){
 const pieces:MemberPiece[]=fallback.members.find(m=>m.ref.id===p.id)!.pieces!;
 assert.ok(pieces.every(q=>q.hop>=p.join&&q.hop<p.join+20));
 assert.equal(new Set(pieces.map(q=>q.hop)).size,20);
}
const c=emptyContext('Sendai');
c.operatorLines.push({ref:{id:134,name:sat.name,mode:'metro'},operatorId:'sat'});
const old=JSON.stringify(c);
const projection=projectWeldContext(c,{...newCity.privateWeld,satFallback:fallback});
assert.equal(JSON.stringify(c),old);
assert.equal(projection.physicalLines[0].operatorId,'sat');
assert.strictEqual(projectWeldContext(projection,newCity.privateWeld),projection);
const router=new Router(newCity,names);
const tt=router.timetable();
for(const p of newCity.privateWeld.patterns){
 const t=tt.find(t=>t.id===p.id)!;
 assert.equal(t.headsigns?.[p.join]?.to,'Matsudo');
 assert.equal(t.headsigns?.[p.join+20]?.to,names.get(p.terminal));
}
const a=tt.find(t=>t.id===36)!,b=tt.find(t=>t.id===241)!;
const pa=newCity.privateWeld.patterns[0],pb=newCity.privateWeld.patterns[1];
assert.ok(Math.abs(a.offsets[pa.join]-b.offsets[pb.join]-150)<1e-6);
assert.ok(!boardsFor([6801,11567,10905],tt,8*3600,projection).some(g=>g.calls.some(c=>c.line.id===134)));
console.log('Actual private-city overlay:',newCity.transports.map(t=>[t.id,t.stops.length]),'SAT path parts',fallback.path.length,'no source mutation, combined service/physical/board checks passed');
// Add isolated walk-only access stubs for the route search instead of reading a whole city's road graph.
const routeCity:CityData={...newCity,nodes:new Map(newCity.nodes),segs:[...newCity.segs],segTypes:new Map(newCity.segTypes)};
routeCity.segTypes.set('Board access',{name:'Board access',highway:false,lanes:[{type:'Pedestrian',vType:'None',dir:'Both',pos:0,width:2,speed:.25}]});
let si=Math.max(...routeCity.segs.map(s=>s.id))+1,ni=Math.max(...routeCity.nodes.keys())+1;
const points=new Map<number,[number,number]>();
for(const st of [16075,16258,14896]){
 const n=routeCity.nodes.get(st)!;
 const a:CNode={...n,id:ni++,x:n.x+10,z:n.z+10,srv:'Road',subsrv:'None'},b:CNode={...a,id:ni++,x:a.x+10};
 routeCity.nodes.set(a.id,a);routeCity.nodes.set(b.id,b);points.set(st,[a.x,a.z]);
 routeCity.segs.push({id:si++,sn:a.id,en:b.id,icls:'Board access',name:'Board access',width:3,customName:'',path:null,pts:[a,b]});
}
const r=new Router(routeCity,names);
for(const terminal of [16075,16258])for(const reverse of [false,true]){
 const start=points.get(reverse?14896:terminal)!,end=points.get(reverse?terminal:14896)!;
 const path=r.route(start,end,'transit')[0];
 assert.ok(path,'route across merged service');
 const rides=path.legs.filter(l=>l.kind==='ride');
 assert.equal(rides.length,1,'one same-train ride, not an additive through edge');
 assert.equal(rides[0].line?.id,terminal===16075?36:241);assert.equal(rides[0].transferWalk,0);
 assert.ok(rides[0].stopIds?.includes(14896));
 const ride=rides[0];
 ride.physicalPieces=network.ridePieces(ride.line!.id,ride.hopIndices!);
 assert.ok(ride.physicalPieces?.length);
 const display:ContinuousRide[]=continuousRides(path,{sections:(l:Leg):SectionPart[]=>sectionParts(l,[fallback]),line:id=>id===fallback.id?{color:fallback.color!}:undefined,group:()=>undefined,operator:()=>undefined,rawOperator:()=>undefined,serviceGrade:()=>undefined}).filter((i):i is ContinuousRide=>i.kind==='ride');
 assert.equal(display.length,1);
 assert.equal(display[0].sections.length,2);
 assert.ok(display[0].sections.some(s=>s.name==='SAT'));
 assert.ok(Math.abs(display[0].sections.reduce((n,s)=>n+s.seconds,0)-ride.ride!)<1e-5);
 assert.equal(display[0].sections.reduce((n,s)=>n+s.stops,0),ride.stops);
 const html=rideTimeline(display[0],{duration:s=>String(s/60),clock:s=>String(s),platform:()=>undefined});
 assert.equal((html.match(/tr-boarding/g)??[]).length,1);
 assert.equal((html.match(/Continue on the same vehicle/g)??[]).length,1);
 assert.equal((html.match(/ride-section-badge/g)??[]).length,2);
 console.log('single ride',rides[0].line?.id,reverse?'southbound':'northbound','seconds',Math.round(path.time));
}
