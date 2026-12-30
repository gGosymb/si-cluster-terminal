// Read-only single-contract snapshot. The route is selected from four constants, never a caller URL.
// MOEX contracts: https://www.moex.com/a3873 and https://www.moex.com/a8141
// ISS dictionary distinguishes current securities/ims from EOD history.DEPOSITBUY/DEPOSITSELL.
const SYMBOLS = new Set(['SiH7','CRH7','CNYRUBF','USDRUBF']);
const BASE = ['SECID','BOARDID','INITIALMARGIN','IMTIME','MINSTEP','STEPPRICE','LOTVOLUME'];
const OPTIONAL = ['LOWLIMIT','HIGHLIMIT','LASTTRADEDATE'];
const SIDES = ['SECID','BOARDID','IM_TIME','IM_BUY','IM_SELL'];
const SOURCES = Object.freeze({public:'MOEX ISS · публичный снимок',promo:'MOEX ISS · AlgoPack'});
const DOCS = 'https://docshub.moex.com/docs/protocols/ISS/futures/iss_engines_futures_markets_forts_boards_securities';
const errorText = Object.freeze({parameters:'Проверьте код контракта и режим доступа.',origin:'Откройте локальный терминал и повторите запрос из него.',size:'Слишком большой запрос.',missing:'Биржа не вернула параметры выбранного контракта RFUD.',identity:'Код или режим торгов в ответе не совпадает. Снимок отклонён.',conflict:'Противоречащие друг другу строки параметров. Снимок отклонён.',protocol:'Биржа не подтвердила необходимые поля или их единицы.',stale:'Дата расчёта ГО не сегодняшняя по МСК. Уровни не построены.',future:'Время расчёта ГО ещё не наступило. Проверьте часы компьютера.',expired:'Последний торговый день контракта прошёл. Текущие параметры не применены.',unauthorized:'Доступ к параметрам по этому режиму не подтверждён.',limit:'Биржа ограничила частоту запросов. Повторите позже.',upstream:'Шлюз Мосбиржи не вернул параметры.',tls:'Защищённое соединение с Мосбиржей не подтверждено. Проверка TLS не отключалась.',timeout:'Истекло время ожидания ответа Мосбиржи.',network:'Нет подтверждённого ответа Мосбиржи.'});
class RiskError extends Error {constructor(status,code,details={}){super(errorText[code]);this.status=status;this.code=code;this.details=details;}}
const fail=(status,code,details)=>{throw new RiskError(status,code,details)};
const bad=()=>fail(502,'protocol');
const positive=v=>typeof v==='number' && Number.isFinite(v) && v>0 && v<=Number.MAX_SAFE_INTEGER;
const dayMs=86_400_000, offset=10_800_000;
const moscowDay=ms=>new Date(ms+offset).toISOString().slice(0,10);
function stamp(x){ // MOEX ISS datetime fields: exchange local time, not the browser timezone.
  if(typeof x!=='string'||!/^\d{4}-\d\d-\d\d[ T](?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(x))bad();
  const local=x.replace(' ','T'), iso=local+'+03:00', ms=Date.parse(iso);
  if(!Number.isFinite(ms)||new Date(ms+offset).toISOString().slice(0,19)!==local)bad();
  return {iso,ms};
}
function onlyRow(t,ticker,fields,optional=false){
  if(optional && t==null)return null;
  if(!Array.isArray(t?.columns)||t.columns.length>100||!Array.isArray(t.data)||t.data.length>20)bad();
  const cols=t.columns;
  if(cols.some(c=>typeof c!=='string'||!/^[A-Z_0-9]+$/i.test(c))||new Set(cols.map(c=>c.toUpperCase())).size!==cols.length)bad();
  if(!t.data.length){if(optional)return null;fail(404,'missing');}
  const upper=cols.map(c=>c.toUpperCase());
  if(!fields.every(c=>upper.includes(c)))bad();
  let first=null;
  for(const a of t.data){
    if(!Array.isArray(a)||a.length!==cols.length||a.some(v=>v!==null&&typeof v==='object'))bad();
    const row=Object.fromEntries(upper.map((c,i)=>[c,a[i]]));
    if(row.SECID!==ticker||row.BOARDID!=='RFUD')fail(502,'identity');
    if(first && upper.some(c=>row[c]!==first[c]))fail(502,'conflict');
    first=row;
  }
  return first;
}
function getLimit(n){if(n==null||n===0)return null;if(!positive(n))bad();return n;}
export function riskEndpoint(ticker,access='public'){
  if(!SYMBOLS.has(ticker)||!Object.hasOwn(SOURCES,access))fail(400,'parameters');
  const url = new URL(`https://${access==='promo'?'apim':'iss'}.moex.com/iss/engines/futures/markets/forts/boards/RFUD/securities/${ticker}.json`);
  url.search=new URLSearchParams({'iss.meta':'off','iss.only':'securities,ims','securities.columns':[...BASE,...OPTIONAL].join(','),'ims.columns':SIDES.join(',')}).toString();
  return url.href;
}
export function normalizeMarginRisk(doc,ticker,{access='public',now=Date.now()}={}){
  const sourceURL=riskEndpoint(ticker,access);
  if(!Number.isSafeInteger(now)||Math.abs(now)>8.64e15-dayMs)bad();
  const row=onlyRow(doc?.securities,ticker,BASE),im=stamp(row.IMTIME),observedAt=new Date(now).toISOString();
  if(im.ms>now)fail(409,'future',{imTime:im.iso,observedAt});
  if(moscowDay(im.ms)!==moscowDay(now))fail(409,'stale',{imTime:im.iso,observedAt});
  if(row.LASTTRADEDATE!=null){
    if(typeof row.LASTTRADEDATE!=='string'||!/^\d{4}-\d\d-\d\d$/.test(row.LASTTRADEDATE)||!Number.isFinite(Date.parse(row.LASTTRADEDATE))||new Date(row.LASTTRADEDATE).toISOString().slice(0,10)!==row.LASTTRADEDATE)bad();
    if(row.LASTTRADEDATE<moscowDay(now))fail(409,'expired');
  }
  const tickSize=row.MINSTEP,tickValue=row.STEPPRICE,lotVolume=row.LOTVOLUME,baseMargin=row.INITIALMARGIN;
  if(![tickSize,tickValue,baseMargin].every(positive)||!Number.isSafeInteger(lotVolume)||lotVolume<=0)bad();
  // Current currency contracts are linear RUB: Si is quoted per lot; CR and the perpetuals per 1 unit.
  // Verify quote scaling from the response; a change in contract convention requires review, not a guess.
  const scale=ticker==='SiH7'?1:lotVolume, actual=tickValue/tickSize;
  if(!Number.isFinite(actual)||Math.abs(actual-scale)>Math.max(1,scale)*1e-10)bad();
  if(['CURRENCYID','CURRENCY'].some(k=>row[k]!=null && !['RUB','SUR','RUR'].includes(row[k])))bad();
  const lowerLimit=getLimit(row.LOWLIMIT),upperLimit=getLimit(row.HIGHLIMIT);
  if(lowerLimit!==null && upperLimit!==null && lowerLimit>=upperLimit)bad();
  // History's DEPOSITBUY/DEPOSITSELL are NOT fields of the current securities table.
  // An optional *observed* ims block may provide side-specific first concentration level, never client margin.
  let longMargin=null,shortMargin=null,riskCategory=null;
  let sideStatus='not-supplied';
  try {
  const sideRow=onlyRow(doc.ims,ticker,SIDES,true);
  if(sideRow){
    sideStatus='not-verified';
    const sideTime=sideRow.IM_TIME==null?null:stamp(sideRow.IM_TIME);
    if(sideTime?.ms===im.ms && positive(sideRow.IM_BUY) && positive(sideRow.IM_SELL)){
      sideStatus='verified';longMargin=sideRow.IM_BUY;shortMargin=sideRow.IM_SELL;riskCategory='Первый уровень концентрации, базовое биржевое ГО (не категория брокера)';
    }
  }
  } catch(e){if(!(e instanceof RiskError))throw e;sideStatus=e.code==='identity'?'identity-mismatch':e.code==='conflict'?'conflicting-rows':'unknown-schema';}
  const midnight=(Math.floor((now+offset)/dayMs)+1)*dayMs-offset;
  return {ticker,board:'RFUD',sourceKind:'official',source:SOURCES[access],access,sourceURL,schemaURL:DOCS,
    contractSpecURL:ticker==='SiH7'||ticker==='CRH7'?'https://www.moex.com/a3873':'https://www.moex.com/a8141',
    currency:'RUB',linearRuble:true,zeroOffset:true,quoteBasis:ticker==='SiH7'?'per-lot':'per-unit',
    tickSize,tickValue,lotVolume,baseMargin,longMargin,shortMargin,riskCategory,sideStatus,lowerLimit,upperLimit,
    imTime:im.iso,observedAt,asOf:observedAt,validFrom:observedAt,validTo:new Date(Math.min(now+60_000,midnight)).toISOString(),
    validity:'observation-window-only',marginField:'securities.INITIALMARGIN',sideFields:longMargin===null?null:'ims.IM_BUY/IM_SELL',
    limitation:'Снимок источника; местное окно показа до 60 секунд, не срок действия ГО. Без переноса на историю. Не маржа клиента.'};
}
function options(d){
  if(!d||typeof d!=='object'||Array.isArray(d)||!SYMBOLS.has(d.ticker)||Object.keys(d).some(k=>!['ticker','access','key'].includes(k)))fail(400,'parameters');
  const access=Object.hasOwn(d,'access')?d.access:'public';
  if(access==='public' && !Object.hasOwn(d,'key'))return {ticker:d.ticker,access};
  if(access!=='promo'||typeof d.key!=='string'||d.key.length>4096||!/^[A-Za-z0-9._~+\/-]+=*$/.test(d.key))fail(400,'parameters');
  return {ticker:d.ticker,access,key:d.key};
}
async function readJSON(input,budget,upstream){
  if(!input.body){if(upstream)bad();fail(400,'parameters');}
  const reader=input.body.getReader(), chunks=[];let total=0;
  try{
    while(true){const {done,value}=await reader.read();if(done)break;
      if((total+=value.byteLength)>budget){void reader.cancel().catch(()=>{});if(upstream)bad();fail(413,'size');}chunks.push(value);
    }
  }finally{reader.releaseLock();}
  const bytes=new Uint8Array(total);let n=0;for(const c of chunks){bytes.set(c,n);n+=c.length;}
  try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}catch{if(upstream)bad();fail(400,'parameters');}
}
const reply=(obj,status=200)=>Response.json(obj,{status,headers:{'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'}});
export async function marginRisk(req,send=fetch){
  try{
    const url=new URL(req.url);
    if(!req.headers.get('oai-authenticated-user-id')?.trim()||req.method!=='POST'||url.search||req.headers.get('origin')!==url.origin||![null,'same-origin'].includes(req.headers.get('sec-fetch-site'))||req.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json')fail(403,'origin');
    if(Number(req.headers.get('content-length'))>8192)fail(413,'size');
    const {ticker,access,key}=options(await readJSON(req,8192,false));
    const timer=AbortSignal.timeout(12_000), signal=AbortSignal.any([req.signal,timer]);
    let doc;
    try{
      const res=await send(riskEndpoint(ticker,access),{method:'GET',headers:{Accept:'application/json',...(access==='promo'?{Authorization:'Bearer '+key}:{})},cache:'no-store',credentials:'omit',redirect:'error',signal});
      if(!res.ok){
        if(res.body)void res.body.cancel().catch(()=>{});
        const s=res.status,code=s===526?'tls':s===429?'limit':s===401||s===403?'unauthorized':s===404?'missing':'upstream';
        fail([401,403,404,429,503,504].includes(s)?s:502,code,{upstreamStatus:s});
      }
      doc=await readJSON(res,128*1024,true);
    }catch(e){if(e instanceof RiskError)throw e;
      if(timer.aborted||e?.name==='TimeoutError')fail(504,'timeout');
      const tlsCode=String(e?.cause?.code||e?.code||'');
      if(/^(?:ERR_TLS_|ERR_SSL_|CERT_|DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT_IN_CHAIN|UNABLE_TO_(?:GET|VERIFY)_)/.test(tlsCode))fail(502,'tls');
      fail(502,'network');
    }
    return reply(normalizeMarginRisk(doc,ticker,{access}));
  }catch(e){const safe=e instanceof RiskError?e:new RiskError(502,'network');return reply({code:safe.code,error:safe.message,...safe.details},safe.status);}
}
