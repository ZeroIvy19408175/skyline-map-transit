import assert from 'node:assert/strict';
import { parseCity } from './parse';
import { buildCity } from './build';
import { Router } from './router';
import { inferOneWay } from './oneway';
import { packMap, unpackMap } from './skycity';

const coords = [[1,0,0],[2,100,0],[3,200,0],[4,300,0],[5,500,100],[6,600,100],[7,50,0],[8,250,0]];
const mk = (id: number, a: number, b: number, type: string, path?: number[]) => {
  const pt = (i: number) => { const [, x,z] = coords.find(c => c[0] === i)!; return `<P x="${x}" y="0" z="${z}"/>`; };
  return `<Seg id="${id}" sn="${a}" en="${b}" icls="${type}" width="8"><Name>${type}</Name><Points>${pt(a)}${pt(b)}</Points>${path ? '<Path>'+path.map(i=>'<Sg>'+i+'</Sg>').join('')+'</Path>':''}</Seg>`;
};
const cityOf = (path: number[], bridge = true, extra = '') => parseCity(`<CSLExportXML><City>Fixture</City><Nodes>${coords.map(([id,x,z])=>`<Node id="${id}"><Pos x="${x}" y="0" z="${z}"/></Node>`).join('')}</Nodes><Segments>
${mk(10,1,2,'Train Track')}${bridge?mk(11,2,3,'Train Track'):''}${mk(12,3,4,'Train Track')}${mk(13,5,6,'Road')}${mk(20,7,8,'Train Line',path)}${extra}</Segments>
<SegmentTypes><ST name="Train Track"><Lane type="Vehicle" vType="Train" dir="Both" width="3"/></ST><ST name="Road"><Lane type="Vehicle" vType="Car" dir="Both" width="3"/></ST></SegmentTypes>
<Transports><Trans id="1" type="Train" name="Fixture"><color r="255" g="0" b="0"/><Stops><Stop node="7"/><Stop node="8"/></Stops></Trans></Transports></CSLExportXML>`);
const valid = cityOf([10,10,11,12]);
assert.deepEqual(valid.segs.find(s=>s.id===20)?.path,[10,10,11,12]);
assert.equal(valid.segs.find(s=>s.id===20)?.pathRepair,undefined);
const bad = cityOf([10,12,0,0,13,13,0,0,0,0,0,0,0,0,0,0,0,0,0,0]);
assert.deepEqual(bad.segs.find(s=>s.id===20)?.path,[10,11,12]);
assert.equal(bad.segs.find(s=>s.id===20)?.pathRepair,'estimated');
const ow = inferOneWay(bad), built = buildCity(bad,()=>{},ow);
assert.deepEqual(built.sources.transit.features.map(f=>f.properties.seg).sort(),[10,11,12]);
assert(built.sources.transit.features.every(f=>f.properties.est===1));
assert.equal(built.meta.lines[0].estimated,true);
const unavailable = cityOf([10,12,0,13],false);
assert.deepEqual(unavailable.segs.find(s=>s.id===20)?.path,[]);
assert.equal(unavailable.segs.find(s=>s.id===20)?.pathRepair,'unavailable');
const ow2=inferOneWay(unavailable), b2=buildCity(unavailable,()=>{},ow2);
assert.equal(b2.sources.transit.features.length,0);
const r = new Router(unavailable,b2.stopNames!,ow2) as any;
assert.equal(r.lines[0].hops[0].gap,true);
assert.equal(r.lines[0].hops[0].x,true);
assert.equal(cityOf([10,999,11,12]).segs.find(s=>s.id===20)?.pathRepair,'estimated');
assert.equal(cityOf([10,12]).segs.find(s=>s.id===20)?.pathRepair,'estimated');
const long = [10,...Array(18).fill(11),12];
assert.deepEqual(cityOf(long).segs.find(s=>s.id===20)?.path,long);
assert.equal(cityOf([10,11,13]).segs.find(s=>s.id===20)?.pathRepair,'unavailable');
for (const c of [bad, unavailable]) {
  const roundTrip = await unpackMap(await packMap(c));
  assert.equal(roundTrip.segs.find(s=>s.id===20)?.pathRepair,c.segs.find(s=>s.id===20)?.pathRepair);
}
console.log('CSL transit path repair: passed');
