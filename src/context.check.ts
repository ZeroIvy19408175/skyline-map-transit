// Self-check for fares, transfers, tolls and entity matching. Run: npm run check
import assert from 'node:assert/strict';
import { createContextStore, serviceDescription } from './context-ui.ts';
import { suggestServices, oppositeLoops } from './service-groups.ts';
import type { BuiltCity } from './build.ts';
import type { Route } from './router.ts';
import { fareFor, journeyFare, tollTotal, matchTolls, matchLines, sanitizeContext, fmtMoney, type FareRule, type Ride } from './context.ts';

// Seoul-style distance fare: 1,400 up to 10 km, +100 per 5 km to 50 km, then +100 per 8 km
const seoul: FareRule = { base: 1400, includedKm: 10, tiers: [{ everyKm: 5, amount: 100, uptoKm: 50 }, { everyKm: 8, amount: 100, uptoKm: null }] };
assert.equal(fareFor(seoul, 3), 1400);
assert.equal(fareFor(seoul, 10), 1400);
assert.equal(fareFor(seoul, 10.1), 1500, 'a started 5 km block is charged');
assert.equal(fareFor(seoul, 15), 1500);
assert.equal(fareFor(seoul, 50), 2200);
assert.equal(fareFor(seoul, 58), 2300);
assert.equal(fareFor(seoul, 58.5), 2400);
assert.equal(fareFor({ base: 0, includedKm: 0, tiers: [] }, 30), 0, 'free line');

const bus: FareRule = { base: 1500, includedKm: 10, tiers: [{ everyKm: 5, amount: 100, uptoKm: null }] };
const ride = (km: number, boardAt: number, rule: FareRule | null = seoul): Ride => ({ label: '', mode: 'metro', km, boardAt, rule });
const trip = [ride(8, 0, bus), ride(12, 900)];

// separate: each boarding pays in full
assert.equal(journeyFare(trip, { mode: 'separate', windowMin: 30, maxTransfers: 4 }).total, 1500 + 1500);
// max: pay the dearest ride once
assert.equal(journeyFare(trip, { mode: 'max', windowMin: 30, maxTransfers: 4 }).total, 1500);
// integrated: highest base (bus 1,500) with its schedule over 20 km → 1,500 + 2×100
const integ = journeyFare(trip, { mode: 'integrated', windowMin: 30, maxTransfers: 4 });
assert.equal(integ.total, 1700);
assert.deepEqual(integ.items.map((i) => i.charged), [1500, 200]);
assert.ok(integ.items[1].transfer);
// outside the window → a new journey
assert.equal(journeyFare([ride(8, 0, bus), ride(12, 2000)], { mode: 'integrated', windowMin: 30, maxTransfers: 4 }).total, 1500 + 1500);
// transfer limit: 0 transfers allowed → every ride is a new journey
assert.equal(journeyFare(trip, { mode: 'max', windowMin: null, maxTransfers: 0 }).total, 3000);
// unknown fare is reported, not guessed
const miss = journeyFare([ride(5, 0, null), ride(5, 600)], { mode: 'separate', windowMin: 30, maxTransfers: 4 });
assert.deepEqual(miss.missing, [0]); assert.equal(miss.total, 1400);

assert.deepEqual(tollTotal([1000, null, 500]), { total: 1500, missing: 1 });

// matching survives renumbering (same name) and rebuilds in place (same spot)
const m = matchTolls(
  [{ ref: { id: 5, name: 'North Gate', x: 0, z: 0 } }, { ref: { id: 9, name: '', x: 1000, z: 0 } }, { ref: { id: 3, name: '', x: 5000, z: 5000 } }],
  [{ id: 77, name: 'North Gate', x: 300, z: 0 }, { id: 9, name: '', x: 1010, z: 5 }, { id: 3, name: '', x: 0, z: 9000 }],
);
assert.equal(m.byEntry.get(0), 77); assert.equal(m.byEntry.get(1), 9); assert.deepEqual(m.unmatched, [2], 'id reused far away is not the same booth');
const l = matchLines([{ ref: { id: 1, name: 'Line 2', mode: 'metro' } }, { ref: { id: 4, name: 'Old', mode: 'bus' } }],
  [{ id: 8, name: 'Line 2', mode: 'metro' }, { id: 4, name: 'Renamed', mode: 'bus' }]);
assert.equal(l.byEntry.get(0), 8); assert.equal(l.byEntry.get(1), 4);

