import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';
import {createTerminalServer,PORT,localLaunchOptions} from './server.mjs';
test('allowlisted ports with explicit opt-in; migration never becomes default',()=>{
 assert.equal(PORT,8782);assert.deepEqual(localLaunchOptions([]),{port:8782,migrationOnly:false,open:false});
 assert.deepEqual(localLaunchOptions(['--port=8782','--open']),{port:8782,migrationOnly:false,open:true});
 assert.deepEqual(localLaunchOptions(['--options-migration','--port=8781']),{port:8781,migrationOnly:true,open:false});
 for(const a of [['--port=8781'],['--options-migration'],['--options-migration','--port=8782'],['--port=8781','--port=8782','--options-migration'],['--host=0.0.0.0'],['--port=8779'],['--port=8781','--port=8781','--options-migration']])assert.throws(()=>localLaunchOptions(a));
});
test('legacy fallback cannot overwrite archive even when the new script is unavailable',async()=>{
 const src=await readFile(new URL('./public/terminal.js',import.meta.url),'utf8');
 assert.doesNotMatch(src,/storeLocal\(['"]options['"]/);
 assert.match(src,/function saveSnapshot\(\)\{throw Error/);
 assert.match(src,/async function loadOptions\(\)\{const n=id\('optStatus'\)/);
});
test('migration serves the same static option UI but denies every API including stale authorized requests',async t=>{
 let upstream=0,recorder=0;
 const server=await createTerminalServer({migrationOnly:true,upstreamFetch:async()=>{++upstream;throw Error('unexpected network');},recorderFetch:async()=>{++recorder;throw Error('unexpected recorder');}});
 server.listen(0,'127.0.0.1');await once(server,'listening');t.after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));});
 const o='http://127.0.0.1:'+server.address().port,r=await fetch(o+'/');assert.equal(r.status,200);assert.match(await r.text(),/Все биржевые API отключены/);assert.match(r.headers.get('content-security-policy'),/default-src 'self'/);assert.doesNotMatch(r.headers.get('content-security-policy'),/wss:\/\/api\.finam\.ru/);
 assert.equal((await fetch(o+'/upgrade-options.js')).status,200);
 for(const p of ['/api/market','/api/iss','/api/iss-multi','/api/finam','/api/orderbook','/api/tradestats-check','/api/margin-risk','/api/recorder','/api/m5-archive','/api/futoi-cache','/api/profitchart-local']){
   const x=await fetch(o+p,{method:'POST',headers:{Origin:o,'Content-Type':'application/json','Sec-Fetch-Site':'same-origin'},body:JSON.stringify({action:'status',key:'synthetic-not-a-real-key'})});assert.equal(x.status,404,p);
 }
 assert.equal(upstream,0);assert.equal(recorder,0);
 const foreign=await fetch(o+'/api/market',{method:'POST',headers:{Origin:'https://example.invalid','Content-Type':'application/json','Sec-Fetch-Site':'cross-site'},body:'{}'});assert.equal(foreign.status,403);
});
