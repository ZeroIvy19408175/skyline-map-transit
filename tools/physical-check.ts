import assert from 'node:assert/strict';
import { PhysicalNetwork } from '../src/physical-lines';
import type { CityData, CNode, CSeg, CSegType } from '../src/parse';
import type { SchemInput } from '../src/schematic';
import { sanitizeContext } from '../src/context';

const nodes = new Map<number, CNode>([
  [10, -1000, 0], [11, 0, 0], [12, 1000, 0], [13, 0, 500], [14, 1500, 100],
].map(([id, x, z]) => [id, { id, x, y: 0, z, ug: false, srv: 'PublicTransport', subsrv: 'PublicTransportTrain', dist: 0, og: true, elev: 0 }]));
const rail: CSegType = { name: 'Train Track', highway: false, lanes: [{ type: 'Vehicle', vType: 'Train', dir: 'Both', pos: 0, width: 4, speed: 2 }] };
const seg = (id: number, sn: number, en: number, name: string, path: number[] | null = null): CSeg => ({ id, sn, en, name, customName: '', icls: name, width: 8, path, pts: [nodes.get(sn)!, nodes.get(en)!] });
const city = { name: 'Test', generated: '', seaLevel: 0, nodes, segs: [
  seg(100, 10, 11, rail.name), seg(101, 11, 12, rail.name), seg(102, 10, 13, rail.name), seg(103, 13, 12, rail.name), seg(104, 12, 14, rail.name),
  seg(201, 10, 11, 'Route', [100]), seg(202, 11, 10, 'Route', [100]),
  seg(203, 11, 12, 'Route', [101]), seg(204, 12, 11, 'Route', [101]),
  seg(205, 10, 13, 'Route', [102]), seg(206, 13, 10, 'Route', [102]),
  seg(207, 13, 12, 'Route', [103]), seg(208, 12, 13, 'Route', [103]),
  seg(209, 12, 14, 'Route', [104]), seg(210, 14, 12, 'Route', [104]),
], buildings: [], segTypes: new Map([[rail.name, rail]]), districts: [], parks: [],
  transports: [{ id: 1, name: 'Raw #1', type: 'Train', color: [1, 2, 3], stops: [10, 11, 12, 11] }, { id: 2, name: 'Raw #2', type: 'Train', color: [1, 2, 3], stops: [10, 13, 12, 13] }, { id: 3, name: 'Raw #3', type: 'Train', color: [1, 2, 3], stops: [11, 12, 14, 12] }, { id: 4, name: 'Raw #4', type: 'Train', color: [1, 2, 3], stops: [12, 14] }],
  height: new Float32Array(16), water: new Float32Array(16), terrainSize: 4, forest: new Uint8Array(16), forestSize: 4 } as CityData;
