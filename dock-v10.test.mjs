import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
const js=await readFile(new URL('./public/dock-v10.js',import.meta.url),'utf8');
const lib=await readFile(new URL('./public/cluster-lab.js',import.meta.url),'utf8');
const ctx=vm.createContext({});vm.runInContext(js,ctx);vm.runInContext(lib,ctx);
const api=ctx.siDockMathV10,base=ctx.siClusterLabMath;
const bare=x=>JSON.parse(JSON.stringify(x));
const d='2026-03-19',iso='2026-03-19T07:09:17.040Z';
const tick=(time,p,v,side,delta,day=d)=>({day,t:day+' '+time,p,v,side,d:delta,min:+time.slice(0,2)*60 + +time.slice(3,5)});
const ticks=[tick('10:00:00',100,3,'S',null),tick('10:01:00',101,5,'B',2),tick('10:02:00',100,4,'?',0),tick('10:03:00',101,2,'S',-2),tick('10:05:00',99,1,'B',null)];
const book={ticker:'SiH7',source:'MOEX ISS · AlgoPack',board:'RFUD',receivedAt:iso,tradeDate:d,updateTime:'10:09:17.031',bids:[{price:100,quantity:8},{price:99,quantity:12}],asks:[{price:101,quantity:1}]};
const rec={state:'recording',running:true,sessionDate:d,sessionId:d,coverage:'fragment',rows:15,byTicker:{SiH7:10,CRH7:3,CNYRUBF:2,USDRUBF:0},lastSuccessAt:iso};
test('tape is gated by loaded instrument; no chart-to-trade or cross-symbol fallback',()=>{
 assert.equal(api.cut(ticks,'SiH7','SiH7',false),ticks);
 for(const args of [[ticks,'','',false],[ticks,'CRH7','SiH7',false],[null,'SiH7','SiH7',false]])assert.deepEqual(bare(api.cut(...args)),[]);
});
test('date bounds come from loaded bars; replay clips right-open, accepts 24:00 and fails closed on unknown edge',()=>{
 const more=ticks.concat(tick('10:00:00',100,1,'?',null,'2026-03-20'));
 assert.equal(api.cut(more,'SiH7','SiH7',false,'',d,d).length,5);
 assert.equal(api.cut(more,'SiH7','SiH7',true,d+' 10:05',d,d).length,4);
 assert.equal(api.cut(more,'SiH7','SiH7',true,d+' 24:00').length,5);
 assert.equal(api.cut(more,'SiH7','SiH7',true,d+' 24:01').length,0);
 assert.equal(api.cut(more,'SiH7','SiH7',true,'').length,0);
});
test('profile matches independent cluster lab on exact price, POC tie, partial and unobserved, with no inferred OI',()=>{
 const result=api.profile(ticks),ref=base.profile(ticks);
 assert.deepEqual(bare(result.levels),[{p:100,v:7,n:2,k:1,net:0},{p:101,v:7,n:2,k:2,net:0},{p:99,v:1,n:1,k:0,net:null}]);
 assert.equal(result.covered,3);assert.equal(result.volume,15);assert.equal(result.poc,ref.area.poc);
 for(const x of result.levels){const y=ref.levels.find(o=>o.p===x.p);assert.equal(x.net,base.net(y));assert.equal(x.v,y.v);assert.equal(x.k,y.k);}
});
test('source labels distinguish assumptions, explicit fields and lost method',()=>{
 assert.equal(api.method('ProfitChart · SiH7',''),'estimate');
 assert.equal(api.method('Локальный CSV','ΔОИ из соседних значений ОИ: 12'),'estimate');
 assert.equal(api.method('Диск · MOEX ISS Promo · 2026-03-19',''),'field');
 assert.equal(api.method('Импорт сделок',''),'asIs');
 assert.equal(api.method('Тик-архив · MOEX',''),'asIs');
});
test('depth snapshots accept only labelled, strictly ordered supported instrument quotes; no missing quote turns into zero or key retention',()=>{
 const safe=api.cleanBook({...book,secret:'not-a-real-token',bids:[{...book.bids[0],unexpected:4}]});
 assert.equal(safe.ticker,'SiH7');assert.deepEqual(bare(safe.bids),[{price:100,quantity:8}]);assert.equal(safe.secret,undefined);
 assert.ok(api.cleanBook({...book,bids:[],asks:[],updateTime:null}));
 for(const b of [{board:'XXXX'},{ticker:'MISMATCH'},{source:'unknown'},{receivedAt:'bad'},{bids:book.bids.toReversed()},{asks:[{price:null,quantity:1}]},{asks:[{price:100,quantity:-1}]}])assert.equal(api.cleanBook({...book,...b}),null);
});
test('recorder accepts validated fragment counts incl zero; rejects unavailable or inconsistent status',()=>{
 assert.deepEqual(bare(api.status(rec).byTicker),rec.byTicker);
 for(const change of [{state:'fake'},{rows:0},{sessionId:'2026-04-04'},{coverage:'full'},{lastSuccessAt:'bad'},{byTicker:{SiH7:15}}])assert.equal(api.status({...rec,...change}),null);
});
class EnvNode {
 constructor(tag,doc){this.tagName=tag;this.doc=doc;this.children=[];this.dataset={};this.style={setProperty(k,v){this[k]=v}};this.attrs={};this.listeners={};this._text='';this.hidden=false;this.isConnected=true;}
 get textContent(){return this._text+this.children.map(c=>c.textContent).join('');}
 set textContent(s){this._text=String(s);this.children=[];}
 set id(v){this.doc.ids[v]=this;}
 setAttribute(k,v){this.attrs[k]=String(v);}
 addEventListener(k,f){(this.listeners[k]??=[]).push(f);}
 append(...els){this.children.push(...els);}
 replaceChildren(...els){this.children=[...els];this._text='';}
 closest(){return null;}
 click(){for(const f of this.listeners.click||[])f({});}
}
function browser(){
 const ids={},events={},doc={ids,hidden:false,createElement:t=>new EnvNode(t,doc),getElementById:k=>ids[k],addEventListener(){}};
 const node=k=>{const el=doc.createElement('div');el.id=k;return el;};
 node('v10-right-dock');node('replay').hidden=true;const provider=node('sources-hub');let modal=0;
 const w={setInterval(){},addEventListener:(k,fn)=>(events[k]??=[]).push(fn),siTapeOrigin:{read:()=>({ticker:c.contract,label:'CSV · проверка'})},
 siLocalFeed:{qualitySnapshot:()=>null},siOrderbook:{open:(k)=>{modal++;assert.equal(k,'SiH7');}}};
 const requests=[],c=vm.createContext({window:w,document:doc,location:{protocol:'http:',hostname:'127.0.0.1'},contract:'SiH7',tapeTicker:'SiH7',ticks:[],bars:[{t:d+' 10:05'}],limit:1,
 queueMicrotask:fn=>fn(),AbortSignal,fetch:async(url,opt)=>{requests.push([url,opt]);return {ok:true,json:async()=>rec};}});
 vm.runInContext(js,c);
 return {c,doc,provider,requests,emit:(k,detail)=>events[k]?.forEach(f=>f({detail})),get modal(){return modal;}};
}
test('DOM fixture: observed tape → profile → retained book; inactive book never populates from tape, or fetches exchange; record status is independent',async()=>{
 const b=browser(),id=b.doc.ids,body=()=>id['d10-panel'].textContent;
 await new Promise(r=>setImmediate(r));assert.match(body(),/Нужна лента сделок/);assert.match(id['v10-instrument-data'].textContent,/Идёт запись/);
 b.c.ticks=ticks;b.emit('si-feed-changed');
 assert.match(body(),/10:05:00/);assert.match(body(),/Последние 5 из 5/);
 id['d10-tab-profile'].click();assert.match(body(),/3 из 5 сделок/);assert.match(body(),/0\*/);
 id['d10-tab-book'].click();assert.match(body(),/Стакан не загружен/);assert.equal(b.modal,0);
 b.emit('si-v10-orderbook-snapshot',book);assert.match(body(),/Актуальность не подтверждена/i);assert.match(body(),/10:09:17/);
 b.c.contract='CRH7';b.emit('si-feed-changed');assert.match(body(),/Стакан не загружен/);
 b.c.contract='SiH7';b.emit('si-feed-changed');assert.match(body(),/Спред снимка/);
 assert.equal(b.requests.length,1);assert.equal(b.requests[0][0],'/api/recorder');assert.equal(b.requests[0][1].body,'{"action":"status"}');assert.equal(b.requests[0][1].credentials,'omit');
});
