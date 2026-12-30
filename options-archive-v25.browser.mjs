/* Synthetic UI acceptance; isolated temporary Edge, mocked local server; zero real upstream data. */
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,readFile,realpath,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname,basename} from 'node:path';
import {createRequire} from 'node:module';
import {createTerminalServer} from './server.mjs';
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function poll(f,n){const end=Date.now()+14000;let err='';do{try{const x=await f();if(x)return x;}catch(e){err=e.message;}await delay(60);}while(Date.now()<end);throw Error('Timed out: '+n+' '+err);}
const tmp=await realpath(tmpdir()),root=await mkdtemp(join(tmp,'si-options-v25-archive-browser-'));
let server,serverB,child,socket,exit,checks=0;const done=(name)=>{++checks;console.log('PASS '+name);};
const external=[],errors=[],market=[],actions=[];
try{
 server=await createTerminalServer({profitRoot:join(root,'unavailable'),futoiCacheRoot:join(root,'unavailable-futoi'),upstreamFetch:async url=>{market.push(String(url));throw Error('offline test');},
  recorderFetch:async(_url,opts)=>{const a=JSON.parse(opts.body).action;actions.push(a);
   if(a==='status')return Response.json({state:'stopped',running:false,coverage:'fragment',rows:0,byTicker:{}});
   if(a==='sessions')return Response.json({sessions:[]});throw Error('Unexpected recorder operation '+a);}});
 await new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok));const origin='http://127.0.0.1:'+server.address().port;