const st = [...nodes.values()];
const names = new Map(st.map((n, i) => [n.id, 'Station ' + i]));
const schematic: SchemInput = { stations: st.map((n) => ({ x: n.x, z: n.z, name: names.get(n.id)! })), lines: city.transports.map((tr) => ({ id: tr.id, name: tr.name, color: '#112233', mode: 'train', stations: tr.stops.map((sid) => sid - 10), stopIds: tr.stops })) };
const n = new PhysicalNetwork(city, schematic, names);
assert.equal(n.stations.length, 5);
assert.equal(n.runs.length, 4);
const candidates = n.candidates('train', [{ station: 0 }, { station: 2 }]);
assert.ok(candidates.length >= 2);
const main = candidates.find((x) => x.sourceId === 1)!; assert.ok(main);
assert.deepEqual(main.path.map((s) => s.id), [100, 101]);
assert.equal(main.distance, 2000);
assert.ok(main.matches.filter((m) => m.ref.id === 1).length >= 2);
assert.ok(main.matches.filter((m) => m.ref.id === 1).every((m) => m.defaultSelected && m.coverage === 1));
assert.ok(main.matches.some((m) => m.ref.id === 3 && m.coverage === 0.5));
assert.ok(main.matches.every((m) => m.ref.id !== 2 && m.ref.id !== 4));
assert.ok(main.matches.filter((m) => m.ref.id === 3).every((m) => !m.defaultSelected), 'one-track shared overlap is not auto-selected');
const via = n.candidates('train', [{ station: 0 }, { station: 3 }, { station: 2 }]);
assert.ok(via.some((x) => x.path.map((s) => s.id).join() === '102,103'));
assert.ok(via.every((x) => x.path.some((p) => p.id === 102 || p.id === 103)));
const pick = n.pick('train', [-500, 2])!;
assert.deepEqual(pick.anchor, { track: 100, offset: .5 });
const partial = n.candidates('train', [pick.anchor, { station: 2 }])[0];
assert.equal(partial.distance, 1500); assert.equal(partial.path[0].from, .5);
const reverse = n.candidates('train', [{ station: 2 }, { station: 0 }]);
assert.ok(reverse.some((x) => x.path.map((s) => s.id).join() === '101,100' && x.path.every((s) => s.from > s.to)));
assert.equal(n.inspect('train', [{ id: 100, a: 10, b: 11, from: 0, to: 1 }, { id: 103, a: 13, b: 12, from: 0, to: 1 }]), null, 'no unconnected invented track');
assert.equal(n.inspect('metro', main.path), null);
const persisted = sanitizeContext({ format: 'skyline-atlas-context', operators: [{ id: 'op', name: 'Company', rule: null }], physicalLines: [{ id: 'p1', name: 'SAT', mode: 'train', operatorId: 'op', path: main.path, members: main.matches.map((r) => ({ key: r.key, ref: r.ref, enabled: r.defaultSelected, grade: '各停' })) }] }, 'Test');
assert.equal(persisted.physicalLines.length, 1); assert.equal(persisted.physicalLines[0].operatorId, 'op'); assert.equal(persisted.physicalLines[0].members[0].grade, '各停');
assert.deepEqual(sanitizeContext(JSON.parse(JSON.stringify(persisted)), 'Test').physicalLines, persisted.physicalLines);
assert.deepEqual(sanitizeContext({ format: 'skyline-atlas-context' }, 'Test').physicalLines, []);
console.log('physical line checks passed');
import { sectionParts } from '../src/physical-fares';
import { journeyFare } from '../src/context';
import type { PhysicalLine, PhysicalMember } from '../src/physical-lines';
import type { Leg } from '../src/router';

