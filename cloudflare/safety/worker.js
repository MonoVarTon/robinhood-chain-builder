import {handleScan} from '../src/safety.ts';
import html from './index.html';
import css from './design.txt';
import client from './client.txt';
const counts=new Map();
let windowEnd=0, total=0;
function withinBudget(req){
  const now=Date.now();
  if(now>=windowEnd){counts.clear(); total=0; windowEnd=now+60000}
  const ip=req.headers.get('cf-connecting-ip')||'local';
  const n=counts.get(ip)||0;
  if(n>=30||total>=600)return false;
  counts.set(ip,n+1);total++;return true;
}
export default {async fetch(req,env,ctx) {
  const path=new URL(req.url).pathname;
  const headers={'cache-control':'no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer',
    'content-security-policy':"default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'",
    'x-robots-tag':'noindex, nofollow'};
  if(req.method==='POST'&&path==='/safety/count'){
    const deny=()=>new Response(null,{status:400,headers});
    if(!env?.COUNTS||req.headers.get('origin')!==new URL(req.url).origin||req.headers.get('content-type')!=='application/json'||Number(req.headers.get('content-length')||999)>100)return deny();
    const item=await req.json().catch(()=>null);
    if(!item||Object.keys(item).length!==2||!['x','tg','discord','github','pons','reddit','direct'].includes(item.source)
       ||!['visit','start','sample','ok','partial','error','second','baseline','pons','optin'].includes(item.event))return deny();
    if(req.headers.get('dnt')==='1'||req.headers.get('sec-gpc')==='1')return deny();
    if(!withinBudget(req))return new Response(null,{status:429,headers});
    ctx.waitUntil(env.COUNTS.batch([
      env.COUNTS.prepare("INSERT INTO totals(day,source,event,n) VALUES(date('now'),?,?,1) ON CONFLICT(day,source,event) DO UPDATE SET n=n+1").bind(item.source,item.event),
      env.COUNTS.prepare("DELETE FROM totals WHERE day<date('now','-29 days')")
    ]));
    return new Response(null,{status:204,headers});
  }
  if(req.method==='POST'&&path==='/safety/check'){
    const r=await handleScan(req);
    return new Response(r.body,{status:r.status,headers:{...headers,'content-type':'application/json'}});
  }
  const pages=new Map([['/safety/',[html,'text/html']],['/sample-report/369',[html,'text/html']],
    ['/safety/app.js',[client,'application/javascript']],['/safety/app.css',[css,'text/css']]]);
  const page=pages.get(path);
  if(!page||!['GET','HEAD'].includes(req.method))return new Response(null,{status:404,headers});
  return new Response(req.method==='HEAD'?null:page[0],{headers:{...headers,'content-type':page[1]+'; charset=utf-8'}});
}};
