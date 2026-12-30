/* Independent v13 acceptance across assets served by the real loopback terminal.
   All sample market inputs are synthetic. No broker, exchange, recorder, or disk writes. */
import assert from 'node:assert/strict';
import {before,after,test} from 'node:test';
import {createContext,runInContext} from 'node:vm';
import {createTerminalServer} from './server.mjs';
const forbidden=[];const reject=async url=>{forbidden.push(String(url));throw Error('Offline QA');};
let srv,base,assets,ctx,compute,score;
const D='2026-04-02', near=(a,b)=>assert.ok(Number.isFinite(a)&&Math.abs(a-b)<1e-8,`${a} ≠ ${b}`), js=x=>JSON.parse(JSON.stringify(x));
function row(i,opts={}){
 const t=new Date(Date.UTC(2026,3,2,10,5+i*5)).toISOString().slice(0,16).replace('T',' ');
 return {ticker:'SiH7',sourceId:'tradestats',t,tradeDate:t.slice(0,10),sessionDate:t.slice(0,10),session:1,publishedAt:t+':12',gapBefore:false,tick:1,o:99,h:103,l:98,c:99,v:100,b:60,s:40,nb:3,ns:2,n:5,oi:101,...opts};
}
const ex=(d={})=>({family:'Si',signalDate:D,exactPair:true,current:[65,39,37,63,10,9,10,10],previous:[60,40,40,60,10,9,10,10],...d});
before(async()=>{
 srv=await createTerminalServer({upstreamFetch:reject,recorderFetch:reject});
 await new Promise((ok,fail)=>srv.once('error',fail).listen(0,'127.0.0.1',ok));base=`http://127.0.0.1:${srv.address().port}/`;
 const req=async n=>{const r=await fetch(base+n);assert.equal(r.status,200,n);return r.text();};
 const entry=await req('');assets=[...entry.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map(m=>m[1]);
 ctx=createContext({fetch:reject});for(const name of ['gtc-flow-v13.js','gtc-position-v13.js']){assert.ok(assets.includes(name),`${name} in terminal`);runInContext(await req(name),ctx,{filename:name});}
 compute=(xs,opt={})=>ctx.siGtcFlowV13.compute(xs,opt);score=(x,opt={})=>ctx.siGtcPositionV13.score(x,opt);
});
after(async()=>{if(srv){srv.closeAllConnections();await new Promise(r=>srv.close(r));}assert.deepEqual(forbidden,[]);});
test('Native terminal / publishes old and new modules (no dead static asset)',async()=>{
 for(const a of ['gtc-data-v12.js','gtc-math-v12.js','indicators-v10.js','gtc-flow-data-v13.js','gtc-ui-v13.js']){assert.ok(assets.includes(a),a);let r=await fetch(base+a);assert.equal(r.status,200,a);assert.match(r.headers.get('content-type'),/javascript/);await r.arrayBuffer();}
});
test('F01/F02 signed volumes, signed counts, true zero and missing side cannot be confused',()=>{
 const f=compute([row(0)])[0];assert.equal(f.delta,20);near(f.imbVol,.2);near(f.imbTrades,.2);near(f.avgBuy,20);near(f.avgSell,20);near(f.asym,0);
 const z=compute([row(0,{b:50,s:50,nb:1,ns:1,n:2})])[0];near(z.imbVol,0);near(z.imbTrades,0);
 const m=compute([row(0,{b:null,s:null})])[0];assert.equal(m.delta,null);assert.equal(m.imbVol,null);assert.equal(m.asym,null);
 const one=compute([row(0,{b:100,s:0,nb:5,ns:0})])[0];assert.equal(one.avgSell,null);assert.equal(one.asym,null);near(one.imbVol,1);
});
test('F05 observer distinguishes all quadrants, known neutral and no evidence',()=>{
 const cases=[[100,102,'up_up'],[98,102,'down_up'],[100,100,'up_down'],[98,100,'down_down'],[99,102,'neutral'],[100,101,'neutral'],[100,null,null]];
 for(const [c,oi,state] of cases)assert.equal(compute([row(0),row(1,{c,oi})])[1].oiPriceState,state,`${c} ${oi}`);
});
test('Consecutive calculations cannot bridge an omitted M5, source, ticker, date, session, or explicit gap; no future rewrite',()=>{
 const first=row(0), last=row(1,{v:130,b:80,s:50,c:100,oi:108});
 let valid=compute([first,last]);near(valid[1].cvd,50);assert.equal(valid[1].oiPriceState,'up_up');
 for(const bad of [{...last,t:row(2).t,publishedAt:row(2).publishedAt},{...last,sourceId:'other'},{...last,ticker:'CRH7'},{...last,session:2},{...last,gapBefore:true}]){const rr=compute([first,bad]).at(-1);assert.equal(rr.oiPriceState,null);assert.notEqual(rr.cvd,50);}
 const ys=Array.from({length:55},(_,i)=>row(i,{b:60+i,s:40,v:100+i,c:99+i%3,oi:500+i})); const pref=js(compute(ys.slice(0,43)));const ext=js(compute(ys));assert.deepEqual(ext.slice(0,43),pref);
 const mod=ys.map((r,i)=>i<43?r:{...r,b:20960000,v:20960040,c:102});assert.deepEqual(js(compute(mod)).slice(0,43),pref);
});
test('F14 must have a user-selected, matching and already active anchor; a wick touching the level is not a rejection',()=>{
 const anchor={ticker:'SiH7',price:100,t:D+' 10:00'},fl=(o={},a=anchor)=>compute([row(0,o)],{anchor:a,tick:1})[0].rejection;
 assert.equal(fl(),'upper');assert.equal(fl({h:100}),'none');assert.equal(fl({o:101,c:101,l:97,h:102}),'lower');
 assert.ok(!['upper','lower'].includes(fl({},null)));assert.ok(!['upper','lower'].includes(fl({},{...anchor,ticker:'CRH7'})));assert.ok(!['upper','lower'].includes(fl({},{...anchor,t:D+' 10:01'})));
});
test('F08 30-M5 regression: synthetic 2 ticks per 100 contracts and R²=1; hole clears rolling evidence',()=>{
 let c=100;const xs=Array.from({length:40},(_,i)=>{const x=i%3-1,p=c;c+=2*x;return row(i,{b:100+x*50,s:100-x*50,v:200,c,o:p,h:Math.max(c,p)+1,l:Math.min(c,p)-1});});
 const r=compute(xs).at(-1);near(r.lambda,2);near(r.lambdaR2,1);assert.equal(compute(xs.filter((_,i)=>i!==22)).at(-1).lambda,null);
 const flat=xs.map(p=>({...p,b:100,s:100}));assert.equal(compute(flat).at(-1).lambda,null);
});
test('G01/G03 exact conservation; G04 independently enumerates every possible integer coupling',()=>{
 const q=score(ex());assert.deepEqual([q.C,q.N,q.R],[2,6,2]);assert.deepEqual(js(q.dQ),[5,-1,-3,3]);assert.deepEqual([q.xMin,q.xMax,q.count],[2,39,38]);
 for(let j=0;j<4;j++)near(q.E[j]+q.I[j],q.dQ[j]);
 for(let O=1;O<=10;O++)for(let fl=0;fl<=O;fl++)for(let fs=0;fs<=O;fs++){
  const cells=[];for(let a=0;a<=O;a++)for(let b=0;b<=O-a;b++)for(let c=0;c<=O-a-b;c++){let d=O-a-b-c;if(a+b===fl&&a+c===fs&&c+d===O-fl&&b+d===O-fs)cells.push(a);}
  const p=[fl,fs,O-fl,O-fs];const s=score({current:[...p,...p.map(x=>+!!x)]});assert.deepEqual([s.xMin,s.xMax,s.count],[Math.min(...cells),Math.max(...cells),cells.length]);
 }
});
test('G01/G03/G04 invalid family snapshots, missing pair, wrong unit and zero-count bounds',()=>{
 for(const cur of [[65,-39,37,63,10,9,10,10],[65,39,37,64,10,9,10,10],[65.1,39,37,63.1,10,9,10,10]]){const s=score(ex({current:cur}));assert.equal(s.C,null);assert.equal(s.xMin,null);}
 const s=score(ex({exactPair:false}));assert.equal(s.C,null);assert.equal(s.E[0],null);assert.equal(s.xMax,39);
 const hi=score(ex({current:[65,39,37,63,0,9,10,10]}));assert.equal(hi.hhiMin[0],null);assert.equal(hi.E[0],null);
 const z=score({current:Array(8).fill(0)});assert.equal(z.count,1);assert.equal(z.relativeWidth,null);
});
test('G02 stays uncalibrated without a user model',()=>{const x=score(ex());assert.equal(x.largeFlag[0],null);assert.equal(x.largeThreshold[0],null);});

test('Nanosecond visibility cutoff; a lagging previous M5 cannot leak into its earlier-published successor',()=>{
 const one=row(0,{publishedAt:D+' 10:05:12.000000001'});
 assert.equal(compute([one],{asOf:D+' 10:05:12.000000000'})[0].delta,null);
 assert.equal(compute([one],{asOf:D+' 10:05:12.000000001'})[0].delta,20);
 const seq=[row(0,{publishedAt:D+' 10:12:00'}),row(1,{c:100,oi:110})];assert.equal(compute(seq).at(-1).oiPriceState,null);assert.equal(compute(seq).at(-1).cvd,20);
});
test('F03/F04/F06 same-phase pre-bar sample median/SD, no level-z momentum substitute; seasonal ≠ rolling',()=>{
 const days=[];
 for(let k=0;k<13;k++){
  const day='2026-04-'+String(k+1).padStart(2,'0');
  for(let i=0;i<2;i++){const t=day+' 10:'+(i===0?'05':'10');let oi=i===0?1000:k===12?950:1000+5*(k%4);const v=i===0?100:k===12?400:100+k;
   days.push(row(i,{t,tradeDate:day,sessionDate:day,publishedAt:t+':12',v,b:v-40,oi}));}
 }
 const d=compute(days).at(-1);near(d.rvol,400/105.5);assert.equal(d.rvolN,12);assert.equal(d.rollingRvol,null);assert.equal(d.oiVolumeState,'oi_cut_spike');assert.equal(d.momentum,'cut');const past=Array.from({length:12},(_,i)=>.005*(i%4)),mu=past.reduce((s,v)=>s+v,0)/12;near(d.zOi,(-.05-mu)/Math.sqrt(past.reduce((s,v)=>s+(v-mu)**2,0)/11));
 const sect=compute(days.map((b,i)=>i===1?{...b,session:2}:b)).at(-1);assert.equal(sect.rvolN,11);assert.equal(sect.rvol,null);assert.equal(sect.zOi,null);
 const flat=compute(days.map(b=>({...b,oi:1000}))).at(-1);assert.equal(flat.zOi,null);assert.equal(flat.oiPriceState,'neutral');
});
test('FO collector evidence: lagging duplicate is invisible until cutoff; contradicted, wrong ticker, and copied rows cannot certify flow',async()=>{
 const ctx=createContext({siLocalFeed:{getState:()=>({ticker:'SiH7',kind:'moex'})}});
 for(const n of ['source-moex.js','gtc-flow-data-v13.js'])runInContext(await(await fetch(base+n)).text(),ctx);
 const time=D+' 10:05',r={secid:'SiH7',trade_session_date:D,tradedate:D,tradetime:'10:05:00',systime:time+':12',sess_id:3,pr_open:99,pr_high:103,pr_low:98,pr_close:99,vol:100,vol_b:60,vol_s:40,trades_b:3,trades_s:2,trades:5,oi_close:3705};
 const pack=async stats=>(await ctx.MoexSourceMath.collect('SiH7',D,D,'',async kind=>kind==='stats'?stats:[],()=>[[time,99,103,98,99,100,60,40,null,3705]])).rows;
 const a=ctx.siGtcFlowDataV13,rows=await pack([r,{...r,trades_b:4,trades_s:1,systime:time+':13'}]);const out=(ch=rows,now=time+':12',raw=rows)=>a.project('SiH7',ch,{frame:5,raw,now});
 assert.equal(out().length,1);assert.equal(out()[0].nb,3);assert.equal(out(rows,time+':11.999999999').length,0);assert.equal(out(rows,time+':13').length,0);
 const cloned=rows.map(r=>Array.from(r));assert.equal(out(cloned,time+':12',cloned).length,0);assert.equal(out(rows.map(p=>[p[0],...p.slice(1,4),100,...p.slice(5)])).length,0);
 const bad=await pack([{...r,vol_s:42}]);assert.equal(out(bad,time+':12',bad).length,0);await assert.rejects(pack([{...r,secid:'CRH7'}]),/не подтвердил контракт/i);
});

test('F07/F09 independently computed rolling return scale and 6/30 volatility windows; no intensity over a gap',()=>{
 const days=[];for(let j=0;j<13;j++){const date='2026-04-'+String(j+1).padStart(2,'0');for(let i=0;i<42;i++){
  const t=date+' '+row(i).t.slice(11),v=j===12&&i===41?200:100,c=100+i%7;days.push(row(i,{t,tradeDate:date,sessionDate:date,publishedAt:t+':10',o:c,h:c+1,l:c-1,c,v,b:v*.35,s:v*.65,nb:2,ns:3}));}}
 const q=compute(days).at(-1), prices=days.slice(-42).map(r=>r.c),r=prices.slice(1).map((v,i)=>10000*Math.log(v/prices[i]));const med=xs=>{let s=xs.slice().sort((a,b)=>a-b);return (s[(s.length-1)>>1]+s[s.length>>1])/2;};
 const sigma=Array.from({length:r.length-5},(_,i)=>Math.sqrt(r.slice(i,i+6).reduce((a,v)=>a+v*v,0)/6));
 near(q.rvol,2);const scale=Math.max(med(r.slice(-31,-1).map(Math.abs)),10000*Math.log1p(1/prices.at(-2)));near(q.absorption,.3*2/(1+Math.abs(r.at(-1))/scale));assert.equal(q.absorptionDirection,-1);assert.equal(q.responseAgreement,-1);
 near(q.stress,.3*2*sigma.at(-1)/med(sigma.slice(-31,-1)));near(q.stressSigned,-q.stress);
 const hole=compute(days.filter((_,i)=>i!==days.length-12)).at(-1);assert.equal(hole.absorption,null);assert.equal(hole.stress,null);
});
test('G04 HHI lower/upper are tight: enumerate all positive integer position partitions of small holders',()=>{
 function sums(q,n){if(n===1)return [q*q];const a=[];for(let h=1;h<=q-n+1;h++)for(const p of sums(q-h,n-1))a.push(h*h+p);return a;}
 for(let q=1;q<=10;q++)for(let n=1;n<=q;n++){
  const bounds=score({current:[q,q,q,q,n,n,n,n]}),actual=sums(q,n);near(bounds.hhiMin[0],Math.min(...actual)/(q*q));near(bounds.hhiMax[0],Math.max(...actual)/(q*q));
 }
});
