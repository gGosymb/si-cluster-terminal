/* Read-only chart companion. No data requests, provider credentials or changes to the main chart. */
(() => {
  'use strict';
  const peopleColors=['#71d2ed','#a69bfc','#efbb68','#f189a1'];
  const groupLabels=['ФИЗ лонг','ФИЗ шорт','ЮР лонг','ЮР шорт'];
  // The modes below are chart views, not orders or trading signals. The adapter
  // supplies immutable-in-practice, timestamped M5 records; only the math module
  // assigns research scores. This module owns presentation, not calibration.
  const GTC = {
    gtcForce:{title:'GTC ФИЗ/ЮР', keys:['gtcFiz','gtcYur'],labels:['ΔG ФИЗ','ΔG ЮР'],colors:[peopleColors[0],peopleColors[2]],unit:'п.п.',signed:true,
      hint:'Изменение разницы между балансом контрактов и балансом числа держателей за M5.'},
    gtcAvg:{title:'Средний размер позиции',keys:['avgFizLong','avgFizShort','avgYurLong','avgYurShort'],labels:groupLabels,colors:peopleColors,unit:'контр./участник',
      hint:'Контракты / число держателей по каждой стороне. Нажмите название линии, чтобы скрыть её.'},
    gtcSize:{title:'Изменение среднего размера',keys:['sizeFizLong','sizeFizShort'],labels:groupLabels.slice(0,2),colors:peopleColors.slice(0,2),unit:'лог-%',signed:true,
      hint:'100 × ln(средний размер сейчас / средний размер 5 минут назад).'},
    gtcLargeLong:{title:'Укрупнение позиции ФИЗ (лонг)',keys:['largeFizLong'],labels:['ФИЗ лонг'],colors:[peopleColors[0]],unit:'лог-%',dots:true,side:'лонг'},
    gtcLargeShort:{title:'Укрупнение позиции ФИЗ (шорт)',keys:['largeFizShort'],labels:['ФИЗ шорт'],colors:[peopleColors[1]],unit:'лог-%',dots:true,side:'шорт'},
    gtcDivergence:{title:'Расхождение цены и позиций',keys:['divergence'],labels:['Расхождение'],colors:['#80d9b8'],unit:'индекс',signed:true,price:true,
      hint:'Знак изменения нетто-позиции ЮР при расхождении с ценой контракта; 0 означает отсутствие расхождения.'},
    gtcAnomaly:{title:'Аномалия нетто ЮР',keys:['anomaly'],labels:['Аномалия'],colors:['#ebbb79'],unit:'индекс',signed:true,si:true,price:true,
      hint:'Отклонение нетто-позиции ЮР от модели по цене, изменению ОИ и объёму. Это остаток модели, не вероятность.'},
    gtcTransition:{title:'Переходы состояний',keys:['transition'],labels:['Переход'],colors:['#c9a0ff'],unit:'индекс',signed:true,si:true,
      hint:'Разность модельных вероятностей роста и снижения на 15 мин (от −1 до +1), а не рекомендация к сделке.'}
  };
  const phase=globalThis.siGtcUiV13, phaseModes=phase?.modes||{}, phaseData=phase?.controller(), modern=k=>Object.hasOwn(phaseModes,k);
  const MODES = {
    volume: {title:'Объём', labels:['Объём'], colors:['#59c7bd'], bars:true},
    delta: {title:'Дельта объёма', labels:['Δ объёма'], colors:['#51c6ae'], bars:true},
    cvd: {title:'Накопленная дельта', labels:['CVD'], colors:['#66d0c4']},
    oi: {title:'Открытый интерес', labels:['ОИ'], colors:['#8bbcff']},
    futoi: {title:'Физлица / юрлица', labels:['Физ. лонг','Физ. шорт','Юр. лонг','Юр. шорт'],
      colors:peopleColors},
    ...GTC,...phaseModes
  };
  const quantity = n => Number.isSafeInteger(n) && n >= 0 ? n : null;
  const familyOf = ticker => /^(Si|CR|RI)[FGHJKMNQUVXZ]\d$/.exec(ticker)?.[1] ||
    (['CNYRUBF','USDRUBF'].includes(ticker) ? ticker : null);
  const knownFamily = (kind,ticker) => ['archive','moex','local'].includes(kind) && !!familyOf(ticker);
  const limitTo = (x,lo,hi) => Math.max(lo,Math.min(hi,x));
  const fmt = n => n === null ? '—' : n.toLocaleString('ru-RU');
  const positive = n => n !== null && n > 0 ? '+'+fmt(n) : fmt(n);
  const minutes = t => +t.slice(11,13)*60 + +t.slice(14,16);
  const stamp = t => typeof t === 'string' && /^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(t) ? t : null;
  const normalStep = (a,b,frame) => !!(a&&b&& (frame===1440 ?
    Date.parse(b.replace(' ','T')+':00Z')-Date.parse(a.replace(' ','T')+':00Z')===86400000 :
    a.slice(0,10)===b.slice(0,10) && minutes(b)-minutes(a)===frame));
  function barDelta(b) {
    if (!b || b.unknownVolume > 0) return null;
    const qty=quantity(b.v), buy=quantity(b.buy), sell=quantity(b.sell);
    // Unclassified lots are not assigned a direction. A reported total alone is insufficient.
    if (buy === null || sell === null || qty === null || buy+sell !== qty) return null;
    return buy-sell;
  }
  // For explicit acquisition interruptions, remember the affected bar (not every market pause).
  function tickGaps(records, frame) {
    const set=new Set();
    if (!Array.isArray(records) || !(frame>0)) return set;
    for (const r of records) {
      if (r?.gap_before!==true || typeof r.tradetime!=='string' || typeof r.tradedate!=='string') continue;
      const minute=+r.tradetime.slice(0,2)*60 + +r.tradetime.slice(3,5);
      if (Number.isFinite(minute)) set.add(r.tradedate+'/'+Math.floor(minute/frame));
    }
    return set;
  }
  // Coarse candles may hide absent M5 observations *inside* their own bucket.
  function coarseGaps(rawRows, frame) {
    const set=new Set();if(frame<=5||!Array.isArray(rawRows))return set;
    let prev=null,key0='';
    for(const row of rawRows){
      const t=stamp(row?.[0]);if(!t)continue;
      const key=t.slice(0,10)+'/'+Math.floor((minutes(t)-1)/frame);
      if(prev&&key===key0&&!normalStep(prev,t,5))set.add(key);
      prev=t;key0=key;
    }
    return set;
  }
  function project(rows, from, until, mode, opts={}) {
    const frame=opts.frame||5, start=limitTo(from|0,0,rows.length), end=limitTo(until|0,start,rows.length);
    const series=MODES[mode]; if (!series || Object.hasOwn(GTC,mode)||modern(mode)) throw Error('Неизвестный базовый индикатор.');
    let last=null, sum=0, known=0, min=Infinity, max=-Infinity, previousBar=null;
    const points=[];
    for (let i=start;i<end;i++) {
      const b=rows[i]||{}, t=stamp(b.t), p=rows[i-1], gapBefore=!!opts.gaps?.has(b.key)||b.gap_before===true;
      // FUTOI is an independent family series; a tick-collection interruption does not
      // invalidate two actually loaded adjacent published family snapshots.
      const joined=normalStep(stamp(p?.t),t,frame) && (mode==='futoi'||!gapBefore);
      const breakLine=!previousBar || !joined;
      let values;
      if (!t) values=Array(series.labels.length).fill(null);
      else if (mode==='futoi') {
        values=series.labels.map((_,j)=>{
          if (!opts.hasFamily) return null;
          const v=quantity(b.f?.[j]);
          if (!opts.change) return v;
          const prev=quantity(p?.f?.[j]);
          return !joined || v===null || prev===null ? null : v-prev;
        });
      } else if (mode==='volume') values=[quantity(b.v)];
      else if (mode==='oi') values=[quantity(b.oi)];
      else {
        const d=barDelta(b);
        if (mode==='delta') values=[d];
        else {
          // Local sum from this visible continuous piece, never a reconstructed daily total.
          // If acquisition broke inside a bar, the aggregated signed volume cannot be split.
          if (breakLine || last===null || gapBefore || t.slice(0,10)!==p?.t?.slice(0,10)) sum=0;
          const next = d===null || gapBefore ? null : sum+d;
          last=Number.isSafeInteger(next)?next:null;
          if(last!==null)sum=last;
          values=[last];
        }
      }
      if (!t && mode==='cvd') last=null;
      let any=false;
      for(const v of values) if(v!==null){min=Math.min(v,min);max=Math.max(v,max);any=true;}
      if(any)known++;
      points.push({t,values,breakLine:breakLine||(mode==='cvd'&&t?.slice(0,10)!==p?.t?.slice(0,10))});
      previousBar=b;
    }
    return {points,known,min:known?min:null,max:known?max:null};
  }
  const allKeys=def=>def.keys.map((_,j)=>j);
  const familyName=(s)=>familyOf(s.k);

  const pairNeeded=def=>def!==GTC.gtcAvg;
  const descriptive=def=>def===GTC.gtcAvg||def===GTC.gtcSize||def===GTC.gtcForce;
  const usablePair=(def,input)=>input?.exactPair===true||(descriptive(def)&&input?.observedPair===true);
  const textField=v=>typeof v==='string'?v:'';
  function gtcBase(s,src,adapter=globalThis.siGtcDataV12,mathApi=globalThis.siGtcMathV12){
    // History without a verified publication time is not a replay feed. Refuse
    // before contacting either provider; keep only the visible clock axis.
    const problem=s.replay?'В повторе GTC отключена: время доступности всех исходных данных не гарантировано.'
      :s.frame!==5?'Для GTC выберите таймфрейм 5М.':!(adapter?.project&&mathApi?.score)?'Модуль расчёта GTC не загружен.':'';
    const data=problem?[]:adapter.project(s.k,s.rows,s.a,s.z,{frame:s.frame,feed:src,replay:false});
    const base=[];
    for(let i=s.a;i<s.z;i++){
      const t=stamp(s.rows[i]?.t),item=data?.[i-s.a],match=!!(t&&item?.t===t),input=match?item.input:null;
      const scores=input?.current?mathApi.score(input):null;
      base.push({t,item:match?item:null,input,scores,problem:problem||(match?'':'Нет снимка для времени этого бара.')});
    }
    return base;
  }
  function gtcMissing(def,p,fam){
    if(p.problem)return p.problem;
    if(def.si&&fam!=='Si')return 'Модель обучена только на Si.';
    if(def.si||def.dots&&fam==='Si'){const fit=globalThis.siGtcFits?.get(p.input);if(!fit)return 'Локальная калибровка Si не загружена.';if(p.t?.slice(0,10)<=fit.cutoff)return 'Дата не позже конца обучения модели.';}
    if(!p.input?.current)return textField(p.item?.reason)||'Нет подтверждённого снимка FUTOI.';
    if(pairNeeded(def)&&!usablePair(def,p.input))return textField(p.item?.reason)||'Нет соседнего снимка M5 того же источника и сессии.';
    if(def.price&&(!Number.isFinite(p.input.priceReturnBps)||!Number.isFinite(p.input.volume)||p.input.volume<=0))return textField(p.item?.priceTiming)||'Нет подтверждённой пары цен M5 или положительного объёма.';
    return 'Недостаточно корректных позиций или числа держателей для выбранных линий.';
  }
  function gtcSeries(base,def,fam,show=allKeys(def)){
    let min=Infinity,max=-Infinity,known=0,events=0,retro=0,prev;
    const points=base.map(p=>{
      const allowed=!p.problem&&(!def.si||fam==='Si')&&(!(def.si||def.dots&&fam==='Si')||(globalThis.siGtcFits?.get(p.input)&&p.t?.slice(0,10)>globalThis.siGtcFits.get(p.input).cutoff));
      const values=def.keys.map(key=>allowed&&Number.isFinite(p.scores?.[key])?p.scores[key]:null);
      const active=show.map(j=>values[j]).filter(Number.isFinite);
      if(active.length){known++;if(p.item?.asOfClose!==true||(def.price&&p.item?.priceAsOfClose!==true))retro++;
        for(const v of active){min=Math.min(min,v);max=Math.max(max,v);if(def.dots&&v>0)events++;}}
      const pt={t:p.t,values,item:p.item,missing:active.length?'':gtcMissing(def,p,fam),basis:p.scores?.transitionBasis,
        breakLine:!prev||!normalStep(prev.t,p.t,5)||!usablePair(def,p.input)||prev.item?.sourceId!==p.item?.sourceId};
      prev=p;return pt;
    });
    return {points,min:known?min:null,max:known?max:null,known,events,retro,show};
  }
  const math=Object.freeze({project,barDelta,tickGaps,coarseGaps,knownFamily,familyOf,gtcBase,gtcSeries,gtcModes:GTC});
  if (typeof document==='undefined') { globalThis.siIndicatorsV10Math=math; return; }
  let box, selector, changeSelect, plot, canvas, marker, readout, coverage, note, badge, origin, legend, empty, live;
  let mode='volume',change=false,attached=false,raf=0,cache=null,series=null,keysIndex=null,hoverIndex=null,lastText='';
  let sourceBars=null,gapBars=null,feed=null,gaps=new Set(),geom=null,baseCache=null;
  const viewMemory=new Map(),selections=new Map();
  let viewSelect,anchorBox,anchorPrice,anchorTime,anchorStatus,anchor=null,lastTicker='',phaseBase=null;
  const phaseView=(m)=>phaseModes[m]?.views.find(v=>v.id===viewMemory.get(m))||phaseModes[m]?.views[0];
  const defFor=(m)=>modern(m)?phaseView(m):MODES[m];
  const selectionKey=(m)=>modern(m)?m+'/'+phaseView(m).id:m;
  const getSelection=(m)=>selections.get(selectionKey(m))||allKeys(defFor(m));
  function resetAnchor(ticker){
    if(lastTicker===ticker)return;
    lastTicker=ticker;anchor=null;phaseBase=null;
    if(anchorPrice){anchorPrice.value='';anchorTime.value='';anchorStatus.textContent='Уровень не задан.';}
  }
  function refresh(){cache=null;requestPaint();}
  function requestPaint(){if(!raf)raf=requestAnimationFrame(()=>{raf=0;update();});}
  const chartData=()=>{
    if(typeof bars==='undefined'||!Array.isArray(bars)) return {rows:[],a:0,z:0,k:'',frame:5,mainIndex:null};
    const a=limitTo(first|0,0,Math.min(bars.length,limit)),z=limitTo(a+(span|0),a,Math.min(bars.length,limit));
    let mainIndex=null;
    if(typeof pointer!=='undefined'&&pointer&&typeof ix==='function'&&z>a)mainIndex=limitTo(ix(pointer.x)-a,0,z-a-1);
    return {rows:bars,a,z,k:typeof contract==='string'?contract:'',frame:tf,mainIndex,replay:document.getElementById('replay')?.hidden===false};
  };
  function source(snapshot){
    if(sourceBars!==snapshot.rows){
      sourceBars=snapshot.rows;
      gapBars=null;
      feed=window.siLocalFeed?.getState?.()||null;
      if(feed?.ticker!==snapshot.k)feed=null;
    }
    if(!Object.hasOwn(GTC,mode)&&!modern(mode)&&gapBars!==snapshot.rows){
      gapBars=snapshot.rows;
      const localRows=feed?.kind==='local'?window.siLocalFeed?.qualitySnapshot?.():null;
      gaps=tickGaps(localRows?.ticker===snapshot.k?localRows.records:null,snapshot.frame);
      if(typeof raw!=='undefined')for(const k of coarseGaps(raw,snapshot.frame))gaps.add(k);
    }
    return feed;
  }
  function select(m){if(!Object.hasOwn(MODES,m))return false;mode=m;keysIndex=hoverIndex=null;if(selector)selector.value=m;refresh();return true;}
  function mount(){
    if(attached)return;
    const host=document.getElementById('v10-bottom-dock');if(!host)return;
    box=document.createElement('section');box.className='v10-ind';box.setAttribute('aria-label','Индикатор текущего графика');
    box.innerHTML='<div class="v10-ind-controls"><select aria-label="Индикатор" data-v10-ind-mode></select><select aria-label="Режим позиций" data-v10-ind-style hidden><option value="level">Размер позиций</option><option value="change">Изменение позиций</option></select><select aria-label="Показатель и единицы" data-v13-view hidden></select><span class="gtc-badge" hidden>GTC Аналитика</span><span class="v10-ind-coverage"></span></div>'+
      '<form class="v13-anchor" data-v13-anchor hidden><label>Цена <input type="text" inputmode="decimal" data-v13-price autocomplete="off" placeholder="Ваша цена" required></label><label>Начало, МСК <input type="datetime-local" data-v13-time step="60" required></label><button type="submit" data-v13-apply>Применить</button><button type="button" data-v13-clear>Сбросить</button><small role="status" data-v13-anchor-status>Уровень не задан.</small></form>'+
      '<div class="v10-ind-plot"><canvas data-v10-ind-plot tabindex="0" role="img" aria-label="График индикатора. Стрелки: выбрать бар; Home и End: границы." aria-describedby="v10-ind-readout v10-ind-note"></canvas><i hidden class="v10-ind-marker" aria-hidden="true"></i><span hidden class="v10-ind-empty"></span></div>'+
      '<div class="v10-ind-details"><div class="v10-ind-legend"></div><span id="v10-ind-readout" data-v10-ind-readout></span></div><small hidden data-v12-gtc-origin></small><small id="v10-ind-note"></small><span class="v10-ind-sr" role="status" aria-live="polite" aria-atomic="true"></span>';
    host.append(box);attached=true;
    const q=s=>box.querySelector(s);
    selector=q('[data-v10-ind-mode]');changeSelect=q('[data-v10-ind-style]');plot=q('.v10-ind-plot');canvas=q('canvas');
    marker=q('.v10-ind-marker');readout=q('[data-v10-ind-readout]');coverage=q('.v10-ind-coverage');note=q('#v10-ind-note');badge=q('.gtc-badge');
    legend=q('.v10-ind-legend');empty=q('.v10-ind-empty');live=q('.v10-ind-sr');origin=q('[data-v12-gtc-origin]');
    for(const [label,isGtc] of [['Основные индикаторы',false],['GTC Аналитика',true]]){
      const group=document.createElement('optgroup');group.label=label;
      for(const [key,def] of Object.entries(MODES))if(!modern(key)&&Object.hasOwn(GTC,key)===isGtc)group.append(new Option(def.title,key));
      selector.append(group);
    }
    for(const label of ['GTC Поток','GTC ФИЗ/ЮР','Лаборатория']){
      const defs=Object.values(phaseModes).filter(d=>d.group===label);if(!defs.length)continue;
      const group=document.createElement('optgroup');group.label=label;
      for(const def of defs)group.append(new Option(def.title,def.id));selector.append(group);
    }
    viewSelect=q('[data-v13-view]');anchorBox=q('[data-v13-anchor]');anchorPrice=q('[data-v13-price]');anchorTime=q('[data-v13-time]');anchorStatus=q('[data-v13-anchor-status]');
    viewSelect.addEventListener('change',()=>{if(!modern(mode))return;viewMemory.set(mode,viewSelect.value);refresh();});
    anchorBox.addEventListener('submit',ev=>{
      ev.preventDefault();const s=chartData();
      if(mode!=='F14'||lastTicker!==s.k||!s.k||document.getElementById('ticker')?.value!==s.k){resetAnchor(s.k);refresh();return;}
      const candidate=phase.cleanAnchor(anchorPrice.value,anchorTime.value,s.k);
      if(!candidate){anchorStatus.textContent='Введите положительную цену и время МСК. Ранее применённый уровень не изменён.';return;}
      anchor=candidate;phaseBase=null;anchorStatus.textContent='Применено: '+s.k+' · '+fmt(anchor.price)+' · '+anchor.t+' МСК';refresh();
    });
    q('[data-v13-clear]').addEventListener('click',()=>{anchor=null;phaseBase=null;anchorPrice.value='';anchorTime.value='';anchorStatus.textContent='Уровень не задан.';refresh();});
    selector.value=mode;
    selector.addEventListener('change',()=>select(selector.value));
    changeSelect.addEventListener('change',()=>{change=changeSelect.value==='change';refresh();});
    legend.addEventListener('click',ev=>{
      const b=ev.target.closest('button[data-gtc-line]');if(!b||(!Object.hasOwn(GTC,mode)&&!modern(mode)))return;
      const j=+b.dataset.gtcLine,show=new Set(getSelection(mode));
      if(show.has(j)&&show.size===1){live.textContent='Оставьте хотя бы одну видимую линию.';return;}
      if(show.has(j))show.delete(j);else show.add(j);
      selections.set(selectionKey(mode),[...show].sort((a,b)=>a-b));cache=null;update();
      legend.querySelector('button[data-gtc-line="'+j+'"]')?.focus({preventScroll:true});
    });
    canvas.addEventListener('pointermove',ev=>{
      if(!geom||!series?.points.length)return;
      const x=ev.clientX-canvas.getBoundingClientRect().left;
      keysIndex=null;
      hoverIndex= x<geom.left || x>geom.right ? null : limitTo(Math.floor((x-geom.left)/(geom.right-geom.left)*series.points.length),0,series.points.length-1);
      requestPaint();
    });
    canvas.addEventListener('pointerleave',()=>{hoverIndex=null;requestPaint();});
    canvas.addEventListener('blur',()=>{keysIndex=null;requestPaint();});
    canvas.addEventListener('keydown',e=>{
      const n=series?.points.length;if(!n||!['ArrowLeft','ArrowRight','Home','End','Escape'].includes(e.key))return;
      e.preventDefault();e.stopPropagation();
      let i=keysIndex??hoverIndex??n-1;
      keysIndex=e.key==='Home'?0:e.key==='End'?n-1:e.key==='Escape'?null:limitTo(i+(e.key==='ArrowRight'?1:-1),0,n-1);
      hoverIndex=null;update();live.textContent=readout.textContent;
    });
    new ResizeObserver(requestPaint).observe(plot);
    window.addEventListener('resize',requestPaint);
    window.addEventListener('si-feed-changed',()=>{sourceBars=null;baseCache=phaseBase=null;phaseData?.clearSource();resetAnchor(chartData().k);refresh();});
    document.getElementById('ticker')?.addEventListener('change',()=>{ // Clear even if the dock is collapsed during a round trip.
      if(document.getElementById('ticker').value!==lastTicker){resetAnchor('');phaseData?.clearSource();refresh();}
    });
    window.addEventListener('si-v13-flow-ready',ev=>{if(ev.detail?.ticker!==chartData().k)return;phaseData?.invalidate('flow');phaseBase=null;refresh();});
    window.addEventListener('si-v11-futoi-changed',ev=>{
      if(ev.detail?.ticker&&cache?.k&&ev.detail.ticker!==cache.k)return;
      baseCache=phaseBase=null;phaseData?.invalidate('positions');refresh();
    });
    window.addEventListener('si-v10-workspace-ready',refresh);
    // Every native draw, including pan, zoom and replay, updates #stamp. Coalesce redraws;
    // a pointer-only change just moves the marker, never recomputes the underlying values.
    const stampNode=document.getElementById('stamp');
    if(stampNode)new MutationObserver(()=>{if(typeof contract==='string')resetAnchor(contract);requestPaint();}).observe(stampNode,{childList:true,subtree:true,characterData:true});
    const replayNode=document.getElementById('replay');
    if(replayNode)new MutationObserver(()=>{baseCache=phaseBase=null;refresh();}).observe(replayNode,{attributes:true,attributeFilter:['hidden']});
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();});
    refresh();
  }
  function geometry(w,h){
    const chart=document.getElementById('chart'), rect=chart?.getBoundingClientRect(), own=canvas.getBoundingClientRect();
    let left=3,right=Math.max(15,w-61);
    if(rect?.width>80 && rect.height>0){
      const offset=rect.left-own.left,axis=rect.width<650?55:74;
      // Use physical candle centres when both panes occupy the same workspace column.
      if(Math.abs(offset)<18 && Math.abs(rect.right-own.right)<18){left=limitTo(offset,0,18);right=limitTo(offset+rect.width-axis,left+12,w-29);}
    }
    return {left,right,top:8,bottom:Math.max(14,h-19),w,h};
  }
  function noteText(s,source){
    const local=source?.kind==='local', name=source?.label||'Источник графика';
    const prefix=local?'Наблюдаемый фрагмент. ':'';
    if(modern(mode))return phaseModes[mode].hint;
    const def=GTC[mode];
    if(def){
      const fam=familyName(s),generic='FUTOI'+(fam?' '+fam:'')+' по всему семейству, не по цене и не по отдельному участнику.';
      const rule=def.dots?'Точка: число контрактов выросло, число держателей не выросло. '+
        (fam==='Si'?'Для Si: нужны локальные пороги; единица — натуральный логарифм.':'Для других семейств: без обученного порога Si.')+
        ' 0 = нет события; — = нет данных.':def.hint;
      return rule+' '+generic+(def.si?' Модель только для Si после выбранной даты обучения.':'');
    }
    if(mode==='futoi'){
      const fam=familyOf(s.k);
      return 'FUTOI'+(fam?' '+fam:'')+' · все серии семейства, не позиции выбранного контракта. '+(change?'Δ между соседними снимками; через разрыв не считается.':'Только снимки на времени бара; без переноса через пропуски.');
    }
    if(mode==='cvd')return prefix+'Сумма дельт от левого края. После пропуска, смены дня или неизвестной стороны отсчёт начинается заново.';
    if(mode==='delta')return prefix+'Покупки минус продажи, в контрактах. При неизвестной стороне бар не рассчитан.';
    if(mode==='oi')return local?'Последнее наблюдение ОИ в баре; отсутствие значения не заменяется нулём.':'ОИ выбранного контракта на последнем наблюдении бара.';
    return prefix+'Объём в контрактах по загруженным барам · '+name+'.';
  }
  function appearance(s,src){
    const v13=modern(mode),def=defFor(mode),research=Object.hasOwn(GTC,mode)||v13,n=series.points.length;
    viewSelect.hidden=!v13||phaseModes[mode].views.length<2;anchorBox.hidden=mode!=='F14';
    if(v13){
      if(viewSelect.dataset.mode!==mode){viewSelect.replaceChildren(...phaseModes[mode].views.map(v=>new Option(v.title+(v.states?'':' · '+v.unit),v.id)));viewSelect.dataset.mode=mode;}
      viewSelect.value=def.id;
    }
    badge.textContent=v13?phaseModes[mode].group:'GTC Аналитика';
    changeSelect.hidden=mode!=='futoi';changeSelect.value=change?'change':'level';
    origin.hidden=badge.hidden=!research;
    coverage.textContent=(s.k?s.k+' · ':'')+series.known+' / '+n+' бар.'+(def.dots?' · меток: '+series.events:def.states?' · ненейтральных: '+series.events:'')+
      (research&&series.retro>0?' · ретроспектива: '+series.retro:'');
    coverage.title='Бары хотя бы с одним видимым значением / бары видимого диапазона'+(research?' · Ретроспектива: не все исходные данные подтверждены на момент закрытия бара.':'');
    note.textContent=noteText(s,src);
    legend.replaceChildren();
    if(mode==='futoi')def.labels.forEach((v,j)=>{const a=document.createElement('span');a.textContent=v;a.style.setProperty('--swatch',def.colors[j]);a.className=j%2?'v10-ind-short':'';legend.append(a);});
    if(research){
      def.labels.forEach((label,j)=>{
        const toggle=def.labels.length>1,el=document.createElement(toggle?'button':'span'),visible=series.show.includes(j);
        el.textContent=label;el.style.setProperty('--swatch',def.colors[j]);el.className=def.dots?'gtc-dot':'';
        const count=series.points.reduce((acc,p)=>acc+Number(p.values[j]!==null),0);
        el.title=label+': '+count+' / '+n+' бар. с данными'+(toggle?'; нажмите, чтобы переключить линию.':'');
        if(toggle){el.type='button';el.dataset.gtcLine=String(j);el.setAttribute('aria-pressed',String(visible));}
        legend.append(el);
      });
      const u=document.createElement('small');u.className='gtc-unit';u.textContent=def.states?'метки состояний':def.unit;legend.append(u);
    }
    empty.hidden=series.known>0;
    empty.textContent=!n?'Нет загруженных баров':research?(series.points.at(-1)?.missing||'Нет значений GTC за видимый период'):mode==='futoi'?'Нет опубликованных снимков Ф/Ю за видимый период':'Нет значений за видимый период';
    canvas.setAttribute('aria-label',(v13?phaseModes[mode].title+' · '+def.title:def.title)+'. Видимый период основного графика. Стрелки: предыдущий и следующий бар; Home и End: границы.');
  }
  const compact=new Intl.NumberFormat('ru-RU',{notation:'compact',maximumFractionDigits:2});
  const scoreNum=new Intl.NumberFormat('ru-RU',{maximumSignificantDigits:5});
  const scoreText=(v,signed)=>v===null?'—':(signed&&v>0?'+':'')+scoreNum.format(v===0?0:v);
  function paintChart(){
    const {w,h,left,right,top,bottom}=geom,ctx=canvas.getContext('2d');
    const ratio=Math.min(3,devicePixelRatio||1);
    canvas.width=Math.round(w*ratio);canvas.height=Math.round(h*ratio);ctx.setTransform(ratio,0,0,ratio,0,0);
    ctx.clearRect(0,0,w,h);ctx.font='10px system-ui, sans-serif';ctx.textBaseline='middle';
    const arr=series.points,n=arr.length;if(!n || w<64||h<32)return;
    const dx=(right-left)/n,center=i=>left+(i+.5)*dx;
    const slot=(p,i)=>{const t=p.t;return !t?'—':sameday&&tfValue<1440?t.slice(11,16):t.slice(8,10)+'.'+t.slice(5,7)+(i>0&&i<n-1&&tfValue<1440?' '+t.slice(11,16):'');};
    const sameday=arr[0].t?.slice(0,10)===arr.at(-1).t?.slice(0,10),tfValue=cache.frame;
    const tc='#9baac0',grid='#2d3949';
    ctx.fillStyle=tc;ctx.textAlign='left';ctx.fillText(slot(arr[0],0),left+2,h-7);
    if(n>1&&right-left>100){ctx.textAlign='right';ctx.fillText(slot(arr.at(-1),n-1),right-2,h-7);}
    if(series.known===0)return;
    const def=defFor(mode),includeZero=!!def.states||def.bars||def.dots||def.signed||mode==='cvd'||(mode==='futoi'&&change);
    let lo=includeZero?Math.min(series.min,0):series.min,hi=includeZero?Math.max(series.max,0):series.max;
    if(def.states){lo=Math.min(...def.states.map(s=>s[1]));hi=Math.max(...def.states.map(s=>s[1]));}
    if(hi===lo){
      if(includeZero&&hi===0){hi=1;if(mode!=='volume')lo=-1;}
      else {const pad=Math.max(1,Math.ceil(Math.abs(lo)*.004));lo=Math.max(0,lo-pad);hi+=pad;}
    }
    const y=v=>bottom-(v-lo)/(hi-lo)*(bottom-top);
    const axisFmt=v=>{if(def.keys)return scoreText(v,false);const f=compact.format(v);return Math.abs(v)<10000 || compact.format(lo)===compact.format(hi)?fmt(v):f;};
    ctx.lineWidth=1;ctx.textAlign='left';
    const gridAt=(v,show)=>{const yy=y(v);ctx.strokeStyle=grid;ctx.beginPath();ctx.moveTo(left,yy+.5);ctx.lineTo(right,yy+.5);ctx.stroke();if(show){ctx.fillStyle=tc;ctx.fillText(axisFmt(v),right+4,yy,Math.max(14,w-right-5));}};
    if(def.states){
      def.states.forEach(([,v,label])=>{gridAt(v,false);ctx.fillStyle=tc;ctx.fillText(label,right+4,y(v),Math.max(14,w-right-5));});
    }else{gridAt(lo,true);if(hi!==lo)gridAt(hi,true);if(lo<0&&hi>0)gridAt(0,Math.min(bottom-y(0),y(0)-top)>12);}
    ctx.save();ctx.beginPath();ctx.rect(left,top-2,right-left,bottom-top+4);ctx.clip();
    if(def.states){
      // Categorical lanes: one discrete dot, no invented intermediate state.
      for(const j of series.show){
        const off=series.show.length>1?(series.show.indexOf(j)-(series.show.length-1)/2)*Math.min(3,dx/series.show.length):0;
        arr.forEach((p,i)=>{const v=p.values[j];if(v===null)return;
          const radius=Math.min(3.2,Math.max(1.35,dx*.23));ctx.fillStyle=v===0?'#8896a7':def.colors[j];
          ctx.beginPath();ctx.arc(center(i)+off,y(v),radius,0,Math.PI*2);ctx.fill();});
      }
    }else if(def.dots){
      // Zero is a valid observation, but not an event. Light ticks on the
      // zero baseline show measured quiet bars; absent bars remain empty.
      ctx.fillStyle='#738397';
      arr.forEach((p,i)=>{if(p.values[0]===0)ctx.fillRect(center(i)-.6,y(0)-.7,1.2,1.4);});
      ctx.fillStyle=def.colors[0];
      const radius=limitTo(dx*.32,1.75,4);ctx.beginPath();
      arr.forEach((p,i)=>{const v=p.values[0];if(!(v>0))return;const x=center(i),yy=y(v);ctx.moveTo(x+radius,yy);ctx.arc(x,yy,radius,0,Math.PI*2);});ctx.fill();
    }else if(def.bars){
      // For dense views, retain both positive and negative extrema in a screen column.
      const bins=new Map(),bw=Math.max(1,Math.min(20,.76*dx));
      for(let i=0;i<n;i++){const v=arr[i].values[0];if(v===null)continue;const x=dx<1?Math.floor(center(i)):center(i);const b=bins.get(x);if(!b)bins.set(x,[v,v]);else{b[0]=Math.min(b[0],v);b[1]=Math.max(b[1],v);}}
      const bar=(x,v)=>{ctx.fillStyle=v<0?'#ec8991':def.colors[0];ctx.fillRect(x-bw/2,Math.min(y(v),y(0)),bw,Math.max(1,Math.abs(y(v)-y(0))));};
      for(const [x,[a,b]] of bins){bar(x,a);if(b!==a)bar(x,b);}
    } else {
      def.labels.forEach((_,j)=>{
        if(def.keys&&!series.show.includes(j))return;
        ctx.strokeStyle=ctx.fillStyle=def.colors[j];ctx.lineWidth=1.5;ctx.setLineDash(mode==='futoi'&&j%2?[4,2]:[]);ctx.beginPath();
        let prev=false,run=0,xx=0,yy=0;
        const finish=()=>{if(run===1)ctx.fillRect(xx-1.3,yy-1.3,2.6,2.6);run=0;prev=false;};
        arr.forEach((p,i)=>{const v=p.values[j];if(v===null||p.breakLine)finish();if(v===null)return;
          xx=center(i);yy=y(v);if(prev)ctx.lineTo(xx,yy);else ctx.moveTo(xx,yy);run++;prev=true;});
        finish();ctx.stroke();
      });
    }
    ctx.restore();
  }
  function update(){
    if(!attached||document.hidden)return;
    const w=plot.clientWidth,h=plot.clientHeight;if(!w||!h)return;
    const s=chartData(),v13=modern(mode),research=Object.hasOwn(GTC,mode)||v13,src=research&&s.replay?null:source(s),ratio=Math.min(3,devicePixelRatio||1),widthChanged=!geom||geom.w!==w||geom.h!==h;
    resetAnchor(s.k);
    const next=geometry(w,h),layoutChanged=widthChanged||next.left!==geom.left||next.right!==geom.right;
    if(!cache||cache.rows!==s.rows||cache.a!==s.a||cache.z!==s.z||cache.frame!==s.frame||cache.mode!==mode||cache.change!==change||cache.k!==s.k||cache.replay!==s.replay){
      cache={...s,mode,change,ratio};geom=next;
      if(v13){
        const core=mode==='F14'||mode==='G02'?mode:mode[0];
        if(!phaseBase||phaseBase.src!==src||phaseBase.core!==core||phaseBase.anchor!==anchor||['rows','a','z','k','frame','replay'].some(key=>phaseBase[key]!==s[key])){
          phaseBase={...s,src,core,anchor,base:phaseData.base(s,src,mode,anchor)};
        }
        series=phase.series(phaseBase.base,mode,defFor(mode),getSelection(mode),anchor);
      }else if(research){
        if(!baseCache||baseCache.src!==src||['rows','a','z','k','frame','replay'].some(key=>baseCache[key]!==s[key])){
          baseCache={...s,src,base:gtcBase(s,src)};
        }
        series=gtcSeries(baseCache.base,GTC[mode],familyName(s),getSelection(mode));
      }else series=project(s.rows,s.a,s.z,mode,{frame:s.frame,hasFamily:knownFamily(src?.kind,s.k),change,gaps});
      keysIndex=hoverIndex=null;appearance(s,src);paintChart();
    }else if(layoutChanged||cache.ratio!==ratio){cache.ratio=ratio;geom=next;paintChart();}
    const n=series.points.length,explicit=keysIndex??hoverIndex??s.mainIndex,i=explicit===null?n-1:limitTo(explicit,0,n-1),p=series.points[i];
    const def=defFor(mode),show=mode==='cvd'||mode==='delta'||mode==='futoi'&&change?positive:fmt;
    const value=(j)=>def.labels[j]+' '+(def.states?p.names?.[j]||'—':research?scoreText(p.values[j],def.signed):show(p.values[j]));
    const txt=p?(p.t??'—')+' МСК · '+(research?series.show:p.values.map((_,j)=>j)).map(value).join('  ·  ')+(research&&!def.states?' '+def.unit:''):'Нет бара';
    if(txt!==lastText){readout.textContent=txt;lastText=txt;}
    if(v13){
      const ctx=p?.origin||'Нет бара для выбранного инструмента.';if(origin.textContent!==ctx)origin.textContent=ctx;
      const title=p?.title||'';if(origin.title!==title)origin.title=title;
    }else if(research){
      const item=p?.item, timing=textField(item?.timing),price=def.price?textField(item?.priceTiming):'';
      const basis=mode==='gtcTransition'?({pair:'Модель: переход пары состояний.',state:'Модель: резерв по текущему состоянию.',unsupported:'Нет опоры для состояния; модель нейтральна.'}[p?.basis]||''):'';
      const msg=[textField(item?.source),timing,price&&price!==timing?price:'',basis,p?.missing].filter((v,j,a)=>v&&a.indexOf(v)===j).join(' · ');
      if(msg!==origin.textContent)origin.textContent=msg;
      const ts=[item?.publishedAt?'Публикация FUTOI: '+item.publishedAt:'',def.price&&item?.pricePublishedAt?'Публикация цены: '+item.pricePublishedAt:''].filter(Boolean).join(' · ');
      if(origin.title!==ts)origin.title=ts;
    }
    marker.hidden=explicit===null||!n;if(!marker.hidden)marker.style.left=(geom.left+(i+.5)*(geom.right-geom.left)/n)+'px';
  }
  window.siIndicatorsV10=Object.freeze({select,refresh:()=>{baseCache=phaseBase=null;sourceBars=null;phaseData?.clearSource();refresh();}});
  (window.siUpgradeActions||={}).gtcAnalytics=()=>{
    select(Object.hasOwn(GTC,mode)?mode:'gtcForce');window.siWorkspaceV10?.open('bottom');selector?.focus({preventScroll:true});
  };
  for(const [name,id] of [['gtcFlowV13','F01'],['gtcPositionV13','G01'],['gtcLabV13','F14']]){
    if(phaseModes[id])window.siUpgradeActions[name]=()=>{select(id);window.siWorkspaceV10?.open('bottom');selector?.focus({preventScroll:true});};
  }
  mount();window.addEventListener('si-v10-workspace-ready',mount);
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount,{once:true});
})();
