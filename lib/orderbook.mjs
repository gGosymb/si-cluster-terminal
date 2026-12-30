// Fixed private read-only RFUD endpoint. No cache, redirects, API-key forwarding to other hosts,
// user-selectable URLs, synthetic fallback, or order actions.
// https://docshub.moex.com/docs/protocols/ISS/futures/iss_engines_futures_markets_forts_boards_securities_orderbook
const SYMBOLS = new Set(['SiH7', 'CRH7', 'CNYRUBF', 'USDRUBF'])
const FIELDS = ['BOARDID','SECID','BUYSELL','PRICE','QUANTITY','SEQNUM','UPDATETIME']
const MAX_DEPTH = 20
const VALID_TIME = /^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?$/
const codeText = {
  signin: 'Войдите в приватный терминал через ChatGPT.',
  origin: 'Запросите стакан из приватного терминала.',
  parameters: 'Выберите поддерживаемый контракт и введите токен AlgoPack без пробелов.',
  size: 'Слишком большой запрос.',
  token: 'Мосбиржа отклонила токен AlgoPack.',
  entitlement: 'Мосбиржа не разрешила доступ к стакану. Проверьте права токена и подписку Promo.',
  missing: 'Стакан выбранного контракта не найден в режиме RFUD.',
  limit: 'Мосбиржа ограничила частоту запросов. Повторите позже.',
  protocol: 'Не удалось подтвердить структуру, цены или объёмы стакана. Снимок отклонён.',
  identity: 'Мосбиржа не подтвердила точный контракт и режим RFUD. Снимок отклонён.',
  network: 'Нет подтверждённого ответа шлюза Мосбиржи.',
  timeout: 'Превышено время ожидания стакана Мосбиржи.'
}
class Failure extends Error {
  constructor(status, code) { super(codeText[code]); this.code = code; this.status = status }
}
const fail = (status, code) => { throw new Failure(status, code) }
const bad = () => fail(502,'protocol')
const respond = (v,status = 200) => Response.json(v,{status,headers:{
  'Cache-Control':'private, no-store, max-age=0','Pragma':'no-cache','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'
}})
const validDay = x => typeof x === 'string' && /^\d{4}-\d\d-\d\d$/.test(x) && Number.isFinite(Date.parse(x)) && new Date(x).toISOString().slice(0,10) === x
const seq = x => typeof x === 'string' && /^(?:0|[1-9]\d{0,18})$/.test(x) ? x : Number.isSafeInteger(x) && x >= 0 ? String(x) : null
const compare = (a,b) => a.length - b.length || (a > b ? 1 : a < b ? -1 : 0)
async function bounded(body, limit, upstream) {
  if (!body) return upstream ? bad() : fail(400,'parameters')
  const reader = body.getReader(), chunks = []
  let length = 0
  try {
    while (true) {
      const {done,value} = await reader.read()
      if (done) break
      if ((length += value.byteLength) > limit) {
        void reader.cancel().catch(()=>{})
        return upstream ? bad() : fail(413,'size')
      }
      chunks.push(value)
    }
  } finally { reader.releaseLock() }
  const bytes = new Uint8Array(length)
  let i = 0
  for (const chunk of chunks) { bytes.set(chunk,i); i += chunk.length }
  return new TextDecoder('utf-8',{fatal:true}).decode(bytes)
}
function readOptions(x) {
  if (!x || Object.keys(x).length !== 2 || !Object.hasOwn(x,'key') || !SYMBOLS.has(x.ticker) ||
      typeof x.key !== 'string' || x.key.length > 8192 || !/^[A-Za-z0-9._~+\/-]+=*$/.test(x.key)) fail(400,'parameters')
  return x
}
function table(t, limit, required) {
  if (!Array.isArray(t?.columns) || !Array.isArray(t.data) || t.data.length > limit || t.columns.length > 50 || t.columns.some(x=>typeof x !== 'string')) bad()
  const columns = t.columns.map(x=>x.toUpperCase())
  if (new Set(columns).size !== columns.length || required.some(x=>!columns.includes(x))) bad()
  return t.data.map(r=>{
    if (!Array.isArray(r) || r.length !== columns.length) bad()
    return Object.fromEntries(columns.map((c,i)=>[c,r[i]]))
  })
}
export function normalizeBook(doc,ticker,receivedAt = new Date().toISOString()) {
  if (!SYMBOLS.has(ticker)) fail(400,'parameters')
  const rows = table(doc?.orderbook,2000,FIELDS)
  let tradeDate = null, sessionDate = null, edition = null
  if (doc.dataversion != null) {
    const versions = table(doc.dataversion,1,[])
    const v = versions[0]
    if (v) {
      for (const k of ['TRADE_DATE','TRADE_SESSION_DATE']) if (v[k] != null && !validDay(v[k])) bad()
      if (v.SEQNUM != null && !seq(v.SEQNUM)) bad()
      tradeDate = v.TRADE_DATE ?? null; sessionDate = v.TRADE_SESSION_DATE ?? null; edition = seq(v.SEQNUM)
    }
  }
  const sides = {B:new Map(),S:new Map()}
  let duplicateRows = 0, updateTime = null, sequence = null
  for (const {BOARDID,SECID,BUYSELL,PRICE,QUANTITY,SEQNUM,UPDATETIME} of rows) {
    if (BOARDID !== 'RFUD' || SECID !== ticker) fail(502,'identity')
    const s = seq(SEQNUM)
    if (!['B','S'].includes(BUYSELL) || !Number.isFinite(PRICE) || PRICE <= 0 ||
        !Number.isSafeInteger(QUANTITY) || QUANTITY <= 0 || !s || typeof UPDATETIME !== 'string' || !VALID_TIME.test(UPDATETIME)) bad()
    const old = sides[BUYSELL].get(PRICE)
    if (old) {
      if (old.quantity !== QUANTITY || old.sequence !== s || old.updateTime !== UPDATETIME) bad()
      duplicateRows++; continue
    }
    const level = {price:PRICE,quantity:QUANTITY,sequence:s,updateTime:UPDATETIME}
    sides[BUYSELL].set(PRICE,level)
    if (sequence === null || compare(s,sequence) > 0 || (s === sequence && UPDATETIME > updateTime)) {
      sequence = s; updateTime = UPDATETIME
    }
  }
  function ranked(map,sign) {
    let cum = 0
    return Array.from(map.values()).sort((a,b)=>sign * (a.price-b.price)).slice(0,MAX_DEPTH).map(level=>{
      cum += level.quantity; if (!Number.isSafeInteger(cum)) bad()
      return {...level,cumulative:cum}
    })
  }
  const bids = ranked(sides.B,-1), asks = ranked(sides.S,1)
  return {ticker, board:'RFUD', source:'MOEX ISS · AlgoPack', depthLimit:MAX_DEPTH, receivedAt, tradeDate, sessionDate, edition,
    sequence, updateTime, bids, asks, availableBids:sides.B.size, availableAsks:sides.S.size, duplicateRows}
}
export async function orderbook(req,send=fetch) {
  try {
    if (!req.headers.get('oai-authenticated-user-id')?.trim()) fail(401,'signin')
    const url = new URL(req.url)
    if (req.method !== 'POST' || url.search || req.headers.get('origin') !== url.origin ||
        ![null,'same-origin'].includes(req.headers.get('sec-fetch-site')) ||
        req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') fail(403,'origin')
    if (Number(req.headers.get('content-length')) > 12000) fail(413,'size')
    let input
    try { input = JSON.parse(await bounded(req.body,12000,false)) }
    catch (e) { if (e instanceof Failure) throw e; fail(400,'parameters') }
    const {ticker,key} = readOptions(input)
    const endpoint = new URL('https://apim.moex.com/iss/engines/futures/markets/forts/boards/RFUD/securities/'+ticker+'/orderbook.json')
    endpoint.search = new URLSearchParams({'iss.meta':'off','iss.only':'orderbook,dataversion','orderbook.columns':FIELDS.join(','),'dataversion.columns':'seqnum,trade_date,trade_session_date'}).toString()
    const timer = AbortSignal.timeout(14000)
    const signal = typeof AbortSignal.any === 'function' ? AbortSignal.any([req.signal,timer]) : timer
    let response, raw
    try {
      response = await send(endpoint.href,{method:'GET',headers:{Authorization:'Bearer '+key,Accept:'application/json'},cache:'no-store',credentials:'omit',redirect:'error',signal})
      if (!response.ok) {
        if (response.body) void response.body.cancel().catch(()=>{})
        const code = {401:'token',403:'entitlement',404:'missing',429:'limit'}[response.status]
        fail(code ? response.status : 502,code || 'network')
      }
      raw = await bounded(response.body,512*1024,true)
    } catch (e) { if (e instanceof Failure) throw e; fail(timer.aborted ? 504 : 502, timer.aborted ? 'timeout' : 'network') }
    let doc
    // Keep int64 SEQNUM values exact without touching timestamp strings. Oversized quantities are rejected.
    try { doc = JSON.parse(raw.replace(/"(?:\\[\s\S]|[^"\\])*"|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/g,
      m=>/^-?\d{16,}$/.test(m)&&!Number.isSafeInteger(Number(m)) ? '"'+m+'"' : m)) } catch { bad() }
    return respond(normalizeBook(doc,ticker))
  } catch (e) {
    const err = e instanceof Failure ? e : new Failure(502,'network')
    return respond({code:err.code,error:err.message},err.status)
  }
}
