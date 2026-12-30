import type { Leg, Route } from './router';
import type { SectionPart } from './physical-fares';
import type { FareOperator } from './context';

export interface RideSectionDisplay extends SectionPart { name:string; color:string; mode:string; grade:string; serviceName?:string; railwayName?:string; operator?:FareOperator; headsign?:Leg['directionHint'] }
export interface ContinuousRide { kind:'ride'; legs:Leg[]; sections:RideSectionDisplay[] }
export type DisplayLeg=ContinuousRide|{kind:'walk';leg:Leg};
export interface RideDisplayProvider {
  sections:(leg:Leg)=>SectionPart[];
  line:(id:string)=>{color:string}|undefined;
  group:(id:number)=>{id?:string;name:string;color?:string}|undefined;
  operator:(id:string)=>FareOperator|undefined;
  rawOperator:(id:number)=>FareOperator|null|undefined;
  serviceGrade:(id:number)=>string|undefined;
  serviceDestination?:(id:number)=>string|undefined;
}
// Directions are not departure-board abbreviations. Prefer recorded sectional
// classes; only recognise a parenthesised qualifier when the entire qualifier is a grade.
const gradePatterns: [RegExp,string][]=[
 [/^airport (?:ltd\.?\s*exp(?:ress)?\.?|limited[ -]express)$/i,'Airport Limited Express'],
 [/^commuter (?:ltd\.?\s*exp(?:ress)?\.?|limited[ -]express)$/i,'Commuter Limited Express'],
 [/^regional (?:ltd\.?\s*exp(?:ress)?\.?|limited[ -]express)$/i,'Regional Limited Express'],
 [/^(?:ltd\.?\s*exp(?:ress)?\.?|limited[ -]express)$|^(?:特急|特快|특급)$/i,'Limited Express'],
 [/^(?:special rapid|新快速|特別快速|특별쾌속|신쾌속)$/i,'Special Rapid'],
 [/^(?:commuter special rapid|通勤特快|통근특별쾌속)$/i,'Commuter Special Rapid'],
 [/^(?:commuter rapid|通勤快速|통근쾌속)$/i,'Commuter Rapid'],
 [/^(?:rapid express|快速急行|쾌속급행)$/i,'Rapid Express'],
 [/^(?:commuter express|通勤急行|통근급행)$/i,'Commuter Express'],
 [/^(?:semi[ -]express|準急|준급)$/i,'Semi Express'],
 [/^(?:rapid|快速|쾌속)$/i,'Rapid'],
 [/^(?:express|急行|급행)$/i,'Express'],
 [/^(?:local|各駅停車|各停|普通|각역정차|각정|완행|일반)$/i,'Local'],
 [/^liner$/i,'Liner'],
];
const canonicalGrade=(v:string)=>gradePatterns.find(([r])=>r.test(v.trim().normalize('NFKC')))?.[1];
export function directionGrade(name:string, explicit?:string):string {
 const assigned=explicit?.trim();if(assigned)return canonicalGrade(assigned)??assigned;
 const bracket=[...name.normalize('NFKC').matchAll(/\(([^()]*)\)/g)].map(m=>canonicalGrade(m[1])).find(Boolean);
 if(bracket)return bracket;
 const raw=name.normalize('NFKC').replace(/\([^)]*\)/g,' ').trim();
 // Longer categories must be recognised before their shorter constituents.
 const phrases=['commuter special rapid','commuter rapid','commuter express','special rapid','rapid express','semi-express','semi express','airport limited express','commuter limited express','regional limited express','limited express','ltd. exp.','ltd. exp','ltd exp','rapid','express','local','liner'];
 for(const phrase of phrases){const i=raw.toLowerCase().indexOf(phrase);if(i>=0&&!/[a-z]/i.test(raw[i-1]??'')&&!/[a-z]/i.test(raw[i+phrase.length]??''))return canonicalGrade(phrase)??phrase;}
 for(const word of ['通勤特快','特別快速','新快速','通勤快速','快速急行','通勤急行','特急','特快','準急','快速','急行','各駅停車','各停','普通','통근특별쾌속','특별쾌속','신쾌속','통근쾌속','쾌속급행','통근급행','특급','준급','쾌속','급행','각역정차','완행'])if(raw.includes(word))return canonicalGrade(word)??word;
 return 'Local';
}
/** A separate branded/named service is a display identity only, never evidence
 * of an extra fare. A grade on an ordinary line is not a separate train brand. */
