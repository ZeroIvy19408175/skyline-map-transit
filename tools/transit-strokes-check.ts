import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {transitStrokes,serviceColorOptions} from '../src/transit-strokes';
import {toLngLat} from '../src/geo';
import type {FC} from '../src/build';
import type {PhysicalLine, TrackSlice, PhysicalMember} from '../src/physical-lines';
import {overlayChikoseServices,satPhysicalFallback} from '../src/chikose-weld';
import {PhysicalNetwork} from '../src/physical-lines';
import type {CityData,CSeg,CSegType} from '../src/parse';
const colors=[{id:1,color:'#111111'},{id:2,color:'#222222'},{id:3,color:'#333333'},{id:4,color:'#444444'}];
const f=(line:number,seg:number,offset=0,reverse=false):FC['features'][number]=>({type:'Feature',properties:{line,seg,mode:'metro',color:colors.find(c=>c.id===line)!.color,offset,trackReverse:reverse},geometry:{type:'LineString',coordinates:(reverse?[[100,0],[0,0]]:[[0,0],[100,0]]).map(([x,z])=>toLngLat(x,z))}});
const source:FC={type:'FeatureCollection',features:[f(1,10,-.5),f(2,10,.5),f(1,11),f(2,12),f(3,10,-1.5),f(4,10,1.5),f(1,90,-.5),f(2,91,.5)]};
const groups=[{at:0,name:'One',lines:[1,2]},{at:1,name:'Two',lines:[3,4]}];
const path={id:10,a:100,b:200,from:.25,to:.75};
const member=(id:number,slice:TrackSlice):PhysicalMember=>({key:'p'+id,ref:{id,name:'Line '+id,mode:'metro'},grade:'Local',enabled:true,pieces:[{hop:0,piece:0,slice}]});
const corridor:PhysicalLine={id:'sat',name:'SAT',mode:'metro',operatorId:'sat',color:'#00aa00',path:[path],members:[member(1,path),member(2,{...path,from:.75,to:.25})]};
const before=JSON.stringify(source),collapsed=transitStrokes(source,groups,[corridor],colors);
const named=collapsed.features.filter(x=>x.properties.physicalId==='sat');
assert.equal(named.length,1);assert.equal(named[0].properties.color,'#00aa00');assert.equal(named[0].properties.members,'|1|2|');
const geom=named[0].geometry.coordinates as number[][];assert.equal(geom.length,2);assert(Math.abs(geom[0][0]-toLngLat(25,0)[0])<1e-7);assert(Math.abs(geom[1][0]-toLngLat(75,0)[0])<1e-7);
assert.equal(collapsed.features.filter(x=>x.properties.groupAt===0&&x.properties.seg===10).length,2);
assert(collapsed.features.some(x=>x.properties.seg===11&&x.properties.members==='|1|'));assert(collapsed.features.some(x=>x.properties.seg===12&&x.properties.members==='|2|'));
assert(collapsed.features.some(x=>x.properties.seg===90)&&collapsed.features.some(x=>x.properties.seg===91),'different physical parallel track IDs remain separate');
assert(collapsed.features.filter(x=>x.properties.groupAt===1&&x.properties.seg===10).every(x=>x.properties.members==='|3|4|'));
assert.equal(JSON.stringify(source),before);
const rev=transitStrokes({type:'FeatureCollection',features:[f(1,10,0,true),f(2,10,0,true)]},[],[{...corridor,path:[{...path,from:.1,to:.4}],members:[member(1,{...path,from:.1,to:.4}),member(2,{...path,from:.4,to:.1})]}],colors).features.find(x=>x.properties.physicalId)!;
assert(Math.abs((rev.geometry.coordinates as number[][])[0][0]-toLngLat(40,0)[0])<1e-7);
console.log('Exact shared/reversed physical clip, branch, parallel, unrelated groups and immutable raw source pass');
if(process.argv[2]){
 const raw=JSON.parse(readFileSync(process.argv[2],'utf8'));
 // The original bounded route fixture previously used placeholder colours. Pass the exact original CSL colour.
 if(process.argv[3])raw.transports.find((t:{id:number})=>t.id===134).color=process.argv[3].match(/[0-9a-fA-F]{2}/g)!.map(s=>parseInt(s,16));
 const types=new Map<string,CSegType>(raw.segs.filter((s:CSeg)=>!s.path).map((s:CSeg)=>[s.name,{name:s.name,highway:false,lanes:[{type:'Vehicle',vType:'Metro',dir:'Both',pos:0,width:3,speed:2.5}]}]));
 const city:CityData={...raw,nodes:new Map(raw.nodes),segTypes:types,buildings:[],districts:[],parks:[],height:new Float32Array(4),water:new Float32Array(4),terrainSize:2,forest:new Uint8Array(4),forestSize:2};
 const merged=overlayChikoseServices(city);assert(merged.privateWeld?.satColor);
 const net=new PhysicalNetwork(merged),sat=satPhysicalFallback(merged.privateWeld!,net.runs)!;
 const map=new Map(merged.segs.map(s=>[s.id,s]));
 const fc:FC={type:'FeatureCollection',features:net.runs.flatMap(r=>[...new Set(r.parts.map(p=>p.slice.id))].map(id=>{const s=map.get(id)!;return {type:'Feature' as const,properties:{line:r.ref.id,seg:id,mode:'metro',offset:0,trackReverse:false,color:'#111111'},geometry:{type:'LineString',coordinates:s.pts.map(p=>toLngLat(p.x,p.z))}};}))};
 const x=transitStrokes(fc,[],[sat],merged.transports.map(t=>({id:t.id,color:'#'+t.color.map(v=>v.toString(16).padStart(2,'0')).join('')})),merged.privateWeld!.satColor);
 const strokes=x.features.filter(q=>q.properties.physicalId===sat.id);assert(strokes.length>0);assert(strokes.every(q=>q.properties.color===merged.privateWeld!.satColor));
 assert(strokes.some(q=>String(q.properties.members).includes('|36|')&&String(q.properties.members).includes('|241|')));
 console.log('Actual Chikose SAT physical corridor:',strokes.length,'clipped representative strokes, original source color',merged.privateWeld!.satColor,'both raw services retained');
}

