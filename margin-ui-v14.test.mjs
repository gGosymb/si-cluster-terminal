import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
const js=await readFile(new URL('./public/margin-ui-v14.js',import.meta.url),'utf8'),ctx=vm.createContext({});vm.runInContext(js,ctx);
const api=ctx.siMarginUiV14;
test('the risk map has no implicit price, time or cross-instrument anchor',()=>{
 for(const t of ['','SiZ6','C','CNYRUB_TOM','USDRUBF+SiH7',null])assert.equal(api.anchor(t,100,'2026-12-28T10:00'),null);
 for(const p of [null,'','0','-9','1e3','1 234',NaN,Infinity,'1.00000000000000000001'])assert.equal(api.anchor('SiH7',p,'2026-12-28T10:00'),null);
 for(const t of ['',null,'2026-02-29T10:00','2026-01-01','10:00','2026-12-01T24:00'])assert.equal(api.anchor('SiH7',3,t),null);
 for(const k of ['SiH7','CRH7','USDRUBF','CNYRUBF'])assert.equal(api.anchor(k,'7,01','2026-12-28T10:00').price,7.01);
});
test('input date-times without offset are Moscow, not browser local; official milliseconds preserved',()=>{
 const a=api.anchor('SiH7','81000','2026-12-28T10:00:19.123');assert.equal(a.anchorTime,'2026-12-28T07:00:19.123Z');
 assert.equal(api.timeMs(a.anchorTime),a.ms);assert.equal(api.timeMs('2026-12-28 10:00:19.123+03:00'),a.ms);
});
test('manual hypothetical inputs: no invented GO, no guessed sensitivity or doubled lot',()=>{
 assert.equal(api.manual('SiH7',{}).params,null);
 for(const p of [{tickSize:1},{tickSize:1,tickValue:1},{tickSize:1,baseMargin:8000},{tickSize:1,tickValue:-1,baseMargin:8000},{tickSize:1,tickValue:1,longMargin:8000}])assert.ok(api.manual('SiH7',p).error);
 const p=api.manual('SiH7',{tickSize:'0,01',tickValue:10,longMargin:8000,shortMargin:10000}).params;
 assert.equal(p.sourceKind,'manual');assert.equal(p.baseMargin,undefined);assert.equal(p.longMargin,8000);assert.equal(p.tickSize,.01);assert.equal(p.linearRuble,undefined);assert.equal(p.asOf,undefined);
 assert.equal(api.manual('USDRUBF',{tickSize:.01,tickValue:10,baseMargin:100}).params.baseMargin,100);
});
test('window uses both the chart fragment AND the explicit anchor time, not neighboring candles',()=>{
 const a=api.anchor('SiH7',100,'2026-12-28 10:00:19');
 const row=(t,ticker='SiH7')=>({ticker,t,closeMs:api.timeMs(t)});
 const rows=[row('2026-12-28 10:00'),row('2026-12-28 10:05'),row('2026-12-28 10:10','CRH7'),row('2026-12-28 10:15'),row('2026-12-28 11:05')];
 const chart=rows.filter(r=>!r.t.endsWith('10:15')).map(r=>({t:r.t}));
 assert.equal(api.windowObservations(rows,chart,a,1).length,1);assert.equal(api.windowObservations(rows,chart,a,1)[0].t,'2026-12-28 10:05');
});
test('browser integration is explicit, read-only and coexists with existing commands',async()=>{
 const pal=await readFile(new URL('./public/upgrade-tools.js',import.meta.url),'utf8'),css=await readFile(new URL('./public/margin-ui-v14.css',import.meta.url),'utf8');
 for(const k of ['marginMapV14','gtcFlowV13','gtcPositionV13','gtcLabV13'])assert.ok(pal.includes(k));
 assert.ok(js.includes("el('fetchRisk').onclick=async"));assert.equal((js.match(/siMarginRiskV14\.get\(/g)||[]).length,1);
 assert.doesNotMatch(js,/localStorage|sessionStorage|document\.cookie|innerHTML\s*=\s*e\.message/);
 assert.ok(css.includes('height:auto;max-height:none;max-width:none;aspect-ratio:auto;stroke:none'));
});
