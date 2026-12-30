// UI tests use an in-memory DOM, an invented key and a fake loopback service. No network.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {feedOf,exportOK,sessionsOK,statusOK,local,LIMIT,ENDPOINT}=require('./public/disk-recorder.js');
const src=readFileSync(new URL('./public/disk-recorder.js',import.meta.url),'utf8');
const day='2026-12-29', chosen='SiH7';
const row=(id,oi=52)=>({source:'MOEX ISS',board:'RFUD',secid:chosen,trade_session_date:day,tradedate:day,tradetime:'14:02:24',price:92200,quantity:1,buysell:'B',openposition:oi,offmarketdeal:0,recno:String(id),tradeno:String(id),oi_delta:999});
const sample=()=>({sessionId:day,sessionDate:day,ticker:chosen,total:54,coverage:'fragment',records:[row(700),row(701,55),row(704)]});
test('archive refuses unknown coverage, mixed source, ambiguous ordering or ticker; delta only within proven boundaries',()=>{
 const parsed=feedOf(sample(),day,chosen);assert.equal(parsed.archived,true);assert.match(parsed.label,/MOEX ISS Promo/);
 assert.deepEqual(parsed.records.map(r=>r.oi_delta),[null,3,null]);
 for(const x of [{coverage:'complete'},{total:1},{sessionDate:'2026-12-02'},{records:[row(2),row(1)]},{records:[{...row(5),source:'FINAM'}]},{records:[{...row(1),secid:'CRH7'}]},{records:Array(LIMIT+1).fill(row(1))}])assert.throws(()=>feedOf({...sample(),...x},day,chosen));
 const gap=sample();gap.records[1].gap_before=true;assert.equal(feedOf(gap,day,chosen).records[1].oi_delta,null);
 assert(!local(new URL('https://host.example')));assert(!local(new URL('http://127.0.0.1.other/')));assert(!local(new URL('file:///test')));
});
const receipt=()=>({sessionId:day,sessionDate:day,ticker:chosen,rows:24150,bytes:102400,firstRecno:'700',lastRecno:'25700',sessionLastRecno:'30005',exportedAt:'2026-12-29T11:02:24.184Z',filename:'SiH7_2026-12-29_01.csv',path:'C:\\Test Data\\exports\\SiH7_2026-12-29_01.csv',coverage:'fragment'});
test('CSV receipt is bounded to actual selected data; refuse out-of-scope or URL-like results',()=>{
 const r=receipt();assert.deepEqual(exportOK(r,day,chosen).path,r.path);
 for(const x of [{coverage:'complete'},{rows:0},{lastRecno:'500'},{sessionLastRecno:'1000'},{ticker:'CRH7'},{sessionDate:'2025-01-02'},{filename:'unknown.csv'},{path:'https://example.test/SiH7_2026-12-29_01.csv'},{path:'file:///tmp/SiH7_2026-12-29_01.csv'},{path:'../SiH7_2026-12-29_01.csv'}])assert.throws(()=>exportOK({...r,...x},day,chosen));
});
class Target {
 constructor(){this.listeners={};}
 addEventListener(k,fn){(this.listeners[k]??=[]).push(fn);}
 fire(k){for(const x of this.listeners[k]||[])x({target:this});}
}
class Node extends Target {
 constructor(tag){super();this.tag=tag;this.children=[];this.dataset={};this.open=false;this.disabled=false;this._value='';this.hidden=false;this.textContent='';}
 setAttribute(k,v){this[k]=v;}
 append(...nodes){for(const x of nodes){this.children.push(x);x.parentElement=this;}if(this.tag==='select'&&!this._value)this._value=this.children[0]?.value||'';}
 get value(){return this._value;}
 set value(v){this._value=v;}
 get options(){return this.children;}
 replaceChildren(...nodes){this.children=[];if(this.tag==='select')this._value='';this.append(...nodes);}
 showModal(){this.open=true;}
 close(){this.open=false;this.fire('close');}
 click(){if(!this.disabled)this.fire('click');}
 find(p){if(p(this))return this;for(const c of this.children){const y=c.find(p);if(y)return y;}}
}
const tick=()=>new Promise(r=>setImmediate(r));
function host(origin='http://127.0.0.1:8766'){
 const doc=new Target();doc.hidden=false;doc.body=new Node('body');doc.createElement=t=>new Node(t);doc.getElementById=id=>doc.body.find(x=>x.id===id);
 const win=new Target();win.location=new URL(origin);let nextTimer=0;win.setTimeout=()=>++nextTimer;win.clearTimeout=()=>{};
 const calls=[],feeds=[];let running=false,browserRecording=false,offline=false,exportFail=false,exporting=false;
 const byTicker={SiH7:54,CRH7:0,CNYRUBF:0,USDRUBF:0};
 let choices=[{sessionId:day,sessionDate:day,rows:54,byTicker,coverage:'fragment'}];
 const model=()=>({running,exporting,state:running?'recording':'stopped',coverage:'fragment',sessionId:day,sessionDate:day,rows:54,byTicker,lastSuccessAt:'2026-12-29T11:02:24.184Z'});
 win.siLocalFeed={apply:p=>{feeds.push(p);return {count:p.records.length};}};win.siISSMulti={getState:()=>({active:browserRecording})};
 const fetch=async (url,opt)=>{
   assert.equal(url,ENDPOINT);assert.equal(opt.method,'POST');assert.equal(opt.mode,'same-origin');assert.equal(opt.redirect,'error');assert.equal(opt.cache,'no-store');
   const b=JSON.parse(opt.body);calls.push(b);if(offline)throw Error('network');
   let answer;
   switch(b.action){
     case 'sessions':answer={sessions:choices};break;
     case 'read':{
       const p=choices.find(x=>x.sessionId===b.sessionId);
       if(!p)return {ok:false,status:404};
       const total=p.byTicker[b.ticker];
       answer={sessionId:p.sessionId,sessionDate:p.sessionDate,ticker:b.ticker,total,coverage:'fragment',records:total?sample().records.map(r=>({...r,secid:b.ticker,trade_session_date:p.sessionId,tradedate:p.sessionId})):[]};
       break;
     }
     case 'export':if(exportFail)return {ok:false,status:503};answer=receipt();break;
     case 'start':running=true;answer=model();break;
     case 'stop':running=false;answer=model();break;
     case 'status':answer=model();break;
     default:throw Error('unexpected action');
   }
   return {ok:true,json:async()=>answer};
 };
 vm.runInNewContext(src,{window:win,document:doc,fetch,AbortController,URL,Intl,setImmediate});
 return {doc,win,calls,feeds,id:x=>doc.getElementById(x),running:()=>running,
   browser:x=>{browserRecording=x;win.fire('si-iss-multi-changed');},online:x=>{offline=!x;},failExport:x=>{exportFail=x;},exporting:x=>{exporting=x;},choices:x=>{choices=x;},open:()=>win.siDiskRecorder.open()};
}
test('key lifetime and duplicate protection; hidden, close and reload never stop capture',async()=>{
 const h=host();await h.open();
 const key=h.id('dr-token'), start=h.id('dr-start'), stop=h.id('dr-stop'),dialog=h.id('disk-recorder');
 assert.equal(key.type,'password');assert.equal(key.autocomplete,'off');assert.equal(start.disabled,true);
 const enter=()=>{key.value='Example-Only';key.fire('input');};
 enter();h.browser(true);start.click();assert.equal(h.calls.some(b=>b.action==='start'),false);
 h.browser(false);assert(!start.disabled);start.click();assert.equal(key.value,'');await tick();
 assert(h.running());assert(!stop.disabled);assert(start.disabled);assert.equal(h.calls.filter(b=>b.action==='start').length,1);
 h.doc.hidden=true;h.doc.fire('visibilitychange');dialog.close();h.win.fire('pagehide');h.win.fire('pageshow');assert.equal(h.running(),true);
 h.doc.hidden=false;await h.open();assert.equal(key.value,'');assert(!stop.disabled);
 assert(h.calls.filter(b=>b.action!=='start').every(b=>!Object.hasOwn(b,'token')));
 stop.click();await tick();assert(!h.running());assert(stop.disabled);
 enter();dialog.close();await h.open();assert.equal(key.value,'');
});
test('reads exact session/ticker, bounded fragment; no recording command needed',async()=>{
 const h=host();await h.open();const t=h.id('dr-ticker'),load=h.id('dr-load');t.value='CRH7';t.fire('change');assert(load.disabled);
 t.value='SiH7';t.fire('change');load.click();await tick();assert.deepEqual(h.calls.find(b=>b.action==='read'),{action:'read',sessionId:day,ticker:chosen,limit:12000});
 assert(!h.id('disk-recorder').open);assert.equal(h.feeds.length,1);assert.equal(h.feeds[0].records.length,3);assert.equal(h.calls.some(b=>b.action==='start'||b.action==='stop'),false);
});
test('disconnection makes state unknown; retry reconnects; foreign origins send nothing',async()=>{
 const h=host();h.online(false);await h.open();const b=h.doc.body.find(x=>x.className==='dr-badge');assert.match(b.textContent,/не подтверждена/);
 assert(h.id('dr-start').disabled);assert(h.id('dr-stop').disabled);h.online(true);await h.open();assert.match(b.textContent,/Остановлена/);
 const foreign=host('http://example.test/');await foreign.open();assert.equal(foreign.calls.length,0);assert(foreign.id('dr-start').disabled);
});
test('export sends only selected session/ticker, uses durable receipt for all saved rows, not chart cap',async()=>{
 const h=host();await h.open();const t=h.id('dr-ticker'),save=h.id('dr-export'),key=h.id('dr-token');
 t.value='CRH7';t.fire('change');assert(save.disabled);
 t.value='SiH7';t.fire('change');assert(!save.disabled);key.value='Mock-Key';key.fire('input');
 h.id('dr-start').click();await tick();assert(h.running());
 save.click();await tick();assert.deepEqual(h.calls.find(b=>b.action==='export'),{action:'export',sessionId:day,ticker:chosen});
 assert(h.running());assert.equal(h.feeds.length,0);assert(h.id('disk-recorder').open);
 const output=h.id('dr-export-path');assert.equal(output.tag,'code');assert.equal(output.href,undefined);assert.equal(output.textContent,receipt().path);
 const details=h.id('dr-export-note').textContent;assert.match(details,/24[\s\u00a0]150 сделок/);assert.match(details,/700 — 25700/);assert.match(details,/30005/);assert.match(details,/102[\s\u00a0]400 байт/);assert.match(details,/Полнота биржевой сессии не подтверждена/);
});
test('failed export clears prior confirmation and shows error without changing the recorder or chart',async()=>{
 const h=host();await h.open();h.id('dr-export').click();await tick();assert(h.id('dr-export-path').textContent);
 h.failExport(true);h.id('dr-export').click();await tick();assert.equal(h.id('dr-export-path').textContent,'');assert.match(h.id('dr-export-note').textContent,/не подтверждён/);
 assert.equal(h.feeds.length,0);assert(!h.id('dr-export').disabled);
});

