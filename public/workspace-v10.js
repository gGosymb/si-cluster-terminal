/* v10 workspace: presentation only. The original source controls, chart and
   canvas keep their listeners. Layout storage has an explicit, scalar allowlist. */
(() => {
  'use strict';
  const DEFAULT = Object.freeze({rightOpen:true,bottomOpen:false,rightPct:22,bottomPct:28});
  const bound=(x,min,max)=>Math.max(min,Math.min(max,x));
  const pct=(x,min,max,fallback)=>typeof x==='number'&&Number.isFinite(x)?Math.round(bound(x,min,max)*10)/10:fallback;
  function clean(raw) {
    const x=raw&&typeof raw==='object'?raw:{};
    return {rightOpen:typeof x.rightOpen==='boolean'?x.rightOpen:DEFAULT.rightOpen,
      bottomOpen:typeof x.bottomOpen==='boolean'?x.bottomOpen:DEFAULT.bottomOpen,
      rightPct:pct(x.rightPct,16,45,22),bottomPct:pct(x.bottomPct,16,48,28)};
  }
  const tickerKey=t=>typeof t==='string'&&/^[A-Za-z][A-Za-z0-9._-]{0,15}$/.test(t)?'si10.workspace.v1.'+t:null;
  if(typeof document==='undefined'){globalThis.siWorkspaceV10Math={clean,tickerKey};return;}
  const $=s=>document.querySelector(s), chart=$('#chart'),main=chart?.closest('main'),nav=$('#tools');
  if(!main||!nav||window.siWorkspaceV10)return;
  const el=(tag,cls,name)=>{const a=document.createElement(tag);if(cls)a.className=cls;if(name!=null)a.textContent=name;return a;};
  const named=(tag,id,cls)=>Object.assign(el(tag,cls),{id});
  const svgPaths={palette:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
    tools:'M4 6h7 M15 6h5 M4 17h3 M11 17h9 M11 3v6 M7 14v6',right:'M3 4h18v16H3z M14 4v16',
    bottom:'M3 4h18v16H3z M3 14h18',compare:'M3 19V5 M3 19h18 M5 15l4-6 4 3 6-7 M5 17l5-3 4 2 6-5',
    full:'M3 9V3h6 M15 3h6v6 M21 15v6h-6 M9 21H3v-6',close:'m6 6 12 12 M18 6 6 18'};
  function icon(key){const ns='http://www.w3.org/2000/svg',s=document.createElementNS(ns,'svg'),p=document.createElementNS(ns,'path');s.setAttribute('viewBox','0 0 24 24');s.setAttribute('aria-hidden','true');p.setAttribute('d',svgPaths[key]);s.append(p);return s;}
  function command(id,key,label,title,fn){const b=named('button',id,'v10-cmd');b.type='button';b.title=title;b.setAttribute('aria-label',title);b.append(icon(key),el('span','v10-cmd-label',label));b.addEventListener('click',fn);return b;}
  const shell=named('section','v10-shell'),column=named('div','v10-chart-column'),workbar=named('section','v10-workbar'),actions=el('div','v10-actions');
  const compare=named('div','v10-compare-dock');compare.hidden=true;
  const shelf=named('section','v10-tool-shelf');shelf.hidden=true;shelf.setAttribute('aria-label','Панель инструментов и источников');
  const market=$('#market-workspaces'),v9=$('#v9-tools'),mwActions=market?.querySelector('.mw-actions');
  const addTools=(name,element)=>{if(!element)return;const s=el('section','v10-toolset'),h=el('h3','',name);s.append(h,element);shelf.append(s);};
  main.before(shell);shell.append(column);column.append(main,compare);
  workbar.setAttribute('aria-label','Рабочее пространство');actions.setAttribute('role','group');actions.setAttribute('aria-label','Панели и инструменты');
  const marker=market||v9||nav;marker.before(workbar);workbar.after(shelf);
  if(market)workbar.append(market);workbar.append(actions);
  addTools('Закреплённые инструменты',nav);addTools('Источники и рабочие модули',mwActions);addTools('Архив и проверка данных',v9);
  if(v9?.querySelector('.v9-label'))v9.querySelector('.v9-label').hidden=true;
  const header=document.querySelector('body > header');
  if(header?.querySelector('strong')&&!header.querySelector('.v10-brand')){const brand=el('span','v10-brand','Si Cluster'),edition=el('small','v10-edition','V25');header.querySelector('strong').append(brand,edition);}
  document.body.classList.add('v10-workspace');
  const media=window.matchMedia('(max-width: 760px)'),short=window.matchMedia('(max-height: 490px)');
  const storage=new Map();let ticker='',prefs=clean(null),mobileSide=null,appliedMobile=media.matches,focusMode=false;
  function read(k){if(!k)return clean(null);if(storage.has(k))return clean(storage.get(k));try{const raw=localStorage.getItem(k);return clean(raw&&JSON.parse(raw));}catch{return clean(null);}}
  function save(){const k=tickerKey(ticker);if(!k)return;const value=clean(prefs);storage.set(k,value);try{localStorage.setItem(k,JSON.stringify(value));}catch{/* In-memory layout in private browsing. */}}
  const activeCode=()=>typeof contract==='string'&&tickerKey(contract)?contract:'';
  const showChart=()=>{const p=$('#page');if(p&&p.selectedIndex>0){p.selectedIndex=0;p.dispatchEvent(new Event('change',{bubbles:true}));}};
  function shelfState(on,refocus=false){shelf.hidden=!on;toolBtn.setAttribute('aria-expanded',String(on));placeShelf();if(refocus)toolBtn.focus({preventScroll:true});}
  const paletteBtn=command('v10-palette','palette','Все функции','Все функции терминала (Ctrl + K)',()=>{shelfState(false);$('#more')?.click();});
  const toolBtn=command('v10-tools-toggle','tools','Инструменты','Инструменты и источники',()=>shelfState(shelf.hidden));
  toolBtn.setAttribute('aria-controls',shelf.id);toolBtn.setAttribute('aria-expanded','false');
  toolBtn.addEventListener('keydown',e=>{if(e.key!=='ArrowDown')return;e.preventDefault();shelfState(true);[...shelf.querySelectorAll('button:not([hidden])')].find(x=>x.offsetWidth>0)?.focus();});
  const cmpBtn=command('v10-compare-toggle','compare','Сравнение','Сравнение инструментов',()=>{shelfState(false);showChart();const m=window.siCompareV10;if(m?.open&&m?.close){if(compare.hidden)m.open();else m.close();}else if(typeof notify==='function')notify('Модуль сравнения недоступен.');});
  cmpBtn.setAttribute('aria-controls',compare.id);cmpBtn.setAttribute('aria-pressed','false');
  const sides=Object.create(null);for(const [side,title,shortLabel] of [['right','Данные инструмента','Данные'],['bottom','Индикаторы','Индикаторы']]){
    const frame=named('section','v10-'+side+'-frame','v10-dock-frame'),head=el('div','v10-dock-head');
    const heading=el('h2','',title);heading.id='v10-'+side+'-title';frame.setAttribute('aria-labelledby',heading.id);
    const dock=named('div','v10-'+side+'-dock','v10-dock-body'),split=named('div','v10-'+side+'-split','v10-split');
    const toggle=command('v10-'+side+'-toggle',side,shortLabel,title,()=>toggleSide(side));
    toggle.setAttribute('aria-controls',frame.id);
    const close=command('v10-'+side+'-close','close','','Свернуть: '+title,()=>{setSide(side,false);toggle.focus({preventScroll:true});});head.append(heading,close);frame.append(head,dock);
    split.tabIndex=0;split.setAttribute('role','separator');split.setAttribute('aria-orientation',side==='right'?'vertical':'horizontal');split.setAttribute('aria-label','Изменить размер: '+title);split.setAttribute('aria-controls',frame.id);
    split.title='Потяните разделитель или используйте стрелки на клавиатуре. Двойной щелчок — исходный размер.';
    sides[side]={frame,dock,split,toggle};
    (side==='right'?shell:column).append(split,frame);
  }
  const full=command('v10-fullscreen','full','','Полный экран',()=>void toggleFull());
  actions.append(paletteBtn,toolBtn,sides.right.toggle,sides.bottom.toggle,cmpBtn,full);
  function state(){return {ticker,...clean(prefs),rightOpen:openValue('right'),bottomOpen:openValue('bottom'),mobile:appliedMobile,fullscreen:!!document.fullscreenElement||focusMode};}
  function openValue(s){return appliedMobile?mobileSide===s:prefs[s+'Open'];}
  function setSide(side,on){if(!sides[side])return false;modeChange();if(on){showChart();shelfState(false);}if(media.matches)mobileSide=on?side:mobileSide===side?null:mobileSide;else{prefs[side+'Open']=!!on;save();}apply();return openValue(side);}
  const toggleSide=s=>{modeChange();return sides[s]?setSide(s,document.body.classList.contains('other')||!openValue(s)):false;};
  function placeShelf(){document.body.style.setProperty('--v10-bar-bottom',Math.max(0,Math.round(workbar.getBoundingClientRect().bottom))+'px');}
  function apply(signal=true) {
    for(const s of ['right','bottom']){
      const {frame,split,toggle}=sides[s],on=openValue(s),size=prefs[s==='right'?'rightPct':'bottomPct'];
      frame.hidden=!on;split.hidden=!on||media.matches;toggle.setAttribute('aria-expanded',String(on));toggle.setAttribute('aria-pressed',String(on));
      split.setAttribute('aria-valuenow',String(size));split.setAttribute('aria-valuemin','16');split.setAttribute('aria-valuemax',s==='right'?'45':'48');split.setAttribute('aria-valuetext',size+' %');
      shell.classList.toggle('v10-'+s+'-open',on);shell.style.setProperty('--v10-'+s+'-pct',size+'%');
    }
    shell.classList.toggle('v10-phone',media.matches);document.body.classList.toggle('v10-focus',!!document.fullscreenElement||focusMode);
    full.setAttribute('aria-pressed',String(!!document.fullscreenElement||focusMode));full.title=!!document.fullscreenElement||focusMode?'Выйти из полного экрана':'Полный экран';full.setAttribute('aria-label',full.title);
    if(signal)window.dispatchEvent(new CustomEvent('si-v10-workspace-change',{detail:state()}));
  }
  function switchLayout(){
    const next=activeCode();if(next&&next!==ticker){ticker=next;prefs=read(tickerKey(next));mobileSide=null;apply();}
  }
  const resizeSide=(s,v,commit)=>{const key=s==='right'?'rightPct':'bottomPct';prefs[key]=pct(v,16,s==='right'?45:48,DEFAULT[key]);apply(commit);if(commit)save();};
  for(const s of ['right','bottom']){
    const split=sides[s].split,horizontal=s==='right',key=horizontal?'rightPct':'bottomPct';let drag=null;
    split.addEventListener('pointerdown',e=>{if(e.button!==0||media.matches||drag)return;e.preventDefault();const r=(horizontal?shell:column).getBoundingClientRect();const size=horizontal?r.width:r.height;if(!size)return;drag={id:e.pointerId,start:prefs[key],at:horizontal?e.clientX:e.clientY,size};try{split.setPointerCapture(e.pointerId);}catch{/* Window listeners also own this gesture. */}document.body.classList.add('v10-resizing');});
    // Capture-phase fallback is necessary on browsers that relinquish native
    // pointer capture when the splitter moves under a stationary cursor.
    const update=e=>resizeSide(s,drag.start+(drag.at-(horizontal?e.clientX:e.clientY))*100/drag.size,false);
    window.addEventListener('pointermove',e=>{if(!drag||e.pointerId!==drag.id)return;e.stopPropagation();update(e);},true);
    function finish(){if(!drag)return;drag=null;document.body.classList.remove('v10-resizing');save();apply();}
    for(const name of ['pointerup','pointercancel'])window.addEventListener(name,e=>{if(!drag||drag.id!==e.pointerId)return;e.stopPropagation();if(e.type==='pointerup')update(e);finish();},true);
    window.addEventListener('blur',finish);
    split.addEventListener('dblclick',()=>resizeSide(s,DEFAULT[key],true));
    split.addEventListener('keydown',e=>{if(e.altKey||e.ctrlKey||e.metaKey)return;const neg=horizontal?'ArrowRight':'ArrowDown',pos=horizontal?'ArrowLeft':'ArrowUp';if(![neg,pos,'Home','End'].includes(e.key))return;e.preventDefault();const step=e.shiftKey?5:1;resizeSide(s,e.key==='Home'?16:e.key==='End'?(horizontal?45:48):prefs[key]+(e.key===pos?step:-step),true);});
  }
  async function toggleFull(){
    shelfState(false);
    if(document.fullscreenElement){try{await document.exitFullscreen();}catch{}focusMode=false;}
    else if(focusMode)focusMode=false;
    else{try{if(!document.documentElement.requestFullscreen)throw 0;await document.documentElement.requestFullscreen();}catch{focusMode=true;}}
    apply();
  }
  const sc=el('button','v10-shelf-close','Закрыть панель');sc.type='button';sc.addEventListener('click',()=>shelfState(false,true));shelf.append(sc);
  document.addEventListener('pointerdown',e=>{if(!shelf.hidden&&!shelf.contains(e.target)&&!toolBtn.contains(e.target))shelfState(false);});
  shelf.addEventListener('click',e=>{if(e.target.closest('button:not(.v10-shelf-close)'))shelfState(false);});
  document.addEventListener('keydown',e=>{if(e.key!=='Escape'||document.querySelector('dialog[open]'))return;if(!shelf.hidden)shelfState(false,true);else if(media.matches&&mobileSide){const s=mobileSide;setSide(s,false);sides[s].toggle.focus();}else if(focusMode){focusMode=false;apply();}});
  document.addEventListener('fullscreenchange',()=>{focusMode=false;apply();});
  const cmpOb=new MutationObserver(()=>{cmpBtn.setAttribute('aria-pressed',String(!compare.hidden));});cmpOb.observe(compare,{attributes:true,attributeFilter:['hidden']});
  const obs=new MutationObserver(switchLayout);for(const n of [$('#count'),$('#source')])if(n)obs.observe(n,{childList:true,subtree:true,characterData:true});
  // The actual committed ticker, never the transient <select> choice.
  window.addEventListener('si-feed-changed',switchLayout);$('#ticker')?.addEventListener('change',()=>queueMicrotask(switchLayout));window.addEventListener('load',switchLayout);
  window.addEventListener('resize',()=>{placeShelf();});new ResizeObserver(placeShelf).observe(workbar);
  function modeChange(){if(appliedMobile===media.matches)return;appliedMobile=media.matches;mobileSide=null;shelfState(false);apply();}media.addEventListener('change',modeChange);short.addEventListener('change',placeShelf);
  const api=Object.freeze({getState:state,getDock:s=>sides[s]?.dock||null,open:s=>setSide(s,true),close:s=>setSide(s,false),toggle:toggleSide,
    reset:()=>{prefs=clean(null);mobileSide=null;save();apply();},toggleFullscreen:toggleFull});
  window.siWorkspaceV10=api;apply(false);switchLayout();window.dispatchEvent(new CustomEvent('si-v10-workspace-ready',{detail:state()}));
})();