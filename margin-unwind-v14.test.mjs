import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import vm from 'node:vm';
const file=k=>readFileSync(new URL('public/'+k,import.meta.url));
const ticker='SiH7',D='2026-04-01',src='tradestats-moex';
const text=['gtc-flow-data-v13.js','gtc-flow-v13.js','margin-unwind-v14.js'].map(x=>file(x).toString());
function context(k=ticker){
  const c=vm.createContext({Response,DecompressionStream,siLocalFeed:{getState:()=>({ticker:k,kind:'archive'})},
    fetch:async(path)=>{assert.match(path,/^\/data\/v13-flow-Si[HZ][67]\.bin$/);return new Response(file(path.slice(1)))}});
  for(const s of text)vm.runInContext(s,c);return c;
}
const c=context(),api=c.siMarginUnwindV14;
const ts=(d,i)=>d+' '+new Date(Date.parse(d+'T09:00:00Z')+i*300000).toISOString().slice(11,16);
function row(i,opts={}){
  const d=opts.tradeDate??D,t=ts(d,i);
  return {ticker,t,tradeDate:d,sessionDate:d,session:1,publishedAt:t+':08.000000001',sourceId:src,oiBasis:'exchange-reported',
    o:100,h:102,l:99,c:101,tick:1,oi:1000,v:100,b:55,s:45,n:10,nb:5,ns:5,gapBefore:false,...opts};
}
const calc=(a,o={})=>api.compute(a,{ticker,...o}),last=(a,o)=>calc(a,o).at(-1);
function days(len=13,end={}){
  return Array.from({length:len},(_,i)=>{
    const tradeDate='2026-04-'+String(i+1).padStart(2,'0');
    return [row(0,{tradeDate}),row(1,{tradeDate,oi:1000+(i%5)-2,c:101+i%4,h:105,
      ...(i===len-1?{oi:920,v:300,b:40,s:260,o:100,c:80,l:79,...end}:{})})];
  }).flat();
}
test('M01 is a source-unit interval with price of second observation; 0 differs from null and not an execution count',()=>{
  const vals=calc([row(0),row(1,{oi:994}),row(2,{oi:994}),row(3,{oi:null}),row(4,{oi:980}),row(5,{oi:986})]);
  assert.deepEqual(Array.from(vals,v=>v.deltaOi),[null,-6,0,null,null,6]);
  assert.deepEqual(Array.from(vals,v=>v.reduction),[null,6,0,null,null,0]);const a=vals[1];
  assert.equal(a.intervalStart,ts(D,0));assert.equal(a.intervalEnd,ts(D,1));assert.equal(a.price,101);
  assert.equal(a.oiKind,'interval_estimate');assert.equal(a.unit,'source_oi');assert.equal(a.previousOi,1000);assert.equal(a.candidate,null);
  assert.equal(a.retrospective,true);assert.equal(a.sessionVerified,true);assert.ok(a.coverage.oiPair);
});
test('M01 boundaries, unknown basis, non-contract index, missing publication, roll and other instrument cannot be bridged',()=>{
  const a=row(0);
  for(const b of [row(2),row(1,{sourceId:'tradestats-archive'}),row(1,{gapBefore:true}),row(1,{gapBefore:'?' }),row(1,{gapBefore:null}),row(1,{isRoll:'?'}),
      row(1,{is_roll:true}),row(1,{gap_before:true}),row(1,{sourceId:'futoi'}),row(1,{oiBasis:'family'}),
      row(1,{oi:-1}),row(1,{session:2}),row(1,{sessionDate:null}),row(1,{secid:'SiZ6'}),row(1,{publishedAt:null}),
      row(1,{publishedAt:ts(D,0)}),row(1,{tradeDate:'2026-04-02'})]){
    assert.equal(last([a,b]).deltaOi,null,JSON.stringify(b));
  }
  assert.equal(last([row(0,{publishedAt:ts(D,1)+':08.000000002'}),row(1)]).deltaOi,null);
  const x=last([row(0,{session:null,sessionDate:null}),row(1,{session:null,sessionDate:null,oi:980})]);
  assert.equal(x.deltaOi,-20);assert.equal(x.flowStatus,'clock_only');assert.equal(x.sessionVerified,false);
  assert.equal(last([row(0),row(1)],{asOf:ts(D,1)+':08.000000000'}).deltaOi,null);
  assert.equal(last([row(0),row(1)],{asOf:ts(D,1)+':08.000000001'}).deltaOi,0);
  assert.deepEqual(Array.from(calc([row(0,{ticker:'CRH7'})])),[]);
});
test('M02 gates both sides by signed aggressive flow, range and matched historical support; no threshold substitution',()=>{
  const a=last(days());assert.equal(a.candidate,'long_pressure');assert.equal(a.bodyN,12);assert.equal(a.zOiN,12);assert.equal(a.rvolN,12);
  assert.equal(a.bodyQ90,4);assert.equal(a.bodyTicks,20);assert.equal(a.rvol,3);assert.ok(a.zOi<=-2);
  assert.equal(last(days(13,{o:100,c:120,h:121,l:99,b:260,s:40})).candidate,'short_pressure');
  for(const obj of [{c:100},{c:98},{v:299,b:40,s:259},{s:40,b:260},{oi:1000}]){
    assert.equal(last(days(13,obj)).candidate,'none',JSON.stringify(obj));
  }
  for(const obj of [{b:null},{b:41},{nb:0},{tick:null},{c:80.1},{oi:null}]){
    assert.equal(last(days(13,obj)).candidate,null,JSON.stringify(obj));
  }
  const clock=days().map(r=>({...r,session:null,sessionDate:null}));
  assert.equal(last(clock).candidate,'long_pressure');assert.equal(last(clock).flowStatus,'clock_only');
  assert.equal(last(days(12)).candidate,null);
  const foreign=days();foreign[2].session=2;foreign[3].session=2;
  assert.equal(last(foreign).bodyN,11);assert.equal(last(foreign).candidate,null);
});
test('strictly previous 20 observed dates; missing slots use a date; price increment changes do not pool',()=>{
  const a=days(25);
  for(let k=1;k<a.length-2;k+=2)a[k]={...a[k],c:k<9?180:102,h:190};
  let x=last(a);assert.equal(x.bodyN,20);assert.equal(x.bodyQ90,2);
  const holes=a.filter((_,i)=>!(i>=9&&i<=25&&i%2===1));
  assert.equal(last(holes).coverage.observedDays,20);assert.equal(last(holes).bodyN,11);assert.equal(last(holes).candidate,null);
  const changed=days();changed[1].tick=.5;assert.equal(last(changed).bodyN,11);assert.equal(last(changed).candidate,null);
});
test('publication causality, prefix invariance, no pooling publications from the future and known revisions',()=>{
  const a=days(),v=calc(a);
  const pre=calc(a.slice(0,20));assert.deepEqual(v.slice(0,20),pre);
  const delayed=a.map((r,j)=>j===1?{...r,publishedAt:a.at(-1).publishedAt.replace('001','002')}:r);
  assert.equal(last(delayed).bodyN,11);assert.equal(last(delayed).candidate,null);
  const after=a[1].publishedAt.replace('001','002');
  const conflict=[...a.slice(0,2),{...a[1],publishedAt:after,c:101.0,h:120},...a.slice(2)];
  assert.equal(last(conflict).bodyN,11);assert.equal(last(conflict).candidate,null);
  const future=[...a.slice(0,2),{...a[1],publishedAt:'2026-06-01T10:00:00+03:00',c:102},...a.slice(2)];
  assert.equal(last(future).bodyN,12);
});
test('rolling diagnostic is optional and needs 48 prior adjacent observed bar returns, never replaces seasonal M02',()=>{
  const a=Array.from({length:50},(_,i)=>row(i,{oi:1000+i%5}));a[49]=row(49,{oi:870,v:420,b:20,s:400,c:80,l:79});
  const x=last(a,{rolling:true});assert.equal(x.candidate,null);assert.equal(x.rolling.n,48);assert.equal(x.rolling.candidate,'long_pressure');
  assert.equal(last(a).rolling,null);assert.equal(calc(a,{rolling:true})[48].rolling.candidate,null);
  a[33]={...a[33],gapBefore:true};assert.equal(last(a,{rolling:true}).rolling.candidate,null);
  assert.equal(last(a,{rolling:true}).rolling.n,15);
});
test('FUTOI only separate exact family context public by the flow decision; cannot classify a forced event',()=>{
  const a=days(),r=a.at(-1),q={t:r.t,family:'Si',secid:ticker,session:r.session,tradeSessionDate:r.sessionDate,
    seq:2,sourceId:'research',publishedAt:r.t+':07', input:{family:'Si',exactPair:true,previous:[8,5,4,7,2,2,2,2],current:[6,5,4,5,2,1,1,2]}};
  const run=x=>last(a,{futoiRows:[x]});
  const base=last(a),yes=run(q);assert.ok(yes.futoiContext);assert.equal(yes.candidate,base.candidate);
  assert.deepEqual(Array.from(yes.futoiContext.positionChanges),[-2,0,0,-2]);assert.equal(yes.futoiContext.scope,'family_m5_only');
  for(const patch of [{family:'CR'},{secid:'CRH7'},{session:2},{tradeSessionDate:'2026-05-01'},{publishedAt:r.t+':08.000000002'},
      {publishedAt:null},{t:a[0].t},{sourceId:'archive'},{input:{...q.input,exactPair:false}}]){
    assert.equal(run({...q,...patch}).futoiContext,null,JSON.stringify(patch));
  }
});
const trade=(i,o={})=>({secid:ticker,source:'MOEX ISS',board:'RFUD',tradedate:D,tradetime:'09:00:0'+i,
  trade_session_date:D,offmarketdeal:0,recno:String(9007199254740991000n+BigInt(i*2)),tradeno:String(1000-i),
  price:100+i,quantity:1,openposition:1000-i*4,oi_delta:-55,...o});
