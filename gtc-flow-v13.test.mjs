import test from 'node:test';
import assert from 'node:assert/strict';
import './public/gtc-flow-v13.js';

const {compute}=globalThis.siGtcFlowV13;
const close=(d,i)=>d+' '+new Date(Date.UTC(2026,0,1,9,0)+300000*i).toISOString().slice(11,16);
const date=d=>new Date(Date.UTC(2026,5,d)).toISOString().slice(0,10);
function bar(i,o={},d=date(1)){
  const t=close(d,i);
  return {t,ticker:'SiH7',tradeDate:d,sessionDate:d,session:1,publishedAt:t+':12',o:99,h:103,l:98,c:99,
    v:100,b:60,s:40,n:5,nb:3,ns:2,oi:100+i,tick:1,sourceId:'tradestats',gapBefore:false,...o};
}
const series=(n,fn=()=>({}),d=date(1))=>Array.from({length:n},(_,i)=>bar(i,fn(i),d));
function near(x,y,eps=1e-10){assert.equal(typeof x,'number');assert.ok(Math.abs(x-y)<eps*Math.max(1,Math.abs(y)),x+' ≠ '+y);}
function verifyStatus(row){assert.equal(row.publicationProven,true);assert.equal(row.flowStatus,'session_verified');}

test('F01/F02 · signed flow, averages, coverage, zero versus absent, no mutation',()=>{
  const a=Object.freeze(bar(0)),x=compute([a])[0];verifyStatus(x);
  assert.deepEqual([x.delta,x.imbVol,x.imbTrades,x.avgBuy,x.avgSell,x.asym,x.cvd,x.coverageComplete],[20,.2,.2,20,20,0,20,true]);
  const check=patch=>compute([bar(0,patch)])[0];
  assert.equal(check({b:50,s:50}).imbVol,0);
  assert.equal(check({nb:1,ns:4}).asym,Math.log(6));
  const no=check({nb:0,n:2});assert.equal(no.avgBuy,null);assert.equal(no.avgSell,20);assert.equal(no.asym,null);
  const z=check({v:0,b:0,s:0,n:0,nb:0,ns:0});assert.equal(z.delta,0);assert.equal(z.imbVol,null);assert.equal(z.imbTrades,null);
  for(const s of [null,NaN,'40',-1]){const x=check({s});assert.equal(x.imbVol,null);assert.equal(x.delta,null);assert.equal(x.avgBuy,20);}
  const v=check({v:120});assert.equal(v.volumeCheck,false);assert.equal(v.delta,null);assert.equal(v.imbTrades,.2);
  const n=check({n:12});assert.equal(n.tradeCountCheck,false);assert.equal(n.imbTrades,null);assert.equal(n.delta,20);
  assert.equal(check({n:null,v:null}).coverageComplete,false);
  assert.equal(Object.hasOwn(a,'delta'),false);
});
test('F03/F04 · reference uses prior 20 observed dates, minimum 12, no future input or missing-slot backfill',()=>{
  let a=[];
  for(let d=1;d<=23;d++)a.push(bar(0,{v:d*10,oi:1000},date(d)),bar(1,{v:d*10,oi:1000+d},date(d)));
  const x=compute(a);
  assert.equal(x[22].rvol,null);near(x[24].rvol,130/65);
  near(x.at(-1).rvol,230/125);assert.equal(x.at(-1).rvolN,20);
  // Current return=.023, previous returns=.003..022; sample (not population) sigma.
  const ranges=Array.from({length:20},(_,i)=>(i+3)/1000),mu=ranges.reduce((a,b)=>a+b)/20;
  const sample=Math.sqrt(ranges.reduce((s,v)=>s+(v-mu)**2,0)/19);
  near(x.at(-1).zOi,(.023-mu)/sample);assert.equal(x.at(-1).zOiN,20);
  const without=a.filter(r=>!(r.tradeDate===date(21)&&r.t.endsWith('09:05')));
  assert.equal(compute(without).at(-1).rvolN,19);
  assert.deepEqual(compute(a.slice(0,26)),x.slice(0,26));
  const late=a.map(r=>r.tradeDate===date(18)?{...r,publishedAt:date(30)+' 18:02:30'}:r);
  assert.equal(compute(late).at(-1).rvolN,19);
  // Same time, wrong phase or source is not comparable; zero seasonal base is NA.
  assert.equal(compute([...a.slice(0,-1),{...a.at(-1),session:2}]).at(-1).rvol,null);
  assert.equal(compute([...a.slice(0,-1),{...a.at(-1),sourceId:'other'}]).at(-1).rvol,null);
  assert.equal(compute(a.map(r=>({...r,v:0,oi:1000}))).at(-1).zOi,null);
  assert.equal(compute(a.map(r=>({...r,v:0}))).at(-1).rvol,null);
});
test('F03 rolling48 and F04 zLevel are strictly trailing, min 12, missing break',()=>{
  const a=series(74,i=>({v:i+1,oi:i+1})),x=compute(a);
  assert.equal(x[11].rollingRvol,null);assert.equal(x[11].zLevel,null);
  near(x[12].rollingRvol,13/6.5);near(x[72].rollingRvol,73/48.5);
  assert.equal(x[73].zLevelN,72);near(x[73].zLevel,(74-37.5)/Math.sqrt(72*73/12));
  assert.equal(compute([...a.slice(0,50),{...a[50],v:null},...a.slice(51)])[51].rollingRvol,null);
  assert.equal(compute(a.map(r=>({...r,oi:1}))).at(-1).zLevel,null);
});
test('F05/F06 · four price x OI states, separate OI x volume, neutral vs null, streak',()=>{
  const calc=(price,oi)=>compute([bar(0,{c:100}),bar(1,{c:price,oi})])[1];
  for(const [p,o,state] of [[101,101,'up_up'],[99,101,'down_up'],[101,99,'up_down'],[99,99,'down_down'],[100,101,'neutral'],[101,100,'neutral'],[null,99,null]])
    assert.equal(calc(p,o).oiPriceState,state);
  assert.equal(calc(101,101).oiVolumeState,'oi_up_vol_flat_down');
  assert.equal(calc(101,99).oiVolumeState,null); // RVOL not yet known
  assert.equal(calc(101,101).momentum,null);
  const streak=compute(series(5,i=>({v:i===4?100:100+i})));
  assert.equal(streak[4].oiStreak,4);assert.equal(streak[4].streakMark,true);
  const a=[];
  for(let d=1;d<=13;d++)a.push(bar(0,{oi:1000},date(d)),bar(1,{oi:d===13?1600:1000+d,v:d===13?350:100},date(d)));
  const build=compute(a).at(-1);assert.equal(build.oiVolumeState,'oi_up_vol_up');assert.equal(build.momentum,'build');
  const cut=compute([...a.slice(0,-1),{...a.at(-1),oi:500}]).at(-1);assert.equal(cut.oiVolumeState,'oi_cut_spike');assert.equal(cut.momentum,'cut');
});
test('F07/F08/F09 · numeric examples, current+past regression, stress and absorption',()=>{
  const input=[];
  // Alternating signed X of +/-1 maps to +/-2 ticks, one trade per side of flow.
  for(let d=1;d<=13;d++)
    input.push(...series(45,i=>{const buy=i%2===1,c=buy?102:100;
      return {v:100,b:buy?100:0,s:buy?0:100,nb:buy?1:0,ns:buy?0:1,n:1,c,h:103};},date(d)));
  const a=compute(input),x=a.at(-1),j=12*45;
  assert.equal(a[j+29].lambda,null);near(a[j+30].lambda,2);near(x.lambda,2);near(x.lambdaR2,1);near(x.lambdaSE,0);
  assert.equal(a[j+30].absorption,null);near(x.absorption,.5);assert.equal(x.absorptionDirection,-1);assert.equal(x.responseAgreement,1);
  assert.equal(a[j+35].stress,null);near(x.stress,1);near(x.stressSigned,-1);
  // One-day diagnostic does not fill or replace the seasonal formulas.
  const roll=compute(input.slice(-45)).at(-1);assert.equal(roll.rvol,null);
  assert.equal(roll.stress,null);assert.equal(roll.absorption,null);assert.equal(roll.stressSigned,null);
  near(roll.absorptionRolling,.5);near(roll.stressRolling,1);near(roll.stressSignedRolling,-1);
  const constX=input.map(r=>({...r,b:60,s:40,n:2,nb:1,ns:1}));assert.equal(compute(constX).at(-1).lambda,null);
  const constY=compute(input.slice(-45).map(r=>({...r,c:100}))).at(-1);assert.equal(constY.lambda,0);assert.equal(constY.lambdaR2,null);
  const gap=input.map((r,i)=>i===input.length-15?{...r,gapBefore:true}:r);
  const g=compute(gap).at(-1);assert.equal(g.lambda,null);assert.equal(g.stress,null);assert.equal(g.absorption,null);
  const absentV=input.slice(-45).map(r=>({...r,v:null}));assert.equal(compute(absentV).at(-1).lambda,null);
});
test('F14 · anchor +1 tick, wick strictly >1.2 body; no intrabar hindsight, no implicit anchor/tick',()=>{
  const d=date(1),a=series(3),anchor={ticker:'SiH7',price:100,t:close(d,0)};
  const x=compute(a,{anchor});
  assert.equal(x[0].rejection,null);assert.equal(x[1].rejection,'upper');assert.equal(x[1].anchorPrice,100);
  const check=(patch,anc=anchor)=>compute([bar(1,patch)],{anchor:anc})[0].rejection;
  assert.equal(check({h:100}),'none');assert.equal(check({o:101,c:101,l:97,h:103}),'lower');
  assert.equal(check({o:100,c:95,h:106,l:90}),'none'); // upper wick == 1.2 body
  assert.equal(check({}, {...anchor,t:d+' 09:01'}),null);
  assert.equal(check({}, {...anchor,t:d+'T06:00:00Z'}),'upper');
  assert.equal(check({}, {...anchor,ticker:'CRH7'}),null);assert.equal(check({},null),null);
  const raw={o:9.99,c:9.99,h:10.03,l:9.98,tick:.01};
  assert.equal(check(raw,{...anchor,price:10.001}),'upper');
  assert.equal(compute([bar(1,{tick:.01})],{anchor:{...anchor,price:1.005}})[0].anchorPrice,1.01);
  assert.equal(check({tick:0}),null);assert.equal(check({l:101}),null);
});
test('Sequential windows, source, phase, session date, clock-only status and missing-value CVD break',()=>{
  const a=series(5),b=compute(a);
  assert.equal(b.at(-1).cvd,100);
  for(const patch of [{sourceId:'B'},{sessionDate:date(2)},{session:2},{gapBefore:true}]){
    const x=compute([...a.slice(0,4),{...a[4],...patch}]).at(-1);
    assert.equal(x.deltaOi,null);assert.equal(x.oiPriceState,null);assert.equal(x.cvd,20);
  }
  const clock=compute(a.map(r=>({...r,session:null,sessionDate:null,sourceId:'tradestats-archive'})));
  assert.equal(clock.at(-1).flowStatus,'clock_only');assert.equal(clock.at(-1).seasonBasis,'clock_slot');assert.equal(clock.at(-1).deltaOi,1);
  assert.equal(compute([bar(0),bar(1,{s:null}),bar(2)])[2].cvd,20);
  assert.equal(compute([bar(0),bar(2)])[1].oiPriceState,null);
  assert.equal(compute([bar(0),bar(1,{oi:null}),bar(2)])[2].oiPriceState,null);
  assert.equal(compute([bar(0),bar(0,{ticker:'CRH7'}),bar(1)])[2].cvd,40);
});
test('Exact publication time and global asOf, invalid and future inputs fail closed',()=>{
  const d=date(1),a=series(4);a[1].publishedAt=d+' 09:10:12.000000001';a[2].publishedAt=d+' 09:10:12';
  const x=compute(a);
  assert.equal(x[1].flowStatus,'retrospective');
  assert.equal(x[2].deltaOi,null);assert.equal(x[2].cvd,20);
  const cap=compute(a,{asOf:d+'T06:10:12Z'});assert.equal(cap[1].delta,null);assert.equal(cap[2].delta,20);assert.equal(cap[3].delta,null);
  const no=compute(a,{asOf:'not a date'});assert.ok(no.every(r=>r.flowStatus==='missing'));
  for(const t of ['nonsense',d+' 08:59:59',d+' 09:00:05+14:59',null]){
    const x=compute([bar(0,{publishedAt:t})])[0];assert.equal(x.flowStatus,'missing');assert.equal(x.rejection,null);assert.equal(x.delta,null);
  }
  const revised=[a[0],{...a[0],c:999,publishedAt:d+' 12:00:00'},bar(1)];
  assert.deepEqual(compute(revised)[2],compute([a[0],bar(1)])[1]); // no retrospective invalidation
});
test('Duplicate messages do not double count; ambiguous rows break continuity when known',()=>{
  const a=bar(0),b=bar(1);
  const dup=compute([a,{...a},b]);assert.equal(dup[1].delta,null);assert.equal(dup[2].cvd,40);
  const clash=compute([a,{...a,oi:102},b]);assert.equal(clash[2].deltaOi,null);
  assert.deepEqual(compute(null),[]);assert.equal(compute([null])[0].imbVol,null);
});
