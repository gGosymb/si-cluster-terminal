/* node --test search-marks-v11.test.mjs
 * SI_V11_MARKS_BROWSER=1 enables the isolated Edge/Chrome fixture test.
 * Only local static assets are served, never a recorder, network data or credentials. */
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile,mkdtemp,realpath,rm} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {resolve,dirname,join,basename} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
const dir=dirname(fileURLToPath(import.meta.url)),script=await readFile(join(dir,'public','search-marks-v11.js'),'utf8');
const env=vm.createContext({});vm.runInContext(script,env);const m=env.siClusterMarksMathV11;
const day='2026-12-29',row={ticker:'SiH7',source:'Fixture A',closeTime:day+' 10:05',price:100,priceEnd:105,anchorPrice:101};
const candles=[{t:day+' 10:05',key:day+'/120',l:99,h:103},{t:day+' 10:20',key:day+'/123',l:110,h:110}];
const state={ticker:'SiH7',tapeTicker:'SiH7',origin:{ticker:'SiH7',label:'Fixture A'},tf:5,limit:2,bars:candles,tape:[{}],levels:new Map([[day+'/120',new Map([[101,{n:3}]])],[day+'/123',new Map([[110,{n:1}]])]])};
test('focus requires actual execution inside the selected cell and source, not a candle extreme',()=>{
  const valid=m.normalize(row);assert.equal(m.locate(valid,state).index,0);
  assert.equal(m.locate({...valid,anchorPrice:100},state).ok,false);
  assert.equal(m.locate(valid,{...state,bars:[{...candles[0],h:100},candles[1]]}).ok,false);
  for(const s of [{tf:15},{ticker:'CRH7'},{tapeTicker:'CRH7'},{origin:null},{origin:{ticker:'SiH7',label:'Fixture B'}},{tape:[]},{levels:undefined}])
    assert.equal(m.locate(valid,{...state,...s}).ok,false);
});
test('rejects invented or invalid grouped anchor, invalid M5 close and invalid date',()=>{
  for(const overrides of [{anchorPrice:105},{anchorPrice:null},{anchorPrice:98},{priceEnd:98},{price:NaN},{closeTime:day+' 10:01'},{closeTime:'2026-02-31 10:05'},{closeTime:'2026-12-29 24:05'},{ticker:''}])
    assert.equal(m.normalize({...row,...overrides}),null);
  assert.equal(m.normalize({...row,price:101,priceEnd:101,anchorPrice:undefined}).anchorPrice,101);
});
test('no nearest bar, duplicate-close guess, or future-prefix lookup',()=>{
  assert.equal(m.findClose(candles,2,day+' 10:10'),-1);assert.equal(m.findClose([...candles,candles[1]],3,candles[1].t),-1);
  // A read past the replay edge would throw, not merely return the wrong index.
  const a=[candles[0]];Object.defineProperty(a,1,{get(){throw Error('touched future');}});
  assert.equal(m.findClose(a,1,day+' 10:20'),-1);assert.equal(m.findClose(a,1,day+' 10:05'),0);
});
test('native trading day 24:00 equals next day 00:00; do not identify two different trading nights',()=>{
  const rows=[{t:'2026-12-31 24:00',l:101,h:101,key:'2026-12-31/287'},{t:'2027-01-01 00:05'}],stamp='2027-01-01 00:00';
  const levels=new Map([['2026-12-31/287',new Map([[101,{n:1}]])]]);
  assert.equal(m.normalize({...row,closeTime:rows[0].t}).closeTime,stamp);assert.equal(m.findClose(rows,2,stamp),0);
  assert.equal(m.locate(m.normalize({...row,closeTime:stamp}),{...state,bars:rows,levels}).index,0);
  assert.equal(m.findClose(rows,2,'2026-12-31 00:00'),-1);assert.equal(m.findClose([rows[0],{t:stamp}],2,stamp),-1);
  assert.equal(m.locate(m.normalize({...row,closeTime:stamp}),{...state,bars:rows,levels:new Map([['2027-01-01/287',new Map([[101,{n:1}]])]])}).ok,false);
});
test('viewport centers the selected bar, clamps windows and never expands beyond replay',()=>{
  for(const [n,old,w] of [[1,1,300],[3,3,200],[67,8,1050],[500,190,360],[1000,190,1240]]){
    for(const i of [0,Math.floor(n/2),n-1]){const v=m.viewport(i,n,old,w);assert.ok(v.first>=0&&v.first+v.span<=n);assert.ok(v.first<=i&&i<v.first+v.span);assert.ok(v.span<=old);}
  }
  assert.ok(m.viewport(30,100,100,400).span<25);
});

