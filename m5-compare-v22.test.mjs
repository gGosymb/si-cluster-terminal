import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {fixture,compute,windows}=createRequire(import.meta.url)('./public/m5-compare-v22.js');
const run=(fn=()=>{})=>{const f=fixture();fn(f);return compute(f.snapshot,f);};
test('half-open M5 and independent gross, net, coverage and family scales',()=>{
 const f=fixture(),x=compute(f.snapshot,f);assert.equal(x.total.volume,12);assert.equal(x.total.count,5);
 assert.deepEqual(x.total.strict,{known:3,up:4,down:-2,net:2});assert.deepEqual(x.total.estimate,{known:1,up:6,down:0,net:6});
 assert.equal(x.levels.find(r=>r.price===100).strict.net,0);assert.equal(x.levels.find(r=>r.price===101).estimate.net,null);
 assert.deepEqual(x.family.changes.map(g=>g.delta),[5,2,-2,1]);assert.deepEqual(x.family.nets.map(g=>g.delta),[3,-3]);assert.equal(x.family.changes[1].holderDelta,1);assert.equal(x.family.attribution,false);assert.equal(x.quality.recnoJumps,1);
 assert.ok(x.levels.every(g=>!Object.hasOwn(g,'family')&&!Object.hasOwn(g,'holders')));assert.equal(x.quality.firstRecno,'9000000000000000010');
 assert.deepEqual(windows(f.snapshot,f).map(w=>w.close.slice(-5)),['10:10','10:05']);
});
test('later publication cannot leak into replay; publication at cutoff is included',()=>{
 for(const t of ['10:05:00','10:05:07.999999999'])assert.equal(run(f=>{f.asOf=f.session+' '+t}).family.available,false);
 assert.equal(run(f=>{f.asOf=f.session+' 10:05:08'}).family.available,true);
 const f=fixture();assert.throws(()=>compute(f.snapshot,{...f,asOf:f.session+' 10:04:59'}));assert.equal(windows(f.snapshot,{asOf:f.session+' 10:04:59'}).length,0);
});
test('FUTOI not carried forward or mixed, never attribute invalid packets',()=>{
 for(const edit of [f=>f.observations.pop(),f=>f.observations[0].seq=0,f=>f.observations[1].family='CR',f=>f.observations[0].session=2,f=>delete f.observations[0].tradeSessionDate,f=>f.observations[0].tradeSessionDate='2000-01-04',f=>f.observations[1].sourceId='layer',f=>f.observations[1].values[1]++,f=>f.observations[0].publishedAt=null,f=>f.observations.push({...f.observations[0],seq:17})])assert.equal(run(edit).family.available,false);
 const x=run(f=>f.observations[0].values[4]=null);assert.equal(x.family.available,true);assert.equal(x.family.changes[0].holderDelta,null);
 const y=run(f=>{f.close=f.session+' 10:10'});assert.equal(y.total.count,1);assert.equal(y.total.strict.net,null);assert.equal(y.family.available,false);
});
test('deduplicate identical prints but reject same RECNO conflicts also across M5',()=>{
 assert.equal(run(f=>f.snapshot.records.push({...f.snapshot.records[1]})).quality.duplicates,1);
 for(const tradetime of ['10:01:00','10:05:01'])assert.throws(()=>run(f=>f.snapshot.records.push({...f.snapshot.records[1],tradetime})),/Конфликт/);
 const y=run(f=>{f.snapshot.records.push({...f.snapshot.records[1],tradetime:'10:15:01'});});assert.equal(y.total.count,5);
});
test('gaps, missing snapshots, nonregular prints and source changes block attribution',()=>{
 const x=run(f=>f.snapshot.records[1].gap_before=true);assert.equal(x.total.strict.up,0);assert.equal(x.quality.declaredGaps,1);
 assert.equal(run(f=>f.snapshot.records[3].gap_before=true).total.estimate.net,null);
 assert.equal(run(f=>f.snapshot.records[1].openposition=null).total.strict.known,1);
 const y=run(f=>f.snapshot.records[1].offmarketdeal=1);assert.equal(y.total.volume,8);assert.equal(y.quality.offmarket,1);assert.equal(y.total.strict.known,1);
 assert.equal(run(f=>f.snapshot.records[1].capture_mode='changed').total.strict.known,1);
});
test('unverified source/IDs and mixed instruments not labelled AlgoPack',()=>{
 for(const fn of [f=>f.snapshot.ticker='__proto__',f=>f.snapshot.records[1].source='FINAM',f=>f.snapshot.records[1].recno=Number.MAX_SAFE_INTEGER+1,f=>f.snapshot.records[1].secid='CRH7',f=>f.snapshot.records[1].provider_access='public',f=>{f.snapshot.demo=false;f.snapshot.label='MOEX ISS · задержка 15 мин';}])assert.throws(()=>run(fn));
 const f=fixture();f.snapshot.demo=false;f.snapshot.label='MOEX · лента сделок';f.snapshot.records.forEach(r=>r.source='MOEX ISS');assert.throws(()=>compute(f.snapshot,f));f.snapshot.records.forEach(r=>r.provider_access='algopack-authenticated');assert.equal(compute(f.snapshot,f).total.volume,12);
});