// imports are validated
assert.throws(() => sanitizeContext({ hello: 1 }, 'X'));
const s = sanitizeContext({ format: 'skyline-atlas-context', currency: { code: 'KRW', symbol: '₩', decimals: 0 }, tolls: [{ ref: { id: 1, name: 'a', x: 0, z: 0 }, fee: -5 }, { ref: { id: 2, name: 'b', x: 0, z: 0 }, fee: 800 }], fares: [{ ref: { id: 1, name: 'L', mode: 'bus' }, rule: { base: 1200, tiers: [{ everyKm: 0, amount: 1 }] } }] }, 'X');
assert.equal(s.tolls.length, 1, 'negative fee dropped'); assert.equal(s.fares[0].rule.tiers.length, 0, 'zero-length tier dropped');
assert.equal(fmtMoney(1500, s.currency), '₩1,500');
assert.equal(fmtMoney(2.5, { code: 'EUR', symbol: '€', decimals: 2, position: 'after', space: true }), '2.50 €');

const a: FareRule = { base: 150, includedKm: 5, tiers: [{ everyKm: 5, amount: 30, uptoKm: null }] };
const b: FareRule = { base: 220, includedKm: 20, tiers: [] };
const opRide = (km: number, operatorId: string, rule: FareRule | null = a): Ride =>
  ({ ...ride(km, 0, rule), operatorId });
const opTrip = [opRide(4, 'a'), opRide(4, 'a'), opRide(7, 'b', b), opRide(2, 'a')];
for (const mode of ['separate', 'max', 'integrated'] as const) {
  const result = journeyFare(opTrip, { mode, windowMin: 30, maxTransfers: 4 });
  assert.deepEqual(result.items.map((i) => i.charged), [150, 30, 220, 150]);
  assert.deepEqual(result.items.map((i) => i.transfer), [false, true, false, false]);
  assert.equal(result.total, 550);
}
const mixed = journeyFare([opRide(2, 'a'), ride(3, 0, seoul), ride(4, 5, seoul), opRide(4, 'a')], { mode: 'integrated', windowMin: 30, maxTransfers: 4 });
assert.deepEqual(mixed.items.map((i) => i.charged), [150, 1400, 0, 150], 'legacy fares integrate only consecutive unassigned rides');
const unknown = journeyFare([opRide(2, 'a'), opRide(2, 'b', null), opRide(4, 'a')], { mode: 'integrated', windowMin: null, maxTransfers: null });
assert.deepEqual(unknown.missing, [1]);
assert.deepEqual(unknown.items.map((i) => i.charged), [150, null, 150], 'unknown operator fare is not guessed and does not bridge tickets');
assert.deepEqual(s.operators, [], 'old context imports without operator fields');
assert.deepEqual(s.operatorLines, []);
const roundTrip = sanitizeContext(JSON.parse(JSON.stringify({
  ...s, operators: [{ id: 'a', name: 'Railway A', rule: a }, { id: 'b', name: 'Railway B', rule: null },
    { id: 'a', name: 'duplicate', rule: b }, { id: 'bad:id', name: 'invalid', rule: b }, { id: 'x', name: 'invalid fare', rule: { base: -1 } }],
  operatorLines: [{ ref: { id: 4, name: 'Line A', mode: 'train' }, operatorId: 'a' }, { ref: { id: 5, name: 'Line B', mode: 'metro' }, operatorId: 'b' },
    { ref: { id: 6, name: 'Dangling', mode: 'bus' }, operatorId: 'x' }, { ref: { id: 4, name: 'Line A', mode: 'train' }, operatorId: 'b' }],
})), 'Testville');
assert.deepEqual(roundTrip.operators, [{ id: 'a', name: 'Railway A', rule: a }, { id: 'b', name: 'Railway B', rule: null }]);
assert.equal(roundTrip.operatorLines.length, 2);
assert.deepEqual(sanitizeContext(JSON.parse(JSON.stringify(roundTrip)), 'Testville').operatorLines, roundTrip.operatorLines);
assert.equal(matchLines(roundTrip.operatorLines, [{ id: 14, name: 'Line A', mode: 'train' }]).byEntry.get(0), 14);

