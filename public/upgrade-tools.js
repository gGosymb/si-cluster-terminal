/* Si Cluster's function palette. All commands act on the terminal's real controls. */
(() => {
  'use strict';
  const byId = id => document.getElementById(id);
  const nav = byId('tools'), launcher = byId('more');
  if (!nav || !launcher || byId('si-palette')) return;

  // [action key, toolbar element, title, description, search aliases]
  const groups = [
    ['Данные', [
      ['gtcAnalytics','si-gtc-analytics','GTC Аналитика','Индикаторы ФИЗ/ЮР под графиком','средний размер позиции изменение укрупнение лонг шорт расхождение дивергенция аномалия нетто переходы состояния дельта ΔG GTC'],
      ['gtcFlowV13','si-gtc-flow-v13','GTC Поток','Дельта, объём, ОИ и отклик цены на M5','F01 F02 F03 F04 F05 F06 F07 F08 F09 дисбаланс размер сделок сезонный RVOL лямбда стресс поглощение'],
      ['gtcPositionV13','si-gtc-position-v13','GTC ФИЗ/ЮР','Изменения и границы позиций семейства','G01 G02 G03 G04 разложение контрактов держателей HHI поток укрупнение границы позиции'],
      ['marginMapV14','si-margin-map-v14','Карта риска / Маржинальные зоны','Сценарная карта ГО и наблюдаемое сокращение ОИ','GTC M01 M02 M03 M04 ликвидации тепловая карта уровни стресс маржа ГО unwind heatmap риск'],
      ['gtcLabV13','si-gtc-lab-v13','GTC Лаборатория','Реакция на заданные вручную цену и время','F14 пользовательский уровень верхняя нижняя реакция'],
      ['history','history','История','Пошаговое воспроизведение баров','плеер проигрывание replay'],
      ['depth','tapeBtn','Глубина','Исполненные сделки по ценам','лента footprint bid ask оборот'],
      ['builds','si-builds','Наборы +','Набор и выход открытого интереса','дельта oi ои сделки'],
      ['cumulative','si-cumulative','Накопительно','Накопленные Bid и Ask по сделкам','flow совокупно кумулятивно дельта'],
    ]],
    ['Рисование', [
      ['risk','risk','Риск / прибыль','Цена входа, цель и стоп','риск прибыль стоп цель ratio'],
      ['ruler','ruler','Линейка','Расстояние между точками графика','измерить расстояние'],
      ['rect','rect','Прямоугольник','Выделить область на графике','фигура выделение область'],
      ['level','level','Уровни','Горизонтальные ценовые отметки','линия цена уровень'],
      ['profile','profileBtn','Профиль ОИ','Открытый интерес внутри выделения','профиль oi open interest диапазон'],
    ]],
    ['Кластеры', [
      ['m5CompareV22','m5compare-palette','ΔОИ и ФИЗ/ЮР за 5 минут','Сделки по ценам и изменения позиций семейства в одном M5','moex algopack лента ои м5 физ юр кластеры'],
      ['clusterSearchV11','si-search-v11-palette','Поиск кластеров','Поиск M5 × цена в загруженных сделках','объем дельта ои физ юр поиск'],
      ['clusters','clusters','Фильтры кластеров','Bid/Ask: рост и сокращение ОИ по сделкам','дельта сделки footprint'],
      ['accounts','accounts','Счета физлиц','Четыре направления изменения числа держателей','счёт участники fiz yur'],
      ['clusterPartiesV24','cluster-party-v24','Физики/юрики','12 фильтров: Ф / Ю / ? × Bid / Ask','кластеры участники физики юрики'],
      ['clusterFlowV24','cluster-flow-v24','Flow (накопит. ОИ)','Накопленные изменения ОИ по сторонам сделок','flow bid ask'],
      ['clusterOTCV24','cluster-otc-v24','OTC объём','Отдельная панель с изменяемой высотой','otc объём внебиржевые'],
      ['fyDualV23','fy-dual-palette-v23','Ф/Ю · две гистограммы','Раздельные Δ лонгов и шортов ЮР и ФИЗ под графиком','физ юрид физики юрики futoi f&y гистограмма'],
      ['fy','fy','Ф/Ю','Позиции физлиц и юрлиц','физ юрид физики юрики futoi f&y'],
    ]],
    ['Опционы', [
      ['options','optionsBtn','Опционы','Уровни опционов, GEX и хедж','option call put страйк волатильность'],
      ['strategy','si-strategy','Конструкция','Результат позиций на экспирации','стратегия payoff call put'],
    ]],
    ['Сигналы', [
      ['analysis','analysis','Анализ','Сводка по видимой части графика','статистика анализ csv'],
      ['alerts','quick','Алерты','Условия по цене, объёму и ОИ','оповещения уведомления сигналы alert'],
    ]],
  ];
  const entries = groups.flatMap(([group, rows]) => rows.map(([key,id,title,desc,aliases]) => ({key,id,title,desc,aliases,group})));
  const catalog = new Map(entries.map(row => [row.key,row]));
  const glyphs = {
    all:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
    search:'M16.5 16.5 21 21 M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0',
    pin:'m10 3 10 5-2 2-1 5-2 2-9-5 2-2 4-2z M10 15l-5 7',
    close:'m6 6 12 12 M18 6 6 18', left:'m14 5-7 7 7 7', right:'m10 5 7 7-7 7',
    depth:'M3 5h14 M3 10h8 M3 15h18 M3 20h12', builds:'M3 19h18 M5 15l5-5 4 2 6-7 M15 5h5v5',
    marginMapV14:'M3 19V5 M3 19h18 M6 7h6 M10 10h10 M5 13h8 M13 16h6',
    cumulative:'M3 20h18 M4 16h4v-4h5V8h4V4h4',
    profile:'M4 3v18 M7 5h7 M7 9h12 M7 13h8 M7 17h4', options:'M3 17l5-8 7 6 6-10 M3 21h18',
    strategy:'M3 18h5l5-11h8 M3 21h18', alerts:'M6 17h12l-2-3V9a4 4 0 0 0-8 0v5z M10 20h4',
  };
  const makeIcon = (key) => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
    svg.setAttribute('viewBox','0 0 24 24'); svg.setAttribute('aria-hidden','true');
    const p = document.createElementNS(svg.namespaceURI,'path');
    p.setAttribute('d', glyphs[key] || (typeof icons !== 'undefined' && icons[key]) || glyphs.all); svg.append(p); return svg;
  };
  const node = (el, cls, txt) => {const e=document.createElement(el); if(cls)e.className=cls; if(txt!=null)e.textContent=txt; return e;};
  const button = (cls,label) => {const b=node('button',cls); b.type='button'; b.title=label; b.setAttribute('aria-label',label); return b;};
  const normal = s => s.toLocaleLowerCase('ru').replace(/ё/g,'е').replace(/[^a-zа-я0-9+]+/g,' ').trim();
  const storageKey='si3.palette.pins.v1';
  const defaults=['history','depth','builds','clusters','fy','level','options','analysis','alerts'];
  const sanitize = list => [...new Set(list.filter(k=>catalog.has(k)))];
  function readPins() {
    try {
      const current=JSON.parse(localStorage.getItem(storageKey));
      if(Array.isArray(current))return sanitize(current);
      const oldOrder=JSON.parse(localStorage.getItem('si2.layout'));
      const oldHidden=JSON.parse(localStorage.getItem('si2.hidden'));
      if(Array.isArray(oldOrder)||Array.isArray(oldHidden)){
        const order=Array.isArray(oldOrder)?oldOrder:Array.from(nav.querySelectorAll('button'),b=>b.id);
        return sanitize(order.filter(k=>!(Array.isArray(oldHidden)&&oldHidden.includes(k))).map(id=>entries.find(e=>e.id===id)?.key));
      }
    } catch { /* private browsing still supports an in-memory layout */ }
    return defaults.slice();
  }
  let pins=readPins(), view='catalog', group='', visible=[];
  const oldMore=launcher.onclick;
  const legacyKeys=new Set(entries.filter(e=>!!byId(e.id)).map(e=>e.key));
  entries.forEach(e=>{
    let b=byId(e.id);
    if(!b){b=button('',e.title); b.id=e.id; b.append(makeIcon(e.key),document.createTextNode(e.title));nav.append(b);}
    else if(!b.querySelector('svg')) b.replaceChildren(makeIcon(e.key),document.createTextNode(e.title));
    b.dataset.siTool=e.key; b.title=e.title; b.setAttribute('aria-label',e.title);
  });
  launcher.replaceChildren(makeIcon('all'),node('span','','Все функции'));
  launcher.classList.add('si-launcher');launcher.title='Все функции (Ctrl / ⌘ + K)';
  launcher.setAttribute('aria-label','Все функции');launcher.setAttribute('aria-haspopup','dialog');launcher.setAttribute('aria-controls','si-palette');
  nav.setAttribute('aria-label','Функции терминала');
  function arrange(){
    nav.prepend(launcher);
    for(const key of [...pins,...entries.map(e=>e.key).filter(k=>!pins.includes(k))]){
      const b=byId(catalog.get(key).id); b.hidden=!pins.includes(key); nav.append(b);
    }
    nav.classList.add('si-nav'); nav.classList.toggle('si-no-pins',pins.length===0);
  }
  arrange();
  function save() {
    try {localStorage.setItem(storageKey,JSON.stringify(pins));}
    catch {if(typeof notify==='function')notify('Настройка панели действует до закрытия вкладки.');}
    arrange();
  }
  function pageTo(index){
    const select=byId('page');
    if(select.selectedIndex!==index){select.selectedIndex=index;select.dispatchEvent(new Event('change',{bubbles:true}));}
  }
  const chartSpecific=new Set(['history','depth','builds','risk','ruler','rect','level','profile','clusters','accounts','fy','fyDualV23','clusterPartiesV24','clusterFlowV24','clusterOTCV24','analysis']);
  function ready() {
    if(typeof bars!=='undefined' && bars.length) return true;
    if(typeof notify==='function')notify('Сначала загрузи бары для выбранного контракта.');
    return false;
  }
  function runHook(key) {
    // Defer lookup until click so integrations can be loaded in either order.
    const action=window.siUpgradeActions?.[key];
    if(typeof action!=='function')return false;
    action();return true;
  }
  function fallback(key){
    if(key==='builds')depthView();
    if(key==='cumulative')pageTo(2);
    if(key==='strategy')strategy();
  }
  nav.addEventListener('click',e=>{
    const b=e.target.closest('button');
    if(b===launcher){e.preventDefault();e.stopImmediatePropagation();openPalette();return;}
    const key=b?.dataset.siTool;
    if(!key)return;
    if(key!=='marginMapV14'&&key!=='m5CompareV22'&&!ready()){e.stopImmediatePropagation();return;}
    if(chartSpecific.has(key)||(key==='cumulative'&&typeof window.siUpgradeActions?.cumulative==='function'))pageTo(0);
    if(runHook(key) || !legacyKeys.has(key)){
      e.stopImmediatePropagation();
      if(typeof window.siUpgradeActions?.[key]!=='function')fallback(key);
    }
  },true);
  const dlg=node('dialog','si-palette');dlg.id='si-palette';dlg.setAttribute('aria-labelledby','si-palette-title');
  dlg.innerHTML='<div class="si-p-head"><div class="si-p-mark" aria-hidden="true"></div><div><div class="si-p-kicker">SI CLUSTER</div><h2 id="si-palette-title">Все функции</h2></div><button type="button" class="si-p-cross" title="Закрыть" aria-label="Закрыть каталог"></button></div>'+
    '<div class="si-p-switch"><button type="button" data-view="catalog">Каталог</button><button type="button" data-view="pins">Моя панель <span></span></button></div>'+
    '<div class="si-p-filter"><label class="si-p-q"><input type="search" autocapitalize="off" autocomplete="off" spellcheck="false" aria-label="Поиск функций" placeholder="Найти функцию…"><kbd>↵</kbd></label><div class="si-p-chips" aria-label="Категории"></div></div>'+
    '<div class="si-p-pinshelp" hidden>Закреплённые инструменты идут слева направо. Меняй порядок стрелками.</div>'+
    '<div class="si-p-results"></div><div class="si-p-foot"><button type="button" class="si-p-extra">Дополнительные настройки</button><button type="button" class="si-p-reset" hidden>Вернуть по умолчанию</button><span class="si-p-hint">Esc · закрыть</span></div><span class="si-p-sr" role="status" aria-live="polite"></span>';
  document.body.append(dlg);
  const find=s=>dlg.querySelector(s), field=find('input'), chips=find('.si-p-chips'), results=find('.si-p-results'), sr=find('.si-p-sr');
  find('.si-p-mark').append(makeIcon('all')); find('.si-p-cross').append(makeIcon('close'));find('.si-p-q').prepend(makeIcon('search'));
  function openPalette(start='catalog'){
    if(typeof closeMenu==='function')closeMenu(); if(typeof pause==='function')pause();
    group=''; field.value=''; view=start; render(); if(!dlg.open)dlg.showModal();launcher.setAttribute('aria-expanded','true');
    (view==='catalog'?field:find('[data-view="pins"]')).focus({preventScroll:true});
  }
  dlg.addEventListener('close',()=>launcher.setAttribute('aria-expanded','false'));
  launcher.setAttribute('aria-expanded','false');
  function activate(key){
    const row=catalog.get(key);if(!row)return;
    dlg.close(); byId(row.id).click();
    if(['rect','ruler','profile'].includes(key)&&!byId('modal')?.open)byId('chart')?.focus({preventScroll:true});
  }
  function render() {
    const isPins=view==='pins';
    find('.si-p-filter').hidden=isPins; find('.si-p-pinshelp').hidden=!isPins; find('.si-p-reset').hidden=!isPins;
    find('[data-view="pins"] span').textContent=String(pins.length);
    dlg.querySelectorAll('[data-view]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.view===view)));
    if(!isPins) {
      chips.replaceChildren();
      for(const name of ['',...groups.map(g=>g[0])]){
        const b=button('si-p-chip',name||'Все категории'); b.textContent=name||'Все'; b.dataset.group=name;
        b.setAttribute('aria-pressed',String(group===name)); chips.append(b);
      }
    }
    const query=normal(field.value).split(/\s+/).filter(Boolean);
    results.replaceChildren();
    visible=isPins?pins.map(k=>catalog.get(k)):entries.filter(e=>(!group||e.group===group)&&query.every(t=>normal([e.title,e.desc,e.group,e.aliases].join(' ')).includes(t)));
    if(isPins && pins.length){const list=node('div','si-p-list si-p-list-pinned');visible.forEach((entry,i)=>list.append(makeRow(entry,i)));results.append(list);}
    else if(!isPins) {
      for(const [name] of groups){
        const subset=visible.filter(e=>e.group===name);if(!subset.length)continue;
        const section=node('section','si-p-section'),head=node('h3','',name),grid=node('div','si-p-list');
        subset.forEach(e=>grid.append(makeRow(e))); section.append(head,grid); results.append(section);
      }
    }
    if(!visible.length){
      const empty=node('div','si-p-empty');empty.append(node('b','',isPins?'Панель пока пуста':'Ничего не найдено'),node('p','',isPins?'Открой каталог и нажми значок закрепления рядом с нужной функцией.':'Попробуй другое слово или выбери все категории.'));
      const back=button('si-p-back',isPins?'Открыть каталог':'Сбросить фильтр');back.textContent=back.title;back.dataset.clear='1';empty.append(back);results.append(empty);
    }
    sr.textContent=isPins?'Закреплено: '+pins.length:'Найдено функций: '+visible.length;
  }
  function makeRow(entry,i){
    const row=node('div','si-p-row');const on=pins.includes(entry.key),isPins=view==='pins';
    const action=button('si-p-action',entry.title);action.dataset.run=entry.key;
    const icon=node('span','si-p-icon');icon.append(makeIcon(entry.key));
    const text=node('span','si-p-text');text.append(node('b','',entry.title),node('small','',isPins?entry.group:entry.desc));
    if(isPins)action.append(node('span','si-p-index',String(i+1).padStart(2,'0')));
    action.append(icon,text);row.append(action);
    if(isPins){
      for(const [direction,path,title] of [[-1,'left','Передвинуть левее'],[1,'right','Передвинуть правее']]){
        const b=button('si-p-small',title+': '+entry.title);b.dataset.move=entry.key;b.dataset.step=String(direction);
        b.disabled=i+direction<0 || i+direction>=pins.length;b.append(makeIcon(path));row.append(b);
      }
    }
    const label=(on?'Открепить: ':'Закрепить: ')+entry.title,b=button('si-p-small si-p-pin',label);
    b.dataset.pin=entry.key;b.setAttribute('aria-pressed',String(on));b.append(makeIcon('pin'));row.append(b);
    return row;
  }
  function refocus(selector,alt) {const target=find(selector);(target && !target.disabled?target:find(alt||'[data-view="pins"]'))?.focus({preventScroll:true});}
  dlg.addEventListener('click',e=>{
    if(e.target===dlg){const r=dlg.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dlg.close();return;}
    const b=e.target.closest('button');if(!b)return;
    if(b.matches('.si-p-cross'))dlg.close();
    else if(b.dataset.view){view=b.dataset.view;render();results.scrollTop=0;(view==='catalog'?field:b).focus();}
    else if('group' in b.dataset){group=b.dataset.group;render();results.scrollTop=0;refocus('[data-group="'+group+'"]');}
    else if(b.dataset.run)activate(b.dataset.run);
    else if(b.dataset.pin){const k=b.dataset.pin,i=pins.indexOf(k);if(i===-1)pins.push(k);else pins.splice(i,1);save();render();refocus('[data-pin="'+k+'"]');}
    else if(b.dataset.move){const k=b.dataset.move,from=pins.indexOf(k),to=from+Number(b.dataset.step);if(from<0||to<0||to>=pins.length)return;
      pins.splice(from,1);pins.splice(to,0,k);save();render();refocus('[data-move="'+k+'"][data-step="'+b.dataset.step+'"]','[data-run="'+k+'"]');}
    else if(b.dataset.clear){view='catalog';group='';field.value='';render();field.focus();}
    else if(b.matches('.si-p-reset')){pins=defaults.slice();save();render();b.focus();}
    else if(b.matches('.si-p-extra')) {
      if(!ready()) return;
      dlg.close();
      if(typeof oldMore==='function')oldMore.call(launcher);
      const d=byId('modal'); if(d?.open){
        const title=d.querySelector('.head b');if(title)title.textContent='Дополнительные настройки';
        const manage=[...d.querySelectorAll('button')].find(x=>x.textContent.trim()==='Настроить панель');
        if(manage)manage.addEventListener('click',ev=>{ev.preventDefault();ev.stopImmediatePropagation();d.close();openPalette('pins');},{capture:true,once:true});
      }
    }
  });
  field.addEventListener('input',()=>{render();results.scrollTop=0;});
  let blurAnchor=null;
  dlg.addEventListener('keydown',e=>{
    if(e.key==='Escape'){e.preventDefault();e.stopPropagation();dlg.close();return;}
    if(view!=='catalog'||e.altKey||e.metaKey||e.ctrlKey)return;
    if(e.target===field&&e.key==='Enter'&&visible.length){e.preventDefault();activate(visible[0].key);}
    if((e.target===field||e.target.matches('[data-run]'))&&['ArrowDown','ArrowUp'].includes(e.key)&&visible.length){
      e.preventDefault();const ix=visible.findIndex(r=>r.key===e.target.dataset.run);
      const n=e.key==='ArrowDown'?(ix+1)%visible.length:ix<0?visible.length-1:(ix-1+visible.length)%visible.length;
      find('[data-run="'+visible[n].key+'"]').focus();
    }
  });
  document.addEventListener('keydown',e=>{
    if((e.ctrlKey||e.metaKey)&&!e.altKey && e.code==='KeyK'){
      if(document.querySelector('dialog[open]:not(#si-palette)'))return;
      e.preventDefault();e.stopPropagation();if(dlg.open)dlg.close();else {blurAnchor=document.activeElement;openPalette();}
    }
  },true);
  // A palette opened via keyboard should not leave focus on a now-hidden old control.
  dlg.addEventListener('close',()=>{if(blurAnchor&&document.activeElement===document.body&&blurAnchor.isConnected)blurAnchor.focus({preventScroll:true});blurAnchor=null;});
  window.addEventListener('storage',e=>{if(e.key===storageKey){pins=readPins();arrange();if(dlg.open)render();}});
})();
