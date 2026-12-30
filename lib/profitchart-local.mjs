/* Read-only browser bridge to a fixed subset of ProfitChart's TickData directories. */
import * as fs from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
const LIMIT=16*1024*1024, MAX_ENTRIES=20000, MAX_DATES=3660;
const FOLDERS=Object.freeze({
  SiH7:Object.freeze([Object.freeze(['Si_MOEX','2027-03'])]),
  CNYRUBF:Object.freeze([Object.freeze(['CNYRUBF_MOEX','2025']),Object.freeze(['CNYRUBF_MOEX','2026'])]),
  CRH7:Object.freeze([Object.freeze(['CNY_MOEX','2027-03'])]),
  USDRUBF:Object.freeze([])
});
const validDate=s=>typeof s==='string'&&/^\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
const nameRe=/^(\d{4})\.(\d{2})\.(\d{2})\.(zip|gz|gzip)$/i;
const fail=(code,msg)=>Object.assign(Error(msg),{status:code});
const stale=()=>fail(409,'Файл изменился или больше недоступен. Обновите список и повторите.');
const unsafe=()=>fail(403,'Переход по ссылке или недопустимое расположение архива. Доступ отключён.');
const cancelled=()=>fail(408,'Чтение отменено. Повторите вручную.');
const missing=e=>e?.code==='ENOENT'||e?.code==='ENOTDIR';
const samePath=(a,b)=>process.platform==='win32'?path.normalize(a).toLowerCase()===path.normalize(b).toLowerCase():a===b;
const inside=(root,p)=>{const rel=path.relative(root,p);return rel!==''&&rel!=='..'&&!rel.startsWith('..'+path.sep)&&!path.isAbsolute(rel)};
const idEqual=(a,b)=>a.dev===b.dev&&a.ino===b.ino;
const same=(a,b)=>idEqual(a,b)&&a.size===b.size&&a.mtimeNs===b.mtimeNs&&a.ctimeNs===b.ctimeNs&&a.nlink===b.nlink;
const stat=p=>fs.lstat(p,{bigint:true});
const version=s=>s.mtimeNs.toString();
const reply=(status,data)=>Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const checkSignal=signal=>{if(signal?.aborted)throw cancelled()};
const blocked=()=>fail(422,'Выбранная запись недоступна: файл отсутствует, дублируется, слишком велик или не является обычным дневным архивом.');
export function createProfitArchive({root}={}){
  if(typeof root!=='string'||!path.isAbsolute(root))throw TypeError('An absolute TickData root is required');
  const base=path.resolve(root);
  // Inspect each fixed component without following junctions/symlinks, including ancestors of the configured root.
  async function safeDir(parts,signal){
    checkSignal(signal);
    const dst=path.join(base,...parts);
    if(!inside(base,dst)&&!samePath(base,dst))throw unsafe();
    const prefix=path.parse(dst).root,items=dst.slice(prefix.length).split(path.sep).filter(Boolean);let p=prefix;
    for(const segment of items){
      checkSignal(signal);p=path.join(p,segment);
      let s;try{s=await stat(p)}catch(e){if(missing(e))return null;throw e}
      if(s.isSymbolicLink()||!s.isDirectory())throw unsafe();
      let real;try{real=await fs.realpath(p)}catch(e){if(missing(e))return null;throw e}
      if(!samePath(real,p))throw unsafe();
    }
    return dst;
  }
  async function safeFile(folder,name,signal){
    checkSignal(signal);const dest=path.join(folder,name);
    if(!inside(base,dest)||path.dirname(dest)!==folder||!nameRe.test(name))throw unsafe();
    let s;try{s=await stat(dest)}catch(e){if(missing(e))return null;throw e}
    // Hard links could bypass the directory restriction without a symlink.
    if(!s.isFile()||s.isSymbolicLink()||s.nlink!==1n)return null;
    let real;try{real=await fs.realpath(dest)}catch(e){if(missing(e))return null;throw e}
    if(!samePath(real,dest)||!inside(base,real))throw unsafe();
    return {dest,s};
  }
  async function scan(ticker,signal,onlyDate=null){
    const hits=new Map();let absent=0,unsafeDirs=0,entries=0;
    for(const parts of FOLDERS[ticker]){
      checkSignal(signal);let folder;
      try{folder=await safeDir(parts,signal)}catch(e){if(e?.status===403){unsafeDirs++;continue}throw e}
      if(!folder){absent++;continue}
      let names;try{names=await fs.opendir(folder)}catch(e){if(missing(e)){absent++;continue}throw e}
      try{
        for await(const entry of names){
          checkSignal(signal);if(++entries>MAX_ENTRIES)throw fail(413,'В локальном каталоге слишком много файлов. Просмотр остановлен.');
          const m=nameRe.exec(entry.name);if(!m)continue;const date=m.slice(1,4).join('-');if(!validDate(date)||onlyDate&&date!==onlyDate)continue;
          if(!hits.has(date))hits.set(date,[]);
          const list=hits.get(date);
          if(list.length>1)continue; // ambiguity tracked without reading additional duplicates
          let found=null;
          if(entry.isFile()&&!entry.isSymbolicLink()){
            // Revalidate the directory at file open (below); metadata list never reads bytes.
            try{found=await safeFile(folder,entry.name,signal)}catch(e){if(e?.status!==403)throw e}
          }
          list.push({date,parts,name:entry.name,found});
          if(hits.size>MAX_DATES)throw fail(413,'Слишком много дневных архивов. Просмотр остановлен.');
        }
      }catch(e){if(missing(e))throw stale();throw e}
    }
    return {hits,absent,unsafeDirs};
  }
  function entry(date,list){
    const file=list.length===1?list[0].found:null;
    const s=file?.s,bytes=s&&s.size<=BigInt(Number.MAX_SAFE_INTEGER)?Number(s.size):null;
    const readable=Boolean(s&&s.size>=2n&&s.size<=BigInt(LIMIT));
    return {date,bytes:bytes??null,mtime:s?version(s):null,readable,reason:list.length!==1?'duplicate':!s?'not-file':!readable?'size':null};
  }
  async function get(q,signal){
    const result=await scan(q.ticker,signal,q.date);
    if(result.unsafeDirs)throw unsafe();
    const list=result.hits.get(q.date),meta=list&&entry(q.date,list);
    if(!meta?.readable)throw blocked();
    if(meta.mtime!==q.mtime||meta.bytes!==q.bytes)throw stale();
    const item=list[0],folder=await safeDir(item.parts,signal);
    if(!folder)throw stale();
    const current=await safeFile(folder,item.name,signal);
    if(!current||!same(item.found.s,current.s))throw stale();
    const flags=constants.O_RDONLY|(constants.O_NOFOLLOW||0)|(constants.O_NONBLOCK||0);
    let fh;try{fh=await fs.open(current.dest,flags)}catch(e){if(missing(e)||e?.code==='ELOOP')throw stale();throw e}
    try{
      checkSignal(signal);
      const begin=await fh.stat({bigint:true});if(!begin.isFile()||!same(begin,current.s))throw stale();
      // Confirm opened inode matches the path after open before ever reading it.
      const parent=await safeDir(item.parts,signal);if(!parent)throw stale();const before=await safeFile(parent,item.name,signal);if(!before||!same(before.s,begin))throw stale();
      const data=Buffer.alloc(meta.bytes);let done=0;
      while(done<data.length){checkSignal(signal);const r=await fh.read(data,done,Math.min(data.length-done,256*1024),done);if(!r.bytesRead)throw stale();done+=r.bytesRead}
      const tail=Buffer.alloc(1);if((await fh.read(tail,0,1,data.length)).bytesRead)throw stale();
      const end=await fh.stat({bigint:true}),afterDir=await safeDir(item.parts,signal),after=afterDir&&await safeFile(afterDir,item.name,signal);
      if(!after||!same(end,begin)||!same(after.s,begin))throw stale();
      checkSignal(signal);
      if(data[0]!==31||data[1]!==139)throw fail(422,'Файл не является gzip-архивом TickData.');
      return {ticker:q.ticker,date:q.date,name:q.date.replace(/-/g,'.')+'.'+nameRe.exec(item.name)[4].toLowerCase(),bytes:meta.bytes,mtime:meta.mtime,encoding:'base64',data:data.toString('base64')};
    }finally{await fh.close()}
  }
  let reading=false;
  async function handle(request){
    if(request?.method!=='POST')return reply(405,{error:'Требуется POST.'});
    let q;try{q=await request.json()}catch{return reply(400,{error:'Неверный запрос.'})}
    if(!q||typeof q!=='object'||Array.isArray(q)||typeof q.ticker!=='string'||!Object.hasOwn(FOLDERS,q.ticker)||!['list','read'].includes(q.action))return reply(400,{error:'Неверный контракт или действие.'});
    const keys=Object.keys(q).sort().join(','),asRead=q.action==='read';
    if(asRead?(keys!=='action,bytes,date,mtime,ticker'||!validDate(q.date)||typeof q.mtime!=='string'||! /^-?\d{1,32}$/.test(q.mtime)||!Number.isSafeInteger(q.bytes)||q.bytes<2||q.bytes>LIMIT||FOLDERS[q.ticker].length===0):keys!=='action,ticker')return reply(400,{error:'Неверные поля запроса.'});
    // One bounded file at a time (even if called from multiple local tabs).
    if(asRead&&reading)return reply(429,{error:'Уже выполняется чтение архива. Повторите после завершения.'});
    if(asRead)reading=true;
    try{
      checkSignal(request.signal);
      if(asRead)return reply(200,await get(q,request.signal));
      const r=await scan(q.ticker,request.signal);
      return reply(200,{ticker:q.ticker,dates:[...r.hits.entries()].map(([d,list])=>entry(d,list)).sort((a,b)=>b.date.localeCompare(a.date)),missing:r.absent,unsafe:r.unsafeDirs,limitBytes:LIMIT,supported:FOLDERS[q.ticker].length>0});
    }catch(e){
      return reply(e?.status||503,{error:e?.status?e.message:'Локальный архив не удалось прочитать. Проверьте доступ к файлам и повторите.'});
    }finally{if(asRead)reading=false}
  }
  return Object.freeze({handle});
}
export const PROFIT_FILE_LIMIT=LIMIT;
