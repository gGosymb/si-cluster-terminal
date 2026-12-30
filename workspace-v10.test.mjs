/* node --test workspace-v10.test.mjs. Optional: SI_WORKSPACE_BROWSER=1
 * includes real-browser checks. No external market service, default user profile
 * or real recorder database is used. */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,realpath,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname,basename} from 'node:path';
import vm from 'node:vm';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
const js=await readFile(new URL('./public/workspace-v10.js',import.meta.url),'utf8'),ctx=vm.createContext({});
vm.runInContext(js,ctx);const {clean,tickerKey}=ctx.siWorkspaceV10Math;
const unpack=x=>JSON.parse(JSON.stringify(x));
test('workspace scalar allowlist, clamp, invalid values never become false/zero',()=>{
  const base={rightOpen:true,bottomOpen:false,rightPct:22,bottomPct:28};
  for(const v of [null,false,[],{rightPct:Infinity,bottomPct:'32',rightOpen:'true'}])assert.deepEqual(unpack(clean(v)),base);
  assert.deepEqual(unpack(clean({rightPct:99,bottomPct:-3,bottomOpen:true,rightOpen:false,random:'irrelevant',mode:'trade'})),
    {rightOpen:false,bottomOpen:true,rightPct:45,bottomPct:16});
  assert.equal(clean({rightPct:21.234}).rightPct,21.2);
});
test('workspace key belongs to one validated ticker; no user input or source state is copied',()=>{
  for(const t of ['SiH7','USDRUBF','CRH7','CNYRUBF','SiZ0'])assert.equal(tickerKey(t),'si10.workspace.v1.'+t);
  for(const t of [undefined,{},'', '  SiH7','Si/H7','Si?key=value','я','A'.repeat(17)])assert.equal(tickerKey(t),null);
  const allow=['bottomOpen','bottomPct','rightOpen','rightPct'];
  assert.deepEqual(Object.keys(clean({query:'abc',bars:[],source:'demo'})).sort(),allow);
});
test('desktop, mobile, switching and original controls in an isolated real browser',{skip:process.env.SI_WORKSPACE_BROWSER!=='1',timeout:70000},async()=>{
  const {createTerminalServer}=await import('./server.mjs');
  const delay=ms=>new Promise(r=>setTimeout(r,ms));
  const until=async(fn,label)=>{let err;for(let i=0;i<100;i++){try{const v=await fn();if(v)return v;}catch(e){err=e;}await delay(60);}throw Error('Timeout: '+label,{cause:err});};
  const tmp=await realpath(tmpdir()),dir=await mkdtemp(join(tmp,'si-ws-layout-'));let browser,ws,server,exited;
  try{
    const offline=async()=>{throw Error('Test: offline');};
    server=await createTerminalServer({recorderDirectory:join(dir,'recorder'),profitRoot:join(dir,'empty'),upstreamFetch:offline,recorderFetch:offline});
    await new Promise(r=>server.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+server.address().port+'/';
    const exe=process.env.SI_BROWSER||join(process.env['ProgramFiles(x86)']||'C:/Program Files (x86)','Microsoft','Edge','Application','msedge.exe');
    browser=spawn(exe,['--headless=new','--disable-gpu','--disable-background-networking','--disable-sync','--disable-extensions','--no-default-browser-check','--no-first-run','--remote-debugging-address=127.0.0.1','--remote-debugging-port=0','--user-data-dir='+dir,'about:blank'],{stdio:'ignore',windowsHide:true});
    exited=once(browser,'exit').catch(()=>undefined);
    const port=await until(async()=>Number((await readFile(join(dir,'DevToolsActivePort'),'utf8')).split(/\r?\n/)[0]),'browser');
    const page=await until(async()=>(await(await fetch('http://127.0.0.1:'+port+'/json/list')).json()).find(x=>x.type==='page'),'tab');
    ws=new WebSocket(page.webSocketDebuggerUrl);await once(ws,'open');let serial=0;const cb=new Map();
    ws.addEventListener('message',e=>{const m=JSON.parse(e.data);if(!cb.has(m.id))return;const done=cb.get(m.id);cb.delete(m.id);done(m);});
    const send=(method,params={})=>new Promise((res,rej)=>{const id=++serial,to=setTimeout(()=>{cb.delete(id);rej(Error('CDP timeout: '+method));},5000);cb.set(id,m=>{clearTimeout(to);m.error?rej(Error(m.error.message)):res(m.result);});ws.send(JSON.stringify({id,method,params}));});
    const evaluate=async(expression)=>{const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true,userGesture:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;};
    const metrics=(w,h)=>send('Emulation.setDeviceMetricsOverride',{width:w,height:h,deviceScaleFactor:1,mobile:false});
    const state=()=>evaluate('siWorkspaceV10.getState()'),click=q=>evaluate('document.querySelector('+JSON.stringify(q)+').click()');
    const rect=q=>evaluate('document.querySelector('+JSON.stringify(q)+').getBoundingClientRect().toJSON()');
    await metrics(1440,900);await send('Page.navigate',{url});
    await until(()=>evaluate("window.siWorkspaceV10?.getState().ticker==='SiH7' && bars?.length>0"),'actual local archive loaded');
    const desktop=await rect('#chart');assert.ok(desktop.width>=1440*.75&&desktop.width<=1440*.80);assert.ok(desktop.height>740);
    assert.ok((await rect('#v10-right-frame')).width>=268);
    await click('#v10-tools-toggle');assert.ok((await rect('#v10-tool-shelf')).height>50);
    await click('#v10-tool-shelf [data-module=siClusterLab]');assert.equal(await evaluate("document.querySelector('#cluster-lab').open"),true);await click('#cl-close');
    await click('#v10-palette');assert.equal(await evaluate("document.querySelector('#si-palette').open"),true);await evaluate("document.querySelector('#si-palette').close()");
    await click('#v10-bottom-toggle');assert.equal((await state()).bottomOpen,true);assert.ok((await rect('#v10-bottom-dock')).height>70);
    const handle=await rect('#v10-right-split'),x=Math.round(handle.x+handle.width/2),y=Math.round(handle.y+80);
    await evaluate("window.__dragTrace=[];for(const k of ['pointerdown','pointermove','pointerup','lostpointercapture'])document.addEventListener(k,e=>window.__dragTrace.push([k,e.target.id,e.target.tagName,e.clientX,e.clientY,e.button,e.pointerId]),true);");
    for(const [type,xx,buttons] of [['mousePressed',x,1],['mouseMoved',x-72,1],['mouseReleased',x-72,0]])await send('Input.dispatchMouseEvent',{type,x:xx,y,buttons,button:type==='mouseMoved'?'none':'left',clickCount:1});
    assert.ok((await state()).rightPct>=26.5,JSON.stringify({handle,trace:await evaluate('window.__dragTrace'),state:await state()}));await evaluate("document.querySelector('#v10-right-split').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))");assert.equal((await state()).rightPct,22);
    await evaluate("document.querySelector('#v10-right-split').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',shiftKey:true,bubbles:true}))");
    assert.equal((await state()).rightPct,27);await click('#v10-right-close');assert.equal((await state()).rightOpen,false);
    // Browser reload and a real built-in contract switch restore different layouts.
    await send('Page.reload',{ignoreCache:true});await until(()=>evaluate("window.siWorkspaceV10?.getState().ticker==='SiH7'"),'reload');
    assert.equal((await state()).bottomOpen,true);assert.equal((await state()).rightPct,27);assert.equal((await state()).rightOpen,false);
    const switchCode=k=>evaluate("(()=>{const t=document.querySelector('#ticker');t.value="+JSON.stringify(k)+";t.dispatchEvent(new Event('change',{bubbles:true}));})()");
    await switchCode('SiZ6');await until(async()=>(await state()).ticker==='SiZ6','second archive ticker');
    assert.equal((await state()).bottomOpen,false);assert.equal((await state()).rightOpen,true);assert.equal((await state()).rightPct,22);
    await switchCode('SiH7');await until(async()=>(await state()).ticker==='SiH7','first archive ticker');assert.equal((await state()).rightPct,27);
    await evaluate("document.querySelector('#page').selectedIndex=1;document.querySelector('#page').dispatchEvent(new Event('change'))");
    assert.equal((await rect('#v10-shell')).height,0);assert.ok((await rect('#workspace')).height>200);
    await click('#v10-right-toggle');assert.ok((await rect('#chart')).height>200);
    // Phone panels are mutually exclusive overlays: the primary chart never shrinks sideways.
    await metrics(390,844);await until(async()=>(await state()).mobile,'phone');
    assert.equal((await state()).rightOpen,false);assert.equal((await state()).bottomOpen,false);
    await click('#v10-right-toggle');assert.equal((await state()).rightOpen,true);assert.ok((await rect('#chart')).width>=385);
    await click('#v10-bottom-toggle');assert.equal((await state()).rightOpen,false);assert.equal((await state()).bottomOpen,true);
    await evaluate("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");assert.equal((await state()).bottomOpen,false);
    assert.equal(await evaluate("document.documentElement.scrollWidth <= innerWidth"),true);
    await metrics(320,640);await until(()=>evaluate("innerWidth===320"),'small mobile');assert.equal(await evaluate("document.documentElement.scrollWidth <= innerWidth"),true);
    await metrics(1440,900);await until(async()=>!(await state()).mobile,'back to desktop');
    assert.equal((await state()).bottomOpen,true);assert.equal((await state()).rightOpen,true);
    await click('#v10-fullscreen');await until(async()=>(await state()).fullscreen,'fullscreen');assert.equal((await rect('body>header')).height,0);await click('#v10-fullscreen');await until(async()=>!(await state()).fullscreen,'fullscreen exit');
    await send('Browser.close').catch(()=>{});
  }finally{
    ws?.close();if(browser&&browser.exitCode===null){browser.kill();await Promise.race([exited,new Promise(r=>setTimeout(r,1200))]);}
    if(server)await new Promise(r=>server.close(r));
    const actual=await realpath(dir);if(dirname(actual)===tmp&&basename(actual).startsWith('si-ws-layout-'))await rm(actual,{recursive:true,force:true,maxRetries:4,retryDelay:200});
  }
});