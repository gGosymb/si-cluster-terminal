/* Synthetic UI acceptance; isolated temporary Edge, mocked local server; zero real upstream data. */
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,readFile,realpath,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname,basename} from 'node:path';
import {createTerminalServer} from './server.mjs';
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function poll(f,n){const end=Date.now()+14000;let err='';do{try{const x=await f();if(x)return x;}catch(e){err=e.message;}await delay(60);}while(Date.now()<end);throw Error('Timed out: '+n+' '+err);}
const tmp=await realpath(tmpdir()),root=await mkdtemp(join(tmp,'si-options-v24-browser-'));
let server,child,socket,exit,checks=0;const done=(name)=>{++checks;console.log('PASS '+name);};
const external=[],errors=[],market=[],actions=[];
try{
 server=await createTerminalServer({profitRoot:join(root,'unavailable'),futoiCacheRoot:join(root,'unavailable-futoi'),upstreamFetch:async url=>{market.push(String(url));throw Error('offline test');},
  recorderFetch:async(_url,opts)=>{const a=JSON.parse(opts.body).action;actions.push(a);
   if(a==='status')return Response.json({state:'stopped',running:false,coverage:'fragment',rows:0,byTicker:{}});
   if(a==='sessions')return Response.json({sessions:[]});throw Error('Unexpected recorder operation '+a);}});
 await new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok));const origin='http://127.0.0.1:'+server.address().port;
 const exe=process.env.SI_BROWSER||join(process.env['ProgramFiles(x86)']||'C:/Program Files (x86)','Microsoft','Edge','Application','msedge.exe');
 child=spawn(exe,['--headless=new','--disable-gpu','--disable-dev-shm-usage','--disable-background-networking','--disable-component-update','--disable-sync','--disable-extensions','--no-default-browser-check','--no-first-run','--disable-default-apps','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--remote-debugging-address=127.0.0.1','--remote-debugging-port=0','--user-data-dir='+root,'about:blank'],{stdio:'ignore',windowsHide:true});
 exit=once(child,'exit').catch(()=>undefined);const port=await poll(async()=>Number((await readFile(join(root,'DevToolsActivePort'),'utf8')).split(/\r?\n/)[0]),'browser startup');
 const target=await poll(async()=>(await(await fetch('http://127.0.0.1:'+port+'/json/list')).json()).find(x=>x.type==='page'),'isolated page');
 socket=new WebSocket(target.webSocketDebuggerUrl);await once(socket,'open');const replies=new Map();let seq=0;
 socket.addEventListener('message',({data})=>{const m=JSON.parse(data);
  if(m.method==='Fetch.requestPaused'){const u=m.params.request.url,local=u.startsWith(origin+'/')||/^(about|data|blob):/.test(u);send(local?'Fetch.continueRequest':'Fetch.failRequest',local?{requestId:m.params.requestId}:{requestId:m.params.requestId,errorReason:'BlockedByClient'}).catch(e=>errors.push(e.message));}
  if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.exception?.description||m.params.exceptionDetails.text);
  if(m.method==='Network.requestWillBeSent'&&/^(https?|wss?):/.test(m.params.request.url)){const u=new URL(m.params.request.url);if(u.origin!==origin&&u.hostname!=='me.kis.v2.scr.kaspersky-labs.com')external.push(u.hostname);}
  if(m.method==='Network.responseReceived'&&/^(https?|wss?):/.test(m.params.response.url)&&new URL(m.params.response.url).origin!==origin)external.push(new URL(m.params.response.url).hostname+' response');
  const p=replies.get(m.id);if(!p)return;replies.delete(m.id);clearTimeout(p.timer);if(m.error)p.reject(Error(m.error.message));else p.resolve(m.result);});
 const send=(method,params={})=>new Promise((resolve,reject)=>{const id=++seq,timer=setTimeout(()=>{replies.delete(id);reject(Error('CDP timeout '+method));},14000);replies.set(id,{resolve,reject,timer});socket.send(JSON.stringify({id,method,params}));});
 const js=async(expr)=>{const r=await send('Runtime.evaluate',{expression:expr,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;};
 const until=(expr,name)=>poll(()=>js(expr),name||expr);
 const date='2000-02-01',rows=(n)=>[90,100,110].flatMap(k=>[true,false].map(call=>({id:'DEMO-'+k+'-'+(call?'C':'P'),date,call,k,oi:n+(call?2:4),volume:10,bid:Math.max((call?100-k:k-100),0)+2,ask:Math.max((call?100-k:k-100),0)+3,iv:null,delta:null,seriesType:'W'})));
 const snaps=[0,5,10].map((n,i)=>{const at='2000-01-03 10:'+String(n).padStart(2,'0')+':00';return {under:'SiH7',at,spot:100,spotAt:at,spotKind:'explicit',source:'CSV',rows:rows(i*4)}});
 await send('Page.enable');await send('Network.enable');await send('Runtime.enable');
 await send('Fetch.enable',{patterns:[{urlPattern:'*',requestStage:'Request'}]});
 await send('Page.addScriptToEvaluateOnNewDocument',{source:'if(location.origin==='+JSON.stringify(origin)+')localStorage.setItem("si2.options",'+JSON.stringify(JSON.stringify(snaps))+');'});
 await send('Page.navigate',{url:origin+'/'});
 await until("typeof optionView==='function' && typeof siReleaseMarkerDemo==='object'&&siReleaseMarkerDemo.active()&&bars.length>1",'demo starts');
 await js("document.getElementById('page').selectedIndex=3;document.getElementById('page').dispatchEvent(new Event('change'));");
 assert.ok(await js("!!document.getElementById('opx-catalog')&&document.getElementById('board').textContent.includes('Нет сохранённых')"));
 await js("document.getElementById('opx-catalog').value='expired';document.getElementById('opx-catalog').dispatchEvent(new Event('change'));");
 let board=await js("document.getElementById('board').innerText");assert.match(board,/PCR ОИ/);assert.match(board,/История Call/);assert.match(board,/История Put/);assert.match(board,/Последний сохранённый/);assert.match(board,/10:10/);assert.equal(await js("document.querySelectorAll('#board table tbody tr').length"),3);done('paired strike board and latest/selected summary');
 await js("document.getElementById('main-opt-prev').click()");board=await js("document.getElementById('board').innerText");assert.match(board,/Выбранный ОИ 2000-01-03 10:05:00/);
 assert.equal(await js("document.querySelectorAll('#board table tbody tr')[0].cells[1].innerText.trim()"),'+4');
 await js("document.getElementById('main-opt-latest').click()");done('earlier/latest navigation and exact signed preceding delta');
 await js("document.getElementById('opt-visual').click()");assert.ok(await js("document.getElementById('modal').open&&document.getElementById('inside').textContent.includes('Цена SiH7')"));
 await js("document.getElementById('opv-range').value=0;document.getElementById('opv-range').dispatchEvent(new Event('change'));");assert.ok(await js("document.getElementById('inside').innerText.includes('10:00:00')"));
 await js("document.getElementById('dismiss').click();");await until("!document.getElementById('modal').open&&document.getElementById('inside').innerHTML===''","modal closed");done('OI profile modal and independent timestamp slider');
 await js("document.getElementById('opt-visual-hist').click()");assert.ok(await js("!!document.getElementById('opx-vis-series')"));await js("document.getElementById('dismiss').click();");await until("!document.getElementById('modal').open&&document.getElementById('inside').innerHTML===''","modal closed");done('historical profile has own series chooser');
 await js("document.getElementById('opt-delta').click()");assert.ok(await js("document.getElementById('inside').innerText.includes('3 сохранённых снимков')&&document.getElementById('inside').innerText.includes('+8')"));await js("document.getElementById('dismiss').click();");await until("!document.getElementById('modal').open&&document.getElementById('inside').innerHTML===''","modal closed");done('daily saved-snapshot signed changes');
 await js("document.getElementById('opt-iv').click()");const iv=await js("document.getElementById('inside').innerText");for(const label of ['ATM IV','Skew Put','Net GEX','Gamma flip','на 1 пункт'])assert.ok(iv.includes(label),label);assert.ok(await js("!!document.querySelector('#inside svg[aria-label=\"Улыбка IV Call и Put\"]')"));await js("document.getElementById('dismiss').click();");await until("!document.getElementById('modal').open&&document.getElementById('inside').innerHTML===''","modal closed");done('midpoint IV/ATM/skew and conditional GEX');
 for(const k of ['opt-walls','opt-flow']){await js("document.getElementById("+JSON.stringify(k)+").click()");assert.ok(await js("document.getElementById('inside').innerText.includes('Раздел недоступен')"));await js("document.getElementById('dismiss').click();");await until("!document.getElementById('modal').open&&document.getElementById('inside').innerHTML===''","modal closed");}done('no fabricated unavailable order features');
 assert.deepEqual(errors,[]);assert.deepEqual(market,[]);assert.deepEqual(external,[]);assert.ok(actions.every(a=>['status','sessions'].includes(a)));done('no outside requests, runtime errors, or recorder mutation');console.log('TOTAL '+checks);
}finally{
 socket?.close();if(child?.pid&&child.exitCode===null){child.kill();await Promise.race([exit,delay(3000)]);}
 if(server){server.closeAllConnections();await new Promise(r=>server.close(r));}
 const dir=await realpath(root);if(dirname(dir)===tmp&&basename(dir).startsWith('si-options-v24-browser-'))await rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:300});
}
