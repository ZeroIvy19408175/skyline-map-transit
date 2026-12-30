// Local-only Node extraction. The original game save is opened read-only.
import fs from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { parseCity } from '../src/parse';
import { loadSim } from '../src/sim';
import { encodeLocalSidecar, decodeLocalSidecar } from '../src/local-crp-cache';
import { loadSkysave, makeSkysave, mapFingerprint } from '../src/skysave';

const [mapFile,saveFile,outDir]=process.argv.slice(2);
if(!mapFile||!saveFile||!outDir)throw new Error('Usage: node --import tsx tools/crp-local-extract.ts map.cslmap.gz save.crp cache-dir');
const t0=performance.now(), memory=()=>Object.fromEntries(Object.entries(process.memoryUsage()).map(([k,n])=>[k,Math.round(n/1048576)]));
const step=(s:string)=>console.log(JSON.stringify({step:s,seconds:Math.round((performance.now()-t0)/100)/10,MiB:memory()}));
const mapStat=fs.statSync(mapFile),saveStat=fs.statSync(saveFile);
const mapCompressed=fs.readFileSync(mapFile);
const city=parseCity((mapFile.endsWith('.gz')?gunzipSync(mapCompressed):mapCompressed).toString('utf8'));
global.gc?.();step('Map parsed');
let data:Buffer|null=fs.readFileSync(saveFile);
let buf:ArrayBuffer|null=data.byteOffset===0&&data.byteLength===data.buffer.byteLength?data.buffer as ArrayBuffer:data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength) as ArrayBuffer;
data=null;
const result=await loadSim(buf,city,step);
buf=null;global.gc?.();
if(!result.ok){console.error(JSON.stringify(result));process.exit(2);}
if(fs.statSync(saveFile).mtimeMs!==saveStat.mtimeMs||fs.statSync(mapFile).mtimeMs!==mapStat.mtimeMs)throw new Error('Input changed during extraction');
step('Decoded simulation data');
console.log(JSON.stringify({save:result.save,validation:result.v,unavailable:result.unavailable,stats:{population:result.city?.population,lines:result.lines?.length,traffic:result.traffic?.ids.length,buildings:result.buildings?.ids.length},people:!!result.people,scenery:!!result.scenery}));
fs.mkdirSync(outDir,{recursive:true,mode:0o700});
const atomic=(name:string,bytes:Uint8Array)=>{const f=path.join(outDir,name);fs.writeFileSync(f+'.tmp',bytes,{mode:0o600});fs.renameSync(f+'.tmp',f);return bytes.length;};
const compact=await makeSkysave(result,city);
const checked=await loadSkysave(compact,city,step);
if(!checked.ok)throw new Error('Compact cache verification failed: '+checked.code);
const cacheBytes=atomic('city.skysave',compact);
const sidecars:Record<string,number>={},fingerprint=await mapFingerprint(city),savedAt=result.save.savedAt;
const follow=result.people?.movers?.citizen.length?{shown:result.people.movers.citizen.length,moving:result.people.moving}:undefined;
const hauls=result.people?.hauls?{freight:result.people.hauls.freight.counts,service:result.people.hauls.service.counts}:undefined;
for(const k of ['people','scenery'] as const){
 const value=result[k];if(!value)continue;
 global.gc?.();
 const bytes=await encodeLocalSidecar(k,{fingerprint,savedAt},value);
 const check=await decodeLocalSidecar(bytes,k,{fingerprint,savedAt});if(!check||typeof check!=='object')throw new Error('Sidecar verification failed');
 sidecars[k]=atomic(k+'.skybin',bytes);
 delete result[k];step('Saved local '+k+' sidecar');
}
global.gc?.();
const manifest={fingerprint,follow,hauls,mapFile:path.basename(mapFile),mapBytes:mapStat.size,mapMtime:mapStat.mtimeMs,saveFile:path.basename(saveFile),saveBytes:saveStat.size,saveMtime:saveStat.mtimeMs,save:result.save,validation:result.v,unavailable:result.unavailable,cacheBytes,sidecars,elapsedMs:Math.round(performance.now()-t0),peakRSSBytes:process.resourceUsage().maxRSS*1024};
atomic('manifest.json',new TextEncoder().encode(JSON.stringify(manifest,null,2)));
console.log(JSON.stringify(manifest));
