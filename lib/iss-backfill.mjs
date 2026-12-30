// Public delayed ISS or bearer-authenticated AlgoPack market data, only through the private terminal.
// Plan-entitled gateway reference: github.com/moexalgo/algopack-skills/blob/main/skills/algopack-market-data/references/market-data.md
// MOEX reference: docshub.moex.com/docs/protocols/ISS/futures/iss_engines_futures_markets_forts_trades
// Futures RECNO is the cursor, not the non-monotone exchange trade number.
const SYMBOLS=['SiH7','CRH7','CNYRUBF','USDRUBF'];
const FIELDS='SECID,BOARDNAME,TRADENO,RECNO,TRADE_SESSION_DATE,TRADEDATE,TRADETIME,PRICE,QUANTITY,BUYSELL,OPENPOSITION,OFFMARKETDEAL';
const PER_PAGE=1000,MAX_PAGES=4,MAX_KEY=8192,REQUEST_LIMIT=16384,PUBLIC_LIMIT=768;
const validKey=x=>typeof x==='string' && x.length>0 && x.length<=MAX_KEY && /^[A-Za-z0-9._~+\/-]+=*$/.test(x);
class Failure extends Error {constructor(status,message){super(message);this.status=status;}}
const bail=(s,m)=>{throw new Failure(s,m)};
const bad=()=>bail(502,'ISS вернул неподтверждённые или противоречивые данные. График не изменён.');
const reply=(object,status=200)=>Response.json(object,{status,headers:{'Cache-Control':'private, no-store, max-age=0','Pragma':'no-cache','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}});
const day=x=> typeof x==='string' && /^\d{4}-\d\d-\d\d$/.test(x) && Number.isFinite(Date.parse(x)) && new Date(x).toISOString().slice(0,10)===x;
const time=x=> typeof x==='string' && /^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?$/.test(x);
const validID=x=>typeof x==='string'&&/^[1-9]\d{0,18}$/.test(x);
const ID=x=>validID(x)?x:Number.isSafeInteger(x)&&x>0?String(x):null;
const compare=(a,b)=>a.length-b.length||(a===b?0:a>b?1:-1);
async function read(body,max,upstream){
  if(!body)upstream?bad():bail(400,'Пустой запрос.');
  const reader=body.getReader(),pieces=[];let total=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;
    if(total>max){void reader.cancel().catch(()=>{});upstream?bad():bail(413,'Слишком большой запрос.');}pieces.push(value);}}
  finally{reader.releaseLock();}
  const all=new Uint8Array(total);let n=0;for(const p of pieces){all.set(p,n);n+=p.length;}return new TextDecoder('utf-8',{fatal:true}).decode(all);
}
// Tokenize JSON strings and numbers separately. Preserve integer lexemes *before* JSON.parse
// so two nearby TRADENO/RECNO values above 2^53 never round to the same identity.
function lossless(s){return JSON.parse(s.replace(/"(?:\\[\s\S]|[^"\\])*"|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/g,m=>/^-?\d{16,}$/.test(m)?'"'+m+'"':m));}
function records(blob,ticker){
 const table=blob?.trades;if(!Array.isArray(table?.columns)||!Array.isArray(table.data)||table.data.length>PER_PAGE)bad();
 const cols=table.columns.map(k=>String(k).toUpperCase());if(new Set(cols).size!==cols.length)bad();
 for(const field of ['SECID','BOARDNAME','TRADENO','RECNO','TRADE_SESSION_DATE','TRADEDATE','TRADETIME','PRICE','QUANTITY'])if(!cols.includes(field))bad();
 return table.data.map(row=>{if(!Array.isArray(row)||cols.length!==row.length)bad();const x=Object.fromEntries(cols.map((k,i)=>[k,row[i]]));
   if(x.SECID!==ticker||x.BOARDNAME!=='RFUD')bail(409,'ISS не подтвердил точный контракт и режим RFUD. Подмена контракта исключена.');
   const recno=ID(x.RECNO),tradeno=ID(x.TRADENO);
   if(!recno||!tradeno||!day(x.TRADE_SESSION_DATE)||!day(x.TRADEDATE)||!time(x.TRADETIME)||!Number.isFinite(x.PRICE)||x.PRICE<=0||!Number.isSafeInteger(x.QUANTITY)||x.QUANTITY<=0)bad();
   return {secid:ticker,board:'RFUD',source:'MOEX ISS',trade_session_date:x.TRADE_SESSION_DATE,tradedate:x.TRADEDATE,tradetime:x.TRADETIME,
    tradeno,recno,price:x.PRICE,quantity:x.QUANTITY,buysell:['B','S'].includes(x.BUYSELL)?x.BUYSELL:'?',
    openposition:Number.isSafeInteger(x.OPENPOSITION)&&x.OPENPOSITION>=0?x.OPENPOSITION:null,oi_delta:null,
    offmarketdeal:x.OFFMARKETDEAL===0||x.OFFMARKETDEAL===1?x.OFFMARKETDEAL:null};});
}
// A current-session DATAVERSION may confirm that an empty continuation belongs to a new session.
// When previous_session=1, do not assume the version block refers to the previous session.
function versionDate(blob){
 const b=blob?.dataversion;if(!Array.isArray(b?.columns)||!Array.isArray(b.data))return null;
 const i=b.columns.findIndex(x=>String(x).toLowerCase()==='trade_session_date');if(i<0)return null;
 const dates=new Set(b.data.filter(r=>Array.isArray(r)&&r.length===b.columns.length&&day(r[i])).map(r=>r[i]));
 if(dates.size>1)bad();return dates.values().next().value??null;
}
function options(b){
 if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).some(k=>!['ticker','session','mode','after','sessionDate','key'].includes(k)))bail(400,'Параметры запроса ISS не поддерживаются.');
 if(Object.hasOwn(b,'key')&&!validKey(b.key))bail(400,'Для доступа AlgoPack укажите действительный токен Bearer без пробелов.');
 if(!SYMBOLS.includes(b.ticker)||!['current','previous'].includes(b.session)||!['recent','start','next'].includes(b.mode))bail(400,'Выберите точный контракт, сессию и способ чтения.');
 if(b.sessionDate!==undefined&&!day(b.sessionDate)||b.mode==='next'&&(!validID(b.after)||!day(b.sessionDate))||b.mode!=='next'&&b.after!==undefined)bail(400,'Продолжение требует RECNO и подтверждённой даты торговой сессии.');return b;
}
export async function fetchTrades(input,send=fetch,signal=AbortSignal.timeout(18000)){
 const o=options(input),all=[],byRec=new Map(),byNo=new Map();let cursor=o.after||null,sessionDate=o.sessionDate||null,duplicateCount=0,pages=0,stop='cap';
 const reverse=o.mode==='recent',authenticated=Object.hasOwn(o,'key');
 // Select the host once. A denied/invalid authenticated request can never degrade to public mode.
 const base=authenticated?'https://apim.moex.com/iss/engines/futures/markets/forts/boards/RFUD/securities/':'https://iss.moex.com/iss/engines/futures/markets/forts/securities/';
 const headers=authenticated?{Accept:'application/json',Authorization:'Bearer '+o.key}:{Accept:'application/json'};
 while(pages<(reverse?1:MAX_PAGES)){
  const u=new URL(base+o.ticker+'/trades.json');
  u.searchParams.set('iss.meta','off');u.searchParams.set('iss.only',authenticated&&o.session==='current'?'trades,dataversion':'trades');u.searchParams.set('trades.columns',FIELDS);u.searchParams.set('limit',String(PER_PAGE));
  u.searchParams.set('previous_session',o.session==='previous'?'1':'0');u.searchParams.set('reversed',reverse?'1':'0');
  if(cursor){u.searchParams.set('recno',cursor);u.searchParams.set('next_trade','1');}
  let res;try{res=await send(u.href,{method:'GET',headers,cache:'no-store',redirect:'error',credentials:'omit',signal});}catch{bail(502,'Не удалось связаться с ISS Мосбиржи. Попробуйте позже.');}
  if(!res.ok){if(res.body)void res.body.cancel().catch(()=>{});if(authenticated&&res.status===401)bail(401,'AlgoPack отклонил токен. Проверьте ключ и подключение.');if(res.status===401||res.status===403)bail(403,authenticated?'AlgoPack не разрешил доступ к этому набору. Проверьте тариф и права токена.':'ISS ограничил доступ к этому набору. Данные не получены.');if(res.status===429)bail(429,'ISS ограничил частоту запросов. Повторите позже.');bail(502,'ISS временно не вернул данные (HTTP '+res.status+').');}
  let table;try{table=lossless(await read(res.body,1024*1024,true));}catch{bad();}
  const rows=records(table,o.ticker);pages++;
  const publishedDate=authenticated&&o.session==='current'?versionDate(table):null;
  if(publishedDate){if(sessionDate&&sessionDate!==publishedDate)bail(409,'Дата торговой сессии сменилась. Выберите сессию заново.');sessionDate=publishedDate;}
  let prev=null,advanced=0;
  for(const r of rows){
   if(sessionDate&&r.trade_session_date!==sessionDate)bail(409,'Дата торговой сессии не совпала или сменилась. Выберите сессию заново.');
   sessionDate=r.trade_session_date;
   if(prev&&compare(r.recno,prev)*(reverse?-1:1)<0)bad();prev=r.recno;
   const sig=JSON.stringify(r);
   if(byRec.has(r.recno)){
    if(byRec.get(r.recno)!==sig)bad();duplicateCount++;continue;
   }
   // Unknown rows at or below an exclusive cursor cannot be verified against a prior batch.
   if(cursor&&compare(r.recno,cursor)<=0)bail(409,'ISS повторил или откатил RECNO. Продолжение не принято.');
   if(byNo.has(r.tradeno))bad();byRec.set(r.recno,sig);byNo.set(r.tradeno,r.recno);all.push(r);advanced++;
  }
  if(!rows.length){stop='empty-page';break;}if(!advanced){stop='repeated-page';break;}
  cursor=prev;
  if(reverse){stop='recent-window';break;}
  // Even a short nonempty page need not mean EOF. Seek the next exclusive RECNO.
 }
 if(reverse)all.reverse();
 return {ticker:o.ticker,session:o.session,sessionDate:sessionDate||null,mode:o.mode,access:authenticated?'authenticated':'public-delayed',delayMinutes:authenticated?null:15,
   coverage:'fragment',stop,pages,duplicates:duplicateCount,records:all,firstRecno:all[0]?.recno??null,lastRecno:all.at(-1)?.recno??o.after??null,
   next:!reverse&&stop==='cap'&&all.length?{after:cursor,sessionDate}:null};
}
export async function issBackfill(request,send=fetch){
 try{
  if(!request.headers.get('oai-authenticated-user-id')?.trim())bail(401,'Войдите в приватный терминал через ChatGPT.');
  if(request.method!=='POST'||new URL(request.url).search||request.headers.get('origin')!==new URL(request.url).origin||!['same-origin',null].includes(request.headers.get('sec-fetch-site'))||!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')||''))bail(403,'Откройте ISS из этого терминала.');
  if(Number(request.headers.get('content-length'))>REQUEST_LIMIT)bail(413,'Слишком большой запрос.');
  let body;try{const raw=await read(request.body,REQUEST_LIMIT,false);body=JSON.parse(raw);if((!body||typeof body!=='object'||!Object.hasOwn(body,'key'))&&new TextEncoder().encode(raw).byteLength>PUBLIC_LIMIT)bail(413,'Слишком большой запрос.');}catch(e){if(e instanceof Failure)throw e;bail(400,'Неверный формат запроса.');}
  const guard=AbortSignal.timeout(18000);const signal=typeof AbortSignal.any==='function'?AbortSignal.any([guard,request.signal]):guard;
  return reply(await fetchTrades(body,send,signal));
 }catch(e){return reply({error:e instanceof Failure?e.message:'Не удалось получить данные ISS.'},e instanceof Failure?e.status:502);}
}
