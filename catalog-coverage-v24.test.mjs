import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
const require=createRequire(import.meta.url),M=require('./public/catalog-coverage-v24.js');
test('code filters and year grouping, no guessed data for known codes',()=>{
 assert.equal(M.identify('siH7',2026).year,2027);
 assert.equal(M.identify('RIU2',2026).monthName,'Сентябрь');
 assert.equal(M.identify('CRZ1',2026).year,null); // decade ambiguity
 assert.equal(M.identify('CNYRUBF',2026).perpetual,true);
 assert.equal(M.code('</script>'),null);
 const old=M.entries({anchor:2026,sources:M.localSources({archive:[['SiZ0','2020-01-01','2020-12-01',10]]})}); assert.equal(old.find(x=>x.ticker==='SiZ0').year,2020);
 const list=M.entries({options:['RIH7','SiM6'],anchor:2026});
 assert.equal(M.search(list,{family:'RI'}).length,1);
 assert.equal(M.search(list,{family:'CR',query:'ВЕЧНЫЙ'})[0].ticker,'CNYRUBF');
 const e=list.find(x=>x.ticker==='SiM6');assert.equal(e.scope,'unknown');assert.equal(e.calendar,null);
});
test('source versions are distinct; demo is excluded from real coverage; session calendar separate',()=>{
 const s=M.localSources({
   archive:[['SiH7','2026-01-01','2026-01-02',10]],
   memory:[{ticker:'SiH7',label:'ДЕМО',from:'2020-01-01 10:00',to:'2020-01-01 10:05',count:10,oiKnown:10}],
   vault:[{ticker:'SiH7',day:'2026-03-01',source:'CSV',count:10,oiKnown:8,deltaKnown:0},{ticker:'SiH7',day:'2026-03-01',source:'CSV',count:5,oiKnown:1,deltaKnown:1}],
   disk:[{sessionId:'2026-04-01',byTicker:{SiH7:3}}]});
 const e=M.entries({sources:s,anchor:2026}).find(x=>x.ticker==='SiH7');
 assert.equal(e.rows.length,5);assert.deepEqual(e.calendar,{from:'2026-01-01',to:'2026-03-01'});assert.deepEqual(e.session,{from:'2026-04-01',to:'2026-04-01'});
 assert.equal(e.rows.filter(r=>r.kind==='vault').length,2);
 assert.equal(e.rows.find(r=>r.kind==='vault'&&r.n===10).deltaKnown,0);
 assert.equal(e.rows.find(r=>r.kind==='disk').oiKnown,null);
 const d=M.entries({sources:s.filter(x=>x.demo),anchor:2026}).find(x=>x.ticker==='SiH7');assert.equal(d.scope,'demo');assert.equal(d.calendar,null);
 assert.equal(M.pct(null,5),null);assert.equal(M.pct(0,5),0);
});
test('chart OI coverage uses actual price fields; tape coverage does not count estimates or gaps as confirmed',()=>{
 const chart=M.chartSummary('SiH7','MOEX AlgoPack',[['2026-12-30 10:05',1,2,1,2,9,null,null,null,0],['2026-12-30 10:10',null,2,1,2,9,null,null,null,null]]);
 assert.equal(chart.count,2);assert.equal(chart.oiKnown,1);assert.equal(chart.priceKnown,1);
 const records=['10:00:00','10:00:01','10:05:00','10:05:01'].map((tradetime,i)=>({secid:'SiH7',tradedate:'2026-12-30',tradetime,price:101,quantity:1,openposition:100,oi_delta:i===0?0:1,kind:['explicit','estimated','explicit','estimated'][i],gap_before:i===2}));
 const q=M.tickSummary('SiH7','MOEX ISS',records,r=>r.kind);assert.equal(q.footprintBars,2);assert.equal(q.footprintOiBars,1);assert.equal(q.deltaKnown,1);assert.equal(q.gapFlags,1);
 assert.equal(M.tickSummary('CRH7','MOEX ISS',records,r=>r.kind),null);
});
test('coverage against explicit TradeStats only, no missing volume treated as zero',()=>{
 const packet={ticker:'SiH7',from:'2026-12-30',till:'2026-12-30',asOf:1000};
 const results={reference:3,rows:[{state:'diff',pairs:{vol:{known:true,local:94,ref:100}}},{state:'missing',pairs:{vol:{known:false,local:null,ref:300}}},{state:'match',pairs:{vol:{known:true,local:100,ref:100}}}],stats:{vol:{local:194,ref:200}},diag:{unknownScope:1}};
 const c=M.compareReport(packet,results);assert.equal(c.missing,1);assert.equal(c.low,1);assert.equal(c.comparable,2);assert.equal(c.conditional,true);assert.equal(c.localVolume,194);assert.equal(c.referenceVolume,200);
 assert.equal(M.compareReport(packet,{...results,reference:0}),null);
});
test('integration wired to old selector, scripts and read-only coverage hooks',()=>{
 const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');
 const h=read('./terminal.html'),s=read('./server.mjs'),ui=read('./public/catalog-coverage-ui-v24.js'),ts=read('./public/tradestats-check.js');
 for(const f of ['catalog-coverage-v24.js','catalog-coverage-ui-v24.js','catalog-coverage-v24.css']){assert.ok(h.includes(f));assert.ok(s.includes(f));}
 assert.ok(ui.includes("getElementById('ticker')"));assert.ok(ui.includes('siLocalFeed'));assert.ok(ui.includes('siHistoryQuality'));assert.ok(ui.includes("siDiskRecorder"));assert.ok(ui.includes("siTradeStatsCheck"));assert.ok(ui.includes("inReplay()"));assert.equal(ui.includes('localStorage'),false);assert.equal(ui.includes('fetch('),false);
 assert.ok(ts.includes('siInstrumentCatalogV24?.rememberComparison'));
});
