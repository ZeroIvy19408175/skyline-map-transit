import assert from 'node:assert/strict';
import { Router } from '../src/router';
import { continuousHeading } from '../src/through';
import type { CityData, CNode, CSeg, CSegType } from '../src/parse';
import { journeyFare, type FareRule } from '../src/context';

const nodes = new Map<number, CNode>([
  [1, -4000, 10], [2, 0, 10], [3, 4000, 10],
  [10, -4000, 0], [11, 0, 0], [12, 4000, 0], [13, 0, 1000],
].map(([id, x, z]) => [id, { id, x, y: 0, z, ug: false, srv: 'Road', subsrv: 'None', dist: 0, og: true, elev: 0 }]));
const road: CSegType = { name: 'Basic Road', highway: false, lanes: [{ type: 'Pedestrian', vType: 'None', dir: 'Both', pos: 0, width: 2, speed: .25 }] };
const rail: CSegType = { name: 'Train Track', highway: false, lanes: [{ type: 'Vehicle', vType: 'Train', dir: 'Both', pos: 0, width: 4, speed: 2.5 }] };
const seg = (id: number, sn: number, en: number, name: string, path: number[] | null = null): CSeg => ({ id, sn, en, name, customName: '', icls: name, width: 8, path, pts: [nodes.get(sn)!, nodes.get(en)!] });
const city = { name: 'Test', generated: '', seaLevel: 0, nodes, segs: [
  seg(1, 1, 2, road.name), seg(2, 2, 3, road.name), seg(100, 10, 11, rail.name), seg(101, 11, 12, rail.name),
  seg(102, 11, 13, rail.name),
  seg(201, 10, 11, 'Route', [100]), seg(202, 11, 10, 'Route', [100]),
  seg(203, 11, 12, 'Route', [101]), seg(204, 12, 11, 'Route', [101]),
  seg(205, 11, 13, 'Route', [102]), seg(206, 13, 11, 'Route', [102]),
], buildings: [], segTypes: new Map([[road.name, road], [rail.name, rail]]), districts: [], parks: [],
  transports: [{ id: 1, name: 'A', type: 'Train', color: [1, 2, 3], stops: [10, 11] }, { id: 2, name: 'B', type: 'Train', color: [1, 2, 3], stops: [11, 12] }, { id: 3, name: 'C', type: 'Train', color: [1, 2, 3], stops: [11, 13] }],
  height: new Float32Array(16), water: new Float32Array(16), terrainSize: 4, forest: new Uint8Array(16), forestSize: 4 } as CityData;
assert.equal(continuousHeading([[-10, 0], [0, 0]], [[0, 0], [10, 0]]), true);
assert.equal(continuousHeading([[-10, 0], [0, 0]], [[0, 0], [-10, 0]]), false);
assert.equal(continuousHeading([[-10, 0], [0, 0]], [[0, 10], [10, 10]]), false);
assert.equal(continuousHeading([[-10, 0], [0, 0]], [[0, 0], [0, 10]]), false);
const router = new Router(city, new Map([[10, 'West'], [11, 'Junction'], [12, 'East'], [13, 'North']]));
const options = router.throughCandidates();
assert.deepEqual(options.map((x) => x.key).sort(), ['1:10:11:2:12', '2:12:11:1:10']);
const from: [number, number] = [-4000, 10], to: [number, number] = [4000, 10];
const before = router.route(from, to, 'transit')[0];
assert.ok(before, 'normal two-service transfer routes');
const beforeRides = before.legs.filter((l) => l.kind === 'ride');
assert.deepEqual(beforeRides.map((l) => l.line!.id), [1, 2]);
assert.ok(beforeRides[1].wait! >= 0 && beforeRides[1].wait! < 180, 'wait is to the next scheduled service');
assert.equal(beforeRides[1].transferWalk,120);
assert.equal(beforeRides[1].departure! % 180,0);
assert.equal(before.time,before.legs.reduce((sum,l)=>sum+l.time,0));
const beforeReach = router.reachTimes(from, 'transit', 10000)[router.nodeIndex(3)];
router.setThroughLinks(['1:10:11:2:12', 'bad', '1:10:11:2:12']);
const after = router.route(from, to, 'transit')[0];
assert.ok(after);
const rides = after.legs.filter((l) => l.kind === 'ride');
assert.deepEqual(rides.map((l) => l.line!.id), [1, 2]);
assert.deepEqual(rides.map((l) => l.stopIds), [[10, 11], [11, 12]]);
assert.equal(rides[0].wait,beforeRides[0].wait); assert.equal(rides[1].wait, 0); assert.equal(rides[1].through, true); assert.equal(rides[1].transferWalk,0);assert.equal(rides[1].departure!-rides[0].arrival!,rides[1].onboardDwell);
assert.ok(after.time < before.time, 'through service removes the second wait without removing the junction dwell');
const afterReach = router.reachTimes(from, 'transit', 10000)[router.nodeIndex(3)];
assert.ok(afterReach < beforeReach - 50, 'reachability uses same connection');
const reverse = router.route(to, from, 'transit')[0];
assert.ok(reverse && !reverse.legs.some((l) => l.through), 'directional link does not activate reverse');
const tariffs: FareRule[] = [{ base: 150, includedKm: 10, tiers: [] }, { base: 220, includedKm: 10, tiers: [] }];
const fares = journeyFare(rides.map((l, i) => ({ label: l.line!.name, mode: l.line!.mode, km: l.dist / 1000, boardAt: 0, rule: tariffs[i], operatorId: String(i) })), { mode: 'separate', windowMin: 30, maxTransfers: 4 });
assert.equal(fares.total, 370, 'through service still uses two operator tickets');
router.setClosure(new Set([100]), null);
assert.ok(!router.route(from, to, 'transit').some((r) => r.legs.some((l) => l.through)), 'closed incoming track disables connection');
router.setClosure(null, null); router.setThroughLinks([]);
assert.equal(router.route(from, to, 'transit')[0].time, before.time);
const inferredCity: CityData = { ...city, extras: { source: 'cmm', caps: { lanes: true, buildingParts: true }, producer: 'fixture', districtStats: new Map(), stopInfo: new Map(), inferredLegs: new Set([201]) } };
assert.ok(!new Router(inferredCity, new Map()).throughCandidates().some((c) => c.key === '1:10:11:2:12'), 'inferred path is not a compatible through link');
console.log('through service checks passed', before.time.toFixed(1), after.time.toFixed(1), beforeReach.toFixed(1), afterReach.toFixed(1));

if (process.argv[2] === '--fixture' && process.argv[3]) {
  const { packMap } = await import('../src/skycity');
  const { writeFileSync } = await import('node:fs');
  const fixture: CityData = { ...city, name: 'Through service test', generated: '2026-12-29T00:00:00Z', extras: {
    source: 'cmm', caps: { lanes: true, buildingParts: true }, producer: 'Synthetic test fixture', districtStats: new Map(),
    stopInfo: new Map([[10, { stationId: 10, name: 'West Station' }], [11, { stationId: 11, name: 'Junction Station' }], [12, { stationId: 12, name: 'East Station' }], [13, { stationId: 13, name: 'North Station' }]]),
  } };
  writeFileSync(process.argv[3], await packMap(fixture));
}
