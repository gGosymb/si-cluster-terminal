// All MOEX responses are synthetic. Per-test scratch SQLite files are created in the OS temp directory.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync, existsSync, readdirSync, readFileSync, statSync, mkdirSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,dirname,basename,resolve} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {createDiskRecorder} from './lib/disk-recorder.mjs';

const A='2026-12-29',B='2026-12-30',TOKEN='FAKE-V9-TEST-KEY-ONLY',U='http://127.0.0.1:8765/api/recorder';
const TS=['SiH7','CRH7','CNYRUBF','USDRUBF'];
const cols='SECID BOARDNAME TRADENO RECNO TRADE_SESSION_DATE TRADEDATE TRADETIME PRICE QUANTITY BUYSELL OPENPOSITION OFFMARKETDEAL SYSTIME'.split(' ');
const trade=(n,opt={})=>({...{SECID:TS[0],BOARDNAME:'RFUD',TRADENO:String(BigInt(n)+120n),RECNO:String(n),TRADE_SESSION_DATE:A,TRADEDATE:A,
 TRADETIME:'17:06:02.321',PRICE:86130,QUANTITY:1,BUYSELL:'B',OPENPOSITION:24,OFFMARKETDEAL:0,SYSTIME:A+' 17:06:04'},...opt});
const page=(rows,date=A,raw=false)=>{
 const data={trades:{columns:cols,data:rows.map(r=>cols.map(c=>r[c]))},dataversion:{columns:['trade_session_date'],data:[[date]]}};
 let s=JSON.stringify(data);if(raw)s=s.replace(/"(\d{16,19})"/g,'$1');
 return new Response(s,{headers:{'Content-Type':'application/json'}});
};
const headers={origin:new URL(U).origin,'sec-fetch-site':'same-origin','oai-authenticated-user-id':'local-loopback','content-type':'application/json'};
const cleaners=new WeakMap();
function scratch(t){
 const base=resolve(tmpdir()),dir=mkdtempSync(join(base,'si-v9-recorder-test-'));
 t.after(async()=>{for(const r of cleaners.get(t)??[])await r.close();assert.equal(dirname(dir),base);assert.ok(basename(dir).startsWith('si-v9-recorder-test-'));rmSync(dir,{recursive:true,force:true})});return dir;
}
function fakeTime(){
 let now=Date.parse(A+'T12:00:00Z');const jobs=new Set();
 return {now:()=>now,add:(fn,delay)=>{const job={fn,delay,at:now+delay};jobs.add(job);return job},clear:j=>jobs.delete(j),
 get pending(){return jobs.size},get waiting(){return [...jobs][0]?.delay},
 run(){assert.equal(jobs.size,1,'expected exactly one scheduled operation');const j=[...jobs][0];jobs.delete(j);now=j.at;j.fn()}};
}
const tick=()=>new Promise(r=>setImmediate(r));
function rig(t,directory,extra={}){
 const clock=fakeTime(),responses=[],calls=[];
 const upstreamFetch=async(url,options)=>{
   const u=new URL(url);calls.push({u,options,clock:clock.now()});
   assert.equal(u.origin+u.pathname,'https://apim.moex.com/iss/engines/futures/markets/forts/trades.json');
   assert.equal(u.searchParams.get('securities'),TS.join(','));assert.equal(u.searchParams.get('previous_session'),'0');
   assert.equal(u.searchParams.get('limit'),'1000');assert.equal(options.method,'GET');assert.equal(options.headers.Authorization,'Bearer '+TOKEN);
   assert.equal(options.redirect,'error');assert.equal(options.credentials,'omit');assert.ok(!u.href.includes(TOKEN));
   const next=responses.shift();if(!next)throw new Error('test supplied no upstream response');
   return typeof next==='function'?next(u,options):next;
 };
 const recorder=createDiskRecorder({directory,upstreamFetch,clock:clock.now,setTimer:clock.add,clearTimer:clock.clear,...extra});
 async function api(b,status=200,override={}){
   const req=new Request(U,{method:'POST',headers,body:JSON.stringify(b),...override});
   const r=await recorder.handle(req);assert.equal(r.status,status);
   const s=await r.text();assert.ok(!s.includes(TOKEN));return JSON.parse(s);
 }
 const get=()=>api({action:'status'}),start=(mode)=>api({action:'start',token:TOKEN,mode});
 const stable=async()=>{for(let i=0;i<100;i++){const s=await get();if(!s.running||clock.pending)return get();await tick()}throw Error('poll did not settle')};
 const run=async()=>{clock.run();return stable()};
 // Close before Windows recursively removes the temporary directory.
 if(!cleaners.has(t))cleaners.set(t,[]);cleaners.get(t).push(recorder);t.after(()=>recorder.close());
 return {api,get,start,stable,run,recorder,responses,calls,clock};
}
function rootFor(t){const base=scratch(t);return join(base,'archive')}

