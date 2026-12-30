/* Inspector reads loaded buffers only. No subscription, account or recorder action. */
(() => {
 'use strict';
 const math=globalThis.siM5CompareV22, id=s=>document.getElementById(s), node=(tag,text)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;return n;};
 const formatter=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:9}),fmt=x=>x==null?'—':formatter.format(x),signed=x=>x==null?'—':(x>0?'+':'')+fmt(x);
 let archive=null,requestId=0,pending='',direct=null,dialog,select,source,body,showEstimate,dayFilter,cacheHint,cacheButton,demo=false,snapshot,obs,items=[],asOf,revision=0,cacheBusy=false,refreshTimer,turn=0;
 const sourceOK=(r,k)=>r&&r.secid===k;
 function capture(k,rows){
   direct=null;
   if(!Array.isArray(rows)||!rows.every(r=>sourceOK(r,k))||typeof ticks==='undefined')return;
   const safeId=x=>typeof x==='string'?x:Number.isSafeInteger(x)&&x>0?String(x):null;
   direct={ref:ticks,ticker:k,label:'MOEX · лента сделок',records:rows.map(r=>({secid:r.secid,source:'MOEX ISS',board:'RFUD',tradedate:r.tradedate,trade_session_date:r.trade_session_date,tradetime:r.tradetime,recno:safeId(r.recno),tradeno:safeId(r.tradeno),price:r.price,quantity:r.quantity,offmarketdeal:r.offmarketdeal,openposition:r.openposition,buysell:r.buysell,capture_mode:'market-snapshot',provider_access:'algopack-authenticated'}))};
   changed();
 }
 function active(){
   const k=typeof contract==='string'?contract:null, feed=globalThis.siLocalFeed,state=feed?.getState?.(),origin=globalThis.siTapeOrigin?.read?.();
   if(!k||state?.ticker!==k||origin?.ticker!==k)return null;
   if(state.kind==='moex'&&direct?.ref===(typeof ticks!=='undefined'?ticks:null)&&direct.ticker===k&&origin.label===direct.label)return direct;
   if(state.kind!=='local')return null;const q=feed.qualitySnapshot?.();return q&&q.ticker===k&&q.label===origin.label&&q.label===state.label?{...q,warning:state.warning}:null;
 }
 function observations(k){
   const f=globalThis.siLocalFeed,l=globalThis.siFutoiLayer;
   return [...(k==='SiH7'?(globalThis.siGtcFutoiArchiveV13?.observations?.()||[]):[]),...(f?.futoiContextInput?.(k)||[]),...(l?.historyObservations?.(k)||[]).map(r=>({...r,sourceId:'cache'})),...(l?.observations?.(k)||[]).map(r=>({...r,sourceId:'layer'}))];
 }
 function replayEdge(){if(id('replay')?.hidden!==false)return undefined;return (typeof bars!=='undefined'&&typeof limit!=='undefined'&&bars[limit-1]?.t)||'invalid';}
 const option=(value,text)=>{const n=node('option',text);n.value=value;return n;};
 function block(title){const a=node('section');a.className='m5card';a.append(node('h3',title));body.append(a);return a;}
 function msg(s){body.replaceChildren(node('p',s));}
 function head(a,titles){const w=node('div'),t=node('table'),h=node('thead'),r=node('tr'),b=node('tbody');w.className='m5scroll';w.tabIndex=0;for(const x of titles){const cell=node('th',x);cell.scope='col';r.append(cell);}h.append(r);t.append(h,b);w.append(t);a.append(w);return b;}
 function row(b,values){const r=node('tr');for(const v of values)r.append(node('td',v));b.append(r);}
 function useArchive(d){if(!dialog?.open||replayEdge()!==undefined)return;demo=false;++revision;++requestId;pending='';
  archive={...d,model:null};items=d.windows.map(w=>({close:w.close,session:d.session,n:w.n})).sort((a,b)=>b.close.localeCompare(a.close));
  snapshot={ticker:d.ticker,label:'Полный локальный архив',records:[]};obs=observations(d.ticker);asOf=Date.now();
  const days=[...new Set(items.map(x=>x.close.slice(0,10)))];dayFilter.replaceChildren(...days.map(x=>option(x,x)));dayFilter.disabled=false;source.classList.remove('example');
  source.textContent=d.ticker+' · все сохранённые M5 сессии '+d.session+' · '+fmt(d.sessionRows)+' записей';cacheHint.textContent='';showEstimate.checked=false;refill('');
 }
 function readArchive(r){const key=r.session+'|'+r.close;if(key===pending)return;pending=key;const a=archive,n=++requestId;
   body.replaceChildren(node('p','Читаю все сохранённые записи выбранной M5…'));
   globalThis.siM5ArchiveV22.request({action:'read',ticker:a.ticker,session:r.session,close:r.close},()=>n===requestId&&a===archive&&dialog.open&&select.value===r.close+'|'+r.session).then(d=>{
    if(n!==requestId||a!==archive||!dialog.open||select.value!==r.close+'|'+r.session)return;
    if(d.ticker!==a.ticker||d.session!==r.session||d.close!==r.close||d.scope!=='all-saved-in-selected-window'||d.exchangeComplete!==false||d.model?.close!==r.close||d.model?.ticker!==a.ticker)throw Error('Ответ архива не подтвердил выбранную M5.');
    a.model=d.model;a.last=d;pending='';next();
   }).catch(e=>{if(n===requestId&&a===archive&&dialog.open){pending='';msg(e.message);}});
 }
 function next(){const r=items.find(a=>a.close+'|'+a.session===select.value);if(!snapshot||!r)return;body.replaceChildren();
   if(archive&&replayEdge()!==undefined){msg('Полный дисковый архив недоступен в повторе. Выйдите из повтора.');return;}
   if(archive&&archive.model?.close!==r.close){readArchive(r);return;}if(archive&&pending){++requestId;pending='';}
   try{const x=archive?{...archive.model,family:globalThis.siGtcDataV12.familyWindow(snapshot.ticker,observations(snapshot.ticker),r.close,r.session,Date.now())}:math.compute(snapshot,{...r,asOf,observations:obs}),a=block(x.ticker+' · сделки по точной цене'),t=x.total,q=x.quality, mode=showEstimate.checked?'estimate':'strict',approx=mode==='estimate',prefix=approx?'≈ ':'',time=r.close.slice(11),start=new Date(Date.parse(r.close.replace(' ','T')+':00+03:00')-300000+10800000).toISOString().slice(0,16).replace('T',' ');
     a.append(node('p','Интервал ['+start+'; '+r.close+') МСК · сессия '+x.session+'. Наблюдаемый объём '+fmt(t.volume)+' контр. в '+fmt(t.count)+' обычных сделках. Охват всей ленты не подтверждён.'));
     if(archive)a.append(node('p',archive.last.matchedRows?'Все '+fmt(archive.last.matchedRows)+' сохранённых записей этого M5 проверены; вся сессия '+fmt(archive.last.sessionRows)+'. Это полнота относительно SQLite, не биржи.':'В архиве нет записанных сделок за M5; это не доказывает отсутствия торгов.'));
     else if(!demo)a.append(node('p','Только загруженный фрагмент: крайние M5 могут быть обрезаны. Для любой записанной M5 выберите «Все M5 из архива».'));
     const p=node('p',approx?'≈ Только пары со скачком RECNO: разность двух уровней условно показана на второй цене. Подтверждённые пары не включены.':'Только последовательные RECNO, известный OPENPOSITION и обычные сделки той же сессии. Первая сделка интервала не получает ΔОИ.');a.append(p);
     const b=head(a,['Цена','Сделок','Объём',prefix+'Рост ОИ',prefix+'Снижение ОИ',prefix+'Нетто ΔОИ',approx?'Оценено / сделок':'Известно / сделок']);
     const paint=(g,label)=>{const d=g[mode];row(b,[label,fmt(g.count),fmt(g.volume),d.known?prefix+signed(d.up):'—',d.known?prefix+signed(d.down):'—',d.known?prefix+signed(d.net):'—',fmt(d.known)+' / '+fmt(g.count)]);};
     for(const g of x.levels)paint(g,fmt(g.price));paint(t,'Всего');
     a.append(node('small','ΔОИ в единицах поля OPENPOSITION. При неполном покрытии сумма только по известным парам. Прочерк — нет измерений; 0 — измеренный ноль.'));
     const f=x.family,c=block('ФИЗ / ЮР · семейство '+(f.family||'—')+' · '+time);
     if(!f.available)c.append(node('p',f.reason));else{
       c.append(node('p',(demo?'Синтетические срезы':f.source)+' · '+f.timing+'. Время публикации по источнику: '+f.previousPublishedAt+' → '+f.publishedAt+'.'));
       const h=head(c,['Группа / сторона','Было','Стало','Δ контрактов','Δ держателей']);for(const g of f.changes)row(h,[g.name,fmt(g.previous),fmt(g.current),signed(g.delta),signed(g.holderDelta)]);
       const net=node('p',f.nets.map(g=>g.name+' Δнетто '+signed(g.delta)).join('  ·  ')+'  (лонг минус размер шорта).');net.className='m5nets';c.append(net);
     }
     c.append(node('small','Все активные серии семейства. Δ шортов считается по размеру короткой позиции. Категории сделки и цены входа/выхода не раскрыты. Нельзя распределять ФИЗ/ЮР по ценам или приравнивать их изменения к ОИ контракта.'));
     const info=block('Качество ленты');info.append(node('p','RECNO '+(q.firstRecno||'—')+' → '+(q.lastRecno||'—')+'. Скачки RECNO: '+q.recnoJumps+'; отмеченные разрывы: '+q.declaredGaps+'; без уровня ОИ: '+q.unknownOi+'; повторы: '+q.duplicates+'. Внебиржевые исключены: '+q.offmarket+'; неподтверждённый тип: '+q.unknownRegular+'.'+(q.unboundInterruptions?' Не подтверждено отсутствие перерывов браузерного архива; оценки недоступны.':'')));
     info.append(node('small','RECNO общий для рынка: скачок не доказывает пропуск сделки этого тикера, а отсутствие скачков в выбранном фрагменте не доказывает полноту сессии.'));
   }catch(e){msg(e.message);}
 }
 function refill(preferred){const itemsDay=items.filter(x=>x.close.slice(0,10)===dayFilter.value);select.replaceChildren(...itemsDay.map(x=>option(x.close+'|'+x.session,x.close.slice(11)+' · сессия '+x.session)));if(itemsDay.some(x=>x.close+'|'+x.session===preferred))select.value=preferred;select.disabled=!itemsDay.length;cacheButton.disabled=demo||!select.value||cacheBusy||replayEdge()!==undefined;next();}
 function reload(force){
   ++turn;const old=select.value,oldDay=dayFilter.value;body.replaceChildren();select.replaceChildren();dayFilter.replaceChildren();cacheButton.disabled=true;select.disabled=dayFilter.disabled=true;
   const f=demo?math.fixture():null,edge=replayEdge();asOf=f?.asOf??edge??Date.now();snapshot=f?.snapshot??active();obs=f?.observations??(snapshot?observations(snapshot.ticker):[]);items=[];
   source.textContent=f?'СИНТЕТИЧЕСКИЙ ПРИМЕР • не биржевые данные':snapshot?snapshot.ticker+' · '+snapshot.label+(edge?' · повтор до '+edge+' МСК':' · загруженный фрагмент'):'Рыночная лента не подключена';
   source.classList.toggle('example',demo);
   if(!snapshot){msg('Загрузите сделки MOEX Promo либо откройте фрагмент дисковой записи. Свечи без сделок не образуют ценовые кластеры. Для знакомства есть отдельный синтетический пример.');return;}
   try{items=math.windows(snapshot,{asOf});if(!items.length){msg('В ленте нет завершённой пятиминутки к выбранному моменту.');return;}const days=[...new Set(items.map(x=>x.close.slice(0,10)))];dayFilter.replaceChildren(...days.map(d=>option(d,d)));dayFilter.disabled=false;if(!force&&days.includes(oldDay))dayFilter.value=oldDay;refill(force&&f?f.close+'|'+f.session:old);}catch(e){msg(e.message);}
 }
 function changed(){if(!dialog?.open||demo)return;if(archive){next();return;}clearTimeout(refreshTimer);refreshTimer=setTimeout(()=>{if(dialog.open&&!demo)reload(false);},90);}
 function cls(){if(dialog?.open)dialog.close();}
 function init(){
   dialog=node('dialog');dialog.id='m5compare-v22';dialog.setAttribute('aria-labelledby','m5c-title');
   dialog.innerHTML='<header><div><small>КЛАСТЕРНЫЙ АНАЛИЗ · MOEX</small><h2 id="m5c-title">ΔОИ и ФИЗ/ЮР за 5 минут</h2></div><button type="button" data-k="close" aria-label="Закрыть">×</button></header><main><p data-k="source" aria-live="polite"></p><div class="m5actions"><button type="button" data-k="refresh">Лента графика</button><button type="button" data-k="tape">Загрузить сделки MOEX</button><button type="button" data-k="all">Все M5 из архива</button><button type="button" data-k="disk">Открыть запись</button><button type="button" data-k="groups">Подключить ФИЗ/ЮР</button><button type="button" data-k="example">Синтетический пример</button></div><div class="m5select"><label>Дата закрытия, МСК<select data-k="day"></select></label><label>Закрытие M5, МСК<select data-k="window"></select></label><label><input type="checkbox" data-k="estimate"> ≈ Только оценки между RECNO</label></div><div class="m5actions"><button type="button" data-k="cache">Прочитать локальный FUTOI за дату</button><small data-k="hint" role="status"></small></div><div data-k="body"></div></main>';
   document.body.append(dialog);const $=k=>dialog.querySelector('[data-k="'+k+'"]');source=$('source');select=$('window');dayFilter=$('day');body=$('body');cacheHint=$('hint');cacheButton=$('cache');showEstimate=$('estimate');
   const setDemo=v=>{archive=null;pending='';++requestId;demo=v;++revision;cacheHint.textContent='';showEstimate.checked=false;reload(true);};
   $('example').onclick=()=>setDemo(true);$('refresh').onclick=()=>setDemo(false);$('close').onclick=cls;
   $('all').onclick=()=>{if(replayEdge()!==undefined){cacheHint.textContent='Выйдите из повтора для чтения полного архива.';return;}globalThis.siM5ArchiveV22.open(snapshot?.ticker||(typeof contract==='string'?contract:null));};
   function external(fn){if(typeof fn!=='function'){cacheHint.textContent='Модуль недоступен.';return;}cls();fn();}
   $('disk').onclick=()=>external(globalThis.siDiskRecorder?.open);$('tape').onclick=()=>external(globalThis.siUpgradeActions?.issBackfill);$('groups').onclick=()=>external(globalThis.siFutoiLayer?.open);
   dayFilter.onchange=()=>{++revision;cacheHint.textContent='';refill('');};select.onchange=()=>{++revision;cacheHint.textContent='';next();};showEstimate.onchange=next;
   cacheButton.onclick=async()=>{if(demo||cacheBusy||!snapshot||!select.value||replayEdge()!==undefined)return;
     const rev=revision,k=snapshot.ticker,date=select.value.slice(0,10),ref=snapshot.records;cacheBusy=true;cacheButton.disabled=true;
     try{const res=await fetch('/api/futoi-cache',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ticker:k,date}),redirect:'error',cache:'no-store',signal:AbortSignal.timeout(8000)});
       if(!res.ok)throw Error(res.status===404?'Локального файла по этой дате нет.':'Локальный кэш недоступен (HTTP '+res.status+').');
       const d=await res.json();if(rev!==revision||demo||!dialog.open||(archive?snapshot?.records:active()?.records)!==ref||replayEdge()!==undefined)return;
       if(d.ticker!==k||d.date!==date||d.source!=='MOEX AlgoPack Promo · локальный исторический снимок'||!Array.isArray(d.rows)||!d.rows.length||d.rows.length>999)throw Error('Кэш не подтвердил источник и дату.');
       const r=globalThis.siFutoiLayer.importHistory(d.rows,k,date,date);cacheHint.textContent='Принято снимков: '+fmt(r.accepted)+'.';if(archive)next();else reload(false);
     }catch(e){if(rev===revision&&dialog.open)cacheHint.textContent=e.message;}finally{cacheBusy=false;if(dialog.open)cacheButton.disabled=demo||!select.value||replayEdge()!==undefined;}
   };
   dialog.addEventListener('close',()=>{++revision;++requestId;pending='';archive=null;clearTimeout(refreshTimer);});
 }
 function open(){if(!dialog)init();if(!dialog.open)dialog.showModal();archive=null;++requestId;pending='';demo=false;showEstimate.checked=false;cacheHint.textContent='';reload(true);}
 globalThis.siM5InspectorV22=Object.freeze({open,capture,useArchive});(globalThis.siUpgradeActions??={}).m5CompareV22=open;
 for(const ev of ['si-feed-changed','si-v11-futoi-changed'])window.addEventListener(ev,changed);
 const btn=node('button','ΔОИ · M5');btn.id='m5compare-quick';btn.title='Сравнить кластеры ΔОИ и позиции ФИЗ/ЮР за одну пятиминутку';btn.type='button';btn.onclick=open;id('v10-tools-toggle')?.after(btn);
})();
