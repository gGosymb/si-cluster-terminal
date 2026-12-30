/* Native, offline regression: actual app.js, event handlers, drawing, clipping and source context. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {native} from './chart-input-fixture.mjs';
const okNear=(a,b,tol=1e-8)=>assert.ok(Math.abs(a-b)<=tol,`${a} != ${b}`);
test('real right axis: hover, capture, anchored up/down zoom, stable X, independent volume geometry',()=>{
 const h=native(),b=h.bounds(),[lo,hi,first,span,T,Y,X]=b,f=.3,y=T+f*(Y-T);
 const vol=()=>h.calls.filter(([s])=>s?.endsWith?.('bd')).slice(-span);
 const initialVolume=vol();assert.equal(initialVolume.length,span);
 h.event('pointermove',X+9,y,{buttons:0});assert.ok(h.canvas.classList.contains('si-price-axis-v17'));
 h.event('pointerdown',X+9,y);assert.ok(h.captures.has(1));assert.ok(h.state().dragging);assert.equal(h.state().manual,null);
 h.event('pointermove',X-500,y-70,{pointerId:8});assert.equal(h.state().manual,null);
 h.event('pointerleave',-200,y);assert.ok(h.state().dragging);h.event('pointermove',X-500,y-70);
 const a=h.bounds();assert.ok(a[1]-a[0]<hi-lo);okNear(a[1]-f*(a[1]-a[0]),hi-f*(hi-lo));assert.deepEqual(a.slice(2,4),[first,span]);
 assert.deepEqual(vol(),initialVolume);assert.equal(h.stack.length,0);assert.equal(h.g.markSaves,0);
 h.event('pointermove',X+200,y+70);const z=h.bounds();assert.ok(z[1]-z[0]>hi-lo);h.event('pointerup',X+400,y+200);
 assert.equal(h.state().dragging,false);assert.equal(h.captures.size,0);
 h.event('pointermove',X-45,y-200,{buttons:0});assert.deepEqual(h.bounds(),z);assert.equal(h.canvas.classList.contains('si-price-axis-v17'),false);
});
test('click, wrong buttons, and axes outside price band do not zoom; normal pan, wheel, level picking work',()=>{
 const h=native(),[lo,hi,first,span,T,Y,X]=h.bounds(),y=(Y+T)/2;
 h.event('pointerdown',X+1,y,{button:2,buttons:2});assert.equal(h.state().dragging,false);
 h.event('pointerdown',X+1,y);h.event('pointermove',X+1,y+1);h.event('pointerup',X+1,y);assert.equal(h.state().manual,null);
 for(const yy of [T-1,Y+4]){h.event('pointerdown',X+1,yy);assert.equal(h.state().dragging,false);h.event('pointerup',X+1,yy);}
 h.event('pointerdown',X/2,y);h.event('pointermove',X/2+130,y);h.event('pointerup',X/2+130,y);
 assert.ok(h.bounds()[2]<first);h.event('wheel',X/2,y,{deltaY:-90});assert.ok(h.bounds()[3]<span);assert.equal(h.state().manual,null);
 h.run("active='level'");h.event('pointerdown',120,y);h.event('pointerup',120,y);assert.equal(h.g.markSaves,1);assert.equal(h.run('marks.length'),1);
});
test('double click and dedicated Y reset restore automatic range without horizontal changes; capture cancels cleanly',()=>{
 const h=native(),base=h.bounds(),{x,y}=h.axis();h.event('dblclick',x-100,y);assert.ok(h.state().manual);
 h.event('dblclick',x,y);assert.deepEqual(h.bounds(),base);assert.equal(h.state().manual,null);
 h.axis();h.q('#price-auto-v17').onclick();assert.deepEqual(h.bounds(),base);
 for(const ending of ['pointercancel','lostpointercapture']){
   h.event('pointerdown',x,y);h.event('pointermove',x,y-25);h.event(ending,x,y);assert.equal(h.state().dragging,false);assert.equal(h.captures.size,0);
 }
 h.q('#home').onclick();assert.equal(h.state().manual,null);
});
test('instrument, timeframe, local source and MOEX/archive substitutions reset; same-feed redraw retains zoom',()=>{
 const h=native();
 for(const change of ["contract='CRH7'","tf=15","globalThis.localLabel='Finam'","globalThis.localLabel='ISS'","globalThis.localLabel=null;online=true","online=false"]){
   h.axis();h.run('draw()');assert.ok(h.state().manual);h.run(change+';draw()');assert.equal(h.state().manual,null,change);
 }
});
test('risk fit -> manual starts at displayed interval and disables fit only on real move; explicit fit clears manual without recursive draw',()=>{
 const h=native(),a=h.g.siRiskOverlayV15;
 a.chartContext=()=>({});a.frame=()=>null;a.priceBounds=()=>h.g.fit?{lo:65,hi:145}:null;
 a.fitRisk=v=>{if(v)h.g.siPriceScaleV17.clearManual();h.g.fit=v;h.run('draw()');};
 a.fitRisk(true);const start=h.bounds();assert.deepEqual(start.slice(0,2),[65,145]);h.axis(-30,.5);
 assert.equal(h.g.fit,false);assert.equal(h.g.fitClears,1);okNear((h.bounds()[0]+h.bounds()[1])/2,105);
 a.fitRisk(true);assert.equal(h.state().manual,null);assert.deepEqual(h.bounds(),start);h.q('#price-auto-v17').onclick();assert.equal(h.g.fit,false);
});
test('numeric bounds reject invalid data, enforce positive ordered finite ranges at extreme drags for Si and fractional CNY quotes',()=>{
 const h=native();
 for(const [lo,hi,step] of [[61200,65000,1],[9.81,10.12,.001],[.0001,.001,.001],[-3,5,1]])for(const f of [0,.5,1])for(const dy of [-1e9,1e9,15]){
   const r=h.run('scaledPriceRangeV17('+JSON.stringify({lo,hi,f,h:300})+','+dy+','+step+')');
   assert.ok(r.lo>0&&r.hi>r.lo&&Number.isFinite(r.hi));assert.ok(r.hi-r.lo>=step*1.999999);
 }
 let current={lo:95,hi:105,f:.5,h:300,reference:100};
 for(let i=0;i<60;i++){
   const r=h.run('scaledPriceRangeV17('+JSON.stringify(current)+',1e7,1)');
   assert.ok(r.lo>0&&r.hi<=20001&&r.hi-r.lo<=10001);current={...current,...r,f:i%2};
 }
 for(const s of ['{lo:0,hi:NaN,f:.5,h:50}','{lo:10,hi:10,f:.5,h:50}','{lo:10,hi:20,f:.5,h:0}'])
   assert.equal(h.run('scaledPriceRangeV17('+s+',10,1)'),null);
});