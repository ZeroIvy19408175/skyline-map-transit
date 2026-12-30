import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stationHanzi,stationHanziEntry,allStationHanzi} from '../src/chikose-station-names';
const names=process.argv[2]?JSON.parse(readFileSync(process.argv[2],'utf8')) as string[]:[];
assert.deepEqual(names.filter(n=>!stationHanziEntry(n)),[]);
for(const n of names)assert(/[\p{Script=Han}]/u.test(stationHanzi(n)),n);
assert.equal(stationHanzi('Kichijoji'),'吉祥寺');assert.equal(stationHanzi('Shinagawa'),'品川');assert.equal(stationHanzi('Shinchikose'),'新千歳');assert.equal(stationHanzi('Poplar Heights'),'白楊台');assert.equal(stationHanzi('不明'),'不明');
assert.equal(stationHanzi('67 Broadway st. Station'),stationHanzi('67 Broadway St. Station'));
console.log('Actual source names',names.length,'unique dictionary keys',allStationHanzi().size,'station dictionary checks pass');