const tape=(rs,params={})=>api.ticks({ticker,label:'ISS Promo · опрос',records:rs},{ticker,...params});
test('ISS never promotes hub-computed deltas to observed print; report second-price intervals only; clip before making pairs',()=>{
  const a=[trade(0),trade(1),trade(2),trade(3,{gap_before:true}),trade(4)];
  const x=tape(a);assert.deepEqual(Array.from(x,v=>v.deltaOi),[null,-4,-4,null,-4]);assert.equal(x[1].intervalStart,D+' 09:00:00');
  assert.equal(x[1].oiKind,'interval_estimate');assert.equal(x[1].priceAttribution,'second_observation_only');assert.equal(x[1].candidate,null);
  assert.deepEqual(Array.from(tape(a,{from:D+' 09:00:01',to:D+' 09:00:02'}),v=>v.deltaOi),[null,-4]);
  for(const p of [{offmarketdeal:null},{offmarketdeal:1},{trade_session_date:null},{gap_before:'?'},{board:'FUT'},{openposition:null},{recno:42}]){
    assert.deepEqual(Array.from(tape([a[0],{...a[1],...p},a[2]]),v=>v.deltaOi),[null,null,null]);
  }
  assert.equal(tape(a,{asOf:D+' 10:00:00'}).length,0);
  assert.deepEqual(Array.from(tape([a[0],{...a[1],provider_access:'public'},a[2]]),v=>v.deltaOi),[null,null,null]);
});
test('explicit CSV source print vs estimated or unknown deltas; no synthetic points from archive bars or missing metadata',()=>{
  const r=trade(1,{source:'CSV_PROVIDER_1',oi_delta_kind:'explicit',oi_delta:-2});
  const go=(s,o={})=>api.ticks({ticker,label:s,records:[{...r,...o}]},{ticker})[0];
  const hit=go('CSV · файл');assert.equal(hit.deltaOi,-2);assert.equal(hit.oiKind,'source_explicit_tick');assert.equal(hit.priceAttribution,'source_print');
  for(const p of [{oi_delta_kind:'unverified'},{oi_delta_kind:'estimated'},{oi_delta_kind:null},{oi_delta_estimated:true},{gap_before:true}])assert.equal(go('CSV · файл',p).deltaOi,null);
  assert.equal(go('ProfitChart'),undefined);assert.equal(go('CSV · DEMO'),undefined);
});
