const HOST='https://apim.moex.com/iss/';
const base='engines/futures/markets/';
const PERPETUAL=new Set(['CNYRUBF','USDRUBF']);
const DATED=/^(Si|CR|RI)[FGHJKMNQUVXZ][0-9]$/;
const DATASETS=new Map(Object.entries({stats:'tradestats',oi:'futoi',orders:'orderstats',book:'obstats'}));
const reply=(obj,status=200)=>Response.json(obj,{status,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
const dateOK=d=>typeof d==='string'&&/^\d{4}-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;

// https://www.moex.com/s205 : daily futures are independent families, not Si or CR.
// The FUTOI endpoint's own ticker field is still mandatory on every non-empty row.
function family(k){
 if(typeof k!=='string')return null;
 return PERPETUAL.has(k)?k:DATED.exec(k)?.[1]||null
}

// ISS trade IDs can be int64 values larger than Number.MAX_SAFE_INTEGER.
// Preserve integer lexemes without modifying digits inside JSON strings or decimal prices.
function tradeDoc(text){
 const tokens=/"(?:\\.|[^"\\])*"|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/g;
 return JSON.parse(text.replace(tokens,s=>s.length>=16&&/^-?\d+$/.test(s)&&!Number.isSafeInteger(Number(s))?'"'+s+'"':s))
}

export async function market(req,send=fetch){
 if(!req.headers.get('oai-authenticated-user-id'))return reply({error:'Войди в ChatGPT и открой терминал заново.'},401);
 const source=req.headers.get('sec-fetch-site'),origin=req.headers.get('origin');
 if(req.method!=='POST'||req.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json'||
   (source&&!['same-origin','none'].includes(source))||(origin&&origin!==new URL(req.url).origin))
   return reply({error:'Допускается запрос из терминала.'},403);
 if(Number(req.headers.get('content-length'))>8192)return reply({error:'Слишком большой запрос.'},413);
 let input;try{const text=await req.text();if(text.length>8192)return reply({error:'Слишком большой запрос.'},413);input=JSON.parse(text)}catch{return reply({error:'Проверь формат запроса.'},400)}
 const {key,kind,ticker,from,till,start=0}=input||{};
 if(typeof key!=='string'||!/^[!-~]{6,4096}$/.test(key))return reply({error:'Введи токен AlgoPack без пробелов.'},400);
 const asset=family(ticker);
 if(!asset||!Number.isInteger(start)||start<0||start>5000000)return reply({error:'Проверь код контракта.'},400);
 let url,params={'iss.meta':'off',start},blocks;
 if(DATASETS.has(kind)){
  if(!dateOK(from)||!dateOK(till)||till<from||Date.parse(till)-Date.parse(from)>366*86400000)return reply({error:'Допустим период до одного года.'},400);
  const dataset=DATASETS.get(kind);
  url=kind==='oi'?'analyticalproducts/futoi/securities/'+asset+'.json':'datashop/algopack/fo/'+dataset+'/'+ticker+'.json';
  Object.assign(params,{from,till});blocks=[dataset]
 }else if(kind==='trades'){
  // One bounded current-session page, newest first. Not historical tick storage.
  url=base+'forts/boards/RFUD/securities/'+ticker+'/trades.json';blocks=['trades'];delete params.start;
  Object.assign(params,{'iss.only':'trades',limit:5000,reversed:1,'trades.columns':'SECID,TRADEDATE,TRADETIME,TRADE_SESSION_DATE,RECNO,TRADENO,PRICE,QUANTITY,BUYSELL,OPENPOSITION,OFFMARKETDEAL'});
 }else if(kind==='options'||kind==='futures'){
  if(kind==='options'&&PERPETUAL.has(ticker))return reply({error:'Для '+ticker+' опционная серия в терминале не подтверждена. Опционы квартального контракта не подставляются.'},422);
  url=base+(kind==='options'?'options':'forts')+'/securities'+(PERPETUAL.has(ticker)?'/'+ticker:'')+'.json';blocks=['securities','marketdata'];
  if(!PERPETUAL.has(ticker))params.assets=({Si:'Si',RI:'RTS,RI',CR:'CNY,CR'})[asset];
  params['securities.columns']='SECID,SHORTNAME,ASSETCODE,LASTTRADEDATE,STRIKE,OPTIONTYPE,OPTIONBOARD,PREVOPENPOSITION,STEPPRICE,MINSTEP,UNDERLYINGASSET';
  params['marketdata.columns']='SECID,LAST,OPENPOSITION,VOLTODAY,VALTODAY,THEORPRICE,VOLATILITY,IV,BID,OFFER,UPDATETIME,OPENPOSITIONCHANGE,NUMTRADES';
 }else return reply({error:'Источник данных неизвестен.'},400);
 let r,doc;
 try{
 r=await send(HOST+url+'?'+new URLSearchParams(params),{headers:{Authorization:'Bearer '+key,Accept:'application/json'},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(24000)});
 if(!r.ok)return reply({error:({401:'MOEX отклонила токен.',403:'MOEX отказала в доступе. Проверь подписку и доступ к набору.',404:'MOEX не нашла запрошенный набор для '+ticker+'.',429:'Лимит MOEX. Подожди минуту.'})[r.status]||'MOEX вернула HTTP '+r.status},r.status>=400?r.status:502);
 doc=kind==='trades'?tradeDoc(await r.text()):await r.json()
 }catch{return reply({error:'Нет ответа JSON от apim.moex.com. Проверь доступность шлюза и подписку.'},502)}
 const result={};for(const name of blocks){
 // The standard SuperCandles block is called "data"; accept only known block names.
 const b=doc?.[name]||doc?.[name.toUpperCase()]||(DATASETS.has(kind)&&kind!=='oi'?doc?.data:null);
 if(!Array.isArray(b?.data)||!Array.isArray(b?.columns))return reply({error:'MOEX не вернула блок '+name+'. Проверь тариф.'},502);
 if(kind==='oi'&&b.columns.length===0&&b.data.length===1&&Array.isArray(b.data[0])&&b.data[0].length===0){result[name]=[];continue}
 const cols=b.columns.map(x=>String(x).toLowerCase());
 if(b.data.some(a=>!Array.isArray(a)||a.length!==cols.length))return reply({error:'Некорректная строка в блоке '+name+'.'},502);
 const rows=b.data.map(a=>Object.fromEntries(cols.map((n,j)=>[n,a[j]])));
 const identity=kind==='oi'?'ticker':DATASETS.has(kind)||kind==='trades'||(kind==='futures'&&PERPETUAL.has(ticker))?'secid':null;
 const expected=kind==='oi'?asset:ticker;
 if(identity&&rows.some(row=>String(row[identity]??'').toUpperCase()!==expected.toUpperCase()))
   return reply({error:'MOEX не подтвердила код '+expected+' в блоке '+name+'. Данные не использованы.'},502);
 result[name]=rows
 }
 if(kind==='trades')result.coverage={scope:'current-session-fragment',requestedLimit:5000,completeSession:false};
 return reply(result)
}