export function distinctServiceName(name:string):string|undefined{
 const n=name.trim().normalize('NFKC'),plain=n.replace(/\([^)]*\)/g,'').trim();
 if(/^(?:limited express trains? on |特急列車|특급열차)/i.test(plain))return n;
 if(/^(?:n['’]?ex|narita express)$/i.test(plain)||/\b(?:liner|homeway|romancecar)\b/i.test(plain)&&!/\bline\b/i.test(plain))return n;
 // A stored named service/number may be printed verbatim; never construct one.
 if(/^.+?\s+\d+\s+(?:limited express|ltd\.?\s*exp\.?)$/i.test(plain)&&!/\bline\b/i.test(plain))return n;
 return undefined;
}
const validColor=(v:string|undefined)=>v&&/^#[0-9a-f]{6}$/i.test(v)?v:undefined;
/** A vehicle ride is the router's actual contiguous boarding sequence.
 * A line/operator name alone can never manufacture through-running. */
export function continuousRides(route:Route,p:RideDisplayProvider):DisplayLeg[]{
 const out:DisplayLeg[]=[];
 for(const leg of route.legs){
  if(leg.kind!=='ride'||!leg.line){out.push({kind:'walk',leg});continue;}
  const last=out.at(-1);
  const current=leg.through&&last?.kind==='ride'?last:{kind:'ride' as const,legs:[],sections:[]};
  if(current!==last)out.push(current);
  current.legs.push(leg);
  const line=leg.line, group=p.group(line.id);
  for(const s of p.sections(leg)){
   const firstId=s.lineIds[0],op=s.assigned?(s.operatorId?p.operator(s.operatorId):undefined):p.rawOperator(line.id)??undefined;
   const railwayName=s.names.join(' / ')||group?.name||line.name;
   const grade=s.grades.length?[...new Set(s.grades.map(g=>directionGrade(line.name,g)))].join(' / '):directionGrade(line.name,p.serviceGrade(line.id));
   const named=distinctServiceName(line.name);
   const designatedGroup=group&&distinctServiceName(group.name);
   const separate=!!named&&named.toLowerCase()!==railwayName.toLowerCase()&&!!validColor(line.color);
   const serviceTitle=named&&!/^limited express trains? on /i.test(named)&&!/^(?:特急列車|특급열차)/.test(named)?named:undefined;
   const name=designatedGroup?group!.name:separate?named!:railwayName;
   const color=designatedGroup?validColor(group?.color)??line.color:separate?line.color:validColor(firstId?p.line(firstId)?.color:group?.color)??line.color;
   const section:RideSectionDisplay={...s,lineIds:s.lineIds.length?s.lineIds:group?.id?[group.id]:[],stopNames:[...s.stopNames],name,color,mode:line.mode,grade,operator:op??(!s.conflict&&(separate||designatedGroup)?p.rawOperator(line.id)??undefined:undefined),
    ...(separate&&railwayName!==name?{railwayName}:{}),...(serviceTitle?{serviceName:serviceTitle}:{})};
   const prev=current.sections.at(-1);
   // Same displayed railway section can span explicit linked raw legs. Keep
   // the timing, stops and name together, not an invented transfer at the link.
   if(prev&&prev.name===section.name&&prev.color===section.color&&prev.grade===section.grade&&prev.railwayName===section.railwayName&&prev.serviceName===section.serviceName&&prev.operator?.id===section.operator?.id&&prev.conflict===section.conflict&&JSON.stringify(prev.lineIds)===JSON.stringify(section.lineIds)){
    prev.distance+=section.distance; prev.seconds+=section.seconds;prev.stops+=section.stops;prev.stopNames.push(...section.stopNames);prev.endStation=section.endStation;prev.estimatedTime||=section.estimatedTime;
   }else current.sections.push(section);
  }
 }
 for(const item of out)if(item.kind==='ride'){
  const tail=item.legs.at(-1)!; const saved=tail.line&&p.serviceDestination?.(tail.line.id);
  const headsign=tail.directionHint??(saved?{to:saved}:undefined);
  for(const section of item.sections)section.headsign=headsign;
 }
 return out;
}

import {t,tn} from './i18n';
import {iconDataUrl} from './icons';
const esc=(s:string)=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
export function rideBadge(section:RideSectionDisplay){
 const color=validColor(section.color)??'#777777';
 const rgb=color.slice(1).match(/../g)!.map(n=>parseInt(n,16));
 const fg=rgb[0]*.299+rgb[1]*.587+rgb[2]*.114>160?'#111':'#fff';
 const image=section.operator?.logo??(typeof document!=='undefined'?iconDataUrl(section.mode,color):'');
 return `<span class="line-pill ride-section-badge" style="background:${color};color:${fg}">${image?`<img src="${esc(image)}" alt="">`:''}<span class="ride-badge-label">${esc(section.name)}</span></span>`;
}
export interface RideFormat { duration:(sec:number)=>string; clock:(sec:number)=>string; platform:(leg:Leg)=>string|undefined; }
export function rideTimeline(ride:ContinuousRide,fmt:RideFormat):string {
 const first=ride.legs[0],last=ride.legs.at(-1)!,sections=ride.sections;
 if(!sections.length)return '';
 const color=(s:RideSectionDisplay)=>validColor(s.color)??'#777777';
 const wait=first.wait??0,platform=fmt.platform(first),boarding=first.departure!==undefined?fmt.clock(first.departure):'';
 const waitLine=[first.transferWalk?t('Transfer walk {time}',{time:fmt.duration(first.transferWalk)}):'',wait>0?t('Wait ~{time}',{time:fmt.duration(wait)}):''].filter(Boolean).join(' · ');
 const start=`<li class="tr-stop tr-boarding" style="--ride-color:${color(sections[0])}"><i class="dot" style="border-color:${color(sections[0])}"></i><div class="tr-station-title"><b>${esc(first.from??'')}</b>${boarding?`<time>${esc(boarding)}</time>`:''}</div>${platform?`<div class="muted small">${esc(t('Platform {n}',{n:platform}))}</div>`:''}${waitLine?`<div class="muted small tr-wait">${esc(waitLine)} <span class="est">${t('estimate')}</span></div>`:''}</li>`;
 let seconds=0,minutes=0;
 const rows=sections.map((s,i)=>{
  seconds+=s.seconds;const rounded=Math.round(seconds/60)-minutes;minutes+=rounded;
  const duration=rounded>0?fmt.duration(rounded*60):t('Under 1 min');
  const name=s.headsign?.to??'',via=s.headsign?.via??'';
  const servicePrefix=s.serviceName?.replace(/\s+(?:limited express|ltd\.?\s*exp\.?)$/i,'');
  const title=servicePrefix?(/\bliner$/i.test(servicePrefix)&&s.grade==='Liner'?servicePrefix:[servicePrefix,s.grade].join(' ')):s.grade;
  const desc=[title,name].filter(Boolean).join(' ')+(via?' · '+t('Via {place}',{place:via}):'');
  const prior=sections[i-1];
  const continuation=i?`<li class="tr-continue"><span class="rail" style="background:linear-gradient(${color(prior)},${color(s)})"></span><div>${esc(t('Continue on the same vehicle'))}</div></li>`:'';
  const mid=s.stopNames.filter(Boolean);
  const count=s.stops===1&&/(?:limited express|ltd\.?\s*exp\.?|liner)/i.test(s.grade)?t('non-stop'):tn(s.stops,'{n} stop','{n} stops');
  const line=`<li class="tr-ride tr-section"><span class="rail" style="background:${color(s)}"></span><div><div class="tr-service-heading${s.serviceName||distinctServiceName(s.name)?' dedicated':''}">${rideBadge(s)}${desc?`<span class="tr-headsign">${esc(desc)}</span>`:''}</div>${s.railwayName?`<div class="muted small">${esc(s.railwayName)}</div>`:''}<div class="muted small tr-section-time">${esc(duration)} (${esc(count)})${s.estimatedTime?` <span class="est">${t('estimate')}</span>`:''}</div>${mid.length>1?`<details><summary>${tn(s.stops,'Ride {n} stop','Ride {n} stops')}</summary><ul class="mid">${mid.map(n=>`<li>${esc(n)}</li>`).join('')}</ul></details>`:''}${s.conflict?`<div class="muted small">${t('Conflicting operator assignments')}</div>`:''}</div></li>`;
  return continuation+line;
 }).join('');
 const end=`<li class="tr-stop tr-alighting" style="--ride-color:${color(sections.at(-1)!)}"><i class="dot" style="border-color:${color(sections.at(-1)!)}"></i><div class="tr-station-title"><b>${esc(last.to??'')}</b>${last.arrival!==undefined?`<time>${esc(fmt.clock(last.arrival))}</time>`:''}</div></li>`;
 return start+rows+end;
}
