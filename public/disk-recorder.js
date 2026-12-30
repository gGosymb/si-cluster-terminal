/* v9: control a loopback-only recorder. The browser never schedules capture or retains a key. */
(() => {
  'use strict';
  const TICKERS = ['SiH7', 'CRH7', 'CNYRUBF', 'USDRUBF'];
  const LIMIT = 12000, ENDPOINT = '/api/recorder';
  const sharedV9 = typeof window !== 'undefined' && ['8767','8768','8769','8770','8771','8772','8773','8774','8775','8776','8777','8778','8779','8780','8781','8782'].includes(window.location?.port);
  const phases = {idle:'Не запущена', starting:'Запуск', recording:'Запись идёт', backoff:'Пауза перед повтором', stopped:'Остановлена', error:'Ошибка записи'};
  const n = v => Number.isSafeInteger(v) && v >= 0;
  const count = v => n(v) ? v.toLocaleString('ru-RU') : '—';
  const dateOK = s => typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10) === s;
  const numID = v => typeof v === 'string' && /^[1-9]\d{0,18}$/.test(v);
  const local = u => u?.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(u.hostname);
  const latest = s => s && Number.isFinite(Date.parse(s)) ? new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).format(new Date(s))+' МСК' : '—';
  const msg = (e,fallback) => e?.publicMessage || fallback;
  const fail = s => Object.assign(new Error(s),{publicMessage:s});
  const checks = {400:'Неверные параметры запроса.',401:'Проверьте токен и права доступа к ISS.',403:'Нет доступа. Откройте локальный адрес из окна сервера и проверьте права токена.',404:'Архив или метод не найден. Проверьте сессию и версию сервера.',409:'Состояние изменилось. Обновите список перед повтором.',429:'Лимит запросов. Повторите позже.',503:'Сервер временно недоступен.'};
  const known = (test) => {if (!test) throw fail('Сервер вернул неожиданные данные. График не изменён.');};
  const countsOK=(m,total)=>n(total)&&m&&typeof m==='object'&&Object.keys(m).length===TICKERS.length&&
    TICKERS.every(t=>n(m[t]))&&TICKERS.reduce((sum,t)=>sum+m[t],0)===total;
  function statusOK(s) {
    known(s && Object.hasOwn(phases,s.state) && typeof s.running === 'boolean' && s.coverage === 'fragment' && (s.sessionId==null ? s.sessionDate==null : dateOK(s.sessionId)&&s.sessionDate===s.sessionId) && countsOK(s.byTicker,s.rows));
    return s;
  }
  function sessionsOK(d) {
    known(Array.isArray(d?.sessions) && d.sessions.every(x => dateOK(x?.sessionId) && x.sessionDate === x.sessionId && x.coverage === 'fragment' && countsOK(x.byTicker,x.rows)) && new Set(d.sessions.map(x=>x.sessionId)).size===d.sessions.length);
    return [...d.sessions].sort((a,b)=>b.sessionId.localeCompare(a.sessionId));
  }
  // No inferred deltas across gaps, sessions, boards, or the boundary of the chart window.
  function feedOf(data, sessionId, ticker) {
    const rows = data?.records;
    known(TICKERS.includes(ticker) && dateOK(sessionId) && data?.sessionId === sessionId && data.sessionDate === sessionId &&
      data.ticker === ticker && data.coverage === 'fragment' && Array.isArray(rows) && rows.length <= LIMIT && n(data.total) && data.total >= rows.length);
    if (!rows.length) throw fail('В этой сессии пока нет записей по '+ticker+'.');
    let prev=null, prevStamp='';
    const records=rows.map(r=>{
      known(r?.source === 'MOEX ISS' && r.board === 'RFUD' && r.secid === ticker && r.trade_session_date === sessionId && dateOK(r.tradedate) &&
        /^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:[.]\d{1,9})?$/.test(r.tradetime) && numID(r.recno) && numID(r.tradeno) &&
        Number.isFinite(r.price) && r.price>0 && n(r.quantity) && r.quantity>0 && (r.openposition===null || n(r.openposition)) &&
        (!prev || BigInt(r.recno)>BigInt(prev.recno)));
      const stamp=r.tradedate+' '+r.tradetime.slice(0,8)+'.'+(r.tradetime.split('.')[1]||'').padEnd(9,'0');
      const consecutive = prev && r.gap_before !== true && prev.tradedate === r.tradedate && prevStamp <= stamp &&
        prev.offmarketdeal === 0 && r.offmarketdeal === 0 && n(r.openposition) && n(prev.openposition) && BigInt(r.recno) === BigInt(prev.recno)+1n;
      const result={...r, oi_delta:consecutive ? r.openposition-prev.openposition : null, oi_delta_kind:consecutive ? 'strict_derived' : 'unknown'};prev=r;prevStamp=stamp;
      return result;
    });
    return {ticker,records,label:'Диск · MOEX ISS Promo · '+sessionId,archived:true,
      warning:'Фрагмент сессии '+sessionId+': '+count(records.length)+' из '+count(data.total)+' сохранённых сделок '+ticker+'. Охват всей биржевой сессии не подтверждён. ΔОИ рассчитано только между подтверждёнными соседними RECNO.'};
  }
  // A local export receipt, not a path supplied by the UI nor a browser navigation.
  function exportOK(d, sid, t) {
    const p=d?.path, f=d?.filename;
    const validPath = typeof p==='string' && p.length<32768 && !/[\x00-\x1f]/.test(p) &&
      /^(?:[A-Za-z]:[\\/]|\/(?!\/))/.test(p) && p.split(/[\\/]/).at(-1)===f;
    if (!(TICKERS.includes(t) && dateOK(sid) && d?.sessionId===sid && d.sessionDate===sid && d.ticker===t &&
      d.coverage==='fragment' && n(d.rows) && d.rows>0 && numID(d.firstRecno) && numID(d.lastRecno) && numID(d.sessionLastRecno) &&
      BigInt(d.firstRecno)<=BigInt(d.lastRecno) && BigInt(d.lastRecno)<=BigInt(d.sessionLastRecno) &&
      typeof d.exportedAt==='string' && Number.isFinite(Date.parse(d.exportedAt)) &&
      typeof f==='string' && /^[^\\/:\x00-\x1f]+\.csv$/i.test(f) && validPath))
      throw fail('Сервер не подтвердил корректное описание CSV. Сохранение не подтверждено.');
    return {sessionId:sid,ticker:t,rows:d.rows,firstRecno:d.firstRecno,lastRecno:d.lastRecno,sessionLastRecno:d.sessionLastRecno,exportedAt:d.exportedAt,path:p,bytes:n(d.bytes)&&d.bytes>0?d.bytes:null};
  }
  if (typeof module !== 'undefined' && module.exports) module.exports={feedOf,sessionsOK,statusOK,exportOK,local,TICKERS,LIMIT,ENDPOINT};
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  if (window.siDiskRecorder) return;
  const el=(tag,cls,txt)=>{const a=document.createElement(tag);if(cls)a.className=cls;if(txt!=null)a.textContent=txt;return a;};
  const btn=(txt,fn,cls)=>{const b=el('button',cls,txt);b.type='button';b.addEventListener('click',fn);return b;};
  function field(title,node){const a=el('label','dr-field');a.append(el('span','dr-caption',title),node);return a;}
  const opt=(key,label)=>{const o=el('option',null,label);o.value=key;return o;};
  let dlg, badge, summary, last, totals, issue, session, ticker, archiveInfo, status, key, mode, start, stop, refreshBtn, load, exportBtn, exportNote, exportPath, close;
  let localWarning;
  let active=null, connected=false, archives=[], listKnown=false, busy=false, refreshSeq=0, timer=0, viewSeq=0, tickerLoadSeq=0;
  async function api(command){
    if (!local(window.location)) throw fail('Откройте терминал по локальному адресу из окна сервера. Ключ никуда не отправлен.');
    const controller=new AbortController(),timeout=window.setTimeout(()=>controller.abort(),command.action==='export'?120000:20000);
    try {
      const r=await fetch(ENDPOINT,{method:'POST',mode:'same-origin',credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',headers:{'Content-Type':'application/json'},body:JSON.stringify(command),signal:controller.signal});
      if(!r.ok) throw fail(checks[r.status]||'Сервер не смог выполнить запрос.');
      const result=await r.json();if(!result || typeof result!=='object') throw fail('Неверный ответ сервера.');return result;
    } catch(e) {throw fail(msg(e,'Нет подтверждения от сервера. Проверьте, запущен ли терминал, и обновите статус.'));}
    finally {window.clearTimeout(timeout);}
  }
  // Read-only integration: metadata for workspace cards, no view/timer changes.
  async function peek(){
    const [status,sessions]=await Promise.all([api({action:'status'}).then(statusOK),api({action:'sessions'}).then(sessionsOK)]);
    return {status,sessions};
  }
  async function loadTicker(t,sessionId){
    const seq=++tickerLoadSeq;
    if(!TICKERS.includes(t))throw fail('Выберите один из четырёх контрактов.');
    if(document.getElementById('replay')?.hidden===false)throw fail('Сначала завершите повтор на графике.');
    const feed=window.siLocalFeed;
    if(typeof feed?.apply!=='function')throw fail('График пока недоступен.');
    const before=feed.getState?.();
    const stillCurrent=()=>{
      const now=feed.getState?.();
      return seq===tickerLoadSeq && window.siLocalFeed===feed && before?.ticker===now?.ticker && before?.label===now?.label && document.getElementById('replay')?.hidden!==false;
    };
    let sid=sessionId;
    if(sid==null){
      const picks=await api({action:'sessions'}).then(sessionsOK);
      if(!stillCurrent())throw fail('Выбран другой источник графика.');
      const newest=picks[0];
      if(!newest)throw fail('На диске пока нет записанных сессий.');
      sid=newest.sessionId;
      if(newest.byTicker[t]===0)throw fail('В последней записанной сессии '+sid+' нет сделок по '+t+'. Выберите другую сессию в «Автозапись».');
    }else if(!dateOK(sid))throw fail('Неверная биржевая дата.');
    const rows=await api({action:'read',sessionId:sid,ticker:t,limit:LIMIT});
    if(!stillCurrent())throw fail('Выбран другой контракт или источник графика.');
    return feed.apply(feedOf(rows,sid,t));
  }
  const note=(s='',bad=false)=>{status.textContent=s;status.dataset.bad=String(bad);};
  function drawControls(){
    const running=connected && active?.running;
    if(running)key.value='';
    const browserRunning=window.siISSMulti?.getState?.()?.active===true;
    localWarning.textContent=browserRunning?'В этой вкладке работает отдельная запись «ISS · архив 4». Чтобы не удвоить запросы, сначала остановите её в том разделе.':'Это отдельный серверный архив. Снимки браузера и запись «ISS · архив 4» в него не переносятся.';
    key.disabled=mode.disabled=busy||!connected||running;
    start.disabled=busy||!connected||running||browserRunning||!key.value.trim();stop.disabled=busy||!running;
    refreshBtn.disabled=busy;session.disabled=busy||!listKnown||!archives.length;ticker.disabled=busy||!listKnown||!archives.length;
    const picked=archives.find(x=>x.sessionId===session.value),number=picked?.byTicker?.[ticker.value];
    load.disabled=busy||!listKnown||!picked||number===0;
    exportBtn.disabled=load.disabled||(connected&&active?.exporting===true);
    archiveInfo.textContent=!listKnown?'Список записей недоступен.':!picked?'На диске пока нет записанных сессий.':ticker.value+': '+(n(number)?count(number)+' сохранённых сделок':'количество уточняется при чтении')+'. На график попадут последние '+count(LIMIT)+' или меньше; CSV включает все сохранённые сделки выбранного контракта.'+(connected&&active?.exporting===true?' Сервер уже готовит другой CSV.':'');
  }
  function drawStatus(){
    const s=active, ok=connected&&s;
    const phase=ok?phases[s.state]:'Связь не подтверждена';
    badge.textContent=phase;badge.dataset.phase=ok?s.state:'unavailable';
    
    summary.textContent=ok?(s.sessionDate?'Биржевая сессия '+s.sessionDate+' · '+count(s.rows)+' записей'+(numID(s.lastRecno)?' · последний RECNO '+s.lastRecno:''):'Биржевая сессия ещё не определена'):'Текущее состояние неизвестно. Вкладка не останавливает сервер.';
    last.textContent=ok?'Последний успешный опрос: '+latest(s.lastSuccessAt)+(s.nextPollAt?' · Следующий: '+latest(s.nextPollAt):'')+(s.backlogPossible?' · Есть признаки отставания от последней сделки.':''):'';
    totals.replaceChildren();
    if(ok && s.sessionDate) for(const t of TICKERS){const chip=el('span','dr-chip');chip.append(el('span',null,t),el('b',null,count(s.byTicker?.[t])));totals.append(chip);}
    // The local service returns fixed, key-free diagnostics, never raw provider bodies or headers.
    issue.textContent=ok && s.lastError?'Сбой: '+String(s.lastError.message||'Нет подтверждённого ответа.').slice(0,280):'';
    drawControls();
  }
  function drawList(){
    const options=archives.map(x=>[x.sessionId,x.sessionDate+' · '+count(x.rows)+' по 4 контрактам']);
    const old=session.value||active?.sessionId;
    if(options.length!==session.options.length || options.some(([id,txt],i)=>session.options[i]?.value!==id || session.options[i]?.textContent!==txt)){
      session.replaceChildren(...options.map(([id,txt])=>opt(id,txt)));if(options.some(([id])=>id===old))session.value=old;
    }
    drawControls();
  }
  function unwatch(){window.clearTimeout(timer);timer=0;}
  function watch(){unwatch();if(dlg?.open && !document.hidden && !busy)timer=window.setTimeout(()=>void refresh(),8000);}
  async function refresh(){
    if(!dlg?.open||busy)return;
    const seq=++refreshSeq;unwatch();
    const [a,b]=await Promise.allSettled([api({action:'status'}).then(statusOK),api({action:'sessions'}).then(sessionsOK)]);
    if(seq!==refreshSeq || !dlg.open)return;
    connected=a.status==='fulfilled';active=connected?a.value:null;listKnown=b.status==='fulfilled';archives=listKnown?b.value:[];
    drawStatus();drawList();watch();
  }
  async function mutation(action){
    if(busy||!connected||(action==='start'?(!key.value.trim()||active?.running):!active?.running))return;
    if(action==='start' && window.siISSMulti?.getState?.()?.active===true){drawControls();return;}
    const cmd={action};
    if(action==='start'){
      cmd.token=key.value.trim();key.value='';cmd.mode=mode.value;
      if(cmd.token.length>8192||!/^[A-Za-z0-9._~+/-]+=*$/.test(cmd.token)){delete cmd.token;note('Токен должен быть без пробелов и переносов строки.',true);drawControls();return;}
    }
    unwatch();++refreshSeq;busy=true;drawControls();note(action==='start'?'Сервер получает команду запуска…':'Сервер завершает запись…');
    try{
      const send=api(cmd);delete cmd.token;
      active=statusOK(await send);connected=true;drawStatus();
      note(action==='start'?'Команда запуска принята. Состояние записи показано выше.':'Команда остановки выполнена. Данные на диске сохранены.');
    }catch(e){connected=false;active=null;drawStatus();note(msg(e,'Команда не подтверждена.'),true);}
    finally{busy=false;drawControls();void refresh();}
  }
  async function applyArchive(){
    if(busy||load.disabled)return;
    if(document.getElementById('replay')?.hidden===false){note('Сначала завершите повтор на графике.',true);return;}
    const sid=session.value,t=ticker.value,view=viewSeq,seq=++tickerLoadSeq;busy=true;++refreshSeq;unwatch();drawControls();note('Чтение с диска…');
    try{
      if(typeof window.siLocalFeed?.apply!=='function')throw fail('График пока недоступен.');
      const d=await api({action:'read',sessionId:sid,ticker:t,limit:LIMIT}),p=feedOf(d,sid,t);
      if(!dlg.open||view!==viewSeq||seq!==tickerLoadSeq)return;
      const result=await window.siLocalFeed.apply(p);
      if(result?.deferred){note('График обновится после окончания повтора.');return;}
      dlg.close();
    }catch(e){note(msg(e,'Не удалось открыть выбранный фрагмент на графике.'),true);}
    finally{busy=false;drawControls();if(dlg.open)void refresh();}
  }
  async function exportArchive() {
    if(busy||exportBtn.disabled)return;
    const sid=session.value,t=ticker.value;
    busy=true;++refreshSeq;unwatch();drawControls();
    exportNote.textContent='Готовим CSV '+t+' · '+sid+' со всеми уже сохранёнными сделками…';exportPath.textContent='';
    note('Выгрузка большой истории может занять время.');
    try{
      const r=exportOK(await api({action:'export',sessionId:sid,ticker:t}),sid,t);
      exportNote.textContent='CSV сохранён: '+r.ticker+' · '+r.sessionId+' · '+count(r.rows)+' сделок'+(r.bytes?' · '+count(r.bytes)+' байт':'')+'. RECNO '+r.firstRecno+' — '+r.lastRecno+'. Снимок архива по RECNO '+r.sessionLastRecno+'; экспортирован '+latest(r.exportedAt)+'. Полнота биржевой сессии не подтверждена.';
      exportPath.textContent=r.path;note('Выгрузка завершена. Файл сохранён на локальном диске.');
    }catch(e){
      exportNote.textContent='Экспорт '+t+' · '+sid+' не подтверждён. '+msg(e,'Проверьте свободное место и связь с сервером.');
      note('Файл мог быть сохранён до разрыва связи. Повторный экспорт создаст отдельный CSV.',true);
    }
    finally{busy=false;drawControls();if(dlg.open)void refresh();}
  }
  function build(){
    dlg=el('dialog','dr-dialog');dlg.id='disk-recorder';dlg.setAttribute('aria-labelledby','dr-title');
    const head=el('div','dr-head'),titles=el('div');titles.append(el('small','dr-eyebrow','MOEX ISS PROMO / ЛОКАЛЬНЫЙ СЕРВЕР'));
    const title=el('h2',null,'Запись на диск');title.id='dr-title';titles.append(title);
    close=btn('Закрыть',()=>dlg.close(),'dr-close');head.append(titles,close);
    const intro=el('p','dr-intro','Можно закрыть вкладку: сделки записывает локальный сервер. Не закрывайте его окно и не переводите компьютер в сон. После перезапуска сервера введите токен заново.');
    const box=el('section','dr-live'),line=el('div','dr-row');
    badge=el('b','dr-badge','Уточняем статус…');badge.setAttribute('role','status');
    refreshBtn=btn('Обновить',()=>void refresh(),'dr-refresh');line.append(badge,refreshBtn);
    summary=el('p','dr-summary');last=el('p','dr-muted');totals=el('div','dr-totals');issue=el('p','dr-error');box.append(line,summary,last,totals,issue);
    const form=el('section','dr-settings');
    key=el('input');key.id='dr-token';key.type='password';key.autocomplete='off';key.spellcheck=false;key.setAttribute('autocapitalize','none');key.maxLength=8192;key.addEventListener('input',drawControls);
    mode=el('select');mode.append(opt('recent','С последних доступных сделок'),opt('start','С начала доступной ленты'));
    const buttons=el('div','dr-actions');start=btn('Начать запись',()=>void mutation('start'),'dr-start');start.id='dr-start';
    stop=btn('Остановить',()=>void mutation('stop'));stop.id='dr-stop';buttons.append(start,stop);
    localWarning=el('p','dr-muted dr-wide');
    form.append(field('Токен AlgoPack',key),field('Для новой сессии',mode),el('p','dr-muted dr-wide','Ключ только в памяти сервера. Для уже записанной сессии чтение продолжится с сохранённого RECNO.'),buttons,localWarning);
    if(sharedV9){
      form.hidden=true;form.style.display='none';
      intro.textContent='Терминал использует существующую запись v9. Архив и экспорт доступны здесь; запуск и остановка записи только в v9. Не закрывайте сервер v9.';
      const link=el('a',null,'Управление записью в v9 (8766)');link.href='http://127.0.0.1:8766/';link.target='_blank';link.rel='noopener noreferrer';intro.append(document.createElement('br'),link);
    }
    const archive=el('section','dr-archive');archive.append(el('h3',null,'Архив по сессиям'));
    const filters=el('div','dr-filters');session=el('select');session.id='dr-session';ticker=el('select');ticker.id='dr-ticker';ticker.append(...TICKERS.map(t=>opt(t,t)));
    filters.append(field('Биржевая дата',session),field('Контракт',ticker));session.addEventListener('change',drawControls);ticker.addEventListener('change',drawControls);
    load=btn('Открыть на графике',()=>void applyArchive(),'dr-load');load.id='dr-load';archiveInfo=el('p','dr-muted');
    exportBtn=btn('Сохранить CSV на диск',()=>void exportArchive(),'dr-export');exportBtn.id='dr-export';exportBtn.title='Все сохранённые сделки выбранного контракта и сессии; отдельный файл';
    const archiveActions=el('div','dr-archive-actions');archiveActions.append(load,exportBtn);
    exportNote=el('p','dr-export-note');exportNote.id='dr-export-note';exportNote.setAttribute('role','status');exportPath=el('code','dr-export-path');exportPath.id='dr-export-path';
    archive.append(filters,archiveInfo,archiveActions,el('p','dr-muted','CSV сохраняется рядом с архивом в папке exports. При импорте в Excel задайте RECNO и TRADENO как текст, чтобы не потерять точность.'),exportNote,exportPath,el('p','dr-coverage','Архив содержит только полученные сделки. При смене биржевой сессии проверьте статус и, если запись остановлена, запустите её снова. Открытие фрагмента заменит источник графика, но не остановит запись на диск.'));
    status=el('p','dr-note');status.setAttribute('role','status');status.setAttribute('aria-live','polite');
    dlg.append(head,intro,box,form,archive,status);document.body.append(dlg);
    dlg.addEventListener('close',()=>{++viewSeq;++refreshSeq;key.value='';unwatch();});
    document.addEventListener('visibilitychange',()=>{if(document.hidden)unwatch();else if(dlg.open)void refresh();});
    window.addEventListener('si-iss-multi-changed',()=>{if(dlg?.open)drawControls();});
    window.addEventListener('pageshow',()=>{if(dlg.open)void refresh();});
    window.addEventListener('pagehide',()=>{key.value='';unwatch();});
  }
  function open(t){
    if(!dlg)build();
    if(!dlg.open){++viewSeq;connected=false;active=null;archives=[];listKnown=false;note();drawStatus();drawList();
      const preferred=TICKERS.includes(t)?t:document.getElementById('ticker')?.value;if(TICKERS.includes(preferred))ticker.value=preferred;
      dlg.showModal();}
    return refresh();
  }
  window.siDiskRecorder=Object.freeze({open,peek,loadTicker});(window.siUpgradeActions??={}).diskRecorder=open;
})();