const storage = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true, value: { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => storage.set(k, v) },
});
const line = (id: number, name: string, type: string) => ({ id, name, type, color: '#123456' });
const city = (ids: number[]) => ({ meta: { name: 'Testville', throughCandidates: [{ key: [ids[0], 100, 200, ids[1], 300].join(':'), fromLine: ids[0], toLine: ids[1], fromStop: 100, joinStop: 200, toStop: 300, fromName: 'A', joinName: 'B', toName: 'C' }], lines: [line(ids[0], 'Line A', 'train'), line(ids[1], 'Line B', 'metro'), line(ids[2], 'Line C', 'bus')] }, sources: { places: { features: [] } } } as unknown as BuiltCity);
const store = createContextStore();
await store.attach(city([4, 5, 6]));
await store.setModeDefault('train', seoul);
await store.setLineRule(4, b);
await store.addOperator('Company A');
await store.addOperator('Company B');
const [companyA, companyB] = store.ctx!.operators;
await store.setOperatorRule(companyA.id, a);
await store.setOperatorRule(companyB.id, b);
await store.assignOperator(4, companyA.id);
await store.assignOperator(5, companyA.id);
await store.assignOperator(6, companyB.id);
assert.equal(store.lineRule(4).source, 'operator');
assert.deepEqual(store.lineRule(4).rule, a);
const route = { mode: 'transit', legs: [
  { kind: 'ride', line: { id: 4, name: 'Line A', mode: 'train' }, dist: 4000, time: 250 },
  { kind: 'ride', line: { id: 5, name: 'Line B', mode: 'metro' }, dist: 4000, time: 250 },
  { kind: 'ride', line: { id: 6, name: 'Line C', mode: 'bus' }, dist: 4000, time: 250 },
] } as Route;
assert.equal(store.fareCost(route)!.total, 400);
assert.deepEqual(store.fareCost(route)!.rides.map((r) => r.operator), ['Company A', 'Company A', 'Company B']);
const restored = createContextStore();
await restored.attach(city([14, 15, 16]));
assert.equal(restored.lineOperator(14)?.name, 'Company A', 'operator assignment survives reload and renumber');
assert.equal(restored.lineRule(15).source, 'operator');
await restored.renameOperator(companyA.id, 'Renamed A');
assert.equal(restored.lineOperator(15)?.name, 'Renamed A');
await restored.assignOperator(14, null);
assert.deepEqual(restored.lineRule(14), { source: 'own', rule: b }, 'unassign restores old line override');
await restored.removeOperator(companyA.id);
assert.equal(restored.lineOperator(15), null);
assert.deepEqual(restored.lineRule(15), { source: null, rule: null });
assert.equal(restored.ctx!.operatorLines.length, 1);
assert.equal(oppositeLoops([1, 2, 3, 4], [3, 2, 1, 4]), true);
assert.equal(oppositeLoops([1, 2, 3, 4], [1, 2, 3, 4]), false);
assert.equal(oppositeLoops([1, 2, 3, 2], [3, 2, 1, 2]), false);
const topo = (id: number, name: string, stations: number[], segments: number[], mode = 'train') => ({ id, name, stations, segments: new Set(segments), mode });
assert.deepEqual(suggestServices([
  topo(1, 'Circle (CW)', [1, 2, 3, 4], [1, 2, 3, 4]),
  topo(2, 'Circle (CCW)', [3, 2, 1, 4], [1, 2, 3, 4]),
  topo(3, 'Circle (CCW)', [1, 2, 3, 4], [99, 98, 97]),
]), [{ name: 'Circle', lines: [1, 2], kind: 'opposite-loop' }]);
assert.deepEqual(suggestServices([
  topo(1, 'Main Line (Local)', [1, 2, 3, 4, 5, 4, 3, 2], [1, 2, 3, 4]),
  topo(2, 'Main Line (Rapid)', [1, 3, 5, 3], [1, 2, 3, 4]),
]), [{ name: 'Main Line', lines: [1, 2], kind: 'variant' }]);
assert.deepEqual(suggestServices([
  topo(1, 'Same Name', [1, 2, 3, 4], [1, 2, 3]),
  topo(2, 'Same Name', [6, 7, 8, 9], [1, 2, 3]),
  topo(3, 'Different Name', [1, 2, 3, 4], [1, 2, 3]),
  topo(4, 'Same Name', [1, 2, 3, 4], [1, 2, 3], 'metro'),
]), []);
assert.deepEqual(s.serviceGroups, []);
assert.deepEqual(s.serviceLines, []);
await restored.addServiceGroup('Main Line', [14, 15]);
const g = restored.ctx!.serviceGroups[0];
const oldService = JSON.parse(restored.exportJson());
oldService.serviceLines.find((l: { ref: { id: number } }) => l.ref.id === 15).destination = 'Terminal B';
restored.importJson(JSON.stringify(oldService));
await restored.setServiceLine(15, { groupId: g.id, pattern: 'rapid' });
assert.equal(restored.lineService(15)?.group, 'Main Line');
assert.equal(serviceDescription(restored.lineService(15)), 'Main Line · Rapid service');
const v2 = createContextStore();
await v2.attach(city([24, 25, 26]));
assert.equal(v2.lineService(24)?.group, 'Main Line');
assert.equal(v2.lineService(25)?.destination, 'Terminal B');
assert.equal(v2.lineService(25)?.pattern, 'rapid');
await v2.renameServiceGroup(g.id, '-renamed');
assert.equal(v2.lineService(25)?.group, '-renamed');
await v2.removeServiceGroup(g.id);
assert.equal(v2.lineService(24), null);
assert.equal(v2.lineService(25)?.group, null);
assert.equal(v2.lineService(25)?.pattern, 'rapid');
assert.equal(v2.lineService(25)?.destination, 'Terminal B');
assert.equal(v2.lineRule(24).source, 'own', 'presentation grouping never changes fares');
assert.deepEqual(s.throughLinks, []);
const k = '24:100:200:25:300';
await v2.toggleThrough(k, true);
await v2.toggleThrough(k, true);
await v2.toggleThrough('invalid', true);
assert.equal(v2.ctx!.throughLinks.length, 1);
assert.deepEqual(v2.throughKeys(), [k]);
const v3 = createContextStore();
await v3.attach(city([34, 35, 36]));
assert.deepEqual(v3.throughKeys(), ['34:100:200:35:300']);
await v3.toggleThrough('34:100:200:35:300', false);
assert.deepEqual(v3.throughKeys(), []);
console.log('context checks passed');

