/* Replay never exchanges orders, contacts a provider, saves data, or modifies the parent chart. */
(() => {
  'use strict';const m=globalThis.siHistoryCoreV24;if(!m||typeof document==='undefined')return;
  const typeNames={all:'Все опционы',weekly:'Недельные',monthly:'Месячные',quarterly:'Квартальные',future:'Фьючерсы Si'};
  const withNode=(tag,txt)=>{const n=document.createElement(tag);if(txt!=null)n.textContent=String(txt);return n;};
  const fm=x=>x==null?'—':Number(x).toLocaleString('ru-RU',{maximumFractionDigits:6});
  let dlg,rec,run,timer=null,tickAt=0,held=0,picked=null,serial=0;
  const q=k=>dlg.querySelector('[data-h="'+k+'"]');
  const message=t=>{q('message').textContent=t;};
  const formTime=t=>m.stamp(t), pretty=t=>m.stamp(t).replace('T',' ');
  function current(){
    if(typeof contract!=='string'||!contract||typeof bars==='undefined'||typeof tf==='undefined'||tf!==5||!Array.isArray(bars))throw Error('На основном графике нет загруженных M5. Выберите таймфрейм 5М или откройте файл.');
    const now=Date.now(),isDemo=globalThis.siReleaseMarkerDemo?.active?.()===true;
    const bs=bars.filter(b=>m.time(b.t)<=now).map(b=>({close:b.t,open:b.o,high:b.h,low:b.l,last:b.p,volume:b.v}));
    return {format:'si-replay-v1',underlying:contract,demo:isDemo,series:[{id:contract,type:'future',expiry:null}],bars:bs,layers:[]};
  }
  function stop(){if(timer!=null){clearInterval(timer);timer=null;}if(dlg)q('play').textContent='▶ Пуск';}
  function controls(on){for(const k of ['play','step','speed','clock','go','slider','exit','long','short','manual','clear'])q(k).disabled=!on;}
  function configure(){q('load').disabled=!rec||!q('contract').value||!!run;for(const k of ['source','type','contract','start','end','refresh','file'])q(k).disabled=!!run;}
  function series(){
    const a=rec?m.list(rec,q('type').value):[];q('contract').replaceChildren(...a.map(s=>new Option(s.id+(s.expiry?' · '+s.expiry:' · без указанной экспирации'),s.id)));
    if(!a.length)q('contract').append(new Option('Нет записанных серий',''));
    configure();
  }
  function selectRecord(){
    stop();run=null;rec=null;controls(false);q('output').hidden=true;
    try{const source=q('source').value;
      if(source==='file'&&!picked)throw Error('Выберите локальный JSON: он читается только в браузере.');
      rec=m.decode(source==='chart'?current():source==='demo'?m.demo():picked);
      q('type').value=source==='demo'?'all':'future';
      q('type').options[q('type').options.length-1].textContent=/^Si/i.test(rec.underlying)?'Фьючерсы Si':'Базовый фьючерс';
      const min=formTime(rec.bars[0].at),max=formTime(m.endTime(rec));
      for(const k of ['start','end']){q(k).min=min;q(k).max=max;}q('start').value=min;q('end').value=max;
      message((rec.demo?'ДЕМО · ':'')+(source==='chart'?'Снимок текущего графика M5. Время публикации OHLC неизвестно. Для кластеров, Ф/Ю, счетов или опционов нужны отдельные записанные снимки.':'Доступны только серии и события, присутствующие в этой записи.'));
    }catch(e){message(e.message);q('start').value=q('end').value='';}
    series();
  }
  function load(){try{
      const k=q('contract').value,a=m.time(q('start').value),z=m.time(q('end').value);
      run=m.newRun(rec,k,a,z);q('output').hidden=false;controls(true);configure();
      q('clock').min=formTime(a);q('clock').max=formTime(z);q('slider').min='0';q('slider').max=String(z-a);q('slider').step='1000';
      message((rec.demo?'ДЕМО · ':'')+'Изолированный просмотр записи. Публикации после виртуального времени не показываются. Заявки не отправляются.');render();
    }catch(e){message(e.message);}
  }
  function plot(bs){
    const svg=q('svg'),hist=bs.slice(-150);svg.replaceChildren();
    if(!hist.length)return;const lo=hist.reduce((n,b)=>Math.min(n,b.low),Infinity),hi=hist.reduce((n,b)=>Math.max(n,b.high),-Infinity),w=Math.max(m.STEP,hist.at(-1).at-hist[0].at),y=p=>119-108*(p-lo)/(hi-lo||1);
    const path=document.createElementNS('http://www.w3.org/2000/svg','path');let prev=null;
    const d=hist.map(b=>{const cmd=prev!=null&&b.at-prev===m.STEP?'L':'M';prev=b.at;const x=8+982*(b.at-hist[0].at)/w;return cmd+x.toFixed(2)+' '+y(b.last).toFixed(2)+' l.2 0';}).join(' ');path.setAttribute('d',d);svg.append(path);
  }
  function render(){
    if(!run)return;const v=m.view(run),last=v.last,at=run.now;
    q('clock').value=formTime(at);q('slider').value=String(at-run.start);
    q('summary').textContent=(rec.demo?'ДЕМО · ':'')+rec.underlying+' · закрытых видимых M5: '+v.visible.length+(last?' · последнее закрытие '+pretty(last.at)+' МСК · '+fm(last.last)+(last.retrospective?' · время публикации OHLC неизвестно':''):' · ещё нет опубликованных баров');
    plot(v.visible);const p=q('panels');p.replaceChildren();
    const card=(title,val,stamp)=>{const n=withNode('div');n.append(withNode('b',title),withNode('span',val),withNode('small',stamp||''));p.append(n);};
    for(const [k,title] of [['clusters','Кластеры · цена : объём'],['accounts','Счета · ФИЗ L/S, ЮР L/S'],['positions','Позиции · ФИЗ L/S, ЮР L/S'],['options','Опцион · bid / ask']]){
      const l=v.layers[k];if(!l){card(title,'Нет записи для текущей M5');continue;}
      const val=k==='clusters'?l.data.slice(0,8).map(([p,n])=>fm(p)+': '+fm(n)).join(' · ')+(l.data.length>8?' …':''):l.data.map(fm).join(' / ');
      card(title,val,'Снимок '+pretty(l.at)+' · опубликован '+pretty(l.pub));
    }
    const pos=v.book.at(-1),isOpen=!!pos&&pos.exit==null;
    q('position').textContent=!pos?'Учебных позиций нет.':(pos.side==='long'?'Лонг':'Шорт')+' · вход '+fm(pos.open)+' в '+pretty(pos.enter)+(isOpen?' · открыта; автоматического закрытия нет':' · вручную закрыта по '+fm(pos.close)+' в '+pretty(pos.exit));
    const priced=run.id===rec.underlying?!!last&&at-last.at<m.STEP:!!v.layers.options;
    const editable=run.actionsAt===null||at>=run.actionsAt;q('long').disabled=q('short').disabled=!priced||isOpen||!editable;
    q('manual').disabled=!isOpen||!priced||!editable;q('step').disabled=q('play').disabled=at>=run.end;
    if(at>=run.end)stop();
  }
  function exit(){stop();run=null;controls(false);q('output').hidden=true;configure();message('Просмотр завершён. Основной график не изменён.');}
  function act(op,side){stop();try{m.manual(run,op,side);render();}catch(e){message(e.message);}}
  function play(){if(!run)return;if(timer!=null){stop();return;}tickAt=performance.now();held=run.now;q('play').textContent='Ⅱ Пауза';
    timer=setInterval(()=>{if(!run||!dlg.open){stop();return;}const now=Math.min(run.end,held+Math.floor((performance.now()-tickAt)*Number(q('speed').value)/1000)*1000);if(now!==run.now){m.seek(run,now);render();}},200);}
  function init(){
    dlg=withNode('dialog');dlg.id='si-hist24';dlg.setAttribute('aria-label','Архив и виртуальное время');
    dlg.innerHTML='<header><b>История · плеер записи</b><button data-h="x" aria-label="Закрыть окно">×</button></header>'+
      '<div class="h24-row"><label>Запись<select data-h="source"><option value="chart">Текущий график M5</option><option value="file">Локальный файл</option><option value="demo">Учебные серии (ДЕМО)</option></select></label><label>Архив JSON<input data-h="file" type="file" accept=".json,application/json"></label><button data-h="refresh">Обновить список</button></div>'+
      '<div class="h24-row"><label>Тип серии<select data-h="type"></select></label><label>Контракт / экспирация<select data-h="contract" aria-label="Опционная серия и экспирация"></select></label></div>'+
      '<div class="h24-row"><label>Начать воспроизведение МСК<input data-h="start" type="datetime-local" step="1"></label><label>История до даты МСК<input data-h="end" type="datetime-local" step="1"></label><button data-h="load">Открыть историю</button></div>'+
      '<p data-h="message" role="status"></p><div class="h24-box"><div class="h24-row"><button data-h="play">▶ Пуск</button><button data-h="step">Следующий бар</button><label>Скорость ×<select data-h="speed"><option>1</option><option>5</option><option>30</option><option>120</option></select></label><label>Виртуальное время МСК<input data-h="clock" type="datetime-local" step="1"></label><button data-h="go">Перейти</button></div><div class="h24-row"><input data-h="slider" type="range" aria-label="Позиция плеера"><button data-h="exit">Выйти из истории</button></div></div>'+
      '<section data-h="output" hidden><p data-h="summary"></p><svg data-h="svg" viewBox="0 0 1000 130" preserveAspectRatio="none" role="img" aria-label="Только доступные закрытия, с разрывами"></svg><div data-h="panels"></div><div class="h24-box"><b>Учебная конструкция · без заявок</b><p data-h="position"></p><div class="h24-row"><button data-h="long">Учебный лонг</button><button data-h="short">Учебный шорт</button><button data-h="manual">Закрыть вручную</button><button data-h="clear">Очистить конструкцию</button></div></div></section>';
    document.body.append(dlg);for(const [v,t] of Object.entries(typeNames))q('type').add(new Option(t,v));
    q('source').onchange=()=>{++serial;selectRecord();};q('refresh').onclick=selectRecord;q('type').onchange=series;q('contract').onchange=configure;
    q('file').onchange=async e=>{const seq=++serial,f=e.target.files[0];if(!f)return;try{if(f.size>8000000)throw Error('Максимальный размер архива: 8 МБ.');const parsed=JSON.parse(await f.text());if(seq!==serial||!dlg.open||run)return;m.decode(parsed);picked=parsed;q('source').value='file';selectRecord();}catch(err){if(seq===serial)message(err.message);}finally{q('file').value='';}};
    q('load').onclick=load;q('play').onclick=play;q('step').onclick=()=>{stop();m.step(run);render();};
    q('speed').onchange=()=>{if(timer!=null){stop();play();}};
    q('go').onclick=()=>{stop();const a=m.time(q('clock').value);if(!Number.isFinite(a)||a<run.start||a>run.end)return message('Время вне выбранного диапазона.');m.seek(run,a);render();};
    q('slider').oninput=e=>{stop();m.seek(run,run.start+Number(e.target.value));render();};
    q('exit').onclick=exit;q('long').onclick=()=>act('open','long');q('short').onclick=()=>act('open','short');q('manual').onclick=()=>act('close');
    q('clear').onclick=()=>{stop();run.book=[];run.actionsAt=null;render();};q('x').onclick=()=>dlg.close();
    dlg.addEventListener('close',()=>{++serial;exit();});
  }
  function open(){if(!dlg)init();if(dlg.open)return;dlg.showModal();selectRecord();}
  globalThis.siHistoryV24=Object.freeze({open});
  const link=document.getElementById('history');if(link)link.addEventListener('click',e=>{e.preventDefault();e.stopImmediatePropagation();open();},true);
})();
