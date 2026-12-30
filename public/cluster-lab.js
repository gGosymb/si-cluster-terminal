/* Si Cluster v9 · execution-price profile of observed OI movements, read only. */
(() => {
  'use strict';
  const empty = () => ({n:0, v:0, k:0, plus:0, minus:0, sideN:0, buy:0, sell:0, importedEst:0, strict:0, explicit:0});
  function add(a, x) {
    a.n++; a.v += x.v;
    if(x.dKind==='estimated'&&Number.isSafeInteger(x.dEst))a.importedEst++;
    if (Number.isFinite(x.d) && x.dKind!=='estimated' && x.dKind!=='unknown') {
      if(x.dKind==='strict_derived')a.strict++;else if(x.dKind==='explicit')a.explicit++;
      a.k++;
      if (x.d > 0) a.plus += x.d;
      else if (x.d < 0) a.minus -= x.d;
    }
    if (x.side==='B') { a.sideN++; a.buy+=x.v; }
    else if (x.side==='S') { a.sideN++; a.sell+=x.v; }
  }
  const net = a => a.k ? a.plus-a.minus : null;
  const gross = a => a.k ? a.plus+a.minus : null;
  const signedVolume = a => a.sideN ? a.buy-a.sell : null;
  const passes = (x, day, from, to) => !day || (x.day===day && x.min>=from && x.min<=to);
  // POC ties: lower price. Expand by one adjacent OBSERVED level; on tied volumes
  // take the lower one. No interpolation across price gaps and no tick-size guess.
  function volumeArea(levels, sumVolume) {
    if (!levels.length || !(sumVolume>0)) return null;
    let mid=0;
    for (let i=1;i<levels.length;i++) if (levels[i].v>levels[mid].v) mid=i;
    let lo=mid, hi=mid, volume=levels[mid].v;
    while (volume < sumVolume*0.7 && (lo>0||hi+1<levels.length)) {
      if (hi+1===levels.length || (lo>0 && levels[lo-1].v>=levels[hi+1].v)) volume+=levels[--lo].v;
      else volume+=levels[++hi].v;
    }
    return {poc:levels[mid].p, low:levels[lo].p, high:levels[hi].p, volume};
  }
  const isoDay=d=>typeof d==='string' && /^\d{4}-\d\d-\d\d$/.test(d) && Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0,10)===d;
  const recID=x=>typeof x==='string' && /^[1-9]\d{0,18}$/.test(x);
  const knownOI=x=>Number.isSafeInteger(x)&&x>=0;
  const supportedTicker=k=>['SiH7','CRH7','USDRUBF','CNYRUBF'].includes(k);
  const estimateDescription='Между наблюдениями: вся разность двух снимков ОИ условно отнесена к цене второй сделки. Она может включать ненаблюдавшиеся сделки по другим ценам; это не подтверждённая ΔОИ сделки.';
  const confirmedDescription='Подтверждённая ΔОИ: используются только изменения из нормализованной ленты, пропуски не рассчитываются.';
  function estimateSource(label,warning='') {
    if(/^Диск · MOEX ISS Promo · \d{4}-\d\d-\d\d$/.test(label)||['ISS Promo · опрос','ISS Promo · снимок','MOEX ISS · задержка 15 мин'].includes(label))return '';
    if(label==='ISS Promo · архив 4')return /перерывов при возобновлении:\s*0\./i.test(warning)?'':'В браузерном архиве перерывы не привязаны к отдельным строкам либо не подтверждено их отсутствие.';
    return 'Источник не предоставляет проверенные RECNO, RFUD, торговую сессию и признак обычной сделки ISS для оценочного режима.';
  }
  // Recover the source metadata only if the complete raw array can be bound
  // one-to-one to the actual normalized tape. Source labels alone prove nothing.
  function bindISSMetadata(tape,records,ticker) {
    if(!supportedTicker(ticker)||!Array.isArray(records)||tape.length!==records.length||!tape.length)return null;
    const raw=new Map();
    for(const r of records){
      const m=/^([01]\d|2[0-3]):([0-5]\d):([0-5]\d)(?:\.(\d{1,9}))?$/.exec(r?.tradetime);
      if(!m||!isoDay(r.tradedate)||!recID(r.recno))return null;
      const key=r.tradedate+'/'+r.recno;
      if(raw.has(key))return null;
      const ts=r.tradedate+' '+r.tradetime.slice(0,8)+(m[4]||'').padEnd(9,'0');
      raw.set(key,{r,ts});
    }
    const result=[];
    for(const x of tape){
      const key=x.day+'/'+x.rec, hit=raw.get(key),r=hit?.r;
      if(!r||hit.ts!==x.ts||r.price!==x.p||r.quantity!==x.v||r.buysell!==x.side||r.openposition!==x.oi||r.oi_delta!==x.d||String(r.tradeno??'')!==x.no)return null;
      raw.delete(key);
      // Do not copy entire provider records. Preserve provenance and flags only.
      result.push({...x,meta:{ticker:r.secid,source:r.source,board:r.board,session:r.trade_session_date,offmarket:r.offmarketdeal,access:r.provider_access??null,capture:r.capture_mode??null,gap:r.gap_before}});
    }
    return raw.size?null:result;
  }
  function eligible(x,ticker){
    const m=x.meta;
    return supportedTicker(ticker)&&m?.ticker===ticker&&m.source==='MOEX ISS'&&m.board==='RFUD'&&isoDay(m.session)&&isoDay(x.day)&&m.offmarket===0&&recID(x.rec)&&knownOI(x.oi);
  }
  function sameSeries(a,b){
    const m=a.meta,p=b.meta;
    return a.day===b.day&&m.session===p.session&&m.ticker===p.ticker&&m.source===p.source&&m.access===p.access&&m.capture===p.capture;
  }
  function* betweenObservations(tape,ticker){
    let prev=null;
    for(const x of tape){
      let d=null,valid=eligible(x,ticker);
      if(valid&&prev&&sameSeries(x,prev)){
        // A RECNO jump is allowed: the sequence also counts other instruments.
        // Reversed/tied IDs or time regression invalidate this pair and its
        // next bridge. A declared gap only blocks the bridge entering the row.
        if(BigInt(x.rec)<=BigInt(prev.rec)||x.ts<prev.ts)valid=false;
        else if(x.meta.gap===undefined||x.meta.gap===null||x.meta.gap===false){
          const change=x.oi-prev.oi;if(Number.isSafeInteger(change))d=change;
        }
      }
      yield {...x,d,dKind:'between_observations'};
      prev=valid?x:null;
    }
  }
  function profile(tape, day='', from=0, to=1439, mode='confirmed', ticker='') {
    const total=empty(), map=new Map();
    let first=null, last=null;
    // Clip BEFORE making pairs: no estimated contribution reaches in from
    // outside the visible slice, chosen day/minute bounds or replay edge.
    const rows=tape.filter(x=>passes(x,day,from,to));
    const input=mode==='estimate'?betweenObservations(rows,ticker):rows;
    for (const x of input) {
      let row=map.get(x.p); if (!row) { row={p:x.p,...empty()}; map.set(x.p,row); }
      add(row,x); add(total,x);
      if (first===null || x.t<first) first=x.t;
      if (last===null || x.t>last) last=x.t;
    }
    const levels=Array.from(map.values()).sort((a,b)=>a.p-b.p);
    return {levels,total,first,last,area:volumeArea(levels,total.v),mode};
  }
  function ranked(levels, order) {
    const a=levels.slice();
    if (order==='price') return a.sort((a,b)=>b.p-a.p);
    if (order==='volume') return a.sort((a,b)=>b.v-a.v||b.p-a.p);
    // Unmeasured is always below a measured zero.
    const score=x=>!x.k?-1:order==='up'?x.plus:order==='down'?x.minus:gross(x);
    return a.sort((a,b)=>score(b)-score(a)||b.v-a.v||b.p-a.p);
  }
  function minutes(hm) {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(hm)) return null;
    return Number(hm.slice(0,2))*60+Number(hm.slice(3,5));
  }
  function visibleTape(ticker, tapeTicker, rows, inReplay, edge) {
    if (!ticker || ticker!==tapeTicker || !Array.isArray(rows)) return [];
    if (!inReplay) return rows;
    if (!/^\d{4}-\d\d-\d\d (?:[01]\d|2[0-4]):[0-5]\d$/.test(edge||'')) return [];
    return rows.filter(x=>x.t.slice(0,16)<edge); // right-open candle timestamps
  }
  const originText = label => {
    const s=typeof label==='string'?label.trim().slice(0,100):'';
    if (!s) return 'Лента терминала · источник не указан';
    if (/демо|demo/i.test(s)) return 'Демонстрационные данные · '+s;
    if (/архив|^Диск ·/i.test(s)) return 'Записанный фрагмент · '+s;
    if (/csv|импорт|profitchart|локальный файл/i.test(s)) return 'Импортированные сделки · '+s;
    return 'Снимок загруженной ленты · '+s;
  };
  function csvOf(model,{ticker='',source=''}={}){
    const est=model.mode==='estimate',header=['ticker','source','method','price_attribution','observed_from_msk','observed_to_msk','price','volume','delta_volume_known','delta_volume_sided_records','oi_increase','oi_decrease','oi_net','oi_covered_records','records','method_note','confirmed_explicit_records','confirmed_strict_derived_records','import_estimates_excluded'];
    const rows=model.levels.map(a=>[ticker,source,model.mode,est?'conditional_second_observation_price':a.k?'reported_trade_price':'none',model.first,model.last,a.p,a.v,signedVolume(a),a.sideN,a.k?a.plus:null,a.k?-a.minus:null,net(a),a.k,a.n,est?estimateDescription:confirmedDescription,est?null:a.explicit,est?null:a.strict,est?null:a.importedEst]);
    const cell=x=>x==null?'':typeof x==='number'?String(x):'"'+String(x).replace(/^[=+\-@\t\r]/,"'  if (typeof document==='undefined') {").replace(/"/g,'""')+'"';
    return '\ufeff'+[header,...rows].map(row=>row.map(cell).join(';')).join('\r\n')+'\r\n';
  }
  if (typeof document==='undefined') {
    globalThis.siClusterLabMath={profile,ranked,net,gross,signedVolume,minutes,visibleTape,originText,bindISSMetadata,betweenObservations,estimateSource,csvOf};
    return;
  }
  const el=(name, cls, txt)=>{
    const node=document.createElement(name);
    if (cls) node.className=cls;
    if (txt!==undefined) node.textContent=txt;
    return node;
  };
  const id=x=>document.getElementById(x);
  const number=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:9});
  const fmt=x=>x==null?'—':number.format(x);
  const sign=x=>x>0?'+'+fmt(x):fmt(x);
  const observed=(a,v)=>a.k ? (model?.mode==='estimate'?'≈ ':'')+sign(v)+(a.k<a.n?'*':'') : '—';
  const cov=a=>fmt(a.k)+' / '+fmt(a.n);
  const take=50;
  let snap=null, model=null, view=[], page=0, dlg=null;
  function capture() {
    const k=typeof contract==='string'?contract:'';
    const rr=id('replay'), replay=!!rr&&!rr.hidden;
    const edge=replay&&typeof bars!=='undefined'&&typeof limit!=='undefined'?String(bars[limit-1]?.t||'').slice(0,16):'';
    const t=visibleTape(k,typeof tapeTicker==='string'?tapeTicker:'',typeof ticks!=='undefined'?ticks:null,replay,edge);
    const origin=window.siTapeOrigin?.read?.();
    const label=origin&&origin.ticker===k?origin.label:'';
    // Source-hub export is read-only and carries metadata stripped by the
    // generic normalizer. Verify exact binding against the active tape.
    let estimateReason=estimateSource(label,''),estimatedTape=null;
    const feed=window.siLocalFeed;
    try {
      const current=feed?.getState?.();
      if(current?.kind==='local'&&current.ticker===k&&current.label===label){
        estimateReason=estimateSource(label,current.warning);
        if(!estimateReason&&t.length){
          const raw=feed.exportCurrent?.();
          if(raw?.label===label&&raw.ticker===k){
            const bound=bindISSMetadata(ticks,raw.records,k);
            if(bound)estimatedTape=visibleTape(k,tapeTicker,bound,replay,edge);
          }
          if(!estimatedTape)estimateReason='Не удалось однозначно связать исходные поля ISS с загруженной лентой.';
        }
      }
    } catch {estimateReason='Не удалось проверить исходные поля ISS.';}
    if(!estimatedTape&&!estimateReason)estimateReason='Подтверждённые исходные метаданные ISS недоступны.';
    return {ticker:k,tape:t,estimatedTape,estimateReason,label,dates:Array.from(new Set(t.map(x=>x.day))).sort().reverse(),origin:originText(label),replay,edge};
  }
  const opt=(value,text)=>{const a=el('option','',text);a.value=value;return a;};
  function init() {
    if (dlg) return;
    dlg=el('dialog'); dlg.id='cluster-lab'; dlg.setAttribute('aria-labelledby','cl-title');
    dlg.innerHTML=`
      <div class="cl-head"><div><div class="cl-kicker">КЛАСТЕРНЫЙ АНАЛИЗ / СДЕЛКИ</div><h2 id="cl-title">Профиль ΔОИ <span id="cl-symbol"></span></h2></div><button id="cl-close" type="button" aria-label="Закрыть профиль ΔОИ" autofocus>×</button></div>
      <div class="cl-body"><div class="cl-source"><div><b id="cl-origin"></b><p id="cl-scope"></p></div><button type="button" id="cl-refresh">Обновить снимок</button></div>
      <div id="cl-empty" class="cl-empty"><h3>Для профиля нужна лента сделок</h3><p>Пятиминутные свечи и снимки ФИЗ/ЮР не показывают, на какой цене изменился ОИ. Загрузите ленту этого контракта или откройте сохранённые тики.</p><button id="cl-source" type="button">Выбрать источник</button></div>
      <div id="cl-main" hidden><div class="cl-tools"><label>Дата сделок, МСК<select id="cl-day"></select></label><div id="cl-times"><label>С минуты<input type="time" value="00:00" id="cl-from"></label><label>По минуту включительно<input type="time" value="23:59" id="cl-to"></label></div><label>Строки по<select id="cl-sort"><option value="gross">Сумме |ΔОИ| ↓</option><option value="up">Приросту ОИ ↓</option><option value="down">Сокращению ОИ ↓</option><option value="volume">Объёму ↓</option><option value="price">Цене ↓</option></select></label><label>Метод ΔОИ<select id="cl-mode"><option value="confirmed">Подтверждённая ΔОИ</option><option value="estimate">ΔОИ между наблюдениями (оценка)</option></select></label></div>
      <p id="cl-mode-note" role="status"></p><p id="cl-hint" role="status"></p><div id="cl-data" hidden><div class="cl-stats" id="cl-stats"></div>
      <div class="cl-key"><span class="cl-up">▮ Рост</span><span class="cl-down">▮ Сокращение</span><span>полосы в одной шкале · * неполное покрытие</span></div>
      <div class="cl-scroll" tabindex="0" role="region" aria-label="Уровни цен: прокрутите вправо, чтобы увидеть все столбцы"><table><thead><tr><th scope="col">Цена</th><th scope="col" id="cl-movement-label">Изменения ОИ</th><th scope="col" id="cl-growth-label">Рост ОИ</th><th scope="col" id="cl-decline-label">Сокращение ОИ</th><th scope="col" id="cl-net-label">ΔОИ нетто</th><th scope="col">Объём</th><th scope="col">ΔV</th><th scope="col" id="cl-coverage-label">ΔОИ известно / сделок</th></tr></thead><tbody id="cl-rows"></tbody></table></div>
      <div class="cl-pager"><button type="button" id="cl-csv">CSV всех уровней</button><button type="button" id="cl-prev" aria-label="Предыдущие уровни">←</button><span id="cl-page"></span><button type="button" id="cl-next" aria-label="Следующие уровни">→</button></div></div></div>
      <details class="cl-method"><summary>Что именно измеряет профиль?</summary>
      <p>Показаны только цены сделок выбранного контракта. Рост — сумма положительных ΔОИ; сокращение — сумма отрицательных ΔОИ (со знаком минус); нетто — их сумма. Высокая сумма |ΔОИ| при малом нетто означает, что измеренные изменения разного знака компенсировались. Это не остаток открытых позиций на цене и не торговый сигнал.</p>
      <p>В подтверждённом режиме ΔОИ берётся только из нормализованной ленты, в единицах её источника. Прочерк — изменений не измерено; 0 — измеренный ноль. Звёздочка означает, что часть сделок не имеет ΔОИ (для ΔV — стороны). В подтверждённом режиме абсолютный ОИ, свечи или категории ФИЗ/ЮР не заменяют эти пропуски. ΔV = объём агрессивных покупок минус объём агрессивных продаж по известным сторонам; весь объём включает сделки без стороны.</p>
      <p>Оценочный режим: сравниваются соседние наблюдения одного контракта, источника ISS, сессии и календарной даты, с известным ОИ, возрастающим RECNO, обычными сделками RFUD и без явного разрыва. Первая запись и начало выбранного диапазона остаются пропусками. Скачок RECNO может отражать сделки по другим инструментам и не доказывает непрерывность выбранного инструмента. Разность целиком приписана цене второго наблюдения; это условная ценовая карта, а не изменение по этой сделке. Символ ≈ сопровождает все оценки, включая ноль. Покрытие — доля записей, у которых вычислена допустимая разность, а не полнота ленты или достоверность распределения по ценам.</p>
      <p>POC — цена с максимальным объёмом, при равенстве берётся нижняя. Зона объёма набирает не менее 70% объёма выбранных сделок от POC к ближайшему фактически торгованному уровню с большим объёмом; при равенстве сначала вниз. Пустые ценовые шаги не получают объёма. Зона может отличаться от расчётов другой платформы.</p>
      </details></div>`;
    document.body.append(dlg);
    id('cl-close').onclick=()=>dlg.close();
    dlg.addEventListener('close',()=>{if(!dlg.open){snap=model=null;view=[];id('cl-rows').replaceChildren();}});
    id('cl-refresh').onclick=()=>updateSnapshot(true);
    id('cl-source').onclick=()=>{dlg.close();id('sources-hub')?.click();};
    for (const x of ['cl-day','cl-from','cl-to','cl-mode']) id(x).onchange=recalculate;
    id('cl-sort').onchange=()=>{if(model){page=0;view=ranked(model.levels,id('cl-sort').value);drawRows();}};
    id('cl-csv').onclick=()=>{if(model?.total.n)downloadProfile();};
    id('cl-prev').onclick=()=>{if(page>0){page--;drawRows();}};
    id('cl-next').onclick=()=>{if((page+1)*take<view.length){page++;drawRows();}};
  }
  function updateSnapshot(keep) {
    const prev=snap, oldDay=id('cl-day').value; snap=capture();
    const same=!!(keep&&prev&&prev.ticker===snap.ticker);
    id('cl-symbol').textContent=snap.ticker||'—';
    id('cl-origin').textContent=snap.tape.length?snap.origin:'Нет тиков по этому контракту в доступном диапазоне';
    id('cl-scope').textContent='Снимок при открытии или ручном обновлении. '+(snap.tape.length?'Загружено: '+fmt(snap.tape.length)+' сделок. Полнота рыночной сессии не подтверждена. ':'')+(snap.replay?'Повтор: до '+(snap.edge||'неизвестного среза')+' МСК, граница не включена.':'');
    id('cl-day').replaceChildren(...snap.dates.map(d=>opt(d,d)), opt('','Весь фрагмент'));
    id('cl-day').value=same&&(oldDay===''||snap.dates.includes(oldDay))?oldDay:(snap.dates[0]||'');
    if (!same) { id('cl-from').value='00:00'; id('cl-to').value='23:59'; id('cl-mode').value='confirmed'; }
    id('cl-main').hidden=!snap.tape.length; id('cl-empty').hidden=!!snap.tape.length;
    recalculate();
  }
  function stat(title,value,note) {
    const card=el('div','cl-stat');card.append(el('small','',title),el('b','',value),el('small','',note));return card;
  }
  function recalculate() {
    model=null; view=[]; page=0; id('cl-data').hidden=true; id('cl-rows').replaceChildren(); id('cl-hint').textContent='';
    if(!snap?.tape.length)return;
    const day=id('cl-day').value,from=minutes(id('cl-from').value),to=minutes(id('cl-to').value);
    id('cl-times').hidden=!day;
    if(day&&(from===null||to===null||from>to)){id('cl-hint').textContent='Укажите диапазон минут в пределах одной даты: начало не позже конца.';return;}
    const mode=id('cl-mode').value==='estimate'?'estimate':'confirmed',est=mode==='estimate';
    id('cl-mode-note').textContent=est?estimateDescription+(snap.estimateReason?' '+snap.estimateReason:''):'Подтверждённый режим. '+confirmedDescription;
    id('cl-mode-note').className=est?'cl-estimate-note':'';
    for(const [key,val] of [['movement',est?'≈ разности':'Изменения ОИ'],['growth',est?'≈ рост ОИ':'Рост ОИ'],['decline',est?'≈ сокращение ОИ':'Сокращение ОИ'],['net',est?'≈ ΔОИ нетто':'ΔОИ нетто'],['coverage',est?'Пар оценено / записей':'ΔОИ известно / сделок']])id('cl-'+key+'-label').textContent=val;
    model=profile(est?(snap.estimatedTape||snap.tape):snap.tape,day,from,to,mode,snap.ticker);const a=model.total,va=model.area;
    if(!a.n){id('cl-hint').textContent='В выбранном интервале загруженных сделок нет.';return;}
    id('cl-data').hidden=false;
    id('cl-hint').textContent=model.first+' — '+model.last+' МСК · '+fmt(a.n)+' сделок, '+fmt(model.levels.length)+' цен.'+(!est&&a.importedEst?' Оценочные ΔОИ импорта исключены: '+fmt(a.importedEst)+'.':'')+(a.k?'':est?' Не найдено допустимых пар; показан только профиль исполненных объёмов.':' Поле ΔОИ отсутствует у всех сделок; показан только профиль исполненных объёмов.');
    id('cl-stats').replaceChildren(
      stat('Объём сделок',fmt(a.v),'Без стороны: '+fmt(a.v-a.buy-a.sell)),
      stat(est?'≈ Рост / сокращение ОИ':'Рост / сокращение ОИ',observed(a,a.plus)+' / '+observed(a,a.minus ? -a.minus : 0),'Нетто: '+observed(a,net(a))),
      stat(est?'Пары наблюдений / записи':'Покрытие ΔОИ',cov(a),(a.k<a.n&&Math.round(10000*a.k/a.n)/100===100?'<100':fmt(Math.round(10000*a.k/a.n)/100))+(est?'% записей с оценкой':'% сделок')),
      stat('POC по объёму',fmt(va.poc),'Зона 70%: '+fmt(va.low)+' – '+fmt(va.high))
    );
    view=ranked(model.levels,id('cl-sort').value);drawRows();
  }
  function drawRows() {
    if(!model||!view.length)return;
    const peak=model.levels.reduce((x,a)=>Math.max(x,a.plus,a.minus),0)||1;
    const frag=document.createDocumentFragment(),top=page*take;
    for(const a of view.slice(top,top+take)){
      const tr=el('tr');const pr=el('th','',fmt(a.p));pr.scope='row';
      if(a.p===model.area.poc)pr.append(el('small','cl-tag','POC'));
      else if(a.p>=model.area.low&&a.p<=model.area.high)pr.append(el('small','cl-tag cl-va','VA'));
      const barsCell=el('td');
      if(a.k){const track=el('span','cl-bar');track.setAttribute('aria-hidden','true');
        for(const [cls,x] of [['cl-bar-up',a.plus],['cl-bar-down',a.minus]]){const b=el('i',cls);b.style.width=(100*x/peak)+'%';track.append(b);}barsCell.append(track);
      }else barsCell.textContent='—';
      const dv=signedVolume(a);
      tr.append(pr,barsCell,el('td','cl-up',observed(a,a.plus)),el('td','cl-down',observed(a,a.minus ? -a.minus : 0)),el('td','',observed(a,net(a))),el('td','',fmt(a.v)),el('td','',sign(dv)+(a.sideN>0&&a.sideN<a.n?'*':'')),el('td','',cov(a)));
      frag.append(tr);
    }
    id('cl-rows').replaceChildren(frag);
    id('cl-prev').disabled=page===0;id('cl-next').disabled=top+take>=view.length;
    id('cl-page').textContent=fmt(top+1)+'–'+fmt(Math.min(top+take,view.length))+' из '+fmt(view.length)+' цен';
  }
  function downloadProfile(){
    const csv=csvOf(model,{ticker:snap.ticker,source:snap.origin});
    const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));
    const link=el('a');link.href=url;link.download=snap.ticker+'-oi-profile-'+model.mode+'.csv';document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),2000);
  }
  function open() {
    init(); if (typeof closeMenu==='function')closeMenu(); if (typeof pause==='function')pause();
    if (!dlg.open)dlg.showModal();updateSnapshot(false);
  }
  window.siClusterLab=Object.freeze({open});
})();