test('no file for idle/list; strict bounded request; invalid calls never reach MOEX',async t=>{
 const dir=rootFor(t),h=rig(t,dir);
 assert.equal((await h.get()).state,'idle');assert.deepEqual((await h.api({action:'sessions'})).sessions,[]);assert.ok(!existsSync(dir));
 await h.api({action:'read',sessionId:A,ticker:'RiH7'},400);await h.api({action:'read',sessionId:'2026-02-31',ticker:TS[0]},400);
 await h.api({action:'read',sessionId:A,ticker:TS[0],limit:12001},400);await h.api({action:'read',sessionId:A,ticker:TS[0],limit:0},400);
 await h.api({action:'read',sessionId:A,ticker:TS[0]},404);
 await h.api({action:'start',token:'bad token'},400);await h.api({action:'start',token:TOKEN,mode:'all'},400);
 await h.api({action:'status',token:TOKEN},400);await h.api({action:'start',token:TOKEN,url:'https://example.com'},400);
 await h.api({action:'start',token:'X'.repeat(17000)},413);
 await h.api({action:'status'},403,{headers:{...headers,origin:'https://else.invalid'}});
 await h.api({action:'status'},403,{headers:{...headers,'oai-authenticated-user-id':''}});
 assert.equal(h.calls.length,0);assert.ok(!existsSync(dir));
});
test('recent market page: exact unquoted 19-digit IDs, four tickers, fragments, sorted limited reads and durable, secret-free storage',async t=>{
 const dir=rootFor(t),h=rig(t,dir),base=9800000000000000000n;
 const rs=Array.from({length:6},(_,i)=>trade(base+BigInt(i),{SECID:TS[i%4],BUYSELL:i===1?null:'S',OFFMARKETDEAL:i===5?1:0,TRADEDATE:'2026-12-28'}));
 h.responses.push(page(rs.slice().reverse(),A,true));await h.start();const s=await h.stable();
 assert.equal(h.calls[0].u.searchParams.get('reversed'),'1');assert.equal(s.rows,6);assert.deepEqual(s.byTicker,{SiH7:2,CRH7:2,CNYRUBF:1,USDRUBF:1});
 assert.equal(s.lastRecno,String(base+5n));assert.equal(s.state,'recording');assert.equal(s.coverage,'fragment');assert.equal(s.pollMs,12000);assert.ok(s.lastSuccessAt);
 const list=(await h.api({action:'sessions'})).sessions;assert.equal(list.length,1);assert.equal(list[0].firstRecno,String(base));assert.equal(list[0].initialMode,'recent');
 const trunc=await h.api({action:'read',sessionId:A,ticker:'CRH7',limit:1});assert.equal(trunc.truncated,true);assert.equal(trunc.total,2);assert.equal(trunc.records[0].offmarketdeal,1);
 const r=await h.api({action:'read',sessionId:A,ticker:'CRH7'});assert.deepEqual(r.records.map(x=>x.recno),[String(base+1n),String(base+5n)]);
 assert.equal(r.records[0].buysell,'?');assert.equal(r.records[0].tradedate,'2026-12-28');assert.equal(r.records[0].trade_session_date,A);assert.equal(r.records[0].oi_delta,null);
 await h.api({action:'start',token:TOKEN},409);await h.api({action:'stop'});assert.equal(h.clock.pending,0);await h.recorder.close();
 const files=readdirSync(dir);assert.ok(files.includes('si-cluster-v9.sqlite3'));
 for(const f of files){try{assert.ok(!readFileSync(join(dir,f)).includes(Buffer.from(TOKEN)))}catch(e){if(e.code!=='ENOENT'||!/^si-cluster-v9\.sqlite3-(?:shm|wal)(?:\.tmp)?$/i.test(f))throw e; /* SQLite on Windows may remove a temporary sidecar after close. */}}
 const h2=rig(t,dir);assert.equal((await h2.get()).running,false);assert.deepEqual((await h2.api({action:'sessions'})).sessions,list);assert.equal(h2.calls.length,0);
 await h2.recorder.close();
});
test('start mode: probe never seeds the tail, capped pagination uses one market page per poll and the exclusive global RECNO',async t=>{
 const h=rig(t,rootFor(t));h.responses.push(page([trade(2500),trade(2499)]));await h.start('start');
 let s=await h.stable();assert.equal(s.rows,0);assert.equal(s.lastRecno,null);assert.equal(s.backlogPossible,true);assert.equal(h.clock.waiting,12000);
 h.responses.push(page(Array.from({length:1000},(_,i)=>trade(i+1,{SECID:TS[i%4]}))));
 s=await h.run();assert.equal(s.rows,1000);assert.equal(s.lastRecno,'1000');assert.equal(s.backlogPossible,true);assert.equal(h.calls[1].u.searchParams.get('reversed'),'0');assert.equal(h.calls[1].u.searchParams.has('recno'),false);
 h.responses.push(page([trade(1307),trade(1504)]));s=await h.run();assert.equal(s.rows,1002);assert.equal(h.calls[2].u.searchParams.get('recno'),'1000');assert.equal(h.calls[2].u.searchParams.get('next_trade'),'1');
 h.responses.push(page([]));s=await h.run();assert.equal(s.lastRecno,'1504');assert.equal(s.rows,1002);assert.equal(s.coverage,'fragment');
 for(let i=1;i<h.calls.length;i++)assert.ok(h.calls[i].clock-h.calls[i-1].clock>=12000);
 await h.recorder.close();
});
test('restart resumes from durable cursor, not newest probe, and no credentials persist',async t=>{
 const dir=rootFor(t),h=rig(t,dir);h.responses.push(page([trade(7)]));await h.start();await h.stable();await h.recorder.close();
 const b=rig(t,dir);b.responses.push(page([trade(19),trade(18)]));await b.start();let s=await b.stable();assert.equal(s.lastRecno,'7');assert.equal(s.rows,1);
 b.responses.push(page([trade(9),trade(18),trade(19)]));s=await b.run();assert.equal(b.calls[1].u.searchParams.get('recno'),'7');assert.equal(s.lastRecno,'19');assert.equal(s.rows,4);
 await b.recorder.close();
 const c=rig(t,dir);c.responses.push(page([trade(7)]));await c.start();s=await c.stable();assert.equal(s.state,'error');assert.equal(s.lastError.code,'change');assert.equal(c.clock.pending,0);
 await c.recorder.close();
});
test('conflicting second trade rolls back first inserted row and cursor together; global cap refuses the whole next page',async t=>{
 const dir=rootFor(t),h=rig(t,dir,{rowCap:3});
 h.responses.push(page([trade(8)]));await h.start();await h.stable();
 h.responses.push(page([trade(9),trade(10,{TRADENO:trade(8).TRADENO})]));
 let s=await h.run();assert.equal(s.state,'error');assert.equal(s.lastError.code,'conflict');
 let rs=(await h.api({action:'read',sessionId:A,ticker:TS[0]})).records;assert.deepEqual(rs.map(x=>x.recno),['8']);
 assert.equal((await h.api({action:'sessions'})).sessions[0].lastRecno,'8');
 h.responses.push(page([trade(12)]));await h.start();await h.run();
 h.responses.push(page([trade(9),trade(10),trade(12)]));s=await h.run();assert.equal(s.state,'error');assert.equal(s.lastError.code,'cap');assert.equal(s.lastRecno,'8');assert.equal(s.rows,1);
 await h.recorder.close();
});
test('duplicate/inclusive RECNO, wrong ticker, and new session are never appended; manual new date is separate',async t=>{
 const dir=rootFor(t),h=rig(t,dir);
 h.responses.push(page([trade(12)]));await h.start();await h.stable();
 h.responses.push(page([trade(12)]));let s=await h.run();assert.equal(s.lastError.code,'change');assert.equal(s.lastRecno,'12');
 for(const bad of [page([trade(13,{SECID:'RIH7'})]),page([trade(13,{TRADE_SESSION_DATE:B,TRADEDATE:B})],B)]){
   h.responses.push(page([trade(12)]));await h.start();await h.run();h.responses.push(bad);s=await h.run();assert.equal(s.state,'error');assert.equal(s.rows,1);
 }
 h.responses.push(page([trade(1,{TRADE_SESSION_DATE:B,TRADEDATE:B})],B));await h.start();s=await h.run();assert.equal(s.sessionId,B);assert.equal(s.rows,1);
 assert.deepEqual((await h.api({action:'sessions'})).sessions.map(x=>x.sessionId),[B,A]);
 await h.recorder.close();
});
test('Retry-After respected across stop/start, invalid payload backs off without advancing, auth rejection stops all polling',async t=>{
 const h=rig(t,rootFor(t));h.responses.push(page([trade(3)]));await h.start();await h.stable();
 h.responses.push(new Response('',{status:429,headers:{'Retry-After':'85'}}));let s=await h.run();assert.equal(s.state,'backoff');assert.equal(s.lastError.code,'rate');assert.equal(h.clock.waiting,85000);
 await h.api({action:'stop'});await h.start();assert.equal(h.clock.waiting,85000);assert.equal(h.calls.length,2);
 h.responses.push(page([trade(3)]));await h.run();
 h.responses.push(new Response('{"trades":"bad"}'));s=await h.run();assert.equal(s.state,'backoff');assert.equal(s.lastRecno,'3');assert.equal(h.clock.waiting,24000);
 h.responses.push(page([trade(4)]));s=await h.run();assert.equal(s.state,'recording');assert.equal(s.lastError,null);assert.equal(s.rows,2);assert.equal(h.clock.waiting,12000);
 h.responses.push(new Response('',{status:403}));s=await h.run();assert.equal(s.state,'error');assert.equal(s.running,false);assert.equal(s.lastError.code,'access');assert.equal(h.clock.pending,0);
 await h.recorder.close();
});
test('late response after stop or server close cannot write to disk or arm a new timer',async t=>{
 const dir=rootFor(t),h=rig(t,dir);let finish;
 h.responses.push(()=>new Promise(r=>{finish=r}));await h.start();assert.equal(h.calls.length,1);
 let s=await h.api({action:'stop'});assert.equal(s.running,false);assert.ok(h.calls[0].options.signal.aborted);
 finish(page([trade(20)]));await tick();await tick();
 assert.deepEqual((await h.api({action:'sessions'})).sessions,[]);assert.equal(h.clock.pending,0);
 h.responses.push(()=>new Promise(r=>{finish=r}));await h.start();h.clock.run();await tick();
 await h.recorder.close();finish(page([trade(21)]));await tick();await tick();assert.equal(h.clock.pending,0);
 await h.api({action:'status'},503);
 const b=rig(t,dir);assert.deepEqual((await b.api({action:'sessions'})).sessions,[]);await b.recorder.close();
});
test('two servers sharing a temporary archive cannot overwrite each other’s cursor',async t=>{
 const dir=rootFor(t),a=rig(t,dir),b=rig(t,dir);
 a.responses.push(page([trade(5)]));await a.start();await a.stable();
 b.responses.push(page([trade(5)]));await b.start();await b.stable();
 a.responses.push(page([trade(6)]));await a.run();b.responses.push(page([trade(7)]));const s=await b.run();
 assert.equal(s.state,'error');assert.equal(s.lastError.code,'conflict');assert.equal((await b.api({action:'sessions'})).sessions[0].lastRecno,'6');
 await a.recorder.close();await b.recorder.close();
});
test('unknown SQLite file rejected without replacing its data; service and status still work',async t=>{
 const dir=scratch(t),file=join(dir,'si-cluster-v9.sqlite3'),d=new DatabaseSync(file);
 d.exec("CREATE TABLE unrelated(note TEXT);INSERT INTO unrelated VALUES('keep');");d.close();
 const h=rig(t,dir);assert.equal((await h.get()).state,'idle');
 const r=await h.api({action:'start',token:TOKEN},503);assert.equal(r.code,'storage');assert.equal(h.calls.length,0);await h.recorder.close();
 const check=new DatabaseSync(file);assert.equal(check.prepare('SELECT note FROM unrelated').get().note,'keep');check.close();
});

