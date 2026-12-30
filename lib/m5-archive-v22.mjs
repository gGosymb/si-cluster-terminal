/* Fixed, local, read-only view over the recorder's saved rows. No broker connection,
   backup/export, SQLite writes, database-supplied SQL or client-supplied paths. */
import {open,lstat,realpath} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {Worker,isMainThread,workerData,parentPort} from 'node:worker_threads';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const choices=['SiH7','CRH7','CNYRUBF','USDRUBF'],F='si-cluster-v9.sqlite3',CAP=25000,SESSION_CAP=1000000,MAX_FILE=1536*1024*1024,CAT_CAP=1200;
const day=s=>typeof s==='string'&&/^\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
const closeOK=s=>typeof s==='string'&&s.length===16&&day(s.slice(0,10))&&/^ (?:[01]\d|2[0-3]):[0-5][05]$/.test(s.slice(10));
const exchange=ms=>new Date(ms+10800000).toISOString().slice(0,16).replace('T',' ');
const instant=s=>Date.parse(s.replace(' ','T')+':00+03:00');
const strID=s=>typeof s==='string'&&/^[1-9]\d{0,18}$/.test(s),fold=p=>process.platform==='win32'?p.toLowerCase():p;
const errors={input:[400,'Недопустимый контракт, сессия или закрытие M5.'],absent:[404,'Архив записи не найден.'],unsafe:[403,'Файл локального архива не подтверждён.'],side:[409,'WAL-архив не открыт для безопасного чтения. Откройте штатный сервер записи, не запуская опрос, и повторите.'],unknown:[409,'Архив не прошёл проверку формата или согласованности.'],capacity:[413,'Окно или сессия превышают предел безопасного чтения. Частичный результат не показан.'],busy:[429,'Чтение архива уже выполняется или заняло слишком много времени. Повторите запрос.'],future:[400,'Пятиминутка ещё не завершена.']};
const fail=k=>{throw Object.assign(Error(k),{codeKey:k});},result=k=>({status:errors[k][0],data:{error:errors[k][1]}});
function valid(b){if(!b||typeof b!=='object'||Object.getPrototypeOf(b)!==Object.prototype||typeof b.action!=='string'||!choices.includes(b.ticker))return false;
 const ks={sessions:['action','ticker'],windows:['action','ticker','session'],read:['action','ticker','session','close']};
 return Object.hasOwn(ks,b.action)&&Object.keys(b).length===ks[b.action].length&&Object.keys(b).every(k=>ks[b.action].includes(k))&&(b.action==='sessions'||day(b.session))&&(b.action!=='read'||closeOK(b.close));}
