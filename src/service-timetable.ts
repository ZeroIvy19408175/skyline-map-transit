// Chikose Transit: modeled headways, platform transfer times, periodic departures.
import { modeParams, type Piece } from './transit-time';
import { serviceDirection } from './service-direction';
import { sameCorridor, type PlatformFace } from './platform-faces';
import type { XY } from './geo';
const original: Record<string,number> = {"tozai line (rapid)": 300, "metro line 2": 150, "metro line 4 (star ferry t3 bound)": 300, "metro line 4 (kita-shinagawa bound)": 300, "local train a": 150, "shinbundang line (thru service to shonan tramways)": 300, "shinbundang line": 300, "local train b": 150, "rapid yongsan": 300, "nanba line (local)": 300, "metro line 3": 300, "metro line 3 thru service to tozai line": 300, "metro line 6": 150, "shinjuku line": 150, "gtx-a": 150, "shin-rapid h": 300, "sendai automated tramways": 300, "shuttle to lafayette": 150, "yurakucho line": 150, "ginza line": 150, "s-train": 300, "metro line 1": 150, "hanzomon line": 150, "den-en-toshi line": 150, "keio liner": 300, "merto line 5": 150, "local train c": 150, "shonan tramways (airport ltd. exp)": 300, "shonan tramways (local)": 300, "shuttle to central park": 150, "kawagoe blue line": 150, "fukutoshin line": 150, "ui-sinseol line": 150, "kehin-tohoku line": 180, "saikyo line (local)": 180, "shonan-shinjuku line": 180, "yamanote line (clockwise)": 180, "yamanote line (counter-clockwise)": 180, "tokaido line": 180, "chuo-sobu line": 180, "n'ex": 180, "chuo line (special rapid)": 180, "chuo line (rapid)": 180, "joban line (rapid)": 180};
export function interval(line: {name:string; mode:string}): number {
  if (line.mode === 'train' || line.mode === 'metro') return original[line.name.toLowerCase()] ?? (line.mode === 'train' ? 180 : /express|rapid|liner|thru|through|limited/i.test(line.name) ? 300 : 150);
  return modeParams(line.mode).wait * 2;
}
export const transferSeconds = (from:number,to:number) => from===to ? 120 : 180;
export const nextDeparture = (clock:number,offset:number,period:number) => offset+Math.ceil((clock-offset)/period)*period;
// Shared by route search and replay. Count an already walked transfer once; through passengers stay aboard.
export function boardingPlan(clock:number,arrival:number|null,from:number,to:number,offset:number,period:number,throughDwell:number|null=null) {
 if(throughDwell!==null)return {departure:clock+throughDwell,walk:0,wait:0,onboardDwell:throughDwell};
 const walk=arrival===null?0:Math.max(0,arrival+transferSeconds(from,to)-clock);
 const ready=clock+walk,departure=nextDeparture(ready,offset,period);
 return {departure,walk,wait:departure-ready,onboardDwell:0};
}
/** Rail timetable phases are modeled; other modes have only a mean wait in the export.
 * Do not infer bus/ferry departure phase from approximate map geometry. */