test('uncommitted page and cursor remain invisible after forced termination of a fixture writer',async t=>{
 const dir=rootFor(t),h=rig(t,dir);h.responses.push(page([trade(80)]));await h.start();await h.stable();await h.recorder.close();
 // This short, foreground test child opens only the disposable DB. Force dirty pages out of
 // its tiny SQLite cache and terminate before COMMIT to exercise WAL recovery on next open.
 const script=`
 import {DatabaseSync} from 'node:sqlite';import {writeSync} from 'node:fs';
 const d=new DatabaseSync(process.argv[1]);
 d.exec('PRAGMA cache_size=2;PRAGMA synchronous=FULL;BEGIN IMMEDIATE');
 const put=d.prepare('INSERT INTO ticks VALUES (?,?,?,?,?)');
 for(let i=100;i<500;i++)put.run('2026-12-29',String(i).padStart(19,'0'),'SiH7',String(i+5000),'x'.repeat(1000));
 d.exec("UPDATE sessions SET last_id='499',n=401,n0=401 WHERE date='2026-12-29'");
 writeSync(1,'before-commit');process.kill(process.pid,'SIGKILL');`;
 const p=spawnSync(process.execPath,['--input-type=module','-e',script,join(dir,'si-cluster-v9.sqlite3')],{encoding:'utf8',timeout:12000,windowsHide:true});
 assert.equal(p.error,undefined);assert.equal(p.stdout,'before-commit');assert.ok(p.signal||p.status!==0);
 const b=rig(t,dir);const list=(await b.api({action:'sessions'})).sessions;
 assert.equal(list[0].rows,1);assert.equal(list[0].lastRecno,'80');
 const rr=await b.api({action:'read',sessionId:A,ticker:TS[0]});assert.deepEqual(rr.records.map(x=>x.recno),['80']);
 b.responses.push(page([trade(82)]));await b.start();await b.stable();b.responses.push(page([trade(82)]));const s=await b.run();assert.equal(s.lastRecno,'82');assert.equal(s.rows,2);
 await b.recorder.close();
});

