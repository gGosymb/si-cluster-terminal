// Fixed private read-only adapter for the market-wide ISS trades method, never a generic proxy.
// https://docshub.moex.com/docs/protocols/ISS/futures/iss_engines_futures_markets_forts_trades
export const TICKERS = Object.freeze(['SiH7','CRH7','CNYRUBF','USDRUBF']);
const HOST='https://apim.moex.com/iss/engines/futures/markets/forts/trades.json';
const COLS='SECID,BOARDNAME,TRADENO,RECNO,TRADE_SESSION_DATE,TRADEDATE,TRADETIME,PRICE,QUANTITY,BUYSELL,OPENPOSITION,OFFMARKETDEAL,SYSTIME';
const id=s=>typeof s==='string' && /^[1-9]\d{0,18}$/.test(s);
const intID=v=>id(v)?v:Number.isSafeInteger(v)&&v>0?String(v):null;
const day=s=>typeof s==='string'&&/^\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
const cmp=(a,b)=>a.length-b.length||(a<b?-1:a>b?1:0);
const messages={400:'Неверные параметры записи ISS.',401:'Требуется авторизация в терминале и действующий токен AlgoPack.',403:'Нет доступа к рыночному методу. Настройки и тариф AlgoPack не менялись.',404:'Рыночный метод не доступен через этот шлюз.',409:'Контракт, режим торгов, RECNO или торговая сессия не совпали. Запись приостановлена.',413:'Слишком большой запрос.',429:'Биржа ограничила частоту запросов. Продолжите вручную позже.',502:'Не получен проверяемый ответ ISS. Данные не изменены.'};
class Issue extends Error{constructor(status){super(messages[status]);this.status=status;}}
const fail=n=>{throw new Issue(n)};
async function bounded(body,limit,status){
 if(!body)fail(status);const reader=body.getReader(),parts=[];let total=0;
 try{for(;;){const {value,done}=await reader.read();if(done)break;total+=value.byteLength;if(total>limit){void reader.cancel().catch(()=>{});fail(status)}parts.push(value)}}finally{reader.releaseLock()}
 const bytes=new Uint8Array(total);let n=0;for(const p of parts){bytes.set(p,n);n+=p.length}return new TextDecoder('utf-8',{fatal:true}).decode(bytes);
}
const lex=s=>JSON.parse(s.replace(/"(?:\\[\s\S]|[^"\\])*"|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/g,m=>/^-?\d{16,}$/.test(m)?'"'+m+'"':m));
function input(q){
 if(!q||typeof q!=='object'||Array.isArray(q)||Object.keys(q).some(k=>!['mode','sessionDate','after','key'].includes(k))||
   typeof q.key!=='string'||!q.key.length||q.key.length>8192||!/^[A-Za-z0-9._~+\/-]+=*$/.test(q.key)||
   !['recent','start','next'].includes(q.mode)||q.sessionDate!==undefined&&!day(q.sessionDate)||
   (q.mode==='next'?!(id(q.after)&&day(q.sessionDate)):q.after!==undefined))fail(400);
 return q;
}
export async function readMarket(q,send=fetch,signal=AbortSignal.timeout(18000)){
 input(q);const u=new URL(HOST);
 u.search=new URLSearchParams({'securities':TICKERS.join(','),'previous_session':'0','reversed':q.mode==='recent'?'1':'0','limit':'1000','iss.meta':'off','iss.only':'trades,dataversion','trades.columns':COLS,'dataversion.columns':'trade_session_date'}).toString();
 if(q.mode==='next'){u.searchParams.set('recno',q.after);u.searchParams.set('next_trade','1')}
 let r;try{r=await send(u.href,{method:'GET',headers:{Accept:'application/json',Authorization:'Bearer '+q.key},cache:'no-store',credentials:'omit',redirect:'error',signal})}catch{fail(502)}
 if(!r.ok){void r.body?.cancel().catch(()=>{});fail([401,403,404,429].includes(r.status)?r.status:502)}
 let blob;try{blob=lex(await bounded(r.body,1048576,502))}catch{fail(502)}
 const t=blob?.trades;if(!Array.isArray(t?.columns)||!Array.isArray(t.data)||t.data.length>1000)fail(502);
 const cols=t.columns.map(x=>String(x).toUpperCase());if(new Set(cols).size!==cols.length||COLS.split(',').slice(0,9).some(c=>!cols.includes(c)))fail(502);
 let sessionDate=null,prev=null,duplicates=0;const records=[],byTrade=new Set();
 const dv=blob?.dataversion;
 if(dv){if(!Array.isArray(dv.columns)||!Array.isArray(dv.data))fail(502);
 const d=dv.columns.findIndex(x=>String(x).toLowerCase()==='trade_session_date');if(d>=0)for(const row of dv.data){
  if(!Array.isArray(row)||!day(row[d])||sessionDate&&sessionDate!==row[d])fail(502);sessionDate=row[d];}}
 for(const rr of t.data){
   if(!Array.isArray(rr)||rr.length!==cols.length)fail(502);const v=Object.fromEntries(cols.map((c,i)=>[c,rr[i]]));
   if(!TICKERS.includes(v.SECID)||v.BOARDNAME!=='RFUD')fail(409);
   const recno=intID(v.RECNO),tradeno=intID(v.TRADENO);
   if(!recno||!tradeno||!day(v.TRADE_SESSION_DATE)||!day(v.TRADEDATE)||typeof v.TRADETIME!=='string'||!/^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?$/.test(v.TRADETIME)||!Number.isFinite(v.PRICE)||v.PRICE<=0||!Number.isSafeInteger(v.QUANTITY)||v.QUANTITY<=0)fail(502);
   if(sessionDate&&sessionDate!==v.TRADE_SESSION_DATE||q.after&&cmp(recno,q.after)<=0)fail(409);sessionDate=v.TRADE_SESSION_DATE;
   const systime=typeof v.SYSTIME==='string'&&day(v.SYSTIME.slice(0,10))&&/^\d{4}-\d\d-\d\d (?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?$/.test(v.SYSTIME)?v.SYSTIME:null;
   const row={systime,source:'MOEX ISS',board:'RFUD',secid:v.SECID,trade_session_date:sessionDate,tradedate:v.TRADEDATE,tradetime:v.TRADETIME,tradeno,recno,price:v.PRICE,quantity:v.QUANTITY,buysell:['B','S'].includes(v.BUYSELL)?v.BUYSELL:'?',openposition:Number.isSafeInteger(v.OPENPOSITION)&&v.OPENPOSITION>=0?v.OPENPOSITION:null,offmarketdeal:[0,1].includes(v.OFFMARKETDEAL)?v.OFFMARKETDEAL:null,oi_delta:null};
   if(prev){const c=cmp(recno,prev.recno);if(!c){if(JSON.stringify(prev)!==JSON.stringify(row))fail(502);duplicates++;continue}if(c*(q.mode==='recent'?-1:1)<0)fail(409)}
   const tradeKey=v.SECID+'/'+tradeno;if(byTrade.has(tradeKey))fail(502);byTrade.add(tradeKey);prev=row;records.push(row);
 }
 if(!day(sessionDate))fail(502);if(q.sessionDate&&sessionDate!==q.sessionDate)fail(409);
 if(q.mode==='recent')records.reverse();
 return {version:1,access:'authenticated',mode:'market',requestMode:q.mode,coverage:'fragment',sessionDate,tickers:TICKERS,after:q.after??null,lastRecno:records.at(-1)?.recno??q.after??null,windowFull:t.data.length===1000,duplicates,records};
}
const json=(obj,status=200)=>Response.json(obj,{status,headers:{'Cache-Control':'private, no-store, max-age=0','Pragma':'no-cache','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}});
export async function issMulti(request,send=fetch){
 try{
 const u=new URL(request.url);if(!request.headers.get('oai-authenticated-user-id')?.trim())fail(401);
 if(request.method!=='POST'||u.search||request.headers.get('origin')!==u.origin||!['same-origin',null].includes(request.headers.get('sec-fetch-site'))||!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')||''))fail(403);
 if(Number(request.headers.get('content-length'))>16384)fail(413);
 let q;try{q=JSON.parse(await bounded(request.body,16384,413))}catch(e){if(e instanceof Issue)throw e;fail(400)}
 const guard=AbortSignal.timeout(18000),signal=AbortSignal.any?AbortSignal.any([request.signal,guard]):guard;
 return json(await readMarket(q,send,signal));
 }catch(e){const status=e instanceof Issue?e.status:502;return json({error:messages[status]},status)}
}
