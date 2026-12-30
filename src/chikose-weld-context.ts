import { migrateLineDefinitions, syncDefinitionViews, type CityContext } from './context';
import type { WeldOverlay } from './chikose-weld';
import type { PhysicalMember } from './physical-lines';

/** On the private, combined service view only: keep physical paths/companies and
 * remap saved raw-service hop references. No persistence during attach. */
export function projectWeldContext(ctx:CityContext,meta:WeldOverlay):CityContext {
  if(ctx.city!=='Sendai'||ctx.privateWeldVersion===1)return ctx;
  const c=structuredClone(ctx);
  const pattern=(id:number)=>meta.patterns.find(p=>p.id===id);
  const expand=(m:PhysicalMember):PhysicalMember[]=>{
    if(m.ref.id===134)return meta.patterns.map(p=>({...m,key:'weld1-'+p.id+'-'+m.key,ref:{id:p.id,name:p.name,mode:'metro'},
      pieces:m.pieces?.map(q=>({...q,hop:q.hop+p.join}))}));
    const p=pattern(m.ref.id);
    return p?[{...m,pieces:m.pieces?.map(q=>({...q,hop:q.hop>=p.join?q.hop+p.added:q.hop}))}]:[m];
  };
  const satOwned=c.physicalLines.some(l=>l.members.some(m=>m.ref.id===134&&m.enabled&&m.pieces?.length));
  for(const l of c.physicalLines)l.members=l.members.flatMap(expand);
  // Keep standalone service assignments archived in the same context. They are no
  // longer matchable to a passenger service; if present, attach the old SAT company
  // and its full physical local section to both through patterns.
  if(!satOwned&&meta.satFallback&&!c.physicalLines.some(p=>p.id===meta.satFallback?.id)){
    const owner=c.operatorLines.find(x=>x.ref.id===134)?.operatorId??c.operators.find(x=>/^sat$/i.test(x.name))?.id??null;
    c.physicalLines.push({...structuredClone(meta.satFallback),operatorId:owner});
  }
  // Upstream visual groups are independent of physical track membership. If a
  // former SAT group used #134, replace it by the through-service identities,
  // without allowing any one raw service to occur twice across groups.
  if(c.groups){
    const existing=new Set(c.groups.flatMap(g=>g.lines.filter(r=>r.id!==134).map(r=>r.id)));
    const used=new Set<number>();
    c.groups=c.groups.map(g=>({...g,lines:g.lines.flatMap(r=>r.id===134?meta.patterns.filter(p=>!existing.has(p.id)).map(p=>({id:p.id,name:p.name,mode:'metro'})):[r]).filter(r=>!used.has(r.id)&&!!used.add(r.id))})).filter(g=>g.lines.length>1);
  }
  c.lineDefinitions=migrateLineDefinitions(c.groups,c.physicalLines);syncDefinitionViews(c);
  c.privateWeldVersion=1;
  return c;
}
