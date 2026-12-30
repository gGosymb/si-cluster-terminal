/* Presentation contract, independent of OS, network and market-data subscription. */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
const ctx={};
for(const name of ['calibration','gtc-math-v12','indicators-v10'])runInNewContext(await readFile(new URL(`public/${name}.js`,import.meta.url),'utf8'),ctx);
const synthetic=JSON.parse(await readFile(new URL('./examples/synthetic-calibration.json',import.meta.url)));ctx.siGtcFits.set({...synthetic,kind:'local',cutoff:'2000-01-03'});
const {gtcBase,gtcSeries,gtcModes:d}=ctx.siIndicatorsV10Math;
const ts=['10:00','10:05','10:10','10:15','10:25'].map(m=>'2026-04-02 '+m);
const rows=ts.map(t=>({t}));
const s={rows,a:0,z:rows.length,k:'SiH7',frame:5,replay:false};
const arr=v=>JSON.parse(JSON.stringify(v));
const fullA=[280,90,120,310,40,30,4,10],fullB=[300,100,100,300,30,25,4,10];
const incoming=rows.map(({t},i)=>({t,input:{family:'Si',signalDate:t.slice(0,10),current:i===2?null:i===0?fullA:fullB,previous:i===0?null:i===1?fullA:fullB,exactPair:i>0,priceReturnBps:0,volume:22},sourceId:'cache',publishedAt:t+':10',timing:'Ретроспектива',priceTiming:'Тестовые данные'}));
const api={project:(k,rows,from,until)=>incoming.slice(from,until)};
const read=(mode,opts={})=>gtcSeries(gtcBase({...s,...opts},null,api),d[mode], 'Si');
test('Native mode list exposes 8 separately selectable charts including per-side size events',()=>{
  assert.deepEqual(Object.keys(d).sort(),['gtcAnomaly','gtcAvg','gtcDivergence','gtcForce','gtcLargeLong','gtcLargeShort','gtcSize','gtcTransition']);
  assert.equal(d.gtcLargeLong.dots,true);assert.equal(d.gtcLargeShort.dots,true);
  assert.equal(d.gtcAvg.labels.length,4);assert.equal(d.gtcForce.unit,'п.п.');
});
test('Switching views preserves timestamp alignment, known zero, gaps and research-only out-of-sample availability',()=>{
  const events=read('gtcLargeLong');assert.equal(events.points.length,rows.length);
  assert.equal(events.events,1);assert.equal(events.known,3);
  assert.equal(events.points[0].values[0],null);assert.ok(events.points[1].values[0]>0);assert.equal(events.points[2].values[0],null);assert.equal(events.points[3].values[0],0);
  assert.equal(events.points[4].breakLine,true);assert.equal(events.points[1].item.timing,'Ретроспектива');
  const one=read('gtcAvg',{a:1,z:2});assert.deepEqual(arr(one.points[0].values),[10,4,25,30]);assert.equal(one.points[0].t,ts[1]);
  const b=gtcBase(s,null,api);assert.equal(gtcSeries(b,d.gtcAnomaly,'CR').known,0);assert.equal(gtcSeries(b,d.gtcTransition,'CR').known,0);
  const early=b.map(x=>({...x,t:'2000-01-03 10:00'}));assert.equal(gtcSeries(early,d.gtcLargeShort,'Si').known,0);assert.equal(gtcSeries(early,d.gtcTransition,'Si').known,0);
});
test('Only the actually selected group contributes to displayed coverage and range',()=>{
  const b=gtcBase(s,null,api);b[0].scores.avgFizShort=null;
  const out=gtcSeries(b,d.gtcAvg,'Si',[1]);assert.equal(out.known,3);assert.equal(out.max,4);assert.equal(out.min,4);assert.deepEqual(arr(out.show),[1]);
});
test('Consecutive archive observations may join descriptive lines but may not be trained signals or strong events',()=>{
  const archive={project:()=>incoming.map(p=>({...p,sourceId:'archive',input:{...p.input,observedPair:p.input.exactPair,exactPair:false}}))};
  const b=gtcBase(s,null,archive);
  for(const mode of ['gtcAvg','gtcForce','gtcSize'])assert.equal(gtcSeries(b,d[mode],'Si').points[1].breakLine,false);
  for(const mode of ['gtcAnomaly','gtcTransition','gtcLargeLong','gtcLargeShort','gtcDivergence'])assert.equal(gtcSeries(b,d[mode],'Si').known,0);
});
test('Replay or a non-M5 chart retains visible times only; neither data nor math API is invoked',()=>{
  const no={project:()=>assert.fail('provider called'),score:()=>assert.fail('math called')};
  for(const opts of [{replay:true},{frame:15}]){
    const base=gtcBase({...s,...opts,a:1,z:3},null,no,no),res=gtcSeries(base,d.gtcForce,'Si');
    assert.deepEqual(arr(res.points.map(p=>p.t)),ts.slice(1,3));assert.equal(res.known,0);
    assert.match(res.points[0].missing,opts.replay?/повторе/:/5М/);
  }
});