test('periodic recent probe detects same-date cursor regression even after empty exclusive pages',async t=>{
 const h=rig(t,rootFor(t));h.responses.push(page([trade(30)]));await h.start();await h.stable();
 for(let i=0;i<24;i++){h.responses.push(page([]));const s=await h.run();assert.equal(s.lastRecno,'30');assert.equal(s.running,true)}
 h.responses.push(page([trade(2)]));const s=await h.run();
 assert.equal(h.calls.at(-1).u.searchParams.get('reversed'),'1');assert.equal(s.state,'error');assert.equal(s.lastError.code,'change');assert.equal(s.lastRecno,'30');
 await h.recorder.close();
});

test('full per-ticker CSV exceeds 12,000-row chart window, round-trips via local CSV importer, and never overwrites',async t=>{
 const dir=rootFor(t),h=rig(t,dir),base=9800000000000000000n;
 h.responses.push(page([trade(base,{BUYSELL:null,OPENPOSITION:null,OFFMARKETDEAL:null,SYSTIME:null})],A,true));
 await h.start();await h.stable();
 for(let i=0;i<12;i++){
   const many=Array.from({length:1000},(_,j)=>trade(base+BigInt(i*1000+j+1)));
   h.responses.push(page(many,A,true));await h.run();
 }
 h.responses.push(page([trade(base+12001n,{SECID:TS[1]})],A,true));const s=await h.run();assert.equal(s.rows,12002);
 const view=await h.api({action:'read',sessionId:A,ticker:TS[0]});assert.equal(view.total,12001);assert.equal(view.records.length,12000);assert.equal(view.truncated,true);
 await h.api({action:'export',sessionId:A,ticker:TS[2]},409);await h.api({action:'export',sessionId:B,ticker:TS[0]},404);
 await h.api({action:'export',sessionId:A,ticker:'../evil'},400);await h.api({action:'export',sessionId:A,ticker:TS[0],path:'../evil'},400);
 await h.api({action:'export',sessionId:A,ticker:TS[0],token:TOKEN},400);
 const before=h.calls.length;const ask={action:'export',sessionId:A,ticker:TS[0]},out=await h.api(ask);
 assert.equal(h.calls.length,before);assert.equal(out.rows,12001);assert.equal(out.firstRecno,String(base));assert.equal(out.lastRecno,String(base+12000n));
 assert.equal(out.sessionLastRecno,String(base+12001n));assert.equal(out.coverage,'fragment');assert.equal(dirname(out.path),join(dir,'exports'));
 assert.equal(basename(out.path),out.filename);assert.ok(out.filename.endsWith('.csv'));assert.equal(statSync(out.path).size,out.bytes);
 const raw=readFileSync(out.path,'utf8');assert.ok(!raw.includes(TOKEN));
 const lines=raw.trimEnd().split('\r\n'),head=lines.shift();assert.equal(lines.length,12001);
 const csv=createRequire(import.meta.url)('./public/source-localcsv.js'),fmt=csv.header(head);
 const first=Object.fromEntries(fmt.names.map((name,i)=>[name,csv.cells(lines[0],fmt.sep)[i]]));
 assert.equal(first.trade_session_date,A);assert.equal(first.source,'MOEX ISS');assert.equal(first.coverage,'fragment');
 for(const k of ['buysell','openposition','offmarketdeal','systime','oi_delta'])assert.equal(first[k],'');
 const parsed=csv.parseRows(lines,fmt,fmt.map,TS[0]);assert.equal(parsed.records.length,12001);assert.equal(parsed.skipped,0);assert.equal(parsed.foreign,0);
 assert.equal(parsed.records[0].recno,String(base));assert.equal(parsed.records.at(-1).recno,String(base+12000n));
 assert.equal(parsed.records[0].tradeno,String(base+120n));assert.equal(parsed.records[0].openposition,null);assert.equal(parsed.records[0].oi_delta,undefined);
 const again=await h.api(ask);assert.notEqual(out.path,again.path);assert.equal(readFileSync(out.path,'utf8'),raw);
 assert.equal(readFileSync(again.path,'utf8'),raw);assert.equal(readdirSync(dirname(out.path)).length,2);
 assert.equal((await h.get()).lastRecno,String(base+12001n));await h.recorder.close();
});

