/* v11: read-only local search. No network, orders, market scanner or source changes. */
(() => {
  'use strict';
  const FIELDS=['fizLong','fizShort','yurLong','yurShort'], tickers=['SiH7','CRH7','CNYRUBF','USDRUBF'];
  const finite=n=>typeof n==='number'&&Number.isFinite(n);
  const number=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:12});
  const fmt=n=>finite(n)?number.format(n):'—', sign=n=>finite(n)?(n>0?'+':'')+fmt(n):'—';
  const changePass=(v,dir,min)=>finite(v)&&Math.abs(v)>=min&&(dir==='increase'?v>0:dir==='reduce'?v<0:v!==0);
  function contextPass(c,f,api){
    if(f.group!=='off'&&(!c?.available||!api?.match(c,{group:f.group,direction:f.groupDirection,min:f.groupMin})?.matched))return false;
    if(f.net!=='off'){
      const l=c?.delta?.[f.net+'Long'],s=c?.delta?.[f.net+'Short'];
      if(!c?.available||!finite(l)||!finite(s)||!changePass(l-s,f.netDirection,f.netMin))return false;
    }
    return true;
  }
  // Core accepts an inclusive timestamp, but candle closes are exclusive.
  function replayEdges(edge){
    if(!/^\d{4}-\d\d-\d\d (?:[01]\d|2[0-3]):[0-5]\d$|^\d{4}-\d\d-\d\d 24:00$/.test(edge))throw Error('Граница повтора неизвестна. Поиск будущих сделок заблокирован.');
    const iso=Date.parse(edge.replace(' ','T')+':00Z');if(!Number.isFinite(iso))throw Error('Некорректная граница повтора.');
    const t=x=>new Date(x).toISOString().slice(0,19).replace('T',' ');
    return {tickCutoff:t(iso-1000)+'.999999999',publicationCutoff:t(iso)};
  }
  function csv(s){
    const header=['ticker','source','M5_close_MSK','price_low','price_high_exclusive_if_grouped','actual_anchor_price','volume','buy_volume','sell_volume','unknown_side_volume','trades','delta_volume_complete','delta_volume_known_only','sides_known','oi_delta_complete','oi_delta_known_only','oi_covered_trades','oi_coverage_pct','oi_display_method','allow_partial_estimate_filter','estimated_change_complete','estimated_change_known_only','estimated_pairs','FUTOI_family','FUTOI_source','FUTOI_attribution','FUTOI_previous_M5','FUTOI_timing','FUTOI_published_at_source','FUTOI_missing_reason',...FIELDS.map(k=>'family_change_'+k),'family_net_change_fiz','family_net_change_yur'];
    function cell(x){if(x==null)return '';if(typeof x==='number')return finite(x)?String(x):'';let t=String(x);if(/^[\s]*[=+\-@]|\t|\r|\n/.test(t))t="'"+t;return '"'+t.replace(/"/g,'""')+'"';}
    const rows=s.rows.map(r=>{const c=s.context(r.closeTime),d=c?.available?c.delta:{};return [r.ticker,s.source,r.closeTime,r.price,r.priceEnd===r.price?null:r.priceEnd,r.anchorPrice,r.volume,r.buy,r.sell,r.unknownVolume,r.count,r.delta,r.knownDelta,r.sideKnown,r.doi,r.knownDoi,r.oiKnown,r.count?r.oiKnown*100/r.count:null,s.oiMode||'observed',s.allowPartialEstimate?'yes':'no',r.estimatedDoi,r.knownEstimatedDoi,r.estimatedOiKnown,c?.family,c?.source,'family_M5_not_at_price',c?.previousTime,c?.timing,c?.publishedAt,c?.available?null:c?.reason,...FIELDS.map(k=>d?.[k]),...['fiz','yur'].map(k=>finite(d?.[k+'Long'])&&finite(d?.[k+'Short'])?d[k+'Long']-d[k+'Short']:null)];});
    return '\ufeff'+[header,...rows].map(row=>row.map(cell).join(';')).join('\r\n')+'\r\n';
  }
  const priv={contextPass,replayEdges,csv};if(typeof document==='undefined'){globalThis.siClusterSearchUiV11Math=priv;return;}
  if(window.siClusterSearchV11)return;
  const by=x=>document.getElementById(x),el=(tag,cls,txt)=>{const a=document.createElement(tag);if(cls)a.className=cls;if(txt!=null)a.textContent=txt;return a;};
  const b=(id,text)=>{const x=el('button',null,text);x.type='button';x.id=id;return x;};
  const launch=b('v11-search-open','Поиск кластеров');launch.title='Найти уровни в загруженных сделках текущего контракта';launch.setAttribute('aria-haspopup','dialog');launch.setAttribute('aria-controls','v11-search-dialog');
  function mount(){const host=document.querySelector('#v10-workbar .v10-actions')||by('tools');if(host&&launch.parentNode!==host){const p=by('v10-palette');if(p?.parentNode===host)p.after(launch);else host.prepend(launch);}}
  mount();window.addEventListener('si-v10-workspace-ready',mount);
  const dlg=el('dialog');dlg.id='v11-search-dialog';dlg.setAttribute('aria-labelledby','v11-search-title');
  dlg.innerHTML='<header class="v11-head"><div><span class="v11-kicker">КЛАСТЕРНЫЙ АНАЛИЗ · M5 × ЦЕНА</span><h2 id="v11-search-title">Поиск кластеров</h2></div><button id="v11-search-close" type="button" aria-label="Закрыть поиск">×</button></header>'+
    '<section class="v11-body"><p id="v11-search-source"></p><form id="v11-search-form"><div id="v11-search-primary" class="v11-fields"></div>'+
    '<details id="v11-search-advanced"><summary>Время, цена и покрытие</summary><div id="v11-search-scope" class="v11-fields"></div></details>'+
    '<details id="v11-search-family"><summary>Позиции ФИЗ и ЮР за пять минут</summary><p>Один контекст семейства для всех цен M5. Совпадение по времени, не позиция на цене. Изменения в контрактах: Δshort &gt; 0 означает рост объёма шортов; Δнетто = Δlong − Δshort.</p><div id="v11-search-context" class="v11-fields"></div></details>'+
    '<div class="v11-actions"><button type="submit" class="v11-main" id="v11-search-run">Найти</button><button type="button" id="v11-search-reset">Очистить всё</button><button type="button" id="v11-search-futoi">Открыть слой ФИЗ/ЮР</button></div><div class="v11-actions v11-cache"><label for="v11-search-cache-day">Дата файла FUTOI, МСК</label><select id="v11-search-cache-day" aria-label="Дата файла FUTOI"></select><button type="button" id="v11-search-cache">Загрузить сохранённый FUTOI</button><span id="v11-search-cache-note" role="status"></span></div></form>'+
    '<div class="v11-result-head"><h3>Совпадения</h3><button type="button" id="v11-search-csv" disabled>Скачать CSV</button></div>'+
    '<p role="status" aria-live="polite" id="v11-search-status"></p><p id="v11-search-notes"></p><div class="v11-table-wrap" role="region" aria-label="Результаты поиска; таблица прокручивается по горизонтали" tabindex="0" hidden><table><thead><tr></tr></thead><tbody id="v11-search-rows"></tbody></table></div>'+
    '<div id="v11-search-pager" class="v11-actions" hidden><button type="button" id="v11-search-prev">Назад</button><span id="v11-search-page"></span><button type="button" id="v11-search-next">Дальше</button></div></section>';
  document.body.append(dlg);
  const f={},op=(value,text)=>{const o=el('option',null,text);o.value=value;return o;};
  function field(panel,key,title,type,opts,tip){
    const label=el('label',null,title),x=el(type==='select'?'select':'input');label.htmlFor=x.id='v11-s-'+key;x.name=key;
    if(type==='select')for(const [v,t] of opts)x.append(op(v,t));else{x.type=type;if(type==='number'){x.min='0';x.step='any';x.inputMode='decimal';x.placeholder=tip||'Любое';}}
    if(tip){label.title=tip;x.title=tip;}label.append(x);by('v11-search-'+panel).append(label);f[key]=x;return x;
  }
  const num=(p,k,t,h)=>field(p,k,t,'number',null,h),sel=(p,k,t,a)=>field(p,k,t,'select',a);
  const signed=[['any','Любое'],['up','Только +'],['down','Только −']];
  num('primary','minVolume','Объём от');num('primary','minAbsDelta','|ΔV| от');sel('primary','deltaDirection','Знак ΔV',signed);num('primary','minAbsOi','|ΔОИ| от');sel('primary','oiDirection','Знак ΔОИ',signed);
  sel('primary','oiMode','Метод ΔОИ',[['observed','Из ленты'],['between','≈ Между наблюдениями']]);
  sel('primary','sort','Порядок',[['volume','Объём ↓'],['absDelta','|ΔV| ↓'],['absOi','|ΔОИ| ↓'],['imbalance','Дисбаланс ↓'],['time','Время ↓'],['price','Цена ↑']]);
  for(const [k,t,type] of [['dateFrom','Дата с','date'],['dateTo','Дата по','date'],['timeFrom','С (МСК)','time'],['timeTo','По (МСК)','time']])field('scope',k,t,type);
  sel('scope','sessionDate','Торговая сессия',[['','Все в снимке']]);
  num('scope','priceFrom','Цена сделки от');num('scope','priceTo','Цена сделки до');num('scope','priceStep','Шаг группировки','0 = точная цена');
  num('scope','minOiCoveragePct','Покрытие ΔОИ от, %').max='100';num('scope','minImbalancePct','Дисбаланс от, %').max='100';
  field('scope','allowPartialEstimate','Искать по неполному числу оценённых пар','checkbox',null,'Только в режиме ≈: разрешить неполные оценки для порога, знака и сортировки ΔОИ.');
  const groups=[['off','Без фильтра'],['any','Любая из четырёх'],['fizLong','ФИЗ · long'],['fizShort','ФИЗ · short'],['yurLong','ЮР · long'],['yurShort','ЮР · short']];
  const ways=[['either','Любое изменение'],['increase','Рост (+)'],['reduce','Снижение (−)']];
  sel('context','group','Категория позиций',groups);sel('context','groupDirection','Изменение позиций',ways);num('context','groupMin','|Δпозиций| от');
  sel('context','net','Нетто-позиция',[['off','Без фильтра'],['fiz','ФИЗ · нетто'],['yur','ЮР · нетто']]);sel('context','netDirection','Изменение нетто',ways);num('context','netMin','|Δнетто| от');
  f.groupMin.step=f.netMin.step='1';
  const headers=[['time','M5 · закрытие МСК'],['price','Цена сделки / диапазон'],['volume','Объём'],['delta','ΔV'],['doi','ΔОИ из ленты'],['coverage','ΔОИ: известно / сделки'],['fizLong','Δ ФИЗ long'],['fizShort','Δ ФИЗ short'],['yurLong','Δ ЮР long'],['yurShort','Δ ЮР short'],['timing','Снимки семейства M5']];
  for(const [,s] of headers){const th=el('th',null,s);th.scope='col';dlg.querySelector('thead tr').append(th);}
  const status=by('v11-search-status'),notes=by('v11-search-notes'),body=by('v11-search-rows'),wrap=body.closest('.v11-table-wrap'),exportBtn=by('v11-search-csv'),pager=by('v11-search-pager');
  let familyRevision=0,model=null,page=0,lastTicker='',snapshotCaption='',lastSig=null,per=40;const LIMIT=1000;
  function resetResult(msg){model=null;lastSig=null;page=0;body.replaceChildren();wrap.hidden=true;exportBtn.disabled=true;pager.hidden=true;status.textContent=msg||'';notes.textContent='';}
  function signature(){const feed=window.siLocalFeed,q=feed?.qualitySnapshot?.(),origin=window.siTapeOrigin?.read?.(),k=typeof contract==='string'?contract:'',tape=typeof ticks!=='undefined'?ticks:null;
    const r=by('replay'),replayed=!!r&&!r.hidden,edge=replayed&&typeof bars!=='undefined'&&typeof limit!=='undefined'?String(bars[limit-1]?.t||'').slice(0,16):'';
    return {ticker:k,source:origin?.ticker===k?origin.label:'',records:q?.records,rawRef:typeof raw!=='undefined'?raw:null,barRef:typeof bars!=='undefined'?bars:null,familyRevision,tape,edge,replayed};}
  function same(a,z){return a&&z&&a.ticker===z.ticker&&a.source===z.source&&a.records===z.records&&a.rawRef===z.rawRef&&a.barRef===z.barRef&&a.familyRevision===z.familyRevision&&a.tape===z.tape&&a.replayed===z.replayed&&a.edge===z.edge;}
  function snapshot(sig){
    if(!tickers.includes(sig.ticker))throw Error('Выберите один из контрактов: '+tickers.join(', ')+'.');
    const feed=window.siLocalFeed,q=feed?.qualitySnapshot?.(),state=feed?.getState?.(),origin=window.siTapeOrigin?.read?.();
    if(!sig.source||!origin||origin.ticker!==sig.ticker||!sig.tape?.length)throw Error('Нет загруженных тиков по '+sig.ticker+'. Пятиминутные бары не заменяют сделки. Откройте записанный фрагмент или импортируйте ленту этого контракта.');
    if(q){if(q.ticker!==sig.ticker||q.label!==sig.source||q.records!==sig.records)throw Error('Источник графика не совпадает с источником ленты. Загрузите один фрагмент заново.');
      return {...q,warning:state?.warning||''};}
    const s=feed?.exportCurrent?.();if(s?.ticker!==sig.ticker||!s.records?.length)throw Error('Лента текущего контракта недоступна для поиска.');
    // Simplified exports no longer contain the provenance of a per-trade OI change.
    return {...s,label:sig.source,records:s.records.map(r=>({...r,oi_delta:null})),warning:'ΔОИ недоступна: экспорт ленты не сохраняет метод.'};
  }
  function config(){const cfg={};for(const [k,x] of Object.entries(f)){const v=x.value;if(x.type==='checkbox'){cfg[k]=!x.disabled&&x.checked;continue;}if(v==='')continue;cfg[k]=x.type==='number'?x.valueAsNumber:v;}cfg.groupMin??=0;cfg.netMin??=0;return cfg;}
  function independentFields(){f.allowPartialEstimate.disabled=f.oiMode.value!=='between';f.groupDirection.disabled=f.groupMin.disabled=f.group.value==='off';f.netDirection.disabled=f.netMin.disabled=f.net.value==='off';}
  function clearFields(){by('v11-search-form').reset();f.sessionDate.replaceChildren(op('','Все в снимке'));independentFields();}
  let cacheBusy=false,cacheRev=0;
  const cacheDay=by('v11-search-cache-day'),cacheButton=by('v11-search-cache'),cacheNote=by('v11-search-cache-note');
  function cacheState(){cacheButton.disabled=cacheBusy||!cacheDay.value||signature().replayed||typeof window.siFutoiLayer?.importHistory!=='function';cacheDay.disabled=cacheBusy||!cacheDay.options.length;}
  function cacheDates(s,edge){const current=cacheDay.value,days=new Set();for(const r of s.records){const d=r.tradedate;if(/^\d{4}-\d\d-\d\d$/.test(d||'')&&(!edge||d+' '+r.tradetime.slice(0,5)<edge))days.add(d);}cacheDay.replaceChildren();if(days.size>1)cacheDay.append(op('','Выберите дату'));for(const d of [...days].sort().reverse())cacheDay.append(op(d,d));if(days.has(current))cacheDay.value=current;else if(days.has(f.dateFrom.value)&&f.dateFrom.value===f.dateTo.value)cacheDay.value=f.dateFrom.value;cacheState();}
  cacheDay.onchange=()=>{cacheNote.textContent='';cacheState();};
  function sessions(s,edge){const current=f.sessionDate.value,days=new Set();for(const r of s.records){const d=r.trade_session_date;if(!/^\d{4}-\d\d-\d\d$/.test(d||''))continue;if(edge&&(r.tradedate+' '+r.tradetime.slice(0,5))>=edge)continue;days.add(d);}
    f.sessionDate.replaceChildren(op('','Все в снимке'));for(const d of [...days].sort().reverse())f.sessionDate.append(op(d,d));if(current&&!days.has(current))f.sessionDate.append(op(current,current+' · нет в снимке'));f.sessionDate.value=current;f.sessionDate.title=days.size?'Только явно указанная биржей дата сессии':'Дата сессии не указана в загруженных сделках';}
  function capture(){
    resetResult();const sig=signature(),k=sig.ticker;by('v11-search-source').textContent=k||'Контракт не выбран';
    try{
      const s=snapshot(sig);let edges=sig.replayed?replayEdges(sig.edge):null;
      sessions(s,sig.replayed?sig.edge:null);cacheDates(s,sig.replayed?sig.edge:null);if(sig.replayed)cacheNote.textContent='В повторе импорт отключён; используются только уже доступные снимки.';
      const cfg=config(),math=window.siClusterSearchMathV11;if(!math?.scan)throw Error('Модуль расчёта не загружен.');
      const fam=window.siFutoiContextV11,idx=fam?.current?.(k),cache=new Map();
      function context(time){if(!cache.has(time))cache.set(time,idx?.lookup(time,edges?{cutoff:edges.publicationCutoff,strict:true}:{})||{available:false,reason:'Снимки FUTOI не загружены'});return cache.get(time);}
      const familyOn=cfg.group!=='off'||cfg.net!=='off';let saw=false,why='';
      const res=math.scan(s,{...cfg,ticker:k,limit:LIMIT,...(edges?{cutoff:edges.tickCutoff}:{}),acceptRow:r=>{if(!familyOn)return true;const c=context(r.closeTime);saw||=!!c.available;if(!c.available)why=c.reason||why;return contextPass(c,cfg,fam);}});
      lastSig=sig;model={...res,source:s.label,context,oiMode:cfg.oiMode,allowPartialEstimate:cfg.allowPartialEstimate};page=0;
      by('v11-search-source').textContent=k+'  ·  '+s.label+'  ·  Загруженный фрагмент, не вся биржевая сессия.'+(edges?' Повтор: сделки строго до '+sig.edge+' МСК.':' Ретроспектива.');
      snapshotCaption='Совпадений: '+fmt(res.totalMatches)+'.'+(res.totalMatches>res.rows.length?' Первые '+fmt(res.rows.length)+' после сортировки; CSV содержит этот же список.':'')+' Сделок в выбранном диапазоне: '+fmt(res.eligibleTicks)+'.';
      if(!res.rows.length&&familyOn&&!saw)snapshotCaption+=' Нет сопоставленного изменения позиций M5 среди кандидатов.'+(why?' '+why:'');
      if(!res.rows.length)snapshotCaption+=' Проверьте диапазон и пороги.';
      status.textContent=snapshotCaption;render();
    }catch(e){if(!sig.source||!sig.tape?.length){cacheDay.replaceChildren();cacheState();}resetResult(e?.message||'Не удалось выполнить поиск.');}
  }
  function metric(complete,known,n,total){if(finite(complete))return sign(complete);return finite(known)&&n>0?sign(known)+'* ('+fmt(n)+'/'+fmt(total)+')':'—';}
  function render(){
    if(!model)return;const {rows}=model,est=model.oiMode==='between';const ths=dlg.querySelectorAll('thead th');ths[4].textContent=est?'≈ ΔОИ наблюдений':'ΔОИ из ленты';ths[5].textContent=est?'Оценённые пары / сделки':'ΔОИ: известно / сделки';body.replaceChildren();wrap.hidden=!rows.length;pager.hidden=rows.length<=per;exportBtn.disabled=!rows.length;
    const frag=document.createDocumentFragment(),start=page*per;let hasContext=false,hasOi=false,hasPartial=false;
    for(const r of rows){hasContext||=!!model.context(r.closeTime).available;hasOi||=r.oiKnown>0;hasPartial||=r.oiKnown>0&&r.oiKnown<r.count||r.sideKnown>0&&r.sideKnown<r.count;}
    const info=['ФИЗ/ЮР: изменения по семейству за M5, одинаковы на всех ценах интервала. Это не позиции на уровне.'];
    if(est)info.unshift('≈ Разность наблюдений отнесена к цене второй сделки; может включать пропущенные сделки. Это не подтверждённая ΔОИ на цене.'+(model.allowPartialEstimate?' Для фильтрации и сортировки разрешены неполные оценки.':''));
    if(!hasContext&&rows.length)info.push('Нет двух подходящих снимков FUTOI для показанных совпадений; причины указаны справа.');
    if(!hasOi&&rows.length)info.push('В найденных кластерах нет подтверждённой ΔОИ из ленты. Объём доступен отдельно.');
    if(hasPartial||est)info.push('* Сумма только по известным сделкам, не итог кластера.');info.push('«—» означает нет данных; ноль показан как 0. Знак и порог для ΔV и для ΔОИ из ленты требуют полного покрытия.');
    notes.textContent=info.join(' ');
    for(let i=start;i<Math.min(rows.length,start+per);i++){
      const r=rows[i],c=model.context(r.closeTime),tr=el('tr'),bt=b('','На график');bt.removeAttribute('id');bt.dataset.v11Focus=String(i);bt.setAttribute('aria-label','На график: '+r.closeTime+', цена '+fmt(r.anchorPrice));
      const data={time:r.closeTime,price:r.priceEnd===r.price?fmt(r.price):'['+fmt(r.price)+'; '+fmt(r.priceEnd)+')',volume:fmt(r.volume),delta:metric(r.delta,r.knownDelta,r.sideKnown,r.count),doi:metric(r.doi,r.knownDoi,r.oiKnown,r.count),coverage:fmt(r.oiKnown)+' / '+fmt(r.count)+' · '+fmt(Math.round(1000*r.oiKnown/r.count)/10)+'%',timing:c.available?[c.family,c.timing].filter(Boolean).join(' · '):(c.reason||'Нет снимков M5')};
      if(est){const n=r.estimatedOiKnown||0,v=metric(r.estimatedDoi,r.knownEstimatedDoi,n,r.count);data.doi=v==='—'?v:'≈ '+v;data.coverage=fmt(n)+' / '+fmt(r.count)+' · '+fmt(Math.round(1000*n/r.count)/10)+'%';}
      for(const k of FIELDS)data[k]=c.available?sign(c.delta?.[k]):'—';
      for(const [key] of headers){const td=el('td',null,data[key]);td.dataset.col=key;if(key==='time'){td.append(document.createElement('br'),bt);}if(key==='coverage')td.title=est?'Число оценённых пар относительно числа сделок, не полнота торговой сессии':'Известная ΔОИ в загруженных тиках, не полнота торговой сессии';if(key==='delta')td.title='Покупки '+fmt(r.buy)+'; продажи '+fmt(r.sell)+'; объём без стороны '+fmt(r.unknownVolume);if(key==='timing'&&c.available)td.title=[c.source,c.previousTime,c.closeTime,c.publishedAt].filter(Boolean).join(' · ');if(FIELDS.includes(key))td.className='v11-fam-cell';tr.append(td);}
      frag.append(tr);
    }
    body.append(frag);by('v11-search-prev').disabled=page===0;by('v11-search-next').disabled=(page+1)*per>=rows.length;by('v11-search-page').textContent=rows.length?(start+1)+'–'+Math.min(start+per,rows.length)+' из '+fmt(rows.length):'';
  }
  function validModel(){if(!model)return false;if(!same(lastSig,signature())){resetResult('График, лента, слой позиций или граница повтора изменились. Нажмите «Найти» для обновления.');return false;}return true;}
  function open(){
    ++cacheRev;cacheBusy=false;cacheNote.textContent='';const k=signature().ticker;if(k!==lastTicker){clearFields();cacheDay.replaceChildren();lastTicker=k;}if(!dlg.open)dlg.showModal();launch.setAttribute('aria-expanded','true');capture();
  }
  function close(){if(dlg.open)dlg.close();}
  launch.onclick=open;by('v11-search-close').onclick=close;dlg.addEventListener('close',()=>launch.setAttribute('aria-expanded','false'));
  by('v11-search-form').onsubmit=e=>{e.preventDefault();capture();};
  by('v11-search-form').addEventListener('input',()=>{independentFields();resetResult('Условия изменены. Нажмите «Найти».');});
  by('v11-search-form').addEventListener('change',()=>{independentFields();resetResult('Условия изменены. Нажмите «Найти».');});
  by('v11-search-reset').onclick=()=>{clearFields();window.siClusterMarksV11?.clear?.();++cacheRev;cacheBusy=false;cacheState();cacheNote.textContent='';resetResult('Условия, результаты и метка поиска очищены.');};
  cacheButton.onclick=async()=>{
    const sig=signature(),date=cacheDay.value,fn=window.siFutoiLayer?.importHistory;if(cacheBusy||sig.replayed||!tickers.includes(sig.ticker)||!/^\d{4}-\d\d-\d\d$/.test(date)||typeof fn!=='function')return;
    if(!['http:','https:'].includes(location.protocol)||!['127.0.0.1','localhost','[::1]'].includes(location.hostname)){cacheNote.textContent='Файл можно прочитать только с локального сервера терминала.';return;}
    const rev=++cacheRev,ctrl=new AbortController(),timeout=setTimeout(()=>ctrl.abort(),8000);
    cacheBusy=true;cacheState();cacheNote.textContent='Читаю локальный файл…';
    try{
      const response=await fetch('/api/futoi-cache',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ticker:sig.ticker,date}),cache:'no-store',credentials:'same-origin',redirect:'error',signal:ctrl.signal});
      if(!response.ok)throw Error(response.status===404?'Локального файла по этой дате и контракту нет.':'Локальный файл недоступен (HTTP '+response.status+').');
      const data=await response.json();if(rev!==cacheRev||!dlg.open)return;
      if(!same(sig,signature())||date!==cacheDay.value)throw Error('Источник, дата или повтор изменились; файл не применён.');
      if(data?.ticker!==sig.ticker||data?.date!==date||data?.source!=='MOEX AlgoPack Promo · локальный исторический снимок'||!Array.isArray(data.rows)||!data.rows.length||data.rows.length>999)throw Error('Файл не прошёл проверку даты, источника или объёма.');
      const applied=fn(data.rows,sig.ticker,date,date);
      capture();cacheNote.textContent='Проверено снимков семейства M5: '+fmt(applied?.accepted)+' · '+date+'. Это не число сделок.';
    }catch(e){if(rev===cacheRev&&dlg.open)cacheNote.textContent=e.name==='AbortError'?'Локальный файл не ответил вовремя.':e.message||'Не удалось прочитать локальный файл.';}
    finally{clearTimeout(timeout);if(rev===cacheRev){cacheBusy=false;cacheState();}}
  };
  by('v11-search-futoi').onclick=()=>{const fn=window.siUpgradeActions?.futoiLayer||window.siFutoiLayer?.open;if(typeof fn!=='function'){status.textContent='Панель ФИЗ/ЮР недоступна.';return;}close();fn();};
  by('v11-search-prev').onclick=()=>{if(validModel()&&page>0){page--;render();}};by('v11-search-next').onclick=()=>{if(validModel()&&(page+1)*per<model.rows.length){page++;render();}};
  body.onclick=e=>{const hit=e.target.closest('button[data-v11-focus]');if(!hit||!validModel())return;const row=model.rows[Number(hit.dataset.v11Focus)];if(!row)return;try{const result=window.siClusterMarksV11?.focus?.({...row,source:model.source});if(result?.ok)close();else status.textContent=result?.reason||'Метка недоступна на текущем графике.';}catch{status.textContent='Не удалось перейти к кластеру на текущем графике.';}};
  exportBtn.onclick=()=>{if(!validModel()||!model.rows.length)return;const link=el('a'),url=URL.createObjectURL(new Blob([csv(model)],{type:'text/csv;charset=utf-8'}));link.href=url;link.download='SiCluster_v11_'+lastSig.ticker+'_M5.csv';document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),5000);};
  function changed(){if(dlg.open&&model&&!same(lastSig,signature()))validModel();}
  window.addEventListener('si-v11-futoi-changed',e=>{if(!e.detail?.ticker||e.detail.ticker===signature().ticker){familyRevision++;changed();}});
  window.addEventListener('si-feed-changed',changed);new MutationObserver(changed).observe(by('replay')||dlg,{attributes:true,attributeFilter:['hidden']});
  if(by('clock'))new MutationObserver(changed).observe(by('clock'),{subtree:true,characterData:true,childList:true});
  cacheState();independentFields();launch.setAttribute('aria-expanded','false');(window.siUpgradeActions??={}).clusterSearchV11=open;window.siClusterSearchV11=Object.freeze({open,close});
})();
