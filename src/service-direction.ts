export function serviceDirection(stops: string[], start: number, lineName = ""): { to?: string; via?: string; direction?: ReturnType<typeof yamanoteDirection> } | undefined {
  const y = yamanoteDirection(stops,start,lineName); if(y)return {to:y.places.en,direction:y};
  if (stops.length < 2 || !Number.isInteger(start)) return;
  const sequence: string[] = [], indices: number[] = [];
  for (const [i, name] of stops.entries()) {
    if (!name || sequence.at(-1) !== name) sequence.push(name);
    indices[i] = sequence.length - 1;
  }
  if (sequence.length > 1 && sequence[0] && sequence.at(-1) === sequence[0]) {
    const last = sequence.length - 1;
    for (let i = 0; i < indices.length; i++) if (indices[i] === last) indices[i] = 0;
    sequence.pop();
  }
  const n = sequence.length, k = indices[start];
  if (n < 2 || k === undefined) return;
  if (n % 2 === 0 && sequence.every(Boolean)) {
    for (let t = 0; t < n; t++) {
      let palindrome = true;
      for (let i = 1; i < n / 2; i++) if (sequence[(t + i) % n] !== sequence[(t - i + n) % n]) palindrome = false;
      if (!palindrome) continue;
      const distance = (t - k + n) % n, target = distance > 0 && distance <= n / 2 ? t : (t + n / 2) % n;
      if (sequence[target] !== sequence[k]) return { to: sequence[target] };
    }
  }
  // Short turns and skip-stop patterns are not necessarily exact palindromes.
  // A station between an immediately reversing pair of calls is strong turnback evidence.
  // Pick the first such point in actual travel order, never the station just left.
  for (let i=1;i<n;i++) {
    const t=(k+i)%n, here=sequence[t], before=sequence[(t-1+n)%n], after=sequence[(t+1)%n];
    if(here && here!==sequence[k] && before && before===after && before!==here)return {to:here};
  }
  if(lineName && !/yamanote|야마노테|山手線|central park shuttle|shuttle to central park|센트럴 파크 셔틀/i.test(lineName))return;
  for (let i = 1; i < n; i++) {
    const via = sequence[(k + i) % n];
    if (via && via !== sequence[k]) return { via };
  }
}


// Chikose Yamanote direction signs. Only stops on this actual ordered service are candidates;
// never add a skipped station from the name list. Walk at most one lap and exclude the current station.
const MAJOR_YAMANOTE = [
 {en:'Shinjuku',ko:'신주쿠',ja:'新宿',aliases:['shinjuku','신주쿠','新宿']},
 {en:'Shin-Chikose',ko:'신치코세',ja:'新千歳',aliases:['shinchikose','shinchitose','신치코세','신치토세','新千歳','新千岁']},
 {en:'Shimokitazawa',ko:'시모키타자와',ja:'下北沢',aliases:['shimokitazawa','시모키타자와','下北沢','下北泽']},
 {en:'Yongsan',ko:'용산',ja:'龍山',aliases:['yongsan','용산','龍山','龙山']},
 {en:'Shibuya',ko:'시부야',ja:'渋谷',aliases:['shibuya','시부야','渋谷']},
 {en:'Shinagawa',ko:'시나가와',ja:'品川',aliases:['shinagawa','시나가와','品川']},
 {en:'Harajuku',ko:'하라주쿠',ja:'原宿',aliases:['harajuku','하라주쿠','原宿']},
] as const;
const normY=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/[\s_–—-]/g,'');
const lookupY=(s:string)=>MAJOR_YAMANOTE.find(m=>(m.aliases as readonly string[]).includes(normY(s)));
export function yamanoteDirection(stops:string[],start:number,lineName:string) {
 if(!/yamanote|야마노테|山手線/i.test(lineName)||stops.length<2||start<0||start>=stops.length)return;
 const current=lookupY(stops[start]), names:string[]=[], found:typeof MAJOR_YAMANOTE[number][]=[];
 for(let i=1;i<stops.length&&found.length<2;i++){
  const name=stops[(start+i)%stops.length], m=lookupY(name);
  if(m&&m!==current&&!found.includes(m)){found.push(m);names.push(name);}
 }
 if(!found.length)return;
 const places={en:found.map(m=>m.en).join(' & '),ko:found.map(m=>m.ko).join('·'),ja:found.map(m=>m.ja).join('ー')};
 return {names,places,en:'for '+places.en,ko:places.ko+' 방면',ja:places.ja+'行き'};
}
