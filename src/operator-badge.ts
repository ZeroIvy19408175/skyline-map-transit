/** Stable sprite identity preserves all operators while the map source retiles. */
export const operatorBadgeKey=(marks:{id:string;logo?:string}[])=>JSON.stringify(marks.map(m=>[m.id,m.logo??'']));
/** Keep the two company marks separate, at full alpha, in one station sprite. */
export function operatorBadgeLayout(count:number,size=28,gap=3){return {width:size*count+gap*Math.max(0,count-1),height:size,slots:Array.from({length:count},(_,i)=>({x:i*(size+gap),size,alpha:1}))};}
