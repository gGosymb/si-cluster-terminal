import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {createRequire} from 'node:module';
const math=createRequire(import.meta.url)('./public/m5-compare-v22.js');
const tick=()=>new Promise(r=>setImmediate(r));
test('rapid full-archive A→B→cached A→B: stale reads cannot blank the current M5 or block retry',async()=>{
 const ids=new Map(),parts=new Map(),doc={};class N{constructor(tag,txt){this.tag=tag;this.textContent=txt||'';this.children=[];this.value='';this.classList={toggle(){},remove(){}};this.events={};}
 set id(s){ids.set(s,this);}append(...nodes){this.children.push(...nodes);if(this.tag==='select'&&!this.value)this.value=nodes[0]?.value||'';}
 replaceChildren(...nodes){this.children=[];this.value='';this.append(...nodes);}querySelector(sel){const k=/data-k="([^"]+)"/.exec(sel)?.[1];if(!parts.has(k))parts.set(k,new N(k==='day'||k==='window'?'select':'div'));return parts.get(k);}
 setAttribute(){} addEventListener(ev,fn){this.events[ev]=fn;}showModal(){this.open=true;}close(){this.open=false;this.events.close?.();}get innerText(){return this.textContent+' '+this.children.map(n=>n.innerText).join(' ');}}
 doc.createElement=t=>new N(t);doc.getElementById=s=>ids.get(s);doc.body=new N('body');
 const f=math.fixture(),k=f.snapshot.ticker,ts=f.session,A=ts+' 10:10',B=ts+' 10:05',day={ticker:k,session:ts,sessionRows:6,windows:[{close:B,n:5},{close:A,n:1}]};
 const calls=[],ctx={window:{addEventListener(){}},document:doc,console,setTimeout,clearTimeout,siM5CompareV22:math,siGtcDataV12:{familyWindow:()=>({available:false,reason:'TEST'})},siM5ArchiveV22:{request:b=>new Promise(resolve=>calls.push({b,done:()=>resolve({...day,close:b.close,scope:'all-saved-in-selected-window',exchangeComplete:false,matchedRows:b.close===A?1:5,model:math.compute(f.snapshot,{...f,close:b.close})})}))}};
 runInNewContext(await readFile(new URL('./public/m5-compare-ui-v22.js',import.meta.url),'utf8'),ctx);
 ctx.siM5InspectorV22.open();ctx.siM5InspectorV22.useArchive(day);assert.equal(calls[0].b.close,A);calls[0].done();await tick();
 const sel=parts.get('window'),body=parts.get('body'),choose=(t)=>{sel.value=t+'|'+ts;sel.onchange();};
 assert.match(body.innerText,/Все 1 сохранённых/);choose(B);assert.equal(calls[1].b.close,B);choose(A);assert.match(body.innerText,/Все 1 сохранённых/);
 calls[1].done();await tick();assert.match(body.innerText,/Все 1 сохранённых/);choose(B);assert.equal(calls.length,3);calls[2].done();await tick();assert.match(body.innerText,/Все 5 сохранённых/);
});
test('archive picker queues requests, rejecting superseded ones before sending; no 429 from concurrent local selection',async()=>{
 const net=[],ctx={document:{},Option:class{},AbortSignal,fetch:()=>new Promise(done=>net.push(()=>done({ok:true,json:async()=>({ok:true})})))};
 runInNewContext(await readFile(new URL('./public/m5-archive-ui-v22.js',import.meta.url),'utf8'),ctx);
 const api=ctx.siM5ArchiveV22,p=api.request({}),stale=api.request({},()=>false).catch(e=>e.message),q=api.request({});
 await tick();assert.equal(net.length,1);net[0]();await p;await tick();assert.match(await stale,/заменён/);assert.equal(net.length,2);net[1]();assert.ok((await q).ok);
});
