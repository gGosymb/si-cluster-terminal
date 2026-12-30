// Read-only production-module integration. Only in-memory records, no market access.
import test from 'node:test';
import assert from 'node:assert/strict';
import {gzipSync} from 'node:zlib';
import './public/upgrade-cluster.js';
import './public/cluster-lab.js';
import './public/cluster-search-math-v11.js';
import './public/footprint-pro.js';
import './public/source-hub.js';
import './public/source-profitchart.js';
import vault from './public/tick-vault.js';
import csv from './public/source-localcsv.js';
const ticker='SiH7',day='2026-12-29';
const row=(s,d,more={})=>({tradedate:day,tradetime:'10:00:0'+s,price:81000,quantity:8,buysell:'B',secid:ticker,oi_delta:d,...more});
const {prepare}=globalThis.SiClusterMath,lab=globalThis.siClusterLabMath,foot=globalThis.SiFootprintMath,search=globalThis.siClusterSearchMathV11,hub=globalThis.siFeedMath;
function consume(rows,label){
 const m=hub.makeRows(rows,ticker,new Map(),label),raw=m.records,normal=prepare(raw,{sourceLabel:label});
 return {m,raw,normal,profile:lab.profile(normal),foot:foot.barsOf(normal)[0],cell:search.scan({ticker,label,records:raw},{ticker}).rows[0]};
}
test('real ProfitChart reader: estimates survive archive/CSV as estimates, never as confirmed per-print changes',async()=>{
 const b=Buffer.alloc(100);for(let i=0;i<2;i++){let p=50*i;b.writeInt32LE(1100000000+i,p);b.writeDoubleLE(81000,p+4);b.writeInt32LE(8,p+12);b.writeInt8(1,p+16);b.writeInt32LE(50+4*i,p+17);}
 const {records}=await globalThis.SiProfitArchive.loadFiles([new File([gzipSync(b)],'2026.12.29.zip')],{start:'10:00',end:'10:00',offsetMin:180,continuous:true});
 const label='ProfitChart', a=consume(records,label);assert.equal(a.raw[1].oi_delta,4);assert.equal(a.normal[1].dEst,4);assert.equal(a.normal[1].dKind,'estimated');
 assert.deepEqual([a.m.known,[...a.m.meta.values()][0].d,a.profile.total.k,lab.net(a.profile.total),a.profile.total.importedEst,a.foot.k,a.foot.oi,a.cell.oiKnown,a.cell.knownDoi],[0,null,0,null,1,0,null,0,null]);
 assert.match(lab.csvOf(a.profile),/confirmed";"none/);assert.match(lab.csvOf(a.profile),/import_estimates_excluded/);
 const parts=vault.prepare({records,ticker,label},'b',1), archived=vault.asFeed(parts);
 assert.equal(archived.records[1].oi_delta_kind,'estimated');assert.equal(parts[0].meta.deltaKnown,0);
 const [h,...lines]=vault.csvOf(archived.records).trim().split(/\r?\n/),fmt=csv.header(h);const back=csv.parseRows(lines,fmt,fmt.map,ticker,'msk',false).records;
 const r=consume(back,'Локальный CSV'); assert.equal(r.normal[1].dEst,4);assert.equal(r.profile.total.k,0);assert.equal(r.cell.oiKnown,0);
});
test('explicit imported zero stays distinct from a missing, estimated, or disputed delta and survives CSV',()=>{
 const rows=[row(1,0,{oi_delta_kind:'explicit'}),row(2,-3,{oi_delta_kind:'explicit'}),row(3,10,{oi_delta_estimated:true}),row(4,8,{oi_delta_kind:'unverified'}),row(5,99,{oi_delta_kind:'explicit',gap_before:true}),row(6,null)];
 for(const data of [rows,vault.asFeed(vault.prepare({records:rows,ticker,label:'Локальный CSV'},'b',1)).records]){const a=consume(data,'Локальный CSV');assert.deepEqual([a.profile.total.k,a.profile.total.minus,a.foot.k,a.cell.oiKnown,a.cell.knownDoi,a.cell.doi,a.m.known],[2,3,2,2,-3,null,2]);assert.equal(a.normal[0].d,0);}
 const encoded=vault.csvOf(vault.prepare({records:rows,ticker,label:'Локальный CSV'},'b',1)[0].records);
 const [h,...l]=encoded.trim().split(/\r?\n/), f=csv.header(h),back=csv.parseRows(l,f,f.map,ticker,'msk',false).records;
 const a=consume(back,'Локальный CSV');assert.deepEqual([a.profile.total.k,a.profile.total.minus,a.profile.total.importedEst,a.normal[0].d],[2,3,1,0]);
});
test('native adjacent ordinary ISS records retain strict delta; a jump or declared gap is unknown',()=>{
 const raw=[0,1,5,6].map((n,i)=>row(i,null,{source:'MOEX ISS',board:'RFUD',trade_session_date:day,offmarketdeal:0,recno:String(100+n),openposition:100+i,gap_before:i===3}));
 const label='ISS Promo · опрос', strict=hub.deriveISSDelta(raw,ticker),a=consume(strict,label);
 assert.deepEqual(a.normal.map(x=>[x.d,x.dKind]),[[null,'unknown'],[1,'strict_derived'],[null,'unknown'],[null,'unknown']]);
 assert.deepEqual([a.profile.total.strict,a.profile.total.k,a.foot.oi,a.cell.oiKnown,a.cell.knownDoi,a.m.known],[1,1,1,1,1,1]);
 assert.equal(prepare(raw.map(x=>({...x,trade_session_date:null})),{venue:true,continuous:true}).filter(x=>x.d!=null).length,0);
 const strictBackup=vault.prepare({records:strict,ticker,label},'b',1),feed=vault.asFeed(strictBackup);
 assert.equal(consume(feed.records,feed.label).profile.total.strict,1);
});
test('legacy untyped snapshots and flattened old CSV cannot become observed in profile, scanner or Footprint',()=>{
 const old=[row(1,9)];for(const label of ['Тик-архив · Локальный CSV','Тик-архив · ProfitChart','Тик-архив · MOEX ISS']){
 const a=consume(old,label);assert.deepEqual([a.normal[0].d,a.normal[0].dKind,a.profile.total.k,a.foot.k,a.cell.oiKnown,a.m.known],[null,'unknown',0,0,0,0]);}
});
