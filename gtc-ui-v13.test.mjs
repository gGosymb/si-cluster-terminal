/* Operator-facing projection. Test source identity, M5 alignment, known zero,
   archive restarts and explicit manual anchors, not merely that the options exist. */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
const ctx={};
for(const name of ['gtc-ui-v13','gtc-flow-v13','gtc-position-v13'])
  runInNewContext(await readFile(new URL('public/'+name+'.js',import.meta.url),'utf8'),ctx);
const ui=ctx.siGtcUiV13, api=ctx.siGtcFlowV13;
const k='SiH7',f={kind:'moex',ticker:k},date='2026-04-03',stamps=['10:00','10:05','10:10','10:15','10:20','10:25'];
const q=stamps.map((v,i)=>({t:date+' '+v,ticker:k,tradeDate:date,sessionDate:date,session:1,publishedAt:date+' '+v+':02',o:102,h:106,l:98,c:i===1?101:102,v:120,b:i===1?60:75,s:i===1?60:45,n:12,nb:6,ns:6,oi:400+i,sourceId:'tradestats-moex',tick:1}));
const bs=q.map(x=>({t:x.t,o:x.o,h:x.h,l:x.l,p:x.c,v:x.v}));
const s={rows:bs,a:0,z:bs.length,k,frame:5,replay:false};
const vectors=[[100,50,200,250,10,10,20,25],[120,60,180,240,10,10,15,12],[144,66,156,234,10,11,13,13]];
const pp=q.map((r,j)=>({t:r.t,secid:k,family:'Si',tradeSessionDate:date,session:1,publishedAt:r.publishedAt,asOfClose:false,sourceId:'research',source:'FUTOI тест',timing:'Ретроспектива',
  input:{family:'Si',signalDate:date,current:vectors[Math.min(2,j)],previous:j?vectors[Math.min(2,j-1)]:null,exactPair:j>0}}));
