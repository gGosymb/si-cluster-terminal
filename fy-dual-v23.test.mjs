import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
const require=createRequire(import.meta.url);
require('./public/gtc-data-v12.js');
const gt=globalThis.siGtcDataV12,fy=require('./public/fy-dual-v23.js');
const day='2000-01-03',t=day+' 10:05',ticker='SiH7';
const packet=(time,seq,values,publishedAt=day+' '+time+':00')=>({family:'Si',closeTime:day+' '+time,tradeDate:day,tradeSessionDate:day,session:11,seq,values,publishedAt,sourceId:'cache'});
const prev=[60,40,40,60,null,null,null,null],curr=[65,42,38,61,null,null,null,null];
const input=()=>[packet('10:00',20,prev.slice()),packet('10:05',21,curr.slice())];
const build=(obs=input(),o={})=>gt.build(ticker,obs,[{t}],{positionsOnly:true,frame:5,now:day+' 10:15',...o})[0];
test('all four signed changes independent of holder counts and of strict GTC research',()=>{
 const p=build(),x=fy.point(p,t);assert.equal(x.quality,'verified');assert.deepEqual(x.values,[5,2,-2,1]);
 assert.equal(x.tradingDay,day);assert.equal(x.previousPublishedAt,day+' 10:00:00');assert.equal(x.publishedAt,day+' 10:05:00');
 assert.equal(build(input(),{positionsOnly:false}).input.exactPair,false);
 assert.equal(fy.point(build(input(),{replay:{cutoff:t}}),t,{replay:true}).available,true);
 const detail=fy.detail(x);assert.match(detail,/ФИЗ · лонг \+5/);assert.match(detail,/ЮР · лонг −2/);assert.match(detail,/семейства/);
});
test('short values are sizes, observed zero versus missing; invalid date and imbalance are rejected',()=>{
 const s=input();s[0].values[1]=-40;s[0].values[3]=-60;s[1].values[1]=-42;s[1].values[3]=-61;assert.equal(fy.point(build(s),t).values[1],2);
 const same=input();same[1].values=same[0].values.slice();assert.deepEqual(fy.point(build(same),t).values,[0,0,0,0]);assert.match(fy.detail(fy.point(build(same),t)),/лонг 0/);
 const missing=fy.point(build(input().slice(1)),t);assert.deepEqual(missing.values,[null,null,null,null]);assert.match(fy.detail(missing),/а не 0/);
 const bad=input();bad[1].values[1]++;assert.equal(fy.point(build(bad),t).available,false);
 const wrong='2000-02-31 10:05';assert.equal(fy.point({...build(),t:wrong},wrong).available,false);
});
test('strict adjacency, family, sessions, conflicting packets and exact publication cutoff',()=>{
 for(const edit of [a=>a[0].seq=18,a=>a[0].session=10,a=>a[0].tradeSessionDate='2000-01-04',a=>a[0].sourceId='moex',a=>a[0].family='CR',a=>a.push({...a[0],seq:17}),a=>a[0].closeTime=day+' 09:55']){const a=input();edit(a);assert.equal(fy.point(build(a),t).available,false);}
 const late=input();late[1].publishedAt=t+':00.000000001';assert.equal(fy.point(build(late,{now:t}),t).available,false);
 const p=fy.point(build(late),t);assert.equal(p.available,true);assert.equal(p.asOfClose,false);
 assert.equal(fy.point(build(late,{replay:{cutoff:day+' 10:10'}}),t,{replay:true}).available,false);
 const undated=input();for(const a of undated)delete a.tradeSessionDate;
 const ret=fy.point(build(undated),t);assert.equal(ret.quality,'retrospective');assert.equal(ret.tradingDay,null);assert.match(fy.detail(ret),/не подтверждена/);
 assert.equal(fy.point(build(undated,{replay:{cutoff:t}}),t,{replay:true}).available,false);
 assert.equal(fy.point(build(undated,{positionsOnly:false}),t).available,false);
});
test('legacy archive only retrospective; demo and higher timeframe do not masquerade as real M5',()=>{
 const obs=input().map(o=>({...o,sourceId:'archive',publishedAt:null,tradeSessionDate:null,session:null,seq:null}));
 assert.equal(fy.point(build(obs),t).quality,'archive');assert.equal(fy.point(build(obs,{replay:{cutoff:t}}),t,{replay:true}).available,false);
 const p=fy.point({...build(obs),demo:true},t);assert.equal(p.quality,'demo');assert.match(fy.detail(p),/ДЕМО/);
 assert.equal(fy.frame(ticker,[{t}],0,1,15,false,[]).points[0].available,false);
});
test('chart geometry preserves price space; both groups share scale and render signed sides at shared centers',()=>{
 for(const size of [100,150,240,480,1000]){const g=fy.geometry(size);assert.ok(g.priceBottom>=Math.min(86,size));assert.ok(g.bottom>=g.priceBottom);if(g.ready)assert.equal(g.lanes[0].bottom,g.lanes[1].top);}
 const g=fy.geometry(560),p=fy.point(build(),t);assert.equal(fy.scale([p]),5);
 const events=[],c={fillStyle:'',strokeStyle:'',globalAlpha:1,beginPath(){},rect(){},clip(){},save(){},restore(){},setLineDash(){},moveTo(){},lineTo(){},stroke(){},fillText(){},fillRect(x,y,w,h){events.push({x,y,w,h,color:this.fillStyle,shape:'fill'});},strokeRect(x,y,w,h){events.push({x,y,w,h,color:this.strokeStyle,shape:'outline'});}};
 fy.paint(c,{points:[p],frame:5,scale:5},{width:120,step:60,g});const h=events.filter(e=>[fy.colors.UP,fy.colors.DOWN].includes(e.color));assert.equal(h.length,4);
 assert.equal(h[0].color,fy.colors.DOWN);assert.equal(h[0].shape,'fill');assert.ok(h[0].x+h[0].w/2<30);assert.equal(h[1].shape,'outline');assert.ok(h[1].x+h[1].w/2>30);
 assert.equal(h[1].color,fy.colors.UP);assert.equal(h[2].color,fy.colors.UP);assert.equal(h[3].color,fy.colors.UP);
 assert.ok(h[0].y>h[1].y);assert.ok(h[2].y>=g.lanes[1].top);
 const a={...p,values:[0,0,0,0]},z={...p,available:false,values:[null,null,null,null]};events.length=0;fy.paint(c,{points:[a,z],frame:5,scale:1},{width:120,step:60,g});
 assert.equal(events.filter(e=>e.color===fy.colors.NEUTRAL).length,4);assert.equal(events.filter(e=>e.color===fy.colors.MISSING).length,2);
});
test('v23 default mode, separate source controls and exact shared viewport are wired',async()=>{
 const app=await readFile(new URL('./public/app.js',import.meta.url),'utf8'),html=await readFile(new URL('./terminal.html',import.meta.url),'utf8'),ui=await readFile(new URL('./public/fy-dual-ui-v23.js',import.meta.url),'utf8');
 assert.match(app,/mode=globalThis\.siFyDualV23\?7:0,group=0/);assert.match(app,/dual\?\.frame\(contract,bars,first,Math.min\(first\+span,limit\),tf/);assert.match(app,/dual\.paint\(ctx,fyFrame,\{width:X,step:dx/);assert.match(app,/pointer\.y>=dualGeometry.top/);assert.match(html,/fy-dual-ui-v23\.js/);
 assert.match(ui,/fetch\('\/api\/futoi-cache'/);assert.match(ui,/button\.onclick=async/);assert.match(ui,/siFutoiLayer\?\.open/);
});
test('unbalanced provider deltas only when explicitly opted in, never replay/research, amber not verified',()=>{
 const a=input();a[1].values[1]++;
 const d=build(a);assert.deepEqual(d.balanceIssue,{before:0,current:-1});assert.match(fy.detail(fy.point(d,t)),/баланс/);
 const diagnostic=build(a,{positionsDiagnostic:true}),x=fy.point(diagnostic,t,{diagnostics:true});assert.equal(x.quality,'diagnostic');assert.deepEqual(x.values,[5,3,-2,1]);assert.equal(fy.point(diagnostic,t).available,false);assert.equal(fy.point(diagnostic,t,{diagnostics:true,replay:true}).available,false);assert.match(fy.detail(x),/НЕ ПРОШЛИ БАЛАНС/);
 assert.equal(fy.point(build(a,{positionsDiagnostic:true,replay:{cutoff:t}}),t,{replay:true,diagnostics:true}).available,false);
 assert.equal(build(a,{positionsOnly:false,positionsDiagnostic:true}).input.diagnosticPair,undefined);
 for(const edit of [v=>v[0].seq=18,v=>v[0].sourceId='layer',v=>delete v[0].tradeSessionDate,v=>v[1].publishedAt=t+':59']){
  const b=input();b[1].values[1]++;edit(b);assert.equal(fy.point(build(b,{positionsDiagnostic:true,now:t}),t,{diagnostics:true}).available,false);
 }
});
