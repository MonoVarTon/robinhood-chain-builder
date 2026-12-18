import {handleScan} from '../src/safety.ts';
import html from './index.html';
import css from './design.txt';
import client from './client.txt';
export default {async fetch(req) {
  const path=new URL(req.url).pathname;
  const headers={'cache-control':'no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer',
    'content-security-policy':"default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'",
    'x-robots-tag':'noindex, nofollow'};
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
