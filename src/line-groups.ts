// Several of the game's lines as the one line they stand for: both ways round a circle, branches, local and express.
// The player says which belong together (kept with the city's fares, context.ts); this file proposes them and draws the
// panel's parts. Directions, fares and times go on per game line.
import type { BuiltCity } from './build';
import type { ContextStore } from './context-ui';
import { t, tn } from './i18n';

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
type Line = BuiltCity['meta']['lines'][number];

/** what two names begin with, in whole words; nothing when they differ in a number ("Line 5" of "Line 5 Macheon" and "Line 5 Hanam", nothing of "Line 1" and "Line 10") */
export function commonName(a: string, b: string): string {
  let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++;
  const next = [a.slice(i), b.slice(i)];
  if (next.some((s) => /^\p{N}/u.test(s))) return '';
  // Korean and Chinese put words together without a space: there the cut is good where it is
  const word = next.some((s) => /^\p{L}/u.test(s)) && !/[\p{Script=Hangul}\p{Script=Han}]$/u.test(a.slice(0, i));
  const name = a.slice(0, i).replace(word ? /[\p{L}\p{N}]*$/u : '', '').replace(/[^\p{L}\p{N}]+$/u, '');
  return /\p{L}/u.test(name) ? name : '';
}
/** lines that look like one: of one kind, on mostly the same stations, and alike in name or colour, or on nearly all of them */
export function alike(a: Line, b: Line): boolean {
  if (a.type !== b.type || a.id === b.id) return false;
  const A = new Set(a.stopNames?.filter(Boolean)), B = new Set(b.stopNames?.filter(Boolean)), least = Math.min(A.size, B.size);
  const both = [...A].filter((x) => B.has(x)).length;
  if (both < 3) return false; // two stations in common can be chance
  return both / least >= (a.color === b.color || commonName(a.name, b.name).length > 1 ? 0.5 : 0.8);
}

const bullet = (l: Line) => `<i class="swatch" style="background:${l.color}"></i>`;
/** where a line runs, in a few words */
function route(l: Line): string {
  const n = l.stopNames ?? [], a = n[0], b = n[n.length - 1];
  return (l.shape === 'both' && a && b ? `${a} – ${b} · ` : '') + tn(n.length || l.stops, '{n} stop', '{n} stops');
}

export function createLineGroups(d: { store: ContextStore; lines: () => Line[]; edit: (id:string) => void; create: (name:string,ids:number[],mode:string) => void }) {
  const linesOf = (ids:number[]) => ids.flatMap(id=>d.lines().find(l=>l.id===id)??[]);
  const services = (ls:Line[],here?:number) => ls.map(l=>`<button class="arr-row" data-line="${l.id}"${l.id===here?' aria-current="true"':''}>${bullet(l)}<span class="nm"><b>${esc(l.name)}</b><small>${esc(route(l))}</small></span></button>`).join('');
  const near=(l:Line)=>d.lines().filter(x=>alike(l,x)&&!d.store.groupOf(x.id));
  function wire(body:HTMLElement) {
    body.addEventListener('click',e=>{
      const b=(e.target as HTMLElement).closest<HTMLElement>('[data-lg]');if(!b)return;
      if(b.dataset.lg==='edit'){d.edit(b.dataset.of!);return;}
      const l=d.lines().find(x=>x.id===Number(b.dataset.of));if(!l)return;
      const like=b.dataset.lg==='like'?near(l):[];
      d.create(like.reduce((n,x)=>commonName(n,x.name),l.name)||l.name,[l.id,...like.map(x=>x.id)],l.type);
    });
  }
  return { wire, close:()=>{}, linesOf, services,
    lineHtml(l:Line) {
      if(l.type==='tour'||l.type==='air')return '';
      const defs=d.store.groupsOf(l.id),like=near(l);
      return `<div class="lg">${defs.length?defs.map(g=>`<div class="p-row"><span>${esc(t('Part of {name}',{name:g.name}))}</span><span><button class="pill" data-group="${g.at}">${esc(t('Show {name}',{name:g.name}))}</button></span></div>`).join(''):like.length?`<p class="p-note">${esc(t('Shares most of its stations with {names}.',{names:like.map(x=>x.name).join(', ')}))}</p>`:''}<div class="p-actions"><button class="pill" data-lg="${like.length?'like':'new'}" data-of="${l.id}">${t('Add through-running line')}</button></div></div>`;
    },
    groupHtml(at:number) {
      const g=d.store.groups[at];if(!g)return '';
      return `<div class="lg">${services(linesOf(g.lines))}<div class="p-actions"><button class="pill" data-lg="edit" data-of="${esc(g.id)}">${t('Edit')}</button></div></div>`;
    }
  };
}
