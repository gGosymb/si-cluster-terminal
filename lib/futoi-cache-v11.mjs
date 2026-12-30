/* Private, local read-only cache of explicitly downloaded official FUTOI historical aggregates. */
import {lstat,realpath,open} from 'node:fs/promises';
import {resolve,join} from 'node:path';
const families=Object.freeze({SiH7:'Si',CRH7:'CR',CNYRUBF:'CNYRUBF',USDRUBF:'USDRUBF'});
const LABEL='MOEX AlgoPack Promo · локальный исторический снимок', MAX=512*1024;
const fields=['sess_id','seqnum','tradedate','tradetime','ticker','clgroup','pos','pos_long','pos_short','pos_long_num','pos_short_num','systime','trade_session_date'];
const dateOK=s=>typeof s==='string'&&/^\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
const eqPath=(a,b)=>process.platform==='win32'?resolve(a).toLowerCase()===resolve(b).toLowerCase():resolve(a)===resolve(b);
const reply=(msg,status)=>Response.json({error:msg},{status});
const int=n=>Number.isSafeInteger(n), nonneg=n=>int(n)&&n>=0;
export function validateFutoiCache(packet,ticker,date){
 if(!Object.hasOwn(families,ticker)||!dateOK(date)||packet?.ticker!==ticker||packet.date!==date||packet.source!==LABEL||typeof packet.retrievedAt!=='string'||!Number.isFinite(Date.parse(packet.retrievedAt))||new Date(packet.retrievedAt).toISOString()!==packet.retrievedAt||!Array.isArray(packet.rows)||!packet.rows.length||packet.rows.length>600)throw Error('cache metadata');
 const rows=[], groups=new Map();
 for(const r of packet.rows){
  if(!r||Object.keys(r).some(k=>!fields.includes(k))||r.ticker!==families[ticker]||r.tradedate!==date||r.trade_session_date!==date||!['YUR','FIZ'].includes(r.clgroup)||!nonneg(r.sess_id)||!nonneg(r.seqnum)||!/^\d\d:\d\d:00$/.test(r.tradetime)||+r.tradetime.slice(0,2)>23||+r.tradetime.slice(3,5)>59||+r.tradetime.slice(3,5)%5!==0||!nonneg(r.pos_long)||!int(r.pos_short)||!int(r.pos)||!nonneg(r.pos_long_num)||!nonneg(r.pos_short_num)||typeof r.systime!=='string'||!/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(?:\.\d+)?$/.test(r.systime)||!Number.isFinite(Date.parse(r.systime.replace(' ','T')+'+03:00'))||Date.parse(r.systime.replace(' ','T')+'+03:00')<Date.parse(date+'T'+r.tradetime+'+03:00'))throw Error('cache row');
  const a=groups.get(r.tradetime)||[];a.push(r);groups.set(r.tradetime,a);
  rows.push(Object.fromEntries(fields.map(k=>[k,r[k]])));
 }
 for(const a of groups.values())if(a.length!==2||a[0].clgroup===a[1].clgroup||a[0].sess_id!==a[1].sess_id||a[0].seqnum!==a[1].seqnum||a[0].systime!==a[1].systime)throw Error('cache pair');
 return {ticker,date,source:LABEL,retrievedAt:packet.retrievedAt,rows};
}
export function createFutoiCache({root}){
 const base=resolve(root);
 return {async handle(request){
  let b;
  try{b=await request.json();}catch{return reply('Неверные параметры запроса.',400);}
  if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).some(k=>!['ticker','date'].includes(k))||!Object.hasOwn(families,b.ticker)||!dateOK(b.date))return reply('Неверные параметры запроса.',400);
  const file=join(base,b.ticker+'_'+b.date+'.json');let fh;
  try{
   const dir=await lstat(base);if(!dir.isDirectory()||dir.isSymbolicLink()||!eqPath(await realpath(base),base))return reply('Папка локального кэша не подтверждена.',403);
   const stat=await lstat(file);if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1||stat.size>MAX||!eqPath(await realpath(file),file))return reply('Файл локального кэша не подтверждён.',403);
   fh=await open(file,'r');const before=await fh.stat();if(before.size!==stat.size||before.ino!==stat.ino||before.dev!==stat.dev||before.nlink!==1)return reply('Файл изменился.',409);
   const bytes=Buffer.alloc(before.size);const {bytesRead}=await fh.read(bytes,0,bytes.length,0);const after=await fh.stat();
   if(bytesRead!==before.size||after.size!==before.size||after.mtimeMs!==before.mtimeMs)return reply('Файл изменился.',409);
   const p=validateFutoiCache(JSON.parse(bytes.toString('utf8')),b.ticker,b.date);
   return Response.json(p);
  }catch(e){return reply(e?.code==='ENOENT'?'Для этой даты сохранённого FUTOI нет.':'Сохранённые данные FUTOI не прошли проверку.',e?.code==='ENOENT'?404:503);}
  finally{if(fh)await fh.close().catch(()=>{});}
 }};
}