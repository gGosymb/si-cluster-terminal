import test from 'node:test';
import assert from 'node:assert/strict';
import {createRecorderBridge} from './lib/recorder-bridge-v10.mjs';
function req(body){return new Request('http://127.0.0.1:8767/api/recorder',{method:'POST',body:JSON.stringify(body),headers:{'Content-Type':'application/json',Authorization:'Bearer fixture-inbound-not-forwarded'}});}
test('bridge sends only allowed local recorder operations, no user headers or secrets',async()=>{
 const calls=[];const b=createRecorderBridge(async(url,opts)=>{calls.push({url,opts});return Response.json({ok:true});});
 for(const command of [{action:'status'},{action:'sessions'},{action:'read',ticker:'SiH7',sessionId:'2026-12-29',limit:12000},{action:'export',ticker:'CRH7',sessionId:'2026-12-29'}]){
  assert.equal((await b.handle(req(command))).status,200);
  const c=calls.at(-1);assert.equal(c.url,'http://127.0.0.1:8766/api/recorder');assert.deepEqual(JSON.parse(c.opts.body),command);assert.deepEqual(Object.keys(c.opts.headers).sort(),['Content-Type','Origin','Sec-Fetch-Site']);assert.equal(c.opts.redirect,'error');
 }
 for(const command of [{action:'start',token:'fake'},{action:'stop'},{action:'status',token:'fake'},{action:'read',ticker:'../bad',sessionId:'2026-12-29'},{action:'read',ticker:'SiH7',sessionId:'2026-02-31'},{action:'read',ticker:'SiH7',sessionId:'2026-12-29',limit:12001},{action:'__proto__'}]){
  assert.ok([400,409].includes((await b.handle(req(command))).status));
 }
 assert.equal(calls.length,4);
});
test('bridge fails closed if v9 is unavailable, redirect or unverified response',async()=>{
 for(const fetcher of [async()=>{throw Error('network');},async()=>new Response('untrusted body',{status:200}),async()=>new Response('untrusted body',{status:302,headers:{Location:'https://example.test'}})]){
  const res=await createRecorderBridge(fetcher).handle(req({action:'status'}));
  assert.equal(res.status,503);assert.ok(!(await res.text()).includes('untrusted body'));
 }
});