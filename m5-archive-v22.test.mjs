import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,link,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {createM5Archive} from './lib/m5-archive-v22.mjs';
const date='2000-01-04',ticker='SiH7';
async function prep(t,n=4){const root=await mkdtemp(join(tmpdir(),'si-m5-ro-')),f=join(root,'si-cluster-v9.sqlite3'),db=new DatabaseSync(f);t.after(()=>rm(root,{recursive:true,force:true}));db.exec('PRAGMA application_id=1397310265;PRAGMA user_version=1; CREATE TABLE sessions(date TEXT PRIMARY KEY, n0 INTEGER,n1 INTEGER,n2 INTEGER,n3 INTEGER,last_id TEXT);CREATE TABLE ticks(date TEXT,ord TEXT,ticker TEXT,trade_id TEXT,payload TEXT,PRIMARY KEY(date,ord)) WITHOUT ROWID;CREATE INDEX ix_ticker_ord ON ticks(date,ticker,ord);BEGIN');
 const ins=db.prepare('INSERT INTO ticks VALUES (?,?,?,?,?)');let last;
 for(let i=0;i<n;i++){last=String(9000000000000000000n+BigInt(i));const d=n===4&&i<2?'2000-01-03':date;
 const clock=n===4?['23:59:59.000000001','23:59:59.999999999','00:00:00','00:00:01'][i]:'00:00:01';
 ins.run(date,last,ticker,last,JSON.stringify({secid:ticker,board:'RFUD',source:'MOEX ISS',trade_session_date:date,tradedate:d,tradetime:clock,tradeno:last,recno:last,price:100+i%2,quantity:i%4+1,buysell:'B',openposition:100+i,offmarketdeal:0}));}
 db.prepare('INSERT INTO sessions VALUES (?,?,?,?,?,?)').run(date,n,0,0,0,last);db.exec('COMMIT');db.close();
 const app=createM5Archive({root}),call=async b=>{const r=await app.handle(new Request('http://127.0.0.1/api/m5-archive',{method:'POST',body:JSON.stringify(b)}));return {status:r.status,...await r.json()};};return {root,f,call};}
const req=(action,close)=>({action,ticker,...action!=='sessions'&&{session:date},...close&&{close:date+' '+close}});
test('read-only catalog and whole saved M5 separate trade session from civil date; no raw ticks or future leakage',async t=>{
 const {call,f}=await prep(t),before=await readFile(f);
 const s=await call(req('sessions'));assert.deepEqual(s.sessions,[{date,n:4}]);
 const w=await call(req('windows'));assert.deepEqual(w.windows,[{close:date+' 00:00',n:2},{close:date+' 00:05',n:2}]);assert.equal(w.sessionRows,4);
 const a=await call(req('read','00:00'));assert.equal(a.status,200);assert.equal(a.matchedRows,2);assert.equal(a.model.total.volume,3);assert.equal(a.model.total.strict.net,1);assert.equal(a.model.quality.lastRecno,'9000000000000000001');assert.equal(a.exchangeComplete,false);assert.equal(a.records,undefined);assert.equal(a.model.levels.length,2);
 const b=await call(req('read','00:05'));assert.equal(b.model.total.volume,7);assert.equal(b.model.total.strict.known,1);assert.deepEqual(before,await readFile(f));
 const z=await call(req('read','00:10'));assert.equal(z.matchedRows,0);assert.equal(z.model.total.strict.net,null);assert.equal(z.exchangeComplete,false);
 assert.equal((await call({...req('read','00:05'),close:'2999-01-04 00:05'})).status,400);
});
test('action type, session, ticker and client override refused',async t=>{const {call}=await prep(t);
 for(const q of [{...req('windows'),action:['windows']},{...req('windows'),root:'elsewhere'},{...req('windows'),sql:'SELECT 1'},{...req('windows'),ticker:'__proto__'},{...req('read','00:05'),close:'2000-01-05 00:03'},{...req('windows'),session:'2000-02-31'}])assert.equal((await call(q)).status,400);
});
test('malformed time cannot silently disappear from whole-window results',async t=>{const {call,f}=await prep(t);const db=new DatabaseSync(f);db.prepare("UPDATE ticks SET payload=replace(payload,'23:59:59.999999999','23:59:xx') WHERE ord='9000000000000000001'").run();db.close();
 for(const q of [req('windows'),req('read','00:00')])assert.equal((await call(q)).status,409);
});
test('excessive M5 rejected as a whole; no silent cap at preview size',async t=>{const {call}=await prep(t,25001);const c=await call(req('windows'));assert.equal(c.windows[0].n,25001);const r=await call(req('read','00:05'));assert.equal(r.status,413);assert.equal(r.model,undefined);});
test('hard-linked database not opened; bogus application identity not interpreted',async t=>{const {call,f,root}=await prep(t);const db=new DatabaseSync(f);db.exec('PRAGMA application_id=123');db.close();assert.equal((await call(req('sessions'))).status,409);await link(f,join(root,'second.sqlite'));assert.equal((await call(req('sessions'))).status,403);});
