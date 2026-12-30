import test from 'node:test';
import assert from 'node:assert/strict';
import './public/gtc-data-v12.js';
import './public/participant-markers-v21.js';
const api=globalThis.siParticipantMarkersV21, data=globalThis.siGtcDataV12;
const date='2024-01-03',ticker='SiH7',t=['10:00','10:05','10:10'].map(x=>date+' '+x);
const a=[80,62,20,38,10,15,4,10], b=[85,56,19,48,9,16,5,8];
const pkt=(i,v,extra={})=>({family:'Si',closeTime:t[i],tradeDate:date,tradeSessionDate:date,session:11,seq:123+i,publishedAt:t[i]+':00',sourceId:'cache',values:v,...extra});
const rows=t.map(s=>({t:s})), feed={kind:'local',ticker};
const pair=(pack,opts={})=>data.build(ticker,pack,rows,{feed,...opts})[1];
test('all four simultaneous per-side effects, signed contracts not trade or holder counts',()=>{
 const p=pair([pkt(0,a),pkt(1,b)]), m=api.markers(p);assert.ok(p.input.exactPair);
 assert.deepEqual(m.map(o=>[o.key,o.shape,o.color,o.delta,o.label,o.holderDelta,o.quality]),[
 ['fizLong','square','#46d6a5',5,'+5',-1,'exact'],['fizShort','square','#46d6a5',-6,'−6',1,'exact'],
 ['yurLong','circle','#ff818e',-1,'−1',1,'exact'],['yurShort','circle','#ff818e',10,'+10',-2,'exact']]);
 assert.equal(m[0].avgBefore,8);assert.equal(m[0].avgAfter,85/9);
 assert.deepEqual(m.map(x=>x.concentrated),[true,false,false,true]);
 const rev=api.markers(pair([pkt(0,b),pkt(1,a)]));assert.deepEqual(rev.map(x=>x.color),['#ff818e','#ff818e','#46d6a5','#46d6a5']);
 const tip=api.detail({p,m},0);assert.match(tip,/Δ держателей −1/);assert.match(tip,/не доказательство/);
});
test('unverified historical pairs remain distinct, are hidden in replay and do not invent holder counts',()=>{
 const pack=[pkt(0,[...a.slice(0,4),null,null,null,null],{sourceId:'archive'}),pkt(1,b,{sourceId:'archive'})];
 const m=api.markers(pair(pack));assert.equal(m.length,4);assert.ok(m.every(x=>x.quality==='observed'&&x.holderDelta===null&&x.avgBefore===null&&!x.concentrated));
 assert.deepEqual(api.markers(pair(pack,{replay:{cutoff:t[1]}})),[]);
 const late=[pkt(0,a),pkt(1,b,{publishedAt:t[1]+':12'})];assert.equal(api.markers(pair(late)).length,4);assert.deepEqual(api.markers(pair(late,{replay:{cutoff:t[1]}})),[]);
});
test('missing gap/conflict/time/frame/family/seq/session/unbalanced/zero stays unmarked',()=>{
 const base=pkt(0,a),cur=pkt(1,b);
 for(const pack of [[cur],[base,pkt(2,b)],[base,{...cur,seq:223}],[base,{...cur,session:2}],[base,{...cur,family:'CR'}],[base,cur,{...cur,values:a}],[base,pkt(1,a)],[{...base,sourceId:'archive'},pkt(1,[0,3,7,5],{sourceId:'archive'})]])
 assert.deepEqual(api.markers(pair(pack)),[]);
 assert.deepEqual(api.markers(pair([base,cur],{frame:15})),[]);
});
test('dense whole columns do not overlap; pointer can always reveal every filtered record for a candle',()=>{
 const m=api.markers(pair([pkt(0,a),pkt(1,b)])),cols=Array.from({length:190},()=>m),w=900;
 for(const j of [0,45,103,189]){const pick=api.layout(cols,w,w/190,j);
 assert.ok(pick.some(x=>x.j===j));assert.ok(pick.every(x=>x.x0>=0&&x.x0+x.w<=w&&cols[x.j].length===4));
 const sorted=pick.toSorted((a,b)=>a.x0-b.x0);assert.ok(sorted.every((x,i)=>!i||x.x0>=sorted[i-1].x0+sorted[i-1].w+3));
 }
});
test('a trade, an individual order and an average cannot be inferred from absent data',()=>{
 const m=api.markers(pair([pkt(0,a),pkt(1,b)]));assert.equal(m.every(x=>!('price'in x)&&!('tradeId'in x)&&!('entrants'in x)),true);
 assert.match(api.note,/Не число вошедших/);assert.match(api.menuHTML(),/Профиль ΔОИ по ценам/);assert.match(api.menuHTML(),/К последнему изменению/);
});

import {native} from './chart-input-fixture.mjs';
test('phone pointer sequence: simple touchEnd stays visible; pan, cancellation and changed viewport do not pin',()=>{
 const h=native(),touch={pointerType:'touch'},x=180,y=68;
 h.g.siParticipantMarkersV21={enabled:[true,true,true,true],legend:'ЮР / ФИЗ',frame:()=>({points:Array(80),columns:[]}),paint(){},detail(){return 'Δ держателей';}};
 h.run('draw()');
 const tap=()=>{h.event('pointerdown',x,y,touch);h.event('pointerup',x,y,touch);h.event('pointerleave',x,y,touch);};
 tap();assert.equal(h.run('!!pinV21'),true);assert.equal(h.q('#tip').hidden,false);assert.match(h.q('#tip').innerHTML,/Δ держателей/);
 h.event('pointerdown',x,190,touch);h.event('pointerup',x,190,touch);h.event('pointerleave',x,190,touch);assert.equal(h.run('pinV21'),null);assert.equal(h.q('#tip').hidden,true);
 h.event('pointerdown',x,y,touch);h.event('pointermove',x+55,y,touch);h.event('pointermove',x,y,touch);h.event('pointerup',x,y,touch);h.event('pointerleave',x,y,touch);assert.equal(h.run('pinV21'),null);
 h.event('pointerdown',x,y,touch);h.event('pointercancel',x,y,touch);assert.equal(h.run('pinV21'),null);tap();h.run('first--;draw()');assert.equal(h.run('pinV21'),null);
});