export function modeBoardingPlan(clock:number,arrival:number|null,from:number,to:number,offset:number,line:{name:string;mode:string}) {
  if (line.mode==='metro'||line.mode==='train') return boardingPlan(clock,arrival,from,to,offset,interval(line));
  const walk=arrival===null?0:Math.max(0,arrival+transferSeconds(from,to)-clock);
  const wait=modeParams(line.mode).wait;
  return {departure:clock+walk+wait,walk,wait,onboardDwell:0};
}
export interface TimedService {id:number;name:string;mode:string;color:string;stops:number[];names:string[];offsets:number[];interval:number;headsigns?:Record<number,{to?:string;via?:string}>;platformFaces?:(PlatformFace|undefined)[];loopDirection?:'Clockwise'|'Counter-clockwise'}
export interface BoardCall {line:TimedService;stop:number;index:number;direction:string;terminal:boolean;via:boolean;departure:number}
export function nextCalls(line:TimedService,index:number,clock:number,count=3):BoardCall[] {
  const n=line.stops.length, following=(index+1)%n;
  // Adjacent duplicate calls at a turnback: first is arrival-only, later node has outgoing train.
  if(n<2 || line.stops[index]===line.stops[following] || (line.names[index] && line.names[index]===line.names[following]))return [];
  const direction=line.headsigns?.[index]??serviceDirection(line.names,index,line.name);
  const dest=direction?.to ?? direction?.via ?? '';
  const first=nextDeparture(clock,line.offsets[index]??0,line.interval);
  let prev=(index-1+n)%n;while(prev!==index&&line.names[prev]===line.names[index])prev=(prev-1+n)%n;
  const terminal=!!direction?.to && prev!==index&&line.names[prev]===line.names[following];
  return Array.from({length:count},(_,i)=>({line,stop:line.stops[index],index,direction:dest,via:!!direction?.via,terminal,departure:first+i*line.interval}));
}
export const operatingClock = (value:string) => {const [h,m]=value.split(':').map(Number); return ((h<5?h+24:h)*60+m)*60;};
export const boardTime = (seconds:number) => {const s=Math.round(seconds),pad=(v:number)=>String(v).padStart(2,'0');return pad(Math.floor(s/3600)%24)+':'+pad(Math.floor(s/60)%60)+(s%60?':'+pad(s%60):'');};

// Original Chikose stock profiles by exact service name: cap km/h, acceleration, brake, dwell, signal allowance.
const stock: Record<string,number[]> = {"tozai line (rapid)": [100.0, 0.94, 1.05, 35, 8], "metro line 2": [80.0, 0.94, 1.05, 35, 8], "metro line 4 (star ferry t3 bound)": [90.0, 0.94, 1.05, 35, 8], "metro line 4 (kita-shinagawa bound)": [90.0, 0.94, 1.05, 35, 8], "local train a": [80.0, 0.92, 1.04, 35, 8], "shinbundang line (thru service to shonan tramways)": [100.0, 0.88, 1.03, 35, 8], "shinbundang line": [100.0, 0.88, 1.03, 35, 8], "local train b": [80.0, 0.92, 1.04, 35, 8], "rapid yongsan": [90.0, 0.92, 1.05, 35, 8], "nanba line (local)": [90.0, 0.92, 1.05, 35, 8], "metro line 3": [120.0, 0.91, 1.06, 35, 8], "metro line 3 thru service to tozai line": [120.0, 0.91, 1.06, 35, 8], "metro line 6": [90.0, 0.92, 1.05, 35, 8], "shinjuku line": [90.0, 0.94, 1.07, 35, 8], "gtx-a": [160.0, 0.72, 1.03, 35, 8], "shin-rapid h": [160.0, 0.82, 1.02, 35, 8], "sendai automated tramways": [90.0, 1.04, 1.1, 35, 8], "shuttle to lafayette": [45.0, 1.05, 1.1, 35, 8], "yurakucho line": [90.0, 0.93, 1.06, 35, 8], "ginza line": [80.0, 0.94, 1.08, 35, 8], "s-train": [110.0, 0.83, 1.02, 35, 8], "metro line 1": [80.0, 0.95, 1.07, 35, 8], "hanzomon line": [90.0, 0.91, 1.05, 35, 8], "den-en-toshi line": [100.0, 0.88, 1.02, 35, 8], "keio liner": [110.0, 0.84, 1.0, 35, 8], "merto line 5": [80.0, 0.94, 1.06, 35, 8], "local train c": [80.0, 0.92, 1.04, 35, 8], "shonan tramways (airport ltd. exp)": [90.0, 0.91, 1.03, 35, 8], "shonan tramways (local)": [90.0, 0.91, 1.03, 35, 8], "shuttle to central park": [45.0, 1.05, 1.1, 35, 8], "kawagoe blue line": [90.0, 0.91, 1.06, 35, 8], "fukutoshin line": [90.0, 0.93, 1.06, 35, 8], "ui-sinseol line": [80.0, 1.0, 1.1, 35, 8], "kehin-tohoku line": [100.0, 0.82, 1.02, 40, 12], "saikyo line (local)": [100.0, 0.79, 0.98, 40, 12], "shonan-shinjuku line": [120.0, 0.65, 0.9, 45, 12], "yamanote line (clockwise)": [90.0, 0.88, 1.02, 40, 12], "yamanote line (counter-clockwise)": [90.0, 0.88, 1.02, 40, 12], "tokaido line": [120.0, 0.65, 0.9, 45, 12], "chuo-sobu line": [100.0, 0.84, 1.0, 40, 12], "n'ex": [120.0, 0.8, 1.0, 40, 12], "chuo line (special rapid)": [110.0, 0.82, 1.02, 40, 12], "chuo line (rapid)": [110.0, 0.82, 1.02, 40, 12], "joban line (rapid)": [120.0, 0.77, 0.98, 40, 12]};
export const dwellFor = (line:{name:string;mode:string}) => stock[line.name.toLowerCase()]?.[3]??modeParams(line.mode).dwell;
export function stockHop(pieces:Piece[],line:{name:string;mode:string}): number|null {
  const params=stock[line.name.toLowerCase()];
  if(!params || !['metro','train'].includes(line.mode) || !pieces.length)return null;
  const [cap,acc,dec,,signal]=params, seg=pieces.filter(p=>p.len>0).map(p=>({meters:p.len,cap:Math.min(cap,p.limit>0?p.limit:cap)/3.6}));
  if(!seg.length)return null;
  const n=seg.length,v=Array(n+1).fill(Infinity);v[0]=v[n]=0;
  for(let i=1;i<n;i++)v[i]=Math.min(seg[i-1].cap,seg[i].cap);
  for(let i=0;i<n;i++)v[i+1]=Math.min(v[i+1],Math.sqrt(v[i]**2+2*acc*seg[i].meters));
  for(let i=n-1;i>=0;i--)v[i]=Math.min(v[i],Math.sqrt(v[i+1]**2+2*dec*seg[i].meters));
  let sec=0;
  for(let i=0;i<n;i++){
    const {meters,cap:c}=seg[i],a=v[i],b=v[i+1],peak=Math.min(c,Math.sqrt((2*acc*dec*meters+dec*a*a+acc*b*b)/(acc+dec)));
    const ad=(peak*peak-a*a)/(2*acc),bd=(peak*peak-b*b)/(2*dec);
    sec+=(peak-a)/acc+(peak-b)/dec+Math.max(0,meters-ad-bd)/Math.max(.01,peak);
  }
  return sec+signal;
}

