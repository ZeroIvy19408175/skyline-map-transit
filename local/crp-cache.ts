// Local-only read-only cache access. No user-supplied path, no raw CRP exposure.
import fs from 'node:fs';import path from 'node:path';import os from 'node:os';
import type {IncomingMessage,ServerResponse} from 'node:http';
const BASE=path.join(os.homedir(),'Library/Caches/skyline-map-local');
const LOCAL=/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;
export function crpCacheHandler(req:IncomingMessage,res:ServerResponse,next:()=>void){
 const url=new URL(req.url??'/','http://x');if(!url.pathname.startsWith('/api/crp-cache/'))return next();
 const error=(code:number)=>{res.writeHead(code,{'Cache-Control':'no-store'});res.end();};
 if(req.method!=='GET'||!LOCAL.test(req.headers.host??'')||!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress??''))return error(403);
 try{
  const dir=fs.realpathSync(path.join(BASE,'current')),base=fs.realpathSync(BASE);
  if(path.dirname(dir)!==base)return error(403);
  const m=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json'),'utf8')),id=path.basename(dir);
  const files:Record<string,string>={save:'city.skysave',people:'people.skybin',scenery:'scenery.skybin'};
  const info={id,mapFile:m.mapFile,fingerprint:m.fingerprint,savedAt:m.save.savedAt,people:!!m.sidecars?.people,scenery:!!m.sidecars?.scenery,follow:m.follow,hauls:m.hauls};
  const headers={'Cache-Control':'no-store','Cross-Origin-Resource-Policy':'same-origin','X-Content-Type-Options':'nosniff'};
  if(url.pathname==='/api/crp-cache/info'){res.writeHead(200,{...headers,'Content-Type':'application/json'});res.end(JSON.stringify(info));return;}
  const match=/^\/api\/crp-cache\/([^/]+)\/(save|people|scenery)$/.exec(url.pathname);
  if(!match||decodeURIComponent(match[1])!==id||!files[match[2]])return error(404);
  const file=path.join(dir,files[match[2]]),st=fs.statSync(file);res.writeHead(200,{...headers,'Content-Type':'application/octet-stream','Content-Length':String(st.size)});fs.createReadStream(file).pipe(res);
 }catch{return error(404);}
}
