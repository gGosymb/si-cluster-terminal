import test from 'node:test';
import assert from 'node:assert/strict';
import {native} from './chart-input-fixture.mjs';

const view=h=>h.bounds().slice(2,4);
const wheel=(h,delta,opts={},frac=.37)=>h.event('wheel',h.bounds()[6]*frac,120,{deltaY:delta,...opts});

test('wheel zoom: both directions at left, center and right keep the bar under the cursor',()=>{
 for(const r of [.06,.43,.73,.89]){
  const h=native(),[a,n]=view(h);
  for(const d of [-110,110]){
   h.run('first=30;span=20;wheelViewV20=null;draw()');
   assert.ok(wheel(h,d,{},r).prevented);
   const [b,m]=view(h);
   assert.ok(d<0?m<n:m>n);
   assert.ok(Math.abs((a+n*r)-(b+m*r))<=1);
   const X=h.bounds()[6],x=r*X;assert.equal(a+Math.floor(x/(X/n)),b+Math.floor(x/(X/m)));
  }
 }
});
test('Shift+wheel and native horizontal deltas pan in both directions without changing scale or manual Y',()=>{
 const h=native();h.axis();const orig=view(h),yr=JSON.stringify(h.state().manual);
 wheel(h,-230,{shiftKey:true});const old=view(h);
 assert.ok(old[0]<orig[0]);assert.equal(old[1],orig[1]);
 wheel(h,230,{shiftKey:true});assert.deepEqual(view(h),orig);
 wheel(h,0,{deltaX:-230,shiftKey:true});assert.deepEqual(view(h),old);
 wheel(h,4,{deltaX:230});assert.deepEqual(view(h),orig);
 assert.equal(JSON.stringify(h.state().manual),yr);
});
test('pixel, line and page input; high-resolution fractional pan and zoom packets accumulate',()=>{
 const h=native(),j=native();
 wheel(h,-96);wheel(j,-6,{deltaMode:1});assert.deepEqual(view(h),view(j));assert.ok(view(h)[1]<20);
 const a=native(),b=native();
 for(let i=0;i<80;i++)wheel(a,-1,{shiftKey:true});wheel(b,-80,{shiftKey:true});
 assert.deepEqual(view(a),view(b));assert.ok(view(a)[0]<30);
 const c=native(),d=native();for(let i=0;i<80;i++)wheel(c,-1);wheel(d,-80);
 assert.deepEqual(view(c),view(d));assert.ok(view(c)[1]<20);
 const e=native();wheel(e,-1,{deltaMode:2,shiftKey:true});assert.deepEqual(view(e),[10,20]);
});
test('first/last bar, full-period, minimum zoom, short history and replay cutoff never reveal unavailable bars',()=>{
 const h=native();
 for(let i=0;i<12;i++)wheel(h,-900,{shiftKey:true});assert.deepEqual(view(h),[0,20]);
 for(let i=0;i<12;i++)wheel(h,900,{shiftKey:true});assert.deepEqual(view(h),[60,20]);
 for(let i=0;i<12;i++)wheel(h,900);assert.deepEqual(view(h),[0,80]);
 wheel(h,200,{shiftKey:true});assert.deepEqual(view(h),[0,80]);
 for(let i=0;i<12;i++)wheel(h,-900);assert.equal(view(h)[1],8);
 h.run('limit=5;span=5;first=0;draw()');wheel(h,-500);wheel(h,900,{shiftKey:true});assert.deepEqual(view(h),[0,5]);
 h.run('limit=31;span=15;first=16;draw()');wheel(h,900,{shiftKey:true});assert.deepEqual(view(h),[16,15]);
});
test('wheel ignores modifier/browser gestures, invalid input, price gutter, empty data and active pointer captures',()=>{
 const h=native(),X=h.bounds()[6],orig=view(h);
 for(const opts of [{ctrlKey:true},{metaKey:true},{altKey:true},{defaultPrevented:true},{deltaX:NaN},{deltaX:Infinity}]){
  assert.ok(!wheel(h,85,opts).prevented);assert.deepEqual(view(h),orig);
 }
 assert.ok(!wheel(h,0).prevented);
 for(const [x,y] of [[-1,70],[X,110],[X+8,110],[70,-1],[70,521]])assert.ok(!h.event('wheel',x,y,{deltaY:60}).prevented);
 for(const x of [X+5,200]){
  h.event('pointerdown',x,120);assert.ok(!wheel(h,-100,{shiftKey:true}).prevented);assert.deepEqual(view(h),orig);h.event('pointerup',x,120);
 }
 h.run('bars=[]');assert.ok(!wheel(h,-100).prevented);
});
test('external button viewport change invalidates pending fractional motion; input packets batch frame drawing',()=>{
 const h=native(),frames=[];h.g.requestAnimationFrame=f=>frames.push(f);
 wheel(h,-70);wheel(h,-70);wheel(h,-70);assert.equal(frames.length,1);assert.ok(view(h)[1]<20);
 frames.shift()();
 h.q('#fit').onclick();assert.deepEqual(view(h),[0,80]);
 wheel(h,-120);assert.ok(view(h)[1]>50);assert.equal(frames.length,1);
});
