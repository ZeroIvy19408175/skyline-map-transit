import assert from 'node:assert/strict';
import {groupPhysicalRanges,groupMembers} from '../src/physical-range-groups';
import type {PhysicalRange,TrackSlice} from '../src/physical-lines';
const s=(id:number,a:number,b:number,from=0,to=1):TrackSlice=>({id,a,b,from,to});
const path=[s(10,1,2,.1),s(11,2,3,0,.8)];
const reverse=(p:TrackSlice[])=>[...p].reverse().map(v=>({...v,from:v.to,to:v.from}));
const r=(key:string,id:number,direction:PhysicalRange['direction'],slices:TrackSlice[]):PhysicalRange=>({key,ref:{id,name:'Fixture',mode:'metro'},fromStop:direction==='forward'?1:99,toStop:direction==='forward'?3:98,fromName:direction==='forward'?'Tsunashima':'Sangonomiya',toName:direction==='forward'?'Sangonomiya':'Tsunashima',direction,slices,pieces:[],stations:[],distance:3560,coverage:1,defaultSelected:true});
const ranges=[r('a',36,'reverse',reverse(path)),r('b',36,'forward',path),r('c',36,'forward',[...path.slice(0,1),s(11,2,3,0,.4)]),r('d',88,'forward',path),r('e',88,'reverse',reverse([...path,s(12,3,4)])),r('f',127,'reverse',reverse(path)),r('g',127,'forward',[s(10,1,2,.1,.5),s(10,1,2,.5,1),s(11,2,3,0,.8)]),r('h',36,'reverse',reverse([s(10,1,2,.1),s(99,2,3,0,.8)]))];
const groups=groupPhysicalRanges(ranges,5000);
assert.deepEqual(groups.map(g=>g.indexes),[[0,1,2,7],[3,4],[5,6]]);
assert.equal(groups[0].sharedDistance,5000);
const members=new Map(ranges.map(v=>[v.key,{enabled:true,grade:''}]));
for(const m of groupMembers(ranges,members,36)){m.enabled=false;m.grade='Local';}
for(const key of ['a','b','c','h']){assert.equal(members.get(key)!.enabled,false);assert.equal(members.get(key)!.grade,'Local');}
for(const key of ['d','e','f','g'])assert.equal(members.get(key)!.enabled,true);
assert.equal(groupPhysicalRanges([r('x',241,'forward',path),r('y',241,'reverse',reverse(path)),r('z',241,'forward',path)],5000).length,1);
// Actual user's 14.32 km/194-section pasted UI dump: 620 prior rows, four raw IDs.
const actualCounts=[[36,217,.50],[88,183,.45],[223,3,.01],[241,217,.50]] as const;
const priorRows=actualCounts.flatMap(([id,count,coverage])=>Array.from({length:count},(_,i)=>({...r(`${id}-${i}`,id,i%2?'forward':'reverse',[s(i%194+1,1,2)]),distance:90,coverage,defaultSelected:true})));
const reduced=groupPhysicalRanges(priorRows,14320);
assert.equal(priorRows.length,620);assert.equal(reduced.length,4);
assert.deepEqual(reduced.map(g=>[g.range.ref.id,g.indexes.length]),actualCounts.map(([id,count])=>[id,count]));
assert.deepEqual(reduced.map(g=>Math.round(g.sharedDistance)),[7160,6444,143,7160]);
console.log('Actual pasted sample row counts: 620 → 4, #36×217 and #241×217 only one each; aggregate union distance and all-key toggle PASS');
