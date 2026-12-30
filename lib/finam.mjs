// Fixed read-only REST interface. API contract: https://api.finam.ru/docs/rest/
// Equivalent gRPC market methods documented at https://api.finam.ru/docs/grpc/.
// Never persist credentials or include upstream text, account lists or headers in errors.
const HOST = 'https://api.finam.ru';
const SYMBOLS = new Map([
  ['SiH7','SiH7@RTSX'], ['CRH7','CRH7@RTSX'],
  ['CNYRUBF','CNYRUBF@RTSX'], ['USDRUBF','USDRUBF@RTSX']
]);
const reply = (data,status=200) => Response.json(data,{status,headers:{
  'Cache-Control':'private, no-store, max-age=0','Pragma':'no-cache',
  'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'
}});
class Failure extends Error {
  constructor(status, text) { super(text); this.status=status; }
}
const fail = (status,text) => { throw new Failure(status,text); };
const printable = (x,limit) => typeof x==='string' && x.length>0 && x.length<=limit && /^[!-~]+$/.test(x);
async function readJson(body,limit) {
  if (!body) fail(400,'Пустой запрос.');
  const reader=body.getReader(), chunks=[];
  let length=0;
  try {
    while (true) {
      const {done,value}=await reader.read(); if(done)break;
      length+=value.byteLength;
      if (length>limit) { void reader.cancel().catch(()=>{}); fail(413,'Превышен размер данных.'); }
      chunks.push(value);
    }
    const bytes=new Uint8Array(length); let at=0;
    for (const chunk of chunks) { bytes.set(chunk,at); at+=chunk.length; }
    return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  } finally { reader.releaseLock(); }
}
async function upstream(send,path,{body,access,signal},limit) {
  const headers={Accept:'application/json'};
  if(body)headers['Content-Type']='application/json';
  if(access)headers.Authorization='Bearer '+access;
  let response;
  try {
    response=await send(HOST+path,{method:body?'POST':'GET',headers,body:body?JSON.stringify(body):undefined,
      redirect:'error',cache:'no-store',credentials:'omit',signal});
  } catch { fail(502,'Нет ответа от API Финама. Повторите запрос позже.'); }
  if(!response.ok) {
    if(response.body)void response.body.cancel().catch(()=>{});
    const status=response.status;
    if(status===401)fail(401,'Финам отклонил ключ или срок сессии истёк. Подключитесь заново.');
    if(status===403)fail(403,'Финам не разрешил доступ. Проверьте права на рыночные данные.');
    if(status===404)fail(404,'Финам не нашёл запрошенный ресурс. Проверьте доступ и точный символ инструмента в каталоге Финама.');
    if(status===429)fail(429,'Финам ограничил частоту запросов. Повторите через минуту.');
    fail(502,'API Финама временно не может вернуть данные.');
  }
  try {
    const data=await readJson(response.body,limit);
    if(!data || typeof data!=='object' || Array.isArray(data))throw new Error();
    return data;
  } catch { fail(502,'Финам вернул неподдерживаемый ответ.'); }
}
function decimal(x) {
  const s=x?.value;
  if(typeof s!=='string' || s.length>40 || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(s)) return null;
  const n=Number(s); return Number.isFinite(n)&&Math.abs(n)<=Number.MAX_SAFE_INTEGER?n:null;
}
function msk(x) {
  // Google Timestamp JSON is RFC 3339, usually UTC, with up to 9 fractional digits.
  const match=typeof x==='string' && /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/.exec(x);
  if(!match || Number(match[2])>23 || Number(match[3])>59 || Number(match[4])>59)return null;
  const d=Date.parse(match[1]+'T00:00:00Z');
  if(!Number.isFinite(d)||new Date(d).toISOString().slice(0,10)!==match[1])return null;
  const stamp=Date.parse(x); if(!Number.isFinite(stamp))return null;
  // Only for the four contemporary contracts above, on which Moscow is UTC+3.
  const iso=new Date(stamp+3*3600000).toISOString();
  return {tradedate:iso.slice(0,10),tradetime:iso.slice(11,23)};
}
function symbolMatches(x,expected) { return typeof x==='string' && x.toUpperCase()===expected.toUpperCase(); }
function assertSymbol(symbol,expected) {
  if(!symbolMatches(symbol,expected))fail(502,'Финам не подтвердил точный символ с площадкой RTSX. Снимок не принят.');
}
function parseQuote(data,symbol) {
  assertSymbol(data.symbol,symbol);
  const x=data.quote;
  if(!x || typeof x!=='object')return null;
  if(x.symbol)assertSymbol(x.symbol,symbol);
  const time=msk(x.timestamp);
  const pos=(n)=>n!==null&&n>0?n:null;
  const oi=decimal(x.open_interest);
  const out={...time,last:pos(decimal(x.last)),bid:pos(decimal(x.bid)),ask:pos(decimal(x.ask)),
    openposition:oi!==null&&oi>=0?oi:null};
  return time && [out.last,out.bid,out.ask,out.openposition].some(v=>v!==null)?out:null;
}
function parseTrades(data,symbol) {
  assertSymbol(data.symbol,symbol);
  // Empty repeated protobuf fields may be omitted. Never manufacture a tick from a quote.
  if(data.trades===undefined)return {records:[],received:0,skipped:0,unknownSide:0};
  if(!Array.isArray(data.trades)||data.trades.length>30000) fail(502,'Некорректный формат или размер ленты Финама.');
  const records=[],seen=new Set(); let skipped=0,unknownSide=0;
  for(const x of data.trades){
    if(!x||typeof x!=='object'){skipped++;continue;}
    const timestamp=msk(x.timestamp),price=decimal(x.price),quantity=decimal(x.size);
    const buysell=x.side==='SIDE_BUY'?'B':x.side==='SIDE_SELL'?'S':'?';
    if(!timestamp || !(price>0) || !(quantity>0) || !Number.isSafeInteger(quantity)){skipped++;continue;}
    const item={...timestamp,price,quantity,buysell,source:'FINAM',secid:symbol.split('@')[0]};
    const oi=decimal(x.open_interest); if(oi!==null && oi>=0 && Number.isSafeInteger(oi))item.openposition=oi;
    // The trade ID is not a continuous sequence and is never used to infer ΔOI.
    if(typeof x.trade_id==='string' && /^[A-Za-z0-9._:-]{1,100}$/.test(x.trade_id)){
      const key=item.tradedate+':'+x.trade_id;
      if(seen.has(key)){skipped++;continue;}
      seen.add(key); item.tradeno=x.trade_id;
    }
    if(buysell==='?')unknownSide++;
    records.push(item);
  }
  records.sort((a,b)=>a.tradedate.localeCompare(b.tradedate)||a.tradetime.localeCompare(b.tradetime));
  return {records,received:data.trades.length,skipped,unknownSide};
}
async function readonly(access,send,signal){
  const data=await upstream(send,'/v1/sessions/details',{body:{token:access},signal},512*1024);
  // TokenDetails is authoritative. Fail closed even on absence, null, 1 or "true".
  if(data.readonly!==true)fail(403,'Ключ отклонён: Финам не подтвердил режим «Только чтение». Выпустите новый ключ без торговых прав.');
  const expiresAt=msk(data.expires_at)?new Date(Date.parse(data.expires_at)).toISOString():null;
  // Do not surface the account list or unrelated permissions from TokenDetails.
  const scopes=Array.isArray(data.md_permissions)?data.md_permissions.filter(p=>p?.mic==='RTSX'):[];
  const denied=scopes.some(p=>p.quote_level==='QUOTE_LEVEL_ACCESS_FORBIDDEN'||p.quote_level===5);
  const delays=new Set(scopes.map(p=>p.delay_minutes));
  const delayMinutes=delays.size===1&&Number.isSafeInteger(scopes[0]?.delay_minutes)&&scopes[0].delay_minutes>=0?scopes[0].delay_minutes:null;
  return {expiresAt,denied,delayMinutes};
}
export async function finam(request,send=fetch){
  try{
    if(!request.headers.get('oai-authenticated-user-id')?.trim())fail(401,'Войдите в ChatGPT и откройте приватный терминал.');
    const site=request.headers.get('sec-fetch-site');
    if(request.method!=='POST' || request.headers.get('origin')!==new URL(request.url).origin || (site && site!=='same-origin')
      || !/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')||''))fail(403,'Откройте подключение из этого терминала.');
    const inputLimit=24576;
    if(Number(request.headers.get('content-length'))>inputLimit)fail(413,'Слишком большой запрос.');
    let body;
    try{body=await readJson(request.body,inputLimit);}catch(e){if(e instanceof Failure)throw e;fail(400,'Неверный формат запроса.');}
    if(!body || typeof body!=='object' || Array.isArray(body))fail(400,'Неверный формат запроса.');
    const signal=AbortSignal.timeout(18000);
    if(!['connect','snapshot','stream'].includes(body.action))fail(400,'Неизвестный тип запроса.');
    const symbol=SYMBOLS.get(body.ticker);
    if(body.action==='snapshot' && !symbol)fail(400,'Выберите один из четырёх контрактов терминала.');
    if(!printable(body.secret,8192))fail(400,'Введите новый секретный ключ Финама для доступа только на чтение.');
    const session=await upstream(send,'/v1/sessions',{body:{secret:body.secret},signal},32768);
    if(!printable(session.token,16384))fail(502,'Финам не выдал ключ сессии.');
    const {expiresAt,denied,delayMinutes}=await readonly(session.token,send,signal);
    if(body.action==='stream'){
      if(denied)fail(403,'В правах Финама указан запрет на рыночные данные RTSX.');
      const ttl=Date.parse(expiresAt)-Date.now();
      // Only a freshly issued, distinct, short-lived, verified view-only access key
      // may leave this route. One hour is our safety ceiling, not a TTL prediction.
      if(session.token===body.secret||!Number.isFinite(ttl)||ttl<=0||ttl>3600000)
        fail(403,'Финам не подтвердил действующий краткосрочный ключ сессии. Поток не запущен.');
      return reply({readonly:true,expiresAt,token:session.token,delayMinutes});
    }
    if(body.action==='connect')return reply({readonly:true,expiresAt});
    const prefix='/v1/instruments/'+encodeURIComponent(symbol);
    const query=(tail,limit)=>upstream(send,prefix+tail,{access:session.token,signal},limit);
    const [q,t]=await Promise.allSettled([
      query('/quotes/latest',262144).then(data=>parseQuote(data,symbol)),
      query('/trades/latest',4*1024*1024).then(data=>parseTrades(data,symbol))
    ]);
    if(q.status==='rejected'&&t.status==='rejected')throw t.reason;
    const tape=t.status==='fulfilled'?t.value:{records:[],received:0,skipped:0,unknownSide:0};
    const quote=q.status==='fulfilled'?q.value:null;
    const warnings=['Это снимок последних сделок, не полная лента. ΔОИ по нему не вычисляется.'];
    if(q.status==='rejected')warnings.push('Котировка недоступна: '+(q.reason instanceof Failure?q.reason.message:'ошибка источника.'));
    else if(!quote)warnings.push('Котировка с подтверждённым временем отсутствует.');
    if(t.status==='rejected')warnings.push('Лента недоступна: '+(t.reason instanceof Failure?t.reason.message:'ошибка источника.'));
    if(tape.skipped)warnings.push('Пропущено строк без обязательных полей или с повторным ID: '+tape.skipped+'.');
    if(tape.unknownSide)warnings.push('Без указанной стороны: '+tape.unknownSide+'. Их объём не отнесён к покупкам или продажам.');
    return reply({ticker:body.ticker,symbol,coverage:'snapshot',quote,...tape,warning:warnings.join(' ')});
  }catch(e){return reply({error:e instanceof Failure?e.message:'Не удалось получить данные Финама.'},e instanceof Failure?e.status:502);}
}
