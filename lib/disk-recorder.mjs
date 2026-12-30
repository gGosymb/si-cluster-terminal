// Local v9 collector. Only readMarket constructs authenticated MOEX requests.
// A validated page and its market-wide exclusive cursor advance in one SQLite transaction.
import {mkdirSync, existsSync} from 'node:fs';
import {resolve, join, dirname} from 'node:path';
import {randomUUID} from 'node:crypto';
import {mkdir, lstat, realpath, open as openFile, link, unlink} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {readMarket, TICKERS} from './iss-multi.mjs';

const require = createRequire(import.meta.url);
const APP_ID = 0x53494339, VERSION = 1, FILE = 'si-cluster-v9.sqlite3';
const emptyCounts = () => Object.fromEntries(TICKERS.map(t => [t, 0]));
const cmp = (a,b) => a.length-b.length || (a<b?-1:a>b?1:0);
const validID = x => typeof x==='string' && /^[1-9]\d{0,18}$/.test(x);
const validTime = x => typeof x==='string' && /^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?$/.test(x);
const validToken = x => typeof x==='string' && x.length>0 && x.length<=8192 && /^[A-Za-z0-9._~+\/-]+=*$/.test(x);
const validDate = x => typeof x==='string' && /^\d{4}-\d\d-\d\d$/.test(x) && Number.isFinite(Date.parse(x)) && new Date(x).toISOString().slice(0,10)===x;
const txt = {
 input:'Неверные параметры запроса.', method:'Нужен POST.', origin:'Нужен запрос из локального терминала.', size:'Слишком большой запрос.',
 busy:'Запись уже включена. Сначала остановите её.', closed:'Сервер записи закрыт.', missing:'Такой сессии в дисковом архиве нет.',
 access:'MOEX не подтвердил токен или право доступа. Запись остановлена.', unavailable:'Метод MOEX недоступен. Запись остановлена.',
 change:'Изменилась сессия, состав или порядок данных. Курсор не сдвинут. Проверьте сессию и запустите запись заново.',
 rate:'MOEX ограничил частоту запросов. Повтор после паузы.', network:'Нет проверенного ответа MOEX. Курсор сохранён; повтор после паузы.',
 storage:'Не удалось открыть или изменить дисковый архив. Проверьте место, права и версию Node.js (22.13+).',
 conflict:'Курсор в базе изменён другим процессом или возник конфликт идентификаторов. Порция не записана.',
 cap:'Достигнут лимит сделок дискового архива. Новая порция не записана; курсор сохранён.',
 delay:'MOEX запросил длительную паузу. Запись остановлена; повторите позже.',
 exportBusy:'Другой CSV уже формируется. Дождитесь окончания.', empty:'В выбранной сессии нет сохранённых сделок этого контракта.',
 exportFailed:'Не удалось сформировать CSV. Проверьте свободное место и права на папку exports; существующие файлы не изменены.',
 exportCancelled:'Формирование CSV отменено.'
};
const issue = (code,status=500) => Object.assign(new Error(txt[code]),{code,status,local:true});
const reply = (x,status=200) => Response.json(x,{status,headers:{'Cache-Control':'private, no-store, max-age=0','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}});
const summary = s => !s ? null : ({sessionId:s.date,sessionDate:s.date,firstRecno:s.first_id,lastRecno:s.last_id,rows:s.n,
 byTicker:Object.fromEntries(TICKERS.map((t,i)=>[t,s['n'+i]])),startedAt:s.started,updatedAt:s.updated,initialMode:s.seed,coverage:'fragment'});
function makeArchive(directory,cap) {
 const file=join(resolve(directory),FILE);
 let db=null, stmt=null;
 const open=(create=true)=>{
   if(db)return db;
   if(!create&&!existsSync(file))return null;
   let d;
   try {
     const {DatabaseSync}=require('node:sqlite');
     if(create)mkdirSync(resolve(directory),{recursive:true,mode:0o700});
     d=new DatabaseSync(file);
     d.exec('PRAGMA busy_timeout=1000; PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON;');
     const aid=d.prepare('PRAGMA application_id').get().application_id, ver=d.prepare('PRAGMA user_version').get().user_version;
     if(aid!==APP_ID||ver!==VERSION){
       if(!create||aid!==0||ver!==0||d.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'").get().n)throw issue('storage');
       // Both signature and schema are transactional. Never adopt another application's store.
       d.exec(`BEGIN IMMEDIATE;
        CREATE TABLE sessions(date TEXT PRIMARY KEY,seed TEXT NOT NULL,started TEXT NOT NULL,updated TEXT NOT NULL,
          first_id TEXT,last_id TEXT,n INTEGER NOT NULL,n0 INTEGER NOT NULL,n1 INTEGER NOT NULL,n2 INTEGER NOT NULL,n3 INTEGER NOT NULL) WITHOUT ROWID;
        CREATE TABLE ticks(date TEXT NOT NULL REFERENCES sessions(date),ord TEXT NOT NULL,ticker TEXT NOT NULL,trade_id TEXT NOT NULL,payload TEXT NOT NULL,
          PRIMARY KEY(date,ord),UNIQUE(date,ticker,trade_id)) WITHOUT ROWID;
        CREATE INDEX ix_ticker_ord ON ticks(date,ticker,ord);
        PRAGMA application_id=${APP_ID}; PRAGMA user_version=${VERSION}; COMMIT;`);
     }
     d.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;');
     const prep=sql=>d.prepare(sql);
     stmt={one:prep('SELECT * FROM sessions WHERE date=?'),all:prep('SELECT * FROM sessions ORDER BY date DESC'),
       findRow:prep('SELECT payload FROM ticks WHERE date=? AND ord=?'),
       count:prep('SELECT COALESCE(SUM(n),0) AS n FROM sessions'),
       insertSession:prep('INSERT INTO sessions VALUES (?,?,?,?,NULL,NULL,0,0,0,0,0)'),
       insertRow:prep('INSERT INTO ticks VALUES (?,?,?,?,?)'),
       update:prep('UPDATE sessions SET updated=?,first_id=?,last_id=?,n=?,n0=?,n1=?,n2=?,n3=? WHERE date=?'),
       read:prep('SELECT payload FROM ticks WHERE date=? AND ticker=? ORDER BY ord DESC LIMIT ?'),
       exportChunk:prep('SELECT ord,trade_id,payload FROM ticks WHERE date=? AND ticker=? AND ord>? AND ord<=? ORDER BY ord LIMIT ?')};
     db=d;return db;
   }catch{try{d?.close()}catch{}stmt=null;throw issue('storage',503)}
 };
 return {
   ensure:()=>open(true),
   one:date=>open(false)?summary(stmt.one.get(date)):null,
   list:()=>open(false)?stmt.all.all().map(summary):[],
   read:(date,ticker,limit)=>open(false)?stmt.read.all(date,ticker,limit).reverse().map(r=>JSON.parse(r.payload)):[],
   exportChunk:(date,ticker,after,upper,limit)=>open(false)?stmt.exportChunk.all(date,ticker,after,upper,limit):[],
   checkProbe(meta,batch){
     if(!meta?.lastRecno)return;
     const last=batch.records.at(-1)?.recno;
     if(!last||cmp(last,meta.lastRecno)<0)throw issue('change',409);
     // A probe never jumps the cursor, even if the whole latest window is newer.
     for(const r of batch.records){
       if(cmp(r.recno,meta.lastRecno)>0)break;
       if(meta.firstRecno && cmp(r.recno,meta.firstRecno)<0)continue;
       if(stmt.findRow.get(meta.sessionId,r.recno.padStart(19,'0'))?.payload!==JSON.stringify(r))throw issue('conflict',409);
     }
   },
   commit(date,expected,records,mode,now){
     const d=open(true);
     try{
       d.exec('BEGIN IMMEDIATE');
       let row=stmt.one.get(date);
       if(!!row!==!!expected || row&&(row.last_id!==expected.lastRecno||row.n!==expected.rows))throw issue('conflict',409);
       if(records.length&&stmt.count.get().n+records.length>cap)throw issue('cap',507);
       if(!row){stmt.insertSession.run(date,mode,now,now);row=stmt.one.get(date)}
       const counts=TICKERS.map((_,i)=>row['n'+i]);
       let last=row.last_id;
       for(const r of records){
         if(r.trade_session_date!==date||(last&&cmp(r.recno,last)<=0))throw issue('change',409);
         counts[TICKERS.indexOf(r.secid)]++;
         stmt.insertRow.run(date,r.recno.padStart(19,'0'),r.secid,r.tradeno,JSON.stringify(r));last=r.recno;
       }
       stmt.update.run(now,row.first_id??records[0]?.recno??null,last,row.n+records.length,...counts,date);
       const result=summary(stmt.one.get(date));
       d.exec('COMMIT');return result;
     }catch(e){
       try{d.exec('ROLLBACK')}catch{}
       if(e?.local)throw e;
       if(e?.errcode===1555||e?.errcode===2067)throw issue('conflict',409);
       throw issue('storage',503);
     }
   },
   close:()=>{db?.close();db=null;stmt=null}
 };
}
// v9 uses append-only tick rows. A snapshot of the session's upper market RECNO
// therefore freezes the exported set without blocking later inserts.
const CSV_HEAD='source,board,secid,trade_session_date,tradedate,tradetime,tradeno,recno,price,quantity,buysell,openposition,offmarketdeal,oi_delta,systime,coverage\r\n';
const cell=x=>x==null?'':/[,"\r\n]/.test(String(x))?'"'+String(x).replaceAll('"','""')+'"':String(x);
function exportRow(raw,date,ticker,after,upper){
 const r=JSON.parse(raw.payload);
 if(!r||r.source!=='MOEX ISS'||r.board!=='RFUD'||r.secid!==ticker||r.trade_session_date!==date||!validDate(r.tradedate)||!validTime(r.tradetime)||
  !validID(r.tradeno)||r.tradeno!==raw.trade_id||!validID(r.recno)||r.recno.padStart(19,'0')!==raw.ord||raw.ord<=after||raw.ord>upper||
  !Number.isFinite(r.price)||r.price<=0||!Number.isSafeInteger(r.quantity)||r.quantity<=0||!['B','S','?'].includes(r.buysell)||
  (r.openposition!==null&&(!Number.isSafeInteger(r.openposition)||r.openposition<0))||![null,0,1].includes(r.offmarketdeal)||r.oi_delta!==null||
  (r.systime!==null&&(typeof r.systime!=='string'||!validDate(r.systime.slice(0,10))||r.systime[10]!==' '||!validTime(r.systime.slice(11)))))throw issue('conflict',409);
 const line=[r.source,r.board,r.secid,r.trade_session_date,r.tradedate,r.tradetime,r.tradeno,r.recno,r.price,r.quantity,
   r.buysell==='?'?null:r.buysell,r.openposition,r.offmarketdeal,r.oi_delta,r.systime,'fragment'].map(cell).join(',')+'\r\n';
 return {recno:r.recno,line};
}
async function exportDir(directory) {
 const base=await realpath(resolve(directory)),child=join(base,'exports');
 try{await mkdir(child,{mode:0o700})}catch(e){if(e.code!=='EEXIST')throw e}
 const st=await lstat(child);
 if(!st.isDirectory()||st.isSymbolicLink())throw issue('exportFailed',503);
 const canonical=await realpath(child),fold=x=>process.platform==='win32'?x.toLowerCase():x;
 if(fold(dirname(canonical))!==fold(base)||fold(canonical)!==fold(child))throw issue('exportFailed',503);
 return child;
}
async function exportCSV({archive,directory,snapshot,ticker,exportedAt,chunkRows,check}){
 const rows=snapshot.byTicker[ticker],upper=snapshot.lastRecno?.padStart(19,'0');
 if(!Number.isSafeInteger(rows)||rows<1||!validID(snapshot.lastRecno))throw issue('empty',409);
 const dir=await exportDir(directory),filename='MOEX_ISS_'+snapshot.sessionId+'_'+ticker+'_'+exportedAt.replace(/[-:.]/g,'')+'_'+randomUUID()+'.csv';
 const path=join(dir,filename),part=path+'.part';
 let fd,owned=false,firstRecno=null,lastRecno=null,after='0'.repeat(19),n=0;
 try{
   check();fd=await openFile(part,'wx',0o600);owned=true;
   // UTF-8 CRLF CSV. IDs stay decimal text, never JS Number or Excel formula.
   await fd.writeFile(CSV_HEAD,'utf8');
   while(n<rows){
     check();
     const page=archive.exportChunk(snapshot.sessionId,ticker,after,upper,chunkRows);
     if(!page.length||page.length>rows-n)throw issue('conflict',409);
     const lines=[];
     for(const raw of page){
       const r=exportRow(raw,snapshot.sessionId,ticker,after,upper);
       firstRecno??=r.recno;lastRecno=r.recno;after=raw.ord;n++;lines.push(r.line);
     }
     await fd.writeFile(lines.join(''),'utf8');
   }
   check();
   // Count mismatch (e.g. unexpected extra rows under the same RECNO range)
   // must not silently produce a misleading snapshot.
   if(archive.exportChunk(snapshot.sessionId,ticker,after,upper,1).length)throw issue('conflict',409);
   await fd.sync();const bytes=(await fd.stat()).size;await fd.close();fd=null;check();
   // Atomic publication without replacing a pre-existing filename. If a
   // filesystem cannot hard-link, fail safely instead of overwriting.
   await link(part,path);
   return {sessionId:snapshot.sessionId,sessionDate:snapshot.sessionDate,ticker,rows:n,firstRecno,lastRecno,
     sessionLastRecno:snapshot.lastRecno,exportedAt,filename,path,bytes,coverage:'fragment'};
 }finally{
   if(fd)try{await fd.close()}catch{}
   if(owned)try{await unlink(part)}catch{}
 }
}
const ownKeys=(x,allowed)=>x&&Object.getPrototypeOf(x)===Object.prototype && Object.keys(x).every(k=>allowed.includes(k));
async function getInput(req){
 if(req.method!=='POST')throw issue('method',405);
 const url=new URL(req.url);
 if(url.search||!req.headers.get('oai-authenticated-user-id')?.trim()||req.headers.get('origin')!==url.origin ||
   ![null,'same-origin'].includes(req.headers.get('sec-fetch-site'))||!/^application\/json(?:\s*;|$)/i.test(req.headers.get('content-type')||'')) throw issue('origin',403);
 const limit=16384;
 if(Number(req.headers.get('content-length'))>limit)throw issue('size',413);
 const reader=req.body?.getReader();
 if(!reader)throw issue('input',400);
 let size=0;const parts=[];
 try{for(;;){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;if(size>limit){void reader.cancel().catch(()=>{});throw issue('size',413)}parts.push(value)}}finally{reader.releaseLock()}
 try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(parts,size)))}catch{throw issue('input',400)}
}

export function createDiskRecorder({directory,upstreamFetch=globalThis.fetch,pollMs=12000,rowCap=1000000,
 clock=Date.now,setTimer=setTimeout,clearTimer=clearTimeout,exportChunkRows=2000}={}){
 if(typeof directory!=='string'||!directory.trim()||typeof upstreamFetch!=='function'||!Number.isInteger(pollMs)||pollMs<10000||pollMs>12000||
   !Number.isSafeInteger(rowCap)||rowCap<1||!Number.isSafeInteger(exportChunkRows)||exportChunkRows<1||exportChunkRows>4000)throw new TypeError('Invalid local recorder configuration');
 const archive=makeArchive(directory,rowCap);
 let running=false,closed=false,state='idle',generation=0,mode='recent',token=null,active=null,lastError=null,ctrl=null,timer=null,
   lastPollAt=null,lastSuccessAt=null,nextPollAt=null,lastProbe=0,failures=0,backlogPossible=false,notBefore=0;
 let exporting=null;
 const iso=()=>new Date(clock()).toISOString();
 function status(){return {running,state,sessionId:active?.sessionId??null,sessionDate:active?.sessionDate??null,lastRecno:active?.lastRecno??null,
   rows:active?.rows??0,byTicker:active?.byTicker??emptyCounts(),rowCap,pollMs,lastPollAt,nextPollAt,lastSuccessAt,lastError,
   backlogPossible,exporting:!!exporting,coverage:'fragment',tickers:TICKERS}}
 function halt(to='stopped',err=null){
   ++generation;running=false;token=null;clearTimer(timer);timer=null;nextPollAt=null;
   ctrl?.abort();ctrl=null;state=to;lastError=err?{code:err,message:txt[err]}:null;
 }
 function queue(g,delay){
   if(!running||g!==generation)return;
   notBefore=Math.max(notBefore,clock()+delay);delay=Math.max(0,notBefore-clock());nextPollAt=new Date(clock()+delay).toISOString();
   timer=setTimer(()=>{timer=null;void cycle(g)},delay);timer?.unref?.();
 }
 async function cycle(g){
   if(g!==generation||!running)return;
   nextPollAt=null;lastPollAt=iso();notBefore=clock()+pollMs;const c=new AbortController();ctrl=c;
   const signal=AbortSignal.any([c.signal,AbortSignal.timeout(18000)]);
   const probe=!active||clock()-lastProbe>=300000;
   const q=probe?{mode:'recent',...(active?{sessionDate:active.sessionId}:{})}:
      active.lastRecno?{mode:'next',sessionDate:active.sessionId,after:active.lastRecno}:{mode:'start',sessionDate:active.sessionId};
   let retry=0,delay=pollMs;
   try{
     const send=async(url,options)=>{
       const r=await upstreamFetch(url,options);
       if(r.status===429||r.status===503){
         const h=r.headers.get('retry-after')?.trim();if(h){
           const numeric=/^\d+$/.test(h);const value=numeric?Number(h)*1000:Date.parse(h)-clock();
           if(value>0)retry=value;
         }
       }return r;
     };
     const b=await readMarket({...q,key:token},send,signal);
     if(!running||generation!==g)return;
     if(signal.aborted)throw issue('network',502);
     const now=iso();
     if(probe){
       lastProbe=clock();
       const stored=archive.one(b.sessionDate);
       if(active && (!stored||stored.rows!==active.rows||stored.lastRecno!==active.lastRecno))throw issue('conflict',409);
       if(stored){active=stored;archive.checkProbe(stored,b);}
       else active=archive.commit(b.sessionDate,null,mode==='recent'?b.records:[],mode,now);
       backlogPossible=!!stored?.lastRecno && !!b.lastRecno && cmp(b.lastRecno,stored.lastRecno)>0 || !stored&&mode==='start'&&b.records.length>0;
     }else{
       active=archive.commit(b.sessionDate,active,b.records,mode,now);
       backlogPossible=b.windowFull;
     }
     lastSuccessAt=now;state='recording';lastError=null;failures=0;
   }catch(e){
     if(!running||generation!==g)return;
     const n=e?.status, code=e?.local?e.code:({401:'access',403:'access',404:'unavailable',409:'change',429:'rate',502:'network'})[n]||'storage';
     if(!['rate','network'].includes(code)){halt('error',code);return}
     if(retry>24*60*60*1000){halt('error','delay');return}
     failures=Math.min(8,failures+1);delay=Math.max(retry,Math.min(300000,pollMs*2**failures));
     lastError={code,message:txt[code]};state='backoff';
   }finally{
     if(g===generation&&running){ctrl=null;queue(g,delay)}
   }
 }
 return {
   async handle(req){
     try{
       if(closed)throw issue('closed',503);
       const b=await getInput(req);if(closed)throw issue('closed',503);
       if(!ownKeys(b,['action','mode','token','ticker','sessionId','limit']))throw issue('input',400);
       const only=(...a)=>{if(!ownKeys(b,['action',...a]))throw issue('input',400)};
       switch(b.action){
        case 'status':only();return reply(status());
        case 'stop':only();halt();return reply(status());
        case 'start':{
         only('token','mode');if(!validToken(b.token)||b.mode!==undefined&&!['recent','start'].includes(b.mode))throw issue('input',400);
         if(running)throw issue('busy',409);
         archive.ensure();active=null;mode=b.mode??'recent';token=b.token;failures=0;lastProbe=0;
         state='starting';running=true;lastError=null;lastPollAt=null;lastSuccessAt=null;nextPollAt=null;backlogPossible=false;
         const g=++generation;if(clock()<notBefore)queue(g,notBefore-clock());else void cycle(g);return reply(status());
        }
        case 'sessions':only();return reply({sessions:archive.list(),tickers:TICKERS,coverage:'fragment',rowCap});
        case 'read':{
         only('sessionId','ticker','limit');
         const limit=b.limit===undefined?12000:b.limit;
         if(!validDate(b.sessionId)||!TICKERS.includes(b.ticker)||!Number.isSafeInteger(limit)||limit<1||limit>12000)throw issue('input',400);
         const s=archive.one(b.sessionId);if(!s)throw issue('missing',404);
         const total=s.byTicker[b.ticker],records=archive.read(b.sessionId,b.ticker,limit);
         return reply({sessionId:s.sessionId,sessionDate:s.sessionDate,ticker:b.ticker,records,total,truncated:total>records.length,coverage:'fragment'});
        }
        case 'export':{
         only('sessionId','ticker');
         if(!validDate(b.sessionId)||!TICKERS.includes(b.ticker))throw issue('input',400);
         if(exporting)throw issue('exportBusy',409);
         const snapshot=archive.one(b.sessionId);if(!snapshot)throw issue('missing',404);
         if(!snapshot.byTicker[b.ticker])throw issue('empty',409);
         const check=()=>{if(closed||req.signal.aborted)throw issue('exportCancelled',409)};
         check();
         const task=exportCSV({archive,directory,snapshot,ticker:b.ticker,exportedAt:iso(),chunkRows:exportChunkRows,check});exporting=task;
         try{return reply(await task)}catch(e){throw e?.local?e:issue('exportFailed',503)}finally{if(exporting===task)exporting=null}
        }
        default:throw issue('input',400);
       }
     }catch(e){const code=e?.local?e.code:'storage';return reply({error:txt[code],code},e?.local?e.status:503)}
   },
   async close(){if(!closed){closed=true;halt();if(exporting)try{await exporting}catch{}archive.close()}}
 };
}

