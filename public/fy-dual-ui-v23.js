/* Data controls for the two FUTOI histograms. No automatic external request. */
(() => {
 'use strict';
 const supported=['SiH7','CRH7','CNYRUBF','USDRUBF'];
 const replaying=()=>document.getElementById('replay')?.hidden===false;
 const esc=x=>String(x??'').replace(/[<>&"']/g,k=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&#39;'}[k]));
 let generation=0;
 function show(){if(typeof bars==='undefined'||!bars.length)return;tabMode(7);}
 function open(){
   if(typeof contract!=='string'||typeof dialog!=='function')return;const ticker=contract,last=bars[Math.max(0,Math.min(limit-1,first+span-1))]?.t?.slice(0,10)||'';
   const canCache=supported.includes(ticker)&&!replaying(),seq=++generation;
   dialog('Две гистограммы ФИЗ / ЮР','<section class="fy-dual-info-v23"><p><b>ЮР сверху, ФИЗ снизу.</b> В каждой пятиминутке две колонки: слева лонг (сплошная), справа шорт (контур). <span style="color:#46d6a5">Зелёный вверх</span> — рост размера соответствующей стороны, <span style="color:#ff7786">красный вниз</span> — сокращение.</p><p>Общий масштаб обеих панелей. Светлая черта на нуле — измеренный ноль; серая точка у нижней границы — нет соседней пары; янтарная — нарушен баланс сторон FUTOI. Бледный столбец — ретроспектива без подтверждённых времени публикации/даты сессии или с пакетом, опубликованным за пределами M5. При повторе учитываются только данные, доступные к закрытию каждого M5. FUTOI относится ко всему семейству, не цене или отдельной сделке. Только 5М: на других интервалах столбцы не строятся.</p><p><label><input id="fy23-diagnostic" type="checkbox" '+(globalThis.siFyDualV23.diagnosticsEnabled()?'checked':'')+(replaying()?' disabled':'')+'> Диагностика: янтарные колонки для несбалансированных снимков (без подтверждения, только вне повтора)</label></p><p>Текущий контракт: <b>'+esc(ticker||'—')+'</b>. Используются уже загруженные снимки, проверенный архив и независимый слой FUTOI.</p><label>Дата срезов (МСК)<input id="fy23-cache-date" type="date" value="'+esc(last)+'" '+(canCache?'':'disabled')+'></label><button type="button" id="fy23-cache-load"'+(canCache?'':' disabled')+'>Прочитать локальный FUTOI</button><button type="button" id="fy23-moex"'+(replaying()?' disabled':'')+'>Подключить слой MOEX (токен)</button><button type="button" id="fy23-sources">Источники</button><p id="fy23-status" role="status">'+(replaying()?'Для загрузки выйдите из повтора.':canCache?'Загрузите сохранённые снимки за выбранный день. Запрос к бирже не выполняется.':'Для этого контракта используется имеющийся исторический архив.')+'</p></section>',true);
   const get=k=>document.getElementById(k),button=get('fy23-cache-load'),date=get('fy23-cache-date'),out=get('fy23-status');
   get('fy23-diagnostic').onchange=e=>{if(!replaying()){globalThis.siFyDualV23.setDiagnostics(e.target.checked);draw();}};
   get('fy23-moex').onclick=()=>{if(replaying())return;++generation;document.getElementById('modal').close();globalThis.siFutoiLayer?.open?.();};
   get('fy23-sources').onclick=()=>{++generation;document.getElementById('modal').close();document.getElementById('sources-hub')?.click();};
   button.onclick=async()=>{if(!canCache||button.disabled||replaying()||ticker!==contract||!/^\d{4}-\d\d-\d\d$/.test(date.value)||!globalThis.siFutoiLayer?.importHistory)return;
     const day=date.value;button.disabled=true;date.disabled=true;out.textContent='Читаю локальный файл…';
     try{const response=await fetch('/api/futoi-cache',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ticker,date:day}),redirect:'error',cache:'no-store',signal:AbortSignal.timeout(8000)});
       if(!response.ok)throw Error(response.status===404?'Локального файла по этой дате нет.':'Локальный файл недоступен (HTTP '+response.status+').');
       const data=await response.json();if(seq!==generation||!button.isConnected||!document.getElementById('modal').open||ticker!==contract||replaying())return;
       if(data.ticker!==ticker||data.date!==day||data.source!=='MOEX AlgoPack Promo · локальный исторический снимок'||!Array.isArray(data.rows)||!data.rows.length||data.rows.length>999)throw Error('Локальные данные не подтвердили источник и дату.');
       const r=globalThis.siFutoiLayer.importHistory(data.rows,ticker,day,day);globalThis.siFyDualV23.invalidate();draw();out.textContent='Принято срезов: '+r.accepted+'. Для просмотра выберите свечи этой даты и период 5М.';
     }catch(e){if(seq===generation&&out.isConnected)out.textContent=e.name==='AbortError'?'Локальный файл не ответил вовремя.':e.message;}
     finally{if(seq===generation&&button.isConnected){button.disabled=date.disabled=false;}}
   };
 }
 globalThis.siFyDualUIV23=Object.freeze({open,show});(globalThis.siUpgradeActions??={}).fyDualV23=show;
 // Some existing source imports update only metadata, without drawing a new bar.
 window.addEventListener('si-v11-futoi-changed',()=>{if(typeof mode!=='undefined'&&mode===7&&typeof draw==='function')requestAnimationFrame(()=>{if(mode===7)draw();});});
})();