const section = (id: string, name: string, operatorId: string, track: number): PhysicalLine => {
  const p = main.path.find((s) => s.id === track)!;
  const raw = n.inspect('train', [p])!;
  return { id, name, mode: 'train', operatorId, path: raw.path, members: raw.matches.map((r) => ({ key: r.key, ref: r.ref, enabled: true, grade: 'Rapid', pieces: r.pieces.map((q, i) => ({ hop: q.hop, piece: q.piece, slice: r.slices[i] })) })) };
};
const leg: Leg = { kind: 'ride', line: { id: 1, mode: 'train', name: 'raw', color: '#123456' }, dist: 2000, time: 120, coords: [], steps: [], hopIndices: [0, 1], physicalPieces: n.ridePieces(1, [0, 1]) };
assert.ok(leg.physicalPieces);
const a = section('a', 'A', 'x', 100), b = section('b', 'B', 'y', 101);
const parts = sectionParts(leg, [a, b]);
assert.deepEqual(parts.map((p) => [p.names[0], p.operatorId, p.distance]), [['A', 'x', 1000], ['B', 'y', 1000]]);
const rule = { base: 150, includedKm: 10, tiers: [] };
const transfer = { mode: 'separate' as const, windowMin: null, maxTransfers: null };
const priced = (lines: PhysicalLine[]) => journeyFare(sectionParts(leg, lines).map((p) => ({ mode: 'train', label: p.names.join('/'), km: p.distance / 1000, boardAt: 0, operatorId: p.operatorId ?? undefined, rule: p.conflict ? null : rule })), transfer);
assert.equal(priced([a, b]).total, 300);
assert.equal(priced([a, { ...b, operatorId: 'x' }]).total, 150);
const dup = { ...a, id: 'c', name: 'Overlap' };
assert.equal(priced([a, dup, b]).total, 300);
const conflict = { ...dup, operatorId: 'z' };
assert.equal(priced([a, conflict, b]).total, 150);
assert.equal(priced([a, conflict, b]).missing.length, 1);
assert.equal(sectionParts({ ...leg, physicalPieces: undefined }, [a, b]).length, 1);
const persisted2 = sanitizeContext({ format: 'skyline-atlas-context', operators: [{ id: 'x', name: 'X', rule }, { id: 'y', name: 'Y', rule }], physicalLines: [a, b] }, 'Test');
assert.deepEqual(persisted2.physicalLines, [a, b]);
console.log('physical section fares passed');
import { serviceDirection } from '../src/service-direction';
assert.deepEqual(serviceDirection(['A','B','C','B'],0),{to:'C'});
assert.deepEqual(serviceDirection(['A','B','C','B'],3),{to:'A'});
assert.deepEqual(serviceDirection(['A','B'],0),{to:'B'});
assert.deepEqual(serviceDirection(['A','B','C'],0),{via:'B'});
assert.deepEqual(serviceDirection(['A','B','C','D','B'],0),{via:'B'});
assert.ok(main.matches.some(m => m.ref.id === 1 && m.stations.includes(10) && m.stations.includes(11) && m.stations.includes(12)));
const short = n.inspect('train',[main.path[0]])!;
assert.ok(short.matches.some(m => m.ref.id === 1 && m.defaultSelected));
assert.ok(partial.matches.filter(m => m.ref.id === 1).every(m => !m.stations.includes(10)), 'mid-track boundary is not a station');
const real = n.ridePieces(1,[0,1])!;
assert.deepEqual([real[0].fromStation,real[0].toStation,real[1].fromStation,real[1].toStation],['Station 0','Station 1','Station 1','Station 2']);
console.log('station and direction checks passed');
import { countOperatorChanges } from '../src/physical-fares';
assert.deepEqual(countOperatorChanges(['A','B']), { changes: 1, complete: true, known: true });
assert.deepEqual(countOperatorChanges(['A','A']), { changes: 0, complete: true, known: true });
assert.deepEqual(countOperatorChanges(['A','B','A']), { changes: 2, complete: true, known: true });
assert.deepEqual(countOperatorChanges(['A',null,'B']), { changes: 0, complete: false, known: true });
assert.deepEqual(countOperatorChanges(['A','B',null,'A']), { changes: 1, complete: false, known: true });
assert.deepEqual(countOperatorChanges([null,null]), { changes: 0, complete: false, known: false });
console.log('operator change counts passed');
import { bestSchematic, renderSchematic, placeLabels } from '../src/schematic-render';
const layout = bestSchematic(schematic, ['train']);
const logo = 'data:image/png;base64,AAAA';
const marks = new Map([[1,[{name:'X',logo},{name:'Y',logo}]]]);
const svg = renderSchematic(layout, { theme:'light', stationMarks:marks });
assert.equal((svg.match(/class="sm-operator-logo"/g) || []).length,2);
assert.ok(svg.includes('data-station="1"'));
const withMark = placeLabels(layout, marks).labels.find(l=>l.station===1)!;
assert.ok(withMark.box.hw >= withMark.size * 1.05);
console.log('schematic operator mark checks passed');

