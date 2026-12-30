/* v10 shares the already-running v9 collector. No second SQLite writer and no credential forwarding. */
const origin='http://127.0.0.1:8766';
const tickers=new Set(['SiH7','CRH7','CNYRUBF','USDRUBF']);
const fail=(message,status)=>Response.json({error:message},{status});
const validDate=s=>typeof s==='string'&&/^\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
export function createRecorderBridge(fetcher=globalThis.fetch){
 return {
  async handle(request){
   let b;
   try{b=await request.json();}catch{return fail('Неверные параметры запроса.',400);}
   if(!b||typeof b!=='object'||Array.isArray(b))return fail('Неверные параметры запроса.',400);
   const fields={status:['action'],sessions:['action'],read:['action','ticker','sessionId','limit'],export:['action','ticker','sessionId']};
   if(b.action==='start'||b.action==='stop')return fail('Управляйте записью в v9 на порту 8766. Новая версия не принимает токены для записи.',409);
   if(typeof b.action!=='string'||!Object.hasOwn(fields,b.action)||Object.keys(b).some(k=>!fields[b.action].includes(k)))return fail('Неверные параметры запроса.',400);
   if(['read','export'].includes(b.action)&&(!tickers.has(b.ticker)||!validDate(b.sessionId)))return fail('Неверные параметры запроса.',400);
   if(b.action==='read'&&b.limit!==undefined&&(!Number.isSafeInteger(b.limit)||b.limit<1||b.limit>12000))return fail('Неверные параметры запроса.',400);
   try{
    const reply=await fetcher(origin+'/api/recorder',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json','Sec-Fetch-Site':'same-origin'},body:JSON.stringify(b),signal:request.signal,redirect:'error',cache:'no-store',credentials:'omit'});
    if(reply.status!==200)return fail('Запрос дискового архива v9 не выполнен. Проверьте v9.',[400,404,409,429,503].includes(reply.status)?reply.status:503);
    if(!/^application\/json\b/i.test(reply.headers.get('content-type')||''))return fail('Ответ сервера v9 не подтверждён.',503);
    const data=await reply.json();
    if(!data||typeof data!=='object'||Array.isArray(data))return fail('Ответ сервера v9 не подтверждён.',503);
    return Response.json(data);
   }catch{return fail('Сервер записи v9 недоступен. Запустите v9 на 8766.',503);}
  },
  close(){}
 };
}