import type { CityContext } from './context';

// Departure display only: user-defined grade takes priority over a name-derived token.
export function departureGrade(lineName:string, assigned?:string):string {
 const explicit=assigned?.trim();
 if(explicit && explicit.normalize('NFKC').toLowerCase()!==lineName.trim().normalize('NFKC').toLowerCase())return explicit;
 const n=lineName.normalize('NFKC').replace(/\([^)]*\)/g,'');
 if(/(?:\bltd\s*\.?\s*exp(?:ress)?\b|\blimited[\s-]*express\b|特急|特快|특급)/i.test(n))return 'Ltd.Exp.';
 if(/(?:\brapid\b|快速|쾌속)/i.test(n))return 'Rapid';
 if(/(?:\bexpress\b|急行|급행)/i.test(n))return 'Express';
 if(/(?:\blocal\b|各駅停車|各停|普通|각역정차|각정|완행|일반)/i.test(n))return 'Local';
 return '';
}
export interface ScheduledBoard {label:string;variant:string;calls:(BoardCall&{grade:string})[];color:string;logo?:string;stop:number;platformLabel?:string;face?:PlatformFace;serviceNames?:string[];stationImportance?:Record<string,number>}
export function boardsFor(stops:number[], services:TimedService[],clock:number,ctx:CityContext|null|undefined): ScheduledBoard[] {
 const ids=new Set(stops), groups=new Map<string,ScheduledBoard>();
 const stationImportance:Record<string,number>=Object.create(null);
 for(const line of services)for(const name of new Set(line.names))stationImportance[name]=(stationImportance[name]??0)+1;
 for(const line of services) for(const [index,stop] of line.stops.entries()){
  if(!ids.has(stop))continue;
  const calls=nextCalls(line,index,clock); const call=calls[0]; if(!call)continue;
  const member=ctx?.physicalLines.flatMap(p=>p.members.filter(m=>m.enabled&&m.ref.id===line.id&&m.pieces?.some(piece=>piece.hop===index)).map(m=>({p,m}))).at(0);
  const op=ctx?.operators.find(o=>o.id===(member?.p.operatorId??ctx?.operatorLines.find(a=>a.ref.id===line.id)?.operatorId));
  const name=member?.p.name??line.name,operator=op?.name??(line.mode==='train'?'Rail':'Metro'),direction=(call.via?'via ':'')+call.direction;
  const face=line.platformFaces?.[index];
  const pattern=ctx?.serviceLines.find(s=>s.ref.id===line.id&&s.ref.mode===line.mode)?.pattern;
  const explicit=member?.m.grade?.trim()||((pattern&&pattern!=='unspecified')?pattern[0].toUpperCase()+pattern.slice(1):undefined);
  const grade=line.loopDirection??(departureGrade(line.name,explicit)||'Local');
  const key=face?face.key:`stop:${stop}`;
  const isJR=line.mode==='train'&&(op?/\bJR\b|Japan Rail|旅客鉄道/i.test(op.name):/^(?:chuo|chūō|keihin-tohoku|kehin-tohoku|saikyo|shonan-shinjuku|yamanote|tokaido|joban|n.ex)/i.test(line.name));
  const variant=line.mode==='train'?(isJR&&call.terminal?'terminal':'jr'):'metro';
  const group=groups.get(key)??{label:operator+' · '+name+' · '+direction,variant,calls:[],color:line.color,logo:op?.logo,stop,face,stationImportance};
  if(group.variant==='terminal'&&variant!=='terminal')group.variant=variant;
  group.calls.push(...calls.map(c=>({...c,grade})));groups.set(key,group);
 }
 return [...groups.values()].map(g=>({...g,serviceNames:[...new Set(g.calls.map(c=>c.line.name))],calls:g.calls.sort((a,b)=>a.departure-b.departure).slice(0,4)}));
}