const oldPricing = sanitizeContext({ format: 'skyline-atlas-context', operators: [{ id: 'a', name: 'A', rule: a }], transfer: {mode:'integrated',windowMin:30,maxTransfers:4} }, 'Test');
assert.equal(oldPricing.transfer.mode, 'operators');
assert.equal(oldPricing.transfer.fallbackMode, 'integrated');
assert.deepEqual(sanitizeContext(JSON.parse(JSON.stringify(oldPricing)), 'Test').transfer, oldPricing.transfer);
assert.equal(journeyFare(opTrip, oldPricing.transfer).total, 550);
const separate = { mode: 'separate' as const, policyVersion: 2 as const, windowMin: 30, maxTransfers: 4 };
assert.equal(journeyFare(opTrip, separate).total, 670);
const one = { ...separate, mode: 'max' as const };
assert.equal(journeyFare(opTrip, one).total, 220);
const optedOut = sanitizeContext({ ...oldPricing, transfer: one }, 'Test');
assert.equal(optedOut.transfer.mode, 'max');
assert.equal(journeyFare(opTrip, optedOut.transfer).total, 220);
assert.equal(store.transitCounts(route).transfers, 2);
assert.equal(store.transitCounts(route).changes, 1);
assert.equal(store.transitCounts(route).complete, true);
await store.setTransfer(separate);
assert.equal(store.fareCost(route)!.total, 520);
await store.setTransfer({ ...separate, mode: 'operators', fallbackMode: 'separate' });
assert.equal(store.fareCost(route)!.total, 400);
console.log('explicit operator policy checks passed');
const marksStore = createContextStore();
const markCity = city([4,5,6]);
markCity.meta.name = 'MarkTown';
markCity.meta.stationServices = [[100,[4]], [200,[4,5]], [300,[5]], [400,[6]]];
await marksStore.attach(markCity);
marksStore.importJson(JSON.stringify({ format: 'skyline-atlas-context', operators: [{ id: 'a', name: 'Company A', rule: a }, { id: 'b', name: 'Company B', rule: b }], operatorLines: [{ ref: { id: 5, name: 'Line B', mode: 'metro' }, operatorId: 'b' }], physicalLines: [{ id:'main', name:'Main', mode:'train', operatorId:'a', path:[{id:1,a:100,b:200,from:0,to:1}], members:[{key:'ref',ref:{id:4,name:'Line A',mode:'train'},enabled:true,grade:'',stations:[100,200]}] }] }));
assert.deepEqual(marksStore.stationOperators([200]).map(o => o.id), ['a','b']);
assert.deepEqual(marksStore.stationOperators([100]).map(o => o.id), ['a']);
assert.deepEqual(marksStore.stationOperators([300]).map(o => o.id), ['b']);
assert.deepEqual(marksStore.stationOperators([200], [4]).map(o => o.id), ['a']);
assert.deepEqual(marksStore.stationOperators([400,999]), []);
console.log('station operator affiliation checks passed');