async function waitPart(dir){
 const exp=join(dir,'exports');
 for(let i=0;i<300;i++){
   if(existsSync(exp)&&readdirSync(exp).some(n=>n.endsWith('.part')))return;
   await new Promise(r=>setTimeout(r,1));
 }
 throw Error('test expected an in-progress .part');
}
test('CSV captures only committed prefix while later pages are appended; one export at a time',async t=>{
 const dir=rootFor(t),h=rig(t,dir,{exportChunkRows:1});
 h.responses.push(page(Array.from({length:1000},(_,i)=>trade(1000-i))));await h.start();await h.stable();
 const ask={action:'export',sessionId:A,ticker:TS[0]},work=h.api(ask);
 await waitPart(dir);assert.equal((await h.get()).exporting,true);
 await h.api(ask,409);
 h.responses.push(page([trade(1001)]));const s=await h.run();assert.equal(s.lastRecno,'1001');
 const snapshot=await work;assert.equal(snapshot.rows,1000);assert.equal(snapshot.sessionLastRecno,'1000');assert.equal(snapshot.lastRecno,'1000');
 const raw=readFileSync(snapshot.path,'utf8');assert.equal(raw.trimEnd().split('\r\n').length,1001);assert.equal((await h.get()).exporting,false);
 const later=await h.api(ask);assert.equal(later.rows,1001);assert.equal(later.lastRecno,'1001');
 await h.recorder.close();
});
test('aborted export never publishes a partial CSV or changes capture state',async t=>{
 const dir=rootFor(t),h=rig(t,dir,{exportChunkRows:1});
 h.responses.push(page(Array.from({length:1000},(_,i)=>trade(1000-i))));await h.start();await h.stable();
 const c=new AbortController(),work=h.api({action:'export',sessionId:A,ticker:TS[0]},409,{signal:c.signal});
 await waitPart(dir);c.abort();assert.equal((await work).code,'exportCancelled');
 assert.deepEqual(readdirSync(join(dir,'exports')),[]);const s=await h.get();assert.equal(s.running,true);assert.equal(s.rows,1000);assert.equal(s.exporting,false);
 await h.recorder.close();
});
test('export rejects alternate directory junction and malicious disk payload without publishing a CSV',async t=>{
 const dir=rootFor(t),h=rig(t,dir);
 h.responses.push(page([trade(5)]));await h.start();await h.stable();
 const outside=join(dirname(dir),'outside'),exp=join(dir,'exports');mkdirSync(outside);writeFileSync(join(outside,'marker.txt'),'safe');
 symlinkSync(outside,exp,process.platform==='win32'?'junction':'dir');
 const b={action:'export',sessionId:A,ticker:TS[0]};assert.equal((await h.api(b,503)).code,'exportFailed');assert.deepEqual(readdirSync(outside),['marker.txt']);
 // Unlink only the test-created junction, not its target.
 const {unlinkSync,rmdirSync}=await import('node:fs');if(process.platform==='win32')rmdirSync(exp);else unlinkSync(exp);
 await h.api({action:'stop'});const d=new DatabaseSync(join(dir,'si-cluster-v9.sqlite3'));
 const old=d.prepare('SELECT payload FROM ticks WHERE date=?').get(A);
 const bad=JSON.parse(old.payload);bad.source='=malicious';d.prepare('UPDATE ticks SET payload=? WHERE date=?').run(JSON.stringify(bad),A);d.close();
 assert.equal((await h.api(b,409)).code,'conflict');assert.deepEqual(readdirSync(exp),[]);assert.equal(readFileSync(join(outside,'marker.txt'),'utf8'),'safe');
 await h.recorder.close();
});

