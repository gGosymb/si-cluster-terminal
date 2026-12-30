import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, truncate, symlink, link, rm, realpath, utimes} from 'node:fs/promises';
import {gzipSync} from 'node:zlib';
import os from 'node:os';
import path from 'node:path';
import {createProfitArchive,PROFIT_FILE_LIMIT} from './lib/profitchart-local.mjs';
import ui from './public/profitchart-local.js';
await import('./public/source-profitchart.js');
const {validList,bytesOf}=ui;
const testDay='2026-12-28',name='2026.12.28.zip';
function fixtureRecords(){
 const a=Buffer.alloc(50*40);
 for(let i=0;i<40;i++){const o=50*i,ask=i%2===0;
   a.writeInt32LE(1100000000+i,o); // 10:00:00.000...
   a.writeDoubleLE(ask?78001:78000,o+4);a.writeInt32LE(1,o+12);a.writeInt8(ask?1:-1,o+16);
   a.writeInt32LE(100+i,o+17);a.writeDoubleLE(78000,o+21);a.writeDoubleLE(78001,o+29);a.writeInt32LE(5,o+37);a.writeInt32LE(3,o+41);
 }return gzipSync(a);
}
async function env(t){
 const base=await realpath(os.tmpdir()),work=await mkdtemp(path.join(base,'si-pc-tests-')),root=path.join(work,'TickData');
 const folders={si:path.join(root,'Si_MOEX','2027-03'),cny25:path.join(root,'CNYRUBF_MOEX','2025'),cny26:path.join(root,'CNYRUBF_MOEX','2026'),old:path.join(root,'Si_MOEX','2026-12'),cr:path.join(root,'CNY_MOEX','2027-03')};
 t.after(async()=>{if(path.dirname(work)===base&&path.basename(work).startsWith('si-pc-tests-'))await rm(work,{recursive:true,force:true})});
 for(const p of Object.values(folders))await mkdir(p,{recursive:true});const h=createProfitArchive({root}),send=async(data,signal)=>{const r=await h.handle(new Request('http://127.0.0.1/api/profitchart-local',{method:'POST',body:JSON.stringify(data),signal}));return {status:r.status,...await r.json()}};
 const list=async(ticker='SiH7')=>send({action:'list',ticker});const read=async(meta,ticker='SiH7')=>send({action:'read',ticker,date:meta.date,bytes:meta.bytes,mtime:meta.mtime});
 return {...folders,work,root,h,list,read,send};
}
test('exact permitted folders; date parsing, old SI exclusion, truthful unsupported and empty',async t=>{
 const e=await env(t),payload=fixtureRecords();
 for(const f of [name,'2026.02.30.zip','2026.12.11.txt','other.zip'])await writeFile(path.join(e.si,f),payload);
 await writeFile(path.join(e.old,'2026.12.15.zip'),payload);
 await writeFile(path.join(e.cny25,'2025.11.27.zip'),payload);
 await writeFile(path.join(e.cny26,'2026.10.30.zip'),payload);
 const a=await e.list();assert.equal(a.status,200);assert.deepEqual(a.dates.map(r=>r.date),[testDay]);assert.equal(a.dates[0].bytes,payload.length);
 const c=await e.list('CNYRUBF');assert.deepEqual(c.dates.map(x=>x.date),['2026-10-30','2025-11-27']);
 assert.equal((await e.list('CRH7')).dates.length,0);assert.equal((await e.list('USDRUBF')).supported,false);
 for(const k of ['SI','SiZ6','constructor','../SiH7','SiH7\\..'])assert.equal((await e.list(k)).status,400);
 assert.ok(!JSON.stringify(a).includes(e.work));assert.equal((await e.send({action:'list',ticker:'SiH7',path:e.root})).status,400);
});
test('read stable confirmed version; decode using existing parser, no files written by API',async t=>{
 const e=await env(t),payload=fixtureRecords();await writeFile(path.join(e.si,name),payload);const j=validList(await e.list(),'SiH7'),meta=j.dates[0],r=await e.read(meta);assert.equal(r.status,200);assert.equal(r.name,name);assert.deepEqual(Buffer.from(bytesOf(r,'SiH7',meta)),payload);
 const file=new File([bytesOf(r,'SiH7',meta)],r.name);let d=await globalThis.SiProfitArchive.loadFiles([file],{start:'10:00',end:'10:00',offsetMin:180});assert.equal(d.records.length,40);assert.equal(d.unknown,0);assert.equal(d.knownOi,0);assert.equal(d.records[0].tradedate,testDay);d=await globalThis.SiProfitArchive.loadFiles([file],{start:'10:00',end:'10:00',continuous:true,offsetMin:240});assert.equal(d.knownOi,39);assert.equal(d.records[0].tradetime,'09:00:00.000');
});
test('reject modified file, truncated or non-gzip, and unsafe request shapes',async t=>{
 const e=await env(t),p=path.join(e.si,name);await writeFile(p,fixtureRecords());const meta=(await e.list()).dates[0];
 await utimes(p,new Date(2025,0,1),new Date(2025,0,1));assert.equal((await e.read(meta)).status,409);
 await writeFile(p,'plain text');const m=(await e.list()).dates[0];assert.equal((await e.read(m)).status,422);
 for(const date of ['2026-02-31','2026-12-28\\..','../fake','2026.12.28','2026-12-28\u0000'])assert.equal((await e.read({...m,date})).status,400);
 assert.equal((await e.send({action:'read',ticker:'SiH7',...m})).status,400);assert.equal((await e.send({action:'read',ticker:'SiH7',date:testDay,mtime:'0',bytes:PROFIT_FILE_LIMIT+1})).status,400);
});
test('size cap and ambiguous same day across known folders/extensions',async t=>{
 const e=await env(t),p=path.join(e.si,name);await writeFile(p,fixtureRecords());await truncate(p,PROFIT_FILE_LIMIT+1);const x=(await e.list()).dates[0];assert.equal(x.readable,false);assert.equal(x.reason,'size');
 await writeFile(path.join(e.cny25,name),fixtureRecords());await writeFile(path.join(e.cny26,name.replace('.zip','.gz')),fixtureRecords());const c=(await e.list('CNYRUBF')).dates[0];assert.equal(c.readable,false);assert.equal(c.reason,'duplicate');assert.equal((await e.read({date:testDay,mtime:'1',bytes:10},'CNYRUBF')).status,422);
});
test('symlink/junction and hard-link candidates cannot escape allowlist',async t=>{
 const e=await env(t),outside=path.join(e.work,'other'),payload=fixtureRecords();await mkdir(outside);const secret=path.join(outside,name);await writeFile(secret,payload);
 await link(secret,path.join(e.si,name));const hard=(await e.list()).dates[0];assert.equal(hard.readable,false);
 await symlink(outside,path.join(e.cny25,'link'),process.platform==='win32'?'junction':'dir'); // Nested dirs never traversed.
 await rm(e.cny26,{recursive:true});await symlink(outside,e.cny26,process.platform==='win32'?'junction':'dir');
 const a=await e.list('CNYRUBF');assert.equal(a.unsafe,1);assert.equal(a.dates.length,0);
 assert.equal((await e.read({date:testDay,bytes:payload.length,mtime:'0'},'CNYRUBF')).status,403);
 assert.ok(!JSON.stringify(a).includes(outside));
});
test('a configured folder may be absent, existing folder stays readable; abort is safe',async t=>{
 const e=await env(t);await rm(e.cny25,{recursive:true});await writeFile(path.join(e.cny26,name),fixtureRecords());const m=await e.list('CNYRUBF');assert.equal(m.missing,1);assert.equal(m.dates.length,1);assert.equal((await e.read(m.dates[0],'CNYRUBF')).status,200);
 const ctl=new AbortController();ctl.abort();assert.equal((await e.send({action:'list',ticker:'SiH7'},ctl.signal)).status,408);
});
test('UI validates exact response date, bytes and version; rejects wrong payload',()=>{
 const raw=fixtureRecords(),meta={date:testDay,mtime:'100',bytes:raw.length,readable:true},x={ticker:'SiH7',date:testDay,mtime:'100',bytes:raw.length,encoding:'base64',name,data:raw.toString('base64')};
 assert.equal(bytesOf(x,'SiH7',meta).length,raw.length);for(const y of [{...x,name:'../f.zip'},{...x,mtime:'99'},{...x,data:'AA=='},{...x,encoding:'hex'},{...x,bytes:PROFIT_FILE_LIMIT+1}])assert.throws(()=>bytesOf(y,'SiH7',meta));
 assert.throws(()=>validList({ticker:'SiH7',dates:[meta,meta],missing:0,unsafe:0,supported:true,limitBytes:PROFIT_FILE_LIMIT},'SiH7'));
});
