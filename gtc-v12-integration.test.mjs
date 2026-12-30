/* Acceptance across the actual loopback server, published application scripts, MOEX
   snapshot parser, provenance adapter and research math. Fully synthetic observations. */
import assert from 'node:assert/strict';
import test from 'node:test';
import {createContext,runInContext} from 'node:vm';
import {createTerminalServer} from './server.mjs';

const date='2026-12-29', ticker='SiH7', now=Date.parse(date+'T20:00:00+03:00');
// Balanced long and short OI. Participants and prices deliberately change independently.
const vectors=[[100,50,200,250,10,10,20,25],[120,60,180,240,12,10,15,12],[144,66,156,234,12,11,13,13]];
const times=['10:05','10:10','10:15'];
function raw(fam,vs=vectors){return vs.flatMap((v,i)=>['FIZ','YUR'].map((clgroup,k)=>({ticker:fam,clgroup,tradedate:date,trade_session_date:date,tradetime:times[i]+':00',systime:`${date} ${times[i]}:00`,sess_id:5,seqnum:140+i,pos_long:v[2*k],pos_short:-v[2*k+1],pos_long_num:v[4+2*k],pos_short_num:v[5+2*k]})));}
const rows=times.map((t,i)=>({t:date+' '+t,o:101+i,h:110+i,l:100+i,p:104+i,v:4000+i,buy:3000+i,sell:1000,f:Array(8).fill(98765)}));
const near=(x,y)=>assert.ok(Number.isFinite(x)&&Math.abs(x-y)<1e-10,`Expected ${x} ≈ ${y}`);
const g=(l,s,n,m)=>100*((l-s)/(l+s)-(n-m)/(n+m));