// Check the actual station layer's expressions using MapLibre's own evaluator.
import { buildStyle } from '../src/style';
import { createPropertyExpression, latest } from '@maplibre/maplibre-gl-style-spec';
const stationLayer = buildStyle({ theme: 'light', terrain: true, transit: true, bus: true, cycling: false, buildings3d: false, grid: false, labels: true, contours: false }, 'http://127.0.0.1/').layers.find(l => l.id === 'station')!;
const evalStation = (key: string, zoom: number, properties: Record<string, unknown>) => {
  const expr = createPropertyExpression((stationLayer as any).layout[key], key, (latest as any).layout_symbol[key]);
  if (expr.result !== 'success') throw new Error(JSON.stringify(expr.value));
  return expr.value.evaluate({ zoom }, { type: 1, properties } as any) as any;
};
for (const poi of ['train', 'metro']) {
  const fallback = { poi, name: 'Central', nlines: 1, color: '#123456', rank: 1 };
  const branded = { ...fallback, operatorBadge: 'operator-station-test' };
  for (const zoom of [12, 14, 17]) {
    assert.equal(evalStation('icon-image', zoom, branded).name, branded.operatorBadge);
    assert.equal(evalStation('icon-anchor', zoom, branded), 'right');
    assert.deepEqual(evalStation('text-variable-anchor-offset', zoom, branded).values, ['left', [0.25, 0]]);
    assert.equal(evalStation('text-field', zoom, branded).toString(), 'Central');
    assert.equal(evalStation('icon-image', zoom, fallback).name, 'st-' + poi + '-#123456');
    assert.equal(evalStation('icon-anchor', zoom, fallback), 'center');
    assert.equal(evalStation('text-variable-anchor-offset', zoom, fallback).values.length, 12);
    assert.equal(evalStation('icon-image', zoom, { ...fallback, nlines: 2 }).name, 'st-x-' + poi);
  }
}
console.log('station operator icon and fixed left-of-name checks passed');

// Explicit zero-length exported connector, not a geometry-based nearest-neighbour merge.
{
  const aa = { ...nodes.get(10)!, id: 301 }, b = {...nodes.get(11)!,id:302}, co = {...b,id:303}, d = {...nodes.get(12)!,id:304};
  const ns = new Map([aa,b,co,d].map(n=>[n.id,n]));
  const mk=(id:number,sn:number,en:number,path:number[]|null=null):CSeg=>({id,sn,en,name:rail.name,customName:'',icls:rail.name,width:8,path,pts:[ns.get(sn)!,ns.get(en)!]});
  const route={id:9,name:'Explicit connector service',type:'Train',color:[1,2,3] as [number,number,number],stops:[301,304]};
  const zs=[mk(301,301,302),mk(302,302,303),mk(303,303,304),mk(304,301,304,[301,302,303]),mk(305,304,301,[303,302,301])];
  const f={...city,nodes:ns,transports:[route],segs:zs};
  const net=new PhysicalNetwork(f);
  const anchors=[{track:301,offset:.5},{track:303,offset:.5}];
  assert.ok(net.candidates('train',anchors).some(c=>c.path.map(s=>s.id).join(',')==='301,302,303'&&c.distance===1000&&c.geometry.every(g=>g.length>=2)));
  assert.ok(net.candidates('train',anchors.reverse()).some(c=>c.path.map(s=>s.id).join(',')==='303,302,301'&&c.distance===1000));
  assert.ok(net.runs[0].parts.some(p=>p.slice.id===302));
  assert.equal(net.ridePieces(9,[0])?.reduce((n,p)=>n+p.length,0),2000);
  assert.ok(net.ridePieces(9,[0])?.every(p=>p.length>0));
  assert.notEqual((net.pick('train',[0,0])?.anchor as {track:number}).track,302);
  assert.equal(net.candidates('train',[{track:302,offset:.5},{track:303,offset:.5}]).length,0);
  const split=new PhysicalNetwork({...f,segs:zs.filter(s=>s.id!==302)});
  assert.equal(split.candidates('train',anchors).length,0,'coincident but unconnected nodes stay separate');
  console.log('explicit zero-length connector: exact path only, no selection or distance, opposite direction retained; coincident unconnected tracks still separate');
}

