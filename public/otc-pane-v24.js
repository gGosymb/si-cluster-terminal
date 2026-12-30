/* Independent OTC-volume pane. It never infers OTC from a trade/volume discrepancy.
   Local explicit CSV only; an imported zero is distinct from an absent observation. */
(() => {
  'use strict';
  const MAX_ROWS=200000,MAX_BYTES=8*1024*1024;
  const integer=x=>Number.isSafeInteger(x)&&x>=0;
  const dateOK=d=>typeof d==='string'&&/^\d{4}-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d+'T00:00:00Z'))&&new Date(d+'T00:00:00Z').toISOString().slice(0,10)===d;
  function minutes(t) {
    if(typeof t!=='string'||!/^\d\d:\d\d$/.test(t))return null;
    const h=Number(t.slice(0,2)),m=Number(t.slice(3,5));
    return h<=24&&m<60&&m%5===0&&(h!==24||m===0)?h*60+m:null;
  }
  const validFrame=tf=>Number.isInteger(tf)&&tf>=5&&tf<=1440&&tf%5===0&&1440%tf===0;
  function key(d,t,tf) {
    const m=minutes(t);
    return dateOK(d)&&m!==null&&validFrame(tf)?d+'/'+Math.floor((m-1)/tf):null;
  }
  function parseCSV(text) {
    if(typeof text!=='string'||text.length>MAX_BYTES)throw Error('Файл превышает лимит 8 МБ.');
    const result=[],times=new Set(),lines=text.replace(/^\uFEFF/,'').split(/\r?\n/);
    const header=/^(?:date|дата);(?:time|время);(?:volume|объ[её]м)$/i;
    let first=true;
    for(let i=0;i<lines.length;i++){
      const line=lines[i].trim();if(!line)continue;
      if(first&&header.test(line)){first=false;continue;}first=false;
      const fields=line.split(';').map(s=>s.trim()),[d,t,v]=fields;
      if(fields.length!==3||!key(d,t,5)||!(/^\d+$/.test(v)&&integer(Number(v))))throw Error('Строка '+(i+1)+': нужны дата, конец М5 и целый неотрицательный объём.');
      const stamp=d+' '+t;if(times.has(stamp))throw Error('Строка '+(i+1)+': повтор времени М5. Не складываем повторные снимки.');
      times.add(stamp);result.push([d,t,Number(v)]);
      if(result.length>MAX_ROWS)throw Error('Не более '+MAX_ROWS+' строк OTC за импорт.');
    }
    if(!result.length)throw Error('Нет строк OTC для импорта.');
    return result.sort((a,b)=>(a[0]+' '+a[1]).localeCompare(b[0]+' '+b[1]));
  }
  function indexRows(rows,tf) {
    const map=new Map(),seen=new Set();
    if(!validFrame(tf))return map;
    for(const r of rows||[]){
      const [d,t,n]=r||[],k=key(d,t,tf),stamp=d+' '+t;
      if(!k||!integer(n))continue;
      let slot=map.get(k);
      if(!slot){slot={entries:[],invalid:false};map.set(k,slot);}
      if(seen.has(stamp)){slot.invalid=true;continue;}
      seen.add(stamp);slot.entries.push({stamp,n});
    }
    for(const slot of map.values())slot.entries.sort((a,b)=>a.stamp.localeCompare(b.stamp));
    return map;
  }
  // Aggregate only explicit M5 values no later than the visible price bar's own
  // closing time. A partial TF bucket is a known fragment, never a full amount.
  function frame(index,bars,tf,first,span,limit) {
    const from=Math.min(bars.length,Math.max(0,Math.floor(first)||0)),
      slots=Math.max(0,Math.floor(span)||0),
      until=Math.max(from,Math.min(bars.length,from+slots,Math.max(0,Math.floor(limit)||0)));
    const points=[];
    for(let i=from;i<until;i++){
      const t=bars[i]?.t,k=typeof t==='string'?key(t.slice(0,10),t.slice(11),tf):null,
        expected=k&&k.endsWith('/-1')?1:validFrame(tf)?tf/5:null;
      const slot=k?index.get(k):null;
      const visible=slot&&!slot.invalid?slot.entries.filter(e=>e.stamp<=t):[];
      let value=visible.length?visible.reduce((sum,e)=>sum+e.n,0):null;
      if(!integer(value))value=null;
      const count=value===null?0:visible.length,complete=value!==null&&expected!==null&&count===expected;
      points.push({i,t,value,count,expected,complete,fragment:value!==null&&!complete});
    }
    return {from,slots,points,known:points.filter(p=>p.value!==null).length,partial:points.filter(p=>p.fragment).length};
  }
  const math=Object.freeze({parseCSV,indexRows,frame,key,minutes});
  if(typeof module!=='undefined'&&module.exports&&typeof document==='undefined'){module.exports=math;return;}
  if(typeof document==='undefined'||globalThis.siOtcPaneV24)return;
  const main=document.getElementById('chart')?.closest('main');
  if(!main||typeof draw!=='function'||typeof otcMenu!=='function'||typeof tabMode!=='function')return;
  const d=document,el=(tag,id)=>{const a=d.createElement(tag);if(id)a.id=id;return a;};
  const panel=el('section','si-otc-block-v24'),split=el('div','si-otc-split-v24'),head=el('div','si-otc-head-v24'),
    toggle=el('button','si-otc-toggle-v24'),status=el('span','si-otc-status-v24'),
    add=el('button','si-otc-import-v24'),clear=el('button','si-otc-clear-v24'),
    body=el('div','si-otc-body-v24'),canvas=el('canvas','si-otc-canvas-v24'),detail=el('output','si-otc-detail-v24');
  panel.setAttribute('aria-label','Отдельное окно объёма OTC');
  split.setAttribute('role','separator');split.setAttribute('aria-orientation','horizontal');split.setAttribute('aria-label','Изменить высоту блока OTC');
  split.title='Потяните вверх/вниз, чтобы изменить высоту блока OTC';split.tabIndex=0;
  toggle.type=add.type=clear.type='button';toggle.setAttribute('aria-controls',body.id);add.textContent='CSV';add.title='Загрузить свой CSV OTC для текущего контракта';
  clear.textContent='Убрать';clear.title='Убрать только данные OTC из памяти, не удаляя файл';status.setAttribute('aria-live','polite');
  canvas.setAttribute('aria-label','Подтверждённые локальным CSV объёмы OTC по времени; пропуски не нули');
  detail.hidden=true;head.append(toggle,status,add,clear);body.append(canvas,detail);panel.append(split,head,body);main.after(panel);
  const css=el('style');css.textContent=
    '#si-otc-block-v24{min-width:0;min-height:0;flex:none;display:flex;flex-direction:column;background:#151c27;border-top:1px solid #405068;color:#c7d4e4;font:12px system-ui,sans-serif;overflow:hidden}'+
    '#si-otc-split-v24{height:7px;flex:none;cursor:row-resize;touch-action:none;position:relative;background:#253142;outline-offset:-1px}'+
    '#si-otc-split-v24:after{content:"";position:absolute;top:3px;left:calc(50% - 18px);width:36px;border-top:2px solid #91a1bb}'+
    '#si-otc-split-v24:hover,#si-otc-split-v24:focus-visible{background:#465b71}'+
    '#si-otc-head-v24{display:flex;align-items:center;gap:6px;min-width:0;height:29px;flex:none;padding:2px 6px;background:#1a2532}'+
    '#si-otc-head-v24 button{height:23px;min-height:23px;font:12px system-ui,sans-serif;padding:0 6px;flex:none}'+
    '#si-otc-status-v24{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#c3d1df;text-align:left}'+
    '#si-otc-body-v24{position:relative;min-width:0;flex:none;height:82px;overflow:hidden}#si-otc-canvas-v24{height:100%;width:100%;display:block;cursor:crosshair;touch-action:pan-y}'+
    '#si-otc-detail-v24{position:absolute;left:8px;top:3px;max-width:calc(100% - 16px);padding:3px 6px;background:#1d2637ec;color:#ebeff5;border:1px solid #47556b;pointer-events:none;white-space:normal}'+
    'body.other #si-otc-block-v24{display:none!important}';
  d.head.append(css);
  const clampSize=(v,a,b)=>Math.max(a,Math.min(v,b));
  const prefs=cache('otcPaneV24',{});
  let open=typeof prefs?.open==='boolean'?prefs.open:true,height=clampSize(Number(prefs?.height)||82,40,300),
    owner=null,serial=0,index=null,indexRef=null,indexTf=null,visible=null,viewCache=null,hover=null,seenTicker=contract;
  const store=()=>storeLocal('otcPaneV24',{open,height});
  const say=s=>{if(status.textContent!==s)status.textContent=s;status.title=s;};
  const scope=()=>owner===contract&&Array.isArray(otcRows)?otcRows:[];
  const prevNoRows=[];
  function maxHeight() {
    const parent=panel.parentElement,total=parent?.clientHeight||innerHeight;
    // Leave room for the original chart and currently visible docks.
    const other=parent?Array.from(parent.children).filter(x=>x!==main&&x!==panel&&!x.hidden).reduce((s,x)=>s+x.getBoundingClientRect().height,0):0;
    return clampSize(Math.floor(Math.min(total*.42,total-other-176)),32,300);
  }
  function layout() {
    const max=maxHeight(),min=Math.min(40,max),h=clampSize(height,min,max);
    body.style.height=h+'px';split.hidden=body.hidden=!open;toggle.textContent=(open?'▼':'▶')+' OTC объём';
    toggle.setAttribute('aria-expanded',String(open));split.setAttribute('aria-valuemin',String(min));split.setAttribute('aria-valuemax',String(max));split.setAttribute('aria-valuenow',String(h));
    const b=d.querySelector('#tabs [data-tab="6"]');if(b){b.title='Показать отдельное окно OTC объёма';b.setAttribute('aria-expanded',String(open));b.setAttribute('aria-controls',panel.id);}
  }
  function setOpen(on) {open=!!on;hover=null;detail.hidden=true;store();layout();safeRefresh();}
  function setHeight(h) {height=clampSize(Math.round(h),40,300);layout();safeRefresh();}
  function frameIndex(rows) {
    // The fallback empty array is stable to avoid rebuilding on each mousemove.
    if(!rows.length)rows=prevNoRows;
    if(indexRef!==rows||indexTf!==tf){indexRef=rows;indexTf=tf;index=indexRows(rows,tf);}
    return index;
  }
  const f=n=>n==null?'—':Number(n).toLocaleString('ru-RU');
  function label(p) {
    if(!p||p.value===null)return (p?.t||'')+' · Нет наблюдения OTC';
    return p.t+' · '+f(p.value)+' контр. '+(p.complete?'· собственный CSV':'· известный фрагмент '+p.count+'/'+p.expected+' М5; полный объём неизвестен')+(d.getElementById('replay')?.hidden===false?' · Ретроспектива OTC, время публикации неизвестно':'');
  }
  function paint(m) {
    const w=canvas.clientWidth,h=canvas.clientHeight;if(!w||!h||!open)return;
    const dpr=Math.min(devicePixelRatio||1,3),cw=Math.round(w*dpr),ch=Math.round(h*dpr);
    if(canvas.width!==cw)canvas.width=cw;if(canvas.height!==ch)canvas.height=ch;
    const g=canvas.getContext('2d');g.setTransform(dpr,0,0,dpr,0,0);g.clearRect(0,0,w,h);
    const plot=Math.max(1,Math.min(w-25,typeof X==='number'&&Number.isFinite(X)&&X>0?X:w-74)),dx=plot/Math.max(1,m.slots),base=h-10,top=8;
    const max=m.points.reduce((n,p)=>p.value===null?n:Math.max(n,p.value),1),y=v=>base-(base-top)*v/max;
    g.font='11px Arial';g.fillStyle='#849ab0';g.textAlign='right';g.fillText(f(max),w-5,13);g.fillText('0',w-5,base+3);
    g.strokeStyle='#405066';g.beginPath();g.moveTo(0,base);g.lineTo(plot,base);g.moveTo(plot,0);g.lineTo(plot,h);g.stroke();
    if(!m.known){g.fillStyle='#a7b7c8';g.textAlign='center';g.fillText('Нет отдельно загруженных значений OTC',plot/2,Math.max(18,h/2+2));}
    for(const p of m.points){
      if(p.value===null)continue;const x=(p.i-m.from+.5)*dx,bw=Math.max(1,Math.min(dx*.68,32));
      g.fillStyle=p.fragment?'#cfaf6e88':'#c3a45d';g.strokeStyle='#e3c991';
      if(p.value===0){g.fillRect(x-bw/2,base-1,bw,2);}
      else{const yy=y(p.value);g.fillRect(x-bw/2,yy,bw,Math.max(1,base-yy));if(p.fragment)g.strokeRect(x-bw/2,yy,bw,Math.max(1,base-yy));}
    }
    const sel=hover!==null?hover:(typeof pointer!=='undefined'&&pointer&&Number.isFinite(pointer.x)?Math.floor(pointer.x/dx):null);
    if(sel!==null&&sel>=0&&sel<m.points.length){const x=(sel+.5)*dx;g.strokeStyle='#91a5ba';g.beginPath();g.moveTo(x,0);g.lineTo(x,h);g.stroke();}
  }
  function refresh() {
    if(typeof bars==='undefined'||typeof tf==='undefined'||typeof contract==='undefined')return;
    if(seenTicker!==contract){seenTicker=contract;++serial;owner=null;hover=null;detail.hidden=true;}
    const rows=scope(),ix=frameIndex(rows);
    if(!viewCache||viewCache.ix!==ix||viewCache.bars!==bars||viewCache.tf!==tf||viewCache.first!==first||viewCache.span!==span||viewCache.limit!==limit){
      viewCache={ix,bars,tf,first,span,limit};visible=frame(ix,bars,tf,first,span,limit);
      hover=null;detail.hidden=true;
    }
    const m=visible;
    const canImport=!!contract&&bars.length>0;
    add.disabled=!canImport;clear.hidden=!rows.length;layout();
    say((!rows.length?'Нет CSV OTC · данные неизвестны':m.known?contract+' · собственный CSV · баров '+m.known+'/'+m.points.length+(m.partial?' · фрагменты '+m.partial:''):'Свой CSV загружен · нет совпадений в видимом периоде')+(rows.length&&d.getElementById('replay')?.hidden===false?' · Ретроспектива OTC, время публикации неизвестно':''));
    if(open)paint(m);
  }
  function safeRefresh(){try{refresh();}catch{say('Не удалось построить OTC · основной график не изменён');}}
  toggle.onclick=()=>setOpen(!open);clear.onclick=()=>{++serial;owner=null;otcRows=[];indexOTC();indexRef=null;hover=null;detail.hidden=true;safeRefresh();};
  let drag=null;
  split.onpointerdown=e=>{if(!open||e.button!==0)return;e.preventDefault();drag={id:e.pointerId,y:e.clientY,h:body.getBoundingClientRect().height};try{split.setPointerCapture(e.pointerId)}catch{}};
  function move(e){if(drag&&e.pointerId===drag.id){e.preventDefault();setHeight(drag.h+drag.y-e.clientY);}}
  function stop(e){if(drag&&e.pointerId===drag.id){drag=null;store();}}
  split.onpointermove=move;split.onpointerup=stop;split.onpointercancel=stop;split.onlostpointercapture=stop;
  window.addEventListener('pointermove',move,{passive:false});window.addEventListener('pointerup',stop);window.addEventListener('pointercancel',stop);
  split.onkeydown=e=>{const delta={ArrowUp:12,ArrowDown:-12}[e.key];if(delta){e.preventDefault();setHeight(body.getBoundingClientRect().height+delta);store();}};
  canvas.onpointermove=e=>{if(!visible?.points.length)return;
    const rect=canvas.getBoundingClientRect(),plot=Math.max(1,Math.min(rect.width-25,typeof X==='number'&&X>0?X:rect.width-74));
    const i=Math.floor((e.clientX-rect.left)/plot*Math.max(1,visible.slots));
    hover=i>=0&&i<visible.points.length?i:null;detail.hidden=hover===null;if(hover!==null)detail.textContent=label(visible.points[hover]);paint(visible);};
  canvas.onpointerleave=()=>{hover=null;detail.hidden=true;if(visible)paint(visible);};
  // Keep the existing OTC import path, but bind it to a single contract and
  // preserve a prior successful import if a new file is malformed or stale.
  function importDialog(){
    if(!contract||!bars.length){notify('Сначала загрузите график текущего контракта.');return;}
    const k=contract,generation=++serial;
    dialog('OTC объём · '+k,'<p>Отдельные, явно заданные значения OTC. Загрузите собственный UTF-8 CSV по '+escapeHtml(k)+'. Данные не отправляются, не сохраняются в репозитории и не вычисляются из разности объёмов.</p><p>Формат: дата;конец М5;целый объём (например 2000-01-03;10:05;0). Повторы времени и неверные строки отклоняются. На большом ТФ неполный набор М5 — только известный фрагмент. Нет строки — неизвестно, а не 0. Время публикации в CSV отсутствует; просмотр в повторе ретроспективный.</p><input type="file" id="otcCsv" accept=".csv,text/csv"><p id="error" role="status"></p>');
    const input=d.getElementById('otcCsv'),err=d.getElementById('error');input.onchange=async()=>{
      const file=input.files?.[0];if(!file)return;
      input.disabled=true;err.textContent='';
      try{
        if(file.size>MAX_BYTES)throw Error('Файл превышает лимит 8 МБ.');
        const rows=parseCSV(await file.text());
        if(generation!==serial||k!==contract||!input.isConnected)return;
        owner=k;otcRows=rows;indexOTC();indexRef=null;setOpen(true);D.close();notify('Собственный CSV OTC загружен · '+rows.length+' строк');
      }catch(e){if(generation===serial&&input.isConnected)err.textContent=e.message||'Ошибка CSV';}
      finally{if(input.isConnected)input.disabled=false;}
    };
  }
  add.onclick=importDialog;otcMenu=importDialog;
  // Redirect legacy tab selector into a separate panel, preserving the active
  // volume/OI/F&Y pane. All other existing tabs retain their behavior.
  const priorTabMode=tabMode;tabMode=function(i){if(+i===6){setOpen(true);return;}return priorTabMode(i);};
  const priorDraw=draw;draw=function(...args){const result=priorDraw.apply(this,args);safeRefresh();return result;};
  d.getElementById('page')?.addEventListener('change',safeRefresh);
  window.addEventListener('resize',safeRefresh);
  if(typeof ResizeObserver==='function')new ResizeObserver(safeRefresh).observe(main);
  globalThis.siOtcPaneV24=Object.freeze({math,open:()=>setOpen(true),close:()=>setOpen(false),refresh:safeRefresh,
    state:()=>({open,height,owner,loaded:scope().length,known:visible?.known??0,partial:visible?.partial??0})});
  if(typeof mode!=='undefined'&&mode===6)priorTabMode(globalThis.siFyDualV23?7:0);
  safeRefresh();
})();