test('v12 actual HTTP bundle: raw FUTOI → timestamped exact pair → chart score, without price/tick attribution',async t=>{
  const attempted=[];
  const forbid=async(...args)=>{attempted.push(String(args[0]));throw Error('Network disabled for QA')};
  const srv=await createTerminalServer({upstreamFetch:forbid,recorderFetch:forbid});
  await new Promise((ok,fail)=>srv.once('error',fail).listen(0,'127.0.0.1',ok));
  t.after(()=>new Promise(r=>{srv.closeAllConnections();srv.close(r)}));
  const base='http://127.0.0.1:'+srv.address().port;
  const get=async path=>{const r=await fetch(base+'/'+path);assert.equal(r.status,200,path);return r.text()};
  const html=await get(''), assets=[...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map(m=>m[1]);
  const sandbox=createContext({fetch:forbid});
  for(const name of ['source-futoi-layer.js','source-moex.js','futoi-context-v11.js','gtc-math-v12.js','gtc-data-v12.js']){
    assert.ok(assets.includes(name),`${name} loaded in terminal entry point`);runInContext(await get(name),sandbox,{filename:name});
  }
  const parse=(fam,tk,pack)=>[...sandbox.siFutoiMath.snapshotMap(pack,tk,date,date,now).packets.values()].map(q=>({...q,sourceId:'cache'}));
  const observed=parse('Si',ticker,raw('Si'));
  const build=(tk=ticker,observations=observed,bs=rows,extra={})=>sandbox.siGtcDataV12.build(tk,observations,bs,{frame:5,feed:{ticker:tk,kind:'local'},now,...extra});
  const score=x=>sandbox.siGtcMathV12.score(x.input);
  const p=build(),last=p.at(-1),q=score(last);
  assert.equal(p.length,3);assert.equal(last.t,rows[2].t);assert.equal(last.input.family,'Si');
  assert.deepEqual(Array.from(last.input.current),vectors[2]);assert.equal(last.input.exactPair,true);assert.equal(last.input.exactTriple,true);
  near(q.avgFizLong,12);near(q.avgYurShort,18);
  near(q.gtcFiz,g(144,66,12,11)-g(120,60,12,10));near(q.gtcYur,g(156,234,13,13)-g(180,240,15,12));
  assert.equal(last.input.priceReturnBps,null,'a tick fragment cannot certify a full five-minute close-to-close return');
  assert.equal(q.divergence,null);assert.equal(q.anomaly,null);assert.equal(q.transition,null);
  const edited=rows.map(({t},i)=>({t,p:1+i,h:1e6,o:2,l:0,v:1,buy:1,sell:0,f:[1,1,1,1,1,1,1,1]}));
  const byPrice=score(build(ticker,observed,edited).at(-1));assert.deepEqual(byPrice,q,'family context not split by tick price or substituted with chart F/U fields');
  const gap=build(ticker,[observed[0],observed[2]]).at(-1);assert.equal(gap.input.exactPair,false);assert.equal(score(gap).gtcFiz,null);near(score(gap).avgFizLong,12);
  const sessionBreak=build(ticker,[...observed.slice(0,2),{...observed[2],session:6}]).at(-1);assert.equal(sessionBreak.input.exactPair,false);
  const empty=build(ticker,[]).at(-1);assert.equal(empty.input.current,null);assert.equal(score(empty).avgFizLong,null);
  const late=raw('Si').map(r=>r.tradetime==='10:15:00'?{...r,systime:date+' 10:15:00.000000001'}:r);
  const replay=build(ticker,parse('Si',ticker,late),rows,{replay:true}).at(-1);assert.equal(replay.input.current,null,'cannot use publication 1 nanosecond after replay close');
  const future=build(ticker,observed,rows,{now:Date.parse(date+'T10:14:59+03:00')}).at(-1);assert.equal(future.input.current,null,'cannot see next bar prior to publication');
  const m15=build(ticker,observed,rows,{frame:15}).at(-1);assert.equal(m15.input.current,null);
  const cr=build('CRH7',parse('CR','CRH7',raw('CR'))).at(-1);near(score(cr).avgFizLong,12);assert.equal(score(cr).anomaly,null);assert.equal(score(cr).transition,null);
  const wrongFamily=build('CRH7',observed).at(-1);assert.equal(wrongFamily.input.current,null,'no cross-family substitution');
  // Positive read-only path: preserve provenance while the browser source collector
  // turns raw exchange fields into chart rows, then match real OHLCV evidence.
  const publisher=async (late=false)=>{
    const stats=rows.map((b,i)=>({secid:ticker,tradedate:date,trade_session_date:date,tradetime:times[i]+':00',systime:b.t+':00'+(late&&i===2?'.000000001':''),pr_open:b.o,pr_high:b.h,pr_low:b.l,pr_close:b.p,vol:b.v}));
    const normalized=(ss)=>ss.map((r,i)=>[date+' '+times[i],r.pr_open,r.pr_high,r.pr_low,r.pr_close,r.vol,0,r.vol,300,300,...vectors[i]]);
    const market=await sandbox.MoexSourceMath.collect(ticker,date,date,'',async kind=>kind==='stats'?stats:raw('Si'),normalized);
    return {raw:market.rows,observed:sandbox.siFutoiContextV11.chartObservations(ticker,market.rows,'moex')};
  };
  const source=await publisher(),moex={raw:source.raw,feed:{ticker,kind:'moex'}};
  const m=build(ticker,source.observed,rows,moex).at(-1);
  const ret=(106/105-1)*10000,flow=-600, volume=4002, v=10000*volume/300, shr=v/(10+v),z=Math.asinh(ret);
  near(m.input.priceReturnBps,ret);assert.equal(m.input.volume,volume);assert.equal(m.pricePublishedAt,rows[2].t+':00');
  near(score(m).divergence,-Math.sqrt(ret/(1+ret)*600/601));
  assert.equal(score(m).anomaly,null,'a real calibration is not shipped');
  const ls=await publisher(true),lp=build(ticker,ls.observed,rows,{...moex,raw:ls.raw,replay:true}).at(-1);
  assert.equal(lp.input.priceReturnBps,null,'TradeStats arriving 1 ns late cannot be used at historical close');
  assert.equal(score(lp).anomaly,null);near(score(lp).avgFizLong,12);
  assert.deepEqual(attempted,[],'analytics did not request trading, market or recorder endpoints');
});
