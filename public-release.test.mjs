import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createTerminalServer } from './server.mjs';
const require=createRequire(import.meta.url), {makeDemo}=require('./public/release-demo.js');
test('offline demo: reproducible, visibly labelled, internally consistent',()=>{
 const d=makeDemo();assert.deepEqual(d,makeDemo());assert.equal(d.records.length,240);
 assert.match(d.label,/ДЕМО/);assert.equal(d.records[0].tradedate,'2000-01-03');
 d.records.forEach((r,i)=>{assert.equal(r.source,'DEMO');assert.ok(r.quantity>0);if(i)assert.equal(r.openposition-d.records[i-1].openposition,r.oi_delta)});
});
test('launch route and all HTML assets are available with historical assets absent',async t=>{
 const server=await createTerminalServer({upstreamFetch:()=>{throw Error('Unexpected network request')}});
 server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>new Promise(r=>server.close(r)));
 const base='http://127.0.0.1:'+server.address().port, page=await fetch(base+'/');assert.equal(page.status,200);
 const html=await page.text();const assets=[...html.matchAll(/(?:src|href)="([^"]+)"/g)].map(m=>m[1]);assert.ok(assets.includes('release-demo.js'));
 for(const p of assets){const r=await fetch(base+'/'+p);assert.equal(r.status,200,p);await r.arrayBuffer();}
 assert.notEqual((await fetch(base+'/data/SiH7.bin')).status,200);
});