test('server-side export status prevents another tab submitting a duplicate',async()=>{
 const h=host();h.exporting(true);await h.open();assert(h.id('dr-export').disabled);assert(!h.id('dr-load').disabled);
 h.id('dr-export').click();assert.equal(h.calls.some(b=>b.action==='export'),false);h.exporting(false);await h.open();assert(!h.id('dr-export').disabled);
});

test('peek is read-only, needs no dialog, gives validated metadata newest first',async()=>{
 const h=host(),p=await h.win.siDiskRecorder.peek();
 assert.equal(p.status.sessionId,day);assert.equal(p.sessions[0].byTicker.SiH7,54);assert(!h.id('disk-recorder'));
 assert.deepEqual(h.calls.map(x=>x.action).sort(),['sessions','status']);
 const session=p.sessions[0];assert.throws(()=>sessionsOK({sessions:[session,session]}));assert.throws(()=>sessionsOK({sessions:[{...session,rows:999}]}));
 assert.throws(()=>statusOK({...p.status,byTicker:{SiH7:54}}));
});
test('loadTicker opens exact newest only; explicit dated selection works, requires local valid data',async()=>{
 const h=host(),next='2026-12-30',counts={SiH7:0,CRH7:26,CNYRUBF:0,USDRUBF:0};
 h.choices([{sessionId:day,sessionDate:day,coverage:'fragment',rows:54,byTicker:{SiH7:54,CRH7:0,CNYRUBF:0,USDRUBF:0}},{sessionId:next,sessionDate:next,coverage:'fragment',rows:26,byTicker:counts}]);
 await assert.rejects(h.win.siDiskRecorder.loadTicker('SiH7'),/нет сделок/);assert(h.calls.every(x=>x.action!=='read'));assert.equal(h.feeds.length,0);
 const a=await h.win.siDiskRecorder.loadTicker('CRH7');assert.equal(a.count,3);assert.equal(h.feeds.at(-1).ticker,'CRH7');assert.match(h.feeds.at(-1).label,new RegExp(next));
 const b=await h.win.siDiskRecorder.loadTicker('SiH7',day);assert.equal(b.count,3);assert.match(h.feeds.at(-1).label,new RegExp(day));
 assert.deepEqual(h.calls.filter(x=>x.action==='read'),[{action:'read',sessionId:next,ticker:'CRH7',limit:LIMIT},{action:'read',sessionId:day,ticker:chosen,limit:LIMIT}]);
 await assert.rejects(h.win.siDiskRecorder.loadTicker('USDRUBF',day),/нет записей/);
 assert.equal(h.feeds.length,2);assert(!h.id('disk-recorder'));assert(h.calls.every(x=>['sessions','read'].includes(x.action)));
});