const dyn=(s,n)=>Number.isSafeInteger(s)&&s>=0&&s<=n;
async function safeFile(base){
 try{const dir=await lstat(base);if(!dir.isDirectory()||dir.isSymbolicLink()||fold(await realpath(base))!==fold(base))fail('unsafe');}catch(e){if(e.code==='ENOENT')fail('absent');throw e;}
 const path=join(base,F);async function check(p,required=true){
  try{const st=await lstat(p);if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1||st.size>MAX_FILE||fold(await realpath(p))!==fold(p))fail('unsafe');return st;}catch(e){if(e.code==='ENOENT'){if(required)fail('absent');return null;}throw e;}
 }
 const st=await check(path),wal=await check(path+'-wal',false),shm=await check(path+'-shm',false),journal=await check(path+'-journal',false);
 if(journal&&journal.size)fail('side');
 const fh=await open(path,'r');let header=Buffer.alloc(100);try{const cur=await fh.stat();if(st.dev!==cur.dev||st.ino!==cur.ino||cur.nlink!==1)fail('unsafe');const {bytesRead}=await fh.read(header,0,100,0);if(bytesRead!==100||header.toString('ascii',0,16)!=='SQLite format 3\0')fail('unknown');}finally{await fh.close();}
 if((header[18]===2||header[19]===2)&&(!wal||!shm))fail('side');return path;
}
async function run(base,b){
 let db;try{
  if(!valid(b))fail('input');if(b.action==='read'&&instant(b.close)>Date.now())fail('future');
  const file=await safeFile(resolve(base)),{DatabaseSync}=require('node:sqlite');db=new DatabaseSync(file,{readOnly:true,allowExtension:false,timeout:600});
  db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; BEGIN;');
  if(db.prepare('PRAGMA application_id').get().application_id!==0x53494339||db.prepare('PRAGMA user_version').get().user_version!==1)fail('unknown');
  const names=db.prepare("SELECT name,type FROM sqlite_master WHERE name IN ('ticks','sessions','ix_ticker_ord')").all();
  if(!['ticks','sessions','ix_ticker_ord'].every((k,i)=>names.some(x=>x.name===k&&x.type===(i===2?'index':'table'))))fail('unknown');
  const cols=db.prepare('PRAGMA table_info(ticks)').all();if(cols.map(c=>c.name).join(',')!=='date,ord,ticker,trade_id,payload'||cols[0].pk!==1||cols[1].pk!==2)fail('unknown');
  const ticker=b.ticker,col=['n0','n1','n2','n3'][choices.indexOf(ticker)];
  if(b.action==='sessions'){
    const list=db.prepare('SELECT date,'+col+' AS n FROM sessions WHERE '+col+'>0 ORDER BY date DESC LIMIT 121').all();if(list.some(v=>!day(v.date)||!dyn(v.n,SESSION_CAP)))fail('unknown');
    return {status:200,data:{ticker,sessions:list.slice(0,120),more:list.length>120}};
  }
  const session=b.session,meta=db.prepare('SELECT '+col+' AS n,last_id FROM sessions WHERE date=?').get(session);
  if(!meta?.n)fail('absent');if(!dyn(meta.n,SESSION_CAP)||!strID(meta.last_id))fail('capacity');
  const count=db.prepare('SELECT count(*) AS n FROM (SELECT ord FROM ticks INDEXED BY ix_ticker_ord WHERE date=? AND ticker=? LIMIT 1000001)').get(session,ticker).n;
  if(count!==meta.n)fail(count>SESSION_CAP?'capacity':'unknown');
  const common=' FROM ticks INDEXED BY ix_ticker_ord WHERE date=? AND ticker=?',head={ticker,session,sessionRows:count,archiveLastRecno:meta.last_id,scope:'all-saved-in-selected-window',exchangeComplete:false};
  const days=new Map(),minutes=new Map();
  db.function('m5_close',{deterministic:true,directOnly:true},(d,t)=>{
    if(!days.has(d)){if(days.size>=32||!day(d))return null;days.set(d,true);}if(!days.get(d)||typeof t!=='string'||!/^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:[.,]\d{1,9})?$/.test(t))return null;
    const k=d+' '+t.slice(0,5);if(!minutes.has(k)){if(minutes.size>=6000)return null;minutes.set(k,exchange(Math.floor(instant(k)/300000)*300000+300000));}return minutes.get(k);
  });
  const colClock="m5_close(json_extract(payload,'$.tradedate'),json_extract(payload,'$.tradetime'))";
  const catalog=db.prepare('SELECT '+colClock+' AS close,count(*) AS n,min(ord) AS lo,max(ord) AS hi'+common+' GROUP BY 1 LIMIT 1201').all(session,ticker);
  if(catalog.length>CAT_CAP)fail('capacity');
  if(catalog.some(x=>!closeOK(x.close)||!dyn(x.n,SESSION_CAP)||!/^[0-9]{19}$/.test(x.lo)||!/^[0-9]{19}$/.test(x.hi))||catalog.reduce((a,x)=>a+x.n,0)!==count)fail('unknown');
  if(b.action==='windows')return {status:200,data:{...head,windows:catalog.filter(x=>instant(x.close)<=Date.now()).map(({close,n})=>({close,n})).sort((a,b)=>a.close.localeCompare(b.close))}};
  const found=catalog.find(x=>x.close===b.close),start=exchange(instant(b.close)-300000),d=start.slice(0,10),records=[];
  if(found&&found.n>CAP)fail('capacity');
  const sql='SELECT ord,trade_id,payload'+common+' AND ord>=? AND ord<=? AND '+colClock+'=? ORDER BY ord LIMIT ?';
  const stmt=db.prepare(sql);for(const v of (found?stmt.iterate(session,ticker,found.lo,found.hi,b.close,CAP+1):[])){
    if(records.length===CAP)fail('capacity');if(typeof v.payload!=='string'||v.payload.length>4000)fail('unknown');
    const r=JSON.parse(v.payload);if(!strID(r.recno)||r.recno.padStart(19,'0')!==v.ord||!strID(r.tradeno)||r.tradeno!==v.trade_id||r.secid!==ticker||r.trade_session_date!==session||r.tradedate!==d||!['B','S','?'].includes(r.buysell)||![null,0,1].includes(r.offmarketdeal)||r.openposition!==null&&(!Number.isSafeInteger(r.openposition)||r.openposition<0))fail('unknown');
    records.push(r);
  }
  if(records.length!==(found?.n||0))fail('unknown');
  const math=require('../public/m5-compare-v22.js'),model=math.compute({ticker,records,label:'Диск · MOEX ISS Promo · '+session},{session,close:b.close});
  return {status:200,data:{...head,close:b.close,matchedRows:records.length,cap:CAP,model}};
 }catch(e){return result(Object.hasOwn(errors,e.codeKey)?e.codeKey:e.code==='SQLITE_BUSY'?'busy':'unknown');}finally{try{db?.close();}catch{}}
}
if(!isMainThread&&workerData?.task==='archive-m5-v22')parentPort.postMessage(await run(workerData.root,workerData.request));
export function createM5Archive({root}){
 let busy=false;return {async handle(request){let b;try{b=await request.json();}catch{return Response.json(result('input').data,{status:400});}
   if(!valid(b))return Response.json(result('input').data,{status:400});if(busy)return Response.json(result('busy').data,{status:429});busy=true;let w,timer,aborted;
   try{const r=await new Promise((ok,no)=>{w=new Worker(new URL(import.meta.url),{workerData:{task:'archive-m5-v22',root,request:b},execArgv:[],resourceLimits:{maxOldGenerationSizeMb:160,maxYoungGenerationSizeMb:24}});w.once('message',ok);w.once('error',no);w.once('exit',()=>ok(result('unknown')));timer=setTimeout(()=>ok(result('busy')),18000);aborted=()=>ok(result('busy'));request.signal.addEventListener('abort',aborted,{once:true});if(request.signal.aborted)aborted();});return Response.json(r.data,{status:r.status});}
   catch{return Response.json(result('unknown').data,{status:409});}finally{clearTimeout(timer);if(aborted)request.signal.removeEventListener('abort',aborted);if(w)await w.terminate();busy=false;}}
 };
}
