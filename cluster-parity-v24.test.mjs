import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
const {accountPoint,approximate,summary}=createRequire(import.meta.url)('./public/cluster-parity-v24.js');
test('account signs, measured zero, missing counts and bad holdings fail closed',()=>{
 const p={input:{previous:[20,10,15,25,4,5,3,7],current:[22,8,13,27,6,3,2,7]}},f={available:true,quality:'verified'};
 assert.deepEqual(accountPoint(p,f),[2,-2]);assert.deepEqual(accountPoint(p,{...f,quality:'diagnostic'}),[null,null]);assert.deepEqual(accountPoint(p,{available:false}),[null,null]);
 p.input.current[4]=4;assert.deepEqual(accountPoint(p,f),[0,-2]);p.input.current[5]=null;assert.deepEqual(accountPoint(p,f),[0,null]);p.input.current[4]=99;assert.deepEqual(accountPoint(p,f),[null,null]);
});
test('existing approximate rule is coincidence of positive family moves, never assigned price/participant',()=>{
 const p={available:true,quality:'verified',family:'Si',t:'2000-01-03 10:05',values:[7,1,1,7]};const x=approximate(p);assert.equal(x.i,0);assert.equal(x.n,7);assert.equal(x.family,'Si');assert.equal(x.price,undefined);assert.equal(x.participant,undefined);
 assert.equal(approximate({...p,available:false}),null);assert.equal(approximate({...p,quality:'diagnostic'}),null);assert.equal(approximate({...p,values:[0,0,-1,-1]}),null);
 assert.equal(approximate({...p,values:[null,0,9,9]}),null);
});
test('right Analysis uses only visible submitted bars, does not fill missing aggregates',()=>{
 const rows=[{t:'2000-01-03 10:05',o:100,h:103,l:98,p:102,v:5,delta:0,oi0:8,oi:10},{t:'2000-01-03 10:10',o:102,h:105,l:101,p:104,v:7,delta:null,oi0:10,oi:12}];const m=summary(rows);
 assert.equal(m.n,2);assert.equal(m.change,4);assert.equal(m.high,105);assert.equal(m.low,98);assert.equal(m.volume,12);assert.equal(m.delta,null);assert.equal(m.oi,4);assert.equal(summary([]),null);rows[1].v=null;assert.equal(summary(rows).volume,null);
});
test('catalog routes the 4/4/12 controls and right analysis to real chart state',async()=>{
 const app=await readFile(new URL('./public/app.js',import.meta.url),'utf8'),controls=await readFile(new URL('./public/upgrade-cluster.js',import.meta.url),'utf8'),ui=await readFile(new URL('./public/cluster-parity-v24.js',import.meta.url),'utf8'),html=await readFile(new URL('./terminal.html',import.meta.url),'utf8');
 assert.match(controls,/siClusterFiltersV24=Object.freeze/);assert.match(controls,/toggleParty/);assert.match(controls,/toggleAccount/);assert.match(controls,/if\(parity\)participant=false/);
 assert.match(app,/paintApprox\(ctx,approx,\{width:X,step:dx/);assert.match(ui,/role','complementary'/);assert.match(ui,/siUpgradeActions/);assert.match(html,/cluster-parity-v24.js/);
});
