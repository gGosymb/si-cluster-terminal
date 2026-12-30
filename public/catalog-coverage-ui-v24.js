/* Read-only coverage picker. Data loading uses existing source workflows after selection. */
(() => {
 'use strict';
 const M=globalThis.siCatalogCoverageV24,doc=document,select=doc.getElementById('ticker');
 if(!M||!select||doc.getElementById('catalog-v24-open'))return;
 const types={bars:'Встроенные свечи M5',memory:'Лента в памяти',vault:'Сохранённый снимок тиков',iss:'Локальный буфер ISS',disk:'Дисковый рекордер',chart:'Загруженные свечи M5','tick-chart':'Загруженная лента'};
 const make=(tag,text,cls)=>{const a=doc.createElement(tag);if(text!=null)a.textContent=text;if(cls)a.className=cls;return a};
 const button=(text,fn)=>{const b=make('button',text);b.type='button';b.onclick=fn;return b};
 const number=n=>typeof n==='number'&&Number.isFinite(n)?n.toLocaleString('ru-RU',{maximumFractionDigits:2}):'—';
 const ratio=(n,d)=>M.pct(n,d)===null?'неизвестно':number(n)+' / '+number(d)+' ('+number(M.pct(n,d))+'%)';
 const formatBounds=b=>!b?'—':b.from+(b.from===b.to?'':' — '+b.to);
 const fmtDate=t=>new Date(t).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})+' МСК';
 const inReplay=()=>doc.getElementById('replay')?.hidden===false;
 const current=()=>typeof contract==='string'?M.code(contract):M.code(select.value);
 const feed=()=>globalThis.siLocalFeed;
 const knownFour=new Set(['SiH7','CRH7','CNYRUBF','USDRUBF']);
 let dlg,searchbox,filters,body,detail,status,refresh,rev=0,all=[],choice=null,family='all',busy=false;
 const comparisons=new Map();
 function rememberComparison(packet,result){
   const data=M.compareReport(packet,result);if(!data)return;
   comparisons.set(data.ticker,data); // summary only, no original rows, token, or credentials
 }
 function describe(row){
   const section=make('section',null,'cat24-detail');section.append(make('h3',row.ticker+' · '+row.badge));
   section.append(make('p','Исторические даты календаря: '+formatBounds(row.calendar)+'; биржевые даты сессий: '+formatBounds(row.session)+'. Это крайние наблюдаемые даты, а не непрерывный интервал.'));
   if(!row.rows.length)section.append(make('p','Ни одной записи по этому коду из доступных локальных метаданных. Возможность загрузки и покрытие неизвестны.'));
   for(const s of row.rows){
     const x=make('div',null,'cat24-source');x.append(make('h4',types[s.kind]+' · '+s.label+(s.demo?' · ДЕМО':'')));
     const rows=[['Даты '+(s.dateKind==='session'?'сессий':'МСК'),formatBounds({from:s.from,to:s.to})],['Наблюдаемых записей',number(s.n)],
      ['Цена в записях',ratio(s.priceKnown,s.n)],['ОИ в записях',ratio(s.oiKnown,s.n)],['Подтверждённое ΔОИ',ratio(s.deltaKnown,s.n)]];
     if(s.footprintBars!==null)rows.push(['M5 с наблюдаемыми сделками',number(s.footprintBars)],['M5 с известной ценовой ΔОИ¹',ratio(s.footprintOiBars,s.footprintBars)]);
     if(s.gapFlagKnown!==null)rows.push(['Явные gap_before / записи с известным флагом',ratio(s.gapFlags,s.gapFlagKnown)]);
     if(s.interruptions!==null)rows.push(['Перерывы опроса всей сессии',number(s.interruptions)]);
     const dl=make('dl');for(const [a,b] of rows){dl.append(make('dt',a),make('dd',b))}x.append(dl);
     if(s.kind==='disk'&&!s.demo&&s.sessionId&&knownFour.has(row.ticker)&&globalThis.siDiskRecorder?.loadTicker)
       x.append(button('Открыть эту запись',()=>activate(row,s.sessionId)));
     section.append(x);
   }
   const compare=row.comparison;const quality=make('div',null,'cat24-source');
   quality.append(make('h4','Покрытие биржевых баров и объёма · TradeStats'));
   if(compare){
     quality.append(make('p','Последняя выполненная сверка (отдельный снимок, не обязательно текущая лента): '+compare.from+' — '+compare.till+' · '+fmtDate(compare.asOf)));
     const dl=make('dl');for(const [a,b] of [
       ['Опубликованных M5 эталона',number(compare.reference)],['M5 эталона без локальных тиков',number(compare.missing)],
       ['Объём ленты / MOEX · сравнимые M5',ratio(compare.localVolume,compare.referenceVolume)],
       ['M5 с объёмом <95% эталона · среди сравнимых',number(compare.low)+' / '+number(compare.comparable)]
     ])dl.append(make('dt',a),make('dd',b));quality.append(dl);
     if(compare.conditional)quality.append(make('p','Сопоставимость условная: состав сделок, идентификаторы или источники подтверждены не полностью.'));
   }else quality.append(make('p','Неизвестно: для процента биржевого объёма и пропусков нужна выполненная сверка конкретной ленты с TradeStats.'));
   if(knownFour.has(row.ticker)&&globalThis.siTradeStatsCheck?.open)
     quality.append(button('Открыть сверку TradeStats',()=>{dlg.close();globalThis.siTradeStatsCheck.open(row.ticker)}));
   quality.append(make('p','M5 без тиков отмечаются только относительно опубликованного эталона. Паузы и скачки RECNO сами по себе не доказывают потери. ¹ Строки с хотя бы одной подтверждённой ΔОИ, не доказательство полного OI всех цен.'));
   section.append(quality);
   if(globalThis.siHistoryQuality?.open)section.append(button('История и качество: подробный отчёт',()=>{dlg.close();globalThis.siHistoryQuality.open()}));
   return section;
 }
 function canActivate(row){return knownFour.has(row.ticker)||Array.from(select.options).some(o=>M.code(o.value)===row.ticker)}
 async function activate(row,session){
   if(busy||inReplay())return;
   if(!session&&!canActivate(row)){status.textContent='Код виден в локальных метаданных, но текущий источник не поддерживает его переключение.';return;}
   busy=true;dlg.close();
   try{
     if(session){await globalThis.siDiskRecorder.loadTicker(row.ticker,session);}
     else if(knownFour.has(row.ticker)&&typeof feed()?.switchTicker==='function'){await feed().switchTicker(row.ticker);}
     else {const item=Array.from(select.options).find(o=>M.code(o.value)===row.ticker);if(!item)throw Error('Контракт отсутствует в текущем источнике.');select.value=item.value;select.dispatchEvent(new Event('change',{bubbles:true}));}
   }catch(e){if(typeof notify==='function')notify('Контракт не открыт: '+String(e?.message||'проверьте источник').slice(0,200));}
   finally{busy=false;}
 }
 function render(){
   const rows=M.search(all,{family,query:searchbox.value});
   body.replaceChildren();detail.replaceChildren();filters.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.family===family)));
   let last=null,group=null;
   for(const row of rows){
     const heading=row.perpetual?'Вечные фьючерсы':(row.year===null?'Год не подтверждён':String(row.year))+' · '+row.monthName;
     if(heading!==last){last=heading;group=make('section',null,'cat24-group');group.append(make('h3',heading));body.append(group);}
     const b=button('',()=>{choice=row.ticker;render();Array.from(body.querySelectorAll('button')).find(n=>n.dataset.ticker===choice)?.focus()});b.className='cat24-row';b.dataset.ticker=row.ticker;b.setAttribute('aria-pressed',String(choice===row.ticker));
     b.append(make('strong',row.ticker),make('span',row.badge),make('small',row.calendar?formatBounds(row.calendar):row.session?'Сессии: '+formatBounds(row.session):'Даты неизвестны'));
     b.title='Выбрать '+row.ticker+' и посмотреть локальное покрытие';group.append(b);
   }
   if(!rows.length){choice=null;body.append(make('p','Нет совпадений; инструмент не подтверждён доступными источниками.'));return;}
   const selected=rows.find(x=>x.ticker===choice)||null;
   if(!selected){choice=null;detail.append(make('p','Выберите контракт, чтобы увидеть его источники и покрытие.'));return;}
   const d=describe(selected);const nav=make('div',null,'cat24-actions'),openBtn=button('Открыть '+selected.ticker,()=>activate(selected));
   openBtn.disabled=!canActivate(selected);nav.append(openBtn);if(openBtn.disabled)nav.append(make('small','Текущий источник не поддерживает этот код.'));
   detail.append(nav,d);
 }
 async function collect(){
   const seq=++rev;refresh.disabled=true;status.textContent='Читаем только локальные метаданные…';
   if(inReplay()){status.textContent='Каталог отключён в режиме повтора: будущие данные не раскрываются.';body.replaceChildren();detail.replaceChildren();refresh.disabled=false;return;}
   const failures=[];const optional=async (name,fn)=>{if(typeof fn!=='function'){failures.push(name);return []}try{return await fn()||[]}catch{failures.push(name);return []}};
   const recorder=globalThis.siDiskRecorder;
   const [vault,iss,diskInfo]=await Promise.all([
     optional('тиковый архив',globalThis.siTickVault?.list),optional('буфер ISS',globalThis.siISSMulti?.listCoverage),optional('дисковый рекордер',recorder?.peek)
   ]);
   if(!dlg.open||seq!==rev)return;
   if(inReplay()){body.replaceChildren();detail.replaceChildren();status.textContent='Каталог недоступен в повторе.';refresh.disabled=false;return;}
   const q=feed()?.qualitySnapshot?.(),s=feed()?.getState?.(),k=current();
   const label=s?.ticker===k?s.label:(typeof online!=='undefined'&&online?'MOEX AlgoPack':'Архив Si');
   const chart=typeof raw!=='undefined'&&k?M.chartSummary(k,label,raw):null;
   const ticks=q?.ticker===k&&typeof globalThis.siOiKindV20==='function'?M.tickSummary(k,q.label,q.records,globalThis.siOiKindV20):null;
   const sources=M.localSources({archive:typeof catalog!=='undefined'&&Array.isArray(catalog)?catalog:[],memory:feed()?.inventory?.()||[],
     vault:Array.isArray(vault)?vault:[],iss:Array.isArray(iss)?iss:[],disk:Array.isArray(diskInfo?.sessions)?diskInfo.sessions:[],chart,ticks});
   const anchor=Number(new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Moscow',year:'numeric'}).format(new Date()));
   all=M.entries({options:Array.from(select.options).map(o=>o.value),sources,anchor,comparisons:[...comparisons.values()]});
   choice=choice||k||null;render();
   status.textContent='Коды из текущего списка и локальных наборов. Год квартальной серии по коду; точная дата экспирации не подтверждена. Пересекающиеся версии не складываются.'+(failures.length?' Недоступны: '+failures.join(', ')+'.':'');
   refresh.disabled=false;
 }
 function build(){
   dlg=make('dialog',null,'cat24-dialog');dlg.id='catalog-coverage-v24';dlg.setAttribute('aria-labelledby','cat24-title');
   const header=make('header');const h=make('h2','Каталог контрактов');h.id='cat24-title';header.append(h,button('Закрыть',()=>dlg.close()));
   const controls=make('div',null,'cat24-controls');searchbox=make('input');searchbox.type='search';searchbox.placeholder='Поиск контракта';searchbox.setAttribute('aria-label','Поиск контракта');
   searchbox.oninput=render;filters=make('div',null,'cat24-filters');filters.setAttribute('role','group');filters.setAttribute('aria-label','Базовый актив');
   for(const [key,title] of [['all','Все'],['SI','SI'],['CR','CR'],['RI','RI']]){const b=button(title,()=>{family=key;render()});b.dataset.family=key;filters.append(b);}
   refresh=button('Обновить',collect);controls.append(searchbox,filters,refresh);
   status=make('p',null,'cat24-status');status.setAttribute('role','status');
   const content=make('div',null,'cat24-body');body=make('div',null,'cat24-list');detail=make('div',null,'cat24-pane');content.append(body,detail);dlg.append(header,controls,status,content);
   dlg.addEventListener('close',()=>{++rev;body.replaceChildren();detail.replaceChildren();all=[];});
   doc.body.append(dlg);
 }
 function open(){
   if(inReplay()){if(typeof notify==='function')notify('Каталог недоступен во время повтора.');return;}
   if(!dlg)build();if(dlg.open)return;
   // Keep the existing selector and source dialog intact. Explicit launch only.
   choice=current();family='all';searchbox.value='';dlg.showModal();collect();
 }
 const launch=button('Каталог',open);launch.id='catalog-v24-open';launch.setAttribute('aria-haspopup','dialog');launch.title='Поиск контракта и локальное покрытие';
 select.after(launch);
 (globalThis.siUpgradeActions??={}).instrumentCatalogV24=open;
 globalThis.siInstrumentCatalogV24=Object.freeze({open,rememberComparison});
})();
