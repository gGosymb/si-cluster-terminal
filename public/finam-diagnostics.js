/* Read-only local diagnostics. No connection, credentials, application of data or auto-polling. */
(()=>{
'use strict';
const T=['SiH7','CRH7','CNYRUBF','USDRUBF'];
const validDay=x=>typeof x==='string'&&/^\d{4}-\d\d-\d\d$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x;
const validTime=x=>typeof x==='string'&&/^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?$/.test(x);
const finID=x=>typeof x==='string'&&/^[A-Za-z0-9._:-]{1,100}$/.test(x),issID=x=>typeof x==='string'&&/^[1-9]\d{0,18}$/.test(x);
const oi=x=>Number.isSafeInteger(x)&&x>=0;
const sec=r=>r.tradedate+' '+r.tradetime.slice(0,8);
const idKey=r=>r.tradedate+'/'+r.tradeno;
const phaseNames={idle:'не запускался',authorizing:'проверка прав',connecting:'соединение',waiting:'ожидание сделок',streaming:'поступали сделки',retrying:'повтор подключения',stopped:'остановлен',expired:'сессия истекла',error:'ошибка'};
const cap=240000;
function index(rows,t,kind,session){
 const isFin=kind==='fin',d={rows:0,identified:0,noId:0,ambiguous:0,unknownSide:0,unknownOi:0,otc:0,unclassified:0,from:null,to:null};
 if(!Array.isArray(rows)||rows.length>cap)throw Error('Слишком большой или некорректный набор данных.');
 const indexed=new Map(),doubles=new Set();let observedSession=session||null;
 for(const r of rows){
   if(!r||r.source!==(isFin?'FINAM':'MOEX ISS')||r.secid!==t||(!isFin&&(r.board!=='RFUD'||!validDay(r.trade_session_date)||!issID(r.recno)))||!validDay(r.tradedate)||!validTime(r.tradetime)||!Number.isFinite(r.price)||r.price<=0||!Number.isSafeInteger(r.quantity)||r.quantity<=0||!['B','S','?',null,undefined].includes(r.buysell)||r.openposition!=null&&!oi(r.openposition)||r.trade_session_date!=null&&!validDay(r.trade_session_date))throw Error('Неподтверждённая строка: нужны точный контракт, источник, время, цена и количество; у ISS также RFUD, RECNO и дата сессии. Источники не объединены.');
   if(!isFin){observedSession=observedSession||r.trade_session_date;if(observedSession!==r.trade_session_date)throw Error('В одном фрагменте ISS разные торговые сессии. Выберите одну сессию.');if(![0,1,null,undefined].includes(r.offmarketdeal))throw Error('Некорректный признак внесистемной сделки ISS.');}
   const s=sec(r);
   d.rows++;if(!d.from||s<d.from)d.from=s;if(!d.to||s>d.to)d.to=s;
   if(!['B','S'].includes(r.buysell))d.unknownSide++;if(r.openposition==null)d.unknownOi++;
   if(!isFin){if(r.offmarketdeal===1)d.otc++;if(r.offmarketdeal==null)d.unclassified++;}
   if(r.tradeno==null||r.tradeno===''){if(!isFin)throw Error('Нет номера сделки ISS.');d.noId++;continue;}
   if(!(isFin?finID:issID)(r.tradeno))throw Error('Некорректный ID сделки: требуется строка без потери точности.');
   const k=idKey(r);if(indexed.has(k)){indexed.delete(k);doubles.add(k);}else if(!doubles.has(k))indexed.set(k,r);
 }
 d.identified=indexed.size;d.ambiguous=doubles.size;return {d,indexed,doubles,session:observedSession};
}
function compare(t,fin,iss,session=null){
 if(!T.includes(t)||session!==null&&!validDay(session))throw Error('Не подтверждены контракт или дата сессии.');
 const F=index(fin,t,'fin',null),I=index(iss,t,'iss',session);
 const lo=F.d.from&&I.d.from?[F.d.from,I.d.from].sort().at(-1):null,hi=F.d.to&&I.d.to?[F.d.to,I.d.to].sort()[0]:null;
 const out={contract:t,session:I.session,finam:F.d,iss:I.d,overlap:lo&&hi&&lo<=hi?{from:lo,to:hi}:null,matched:0,mismatched:0,partial:0,partialReasons:{},finOnly:null,issOnly:null,examples:[],commonIds:0};
 if(!F.d.rows||!I.d.rows)return out;
 // Compare shared IDs even when the time fields disagree; those disagreements can themselves explain a non-overlap.
 const inWindow=r=>out.overlap&&sec(r)>=lo&&sec(r)<=hi;
 if(out.overlap){out.finOnly=0;out.issOnly=0;}
 for(const [k,f] of F.indexed){
   if(I.doubles.has(k))continue;
   const i=I.indexed.get(k);
   if(!i){if(inWindow(f))out.finOnly++;continue;}
   out.commonIds++;
   const bad=[],unverified=[];const a=f.tradetime.slice(9),b=i.tradetime.slice(9),n=Math.min(a.length,b.length);
   if(sec(f)!==sec(i)||a.slice(0,n)!==b.slice(0,n))bad.push('время');else if(a.length!==b.length)unverified.push('точность времени');
   if(f.price!==i.price)bad.push('цена');if(f.quantity!==i.quantity)bad.push('количество');
   for(const [key,name] of [['buysell','сторона'],['openposition','ОИ']]){
     const known=v=>key==='buysell'?v==='B'||v==='S':oi(v);
     if(known(f[key])&&known(i[key])){if(f[key]!==i[key])bad.push(name);}else unverified.push(name);
   }
   if(f.trade_session_date!=null&&f.trade_session_date!==i.trade_session_date)bad.push('сессия');
   if(i.offmarketdeal!==0)unverified.push(i.offmarketdeal===1?'внесистемная ISS':'режим ISS неизвестен');
   if(bad.length){out.mismatched++;if(out.examples.length<8)out.examples.push({day:f.tradedate,id:f.tradeno,fields:bad});}
   else if(unverified.length){out.partial++;for(const reason of unverified)out.partialReasons[reason]=(out.partialReasons[reason]||0)+1;}else out.matched++;
 }
 for(const [k,r] of I.indexed)if(!F.indexed.has(k)&&!F.doubles.has(k)&&inWindow(r))out.issOnly++;
 return out;
}
const ISS_LABELS=new Set(['ISS Promo · опрос','ISS Promo · снимок','MOEX ISS · задержка 15 мин','ISS Promo · архив 4']);
async function collect(w,t,choice='buffer',issChoice='archive'){
 if(!T.includes(t))throw Error('Выберите известный контракт.');
 const stream=w.siFinamLive?.getState?.(),g=w.siLocalFeed?.getState?.();
 let f=[],i=[],session=null,finName=choice==='buffer'?'буфер WebSocket':'REST-снимок на графике',issName=issChoice==='archive'?'выбранный архив ISS':'снимок ISS на графике';
 const graph=()=>w.siLocalFeed?.exportCurrent?.();
 if(choice==='buffer'){f=w.siFinamLive?.getRecords?.(t)||[];}
 else if(choice==='rest'&&g?.ticker===t&&g.label==='Финам · снимок'){const p=graph();if(p?.ticker===t&&p.label===g.label)f=p.records;}
 else if(choice!=='rest')throw Error('Неподдерживаемый режим Finam.');
 if(issChoice==='archive'){
   const recorder=w.siISSMulti,s=recorder?.getState?.();if(s?.archiveId){if(!validDay(s.sessionDate))throw Error('В архиве не подтверждена дата сессии.');session=s.sessionDate;i=await recorder.getRecords(t,s.archiveId);}
 }else if(issChoice==='chart'){if(g?.ticker===t&&ISS_LABELS.has(g.label)){const p=graph();if(p?.ticker===t&&p.label===g.label)i=p.records;}}
 else throw Error('Неподдерживаемый режим ISS.');
 const b=stream?.byTicker?.[t],cnt=n=>Number.isSafeInteger(n)&&n>=0?n:null;
 const health={module:!!stream,phase:Object.hasOwn(phaseNames,stream?.phase)?stream.phase:null,active:stream?.active===true,delayMinutes:cnt(stream?.delayMinutes),gaps:cnt(stream?.gapCount),bufferCount:cnt(b?.count),duplicates:cnt(b?.duplicates),idConflicts:cnt(b?.conflicts),skipped:cnt(b?.skipped),discarded:cnt(b?.discarded),snapshots:cnt(b?.snapshots)};
 return {format:'si-provider-audit-1',asOf:new Date().toISOString(),mode:'read-only',coverage:'fragment',limits:'Совпадения не доказывают полноту. Окно для односторонних ID ограничено общими календарными секундами МСК. Точность времени, доступность полей и тип сделки влияют на результат. Торговая сессия указана по ISS.',finName,issName,health,report:compare(t,f,i,session)};
}
if(typeof module!=='undefined'&&module.exports)module.exports={compare,collect};
if(typeof window==='undefined'||typeof document==='undefined')return;
let panel=null;
const fmt=n=>n==null?'—':Number(n).toLocaleString('ru-RU');
const at=s=>s?new Date(s).toLocaleTimeString('ru-RU',{timeZone:'Europe/Moscow'}):'—';
function open(preferred){
 if(panel?.open)return;
 const d=document.createElement('dialog');d.id='finam-diagnostics';d.setAttribute('aria-labelledby','fd-title');
 d.innerHTML='<header><div><small>ДАННЫЕ / КАЧЕСТВО</small><h2 id="fd-title">Сверка Finam и MOEX</h2></div><button type="button" data-id="close" aria-label="Закрыть">×</button></header>'+
 '<section><p>Проверяет сделки, уже полученные терминалом. Ключ не нужен: панель не подключается к поставщикам, не переключает график и не смешивает объёмы.</p>'+
 '<div class="fd-choices"><label>Контракт<select data-id="ticker"></select></label><label>Finam<select data-id="fin"><option value="buffer">Буфер потока WebSocket</option><option value="rest">REST-снимок на графике</option></select></label><label>MOEX ISS<select data-id="iss"><option value="archive">Выбранный архив 4 тикеров</option><option value="chart">ISS-снимок на графике</option></select></label></div>'+
 '<div class="fd-actions"><button type="button" class="primary" data-id="run">Проверить фрагменты</button><button type="button" data-id="save" disabled>Скачать отчёт JSON</button></div>'+
 '<p data-id="status" role="status" aria-live="polite"></p><div data-id="result"></div>'+
 '<details><summary>Как читать результат</summary><p>Идентификаторы сравниваются как строки в пределах одного контракта и календарной даты МСК. Цену и количество сверяем точно, время до общей точности, сторону и ОИ только когда есть значения с обеих сторон. Если точность времени разная, сторона или ОИ неизвестны либо режим сделки ISS не подтверждён как биржевой, совпадение помечено частичным. Неизвестные значения не заменяются нулями.</p>'+
 '<p>Повторные идентификаторы в наборе исключаются целиком. В буфере потока Finam точные дубли уже удалены, конфликтующие ID исключены модулем потока. REST-снимок передаёт только сохранённое адаптером вхождение ID; восстановить отброшенные строки нельзя. «Только у одного» относится к общему временному окну (с точностью до секунды), а не к потерянным сделкам. Первые и последние секунды могут быть неполными. Номера сделок не доказывают непрерывность; дата торговой сессии взята из ISS, а не угадана по часам. Отчёт не подтверждает полноту или равенство потоков.</p></details>'+
 '<details><summary>Откуда взять фрагменты</summary><p>Finam: в разделе источников запустите поток с новым ключом только для чтения или загрузите REST-снимок; ключ из переписки не используйте. После остановки буфер доступен до закрытия вкладки или новой сессии. MOEX: выберите сохранённую сессию в архиве ISS четырёх контрактов, либо откройте исходный снимок ISS на графике. Смешанный график, демо и импорт без надёжного происхождения не принимаются.</p></details></section>';
 const el=k=>d.querySelector('[data-id="'+k+'"]');document.body.appendChild(d);panel=d;
 const pick=el('ticker'),fsel=el('fin'),isel=el('iss'),result=el('result'),save=el('save'),status=el('status');for(const t of T)pick.add(new Option(t,t));
 const graph=window.siLocalFeed?.getState?.();pick.value=T.includes(preferred)?preferred:T.includes(graph?.ticker)?graph.ticker:T[0];if(graph?.label==='Финам · снимок')fsel.value='rest';if(ISS_LABELS.has(graph?.label))isel.value='chart';
 const node=(name,txt,cls)=>{const a=document.createElement(name);if(txt!=null)a.textContent=txt;if(cls)a.className=cls;return a;};
 const block=(parent,title,lines)=>{const box=node('article',null,'fd-box');box.append(node('h3',title));for(const line of lines)box.append(node('p',line));parent.append(box);};
 const sourceLines=(v,which,name)=>[name+' · '+fmt(v.rows)+' строк',v.from?v.from+' … '+v.to+' МСК':'Нет фрагмента для выбранного контракта.', 'Уникальных ID: '+fmt(v.identified)+' · неоднозначных ID: '+fmt(v.ambiguous),which?'Без ID: '+fmt(v.noId):'Внесистемных: '+fmt(v.otc)+' · неизвестный режим: '+fmt(v.unclassified),'Сторона неизвестна: '+fmt(v.unknownSide)+' · ОИ неизвестен: '+fmt(v.unknownOi)];
 let last=null,version=0;
 function render(z){
    const r=z.report,h=z.health;result.replaceChildren();
    const grid=node('div',null,'fd-grid');result.append(grid);block(grid,'Finam · '+r.contract+'@RTSX',sourceLines(r.finam,true,z.finName));block(grid,'MOEX ISS · '+r.contract+' / RFUD',sourceLines(r.iss,false,z.issName));
    const health=['Состояние: '+(h.module?(phaseNames[h.phase]||'неизвестно'):'модуль недоступен')+' · подключение сейчас: '+(h.active?'запущено':'нет'), 'Задержка по правам RTSX: '+(h.delayMinutes===null?'не подтверждена':fmt(h.delayMinutes)+' мин')+' · разрывов связи: '+fmt(h.gaps), 'Дубли: '+fmt(h.duplicates)+' · конфликтующих ID исключено: '+fmt(h.idConflicts)+' · снимков не включено в поток: '+fmt(h.snapshots),'Некорректных записей: '+fmt(h.skipped)+' · вытеснено из буфера: '+fmt(h.discarded)];
    if(!r.finam.rows||!r.iss.rows)status.textContent='Для сверки нужны оба фрагмента одного контракта. '+(!r.finam.rows&&!r.iss.rows?'Оба фрагмента отсутствуют.':!r.finam.rows?'Нет сделок Finam.':'Нет сделок ISS.');
    else status.textContent='Снимок проверки на '+at(z.asOf)+' МСК. '+(r.mismatched?'Есть расхождения по общим ID.':r.commonIds?'Сравнены общие ID.':'Общих ID не найдено.');
    if(r.finam.rows&&r.iss.rows){block(result,'Сверка по ID',[
      'Сессия ISS: '+(r.session||'не установлена')+'. Общих однозначных ID: '+fmt(r.commonIds)+'.',
      'Совпали проверяемые поля: '+fmt(r.matched)+' · частичных: '+fmt(r.partial)+' · с расхождениями: '+fmt(r.mismatched),
      ...(r.partial?[Object.entries(r.partialReasons).map(([field,count])=>field+': '+fmt(count)).join(' · ')+' (причины частичных совпадений; могут пересекаться)']:[]),
      r.overlap?'Общее окно: '+r.overlap.from+' … '+r.overlap.to+' МСК. Только в Finam: '+fmt(r.finOnly)+' ID; только в ISS: '+fmt(r.issOnly)+' ID.':'Общего временного окна нет. Число односторонних ID не рассчитывалось.',
      ...r.examples.map(e=>e.day+' · ID '+e.id+': различаются '+e.fields.join(', '))]);}
    block(result,'Состояние потока Finam · отдельно от REST',health);
 }
 async function run(){
    const n=++version;last=null;save.disabled=true;result.replaceChildren();status.textContent='Проверяем локальные фрагменты…';
    try{const x=await collect(window,pick.value,fsel.value,isel.value);if(n!==version||!d.open)return;last=x;render(x);save.disabled=false;}
    catch(e){if(n===version&&d.open){status.textContent=e?.message&&/^Неподтверждённая строка|^Некорректный ID|^В одном фрагменте|^Нет номера сделки|^В архиве не подтверждена|^Слишком большой/.test(e.message)?e.message:'Не удалось прочитать проверяемые фрагменты. Отчёт не построен.';}}
 }
 el('run').onclick=run;for(const s of [pick,fsel,isel])s.onchange=run;
 save.onclick=()=>{if(!last)return;const u=URL.createObjectURL(new Blob([JSON.stringify(last,null,2)],{type:'application/json'}));const a=node('a');a.href=u;a.download='Si-audit-'+last.report.contract+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(u),1500);};
 el('close').onclick=()=>d.close();d.addEventListener('close',()=>{version++;last=null;d.remove();if(panel===d)panel=null;},{once:true});d.showModal();void run();
}
window.siFinamDiagnostics=Object.freeze({open});
})();