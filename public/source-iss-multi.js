/* Four authenticated ISS tapes, independent of the chart. No key is written to storage.
   A commit contains the validated data and its exclusive continuation position in ONE transaction. */
(()=>{'use strict';
const T=['SiH7','CRH7','CNYRUBF','USDRUBF'],WAIT=12000,VIEW=12000,CAP=240000,LABEL='ISS Promo · архив 4';
const day=s=>typeof s==='string'&&/^\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
const id=s=>typeof s==='string'&&/^[1-9]\d{0,18}$/.test(s);
const cmp=(a,b)=>a.length-b.length||(a<b?-1:a>b?1:0);
const validKey=s=>typeof s==='string'&&s.length>0&&s.length<=8192&&/^[A-Za-z0-9._~+\/-]+=*$/.test(s);
const keyOf=(mode,date)=>mode+'/'+date;
const name=m=>m==='market'?'один рыночный запрос':'4 отдельных курсора';
const messages={key:'Введите токен AlgoPack без пробелов.',access:'Доступ не подтверждён: проверьте токен и права на метод. Переход на другой источник не выполнялся.',denied:'Рыночный метод недоступен. Можно отдельно выбрать режим «4 отдельных курсора» и снова ввести токен.',limit:'Ограничение частоты ISS. Повторите вручную позже.',rollover:'Сессия или порядок RECNO изменились. Старый архив сохранён. Запустите запись заново, чтобы проверить текущую сессию.',protocol:'Биржа не подтвердила состав или порядок данных. Курсор не сдвинут.',network:'Нет проверенного ответа ISS. Продолжите вручную.',storage:'Браузер не смог сохранить порцию. Курсор не сдвинут. Проверьте место и разрешение на локальное хранение.',race:'Другая вкладка изменила этот архив. Запись здесь остановлена.',cap:'Лимит локального архива: 240 000 сделок. Экспортируйте и удалите ненужную сессию.',empty:'Биржа не подтвердила дату текущей сессии. Попробуйте позже.'};
const issue=k=>Object.assign(new Error(messages[k]||messages.protocol),{code:k});
const check=(condition,k='protocol')=>{if(!condition)throw issue(k)};
const fields=['source','board','secid','trade_session_date','tradedate','tradetime','tradeno','recno','price','quantity','buysell','openposition','offmarketdeal','oi_delta','systime'];
const clean=r=>Object.fromEntries(fields.map(k=>[k,r[k]??null]));
function rowOK(r,d){
 return r?.source==='MOEX ISS'&&r.board==='RFUD'&&T.includes(r.secid)&&day(d)&&r.trade_session_date===d&&day(r.tradedate)&&typeof r.tradetime==='string'&&/^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?$/.test(r.tradetime)&&id(r.recno)&&id(r.tradeno)&&Number.isFinite(r.price)&&r.price>0&&Number.isSafeInteger(r.quantity)&&r.quantity>0&&['B','S','?'].includes(r.buysell)&&(r.openposition===null||Number.isSafeInteger(r.openposition)&&r.openposition>=0)&&[null,0,1].includes(r.offmarketdeal)&&r.oi_delta===null;
}
function marketBatch(x,q){
 check(x?.version===1&&x.mode==='market'&&x.access==='authenticated'&&x.coverage==='fragment'&&x.requestMode===q.mode&&x.after===(q.after??null)&&Array.isArray(x.tickers)&&x.tickers.join(',')===T.join(',')&&day(x.sessionDate)&&Array.isArray(x.records)&&x.records.length<=1000&&Number.isSafeInteger(x.duplicates)&&x.duplicates>=0&&x.records.length+x.duplicates<=1000&&x.windowFull===(x.records.length+x.duplicates===1000));
 check(!q.sessionDate||x.sessionDate===q.sessionDate,'rollover');
 let prev=q.after||null;const seen=new Set();
 const rows=x.records.map(r=>{const key=r?.secid+'/'+r?.tradeno;check(rowOK(r,x.sessionDate)&&(!prev||cmp(r.recno,prev)>0)&&!seen.has(key));prev=r.recno;seen.add(key);return clean(r)});
 check(x.lastRecno===prev);
 return {sessionDate:x.sessionDate,rows,full:x.windowFull,duplicates:x.duplicates};
}
async function marketRead(q,signal){
 let res;try{res=await fetch('/api/iss-multi',{method:'POST',credentials:'same-origin',mode:'same-origin',cache:'no-store',redirect:'error',referrerPolicy:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify(q),signal})}catch{throw issue('network')}
 if(!res.ok)throw issue(({401:'access',403:'denied',404:'denied',409:'rollover',429:'limit'})[res.status]||'network');
 let val;try{val=await res.json()}catch{throw issue('protocol')}return marketBatch(val,q);
}
function fresh(mode,date){return {id:keyOf(mode,date),mode,sessionDate:date,coverage:'fragment',rev:0,cursor:null,count:0,interruptions:0,recentBreaks:[],verified:null,initialAt:null,byTicker:Object.fromEntries(T.map(t=>[t,{count:0,lastRecno:null,firstRecno:null,lastTime:null}]))}}
function advance(base,batch,resume,now){
 check(base.sessionDate===batch.sessionDate,'rollover');const m=structuredClone(base);
 let prev=m.cursor;
 const ids=new Set();
 for(const r of batch.rows){
   const b=m.byTicker[r?.secid];check(b&&rowOK(r,m.sessionDate)&&(!b.lastRecno||cmp(r.recno,b.lastRecno)>0)&&!ids.has(r.secid+'/'+r.tradeno));
   if(m.mode==='market'){check(!prev||cmp(r.recno,prev)>0);prev=r.recno;}
   b.count++;b.firstRecno??=r.recno;b.lastRecno=r.recno;b.lastTime=r.tradedate+' '+r.tradetime;m.count++;ids.add(r.secid+'/'+r.tradeno);
 }
 m.cursor=prev;m.rev++;m.initialAt??=now;m.verified=now;if(base.rev&&(resume||now-base.verified>90000)){m.interruptions++;m.recentBreaks=[...(m.recentBreaks||[]),{from:base.verified,to:now,reason:resume?'manual-resume':'late-poll'}].slice(-24)}
 return m;
}
function storeDB(factory=globalThis.indexedDB){
 let opening;
 function db(){if(!factory)return Promise.reject(issue('storage'));return opening??=new Promise((resolve,reject)=>{
  const req=factory.open('si-iss-promo-recorder-v8',1);req.onupgradeneeded=()=>{
   const db=req.result;db.createObjectStore('sessions',{keyPath:'id'});
   const s=db.createObjectStore('rows',{keyPath:['archive','ticker','order']});
   s.createIndex('byTrade',['archive','ticker','tradeId'],{unique:true});
  };req.onerror=()=>{opening=null;reject(issue('storage'))};req.onblocked=()=>{opening=null;reject(issue('storage'))};
  req.onsuccess=()=>{const d=req.result;d.onversionchange=()=>{d.close();opening=null};resolve(d)};
 })}
 const reqPromise=r=>new Promise((yes,no)=>{r.onsuccess=()=>yes(r.result);r.onerror=()=>no(issue('storage'))});
 async function list(){return (await reqPromise((await db()).transaction('sessions').objectStore('sessions').getAll())).sort((a,b)=>b.verified-a.verified)}
 async function get(id){return reqPromise((await db()).transaction('sessions').objectStore('sessions').get(id))}
 async function commit(base,batch,resume,signal){
   const next=advance(base,batch,resume,Date.now()),database=await db();
   check(!signal?.aborted,'network');
   return new Promise((resolve,reject)=>{
    const tx=database.transaction(['sessions','rows'],'readwrite'),sessions=tx.objectStore('sessions'),rows=tx.objectStore('rows');let problem;
    const abort=()=>{try{tx.abort()}catch{}},cancel=k=>{problem=issue(k);abort()};
    const done=()=>signal?.removeEventListener('abort',abort);signal?.addEventListener('abort',abort,{once:true});
    tx.oncomplete=()=>{done();resolve(next)};tx.onabort=()=>{done();reject(problem||issue(tx.error?.name==='ConstraintError'?'protocol':'storage'))};
    const req=sessions.get(base.id);req.onsuccess=()=>{
     if((req.result?.rev??0)!==base.rev||base.rev&&req.result?.initialAt!==base.initialAt){cancel('race');return}
     const write=()=>{for(const r of batch.rows)rows.add({archive:base.id,ticker:r.secid,order:r.recno.padStart(19,'0'),tradeId:r.tradeno,r:{...clean(r),provider_access:'algopack-authenticated',capture_mode:base.mode}});
       sessions.put(next)};
     if(batch.rows.length){const count=rows.count();count.onsuccess=()=>{if(count.result+batch.rows.length>CAP){cancel('cap');return}write()}}else write();
    };
   })
 }
 const range=(archive,ticker)=>ticker?IDBKeyRange.bound([archive,ticker,''],[archive,ticker,'\uffff']):IDBKeyRange.bound([archive],[archive,[]]);
 async function read(archive,ticker,limit=CAP){
   const database=await db();return new Promise((resolve,reject)=>{
    const tx=database.transaction('rows'),s=tx.objectStore('rows'),out=[];
    // getAll on the bounded archive is used for export; compact chart views read backwards.
    if(limit>=CAP){const req=s.getAll(range(archive,ticker),CAP);req.onsuccess=()=>resolve(req.result.map(x=>x.r));req.onerror=()=>reject(issue('storage'));return}
    const req=s.openCursor(range(archive,ticker),'prev');req.onsuccess=()=>{const c=req.result;if(!c||out.length>=limit){resolve(out.reverse());return}out.push(c.value.r);c.continue()};req.onerror=()=>reject(issue('storage'));
   });
 }
 async function remove(meta){const database=await db();return new Promise((resolve,reject)=>{
  const tx=database.transaction(['sessions','rows'],'readwrite'),s=tx.objectStore('sessions'),req=s.get(meta.id);let stale=false;
  req.onsuccess=()=>{if(!req.result||req.result.rev!==meta.rev||req.result.initialAt!==meta.initialAt){stale=true;tx.abort();return}
   tx.objectStore('rows').delete(range(meta.id));s.delete(meta.id)};
  tx.oncomplete=resolve;tx.onabort=()=>reject(issue(stale?'race':'storage'));
 })}
 return {list,get,commit,read,remove};
}
async function read4(mode,key,base,probe,signal){
 if(mode==='market'){
   const q={key,mode:probe?'recent':base?.cursor?'next':'start',...(base?{sessionDate:base.sessionDate}:{}),...(!probe&&base?.cursor?{after:base.cursor}:{})};
   const b=await marketRead(q,signal);
   if(probe&&base?.cursor)check(b.rows.length&&cmp(b.rows.at(-1).recno,base.cursor)>=0,'rollover');return b;
 }
 check(mode==='separate'&&typeof window.siISS?.requestBatch==='function');
 // Only explicit selection of this mode can reach the four per-security authenticated routes.
 const result=await Promise.all(T.map(async ticker=>{
   const after=base?.byTicker[ticker].lastRecno;
   const q={key,ticker,session:'current',mode:probe?'recent':after?'next':'start',...(base?{sessionDate:base.sessionDate}:{}),...(!probe&&after?{after}:{})};
   const b=await window.siISS.requestBatch(q,signal,fetch);
   check(b.access==='authenticated'&&b.ticker===ticker&&b.stop!=='repeated-page');
   if(probe&&after)check(b.records.length&&cmp(b.lastRecno,after)>=0,'rollover');return b;
 }));
 const dates=new Set(result.map(x=>x.sessionDate).filter(Boolean));check(dates.size<=1,'rollover');const sessionDate=[...dates][0];check(day(sessionDate),'empty');
 return {sessionDate,rows:result.flatMap(x=>x.records.map(clean)),full:result.some(x=>x.stop==='cap'||x.records.length===1000&&probe),duplicates:result.reduce((a,x)=>a+x.duplicates,0)};
}
if(typeof document==='undefined'){globalThis.siISSMultiMath={advance,fresh,marketBatch,read4,storeDB,T};return}
const db=storeDB();let active=false,generation=0,controller=null,timer=null,secret='',mode='market',current=null,chosen=null,phase='idle',msg='Запись не запущена.',lastProbe=0,refreshPanel=()=>{},refreshArchives=()=>{},chartRef=null,showSerial=0;
function getState(){const m=active?current:chosen||current;return {active,phase,mode:active?mode:(m?.mode||mode),sessionDate:m?.sessionDate??null,message:msg,byTicker:structuredClone(m?.byTicker??fresh(mode,'').byTicker),archiveId:m?.id??null,lastCheck:m?.verified??null}}
function emit(){refreshPanel();window.dispatchEvent(new CustomEvent('si-iss-multi-changed'))}
function stop(text='Запись остановлена. Токен удалён; сохранённые сделки остаются в браузере.',why='stopped'){
 ++generation;active=false;secret='';clearTimeout(timer);timer=null;if(controller)controller.abort();controller=null;phase=why;msg=text;emit();
}
function guard(g){return active&&generation===g&&!document.hidden}
function status(b,n){return 'Проверено '+new Date(n.verified).toLocaleTimeString('ru-RU')+' · новых '+b.rows.length+' · всего '+n.count+'. '+(b.full?'Получена предельная порция; возможно отставание, продолжим по RECNO.':'Полнота и фактическая задержка не подтверждены.')+(n.interruptions?' Перерывов в проверках: '+n.interruptions+'.':'')}
function resumeCheck(probe,old){
 if(old.mode==='market'){if(old.cursor)check(probe.rows.length&&cmp(probe.rows.at(-1).recno,old.cursor)>=0,'rollover')}
 else for(const t of T){const prev=old.byTicker[t].lastRecno;if(prev){const last=probe.rows.filter(r=>r.secid===t).at(-1);check(last&&cmp(last.recno,prev)>=0,'rollover')}}
}
function schedule(){clearTimeout(timer);if(active&&!document.hidden)timer=setTimeout(()=>void cycle(generation,false),WAIT)}
async function cycle(g,opening){
 if(!guard(g)||controller)return;const ctrl=new AbortController();controller=ctrl;
 const timeout=setTimeout(()=>ctrl.abort(),24000);
 try{
  let batch,base=current,resume=false;
  if(opening||Date.now()-lastProbe>=60000){
    const probe=await read4(mode,secret,opening?null:base,true,ctrl.signal);if(!guard(g))return;
    if(opening){base=await db.get(keyOf(mode,probe.sessionDate));if(!guard(g))return;
     if(!base){base=fresh(mode,probe.sessionDate);batch=probe}else{resumeCheck(probe,base);resume=true}
    }lastProbe=Date.now();
  }
  batch??=await read4(mode,secret,base,false,ctrl.signal);if(!guard(g))return;check(!ctrl.signal.aborted,'network');
  const next=await db.commit(base,batch,resume,ctrl.signal);if(!guard(g))return;
  current=chosen=next;phase='recording';msg=status(batch,next);emit();if(opening)refreshArchives();
  if(batch.rows.length&&chartRef?.archive===next.id&&batch.rows.some(r=>r.secid===chartRef.ticker))void refreshChart(next);
 }catch(e){if(guard(g)){const c=Object.hasOwn(messages,e?.code)?e.code:'network';stop((c==='access'&&mode==='market'?messages.access+' '+messages.denied:messages[c])+' Токен удалён.',c==='rollover'?'rollover':'error');refreshArchives()}}
 finally{clearTimeout(timeout);if(g===generation){controller=null;schedule()}}
}
function start(m,key){
 if(active)return;check(['market','separate'].includes(m));check(validKey(key),'key');check(!document.hidden,'network');
 mode=m;secret=key;lastProbe=0;current=null;active=true;phase='connecting';msg='Проверяем права, сессию и сохранённый курсор. График не изменится.';const g=++generation;emit();void cycle(g,true);
}
function chartOK(){return document.getElementById('replay')?.hidden!==false}
async function getRecords(ticker,archive){if(!T.includes(ticker))return [];const m=archive||(active?current?.id:chosen?.id||current?.id);if(!m)return [];return db.read(m,ticker)}
function chartWarning(meta,n){return 'Авторизованный ISS AlgoPack · '+name(meta.mode)+' · сессия '+meta.sessionDate+'. Показано последних '+n+' сделок инструмента. Первое окно неполное; перерывов при возобновлении: '+meta.interruptions+'. RECNO рынка не является непрерывным номером по тикеру. Задержка не подтверждена.'}
async function refreshChart(meta){
 const ref=chartRef,s=showSerial,feed=window.siLocalFeed;
 const same=()=>{const f=feed?.getState?.();return ref===chartRef&&s===showSerial&&ref?.archive===meta.id&&f?.label===LABEL&&f.ticker===ref.ticker&&chartOK()};
 if(!same())return;try{const rows=await db.read(meta.id,ref.ticker,VIEW);if(rows.length&&same())feed.apply({ticker:ref.ticker,records:rows,label:LABEL,warning:chartWarning(meta,rows.length)})}catch{/* The local capture is independent of chart rendering. */}
}
async function show(ticker,archive){
 if(!T.includes(ticker)||!chartOK())return false;const meta=archive||(active?current:chosen||current);if(!meta||!meta.byTicker[ticker]?.count)return false;
 const seq=++showSerial,feed=window.siLocalFeed;const origin=feed?.getState?.();
 if(!feed?.apply)return false;const rows=await db.read(meta.id,ticker,VIEW),now=feed.getState?.();
 if(seq!==showSerial||!rows.length||!chartOK()||origin?.ticker!==now?.ticker||origin?.label!==now?.label)return false;
 feed.pauseLiveForImport?.();const result=feed.apply({ticker,label:LABEL,records:rows,warning:chartWarning(meta,rows.length)});if(result?.deferred)return false;
 chartRef={archive:meta.id,ticker};return true;
}
let dialog=null;
function open(preferred){
 if(dialog?.open)return;
 const d=document.createElement('dialog');dialog=d;d.id='iss-multi-dialog';d.setAttribute('aria-labelledby','im-title');
 d.innerHTML='<div class="head"><b id="im-title">ISS Promo · запись 4 контрактов</b><button type="button" data-i="close" aria-label="Закрыть">×</button></div><section class="im-body"><p>SiH7, CRH7, CNYRUBF и USDRUBF записываются вместе, независимо от графика. Только чтение. В скрытой вкладке и при закрытии страницы запись останавливается.</p><div class="im-form"><label>Маршрут ISS<select data-i="mode"><option value="market">Один рыночный запрос</option><option value="separate">4 отдельных курсора (резерв)</option></select></label><label>Токен AlgoPack<input data-i="key" type="password" maxlength="8192" autocomplete="off" spellcheck="false" autocapitalize="off" placeholder="Только в памяти вкладки"></label></div><p data-i="route" class="im-small"></p><div class="im-actions"><button data-i="start" type="button">Начать / продолжить запись</button><button data-i="stop" type="button">Остановить</button></div><div class="im-state" role="status" data-i="state"></div><div class="im-grid" data-i="grid"></div><p class="im-small">Опрос через 12 секунд после ответа, не поток. Раз в минуту отдельно перепроверяется сессия. Первая порция: последние доступные сделки, не история всей сессии. Шаг RECNO относится к рынку; он не доказывает пропуск или полноту по отдельному тикеру. Задержка неизвестна.</p><hr><h3>Локальные записи</h3><label>Сессия / маршрут<select data-i="archive"></select></label><div class="im-form"><label>Контракт для графика<select data-i="ticker"></select></label><div class="im-actions"><button data-i="show" type="button">На график</button></div></div><p data-i="coverage" class="im-small"></p><p class="im-small">На график выводится до 12 000 последних строк контракта. Экспорт JSON включает все четыре контракта выбранной сессии, курсоры и происхождение строк. При открытии сохранённой записи ключ не нужен.</p><div class="im-actions"><button data-i="export" type="button">Экспорт сессии JSON</button><button data-i="delete" type="button">Удалить эту запись…</button></div><p data-i="info" role="status"></p></section>';
 document.body.append(d);const el=k=>d.querySelector('[data-i="'+k+'"]');let selected=null,serial=0,listed=[],busy=false;
 for(const t of T)el('ticker').add(new Option(t,t));el('ticker').value=T.includes(preferred)?preferred:T[0];el('mode').value=mode;
 const info=t=>{el('info').textContent=t};
 function route(){el('route').textContent=el('mode').value==='market'?'AlgoPack с Bearer-токеном: рыночный метод с фильтром четырёх SECID. Право доступа проверяется вашим запросом.':'Отдельное разрешение: кнопка запуска отправит четыре запроса с Bearer-токеном к контрактным методам RFUD. Это другой архив; публичный ISS не используется.'}
 function buttons(){el('show').disabled=busy||!selected?.byTicker?.[el('ticker').value]?.count;el('export').disabled=busy||!selected;el('delete').disabled=busy||active||!selected}
 function paint(){
  el('mode').disabled=active;el('key').disabled=active;el('start').disabled=active;el('stop').disabled=!active;el('state').textContent=msg;route();
  if(current&&selected?.id===current.id)selected=current;
  const meta=active?current:selected||current;
  const report=selected,br=report?.recentBreaks?.at(-1);el('coverage').textContent=report?'Последняя проверка: '+new Date(report.verified).toLocaleString('ru-RU')+' (время браузера). Перерывов в проверках: '+report.interruptions+'.'+(br?' Последний: '+new Date(br.from).toLocaleString('ru-RU')+' — '+new Date(br.to).toLocaleString('ru-RU')+'.':''):'Локальный архив пока пуст.';
  const grid=el('grid');grid.replaceChildren();
  for(const t of T){const cell=document.createElement('div'),b=document.createElement('b'),num=document.createElement('span'),when=document.createElement('small');b.textContent=t;const v=meta?.byTicker?.[t];num.textContent=(v?.count||0).toLocaleString('ru-RU')+' сделок';when.textContent=v?.count?(v.lastTime+' МСК · RECNO '+v.lastRecno):'Нет записанных сделок';cell.append(b,num,when);grid.append(cell)}
  buttons();
 }
 async function archives(prefer){
  const n=++serial;try{const a=await db.list();if(n!==serial||!d.open)return;listed=a;
   const want=prefer||((active&&current)?current.id:selected?.id||chosen?.id);
   selected=a.find(x=>x.id===want)||a[0]||null;if(!active)chosen=selected;
   const pick=el('archive');pick.replaceChildren();if(!a.length)pick.add(new Option('Нет сохранённых сессий',''));
   for(const meta of a)pick.add(new Option(meta.sessionDate+' · '+name(meta.mode),meta.id));if(selected)pick.value=selected.id;paint();
  }catch{info(messages.storage);paint()}
 }
 async function doLocal(fn){if(busy)return;busy=true;buttons();try{await fn()}catch(e){info(messages[e?.code]||'Не удалось выполнить операцию с локальной записью.')}finally{busy=false;buttons()}}
 el('mode').onchange=route;el('ticker').onchange=buttons;el('archive').onchange=()=>{selected=listed.find(x=>x.id===el('archive').value)||null;if(!active)chosen=selected;info('');paint()};
 el('start').onclick=()=>{const key=el('key').value.trim().replace(/^Bearer\s+/i,'');el('key').value='';info('');try{start(el('mode').value,key)}catch(e){info(messages[e?.code]||messages.network)}};
 el('stop').onclick=()=>{stop();void archives()};
 el('show').onclick=()=>void doLocal(async()=>{const ok=await show(el('ticker').value,selected);info(ok?'График переключён на выбранную запись.':'Нет сделок для графика или включён режим повтора.');if(ok)d.close()});
 el('export').onclick=()=>void doLocal(async()=>{
  const m=selected;if(!m)return;
  // Counts+cursor and exported records must belong to precisely the same committed revision.
  const before=await db.get(m.id);if(!before)throw issue('race');
  const records=await db.read(m.id,null),after=await db.get(m.id);
  if(before.rev!==after?.rev||before.initialAt!==after?.initialAt||records.length!==before.count)throw issue('race');
  const url=URL.createObjectURL(new Blob([JSON.stringify({format:'si-iss-promo-recorder-v8',provider:'MOEX ISS AlgoPack · Bearer',tickers:T,coverage:'fragment',archive:before,records})],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='ISS-Promo-4-'+before.mode+'-'+before.sessionDate+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);info('Экспортировано сделок: '+records.length+'.');
 });
 el('delete').onclick=()=>void doLocal(async()=>{const m=selected;if(active||!m||!window.confirm('Удалить все четыре локальные ленты за '+m.sessionDate+' ('+name(m.mode)+')? Отменить удаление нельзя.'))return;await db.remove(m);if(current?.id===m.id)current=null;if(chosen?.id===m.id)chosen=null;if(chartRef?.archive===m.id)chartRef=null;selected=null;await archives();info('Локальная запись удалена.');emit()});
 el('close').onclick=()=>d.close();
 refreshPanel=paint;refreshArchives=()=>void archives();d.addEventListener('close',()=>{el('key').value='';dialog=null;refreshPanel=()=>{};refreshArchives=()=>{};d.remove()},{once:true});
 route();d.showModal();paint();void archives();
}
window.addEventListener('pagehide',()=>{if(active)stop('Страница закрыта. Запись остановлена; токен удалён.','paused');dialog?.close()});
document.addEventListener('visibilitychange',()=>{if(document.hidden){const entry=dialog?.querySelector('[data-i="key"]');if(entry)entry.value='';if(active)stop('Вкладка скрыта. Запись остановлена; токен удалён. Для возобновления введите его заново.','paused')}});
open.open=open;(window.siSourceModules??={}).issmulti=open;
window.siISSMulti=Object.freeze({open,getState,getRecords,show,listCoverage:()=>db.list().then(a=>a.map(({sessionDate,mode,byTicker,interruptions})=>({sessionDate,mode,byTicker,interruptions}))),stop:()=>{if(active)stop()}});
void db.list().then(a=>{if(!active&&!current&&!chosen&&a[0]){chosen=a[0];mode=chosen.mode;msg='Сохранена локальная запись за '+chosen.sessionDate+'. Автоопрос не запущен.';emit()}}).catch(()=>{});
})();
