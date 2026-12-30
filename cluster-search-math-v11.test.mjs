// In-memory adapter fixtures only; no network, personal archive, orders or writes.
import test from 'node:test';
import assert from 'node:assert/strict';
import {gzipSync} from 'node:zlib';
import csv from './public/source-localcsv.js';
import disk from './public/disk-recorder.js';
import './public/source-hub.js';
import './public/source-profitchart.js';
import './public/cluster-search-math-v11.js';
const {scan}=globalThis.siClusterSearchMathV11;
const day='2026-12-29',ticker='SiH7',label='Диск · MOEX ISS Promo · '+day;
const tick=(ext={})=>({tradedate:day,tradetime:'10:00:00',secid:ticker,price:92200,quantity:1,buysell:'B',oi_delta:null,...ext});
const snap=(rows,l=label)=>({ticker,label:l,records:rows});
const go=(rows,o={},l=label)=>scan(snap(rows,l),{ticker,...o});
const r=(i,ext={})=>tick({source:'MOEX ISS',board:'RFUD',trade_session_date:day,offmarketdeal:0,recno:String(9000123456789000000n+BigInt(i)),tradeno:String(8200123456789000000n+BigInt(i)),openposition:100+i,...ext});
test('existing disk adapter -> actual hub qualitySnapshot shape: preserve OI evidence and coverage, never bridge a RECNO gap',()=>{
  const parsed=disk.feedOf({sessionId:day,sessionDate:day,ticker,total:30,coverage:'fragment',records:[r(5),r(6),r(10,{buysell:'?'})]},day,ticker);
  const normalized=globalThis.siFeedMath.makeRows(parsed.records,ticker).records;
  const row=scan({...parsed,records:normalized},{ticker}).rows[0];
  assert.deepEqual([row.count,row.volume,row.buy,row.sell,row.unknownVolume,row.delta,row.knownDelta,row.oiKnown,row.doi,row.knownDoi,row.imbalancePct],[3,3,2,0,1,null,2,1,null,1,null]);
  for(const opt of [{minAbsOi:1},{minAbsDelta:1},{minImbalancePct:1},{oiDirection:'up'},{deltaDirection:'up'},{minOiCoveragePct:34}])assert.equal(go(normalized,opt).totalMatches,0);
  assert.equal(go(normalized,{minOiCoveragePct:33,minVolume:3}).totalMatches,1);
});
test('zeros are measured values; no use of OI snapshots when delta is absent',()=>{
  const a=go([tick({quantity:2,oi_delta:0}),tick({quantity:2,buysell:'S',oi_delta:0}),tick({price:100,buysell:'?',openposition:0})],{sort:'absOi'}).rows;
  assert.deepEqual([a[0].price,a[0].doi,a[0].delta,a[0].imbalancePct,a[1].doi,a[1].delta,a[1].knownDoi],[92200,0,0,0,null,null,null]);
});
test('nanosecond replay edge inclusive, half-open M5 including midnight and minute filters',()=>{
  const rr=['10:04:59.999999999','10:05:00','10:05:00.000000001','23:59:59'].map(tradetime=>tick({tradetime}));
  const q=go(rr,{cutoff:day+' 10:05',sort:'time'});assert.deepEqual(q.rows.map(x=>[x.closeTime,x.count]),[[day+' 10:10',1],[day+' 10:05',1]]);
  assert.equal(go(rr,{cutoff:day+'T10:04:59.999999998'}).totalMatches,0);
  assert.deepEqual(go(rr,{timeFrom:'10:05',timeTo:'10:05'}).rows.map(x=>[x.count,x.closeTime]),[[2,day+' 10:10']]);
  assert.equal(go(rr,{timeFrom:'23:59'}).rows[0].closeTime,'2026-12-30 00:00');
});
test('exact decimal bins from origin zero, true execution anchor, price bounds applied before grouping',()=>{
  const rr=[10.151,10.155,10.19999999,10.2,0.3].map(price=>tick({price}));
  let q=go(rr,{priceStep:'0.05',sort:'price'}).rows;
  assert.deepEqual(q.map(x=>[x.price,x.priceEnd,x.anchorPrice,x.count]),[[0.3,0.35,0.3,1],[10.15,10.2,10.151,3],[10.2,10.25,10.2,1]]);
  q=go(rr,{priceStep:'0.05',priceFrom:10.155,priceTo:10.2,sort:'price'}).rows;assert.deepEqual(q.map(x=>x.anchorPrice),[10.155,10.2]);
  assert.equal(go(rr).totalMatches,5);
});
test('positive/negative signed direction, absolute filters, imbalance computed on the same price level',()=>{
  const rr=[tick({price:1,quantity:3,buysell:'S',oi_delta:-5}),tick({price:1,quantity:1,buysell:'B',oi_delta:1}),tick({price:2,quantity:6,oi_delta:10})];
  assert.equal(go(rr,{deltaDirection:'down',oiDirection:'down',minVolume:4,minAbsDelta:2,minAbsOi:4,minImbalancePct:50}).rows[0].price,1);
  assert.equal(go(rr,{deltaDirection:'down',minImbalancePct:50.1}).totalMatches,0);
  assert.deepEqual(go(rr,{sort:'absDelta'}).rows.map(x=>x.price),[2,1]);
});
test('foreign / missing ticker, source mixing and demo rejected; invalid or missing timestamps not guessed',()=>{
  for(const rows of [[tick({secid:'CRH7'})],[tick({secid:null})],[r(1),r(2,{source:'FINAM'})],[tick({source:'DEMO'})],[tick({tradetime:'10:99:00'})],[tick({tradedate:'2026-02-31'})],[tick({quantity:-10})],[r(1,{recno:9000000000000000000})]])assert.throws(()=>go(rows));
  for(const l of ['Finam + ISS · сверенный снимок','Локальный CSV · ДЕМО',''])assert.throws(()=>go([tick()],{},l));
  assert.throws(()=>go([tick()],{ticker:'CRH7'}));assert.throws(()=>scan(snap([tick()]),{}));
});
test('stable IDs deduplicate, conflicts fail closed, identical anonymous prints remain distinct',()=>{
  let a=go([r(2),r(2),r(4)]);assert.deepEqual([a.duplicates,a.eligibleTicks,a.rows[0].volume],[1,2,2]);
  assert.throws(()=>go([r(2),r(2,{quantity:9})]));assert.throws(()=>go([r(2),r(3,{tradeno:r(2).tradeno})]));
  a=go([tick(),tick()]);assert.deepEqual([a.duplicates,a.eligibleTicks],[0,2]);
});
test('reported exchange session never inferred from civil day; two independent range filters',()=>{
  const other='2026-12-30',rr=[r(1,{trade_session_date:other}),r(5),r(9,{tradedate:other,trade_session_date:other}),r(11,{trade_session_date:null})];
  assert.equal(go(rr,{sessionDate:other,dateFrom:day,dateTo:day}).eligibleTicks,1);
  assert.equal(go(rr,{sessionDate:other}).eligibleTicks,2);assert.equal(go(rr,{dateFrom:other}).eligibleTicks,1);
});
test('callback before ranking and clipping; totals independent of limit, deterministic ties',()=>{
  const rr=Array.from({length:12},(_,i)=>tick({price:12-i}));const o={acceptRow:g=>g.price%2===0,compareRows:(a,b)=>b.price-a.price,limit:2};
  const q=go(rr,o);assert.deepEqual([q.totalMatches,q.limited,q.rows.map(x=>x.price)],[6,true,[12,10]]);
  assert.deepEqual(go(rr,{limit:2}).rows.map(x=>x.price),[1,2]);
  assert.deepEqual(go(rr,{minVolume:100}).rows,[]);
});
test('guard bad filters and oversized fragments, including nonfinite inputs',()=>{
  for(const o of [{limit:1.5},{limit:1001},{priceStep:-1},{minVolume:' '},{minAbsOi:NaN},{sort:'other'},{oiDirection:'DOWN'},{minOiCoveragePct:101},{dateFrom:'2026-02-30'},{timeFrom:'13:01',timeTo:'01:00'},{cutoff:'2026-11-29T10:01:00Z'},{acceptRow:'yes'}])assert.throws(()=>go([tick()],o));
  assert.throws(()=>go(Array(150001).fill(tick())));
});
test('separate between-observation estimate explicitly selected; parent row never overwritten; no look-ahead',()=>{
  const rr=[r(1,{price:1,tradetime:'10:01:00'}),r(5,{price:2,tradetime:'10:01:01'}),r(6,{price:2,tradetime:'10:01:02',openposition:98}),r(10,{price:2,tradetime:'10:01:03',openposition:100})];
  let g=go(rr,{oiMode:'between',sort:'absOi'}).rows[0];
  assert.deepEqual([g.price,g.knownEstimatedDoi,g.estimatedDoi,g.estimatedOiKnown,g.knownDoi,g.doi],[2,-1,-1,3,null,null]);
  assert.equal(go(rr,{minAbsOi:1}).totalMatches,0);assert.equal(go(rr,{oiMode:'between',minAbsOi:1}).totalMatches,1);
  g=go(rr,{priceFrom:2,cutoff:day+' 10:01:02',oiMode:'between'}).rows[0];assert.deepEqual([g.estimatedDoi,g.knownEstimatedDoi,g.estimatedOiKnown,g.count],[null,-7,1,2]);
  assert.equal(go(rr,{oiMode:'between',priceFrom:2,minAbsOi:1}).totalMatches,0);
  assert.equal(go(rr,{oiMode:'between',allowPartialEstimate:true,priceFrom:2,minAbsOi:1,oiDirection:'down'}).totalMatches,1);
  assert.throws(()=>go(rr,{oiMode:'between'},'Локальный CSV'));
});
test('all data-quality boundaries stop estimation; disordered / ineligible ticks sever both adjacent bridges',()=>{
  const opts={oiMode:'between'};for(const changed of [{gap_before:true},{gap_before:'?'},{board:'other'},{offmarketdeal:null},{openposition:-1},{trade_session_date:'2026-12-30'},{capture_mode:'other'},{provider_access:'other'},{tradetime:'09:59:59'}]){
    assert.equal(go([r(1),r(3,changed)],opts).rows.every(x=>x.estimatedOiKnown===0),true);
  }
  assert.equal(go([r(1),r(7,{board:'OTHER'}),r(9)],opts).rows[0].estimatedOiKnown,0);
  assert.equal(go([r(10),r(7),r(15)],opts).rows[0].estimatedOiKnown,0);
});
test('default scan never promotes an estimated delta, even when supplied as a number; old CSV snapshots ambiguous',()=>{
  for(const [fixture,l] of [[tick({oi_delta:0,oi_delta_estimated:true}),label],[tick({oi_delta:4}),'Тик-архив · Локальный CSV'],[tick({oi_delta:4}),'Тик-архив · ProfitChart'],[tick({oi_delta:4,oi_delta_kind:'estimated'}),label]]){
    assert.equal(go([fixture],{},l).rows[0].doi,null);
  }
});
test('real CSV importer protects explicit vs continuity-derived vs old flattened tick-vault values',()=>{
  const run=(header,lines,confirm)=>{const f=csv.header(header);return csv.parseRows(lines,f,f.map,ticker,'msk',confirm).records.map(x=>({...x,secid:ticker}));};
  const f='timestamp,symbol,series,family,tick_size,price,quantity,side,oi,trade_id,gap_before,source';
  const lines=[day+' 10:00:01,SiH7,H7,Si,1,90000,1,B,20,1,false,FINAM',day+' 10:00:02,SiH7,H7,Si,1,90000,1,S,22,2,false,FINAM'];
  let rr=run(f,lines,true);assert.equal(rr[1].oi_delta,2);assert.equal(rr[1].oi_delta_kind,'estimated');assert.equal(rr[0].source,'FINAM');
  assert.equal(go(rr,{},'Локальный CSV').rows[0].oiKnown,0);
  rr=run(f+',oi_delta',lines.map(l=>l+',0'),false);assert.equal(go(rr,{},'Локальный CSV').rows[0].doi,0);
  rr=run(f, [lines[0],lines[1].replace('FINAM','OTHER')],true);assert.throws(()=>go(rr,{},'Локальный CSV'));
  rr=run('tradedate;tradetime;secid;price;quantity;buysell;openposition;oi_delta;recno;tradeno;passive_group;trade_session_date;source;gap_before',
    [day+';10:00:01;SiH7;20;1;B;100;2;1;1;;'+day+';FINAM;false']);assert.equal(rr[0].oi_delta_kind,'unverified');assert.equal(go(rr,{},'Локальный CSV').rows[0].doi,null);
});
test('real ProfitChart reader tags continuity-derived deltas, no recno invented',async()=>{
  const b=Buffer.alloc(100);for(let i=0;i<2;i++){const o=50*i;b.writeInt32LE(1100000000+i,o);b.writeDoubleLE(90000,o+4);b.writeInt32LE(1,o+12);b.writeInt8(1,o+16);b.writeInt32LE(50+i,o+17);}
  const archive=new File([gzipSync(b)],'2026.12.29.zip');
  const q=await globalThis.SiProfitArchive.loadFiles([archive],{start:'10:00',end:'10:00',offsetMin:180,continuous:true});
  assert.equal(q.records[1].oi_delta_kind,'estimated');assert.equal(q.records[1].oi_delta_estimated,true);
  assert.equal(go(globalThis.siFeedMath.makeRows(q.records,ticker).records,{},'ProfitChart · '+ticker).rows[0].oiKnown,0);
});
test('150,000-row cap is processed without slicing or mutating input',()=>{
  const rr=Array.from({length:150000},(_,i)=>tick({price:15+(i%50)/100,quantity:2}));
  const q=go(rr,{priceStep:0.05,limit:3,minVolume:1});assert.equal(q.eligibleTicks,150000);assert.equal(q.totalMatches,10);assert.equal(q.rows[0].volume,30000);assert.equal(q.rows.length,3);assert.equal(rr[0].price,15);
});

