/* Ephemeral M5 cluster-selection overlay. Only first/span (the chart viewport)
 * are written. Order entry, storage, market feeds, indicators, tools and the
 * user's persistent chart annotations are deliberately not referenced. */
(() => {
  'use strict';
  const fail = reason => ({ok:false, reason});
  const validPrice = n => Number.isFinite(n) && n > 0;
  const bound = (x, a, b) => Math.min(Math.max(x, a), b);

  const dayShift=(day,n)=>{
    const ms=Date.parse(day+'T00:00:00Z');
    if(!Number.isFinite(ms)||new Date(ms).toISOString().slice(0,10)!==day)return '';
    return new Date(ms+n*86400000).toISOString().slice(0,10);
  };
  // The legacy chart labels the close after 23:55 as DAY 24:00, while
  // search uses NEXT-DAY 00:00. They are the same single MSK boundary.
  const canonical=s=>{
    if(typeof s!=='string')return '';
    if(!s.endsWith(' 24:00'))return s;
    const day=dayShift(s.slice(0,10),1);return day?day+' 00:00':'';
  };
  function normalize(row) {
    if (!row || typeof row.ticker !== 'string' || !row.ticker || typeof row.source !== 'string' || !row.source ||
        typeof row.closeTime !== 'string' || !/^\d{4}-\d\d-\d\d (?:[01]\d|2[0-3]):[0-5][05]$|^\d{4}-\d\d-\d\d 24:00$/.test(row.closeTime) ||
        !dayShift(row.closeTime.slice(0,10),0) || !validPrice(row.price)) return null;
    const end = row.priceEnd ?? row.price, anchor = row.anchorPrice ?? (end === row.price ? row.price : null);
    if (!validPrice(end) || end < row.price || !validPrice(anchor) || anchor < row.price ||
        (end === row.price ? anchor !== row.price : anchor >= end)) return null;
    return {ticker:row.ticker, source:row.source, closeTime:canonical(row.closeTime), price:row.price, priceEnd:end, anchorPrice:anchor};
  }
  // Restrict even the binary search to the visible replay prefix. Never snap to
  // a neighbouring bar or disclose whether the requested bar exists later.
  function findClose(rows, edge, stamp) {
    if (!Number.isInteger(edge) || edge <= 0 || !Array.isArray(rows) || edge > rows.length) return -1;
    stamp=canonical(stamp); if(!stamp)return -1; let a=0, b=edge;
    while(a < b) { const i = a + Math.floor((b-a)/2); if(canonical(rows[i]?.t) < stamp) a = i+1; else b=i; }
    return a < edge && canonical(rows[a]?.t) === stamp && (a+1 === edge || canonical(rows[a+1]?.t) !== stamp) ? a : -1;
  }
  function locate(row, state) {
    if (!row) return fail('Некорректное время или цена кластера. Обновите результаты поиска.');
    if (!state || state.ticker !== row.ticker || state.tapeTicker !== row.ticker || state.origin?.ticker !== row.ticker ||
        state.origin.label !== row.source || !state.tape?.length)
      return fail('На графике другой инструмент или другая лента. Повторите поиск по открытой ленте.');
    if (state.tf !== 5) return fail('Для точной метки выберите 5М на основном графике и повторите поиск.');
    const i = findClose(state.bars, state.limit, row.closeTime);
    if (i < 0) return fail('Этой пятиминутки нет в доступном диапазоне графика или повтора.');
    const b = state.bars[i], p = row.anchorPrice, midnight=row.closeTime.endsWith(' 00:00');
    const key=midnight ? dayShift(row.closeTime.slice(0,10),-1)+'/287' : b.key;
    const cell = state.levels?.get(key)?.get(p);
    if (!(Number.isFinite(b.l) && Number.isFinite(b.h) && b.l <= p && p <= b.h && cell?.n > 0))
      return fail('В этой пятиминутке на указанной цене не подтверждена сделка. График не изменён.');
    return {ok:true, index:i};
  }
  function viewport(index, count, previousSpan, w) {
    const n = Math.min(count, Math.max(1, previousSpan|0), Math.max(8, Math.floor(w/23)));
    return {span:n, first:bound(index - Math.floor(n/2), 0, count-n)};
  }
  if (typeof document === 'undefined') {
    globalThis.siClusterMarksMathV11 = Object.freeze({normalize,findClose,locate,viewport});return;
  }
  const doc = document, by = k=>doc.getElementById(k), chart = by('chart');
  if (!chart || window.siClusterMarksV11) return;
  let active=null, layer=null, point=null, chip=null, label=null, remove=null, raf=0;
  const num=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:9});
  function state(){
    if (typeof bars==='undefined' || typeof ticks==='undefined' || typeof tapeIndex==='undefined') return null;
    const feed=window.siLocalFeed?.qualitySnapshot?.();
    const candleSource=feed?.ticker===contract?'local:'+feed.label:(typeof online!=='undefined'&&online?'moex':'archive');
    return {ticker:contract,tapeTicker,origin:window.siTapeOrigin?.read?.(),tf,limit,bars,tape:ticks,levels:tapeIndex,candleSource};
  }
  function clear(){
    active=null;
    if(raf) {cancelAnimationFrame(raf);raf=0;}
    if(layer) layer.hidden=true;
    if(point) point.hidden=true;
    if(label){label.textContent='';label.removeAttribute('title');}
  }
  function mount(){
    if(layer)return;
    const el=(tag,k)=>{const a=doc.createElement(tag);a.id=k;return a;};
    layer=el('div','v11-search-marker');layer.hidden=true;layer.setAttribute('role','group');layer.setAttribute('aria-label','Временная метка поиска');
    point=el('div','v11-search-marker-point');point.hidden=true;point.setAttribute('aria-hidden','true');
    chip=el('div','v11-search-marker-chip');
    label=el('button','v11-search-marker-label');label.type='button';label.onclick=()=>{if(active){paint();if(active)focus(active.row);}};
    remove=el('button','v11-search-marker-clear');remove.type='button';remove.textContent='×';remove.title='Убрать метку поиска';remove.setAttribute('aria-label',remove.title);remove.onclick=()=>{clear();chart.focus({preventScroll:true});};
    chip.append(label,remove);layer.append(point,chip);chart.parentElement.append(layer);
  }
  function isChartOpen(){
    return !doc.body.classList.contains('other') && chart.clientWidth>70 && chart.clientHeight>=75;
  }
  function geoReady(){
    return isChartOpen() && Number.isFinite(X) && Number.isFinite(Y) && X>1 && Y>1 &&
      W===chart.clientWidth && H===chart.clientHeight && typeof px==='function' && typeof py==='function';
  }
  function paint(){
    if(!active)return;
    const s=state(), row=active.row;
    if(s?.tape!==active.tape||s.candleSource!==active.candleSource){clear();return;}
    const r=locate(row,s);
    if(!r.ok){clear();return;}
    active.index=r.index;
    if(!geoReady()) {active.visible=false;layer.hidden=true;return;}
    const x=px(r.index), y=py(row.anchorPrice);
    const visible=r.index>=first&&r.index<first+span&&Number.isFinite(x)&&Number.isFinite(y)&&x>=0&&x<X&&y>=0&&y<Y;
    active.visible=visible;
    layer.style.left=chart.offsetLeft+'px';layer.style.top=chart.offsetTop+'px';
    layer.style.width=X+'px';layer.style.height=Y+'px';layer.hidden=false;
    point.hidden=!visible;
    if(visible){point.style.left=x+'px';point.style.top=y+'px';}
    const brief=(visible?'':'Вне окна · ')+row.closeTime.slice(11)+' · '+num.format(row.anchorPrice);
    if(label.textContent!==brief) label.textContent=brief;
    label.title='Вернуться к кластеру: '+row.ticker+' · '+row.closeTime+' МСК · сделка по '+num.format(row.anchorPrice)+
      (row.priceEnd!==row.price?' · диапазон ['+num.format(row.price)+'; '+num.format(row.priceEnd)+')':'');
    // Keep the label within the actual price pane, including very small phones.
    chip.style.maxWidth=Math.max(1,X-6)+'px';
    const cw=chip.offsetWidth,ch=chip.offsetHeight;
    const left=visible?(x+11+cw<=X?x+11:x-11-cw):X-cw-4;
    const top=visible?(y-8-ch>=1?y-8-ch:y+8):Math.min(54,Y-ch-3);
    chip.style.left=bound(left,2,Math.max(2,X-cw-2))+'px';chip.style.top=bound(top,2,Math.max(2,Y-ch-2))+'px';
  }
  function queue(){if(active&&!raf)raf=requestAnimationFrame(()=>{raf=0;paint();});}
  function focus(input) {
    const row=normalize(input),s=state(),r=locate(row,s);
    if(!r.ok)return r;
    if(!isChartOpen())return fail('Откройте основной график Cluster и выберите результат ещё раз.');
    // A dock or handset rotation can change the CSS box before the native
    // resize observer fires. Recompute the native mapping before the jump.
    if(!geoReady() && typeof resize==='function') resize();
    if(!geoReady())return fail('Ценовой график ещё не готов. Дождитесь отрисовки и повторите переход.');
    const v=viewport(r.index,s.limit,span,X),previous={first,span};
    first=v.first;span=v.span;draw();
    const x=px(r.index),y=py(row.anchorPrice);
    if(!Number.isFinite(x)||!Number.isFinite(y)||x<0||x>=X||y<0||y>=Y){
      first=previous.first;span=previous.span;draw();return fail('Цена недоступна на текущей шкале. Метка не поставлена.');
    }
    mount();active={row,tape:s.tape,candleSource:s.candleSource,index:r.index,visible:false};paint();
    return active?.visible?{ok:true}:fail('График изменился. Повторите поиск.');
  }
  const stamp=by('stamp');
  if(stamp)new MutationObserver(()=>{if(active)paint();}).observe(stamp,{childList:true,subtree:true,characterData:true});
  // Source updates, replay seeks and real resize must re-validate before a
  // marker is exposed; while panning it is merely hidden outside the viewport.
  window.addEventListener('si-feed-changed',()=>{if(active)paint();});
  const replayBox=by('replay');if(replayBox)new MutationObserver(queue).observe(replayBox,{attributes:true,attributeFilter:['hidden']});
  by('page')?.addEventListener('change',queue);window.addEventListener('si-v10-workspace-change',queue);
  window.addEventListener('resize',queue);if(typeof ResizeObserver==='function')new ResizeObserver(queue).observe(chart);
  window.addEventListener('pagehide',clear);
  // Reread on demand in the same event turn (before mutation observers fire).
  function getState(){if(active)paint();return active?{...active.row,index:active.index,visible:active.visible}:null;}
  window.siClusterMarksV11=Object.freeze({focus,clear,getState});
})();
