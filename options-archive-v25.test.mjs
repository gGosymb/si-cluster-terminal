import test from 'node:test';
import assert from 'node:assert/strict';
import './public/upgrade-options.js';
const m=globalThis.siOptionModel;
const row={id:'DEMO-C',date:'2000-02-01',call:true,k:100,oi:0,volume:null,iv:null,bid:1,ask:2,seriesType:'W',seriesCode:'',delta:null};
function snap(i=0,extra={}){const minute=i*5,h=String(Math.floor(minute/60)).padStart(2,'0'),v=String(minute%60).padStart(2,'0'),at='2000-01-03 '+h+':'+v+':00';return {under:'SiH7',at,spot:100,spotAt:at,spotKind:'explicit',source:'CSV',rows:[{...row,oi:i}],...extra};}
const archive={pack:m.packOptionSnapshot,unpack:m.unpackOptionSnapshot};
test('snapshot SHA-256 round-trip preserves raw provenance and measured zero',async()=>{
 const s=snap(),p=await m.packOptionSnapshot(s);assert.equal(p.sha256.length,64);assert.equal(p.bytes,new TextEncoder().encode(p.payload).length);
 assert.deepEqual(await m.unpackOptionSnapshot(p),s);assert.equal(JSON.parse(p.payload).rows[0].oi,0);
 const b=m.exportOptionBundle([p]),doc=JSON.parse(b);assert.equal(doc.schema,'si-options-history-v25.1');assert.deepEqual(doc.records[0].snapshot,s);assert.equal(doc.records[0].payload,undefined);
 assert.deepEqual(await m.parseOptionBundle(b,archive),[p]);
});
test('portable bundle handles 130 snapshots (>96) and preserves exact timestamps and checksums',async()=>{
 const all=await Promise.all(Array.from({length:130},(_,i)=>m.packOptionSnapshot(snap(i)))),text=m.exportOptionBundle(all),restored=await m.parseOptionBundle(text,archive);
 assert.equal(restored.length,130);assert.deepEqual(restored,all);
 const catalog=m.boardCatalog(await Promise.all(restored.map(m.unpackOptionSnapshot)),'SiH7',Date.parse('2001-01-01'));
 assert.equal(catalog[0].snapshots.length,130);assert.equal(catalog[0].snapshots[0].at,snap(0).at);assert.equal(catalog[0].snapshots.at(-1).at,snap(129).at);
 assert.ok(m.archiveLimits.count>=120);assert.equal(m.archiveLimits.bytes,48*1024*1024);
});
test('malformed/corrupt snapshot, unexpected fields, wrong key/future/unknown contract and oversized records fail closed',async()=>{
 const p=await m.packOptionSnapshot(snap());
 for(const bad of [{...p,sha256:'f'.repeat(64)},{...p,payload:p.payload.replace('"oi":0','"oi":1')},{...p,bytes:p.bytes+1},{...p,key:'CRH7|'+p.ms},{...p,unexpected:1}])await assert.rejects(m.unpackOptionSnapshot(bad));
 for(const bad of [snap(0,{token:'not-a-schema-field'}),snap(0,{under:'other'}),snap(0,{at:'2099-01-01 10:00:00'}),snap(0,{rows:[{...row,secret:'not-a-schema-field'}]}),snap(0,{rows:[row,{...row,oi:3}]})])await assert.rejects(m.packOptionSnapshot(bad));
 await assert.rejects(m.packOptionSnapshot(snap(),{limits:{...m.archiveLimits,snapshotBytes:10}}));
});
test('JSON import refuses unknown schema or extra private fields and malformed checksum; accepts raw known legacy snapshot array',async()=>{
 const p=await m.packOptionSnapshot(snap()),bundle=JSON.parse(m.exportOptionBundle([p]));
 for(const bad of [{...bundle,something:'unrecognized'},{...bundle,records:[{...bundle.records[0],unexpected:1}]},{...bundle,records:[{...bundle.records[0],snapshot:snap(0,{rows:[{...row,oi:9}]})}]},{schema:'other',records:[]},'{broken'])await assert.rejects(m.parseOptionBundle(typeof bad==='string'?bad:JSON.stringify(bad),archive));
 assert.deepEqual(await m.parseOptionBundle(JSON.stringify([snap()]),archive),[p]);
 await assert.rejects(m.parseOptionBundle(JSON.stringify(Array.from({length:241},()=>snap())),archive));
 await assert.rejects(m.parseOptionBundle(m.exportOptionBundle([p]),archive,{limits:{...m.archiveLimits,bundleBytes:10}}));
});
