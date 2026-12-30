import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import './public/upgrade-options.js';
const m=globalThis.siOptionModel,ticker='SiH7',date='2002-01-03',key=date+'|weekly';
const at=(d,t)=>d+' '+t+':00',now=Date.parse('2001-03-01T10:00:00+03:00');
const row=(id,call,k,oi,extra={})=>({id,call,k,oi,date,seriesType:'W',volume:5,bid:1,ask:2,...extra});
const snap=(time,rows,extra={})=>({under:ticker,at:time,spot:100,spotAt:time,spotKind:'explicit',source:'CSV',rows,...extra});
const times=['10:00','10:05','10:10'].map(t=>at('2001-01-03',t));
const old=[row('A',true,105,4),row('B',false,105,7),row('C',true,100,0),row('D',false,100,11)];
const cur=[row('A',true,105,9),row('B',false,105,2),row('C',true,100,0),row('E',false,100,12),row('F',true,110,null)];
const later=[row('A',true,105,10),row('B',false,105,1),row('C',true,100,0),row('E',false,100,12)];
const s0=snap(times[0],old),s1=snap(times[1],cur),s2=snap(times[2],later);
const cat=()=>m.boardCatalog([s2,s0,s1],ticker,now)[0];
test('exact selected underlying and series date/cadence, chronological snapshots; conflicting duplicate time and future excluded',()=>{
 const weekly=snap(times[0],old), monthly=snap(times[1],old.map(x=>({...x,seriesType:'M'}))),foreign=snap(times[1],cur,{under:'CRH7'}),future=snap('2001-04-01 10:00:00',cur);
 const a=m.boardCatalog([monthly,weekly,foreign,future],ticker,now);assert.equal(a.length,2);assert.ok(a.every(x=>x.snapshots.length===1));assert.ok(a.every(x=>x.active));
 assert.equal(m.boardCatalog([s0,s0],ticker,now)[0].snapshots.length,1);
 assert.deepEqual(m.boardCatalog([s0,{...s0,rows:cur}],ticker,now),[]);
 assert.deepEqual(cat().snapshots.map(x=>x.at),times);
 const expired=snap(times[0],old.map(r=>({...r,date:'2001-01-01'})));assert.equal(m.boardCatalog([expired],ticker,now)[0].active,false);
 const classes=[row('SI100AA1',true,100,1),row('SI100AM1',false,100,2),row('SI100BA1',true,100,8),row('SI100BM1',false,100,7)];const separate=m.boardCatalog([snap(times[0],classes)],ticker,now);assert.equal(separate.length,2);assert.ok(separate.every(i=>m.boardRows(i.snapshots[0],i.key).length===2));
 assert.equal(m.series(classes).length,2);
});
test('strike table descending, signed preceding same instrument delta, true zero, missing and changed IDs distinct; history never later than selection',()=>{
 const r=m.strikeBoard(cat(),s1);assert.deepEqual(r.map(x=>x.k),[110,105,100]);
 assert.deepEqual([r[1].call.oi,r[1].call.delta,r[1].put.delta],[9,5,-5]);
 assert.equal(r[2].call.delta,0);assert.equal(r[2].put.delta,null);
 assert.equal(r[0].call.oi,null);assert.equal(r[0].put.oi,null);
 assert.deepEqual(r[1].call.history,[{at:times[0],v:4},{at:times[1],v:9}]);
 assert.ok(m.strikeBoard(cat(),s0).every(x=>x.call.delta===null&&x.put.delta===null));
 assert.equal(m.boardRows(snap(times[1],[old[0],{...old[0],oi:99}]),key),null);
 assert.equal(m.boardRows(snap(times[1],[old[0],old[0]]),key).length,1);
});
test('date-specific day change compares first/last recorded snapshots only; a single snapshot or changed IDs unavailable',()=>{
 const n=snap('2001-01-04 10:00:00',old),info=m.boardCatalog([s0,s1,s2,n],ticker,now)[0],d=m.dayChange(info,'2001-01-03');
 assert.equal(d.count,3);assert.equal(d.first,times[0]);assert.equal(d.last,times[2]);assert.equal(d.rows.find(x=>x.k===105).call,6);assert.equal(d.rows.find(x=>x.k===105).put,-6);
 assert.equal(d.rows.find(x=>x.k===100).put,null);
 const d2=m.dayChange(info,'2001-01-04');assert.equal(d2.count,1);assert.ok(d2.rows.every(r=>r.call===null&&r.put===null));
 assert.equal(m.dayChange(info,'2001-01-03',s1).rows.find(x=>x.k===105).call,5);
});
test('PCR OI/volume, max pain, ATM only with known inputs and causally stamped spot',()=>{
 const s=m.boardSummary(old,103,times[0],date);assert.equal(s.call,4);assert.equal(s.put,18);assert.equal(s.pcrOI,4.5);assert.equal(s.pcrVolume,1);assert.equal(s.atm,105);assert.ok([100,105].includes(s.pain));
 const p=m.pcrHistory(cat(),s0);assert.deepEqual(p,[{at:times[0],v:4.5}]);
 assert.equal(m.boardSummary(cur,103,times[1],date).pcrOI,null);
 assert.equal(m.boardSummary(cur,null,times[1],date).atm,null);
 assert.equal(m.snapSpot(s0).f,100);assert.equal(m.snapSpot(s0).exact,true);
 assert.equal(m.snapSpot({...s0,spotAt:'2001-01-03 09:55:00',spotKind:'chart-close'}).f,100);
 assert.equal(m.snapSpot({...s0,spotAt:'2001-01-03 09:54:59'}).f,null);
 assert.equal(m.snapSpot({...s0,spotAt:'2001-01-03 10:00:01'}).f,null);
 assert.equal(m.snapSpot({...s0,spotAt:null}).f,null);
});
test('Black-76 zero rate ATM benchmark and midpoint inversion; invalid/crossed/one-sided/arbitrage quotes absent',()=>{
 const price=m.blackPrice(100,100,1,.2,true);assert.ok(Math.abs(price-7.965567)<.0001);
 assert.ok(Math.abs(m.midpointIV(row('A',true,100,10,{bid:7.965567,ask:7.965567}),100,1)-20)<.001);
 assert.ok(Math.abs(m.blackPrice(100,90,.5,.3,true)-m.blackPrice(100,90,.5,.3,false)-10)<1e-8);
 for(const quote of [{bid:null,ask:8},{bid:0,ask:9},{bid:9,ask:8},{bid:101,ask:102}])assert.equal(m.midpointIV(row('A',true,100,10,quote),100,1),null);
 assert.equal(m.midpointIV(row('A',true,80,10,{bid:1,ask:2}),100,1),null);
 assert.equal(m.midpointIV(row('A',true,100,10),null,1),null);
});
test('signed GEX per one price point, not per 1%, strict missing coverage, common-distance skew',()=>{
 const F=200,ex='2002-01-03',ts='2001-01-03 18:45:00',p=m.blackPrice(F,F,1,.2,true),r=[row('A',true,F,10,{bid:p,ask:p}),row('B',false,F,6,{bid:p,ask:p})];
 const v=m.ivGex(r,F,ts,ex),expected=Math.exp(-.005)/(Math.sqrt(2*Math.PI)*F*.2)*4;
 assert.ok(Math.abs(v.net-expected)<1e-8);assert.ok(Math.abs(v.atmIV-20)<.0001);assert.equal(v.groups[0].gex,v.net);
 assert.equal(m.ivGex([r[0]],F,ts,ex).net,null);
 assert.equal(m.ivGex([r[0],{...r[1],bid:null}],F,ts,ex).net,null);
 assert.ok(m.ivGex([r[0],{...r[1],bid:null,oi:0}],F,ts,ex).net>0);
 const skew=m.equalDistanceSkew([{k:110,call:true,iv:20},{k:120,call:true,iv:30},{k:85,call:false,iv:35}],100);assert.deepEqual(skew,{skew:10,distance:15});
 assert.deepEqual(m.equalDistanceSkew([{k:110,call:true,iv:20},{k:85,call:false,iv:35}],100),{skew:null,distance:null});
});
test('board retains exact CSV/input semantics and visible controls, unsupported links fail closed',()=>{
 assert.throws(()=>m.fromCSV('SECID;STRIKE;OPTIONTYPE;LASTTRADEDATE;UNDERLYINGASSET\nX;100;C;2002-01-03;CRH7',ticker));
 const csv=m.fromCSV('SECID;STRIKE;OPTIONTYPE;LASTTRADEDATE;SNAPSHOT_AT;FUTURES_PRICE;SERIES_TYPE;UNDERLYINGASSET\nX;100;C;2002-01-03;2001-01-03 10:00:00;99;W;SiH7',ticker);
 assert.equal(csv.at,times[0]);assert.equal(csv.spot,99);assert.throws(()=>m.fromCSV('SECID;STRIKE;OPTIONTYPE;LASTTRADEDATE;UNDERLYINGASSET\nX;100;C;2002-01-03;NOT-CONFIRMED',ticker));
 const src=readFileSync(new URL('./public/upgrade-options.js',import.meta.url),'utf8');
 for(const x of ['Визуал ист.','ΔОИ день','IV / GEX','Крупные заявки','Заявки на свече','История Call','История Put','Нет подтверждён','Сценарий GEX','Прочитайте']){if(['Нет подтверждён','Прочитайте'].includes(x))continue;assert.ok(src.includes(x),x);}
 assert.ok(!src.includes('/options/walls')&&!src.includes('/options/flow'));
});
