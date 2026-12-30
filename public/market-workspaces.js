/* Four pinned workspaces. The original contract select remains the complete archive. */
(() => {
  'use strict';
  const contracts = Object.freeze([
    { ticker: 'SiH7', name: 'USD/RUB · март 2027' },
    { ticker: 'CRH7', name: 'CNY/RUB · март 2027' },
    { ticker: 'CNYRUBF', name: 'CNY/RUB · вечный' },
    { ticker: 'USDRUBF', name: 'USD/RUB · вечный' }
  ]);
  const positive = n => Number.isSafeInteger(n) && n > 0;
  const nf = new Intl.NumberFormat('ru-RU');
  const rangeLabel = (first, last) => [first, last !== first ? last : null].filter(Boolean).join(' – ');
  function feedDetail(item) {
    return [item.label || item.source, positive(item.count) && nf.format(item.count) + ' сделок', rangeLabel(item.from, item.to)].filter(Boolean).join(' · ');
  }
  function localBadge(label) {
    const name = String(label || '');
    if (/демо|demo/i.test(name)) return 'Демо';
    if (/ProfitChart/i.test(name)) return 'ProfitChart';
    if (/^Диск · MOEX ISS Promo · /i.test(name)) return 'Диск · ISS';
    if (/ISS.*архив 4/i.test(name)) return 'ISS · архив 4';
    if (/ISS.*Promo/i.test(name)) return 'ISS · снимок';
    if (/ISS/i.test(name)) return 'ISS';
    if (/Финам|Finam/i.test(name)) return 'Снимок Finam';
    if (/CSV/i.test(name)) return 'CSV';
    if (/снимок|хранилище/i.test(name)) return 'Снимок';
    return 'Тики';
  }
  function describe(ticker, context) {
    const { current, inventory = [], saved = [], archive = [], chart, live, iss, multi, recorder } = context;
    const active = chart?.ticker === ticker && positive(chart.count);
    const sameState = current?.ticker === ticker && positive(current.count);
    const local = sameState && (!current.kind || current.kind === 'local') ? current : null;
    const memory = inventory.find(row => row?.ticker === ticker && positive(row.count));
    const disk = saved.find(row => row?.ticker === ticker && positive(row.count));
    const builtin = archive.find(row => row[0] === ticker && positive(row[3]));
    const liveItem=live?.active&&live?.byTicker?.[ticker];
    if(liveItem){
      const flowing=live.phase==='streaming' && !liveItem.error && positive(liveItem.count) && positive(liveItem.updates);
      return {active,kind:flowing?'loaded':positive(liveItem.count)?'memory':'empty',badge:liveItem.error?'Ошибка Finam':flowing?'Finam · поток':live.phase==='retrying'?'Переподключение':'Ожидание Finam',detail:[(active?'Активный график':'Фоновая подписка')+' · '+live.phase,positive(liveItem.count)?nf.format(liveItem.count)+' сделок':'Новые сделки пока не получены',liveItem.lastTime,liveItem.error].filter(Boolean).join(' · ')};
    }
    if(iss?.active&&iss.ticker===ticker){
      const flowing=positive(iss.count)&&!['error','paused','waiting','loading'].includes(iss.phase);
      return {active,kind:flowing?'loaded':positive(iss.count)?'memory':'empty',badge:iss.phase==='paused'?'Пауза ISS':flowing?'ISS Promo · опрос':'Ожидание ISS',detail:[iss.message||'Запрос сделок ISS Promo',positive(iss.count)?nf.format(iss.count)+' сделок':'Новые сделки пока не получены',iss.sessionDate||''].filter(Boolean).join(' · ')};
    }
    const multiItem = multi?.active && multi?.byTicker?.[ticker];
    if(multiItem) {
      const recording = positive(multiItem.count) && !['error','paused','waiting','loading','stopped','denied'].includes(multi.phase);
      return {active,kind:recording?'loaded':positive(multiItem.count)?'memory':'empty',badge:multi.phase==='paused'?'Пауза записи':recording?'ISS · запись':'Ожидание ISS',detail:[multi.message||'Запись четырёх контрактов независимо от графика',positive(multiItem.count)?nf.format(multiItem.count)+' записей':'Нет сохранённых сделок',multiItem.lastTime,multi.sessionDate].filter(Boolean).join(' · ')};
    }
    if (local) return { active, kind: 'loaded', badge: localBadge(local.label), detail: feedDetail(local) };
    const diskSession = preferredDisk(ticker, context);
    if (diskSession && (!memory && !disk && !builtin || isDiskLabel(current?.label)))
      return {active,kind:'disk',badge:'Диск · '+nf.format(diskSession.byTicker[ticker]),detail:'Архив MOEX ISS · сессия '+diskSession.sessionId+' · '+nf.format(diskSession.byTicker[ticker])+' сделок. Фрагмент, охват не подтверждён.'};
    if (active && (chart.provider === 'moex' || (sameState && current.kind === 'moex'))) return { active, kind: 'loaded', badge: 'MOEX', detail: 'Загружены бары MOEX: ' + nf.format(chart.count) };
    if (active && sameState && current.kind === 'archive' && builtin)
      return { active, kind: 'archive', badge: 'Архив 5М', detail: 'Встроенный архив пятиминутных баров: ' + rangeLabel(builtin[1], builtin[2]) };
    if (memory) return { active, kind: 'memory', badge: 'В памяти', detail: 'Сделки в этой вкладке: ' + feedDetail(memory) };
    if (disk) return { active, kind: 'saved', badge: 'Сохранено', detail: 'Локальный снимок: ' + feedDetail({ ...disk, from: disk.day, to: disk.day }) };
    if (builtin) return { active, kind: 'archive', badge: 'Архив 5М', detail: 'Встроенный архив пятиминутных баров: ' + rangeLabel(builtin[1], builtin[2]) };
    return { active, kind: 'empty', badge: 'Нет данных', detail: 'Для этого контракта нужен источник данных' };
  }
  const isDiskLabel = label => /^Диск · MOEX ISS Promo · \d{4}-\d{2}-\d{2}$/.test(String(label||''));
  function preferredDisk(ticker,context) {
    const sessions=context.recorder?.sessions;
    if(!Array.isArray(sessions))return null;
    const label=context.current?.label;
    const sid=isDiskLabel(label)?label.slice(-10):null;
    return sessions.find(s=>(!sid||s.sessionId===sid)&&positive(s.byTicker?.[ticker]))||null;
  }
  function nextFocus(index, key, size) {
    if (key === 'Home') return 0;
    if (key === 'End') return size - 1;
    if (key === 'ArrowLeft') return (index - 1 + size) % size;
    if (key === 'ArrowRight') return (index + 1) % size;
    return null;
  }
  if (typeof document === 'undefined') {
    globalThis.siWorkspaceMath = { contracts, describe, nextFocus, preferredDisk, isDiskLabel };
    return;
  }
  const toolsBar = document.querySelector('#tools');
  if (!toolsBar || document.getElementById('market-workspaces')) return;
  const el = (tag, cls, value) => {
    const e = document.createElement(tag); if (cls) e.className = cls;
    if (value) e.textContent = value; return e;
  };
  const names = new Map(contracts.map(c => [c.ticker, c.name]));
  const root = el('section', 'mw');
  root.id = 'market-workspaces'; root.setAttribute('aria-label', 'Быстрый выбор инструмента');
  const group = el('div', 'mw-contracts');
  group.setAttribute('role', 'group'); group.setAttribute('aria-label', 'Четыре закреплённых контракта');
  const utilities = el('div', 'mw-actions');
  const message = el('span', 'mw-sr'); message.setAttribute('role', 'status');
  root.append(group, utilities, message); toolsBar.before(root);
  let saved = [], updated = false, vaultRevision = 0, pending = '', recorder=null, diskTimer=0, diskRev=0;
  // Read only role, ticker and bar count from the chart; loading a new selector is
  // not in itself a successful instrument change, including when a source dialog opens.
  function context() {
    const feed = window.siLocalFeed;
    return {
      current: feed?.getState?.(), inventory: feed?.inventory?.() || [], saved,
      archive: typeof catalog !== 'undefined' && Array.isArray(catalog) ? catalog : [],
      live: window.siFinamLive?.getState?.(),
      iss: window.siISSLive?.getState?.(),
      multi: window.siISSMulti?.getState?.(), recorder,
      chart: { ticker: typeof contract === 'string' ? contract : '', count: typeof bars !== 'undefined' ? bars.length : 0, provider: typeof online !== 'undefined' && online ? 'moex' : '' }
    };
  }
  const controls = [];
  function paint() {
    const state = context();
    controls.forEach(({ code, button, badge }) => {
      const row = describe(code, state);
      const waiting = pending === code;
      button.dataset.availability = row.kind;
      button.setAttribute('aria-pressed', String(row.active));
      button.setAttribute('aria-busy', String(waiting));
      badge.textContent = waiting ? 'Загрузка…' : row.badge;
      button.title = [code + ' · ' + names.get(code), row.detail].join('\n');
      button.setAttribute('aria-label', [code, names.get(code), row.detail].join('. '));
    });
  }
  function queuePaint() {
    if (updated) return; updated = true;
    queueMicrotask(() => { updated = false; paint(); });
  }
  async function inventoryChange() {
    const rev = ++vaultRevision;
    try {
      const list = await window.siTickVault?.list?.();
      if (rev !== vaultRevision) return;
      saved = Array.isArray(list) ? list : [];
    } catch { if (rev !== vaultRevision) return; saved = []; }
    queuePaint();
  }
  function tell(text) {
    message.textContent = text;
    if (typeof notify === 'function') notify(text);
  }
  async function activate(code) {
    if (pending) return; // Prevent out-of-order loads without stealing keyboard focus.
    const action = window.siLocalFeed?.switchTicker;
    if (typeof action !== 'function') return tell('Переключение недоступно. Используйте список контрактов в шапке.');
    pending = code; paint();
    try {
      const info=context(), diskSession=preferredDisk(code,info);
      const shouldLoadDisk=!!diskSession && (isDiskLabel(info.current?.label)||describe(code,info).kind==='disk');
      if(shouldLoadDisk && typeof window.siDiskRecorder?.loadTicker==='function'){
        await window.siDiskRecorder.loadTicker(code,diskSession.sessionId);
      } else if(isDiskLabel(info.current?.label)&&!diskSession&&code!==info.current?.ticker) {
        return tell('В выбранной дисковой сессии этого контракта пока нет. Откройте «Автозапись» или выберите другой источник.');
      } else await action(code);
      if (context().chart.ticker === code) message.textContent = 'График: ' + code;
    } catch (e) { tell(e?.message || 'Не удалось переключить контракт.'); }
    finally { pending = ''; paint(); }
  }
  for (const [i, { ticker, name }] of contracts.entries()) {
    const button = el('button', 'mw-contract'); button.type = 'button'; button.dataset.ticker = ticker;
    const code = el('b', 'mw-code', ticker), badge = el('span', 'mw-badge'), text = el('span', 'mw-name', name);
    button.append(code, badge, text); group.append(button); controls.push({ code: ticker, button, badge });
    button.addEventListener('click', () => activate(ticker));
    button.addEventListener('keydown', e => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const next = nextFocus(i, e.key, contracts.length);
      if (next !== null) { e.preventDefault(); controls[next].button.focus(); }
    });
  }
  const ns = 'http://www.w3.org/2000/svg';
  function utility(key, label, title, path) {
    const btn = el('button', 'mw-tool'); btn.type = 'button'; btn.title = title;
    const icon = document.createElementNS(ns, 'svg'); icon.setAttribute('viewBox', '0 0 24 24'); icon.setAttribute('aria-hidden', 'true');
    const ink = document.createElementNS(ns, 'path'); ink.setAttribute('d', path); icon.append(ink);
    btn.append(icon, document.createTextNode(label)); utilities.append(btn);
    btn.addEventListener('click', () => {
      const action = window.siUpgradeActions?.[key];
      if (typeof action === 'function') action();
      else tell('Раздел пока недоступен. Обновите страницу.');
    });
  }
  utility('footprint', 'Footprint', 'Сделки внутри свечи по ценам', 'M4 5h7v4H4z M14 5h6 M4 12h7 M14 11h6v4h-6z M4 17h7v3H4z M14 19h6');
  utility('finamLive','Finam','Поток сделок по четырём контрактам, только чтение','M3 16l5-6 4 4 7-8 M18 6h3v3');
  utility('issBackfill','ISS','Сверка и догрузка фрагмента сделок биржи','M4 5h16v5H4z M4 14h16v5H4z M17 7h1 M17 16h1');
  utility('issMulti','Запись 4','AlgoPack Promo: одновременная запись четырёх контрактов','M3 5h8v6H3z M13 5h8v6h-8z M3 13h8v6H3z M13 13h8v6h-8z');
  utility('tradeStatsCheck','Сверка','Проверка полноты тиков против TradeStats','M4 5h16 M4 10h10 M4 15h7 M12 17l3 3 6-7');
  utility('orderbook','Стакан','Биржевой снимок глубины до 20 уровней каждой стороны','M3 5h8 M3 10h5 M3 15h7 M14 5h7 M16 10h5 M12 15h9');
  utility('futoiLayer','ФИЗ/ЮР','Независимый слой открытых позиций AlgoPack','M3 20v-7h4v7 M10 20V4h4v16 M17 20v-11h4v11');
  utility('archiveVault', 'Хранилище', 'Снимки сделок на этом устройстве', 'M3 4h18v5H3z M5 10v10h14V10 M10 13h4');
  async function diskRefresh(){
    clearTimeout(diskTimer);const rev=++diskRev;
    if(document.hidden||typeof window.siDiskRecorder?.peek!=='function')return;
    try{const data=await window.siDiskRecorder.peek();if(rev!==diskRev)return;recorder=data;}
    catch{if(rev!==diskRev)return;recorder=null;}
    queuePaint();
    if(!document.hidden)diskTimer=setTimeout(diskRefresh,20000);
  }
  document.addEventListener('visibilitychange',()=>{clearTimeout(diskTimer);++diskRev;if(!document.hidden)void diskRefresh();});
  window.addEventListener('load',()=>void diskRefresh(),{once:true});
  window.addEventListener('si-disk-recorder-changed',()=>void diskRefresh());
  paint(); inventoryChange();
  window.addEventListener('si-feed-changed', queuePaint);
  window.addEventListener('si-finam-live-changed', queuePaint);
  window.addEventListener('si-iss-live-changed', queuePaint);
  window.addEventListener('si-iss-multi-changed', queuePaint);
  window.addEventListener('si-vault-changed', inventoryChange);
  // Archive and AlgoPack updates also work through the original 29-contract selector.
  const tickerSelect = document.querySelector('#ticker');
  tickerSelect?.addEventListener('change', queuePaint);
  const observer = new MutationObserver(queuePaint);
  for (const node of [document.querySelector('#count'), document.querySelector('#source'), tickerSelect]) {
    if (node) observer.observe(node, { childList: true, subtree: true, characterData: true });
  }
})();
