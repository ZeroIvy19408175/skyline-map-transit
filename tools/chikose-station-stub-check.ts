import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {PhysicalNetwork} from '../src/physical-lines';
import {Router} from '../src/router';
import type {CityData,CNode} from '../src/parse';
import {sanitizeContext,journeyFare} from '../src/context';
import {sectionParts,countOperatorChanges} from '../src/physical-fares';
import {continuousRides,rideTimeline} from '../src/ride-display';
const data=JSON.parse(readFileSync(process.argv[2],'utf8')),context=sanitizeContext(JSON.parse(readFileSync(process.argv[3],'utf8')),'Sendai');
const city:CityData={...data,nodes:new Map(data.nodes),segTypes:new Map(data.types),buildings:[],districts:[],parks:[],height:new Float32Array(4),water:new Float32Array(4),terrainSize:2,forest:new Uint8Array(4),forestSize:2};
const names=new Map<number,string>(data.names),stops=city.transports[0].stops;
assert.equal(names.get(stops[0]),'Kichijoji');assert.equal(names.get(stops[10]),'pungwang');
const sect=context.physicalLines.find(s=>s.name==='Metro Line 3')!;
const raw=context.operatorLines.find(v=>v.ref.id===183)!;
assert.notEqual(raw.operatorId,sect.operatorId);
const net=new PhysicalNetwork(city,undefined,names);
const routeCity:CityData={...city,nodes:new Map(city.nodes),segs:[...city.segs],segTypes:new Map(city.segTypes)};
routeCity.segTypes.set('Board access',{name:'Board access',highway:false,lanes:[{type:'Pedestrian',vType:'None',dir:'Both',pos:0,width:2,speed:.25}]});
let si=Math.max(...routeCity.segs.map(s=>s.id))+1,ni=Math.max(...routeCity.nodes.keys())+1;
const points=new Map<number,[number,number]>();
for(const st of [stops[0],stops[1],stops[10]]){
 const n=routeCity.nodes.get(st)!;const a:CNode={...n,id:ni++,x:n.x+10,z:n.z+10,srv:'Road',subsrv:'None'},b:CNode={...a,id:ni++,x:a.x+10};
 routeCity.nodes.set(a.id,a);routeCity.nodes.set(b.id,b);points.set(st,[a.x,a.z]);
 routeCity.segs.push({id:si++,sn:a.id,en:b.id,icls:'Board access',name:'Board access',width:3,customName:'',path:null,pts:[a,b]});
}
const router=new Router(routeCity,names);
for(const reverse of [false,true]){
 const from=reverse?stops[10]:stops[0],to=reverse?stops[0]:stops[10];
 const route=router.route(points.get(from)!,points.get(to)!,'transit')[0];assert.ok(route);
 const rides=route.legs.filter(l=>l.line);assert.equal(rides.length,1);const ride=rides[0];assert.equal(ride.line?.id,183);
 assert.equal(names.get(ride.stopIds![0]),names.get(from));assert.equal(names.get(ride.stopIds!.at(-1)!),names.get(to));
 ride.physicalPieces=net.ridePieces(183,ride.hopIndices!);assert.ok(ride.physicalPieces?.length);
 const parts=sectionParts(ride,context.physicalLines),opIds=parts.map(s=>s.assigned?s.operatorId:raw.operatorId);
 const fare=journeyFare(parts.map((p,i)=>({label:p.names.join('/'),km:p.distance/1000,boardAt:0,mode:'metro',operatorId:opIds[i]??undefined,rule:context.operators.find(o=>o.id===opIds[i])?.rule??null})),context.transfer);
 const summary=parts.map(p=>({name:p.names.join('/ ')||'S-Train',dist:Math.round(p.distance),sec:Math.round(p.seconds),stops:p.stops,operator:p.operatorId??raw.operatorId}));
 console.log(reverse?'pungwang → Kichijoji':'Kichijoji → pungwang', 'raw ride',Math.round(ride.ride??0),'sec,',ride.stops,'stops, sections',summary,'operator changes',countOperatorChanges(opIds).changes,'fare',fare.total,'missing',fare.missing.length);
 if(process.env.EXPECT_FIXED==='1'){
  assert.equal(parts.length,1);assert.deepEqual(parts[0].names,[]);assert.equal(parts[0].stops,ride.stops);assert.ok(Math.abs(parts[0].seconds-ride.ride!)<1e-5);assert.equal(countOperatorChanges(opIds).changes,0);
  assert.equal(fare.total,220);assert.equal(fare.total,journeyFare([{label:'S-Train',km:ride.dist/1000,boardAt:0,mode:'metro',operatorId:raw.operatorId,rule:context.operators.find(o=>o.id===raw.operatorId)!.rule}],context.transfer).total);
  const display=continuousRides(route,{sections:l=>sectionParts(l,context.physicalLines),line:()=>undefined,group:()=>undefined,operator:id=>context.operators.find(o=>o.id===id),rawOperator:()=>context.operators.find(o=>o.id===raw.operatorId),serviceGrade:()=>undefined}).filter(i=>i.kind==='ride');
  assert.equal(display.length,1);assert.equal(display[0].sections.length,1);
  const html=rideTimeline(display[0],{duration:s=>String(s/60),clock:String,platform:()=>undefined});
  assert.match(html,/S-Train/);assert.doesNotMatch(html,/Metro Line 3|Continue on the same vehicle/);
 }
}

// Different boarding stations must shorten the ride by exact routed hops;
// fares are permitted to coincide within a distance tier. Clock alignment is
// checked against each board stop's actual service offset.
const pair=[stops[0],stops[1]].map(from=>{
 const r=router.route(points.get(from)!,points.get(stops[10])!,'transit')[0];assert.ok(r);
 const l=r.legs.find(l=>l.line)!;assert.equal(l.stopIds?.[0],from);
 l.physicalPieces=net.ridePieces(183,l.hopIndices!);
 const parts=sectionParts(l,context.physicalLines);
 assert.equal(parts.reduce((n,s)=>n+s.stops,0),l.stops);
 assert.ok(Math.abs(parts.reduce((n,s)=>n+s.seconds,0)-l.ride!)<1e-5);
 const table=router.timetable().find(x=>x.id===183)!;
 const relative=(l.departure!-table.offsets[l.hopIndices![0]])/table.interval;
 assert.ok(Math.abs(relative-Math.round(relative))<1e-5);
 const f=journeyFare([{label:'S-Train',km:l.dist/1000,boardAt:0,mode:'metro',operatorId:raw.operatorId,rule:context.operators.find(o=>o.id===raw.operatorId)!.rule}],context.transfer);
 assert.equal(parts.length,1);assert.equal(parts[0].assigned,false);
 return {l,f};
});
assert.equal(pair[0].l.stops,pair[1].l.stops!+1);
assert.ok(pair[0].l.ride!>pair[1].l.ride!);
assert.deepEqual(pair[0].l.hopIndices?.slice(1),pair[1].l.hopIndices);
console.log('Different boarding stations: exact suffix hops/time, timetable offsets and actual fare tiers preserved',pair.map(x=>[x.l.from,x.l.stops,Math.round(x.l.ride!),x.f.total]));