export function boardTrackSections(boards:ScheduledBoard[],entry?:XY):ScheduledBoard[][]{
 const sections:ScheduledBoard[][]=[];
 for(const board of boards){const face=board.face;const group=sections.find(x=>face&&x[0].face?sameCorridor(face,x[0].face):!face&&!x[0].face);if(group)group.push(board);else sections.push([board]);}
 const distance=(s:ScheduledBoard[])=>entry?Math.min(...s.map(b=>b.face?Math.hypot(b.face.at[0]-entry[0],b.face.at[1]-entry[1]):Infinity)):0;
 return sections.sort((a,b)=>distance(a)-distance(b)).map(section=>section.sort((a,b)=>(a.face?.track??a.stop)-(b.face?.track??b.stop)||(a.face?.lane??0)-(b.face?.lane??0)).map((board,i)=>({...board,platformLabel:board.face?String(i+1):undefined})));
}

const escapeBoard = (v:string) => v.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
export function boardMarkup(groups:ScheduledBoard[],stopLabel:string):string{
  return groups.map(g=>`<section class="transit-led ${g.variant}" data-platform="${g.stop}"><header>${g.logo?`<img src="${escapeBoard(g.logo)}" alt="">`:''}<i style="background:${escapeBoard(g.color)}"></i>${g.platformLabel?`<span class="led-platform">${escapeBoard(stopLabel)} <b>${escapeBoard(g.platformLabel)}</b></span>`:""}<span class="led-direction">${escapeBoard(g.label)}</span></header><div class="led-screen">${g.calls.map(c=>`<div class="led-row"><time>${boardTime(c.departure)}</time><span>${escapeBoard(c.grade)}</span><strong>${escapeBoard((c.via?'via ':'')+c.direction)}</strong></div>`).join('')}</div></section>`).join('');
}
