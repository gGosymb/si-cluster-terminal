/* A read does not switch the chart, stop a live tape, or transmit the user's Finam data.
   Reconciliation and optional export are local to the tab. */
(()=>{'use strict';
 const tickers=['SiH7','CRH7','CNYRUBF','USDRUBF'],MAX=40000;
 const idOK=x=>typeof x==='string'&&/^[1-9]\d{0,18}$/.test(x);
 const integerCmp=(a,b)=>a.length-b.length||(a===b?0:a>b?1:-1);
 const timestamp=r=>r.tradedate+' '+r.tradetime,sec=r=>timestamp(r).slice(0,19);
 const date=d=>typeof d==='string' && /^\d{4}-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
 const validTime=r=>date(r.tradedate)&&typeof r.tradetime==='string'&&/^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?$/.test(r.tradetime);
 const no=reason=>({ok:false,reason,added:0});
 const knownSide=s=>s==='B'||s==='S';
 // Public ISS generally timestamps to seconds; compare all common reported digits.
 function sameTime(a,b){if(sec(a)!==sec(b))return false;const x=a.tradetime.slice(9),y=b.tradetime.slice(9);return x.slice(0,Math.min(x.length,y.length))===y.slice(0,Math.min(x.length,y.length));}
 function inspect(base,data){
  if(!data?.records?.length)return no('Нет сделок ISS для сверки.');
  if(base?.idConflicts)return no('В исходной ленте Finam есть конфликтующие ID. Объединение отклонено.');
  if(!base?.records?.length||base.ticker!==data.ticker)return no('Для сверки откройте сделки Finam того же контракта.');
  if(!tickers.includes(data.ticker)||!date(data.sessionDate))return no('Не подтверждены точный контракт и торговая сессия.');
  const f=base.records,rows=data.records;
  if(f.some(r=>r?.source!=='FINAM'||r.secid!==base.ticker||!validTime(r)))return no('Нужен исходный набор Finam с подтверждённым происхождением каждой строки.');
  if(rows.some(r=>r?.source!=='MOEX ISS'||r.secid!==data.ticker||r.board!=='RFUD'||r.trade_session_date!==data.sessionDate||!validTime(r)||!idOK(r.tradeno)||!idOK(r.recno)))return no('Строки ISS не подтверждают выбранный контракт, сессию и биржевые номера.');
  const byNo=new Map(),finIDs=new Set(),confirmed=new Set(),matched=[];let priorRec=null,priorTime=null;
  for(const r of rows){const t=sec(r);if(byNo.has(r.tradeno)||(priorRec&&integerCmp(priorRec,r.recno)>=0)||(priorTime&&t<priorTime))return no('Неоднозначный порядок или повторные номера в ISS.');byNo.set(r.tradeno,r);priorRec=r.recno;priorTime=t;}
  for(const r of f){
   if(typeof r.tradeno!=='string')continue;
   if(finIDs.has(r.tradeno))return no('В Finam повторяется ID. Дубли нельзя исключить.');finIDs.add(r.tradeno);
   const x=byNo.get(r.tradeno);if(!x)continue;
   if((r.trade_session_date!=null&&r.trade_session_date!==x.trade_session_date)||!sameTime(x,r)||r.price!==x.price||r.quantity!==x.quantity||
      (knownSide(x.buysell)&&knownSide(r.buysell)&&x.buysell!==r.buysell)||(r.openposition!=null&&x.openposition!=null&&x.openposition!==r.openposition)||x.offmarketdeal===1)
    return no('Одинаковый ID имеет разные параметры сделки или сессии. Объединение отклонено.');
   confirmed.add(x.tradeno);matched.push(x);
  }
  if(matched.length<2)return no('Меньше двух совпавших биржевых ID с той же ценой, количеством и временем. Источники показаны отдельно.');
  matched.sort((a,b)=>integerCmp(a.recno,b.recno));const left=matched[0],right=matched.at(-1),lo=sec(left),hi=sec(right);
  if(lo>=hi)return no('Совпавшие ID в одной секунде не ограничивают проверяемый интервал.');
  const occupied=new Set();for(const r of f){const s=sec(r);if(s<lo||s>hi)continue;occupied.add(s);
   if(!confirmed.has(r.tradeno))return no('Между границами есть запись Finam без проверенного совпадения. Источники оставлены отдельно.');}
  const extra=[];let held=0;for(const x of rows){if(confirmed.has(x.tradeno)||integerCmp(x.recno,left.recno)<=0||integerCmp(x.recno,right.recno)>=0)continue;
   // Don't manufacture an ordering for ISS ticks sharing the same second as higher-resolution Finam trades.
   if(occupied.has(sec(x))||x.offmarketdeal!==0){held++;continue;}extra.push(x);}
  if(f.length+extra.length>150000)return no('Результат превосходит вместимость графика; сузьте фрагмент.');
  return {ok:true,reason:'Сверены биржевые ID, контракт, параметры и время сделок; сессия совпавших записей подтверждена ISS.',matched:matched.length,added:extra.length,held,from:lo,to:hi,firstRecno:left.recno,lastRecno:right.recno,extra};
 }
 const accessFor=q=>Object.hasOwn(q,'key')?'authenticated':'public-delayed';
 const LABEL='ISS Promo · опрос',WAIT=4000,PROBE=60000;
 const validKey=k=>typeof k==='string'&&k.length>0&&k.length<=8192&&/^[A-Za-z0-9._~+\/-]+=*$/.test(k);
 const normalizeKey=k=>typeof k==='string'?k.trim().replace(/^Bearer\s+/i,''):'';
 const failure=(code,message)=>Object.assign(new Error(message||errors[code]||errors.protocol),{code});
 const errors={publicAccess:'ISS ограничил публичный доступ к данным.',access:'ISS отклонил токен или не подтвердил доступ AlgoPack. Проверьте подписку Promo и токен.',rollover:'Дата сессии, контракт или RECNO изменились. Нужно заново проверить текущую сессию.',limit:'ISS ограничил частоту запросов. Повторите вручную позже.',
  protocol:'Неподтверждённый или противоречивый ответ ISS.',network:'Нет подтверждённого ответа ISS.',empty:'В текущей сессии нет подтверждённых сделок ISS.',repeated:'ISS повторил страницу. Продолжение нельзя подтвердить.',
  cap:'Достигнут предел фрагмента 40 000 сделок.',chart:'Не удалось применить сделку к тиковому графику.',timeout:'Истекло время ожидания ISS.'};
 const causes={'empty-page':'Биржа вернула пустую следующую страницу.','recent-window':'Показано последнее доступное окно, а не сессия целиком.','cap':'Достигнут лимит запроса; возможны следующие страницы.','repeated-page':'ISS повторил страницу; чтение остановлено.'};
 const rowFields=['secid','board','source','trade_session_date','tradedate','tradetime','tradeno','recno','price','quantity','buysell','openposition','oi_delta','offmarketdeal'];
 const snapRow=r=>Object.fromEntries(rowFields.map(k=>[k,r[k]]));
 const exactRow=(a,b)=>rowFields.every(k=>a[k]===b[k]);
 function checkBatch(x,q){
  const access=accessFor(q),auth=access==='authenticated';
  if(!x||x.ticker!==q.ticker||x.session!==q.session||x.mode!==q.mode||x.coverage!=='fragment'||x.access!==access||!Array.isArray(x.records)||x.records.length>(q.mode==='recent'?1000:4000)||x.delayMinutes!==(auth?null:15)||!Number.isInteger(x.pages)||x.pages<1||x.pages>(q.mode==='recent'?1:4)||!Number.isSafeInteger(x.duplicates)||x.duplicates<0||!Object.hasOwn(causes,x.stop))throw failure('protocol');
  if((x.records.length&&!date(x.sessionDate))||x.sessionDate!==null&&!date(x.sessionDate)||(q.sessionDate&&x.sessionDate!==q.sessionDate))throw failure('rollover');
  const seen=new Set();let prev=q.after||null,lastTime=null;
  for(const r of x.records){
   if(r?.source!=='MOEX ISS'||r.secid!==x.ticker||r.board!=='RFUD'||r.trade_session_date!==x.sessionDate||!idOK(r.tradeno)||!idOK(r.recno)||!validTime(r)||!Number.isFinite(r.price)||r.price<=0||!Number.isSafeInteger(r.quantity)||r.quantity<=0||r.oi_delta!==null||!['B','S','?'].includes(r.buysell)||r.openposition!==null&&(!Number.isSafeInteger(r.openposition)||r.openposition<0)||![null,0,1].includes(r.offmarketdeal)||seen.has(r.tradeno)||(prev&&integerCmp(r.recno,prev)<=0)||(lastTime&&sec(r)<lastTime))throw failure('protocol');
   seen.add(r.tradeno);prev=r.recno;lastTime=sec(r);
  }
  if(x.firstRecno!==(x.records[0]?.recno??null)||x.lastRecno!==(x.records.at(-1)?.recno??q.after??null))throw failure('protocol');
  if(x.next&&(!x.records.length||x.next.after!==prev||x.next.sessionDate!==x.sessionDate||x.stop!=='cap'||q.mode==='recent'))throw failure('protocol');
  if(!x.next&&x.stop==='cap'&&x.records.length&&q.mode!=='recent')throw failure('protocol');
  return x;
 }
 function cleanBatch(x){return {ticker:x.ticker,session:x.session,sessionDate:x.sessionDate,mode:x.mode,access:x.access,delayMinutes:x.delayMinutes,coverage:x.coverage,stop:x.stop,pages:x.pages,duplicates:x.duplicates,
   firstRecno:x.firstRecno,lastRecno:x.lastRecno,next:x.next?{after:x.next.after,sessionDate:x.next.sessionDate}:null,records:x.records.map(snapRow)};}
 function joinBatches(a,b,live=false){
  if(!a)return b;
  if(a.ticker!==b.ticker||a.sessionDate!==b.sessionDate||a.session!==b.session||a.access!==b.access||a.delayMinutes!==b.delayMinutes||b.mode!=='next'||(!live&&!a.next))throw failure('rollover','Продолжение не относится к открытому фрагменту.');
  if(a.records.length+b.records.length>MAX)throw failure('cap');
  const seen=new Set(a.records.map(r=>r.tradeno));
  if(b.records.some(r=>seen.has(r.tradeno))||(a.lastRecno&&b.firstRecno&&integerCmp(a.lastRecno,b.firstRecno)>=0)||(a.records.length&&b.records.length&&sec(b.records[0])<sec(a.records.at(-1))))throw failure('protocol','Повторный фрагмент или конфликт ID/RECNO.');
  return {...a,records:[...a.records,...b.records],pages:a.pages+b.pages,duplicates:a.duplicates+b.duplicates,lastRecno:b.lastRecno||a.lastRecno,next:b.next,stop:b.stop};
 }
 const combine=(a,b)=>joinBatches(a,b,false);
 const accessText=x=>x.access==='authenticated'?'ISS AlgoPack Promo, с авторизацией. Фактическая задержка не подтверждена.':'ISS с задержкой 15 мин.';
 function summary(x){const r=x.records;return [x.ticker+' · торговая сессия '+(x.sessionDate||'не установлена')+' · '+accessText(x),
  r.length+' сделок · '+x.pages+' стр. · повторы страниц/строк: '+x.duplicates+'.',r.length?'Время сделок: '+timestamp(r[0])+' — '+timestamp(r.at(-1))+' МСК.':'Сделок в ответе нет.',r.length?'RECNO '+x.firstRecno+' … '+x.lastRecno+'.':'',causes[x.stop]||'', 'Шаг RECNO относится не только к этому инструменту. Полнота интервала не доказана; ΔОИ доступна только при проверенной смежности RECNO.'].filter(Boolean).join('\n');}
 async function requestBatch(q,signal,fetcher){
  let response;try{response=await fetcher('/api/iss',{method:'POST',credentials:'same-origin',mode:'same-origin',cache:'no-store',redirect:'error',referrerPolicy:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify(q),signal});}catch{throw failure('network')}
  if(!response.ok)throw failure(({401:Object.hasOwn(q,'key')?'access':'publicAccess',403:Object.hasOwn(q,'key')?'access':'publicAccess',409:'rollover',429:'limit'})[response.status]||'network');
  let json;try{json=await response.json()}catch{throw failure('protocol')}
  return cleanBatch(checkBatch(json,q));
 }
 function probeBatch(a,b){
  if(a.ticker!==b.ticker||a.session!==b.session||a.sessionDate!==b.sessionDate||a.access!==b.access||b.mode!=='recent')throw failure('rollover');
  if(!b.records.length)throw failure('empty','Не удалось подтвердить сессию повторным запросом.');
  if(!b.lastRecno||integerCmp(b.lastRecno,a.lastRecno)<0||sec(b.records.at(-1))<sec(a.records.at(-1)))throw failure('rollover');
  const byNo=new Map(a.records.map(r=>[r.tradeno,r])),byRec=new Map(a.records.map(r=>[r.recno,r]));
  if(b.records.some(r=>byNo.has(r.tradeno)&&!exactRow(byNo.get(r.tradeno),r)||byRec.has(r.recno)&&!exactRow(byRec.get(r.recno),r)))throw failure('protocol');
 }
 function makeLive(io){
  let secret='',batch=null,timer=null,aborter=null,epoch=0,probeAt=0,applying=false;
  let state={active:false,ticker:null,sessionDate:null,phase:'idle',count:0,lastRecno:null,lastTrade:null,lastCheck:null,message:'Автоопрос не запущен.'};
  const getState=()=>({...state});
  const publish=changes=>{state={...state,...changes};io.paint(getState())};
  function cancel(){epoch++;if(timer!==null)io.cancel(timer);timer=null;if(aborter)aborter.abort();aborter=null;}
  function stop(message='Опрос остановлен вручную. Последний проверенный снимок сохранён; токен удалён.',phase='stopped'){
   const had=!!secret||state.active;cancel();secret='';batch=null;
   if(had||phase==='error'||phase==='rollover')publish({active:false,phase,message});
  }
  function message(newRows){return 'ISS Promo: '+(newRows===null?'получен начальный фрагмент.':newRows?'получено новых сделок: '+newRows+'.':'Новых сделок в ответе нет.')+' Частота опроса ≈4 с после ответа, фактическая задержка неизвестна.';}
  function publishBatch(newRows,isProbe=false){
   const tail=batch.records.at(-1);publish({active:true,ticker:batch.ticker,sessionDate:batch.sessionDate,phase:'polling',count:batch.records.length,lastRecno:batch.lastRecno,lastTrade:timestamp(tail),lastCheck:io.now(),message:isProbe?'Сессия повторно подтверждена; продолжим по прежнему RECNO. Задержка не подтверждена.':message(newRows)});
  }
  function apply(a){
   applying=true;
   try{const res=io.apply({ticker:a.ticker,label:LABEL,warning:'Опрос ISS с авторизацией AlgoPack Promo (не push). Полнота и фактическая задержка не подтверждены. '+summary(a),records:a.records});
    if(res?.deferred)throw failure('chart');return res;
   }catch{throw failure('chart')}finally{applying=false;}
  }
  function schedule(ms=WAIT){if(timer!==null)io.cancel(timer);timer=null;if(secret&&!io.hidden())timer=io.later(()=>{timer=null;void poll()},ms);}
  function guard(){
   if(!secret)return false;
   if(!applying&&io.valid&&io.valid(batch.ticker)===false){stop('Изменился источник, контракт или режим графика. Токен ISS удалён.');return false}
   if(io.hidden()){if(state.phase!=='paused'){cancel();publish({phase:'paused',message:'Вкладка скрыта. Опрос на паузе, сетевых запросов нет.'});}return false}
   return true;
  }
  async function poll(){
   if(!secret||aborter||!guard())return;
   const ctrl=new AbortController(),ticket=epoch;aborter=ctrl;let timedOut=false;
   const deadline=io.later(()=>{timedOut=true;ctrl.abort()},23000);
   const still=()=>ticket===epoch&&!!secret&&!io.hidden()&&io.valid?.(batch.ticker)!==false;
   try{
    // RECNO may reset at session rollover. Periodically re-check current recent window
    // with the SAME expected session date, never adopt a new session silently.
    const recheck=io.now()>=probeAt;
    const q={ticker:batch.ticker,session:'current',sessionDate:batch.sessionDate,key:secret,...(recheck?{mode:'recent'}:{mode:'next',after:batch.lastRecno})};
    const incoming=await io.read(q,ctrl.signal);if(!still())return;
    if(ctrl.signal.aborted)throw failure(timedOut?'timeout':'network');
    if(incoming.stop==='repeated-page')throw failure('repeated');
    if(recheck){probeBatch(batch,incoming);probeAt=io.now()+PROBE;publishBatch(0,true);}
    else if(incoming.records.length){
      const combined=joinBatches(batch,incoming,true);
      apply(combined);batch=combined;publishBatch(incoming.records.length);
    }else publishBatch(0);
   }catch(e){if(still()){
    const code=timedOut?'timeout':Object.hasOwn(errors,e?.code)?e.code:'network';stop(errors[code]+' Последний проверенный график оставлен, токен ISS удалён.',code==='rollover'?'rollover':'error');
   }}finally{io.cancel(deadline);if(ticket===epoch){aborter=null;schedule()}}
  }
  function start(initial,key){
   if(secret||!validKey(key)||initial?.access!=='authenticated'||initial.session!=='current'||initial.mode!=='recent'||!date(initial.sessionDate)||!initial.records?.length||!idOK(initial.lastRecno)||io.hidden())throw failure('empty');
   if(initial.stop==='repeated-page')throw failure('repeated');
   // The caller has validated the fresh recent response. Only now release the previous source.
   try{io.pause();apply(initial);}catch{throw failure('chart')}
   secret=key;batch=initial;probeAt=io.now()+PROBE;
   publishBatch(null);schedule();
   return getState();
  }
  function reconcile(){
   if(!secret||applying)return;
   if(!guard())return;
   if(state.phase==='paused'){probeAt=0;publish({phase:'polling',message:'Вкладка видна. Перепроверяем прежнюю сессию перед продолжением.'});schedule(0);}
  }
  return {start,stop:()=>stop(),getState,reconcile};
 }
 const api={inspect,checkBatch,combine,summary,makeLive,requestBatch,validKey,probeBatch};if(typeof document==='undefined'){globalThis.siISS=api;return;}
 let panel=null,data=null,undo=null,paintPanel=null,cancelPanelActivation=null;
 const live=makeLive({
   now:()=>Date.now(),hidden:()=>!!document.hidden,
   valid:ticker=>{const state=window.siLocalFeed?.getState?.();return (!state||(state.ticker===ticker&&state.label===LABEL))&&(document.getElementById?.('replay')?.hidden!==false);},
   later:(f,ms)=>setTimeout(f,ms),cancel:t=>clearTimeout(t),read:(q,signal)=>requestBatch(q,signal,fetch),
   pause:()=>{if(typeof window.siLocalFeed?.pauseLiveForImport!=='function')throw failure('chart');window.siLocalFeed.pauseLiveForImport('isslive')},
   apply:p=>{if(typeof window.siLocalFeed?.apply!=='function')throw failure('chart');return window.siLocalFeed.apply(p)},
   paint:s=>{
    const f=window.siLocalFeed?.getState?.();
    if(s.ticker&&(!f||f.ticker===s.ticker&&f.label===LABEL))window.siLocalFeed?.status?.({ticker:s.ticker,phase:s.phase,text:s.message});
    paintPanel?.(s);if(typeof CustomEvent!=='undefined')window.dispatchEvent?.(new CustomEvent('si-iss-live-changed'));
   }
 });
 const disconnect=()=>{cancelPanelActivation?.();live.stop()};
 window.siISSLive=Object.freeze({stop:disconnect,getState:live.getState});
 window.addEventListener('si-feed-changed',live.reconcile);
 document.addEventListener?.('visibilitychange',live.reconcile);
 window.addEventListener('pagehide',disconnect);
 function open(preferred){
  if(panel?.open)return;
  const d=document.createElement('dialog');panel=d;d.id='iss-dialog';d.setAttribute('aria-labelledby','iss-title');
  d.innerHTML=`<div class="head"><b id="iss-title">MOEX ISS · сделки и сверка</b><button type="button" aria-label="Закрыть">×</button></div><section style="padding:14px 16px;display:grid;gap:10px;line-height:1.45">
  <div>Это отдельная биржевая лента. Без ключа ISS публикует данные с задержкой 15 минут; по токену AlgoPack доступ и задержка зависят от подписки. Просмотр и сверка не останавливают Finam, CSV или другой источник.</div>
  <label>Доступ <select id="iss-access"><option value="public">Открытый ISS · 15 мин</option><option value="promo">AlgoPack Promo · с токеном</option></select></label>
  <div id="iss-auth" hidden><label for="iss-key">Токен AlgoPack для чтения данных</label><input id="iss-key" type="password" maxlength="8192" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="Токен из личного кабинета MOEX" style="width:100%;box-sizing:border-box"><small>Токен передаётся только приватному серверу терминала при запросе к MOEX. Не сохраняется. Ключ просмотра удаляется при закрытии окна; ключ опроса остаётся только в памяти до остановки или перезагрузки.</small><button type="button" id="iss-clear-key">Удалить токен просмотра</button></div>
  <label>Контракт <select id="iss-ticker"></select></label><label>Сессия биржи <select id="iss-session"><option value="current">Текущая</option><option value="previous">Предыдущая</option></select></label>
  <label>Фрагмент <select id="iss-mode"><option value="recent">Последние до 1 000 опубликованных сделок</option><option value="start">От начала выдачи (до 4 000 за запрос)</option></select></label>
  <label>Проверить дату торговой сессии (необязательно) <input id="iss-date" type="date"></label>
  <button type="button" class="primary" id="iss-load">Получить сделки ISS (просмотр)</button><button type="button" id="iss-more" hidden>Продолжить за последним RECNO</button>
  <div id="iss-status" role="status" aria-live="polite"></div><pre id="iss-coverage" style="white-space:pre-wrap"></pre>
  <details id="iss-report" hidden><summary>Посмотреть сделки и источник данных</summary><pre id="iss-sample" style="font-size:12px;max-height:240px;overflow:auto"></pre><button type="button" id="iss-export">Скачать фрагмент ISS и описание охвата (JSON)</button></details>
  <div id="iss-compare-info" style="white-space:pre-line"></div><button type="button" id="iss-compare" hidden>Сверить с открытой лентой Finam</button>
  <button type="button" id="iss-merge" hidden>Добавить проверенные сделки в снимок Finam</button><button type="button" id="iss-apply" hidden>Открыть ISS как отдельный снимок на графике</button>
  <button type="button" id="iss-undo" hidden>Вернуть предыдущий снимок графика</button>
  <section id="iss-poll" style="border-top:1px solid #3b4255;padding-top:10px;display:grid;gap:7px"><b>AlgoPack Promo · периодический опрос</b>
    <small>Только один контракт текущей сессии. Начинаем с последнего окна, затем читаем новые RECNO примерно каждые 4 секунды после ответа. Это не push-поток; фактическая задержка и полный охват не гарантированы. Опрос приостанавливается в скрытой вкладке, при смене сессии останавливается. Запускать опрос можно вне режима повтора.</small>
    <label id="iss-futoi-wrap" hidden><input id="iss-futoi" type="checkbox"> Также включить независимые снимки ФИЗ/ЮР с тем же токеном</label>
    <small id="iss-futoi-note" hidden>Слой ФИЗ/ЮР работает отдельно и отключается в своём меню, даже после остановки ISS.</small>
    <button type="button" class="primary" id="iss-start" disabled>Запустить опрос Promo на графике</button>
    <button type="button" id="iss-stop" disabled>Остановить опрос и удалить токен ISS</button>
    <div id="iss-live-status" role="status" aria-live="polite" style="white-space:pre-line"></div>
  </section>
  <small>Только запуск опроса или применение снимка приостанавливает активную запись Finam/опрос CSV. Сверка и скачивание их не прерывают. Для старых дат нужен собственный архив или доступ к архиву биржи.</small></section>`;
  document.body.append(d);
  const $=id=>d.querySelector('#iss-'+id),picker=$('ticker'),session=$('session'),mode=$('mode'),when=$('date'),access=$('access'),key=$('key');
  for(const t of tickers)picker.add(new Option(t,t));
  const liveState=live.getState();
  picker.value=tickers.includes(preferred)?preferred:liveState.active?liveState.ticker:(tickers.includes(document.querySelector('#ticker')?.value)?document.querySelector('#ticker').value:tickers[0]);
  access.value='public';if(liveState.active&&picker.value===liveState.ticker)access.value='promo';
  let busy=false,starting=false,aborter=null,planned=null,previewKey='';
  const promo=()=>access.value==='promo';
  const inReplay=()=>document.getElementById?.('replay')?.hidden===false;
  const info=m=>{$('status').textContent=m;};
  const current=()=>{const graph=window.siLocalFeed?.exportCurrent?.()||null;
   if(graph?.label==='Finam · поток'&&window.siFinamLive){const live=window.siFinamLive;return {...graph,records:live.getRecords(graph.ticker),idConflicts:live.getState().byTicker[graph.ticker]?.conflicts||0};}
   return graph;};
  function showLive(s=live.getState()){const parts=[s.message];if(s.ticker)parts.push(s.ticker+' · сессия '+(s.sessionDate||'—')+' · '+s.count+' сделок');if(s.lastRecno)parts.push('RECNO '+s.lastRecno+' · последняя сделка '+s.lastTrade+' МСК');if(s.lastCheck!==null)parts.push('Последний ответ: '+new Date(s.lastCheck+10800000).toISOString().slice(0,19).replace('T',' ')+' МСК.');
   $('live-status').textContent=parts.join('\n');$('stop').disabled=!s.active;$('start').disabled=busy||s.active||!promo()||session.value!=='current'||inReplay();
  }
  function controls(){const shown=!!data&&data.ticker===picker.value&&data.session===session.value&&(!when.value||when.value===data.sessionDate)&&data.mode===mode.value&&data.access===(promo()?'authenticated':'public-delayed');
   $('more').hidden=!shown||!data?.next||data.records.length>=MAX;$('report').hidden=!shown||!data.records.length;$('compare').hidden=$('apply').hidden=!shown||!data.records.length;$('merge').hidden=!shown||!planned?.added;$('undo').hidden=!undo;
   [picker,session,mode,when,access,key,$('clear-key'),$('more'),$('load'),$('compare'),$('apply'),$('merge'),$('undo')].forEach(k=>k.disabled=busy);
   $('auth').hidden=!promo();const withFutoi=promo()&&typeof window.siFutoiLayer?.connect==='function';$('futoi-wrap').hidden=!withFutoi;$('futoi-note').hidden=!withFutoi;$('futoi').disabled=!withFutoi||busy;
   $('coverage').textContent=shown?summary(data):'';if(!shown){$('sample').textContent='';$('compare-info').textContent='';}showLive();
  }
  function view(){planned=null;$('compare-info').textContent='';controls();if($('report').hidden)return;
   const display=data.records.length<=10?data.records:[...data.records.slice(0,5),null,...data.records.slice(-5)];
   $('sample').textContent=['Время МСК | ID | Цена × кол-во | Сторона | ОИ',...display.map(r=>r?timestamp(r)+' | '+r.tradeno+' | '+r.price+' × '+r.quantity+' | '+r.buysell+' | '+(r.openposition??'—'):'…')].join('\n');}
  function token(){if(!promo())return '';
   if(window.isSecureContext===false){previewKey='';key.value='';throw failure('access','Для токена необходим HTTPS.');}
   const entered=normalizeKey(key.value);key.value='';const v=entered||previewKey;
   if(!validKey(v)){previewKey='';key.focus?.();throw failure('access','Введите токен AlgoPack без пробелов.');}return v;
  }
  async function load(next=false,start=false){
   if(busy||document.hidden||start&&(!promo()||session.value!=='current'||live.getState().active))return;
   if(start&&inReplay()){info('Выйдите из режима повтора перед запуском опроса ISS.');return}
   let auth='';try{auth=token()}catch(e){info(e.message);return}
   const includeFutoi=start&&$('futoi').checked===true&&typeof window.siFutoiLayer?.connect==='function';
   const controller=new AbortController();aborter=controller;busy=true;starting=start;planned=null;controls();
   info(start?'Проверяем доступ Promo и последний фрагмент. Старый источник пока продолжает работу.':'Запрос сделок в ISS…');
   let timedOut=false;const deadline=setTimeout(()=>{timedOut=true;controller.abort()},23000);
   try{
    const q={ticker:picker.value,session:session.value,mode:start?'recent':next?'next':mode.value,...(when.value?{sessionDate:when.value}:{}),...(next?data.next:{}),...(auth?{key:auth}:{})};
    const chunk=await requestBatch(q,controller.signal,fetch);
    if(!d.open||document.hidden)return;
    if(controller.signal.aborted)throw failure(timedOut?'timeout':'network');
    if(start){
      if(inReplay()){info('Выйдите из режима повтора перед запуском опроса ISS.');return}
      if(!chunk.records.length)throw failure('empty');
      const before=current();live.start(chunk,auth);undo=before?.records?.length?before:null;previewKey='';
      let futoiInfo='';
      if(includeFutoi){try{if(window.siFutoiLayer.connect(auth)!==false)futoiInfo=' Слой ФИЗ/ЮР также включён отдельно.';else futoiInfo=' Слой ФИЗ/ЮР не подключён; откройте его окно.';}catch{futoiInfo=' Слой ФИЗ/ЮР не подключён; откройте его окно.'}}
      mode.value='recent';data=chunk;view();info('Опрос ISS запущен. Закройте окно, чтобы посмотреть график.'+futoiInfo);
    }else{
      data=combine(next?data:null,chunk);previewKey=auth;view();info('Запрос завершён. Открытый график не изменён.'+(auth?' Для продолжения в этом окне токен сохранён только в памяти.':''));
    }
   }catch(e){previewKey='';key.value='';if(d.open)info(controller.signal.aborted?(timedOut?errors.timeout:'Запрос остановлен; график не изменён.'):(Object.hasOwn(errors,e?.code)?errors[e.code]:'Не удалось получить подтверждённые сделки ISS.')+' График не изменён.');}
   finally{clearTimeout(deadline);busy=false;starting=false;aborter=null;auth='';if(d.open)controls();}
  }
  function compare(){planned=inspect(current(),data);$('compare-info').textContent=planned.ok?'Торговая сессия '+data.sessionDate+'. Совпавших ID: '+planned.matched+'.\nИнтервал: '+planned.from+' — '+planned.to+' МСК. К добавлению: '+planned.added+'. Удержано из-за неоднозначного порядка или типа сделки: '+planned.held+'. Полнота не доказана.':planned.reason;controls();}
  function apply(which){const feed=window.siLocalFeed;if(busy||!feed?.apply||typeof feed.pauseLiveForImport!=='function'){info('Модуль приостановки и импорта недоступен. График не изменён.');return;}
   try{const before=current();let payload;
    if(which==='undo'){if(!undo)return;payload=undo;}
    else if(which==='merge'){const now=inspect(before,data);if(!now.ok||!now.added||now.from!==planned?.from||now.to!==planned?.to||now.added!==planned?.added||now.matched!==planned?.matched){compare();info('Лента изменилась. Проверьте обновлённый результат перед применением.');return;}
     payload={ticker:data.ticker,label:'Finam + ISS · сверенный снимок',warning:'К '+before.records.length+' сделкам Finam добавлено '+now.added+' строк ISS между '+now.matched+' совпавшими ID. Границы: '+now.from+' — '+now.to+' МСК. Полнота не подтверждена. '+summary(data),records:[...before.records,...now.extra]};
    }else{if(!data?.records.length)return;payload={ticker:data.ticker,label:data.access==='authenticated'?'ISS Promo · снимок':'MOEX ISS · задержка 15 мин',warning:summary(data),records:data.records};}
    feed.pauseLiveForImport();const result=feed.apply(payload);if(which==='undo')undo=null;else undo=before?.records?.length?before:null;planned=null;controls();$('compare-info').textContent='';info(result?.deferred?'Снимок ожидает выхода из режима повтора.':'Снимок выбран. Закройте окно, чтобы посмотреть график. Автоопрос источника не запущен.');
   }catch{info('Не удалось применить снимок.');}}
  $('export').onclick=()=>{if(!data)return;const url=URL.createObjectURL(new Blob([JSON.stringify({description:summary(data),...data})],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='MOEX-ISS-'+data.ticker+'-'+(data.sessionDate||'empty')+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1500);};
  $('load').onclick=()=>void load();$('more').onclick=()=>void load(true);$('compare').onclick=compare;$('merge').onclick=()=>apply('merge');$('apply').onclick=()=>apply('separate');$('undo').onclick=()=>apply('undo');
  $('start').onclick=()=>void load(false,true);$('stop').onclick=()=>{disconnect();controls();info('Опрос остановлен, токен ISS удалён.');};
  $('clear-key').onclick=()=>{previewKey='';key.value='';info('Токен просмотра удалён. Активный опрос (если запущен) отключается отдельной кнопкой.');};
  [picker,session,mode,when].forEach(k=>k.onchange=()=>{planned=null;view();info('Настройки изменены.');});
  access.onchange=()=>{previewKey='';key.value='';$('futoi').checked=false;view();info('Режим доступа изменён. Открытый график не изменён.');};
  key.oninput=()=>{previewKey='';info('Новый токен ещё не проверен.');};
  if(data&&data.ticker===picker.value){session.value=data.session;mode.value=data.mode;access.value=data.access==='authenticated'?'promo':'public';}
  d.querySelector('.head button').onclick=()=>d.close();
  const close=()=>d.close();const hidden=()=>{if(document.hidden)aborter?.abort()};window.addEventListener('pagehide',close,{once:true});document.addEventListener?.('visibilitychange',hidden);
  cancelPanelActivation=()=>{if(starting)aborter?.abort();previewKey='';key.value='';};
  paintPanel=s=>{if(d.open){if(!s.active&&s.phase!=='idle'){previewKey='';key.value='';}showLive(s)}};
  d.addEventListener('close',()=>{aborter?.abort();previewKey='';key.value='';paintPanel=null;cancelPanelActivation=null;window.removeEventListener('pagehide',close);document.removeEventListener?.('visibilitychange',hidden);d.remove();if(panel===d)panel=null;},{once:true});view();d.showModal();
 }
 open.open=open;window.siISS={...api,open};(window.siSourceModules??={}).iss=open;
})();
