/* node --test indicators-v10.test.mjs
   Optional isolated Edge UI: SI_INDICATORS_BROWSER=1 node --test indicators-v10.test.mjs.
   Uses the actual local entry point and bundled assets, never a user's browser/server/token. */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,realpath,rm,access} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {fileURLToPath} from 'node:url';
import {dirname,join,basename} from 'node:path';
import {tmpdir} from 'node:os';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:http';
const root=dirname(fileURLToPath(import.meta.url)), script=await readFile(join(root,'public','indicators-v10.js'),'utf8'), ctx={};
runInNewContext(script,ctx);
const {project,barDelta,tickGaps,coarseGaps,knownFamily,familyOf}=ctx.siIndicatorsV10Math;
assert.doesNotMatch(script,/\b(fetch|XMLHttpRequest|sendBeacon|WebSocket|localStorage|indexedDB)\b/);
const j=x=>JSON.parse(JSON.stringify(x));
const row=(time,more={})=>({t:'2024-03-19 '+time,key:'2024-03-19/'+Math.floor((+time.slice(0,2)*60 + +time.slice(3)-1)/5),v:10,buy:6,sell:4,oi:99,f:[40,20,60,80],...more});
const values=(a,from,to,mode,opts)=>j(project(a,from,to,mode,opts).points.map(p=>p.values));
test('Total volume and OI originate from bars; reported zero is distinguished from missing, unsafe or negative numbers',()=>{
  const a=[row('10:05',{v:0,oi:0}),row('10:10',{v:null,oi:null}),row('10:15',{v:-1,oi:'0'}),row('10:20',{oi:2**53})];
  assert.deepEqual(values(a,0,9,'volume'),[[0],[null],[null],[10]]);
  assert.deepEqual(values(a,0,9,'oi'),[[0],[null],[null],[null]]);
  const empty=project([],0,0,'volume');assert.equal(empty.known,0);assert.equal(empty.min,null);assert.equal(empty.max,null);
});
test('Delta requires full classified volume; zero and an explicitly unknown side do not alias',()=>{
  assert.equal(barDelta(row('10:10')),2);
  assert.equal(barDelta({v:0,buy:0,sell:0}),0);
  for(const x of [{v:2,buy:1,sell:0},{v:5,buy:null,sell:5},{v:1,buy:1,sell:0,unknownVolume:1},{delta:15},{v:8,buy:'4',sell:'4'}])assert.equal(barDelta(x),null);
});
test('CVD resets after an unknown bar, absent time, explicit interruption, new day and left boundary; no future bar enters replay',()=>{
  const a=[row('10:05'),row('10:10'),row('10:15',{buy:null}),row('10:20'),row('10:30'),row('10:35',{gap_before:true}),row('10:40'),row('10:45',{t:'2024-03-20 10:45'})];
  assert.deepEqual(values(a,0,a.length,'cvd'),[[2],[4],[null],[2],[2],[null],[2],[2]]);
  assert.deepEqual(values(a,1,3,'cvd'),[[2],[null]]);
  assert.deepEqual(j(project(a,1,2,'volume').points.map(b=>b.t)),['2024-03-19 10:10']);
});
test('Unknown side cannot create a lower-pane direction; a gap marks bar as unknown CVD, not as zero',()=>{
  const records=[{tradedate:'2024-03-19',tradetime:'10:09:59.003',gap_before:true},{tradedate:'2024-03-19',tradetime:'10:10:01',gap_before:false}];
  const gaps=tickGaps(records,5),a=[row('10:05'),row('10:10'),row('10:15')];assert.equal(gaps.size,1);
  assert.deepEqual(values(a,0,3,'cvd',{gaps}),[[2],[null],[2]]);
  assert.deepEqual(values(a,0,3,'delta',{gaps}),[[2],[2],[2]]);
  assert.deepEqual([...coarseGaps([['2024-03-19 10:05'],['2024-03-19 10:15'],['2024-03-19 10:20']],15)],['2024-03-19/40']);
});
test('FUTOI uses only supplied family positions, not price, raw delta or account-count columns',()=>{
  const a=[row('10:05'),row('10:10',{f:[42,20,null,85,11,12,13,14]}),row('10:20',{f:[48,0,0,80]})];
  assert.deepEqual(values(a,0,3,'futoi',{hasFamily:false}),Array(3).fill([null,null,null,null]));
  assert.deepEqual(values(a,0,3,'futoi',{hasFamily:true}),[[40,20,60,80],[42,20,null,85],[48,0,0,80]]);
  assert.deepEqual(values(a,1,3,'futoi',{hasFamily:true,change:true}),[[2,0,null,5],[null,null,null,null]]);
  assert.deepEqual(values(a,1,2,'futoi',{hasFamily:true,change:true,gaps:new Set([a[1].key])}),[[2,0,null,5]]);
  assert.equal(knownFamily('archive','SiH7'),true);assert.equal(knownFamily('unknown','SiH7'),false);assert.equal(knownFamily('local','EURUSD'),false);
  assert.equal(familyOf('CRH7'),'CR');assert.equal(familyOf('CNYRUBF'),'CNYRUBF');
});
test('Daily observations connect only for exact adjacent dates, without inventing weekends; daily CVD resets at date boundary',()=>{
  const a=['2024-03-14','2024-03-15','2024-03-18'].map(d=>row('18:45',{t:d+' 18:45'}));
  assert.deepEqual(values(a,0,3,'futoi',{hasFamily:true,frame:1440,change:true}),[[null,null,null,null],[0,0,0,0],[null,null,null,null]]);
  assert.deepEqual(values(a,0,3,'cvd',{frame:1440}),[[2],[2],[2]]);
});
test('Computation is read-only and handles a full large window without spread-operator stack limits',()=>{
  const a=[Object.freeze(row('10:05',{f:Object.freeze([42,2,40,80])})),Object.freeze(row('10:10'))];Object.freeze(a);
  assert.equal(project(a,0,2,'futoi',{hasFamily:true}).known,2);
  const x=project(Array(20000).fill(a[0]),0,20000,'volume');assert.equal(x.known,20000);assert.equal(x.max,10);
});
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function poll(f,ms=20000){const end=Date.now()+ms;let err;while(Date.now()<end){try{const v=await f();if(v)return v;}catch(e){err=e;}await wait(80);}throw err||Error('UI timeout');}
test('isolated real desktop/mobile UI: archive and input fixtures, unknowns, keyboard, viewport, real source and no requests by indicators',{skip:process.env.SI_INDICATORS_BROWSER!=='1',timeout:110000},async()=>{
  const parent=await realpath(tmpdir()),dir=await mkdtemp(join(parent,'si-v10-ind-ui-'));
  let browser,exit,ws,server;
  try{
    const exe=process.env.SI_BROWSER || join(process.env['ProgramFiles(x86)']||'C:/Program Files (x86)','Microsoft','Edge','Application','msedge.exe');await access(exe);
    server=createServer(async(req,res)=>{
      const p=new URL(req.url,'http://127.0.0.1').pathname;
      const asset=p==='/'?'terminal.html':/^\/[a-zA-Z0-9._-]+\.(?:js|css|svg)$/.test(p)?'public/'+p.slice(1):/^\/data\/[A-Za-z0-9]+\.bin$/.test(p)?'public/'+p.slice(1):null;
      if(!asset||req.method!=='GET'){res.writeHead(404);res.end();return;}
      try {const b=await readFile(join(root,asset));res.writeHead(200,{'content-type':asset.endsWith('.html')?'text/html; charset=utf-8':asset.endsWith('.js')?'text/javascript; charset=utf-8':asset.endsWith('.css')?'text/css; charset=utf-8':asset.endsWith('.svg')?'image/svg+xml':'application/octet-stream'});res.end(b);}
      catch{res.writeHead(404);res.end();}
    });
    await new Promise(r=>server.listen(0,'127.0.0.1',r));
    const url='http://127.0.0.1:'+server.address().port+'/';
    browser=spawn(exe,['--headless=new','--disable-gpu','--no-first-run','--disable-extensions','--disable-background-networking','--no-default-browser-check','--remote-debugging-address=127.0.0.1','--remote-debugging-port=0','--user-data-dir='+dir,'about:blank'],{stdio:'ignore',windowsHide:true});
    exit=once(browser,'exit').catch(()=>undefined);
    const port=await poll(async()=>Number((await readFile(join(dir,'DevToolsActivePort'),'utf8')).split(/\r?\n/)[0]));
    const tab=await poll(async()=>(await (await fetch('http://127.0.0.1:'+port+'/json/list')).json()).find(x=>x.type==='page'));
    ws=new WebSocket(tab.webSocketDebuggerUrl);await once(ws,'open');let messageId=0;const queue=new Map(),errors=[];
    ws.addEventListener('message',e=>{const m=JSON.parse(e.data);if(m.method==='Runtime.exceptionThrown'){errors.push(m.params.exceptionDetails.exception?.description||m.params.exceptionDetails.text);return;}
      const q=queue.get(m.id);if(!q)return;clearTimeout(q.timer);queue.delete(m.id);if(m.error)q.reject(Error(m.error.message));else q.resolve(m.result);});
    const send=(method,params={})=>new Promise((resolve,reject)=>{const id=++messageId;const timer=setTimeout(()=>{queue.delete(id);reject(Error(method+' timeout'));},9000);queue.set(id,{resolve,reject,timer});ws.send(JSON.stringify({id,method,params}));});
    const get=async expression=>{const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;};
    await send('Runtime.enable');
    await send('Emulation.setDeviceMetricsOverride',{width:1300,height:840,deviceScaleFactor:1,mobile:false});
    await send('Page.navigate',{url});
    await poll(()=>get("document.readyState==='complete' && typeof siIndicatorsV10!=='undefined' && typeof siWorkspaceV10!=='undefined' && typeof bars!=='undefined' && bars.length>0"));
    await get("document.getElementById('v10-bottom-toggle').click()");
    const read="document.querySelector('[data-v10-ind-readout]').textContent";
    await poll(()=>get(read+".includes('МСК')"));
    assert.equal(await get("document.querySelector('[data-v10-ind-mode]').value"),'volume');
    assert.equal(await get("document.querySelector('.v10-ind-coverage').textContent.includes(contract+' · '+span+' / '+span)"),true);
    assert.ok(await get("document.querySelector('[data-v10-ind-plot]').clientHeight")>=40);
    assert.equal(await get("siIndicatorsV10.select('futoi')"),true);
    await poll(()=>get("document.querySelector('#v10-ind-note').textContent.includes('семейства')"));
    const records=[['10:00:15','B',7,1000],['10:01:00','S',2,995],['10:05:01','?',3,null],['10:10:15','S',4,993],['10:20:01','B',2,998]].map(([tradetime,buysell,quantity,openposition])=>({tradedate:'2024-03-19',tradetime,buysell,quantity,openposition,price:14}));
    await get('siLocalFeed.apply('+JSON.stringify({ticker:'CRH7',label:'Тестовый фрагмент',records})+')');
    await get("siWorkspaceV10.open('bottom')");
    await poll(()=>get("!document.querySelector('.v10-ind-empty').hidden && document.querySelector('.v10-ind-empty').textContent.includes('Ф/Ю')"));
    const unchanged=await get("JSON.stringify([contract,tf,first,span,limit,bars])");
    const pick=async(m,pattern)=>{await get("document.querySelector('[data-v10-ind-mode]').value="+JSON.stringify(m)+";document.querySelector('[data-v10-ind-mode]').dispatchEvent(new Event('change'))");await poll(async()=>pattern.test(await get(read)));};
    await pick('volume',/Объём 2$/); await pick('delta',/Δ объёма \+2$/); await pick('cvd',/CVD \+2$/);
    const key=async(k,pattern)=>{await get("document.querySelector('[data-v10-ind-plot]').focus();document.querySelector('[data-v10-ind-plot]').dispatchEvent(new KeyboardEvent('keydown',{key:"+JSON.stringify(k)+",bubbles:true}))");await poll(async()=>pattern.test(await get(read)));};
    await key('Home',/10:05 МСК · CVD \+5$/); await key('ArrowRight',/10:10 МСК · CVD —$/);await key('ArrowRight',/10:15 МСК · CVD -4$/);
    await pick('oi',/ОИ 998$/);await key('Home',/ОИ 995$/);await key('ArrowRight',/ОИ —$/);
    assert.equal(await get("JSON.stringify([contract,tf,first,span,limit,bars])"),unchanged);
    await get("siLocalFeed.enrichFutoi('CRH7',new Map([['2024-03-19 10:05',[100,80,40,60,3,7,9,10]],['2024-03-19 10:10',[102,78,43,59,3,7,9,10]]]))");
    await pick('futoi',/Физ\. лонг —/);await key('Home',/Физ\. лонг 100/);
    await get("document.querySelector('[data-v10-ind-style]').value='change';document.querySelector('[data-v10-ind-style]').dispatchEvent(new Event('change'))");
    await poll(()=>get("document.querySelector('#v10-ind-note').textContent.includes('соседними')"));
    await key('Home',/Физ\. лонг —/);await key('ArrowRight',/Физ\. лонг \+2/);
    await get("frame(2)");await poll(()=>get("document.querySelector('.v10-ind-coverage').textContent.endsWith('/ 2 бар.')"));
    assert.ok(!(await get(read)).includes('10:25'));
    await send('Emulation.setDeviceMetricsOverride',{width:390,height:700,deviceScaleFactor:2,mobile:true});
    await get("siWorkspaceV10.open('bottom')");
    await poll(()=>get("document.querySelector('[data-v10-ind-plot]').clientWidth>190 && document.querySelector('[data-v10-ind-plot]').clientWidth<410"));
    const rect=await get("(()=>{const r=document.querySelector('[data-v10-ind-mode]').getBoundingClientRect();return [r.left,r.right,r.top,r.bottom,innerWidth,innerHeight];})()");
    assert.ok(rect[0]>=0&&rect[1]<=rect[4]&&rect[2]>=0&&rect[3]<=rect[5],JSON.stringify(rect));
    assert.deepEqual(errors.filter(x=>/indicators-v10/.test(x)),[]);
  }finally{
    try{ws?.close();}catch{}if(browser){browser.kill();await Promise.race([exit,wait(3000)]);}
    if(server)await new Promise(r=>server.close(r));
    const actual=await realpath(dir);
    if(dirname(actual)===parent&&basename(actual).startsWith('si-v10-ind-ui-'))await rm(actual,{recursive:true,force:true,maxRetries:10,retryDelay:200});
  }
});