assert.deepEqual(serviceColorOptions([{id:1,name:'One',color:'#ff0000'},{id:2,name:'Two',color:'#FF0000'},{id:3,name:'Three',color:'#00ff00'}],'#123456'),[{color:'#123456',name:'#123456'},{color:'#ff0000',name:'One'},{color:'#00ff00',name:'Three'}]);
console.log('Map service colour picker deduplication and explicit colour retention pass');

import {operatorBadgeKey,operatorBadgeLayout} from '../src/operator-badge';
const marks=[{id:'sat',logo:'data:image/svg+xml;base64,AAA'},{id:'metro',logo:'data:image/svg+xml;base64,BBB'}];
assert.equal(operatorBadgeKey(marks),operatorBadgeKey(marks.map(m=>({...m}))));assert.notEqual(operatorBadgeKey(marks),operatorBadgeKey([marks[0]]));
assert.deepEqual(operatorBadgeLayout(2),{width:59,height:28,slots:[{x:0,size:28,alpha:1},{x:31,size:28,alpha:1}]});assert.equal(operatorBadgeLayout(1).width,28);
console.log('Boundary two logos get distinct full-alpha slots, stable identity, single logo unaffected');

// Multiple independent candidate paths in one named corridor: shared segment
// emitted once; separate main/passing/return segments retain their own IDs.
{
 const p1={...path,from:0,to:1},p2={id:90,a:500,b:600,from:0,to:1},p3={id:91,a:501,b:601,from:1,to:0};
 const multi:PhysicalLine={...corridor,path:[p1,p2],paths:[{path:[p1,p2],direction:'forward'},{path:[p3,{...p1,from:1,to:0}],direction:'reverse'}],members:[member(1,p1),member(2,p1),member(1,p2),member(2,p3)]};
 const result=transitStrokes(source,[],[multi],colors).features.filter(f=>f.properties.physicalId===multi.id);
 assert.deepEqual(result.map(f=>Number(f.properties.seg)).sort((a,b)=>a-b),[10,90,91]);
 assert.ok(result.every(f=>f.properties.color===multi.color));
 assert.equal(result.filter(f=>f.properties.seg===10).length,1);
 console.log('multi-path named corridor: shared stroke once, both independent alignments retained with selected colour');
}
