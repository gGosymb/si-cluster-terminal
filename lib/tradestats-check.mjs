// Fixed, read-only futures SuperCandles route. Source schema and offset pagination:
// https://github.com/moexalgo/algopack-skills/blob/main/skills/algopack-supercandles/references/supercandles.md
// https://github.com/moexalgo/moexalgo.github.io/blob/main/docs/description/supercandles.md#фьючерсы
const TICKERS=['SiH7','CRH7','CNYRUBF','USDRUBF'];
const FIELDS=['trades','vol','trades_b','trades_s','vol_b','vol_s','oi_close'];
const DAY=86400000,GRACE=20000,REQUEST_LIMIT=12288;
const day=s=>typeof s==='string' && /^\d{4}-\d\d-\d\d$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10)===s;
const integer=x=>Number.isSafeInteger(x)&&x>=0?x:typeof x==='string'&&/^\d+$/.test(x)&&Number.isSafeInteger(+x)?+x:null;
class Problem extends Error {constructor(status,message){super(message);this.status=status;}}
const stop=(status,message)=>{throw new Problem(status,message)};
const malformed=()=>stop(502,'Формат TradeStats не подтверждён. Сверка не выполнена.');
const reply=(object,status=200)=>Response.json(object,{status,headers:{'Cache-Control':'private, no-store, max-age=0','Pragma':'no-cache','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}});
async function readJson(body,limit,upstream){
 if(!body)upstream?malformed():stop(400,'Пустой запрос.');
 const reader=body.getReader(),pieces=[];let total=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>limit){void reader.cancel().catch(()=>{});upstream?malformed():stop(413,'Слишком большой запрос.')}pieces.push(value)}}finally{reader.releaseLock()}
 const bytes=new Uint8Array(total);let n=0;for(const p of pieces){bytes.set(p,n);n+=p.length}
 try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))}catch{upstream?malformed():stop(400,'Неверный формат запроса.')}
}
function validate(o){
 if(!o||typeof o!=='object'||Array.isArray(o)||Object.keys(o).some(k=>!['ticker','from','till','key'].includes(k))
  ||!TICKERS.includes(o.ticker)||!day(o.from)||!day(o.till)||o.from>o.till||Date.parse(o.till)-Date.parse(o.from)>6*DAY)stop(400,'Выберите точный контракт и от 1 до 7 календарных дней.');
 if(typeof o.key!=='string'||o.key.length>8192||!/^[A-Za-z0-9._~+\/-]+=*$/.test(o.key))stop(400,'Введите токен AlgoPack без пробелов.');
}
function parsePage(blob,o,now,rows,diag){
 const b=blob?.data??blob?.tradestats;
 if(!Array.isArray(b?.columns)||!Array.isArray(b.data)||b.data.length>2500)malformed();
 const cols=b.columns.map(x=>typeof x==='string'?x.toLowerCase():'');
 if(cols.includes('')||new Set(cols).size!==cols.length||!['secid','tradedate','tradetime'].every(x=>cols.includes(x))||!FIELDS.slice(0,7).some(x=>cols.includes(x)))malformed();
 let added=0;
 for(const arr of b.data){
  if(!Array.isArray(arr)||arr.length!==cols.length)malformed();
  const x=Object.fromEntries(cols.map((c,i)=>[c,arr[i]]));
  if(x.secid!==o.ticker)stop(409,'MOEX не подтвердила запрошенный контракт. Подмена исключена.');
  if(!day(x.tradedate)||x.tradedate<o.from||x.tradedate>o.till||!/^([01]\d|2[0-3]):[0-5]\d:00$/.test(x.tradetime)||+x.tradetime.slice(3,5)%5)malformed();
  const end=Date.parse(x.tradedate+'T'+x.tradetime+'+03:00');
  const stamp=x.tradedate+' '+x.tradetime.slice(0,5);
  let usable=end+GRACE<=now;
  if(x.systime!=null){
    const pm=/^(\d{4}-\d\d-\d\d)[T ]((?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?)(Z|[+-]\d\d:\d\d)?$/.exec(x.systime);
    if(!pm||!day(pm[1]))malformed();
    const pub=Date.parse(pm[1]+'T'+pm[2]+(pm[3]||'+03:00'));if(!Number.isFinite(pub)||pub<end)malformed();
    if(pub>now)usable=false;
  }
  const normalized=Object.fromEntries(FIELDS.map(f=>[f,integer(x[f])]));
  const row={stamp,...normalized},sig=JSON.stringify(row);
  const old=rows.get(stamp);
  if(old){if(old.sig!==sig||old.usable!==usable)stop(409,'MOEX вернула разные значения одной пятиминутки. Повторите сверку позже.');diag.duplicates++;continue}
  rows.set(stamp,{row,sig,usable});added++;if(!usable)diag.held++;
 }
 return {length:b.data.length,added}
}
export async function tradeStatsCheck(request,send=fetch,clock=Date.now){
 try{
  const origin=new URL(request.url);
  if(!request.headers.get('oai-authenticated-user-id')?.trim())stop(401,'Войдите в приватный терминал.');
  if(request.method!=='POST'||origin.search||request.headers.get('origin')!==origin.origin||!['same-origin',null].includes(request.headers.get('sec-fetch-site'))||!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')||''))stop(403,'Откройте сверку из приватного терминала.');
  if(Number(request.headers.get('content-length'))>REQUEST_LIMIT)stop(413,'Слишком большой запрос.');
  const o=await readJson(request.body,REQUEST_LIMIT,false);validate(o);
  const now=clock(),rows=new Map(),diag={held:0,duplicates:0};
  const guard=AbortSignal.timeout(20000),signal=typeof AbortSignal.any==='function'?AbortSignal.any([request.signal,guard]):guard;
  for(let page=0,offset=0;page<32;page++){
   const u=new URL('https://apim.moex.com/iss/datashop/algopack/fo/tradestats/'+o.ticker+'.json');
   u.search=new URLSearchParams({from:o.from,till:o.till,start:String(offset),limit:'1000','iss.meta':'off'}).toString();
   let res;try{res=await send(u.href,{method:'GET',headers:{Accept:'application/json',Authorization:'Bearer '+o.key},credentials:'omit',cache:'no-store',redirect:'error',signal})}catch{stop(502,'Нет ответа от шлюза MOEX.')}
   if(!res.ok){if(res.body)void res.body.cancel().catch(()=>{});const msg={401:'MOEX отклонила токен.',403:'Нет доступа к TradeStats. Проверьте права токена и тариф.',404:'MOEX не нашла TradeStats по выбранному контракту.',429:'Достигнут лимит запросов MOEX. Повторите позже.'};stop(Object.hasOwn(msg,res.status)?res.status:502,msg[res.status]||'MOEX не вернула данные.')}
   const batch=parsePage(await readJson(res.body,2097152,true),o,now,rows,diag);
   if(!batch.length)return reply({ticker:o.ticker,from:o.from,till:o.till,asOf:now,graceSec:GRACE/1000,...diag,bars:[...rows.values()].filter(x=>x.usable).map(x=>x.row).sort((a,b)=>a.stamp.localeCompare(b.stamp))});
   if(!batch.added||rows.size>2016)stop(502,'Нельзя подтвердить конец списка TradeStats. Результат не использован.');
   offset+=batch.length;
  }
  stop(502,'Слишком много страниц TradeStats. Сократите период.');
 }catch(e){return reply({error:e instanceof Problem?e.message:'Сверка TradeStats недоступна.'},e instanceof Problem?e.status:502)}
}