// Named corridor with separately ordered asymmetric service paths. The union
// participates in rendering and fares but cannot replace an actual path.
{
  const paths=[{path:main.path,sourceId:1,direction:'forward' as const},{path:via.find(c=>c.path.map(p=>p.id).join()==='102,103')!.path,sourceId:2,direction:'forward' as const},{path:reverse.find(c=>c.path.map(p=>p.id).join()==='101,100')!.path,sourceId:1,direction:'reverse' as const}];
  const all=n.combine('train',paths)!;
  assert.ok(all);
  assert.equal(new Set(all.path.map(s=>s.id)).size,4);
  assert.ok(Math.abs(all.distance-(main.distance+Math.hypot(1000,500)*2))<1e-6);
  assert.deepEqual([1,2], [...new Set(all.matches.filter(m=>m.ref.id===1||m.ref.id===2).map(m=>m.ref.id))].sort());
  assert.ok(all.matches.some(m=>m.ref.id===1&&Math.abs(m.coverage-main.distance/all.distance)<1e-6));
  assert.equal(n.combine('train',[paths[0]])!.distance,main.distance);
  assert.equal(n.combine('train',[paths[0],paths[2]])!.distance,main.distance,'reverse of same alignment counts once');
  const corridor:PhysicalLine={id:'parallel',name:'Parallel',mode:'train',operatorId:'x',path:paths[0].path,paths,members:all.matches.map(m=>({key:m.key,ref:m.ref,enabled:true,grade:'Local',stations:m.stations,pieces:m.pieces.map((q,i)=>({hop:q.hop,piece:q.piece,slice:m.slices[i]}))}))};
  const c=sanitizeContext({format:'skyline-atlas-context',operators:[{id:'x',name:'X',rule}],physicalLines:[corridor]},'Test');
  assert.deepEqual(c.physicalLines[0].paths,paths);
  assert.deepEqual(c.physicalLines[0].path,paths[0].path);
  assert.equal(sectionParts(leg,[corridor]).reduce((sum,p)=>sum+p.distance,0),leg.dist);
  assert.equal(priced([corridor]).total,150);
  assert.equal(n.combine('train',[paths[0],paths[2]])!.distance,main.distance,'deselect alternate removes only its independent route');
  assert.equal(n.combine('train',[{path:[...paths[0].path,...paths[1].path]}]),null,'flattening independently ordered paths would fail');
  console.log('multi-path corridor: separate ordered paths and reverse provenance persist, exact union distance and single fare verified');
}

import {reconcilePhysicalRanges} from '../src/physical-range-groups';
{
 const range=main.matches.find(r=>r.ref.id===1&&r.pieces.length>0)!;
 const one={...range,slices:[{...range.slices[0],from:0,to:1}],pieces:[{...range.pieces[0],from:0,to:1}],pieceStops:[{from:11,to:12}],pieceLengths:[1000],stations:[11,12],distance:1000,key:'union'};
 const original=(key:string,from:number,to:number,enabled:boolean,grade:string):PhysicalMember=>({key,ref:one.ref,enabled,grade,pieces:[{hop:one.pieces[0].hop,piece:one.pieces[0].piece,slice:{...one.slices[0],from,to}}]});
 const previous=[original('a',0,.4,true,'Rapid'),original('b',.4,1,false,'Local')];
 const merged=reconcilePhysicalRanges([one],1000,previous,[]);
 assert.deepEqual([...merged.members.values()].map(m=>[m.enabled,m.grade,m.pieces?.[0].slice.from,m.pieces?.[0].slice.to,m.stations]),[[true,'Rapid',0,.4,[11]],[false,'Local',.4,1,[12]]]);
 const reopened=reconcilePhysicalRanges([one],1000,[...merged.members.values()],[]);
 assert.deepEqual([...reopened.members.values()],[...merged.members.values()]);
 assert.equal(merged.ranges.reduce((n,r)=>n+r.distance,0),1000);
 const changed=reconcilePhysicalRanges([one],1000,[{...previous[0],grade:'Express'},previous[1]],previous);
 assert.equal([...changed.members.values()][0].grade,'Express','current choice takes priority over stale history');
 console.log('mixed imported grade and enable boundaries persist after union and reopen, station endpoints remain exact');
}
