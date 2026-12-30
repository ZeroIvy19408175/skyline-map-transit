import { modeBoardingPlan } from "../src/service-timetable";
import assert from 'node:assert/strict';
import { interval, nextDeparture, transferSeconds, stockHop, dwellFor, nextCalls, boardsFor, boardMarkup, boardingPlan, boardTime } from '../src/service-timetable';
assert.equal(interval({name:'Chuo Line (Rapid)',mode:'train'}),180);
assert.equal(interval({name:'Tozai Line (Rapid)',mode:'metro'}),300);
assert.equal(transferSeconds(1,1),120);assert.equal(transferSeconds(1,2),180);
assert.equal(nextDeparture(8*3600+10,0,180),8*3600+180);
const line={name:'Metro Line 3',mode:'metro'}, pieces=Array.from({length:5},()=>({len:800,limit:80,highway:false}));
const rapid=stockHop(pieces,line)!, local=pieces.reduce((sum,p)=>sum+stockHop([p],line)!,0)+4*dwellFor(line);
assert(local-rapid>4*dwellFor(line),'skip four stops saves braking/acceleration in addition to dwell');
console.log({rapid,local,saved:local-rapid});
const pattern={id:1,name:line.name,mode:line.mode,color:'#fff',stops:[1,2,3,4],names:['A','B','C','B'],offsets:[0,100,200,300],interval:180};
assert.equal(nextCalls(pattern,1,0)[0].direction,'C');assert.equal(nextCalls(pattern,3,0)[0].direction,'A');assert(nextCalls(pattern,0,0)[0].terminal);
console.log('periodic departures/direction/stock tests passed');

import { emptyContext } from '../src/context';
const ctx=emptyContext('fixture');
ctx.operators=[{id:'jr',name:'JR',rule:null},{id:'metro',name:'Metro',rule:null}];
ctx.operatorLines=[{ref:{id:1,name:'Tozai',mode:'metro'},operatorId:'metro'},{ref:{id:2,name:'Nanba',mode:'train'},operatorId:'jr'}];
const boards=boardsFor([2,4,22],[{...pattern,name:'Tozai'},{...pattern,id:2,name:'Nanba',mode:'train',stops:[21,22,23,24]}],0,ctx);
assert.equal(boards.length,3);
assert(boards.some(b=>b.label.startsWith('JR · Nanba')&&b.stop===22));
assert.equal(boards.filter(b=>b.label.startsWith('Metro · Tozai')).length,2);
assert(boards.every(b=>b.calls.length&&b.calls.every(c=>c.stop===b.stop)));
console.log('station operator/line/platform/direction board separation passed');

const html=boardMarkup(boards,'Platform');
assert.equal((html.match(/<section class="transit-led/g)||[]).length,3);
assert.equal((html.match(/class="led-row"/g)||[]).length,9);
for(const node of [2,4,22])assert(html.includes('data-platform="'+node+'"'));
assert(html.includes('JR · Nanba')&&html.includes('Metro · Tozai')&&html.includes('00:01'));
console.log('synthetic UI markup passed');

const arrive=8*3600+5*60, period=150, offset=8*3600+7*60+30;
const cross=boardingPlan(arrive,arrive,100,101,offset,period);
assert.equal(cross.departure,8*3600+10*60);
assert.equal(cross.walk,180);assert.equal(cross.wait,120);assert.equal(cross.walk+cross.wait,300);
const same=boardingPlan(arrive,arrive,100,100,offset,period);
assert.equal(same.departure,offset);assert.equal(same.walk,120);assert.equal(same.wait,30);
const on=boardingPlan(arrive,null,100,101,offset,period,30);
assert.equal(on.departure,arrive+30);assert.equal(on.wait,0);assert.equal(on.walk,0);assert.equal(on.onboardDwell,30);
assert.equal(boardTime(same.departure),'08:07:30');
assert.equal(boardTime(cross.departure),'08:10');
const stub={...pattern,stops:[1,2,3,4,5],names:['A','B','B','C','B'],offsets:[0,100,120,200,300]};
assert.equal(nextCalls(stub,1,0).length,0);
assert(nextCalls(stub,2,0).length);
assert.equal(nextCalls({...pattern,stops:[1,2,3,4,1],names:['A','B','C','B','A'],offsets:[0,100,200,300,400]},4,0).length,0);
assert(boardMarkup(boardsFor([1],[pattern],0,ctx),'Platform').includes('transit-led metro'));
const jr={...pattern,id:2,name:'Chuo Line (Rapid)',mode:'train',stops:[21,22,23,24]};
assert.equal(boardsFor([21],[jr],0,ctx)[0].variant,'terminal');
assert.equal(boardsFor([22],[jr],0,ctx)[0].variant,'jr');
assert.equal(boardsFor([21],[{...jr,names:['A','B','C','D']}],0,ctx)[0].variant,'jr');
console.log('transfer clock, onboard dwell, terminal arrival-only and variant checks passed');

import { departureGrade } from '../src/service-timetable';
for(const [name,expected] of [
 ['Tozai Line (Local)',''],['Tozai Line (Express)',''],['Tokaido Rapid','Rapid'],
 ['Keikyu Limited Express','Ltd.Exp.'],['Airport Ltd.Exp.','Ltd.Exp.'],['空港特急','Ltd.Exp.'],
 ['중앙선 특급','Ltd.Exp.'],['수도권 급행','Express'],['조반선 쾌속','Rapid'],['중앙선 각역정차','Local'],
 ['特急 Express','Ltd.Exp.'],['Nanba Line','']
]) assert.equal(departureGrade(name),expected,name);
assert.equal(departureGrade('Tozai Line (Local)','Commuter Semi-Express'),'Commuter Semi-Express');
assert.equal(departureGrade('Tozai Line (Local)','Tozai Line (Local)'),'');
assert.equal(boardsFor([2],[{...pattern,name:'Tozai Line (Local)'}],0,null)[0].calls[0].grade,'Local');
console.log('departure grade normalization and explicit grade priority passed');

const nonPublic=boardMarkup([{...boards[0],stop:29276,platformLabel:undefined}],'Platform');
assert(!nonPublic.replace(/data-platform="29276"/,'').includes('29276'));
assert(boardMarkup([{...boards[0],stop:29276,platformLabel:'4'}],'Platform').includes('<b>4</b>'));

const serviceCtx=emptyContext('fixture');serviceCtx.serviceLines=[{ref:{id:1,name:'Tozai Line (Wrong)',mode:'metro'},groupId:null,pattern:'rapid',destination:''}];
assert.equal(boardsFor([2],[{...pattern,name:'Tozai (Express)'}],0,serviceCtx)[0].calls[0].grade,'Rapid');
assert.equal(boardsFor([2],[{...pattern,name:'Tozai (Express)'}],0,null)[0].calls[0].grade,'Local');
assert.equal(boardsFor([2],[{...pattern,name:'Yamanote Line (Counter-Clockwise)',loopDirection:'Clockwise'}],0,null)[0].calls[0].grade,'Clockwise');
console.log('assigned service pattern and geometry loop direction override name; parentheses ignored');

// A missing departure timetable cannot get an invented phase from approximate geometry.
const bus={name:"BRT 4101",mode:"bus"};
assert.equal(modeBoardingPlan(28800,null,-1,1,40,bus).wait,180);
assert.equal(modeBoardingPlan(28800,null,-1,1,240,bus).wait,180);
assert.equal(modeBoardingPlan(28860,28800,1,2,123,bus).walk,120);