serverB=await createTerminalServer({profitRoot:join(root,'unavailable'),futoiCacheRoot:join(root,'unavailable-futoi'),upstreamFetch:async url=>{market.push(String(url));throw Error('offline test');},
  recorderFetch:async(_url,opts)=>{const a=JSON.parse(opts.body).action;actions.push(a);if(a==='status')return Response.json({state:'stopped',running:false,coverage:'fragment',rows:0,byTicker:{}});if(a==='sessions')return Response.json({sessions:[]});throw Error('Unexpected recorder operation '+a);}});
 await new Promise((ok,fail)=>serverB.once('error',fail).listen(0,'127.0.0.1',ok));const originB='http://127.0.0.1:'+serverB.address().port;
 const exe=process.env.SI_BROWSER||join(process.env['ProgramFiles(x86)']||'C:/Program Files (x86)','Microsoft','Edge','Application','msedge.exe');
 child=spawn(exe,['--headless=new','--disable-gpu','--disable-dev-shm-usage','--disable-background-networking','--disable-component-update','--disable-sync','--disable-extensions','--no-default-browser-check','--no-first-run','--disable-default-apps','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--remote-debugging-address=127.0.0.1','--remote-debugging-port=0','--user-data-dir='+root,'about:blank'],{stdio:'ignore',windowsHide:true});
 exit=once(child,'exit').catch(()=>undefined);const port=await poll(async()=>Number((await readFile(join(root,'DevToolsActivePort'),'utf8')).split(/\r?\n/)[0]),'browser startup');
 const target=await poll(async()=>(await(await fetch('http://127.0.0.1:'+port+'/json/list')).json()).find(x=>x.type==='page'),'isolated page');
 socket=new WebSocket(target.webSocketDebuggerUrl);await once(socket,'open');const replies=new Map();let seq=0;
 socket.addEventListener('message',({data})=>{const m=JSON.parse(data);
  if(m.method==='Fetch.requestPaused'){const u=m.params.request.url,local=(u.startsWith(origin+'/')||u.startsWith(originB+'/'))||/^(about|data|blob):/.test(u);send(local?'Fetch.continueRequest':'Fetch.failRequest',local?{requestId:m.params.requestId}:{requestId:m.params.requestId,errorReason:'BlockedByClient'}).catch(e=>errors.push(e.message));}
  if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.exception?.description||m.params.exceptionDetails.text);
  if(m.method==='Network.requestWillBeSent'&&/^(https?|wss?):/.test(m.params.request.url)){const u=new URL(m.params.request.url);if(u.origin!==origin&&u.origin!==originB&&u.hostname!=='me.kis.v2.scr.kaspersky-labs.com')external.push(u.hostname);}
  if(m.method==='Network.responseReceived'&&/^(https?|wss?):/.test(m.params.response.url)&&new URL(m.params.response.url).origin!==origin&&new URL(m.params.response.url).origin!==originB)external.push(new URL(m.params.response.url).hostname+' response');
  const p=replies.get(m.id);if(!p)return;replies.delete(m.id);clearTimeout(p.timer);if(m.error)p.reject(Error(m.error.message));else p.resolve(m.result);});
 const send=(method,params={})=>new Promise((resolve,reject)=>{const id=++seq,timer=setTimeout(()=>{replies.delete(id);reject(Error('CDP timeout '+method));},14000);replies.set(id,{resolve,reject,timer});socket.send(JSON.stringify({id,method,params}));});
 const js=async(expr)=>{const r=await send('Runtime.evaluate',{expression:expr,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;};
 const until=(expr,name)=>poll(()=>js(expr),name||expr);
 const require=createRequire(import.meta.url),m=(require('./public/upgrade-options.js'),globalThis.siOptionModel),date='2000-02-01';
 function snap(i){const minute=i*5,h=String(Math.floor(minute/60)).padStart(2,'0'),v=String(minute%60).padStart(2,'0'),at='2000-01-03 '+h+':'+v+':00';return {under:'SiH7',at,spot:100,spotAt:at,spotKind:'explicit',source:'CSV',rows:[true,false].map(call=>({id:'DEMO-'+(call?'C':'P'),date,call,k:100,oi:i+1,volume:2,bid:1,ask:2,iv:null,delta:null,seriesType:'W',seriesCode:''}))};}
 const legacy=JSON.stringify(Array.from({length:60},(_,i)=>snap(i)));
 const pack=async snaps=>Promise.all(snaps.map(x=>m.packOptionSnapshot(x)));
 const bundle=async snaps=>m.exportOptionBundle(await pack(snaps));
 const series=(a,b)=>Array.from({length:b-a},(_,j)=>snap(a+j));
 await send('Page.enable');await send('Network.enable');await send('Runtime.enable');await send('DOM.enable');
 await send('Fetch.enable',{patterns:[{urlPattern:'*',requestStage:'Request'}]});
 await send('Page.addScriptToEvaluateOnNewDocument',{source:'if(location.origin==='+JSON.stringify(origin)+'&&localStorage.getItem("si2.options")===null)localStorage.setItem("si2.options",'+JSON.stringify(legacy)+');\n'+
   "if(location.origin.startsWith('http://127.0.0.1:')){const old=URL.createObjectURL.bind(URL),click=HTMLAnchorElement.prototype.click;URL.createObjectURL=b=>{if(b.type==='application/json')b.text().then(x=>window.__testBundle=x);return old(b);};HTMLAnchorElement.prototype.click=function(){if(this.download?.startsWith('SiCluster_options_'))return;return click.call(this);};}"});
 const getCount=()=>js("new Promise((ok,no)=>{const a=indexedDB.open('SiClusterOptionsArchiveV25');a.onerror=()=>no(a.error);a.onsuccess=()=>{const d=a.result,t=d.transaction('snapshots','readonly'),r=t.objectStore('snapshots').count();r.onsuccess=()=>{const n=r.result;d.close();ok(n)};r.onerror=()=>no(r.error)}})");
 const state=()=>js("document.getElementById('optArchiveStatus')?.innerText||''");
 const waitStatus=(text)=>until("document.getElementById('optArchiveStatus')?.innerText.includes("+JSON.stringify(text)+")","archive status "+text);
 async function enter(url){await send('Page.navigate',{url:url+'/'});await until("typeof optionView==='function'&&typeof siReleaseMarkerDemo==='object'&&siReleaseMarkerDemo.active()&&bars.length>1",'demo starts');
   await js("document.getElementById('page').selectedIndex=3;document.getElementById('page').dispatchEvent(new Event('change'));");
   await until("document.getElementById('optArchiveStatus')?.innerText.includes('IndexedDB:')&&!document.getElementById('optArchiveRefresh')?.disabled",'archive ready');}
 let seqFile=0;
 async function upload(content,expect){const f=join(root,'import-'+(++seqFile)+'.json');await writeFile(f,content,'utf8');
   const {root:doc}=await send('DOM.getDocument',{depth:1}),{nodeId}=await send('DOM.querySelector',{nodeId:doc.nodeId,selector:'#optArchiveFile'});assert.ok(nodeId);await send('DOM.setFileInputFiles',{files:[f],nodeId});await waitStatus(expect);}
 async function exportClick(id='optArchiveExport'){await js("window.__testBundle=null;document.getElementById("+JSON.stringify(id)+").click()");await until("typeof window.__testBundle==='string'",'bundle export');return js("window.__testBundle");}
 await enter(origin);assert.equal(await getCount(),0);assert.match(await state(),/Старое хранилище этого адреса: 60/);
 assert.equal(await js("localStorage.getItem('si2.options')"),legacy);done('legacy 60 visible, no automatic IndexedDB write');
 await js("document.getElementById('optArchiveCopy').click()");await waitStatus('Перенесено 60');assert.equal(await getCount(),60);assert.equal(await js("localStorage.getItem('si2.options')"),legacy);
 await js("document.getElementById('optArchiveCopy').click()");await waitStatus('Перенесено 0');assert.equal(await getCount(),60);done('explicit atomic same-origin migration idempotent and legacy byte-exact unchanged');
 await upload(await bundle(series(60,130)),'Импортировано 70');assert.equal(await getCount(),130);await js("document.getElementById('opx-catalog').value='expired';document.getElementById('opx-catalog').dispatchEvent(new Event('change'));");assert.ok(await js("document.getElementById('main-opt-range').max==='129'"));done('130 snapshots available on board (>96), full slider');
 const portable=await exportClick();assert.equal(JSON.parse(portable).records.length,130);await m.parseOptionBundle(portable,{pack:m.packOptionSnapshot,unpack:m.unpackOptionSnapshot});done('export bundle includes exact 130 checksummed records');
 await enter(origin);assert.equal(await getCount(),130);assert.equal(await js("localStorage.getItem('si2.options')"),legacy);
 await enter(originB);assert.equal(await getCount(),0);assert.match(await state(),/Старое хранилище этого адреса: 0/);
 await upload(portable,'Импортировано 130');assert.equal(await getCount(),130);done('reload persists; other origin starts empty until explicit JSON import');
 await upload(portable,'Импортировано 0');assert.equal(await getCount(),130);
 const wrong=snap(0);wrong.rows[0].oi=999;await upload(await bundle([wrong,snap(130)]),'Ничего не заменено');assert.equal(await getCount(),130);done('duplicate no-op and conflicting batch atomic rollback');
 // Simulate a browser quota exception on second insertion in isolated DB;
 // abort rolls back the first insertion and preserves all previous rows.
 await js("window.__oldAdd=IDBObjectStore.prototype.add;window.__quotaN=0;IDBObjectStore.prototype.add=function(...args){if(++window.__quotaN===2)throw new DOMException('synthetic quota','QuotaExceededError');return window.__oldAdd.apply(this,args);};");
 await upload(await bundle(series(130,132)),'исчерпал квоту');assert.equal(await getCount(),130);
 await js("IDBObjectStore.prototype.add=window.__oldAdd");done('simulated quota error aborts entire transaction without eviction');
 await upload(await bundle(series(130,240)),'Импортировано 110');assert.equal(await getCount(),240);
 await upload(await bundle([snap(240)]),'Достигнут предел локальной истории');assert.equal(await getCount(),240);done('full 240-snapshot cap rejects 241 without deleting saved data');
 await js("new Promise((ok,no)=>{const r=indexedDB.open('SiClusterOptionsArchiveV25');r.onsuccess=()=>{const db=r.result,tx=db.transaction('snapshots','readwrite'),st=tx.objectStore('snapshots'),c=st.openCursor();c.onsuccess=()=>{const x=c.result,v=x.value;v.sha256='f'.repeat(64);x.update(v)};tx.oncomplete=()=>{db.close();ok(true)};tx.onabort=()=>no(tx.error)};r.onerror=()=>no(r.error)})");
 await js("document.getElementById('optArchiveRefresh').click()");await waitStatus('Повреждённых записей скрыто: 1');assert.equal(await getCount(),240);assert.ok(await js("document.getElementById('optArchiveImport').disabled&&document.getElementById('optArchiveCopy').disabled"));assert.equal(JSON.parse(await exportClick()).records.length,239);done('corrupted digest retained, hidden, writes blocked, valid export 239');
 await js("localStorage.setItem('si2.options','{BROKEN')");await enter(originB);await waitStatus('Неверный формат');assert.equal(await js("localStorage.getItem('si2.options')"),'{BROKEN');assert.equal(await getCount(),240);done('malformed legacy key reported and retained');
 await enter(origin);assert.equal(await getCount(),130);assert.equal(await js("localStorage.getItem('si2.options')"),legacy);done('other-origin imports and corruption never change original origin');
 assert.deepEqual(errors,[]);assert.deepEqual(market,[]);assert.deepEqual(external,[]);assert.ok(actions.every(a=>['status','sessions'].includes(a)));done('no real upstream, runtime errors, or recorder mutation');console.log('TOTAL '+checks);
}finally{
 socket?.close();if(child?.pid&&child.exitCode===null){child.kill();await Promise.race([exit,delay(3000)]);}
 if(server){server.closeAllConnections();await new Promise(r=>server.close(r));}if(serverB){serverB.closeAllConnections();await new Promise(r=>serverB.close(r));}
 const dir=await realpath(root);if(dirname(dir)===tmp&&basename(dir).startsWith('si-options-v25-archive-browser-'))await rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:300});
}