function setup(rows=q,points=pp){
  const count={flow:0,position:0,compute:0,prepare:0};
  const providers={siGtcFlowV13:{compute:(r,o)=>{count.compute++;return api.compute(r,o)}},
    siGtcFlowDataV13:{project:()=>{count.flow++;return rows},prepare:()=>{count.prepare++;return Promise.resolve(true)},status:()=>({state:'ready'})},
    siGtcPositionV13:ctx.siGtcPositionV13,siGtcDataV12:{project:(_k,_r,a,z)=>{count.position++;return points.slice(a,z)}}};
  const c=ui.controller(providers);
  function chart(id,vId,snap=s,src=f,anchor=null){
    const base=c.base(snap,src,id,anchor),v=ui.modes[id].views.find(x=>x.id===vId)||ui.modes[id].views[0];
    const res=ui.series(base,id,v,v.keys.map((_,j)=>j),anchor);return {base,...res};
  }
  return {c,chart,count,providers};
}
test('14 IDs partitioned into three groups, no unit-mixing views or blank names',()=>{
  assert.deepEqual(Object.keys(ui.modes).sort(),['F01','F02','F03','F04','F05','F06','F07','F08','F09','F14','G01','G02','G03','G04']);
  assert.deepEqual([...new Set(Object.values(ui.modes).map(d=>d.group))].sort(),['GTC Поток','GTC ФИЗ/ЮР','Лаборатория'].sort());
  for(const d of Object.values(ui.modes)){assert.equal(new Set(d.views.map(v=>v.id)).size,d.views.length);
    for(const v of d.views){assert.ok(v.unit&&v.title);assert.equal(v.labels.length,v.keys.length);assert.ok(v.keys.length<=v.colors.length);}}
});
test('UI requires exact unique chart time and complete matching OHLCV; invalid publication is not zero',()=>{
  const changed=bs.map((b,j)=>j===2?{...b,v:b.v+1}:b),rows=[...changed,{...bs[3]}];
  const src=q.map((r,j)=>j===4?{...r,publishedAt:null}:r);
  const x=setup(src).chart('F01','delta',{...s,rows,z:rows.length});
  assert.equal(x.points[1].values[0],0);for(const j of [2,3,4,6])assert.equal(x.points[j].values[0],null);
  assert.match(x.points[0].origin,/MOEX TradeStats.*сессия подтверждены.*SYSTIME/);
  const dup=setup([...q,q[0]]).chart('F01','delta');assert.equal(dup.points[0].values[0],null);
  const wrong=setup(q.map(r=>({...r,ticker:'CRH7'}))).chart('F01','delta');assert.equal(wrong.known,0);
});
test('cached full history warms values before viewport and is not rescored on cursor, pan or mode view changes',()=>{
  const {c,chart,count}=setup();
  let v=chart('F01','cvd',{...s,a:2,z:5});assert.equal(v.points[0].values[0],60);
  v=chart('F05','oiPriceState',{...s,a:3,z:6});assert.equal(v.points[0].names[0],'Без направления');
  chart('F01','imbVol');assert.equal(count.compute,1);assert.equal(count.position,0);
  c.invalidate('positions');chart('F01','delta');assert.equal(count.compute,1);
  c.invalidate('flow');chart('F01','delta');assert.equal(count.compute,2);
});
test('gate M15/replay before any provider and refuse local ticks for F-modes, without excluding independent G01',()=>{
  const {chart,count}=setup();
  for(const sn of [{...s,frame:15},{...s,replay:true}])for(const id of ['F01','F14','G01','G02']){
    const v=chart(id,null,sn);assert.equal(v.known,0);assert.match(v.points[2].missing,/5М|повторе/);}
  assert.deepEqual(count,{flow:0,position:0,compute:0,prepare:0});
  assert.equal(chart('F01','delta',s,{...f,kind:'local'}).known,0);
  assert.ok(chart('G01','E',s,{...f,kind:'local'}).known>0);
});
test('F14 never invents or transfers an anchor; before chosen time missing, quiet is separate from events',()=>{
  const {chart}=setup(),a=ui.cleanAnchor('101,5',date+'T10:07',k);
  assert.equal(a.price,101.5);assert.equal(a.t,date+' 10:07');
  for(const [p,t] of [['',date+'T10:05'],['-1',date+'T10:05'],['1','2026-02-31T10:05'],['10','']])assert.equal(ui.cleanAnchor(p,t,k),null);
  assert.equal(chart('F14','rejection').known,0);assert.equal(chart('F14','rejection',s,f,{...a,ticker:'CRH7'}).known,0);
  const v=chart('F14','rejection',s,f,a);
  assert.equal(v.points[2].values[0],null);assert.equal(v.points[3].names[0],'Нет события');assert.match(v.points[3].origin,/Уровень по шагу цены: 102/);
});
test('G02 joint context requires one original SECID, session, date, close, published exact pair and flow age',()=>{
  const {chart}=setup(),v=chart('G02','context.imbVol');
  assert.equal(v.points[0].values[0],null);assert.equal(v.points[1].values[0],0);assert.equal(v.points[2].values[0],25);
  for(const bad of [{session:2},{tradeSessionDate:'2026-04-04'},{secid:'CRH7'},{publishedAt:null},{family:''}]){
    const p=pp.map(r=>({...r,...bad}));assert.equal(setup(q,p).chart('G02','context.imbVol').known,0);}
  for(const bad of [{session:null},{sessionDate:null},{publishedAt:date+' 11:00:00'}]){
    assert.equal(setup(q.map(r=>({...r,...bad}))).chart('G02','context.imbVol').known,0);}
  const vague=pp.map(r=>({...r,input:{...r.input,exactPair:false,observedPair:!!r.input.previous}}));
  const h=setup(q,vague);assert.equal(h.chart('G02','largeScore').known,0);assert.ok(h.chart('G01','I').known>0);
});
test('category names show all opposites, neutral is valid, scope/missing does not become an event',()=>{
  const full=setup().chart('F05','oiPriceState');assert.equal(full.points[0].values[0],null);
  assert.equal(full.points[1].names[0],'Цена ↓ · ОИ ↑');assert.equal(full.points[2].names[0],'Цена ↑ · ОИ ↑');
  assert.equal(full.points[3].names[0],'Без направления');
  const ev=setup().chart('F06','oiVolumeState');assert.equal(ev.points[1].names[0],'ОИ ↑ · объём не вырос');
});

test('F01 shows both imbalances as percentages; raw fractions and G02 event logic stay unchanged',()=>{
  const {chart}=setup(),v=chart('F01','imbVol');assert.equal(ui.modes.F01.views.find(v=>v.id==='imbVol').unit,'%');
  assert.equal(v.base[0].payload.imbVol,.25);assert.equal(v.points[0].values[0],25);assert.equal(v.points[0].values[1],0);
});