test('native application: selected M5/price, mobile/desktop geometry, replay, refresh, original marks unchanged',
  {skip:process.env.SI_V11_MARKS_BROWSER!=='1',timeout:45000}, async()=>{
  const pause=ms=>new Promise(r=>setTimeout(r,ms)),tmp=await realpath(tmpdir()),profile=await mkdtemp(join(tmp,'si-v11-mark-'));
  let browser,ws,quit;
  const server=createServer(async(req,res)=>{
    const p=new URL(req.url,'http://127.0.0.1').pathname;
    try{
      if(req.method!=='GET'||p.startsWith('/api/')){res.writeHead(200,{'Content-Type':'application/json'});res.end('{"running":false,"sessions":[]}');return;}
      if(p==='/'){
        let html=await readFile(join(dir,'terminal.html'),'utf8');
        if(!html.includes('src="search-marks-v11.js"'))html=html.replace('</body>','<script src="search-marks-v11.js"></script></body>');
        if(!html.includes('href="search-marks-v11.css"'))html=html.replace('</head>','<link rel="stylesheet" href="search-marks-v11.css"></head>');
        res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end(html);return;
      }
      if(!/^\/(?:data\/\w+\.bin|[\w-]+\.(?:js|css|svg))$/.test(p))throw Error();
      const f=await readFile(join(dir,'public',p.slice(1)));res.writeHead(200,{'Content-Type':p.endsWith('.js')?'application/javascript':p.endsWith('.css')?'text/css':p.endsWith('.svg')?'image/svg+xml':'application/octet-stream'});res.end(f);
    }catch{res.writeHead(404);res.end();}
  });
  async function until(fn){const start=Date.now();let last;while(Date.now()-start<10000){try{const v=await fn();if(v)return v;}catch(e){last=e;}await pause(45);}throw last||Error('browser wait timeout');}
  try{
    await new Promise(r=>server.listen(0,'127.0.0.1',r));
    const exe=process.env.SI_BROWSER||resolve(process.env['ProgramFiles(x86)']||'C:/Program Files (x86)','Microsoft/Edge/Application/msedge.exe');
    browser=spawn(exe,['--headless=new','--disable-gpu','--no-first-run','--disable-extensions','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--remote-debugging-address=127.0.0.1','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:'ignore',windowsHide:true});quit=once(browser,'exit').catch(()=>undefined);
    const port=await until(async()=>Number((await readFile(join(profile,'DevToolsActivePort'),'utf8')).split(/\r?\n/)[0]));
    const tab=await until(async()=>(await(await fetch('http://127.0.0.1:'+port+'/json/list')).json()).find(x=>x.type==='page'));
    ws=new WebSocket(tab.webSocketDebuggerUrl);await once(ws,'open');let seq=0;const calls=new Map();
    ws.addEventListener('message',e=>{const a=JSON.parse(e.data),p=calls.get(a.id);if(!p)return;calls.delete(a.id);if(a.error)p.no(Error(a.error.message));else p.yes(a.result);});
    const send=(method,params={})=>new Promise((yes,no)=>{const id=++seq;calls.set(id,{yes,no});ws.send(JSON.stringify({id,method,params}));});
    const run=async expression=>{const q=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(q.exceptionDetails)throw Error(q.exceptionDetails.exception?.description||q.exceptionDetails.text);return q.result.value;};
    const layout=(w,h)=>send('Emulation.setDeviceMetricsOverride',{width:w,height:h,deviceScaleFactor:1,mobile:false});
    await layout(1280,900);await send('Page.navigate',{url:'http://127.0.0.1:'+server.address().port+'/'});
    await until(()=>run("!!window.siClusterMarksV11 && !!window.siLocalFeed && bars.length>0"));
    const records=Array.from({length:100},(_,i)=>{const t=540+i*5;return {secid:'SiH7',tradedate:day,tradetime:String(t/60|0).padStart(2,'0')+':'+String(t%60).padStart(2,'0')+':51',price:75700+i,quantity:1,buysell:'B',oi_delta:null};});
    records.push({...records[0],tradetime:'23:55:01',price:76000});
    const payload={ticker:'SiH7',label:row.source,records};
    await run('window.__markTestPayload='+JSON.stringify(payload)+';siLocalFeed.apply(__markTestPayload);marks.push({type:"level",i:0,j:0,p:75705,q:75705,label:"Keep"});window.__markTestRefs=[bars,ticks,marks,JSON.stringify(marks),JSON.stringify(siLocalFeed.getState())]');
    const entry={ticker:'SiH7',source:row.source,closeTime:day+' 10:05',price:75710,priceEnd:75715,anchorPrice:75712};
    const intact=()=>run('__markTestRefs[0]===bars&&__markTestRefs[1]===ticks&&__markTestRefs[2]===marks&&__markTestRefs[3]===JSON.stringify(marks)&&__markTestRefs[4]===JSON.stringify(siLocalFeed.getState())');
    const go=data=>run('siClusterMarksV11.focus('+JSON.stringify(data)+')'),snapshot=()=>run('siClusterMarksV11.getState()');
    const actual=()=>run('(()=>{const q=document.querySelector("#v11-search-marker-point").getBoundingClientRect(),c=document.querySelector("#chart").getBoundingClientRect(),a=siClusterMarksV11.getState();return {shown:a?.visible,x:q.left+q.width/2-c.left-px(a.index),y:q.top+q.height/2-c.top-py(a.anchorPrice),index:a.index,close:bars[a.index].t}})()');
    await run('home()');const old=await run('[first,span]');
    assert.equal((await go(entry)).ok,true);assert.notDeepEqual(await run('[first,span]'),old);
    let g=await actual();assert.equal(g.shown,true);assert.equal(g.index,12);assert.equal(g.close,entry.closeTime);assert.ok(Math.abs(g.x)<1&&Math.abs(g.y)<1);assert.equal(await intact(),true);
    await layout(390,830);await until(()=>run('W===document.querySelector("#chart").clientWidth && W<400'));
    g=await actual();assert.ok(Math.abs(g.x)<1&&Math.abs(g.y)<1);assert.equal(await intact(),true);
    await run('first=limit-span;draw()');await until(()=>run('document.querySelector("#v11-search-marker-point").hidden'));
    await run('document.querySelector("#v11-search-marker-label").click()');assert.equal((await snapshot()).visible,true);
    await run('document.querySelector("#v11-search-marker-clear").click()');assert.equal(await snapshot(),null);
    const midnight={...entry,closeTime:'2026-12-30 00:00',price:76000,priceEnd:76000,anchorPrice:76000};assert.equal((await go(midnight)).ok,true);
    assert.equal((await actual()).close,day+' 24:00');await run('replay(true);frame(3)');
    await until(()=>run('document.querySelector("#v11-search-marker").hidden'));assert.equal((await go(midnight)).ok,false);
    assert.equal((await go({...entry,closeTime:day+' 09:05',price:75700,priceEnd:75700,anchorPrice:75700})).ok,true);
    assert.equal(await run('limit'),3);await run('replay(false)');
    assert.equal((await go({...entry,anchorPrice:75713})).ok,false);
    await run('siLocalFeed.apply({...__markTestPayload,label:"Fixture B"})');assert.equal(await snapshot(),null);assert.equal((await go(entry)).ok,false);
    // Chromium may close its DevTools socket without acknowledging Browser.close.
    try{await Promise.race([send('Browser.close'),pause(1000)]);}catch{}
  }finally{
    ws?.close();if(browser?.pid&&browser.exitCode===null){browser.kill();await Promise.race([quit,pause(1800)]);}
    server.closeAllConnections();if(server.listening)await new Promise(r=>server.close(r));
    const cp=await realpath(profile);if(dirname(cp)===tmp&&basename(cp).startsWith('si-v11-mark-'))await rm(cp,{recursive:true,force:true,maxRetries:5,retryDelay:200});
  }
});
