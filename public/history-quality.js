/* Local history inspection. A stored version, source, tick fragment and 5M bar are not interchangeable. */
(() => {
  'use strict';
  const dateOK=s=>typeof s==='string'&&/^\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
  const timeRe=/^([01]\d|2[0-3]):([0-5]\d):([0-5]\d)(?:[.,](\d{1,9}))?$/;
  function val(x){if(typeof x!=='number'&&typeof x!=='string'||typeof x==='string'&&!x.trim())return null;const n=Number(x);return Number.isFinite(n)?n:null}
  const known=(x,min=-Infinity)=>{const n=val(x);return n!==null&&n>=min};
  function origin(value){
    const s=String(value||'').trim();
    if(!s)return 'Не указан';
    const isDemo=/\bDEMO\b|демо/i.test(s),prefix=/тик-архив/i.test(s)?'Тик-архив · ':'';
    const src=/ProfitChart/i.test(s)?'ProfitChart':/Finam|Финам/i.test(s)&&/ISS/i.test(s)?'Finam + ISS':/FINAM|Финам/i.test(s)?'Finam':/ISS/i.test(s)?(/Promo/i.test(s)?'MOEX ISS Promo':'MOEX ISS'):/CSV/i.test(s)?'CSV':/Архив Si/i.test(s)?'Встроенный архив Si':/AlgoPack|MOEX|Мосбирж/i.test(s)?'MOEX AlgoPack':/QUIK|квик/i.test(s)?'QUIK':isDemo?'Демо':'Другой источник';
    return prefix+src+(isDemo&&src!=='Демо'?' · демо':'');
  }
  function base(){return {count:0,sideKnown:0,oiKnown:0,deltaKnown:0,futoiKnown:0,unknownVolume:0,volume:0,volumeKnown:0,marked:0,flagKnown:0,sessionKnown:0,first:null,last:null,pauses:0,longestPauseSeconds:null,backwards:0,sessions:new Set(),sources:new Set()}}
  const idle=()=>new Promise(resolve=>setTimeout(resolve,0));
  const inc=(s,k,b)=>{if(b)s[k]++};
  function bounds(s,t){if(s.first===null||t<s.first)s.first=t;if(s.last===null||t>s.last)s.last=t}
  function publish(s){return {...s,sessions:[...s.sessions].sort(),sources:[...s.sources].sort()}}
  async function analyse(rows,{kind='ticks',from='',to='',shape='normal',alive=()=>true,pause=idle,chunk=2048}={}){
    if(!Array.isArray(rows)||!['ticks','bars'].includes(kind))throw Error('Неверный формат истории.');
    if(from&&!dateOK(from)||to&&!dateOK(to)||from&&to&&from>to)throw Error('Проверьте границы дат.');
    const total=base(),days=new Map(),dateCache=new Map(),sources=new Map();let invalid=0,outside=0,previous=null;
    const valid=s=>{if(!dateCache.has(s))dateCache.set(s,dateOK(s));return dateCache.get(s)};
    const names=s=>{if(!sources.has(s))sources.set(s,origin(s));return sources.get(s)};
    chunk=Math.max(1,Math.min(4096,Math.floor(chunk)||2048));
    for(let i=0;i<rows.length;i++){
      if(i%chunk===0){await pause();if(!alive())throw Error('Отменено.')}
      const r=rows[i], tick=kind==='ticks',native=shape==='terminal';
      const day=tick?(native?r?.day:r?.tradedate):typeof r?.[0]==='string'?r[0].slice(0,10):null;
      if(typeof day!=='string'||!valid(day)){invalid++;previous=null;continue}
      if(from&&day<from||to&&day>to){outside++;previous=null;continue}
      const time=tick?String(native?r.t?.slice(11)||'':r.tradetime||''):String(r[0].slice(11))+':00';
      const m=timeRe.exec(time),endOfDay=!tick&&time==='24:00:00';
      if(!m&&!endOfDay){invalid++;previous=null;continue}
      const mark=endOfDay?'24:00:00':time.slice(0,8)+(m[4]?'.'+m[4].padEnd(9,'0'):'');
      const stamp=day+' '+mark,d=days.get(day)||base();if(!days.has(day))days.set(day,d);
      if(tick){
        const src=names(r.source||''),sess=!native&&typeof r.trade_session_date==='string'&&valid(r.trade_session_date)?r.trade_session_date:null,
          side=native?r.side:r.buysell,sideYes=side==='S'||side==='B',oiYes=known(native?r.oi:r.openposition,0),deltaYes=known(native?r.d:r.oi_delta),
          qty=val(native?r.v:r.quantity),flag=!native&&typeof r.gap_before==='boolean',ms=((+m[1]*60 + +m[2])*60 + +m[3])*1000+Number((m[4]||'').padEnd(3,'0').slice(0,3));
        const elapsed=previous&&previous.day===day&&previous.sess===sess&&previous.src===src?ms-previous.ms:null;
        for(const s of [d,total]){
          s.count++;bounds(s,stamp);inc(s,'sideKnown',sideYes);inc(s,'oiKnown',oiYes);inc(s,'deltaKnown',deltaYes);
          if(qty!==null&&qty>0){s.volume+=qty;s.volumeKnown++;if(!sideYes)s.unknownVolume+=qty}
          inc(s,'flagKnown',flag);inc(s,'marked',flag&&r.gap_before===true);if(sess){s.sessions.add(sess);s.sessionKnown++}s.sources.add(src);
          if(elapsed!==null){if(elapsed<0)s.backwards++;else{if(elapsed>=300000)s.pauses++;s.longestPauseSeconds=Math.max(s.longestPauseSeconds??0,elapsed/1000)}}
        }
        previous={day,sess,src,ms};
      }else{
        const side=known(r[6],0)&&known(r[7],0),oi=known(r[9],0),delta=oi&&known(r[8],0),
          futoi=r.length>=18&&r.slice(10,18).every(v=>known(v,0));
        for(const s of [d,total]){s.count++;bounds(s,stamp);inc(s,'sideKnown',side);inc(s,'oiKnown',oi);inc(s,'deltaKnown',delta);inc(s,'futoiKnown',futoi)}
      }
    }
    if(!alive())throw Error('Отменено.');
    return {kind,from:from||null,to:to||null,inspected:rows.length,invalid,outside,total:publish(total),days:[...days].sort(([a],[b])=>b.localeCompare(a)).map(([day,s])=>({day,...publish(s)}))};
  }
  const route=mode=>mode==='separate'?'4 курсора':mode==='market'?'рыночный курсор':'маршрут неизвестен';
  function inventory({catalogue=[],vault=[],memory=[],iss=[]}={}){
    const out=[];
    for(const x of catalogue){if(!Array.isArray(x)||!/^Si[HMUZ]\d{1,2}$/.test(x[0])||!dateOK(x[1])||!dateOK(x[2]))continue;
      out.push({kind:'bars',ticker:x[0],source:'Встроенный архив Si',from:x[1],to:x[2],dateType:'Календарные',count:x[3],unit:'баров 5М'});}
    for(const m of vault)out.push({kind:'vault',id:m.id,ticker:m.ticker,source:origin(m.source),from:m.day,to:m.day,dateType:'Календарные',count:m.count,unit:'сделок',first:m.first,last:m.last,sideKnown:m.sideKnown,oiKnown:m.oiKnown,deltaKnown:m.deltaKnown,savedAt:m.savedAt});
    for(const m of memory)out.push({kind:'memory',ticker:m.ticker,source:origin(m.label),from:m.from,to:m.to,dateType:'Календарные',count:m.count,unit:'сделок',sideKnown:m.sideKnown,deltaKnown:m.oiKnown}); // This API's "oiKnown" counts DELTAS, not OI values.
    for(const m of iss){if(!dateOK(m.sessionDate))continue;for(const [ticker,v] of Object.entries(m.byTicker||{}))if(v?.count>0)out.push({kind:'iss',ticker,source:'MOEX ISS Promo · '+route(m.mode),from:m.sessionDate,to:m.sessionDate,dateType:'Торговая сессия',count:v.count,last:v.lastTime,unit:'сделок',interruptions:m.interruptions})}
    return out.sort((a,b)=>String(b.to).localeCompare(String(a.to))||a.ticker.localeCompare(b.ticker)||(b.savedAt||0)-(a.savedAt||0));
  }
  function match(rows,{ticker='',kind='',from='',to=''}={}){return rows.filter(r=>(!ticker||r.ticker===ticker)&&(!kind||r.kind===kind)&&(!from||r.to>=from)&&(!to||r.from<=to))}
  const api={analyse,inventory,match,origin};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  if(typeof window==='undefined'||typeof document==='undefined')return;
  const kinds={bars:'Встроенные 5М',vault:'Снимки тиков',memory:'В памяти вкладки',iss:'Архив сессий ISS'};
  const E=(tag,txt,cls)=>{const n=document.createElement(tag);if(txt!=null)n.textContent=txt;if(cls)n.className=cls;return n};
  const b=(title,fn)=>{const n=E('button',title);n.type='button';n.onclick=fn;return n};
  const nf=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2}),fmt=n=>typeof n==='number'&&Number.isFinite(n)?nf.format(n):'—';
  const clock=t=>!t?'—':t.replace(/(\.\d*?[1-9])0+$/,'$1').replace(/\.0+$/,'');
  const rate=(n,d)=>!d||!Number.isFinite(n)?'—':fmt(100*n/d)+'%';
  const title=(s)=>E('h3',s),small=(s)=>E('p',s,'hq-note'),opts=(sel,list)=>{for(const [v,t] of list)sel.add(new Option(t,v))};
  const grid=(children,cls='hq-cards')=>{const el=E('div',null,cls);el.append(...children);return el};
  const card=(label,main,help)=>{const el=E('div',null,'hq-card');el.append(E('small',label),E('b',main),E('span',help));return el};
  const field=(txt,node)=>{const el=E('label',txt);el.append(node);return el};
  const itemCount=(s,kind)=>fmt(s.count)+(kind==='ticks'?' сделок':' баров 5М');
  function table(cols,rows){const wrap=E('div',null,'hq-tablewrap'),tab=E('table'),head=E('thead'),hdr=E('tr'),body=E('tbody');for(const c of cols){const th=E('th',c);th.scope='col';hdr.append(th)}head.append(hdr);tab.append(head,body);for(const cells of rows){const row=E('tr');for(const c of cells){const td=E('td');if(c instanceof Node)td.append(c);else td.textContent=c??'—';row.append(td)}body.append(row)}wrap.append(tab);return wrap}
  function paged(host,cols,rows,render,pageSize=18){let pg=0;const show=()=>{host.replaceChildren();if(!rows.length){host.append(small('По этим условиям данных нет.'));return}
    const pages=Math.ceil(rows.length/pageSize);host.append(table(cols,rows.slice(pg*pageSize,(pg+1)*pageSize).map(render)));if(pages===1)return;
    const prev=b('Назад',()=>{pg--;show()}),next=b('Далее',()=>{pg++;show()});prev.disabled=pg<=0;next.disabled=pg>=pages-1;host.append(grid([prev,E('span',(pg+1)+' / '+pages),next],'hq-page'));};show()}
  let dialog,body,state,tabChart,tabList,gen=0,last=null,choice={ticker:'',kind:'',from:'',to:''},mode='';
  const active=n=>dialog?.open&&n===gen;
  const status=s=>{state.textContent=s};
  function download(report){const file={format:'si-history-quality-v1',generatedAt:report.at,source:report.source,ticker:report.ticker,scope:report.scope,completeSession:null,notes:['Только наблюдаемые записи. Полнота сессии не установлена.','Временные метки данных: МСК. Бары 5М и сделки не суммируются.'],ticks:report.ticks,bars:report.bars};
    const url=URL.createObjectURL(new Blob([JSON.stringify(file,null,2)],{type:'application/json;charset=utf-8'})),a=E('a');a.href=url;a.download='quality-'+String(report.ticker||'data').replace(/[^a-z0-9_-]/gi,'')+'-'+report.at.slice(0,10)+'.json';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),2000)}
  function reset(view,msg){mode=view;const n=++gen;last=null;body.replaceChildren();tabChart.setAttribute('aria-pressed',String(view==='chart'));tabList.setAttribute('aria-pressed',String(view!=='chart'));status(msg||'');return n}
  function section(r){
    const t=r.total,tick=r.kind==='ticks',el=E('section',null,'hq-section');
    el.append(title(tick?'Сделки · качество полей':'Бары 5М · качество агрегатов'));
    if(!t.count){el.append(small('За выбранные даты нет '+(tick?'сделок':'баров')+'.'));if(r.invalid)el.append(small('Некорректные дата/время: '+fmt(r.invalid)+'.'));return el}
    el.append(E('p',itemCount(t,r.kind)+' · '+clock(t.first)+' — '+clock(t.last)+' МСК','hq-range'));
    const stats=tick?[card('Сторона B/S',rate(t.sideKnown,t.count),'Не определена: '+fmt(t.count-t.sideKnown)+' сделок'),card('ОИ в сделке',rate(t.oiKnown,t.count),'Известно у '+fmt(t.oiKnown)+' из '+fmt(t.count)),card('ΔОИ в сделке',rate(t.deltaKnown,t.count),'Известно у '+fmt(t.deltaKnown)+' из '+fmt(t.count)),card('Объём без стороны',t.volumeKnown?fmt(t.unknownVolume):'—',t.volumeKnown?'Из '+fmt(t.volume)+' ед. известного объёма':'Объём не передан')]:[card('Объём покупок и продаж',rate(t.sideKnown,t.count),'Бары с обоими полями: '+fmt(t.sideKnown)),card('ОИ на закрытии',rate(t.oiKnown,t.count),'Известен в '+fmt(t.oiKnown)+' барах'),card('ОИ на обеих границах',rate(t.deltaKnown,t.count),'Разность доступна в '+fmt(t.deltaKnown)+' барах'),card('ФИЗ/ЮР · 8 полей',rate(t.futoiKnown,t.count),'Снимок семейства в '+fmt(t.futoiKnown)+' барах')];el.append(grid(stats));
    if(tick){
      el.append(small('Отметки источника gap_before: '+(t.flagKnown?fmt(t.marked)+' явных отметок; поле заполнено у '+fmt(t.flagKnown)+' из '+fmt(t.count):'поле не передано')+'. Интервалы ≥5 минут между соседними наблюдениями: '+fmt(t.pauses)+'; наибольшая пауза: '+(t.longestPauseSeconds===null?'нет сравнимой пары':fmt(t.longestPauseSeconds)+' с')+'.'+(t.backwards?' Нарушения порядка времени: '+fmt(t.backwards)+'.':'')));
      el.append(small('Паузы сравниваются внутри календарного дня, одной метки источника и одной даты сессии, если она указана. Пауза или скачок RECNO не доказывают потерю сделок. ΔОИ берётся только из загруженных данных. Источники в строках: '+(t.sources.join(', ')||'—')+'.'));
    }else el.append(small('Время бара — правая граница. Покрытие показывает заполненность полей, а не число тиков или полноту торгового дня. ФИЗ/ЮР — снимок семейства, не признак отдельной сделки.'));
    const rows=E('div');paged(rows,['Календарная дата','Записей','От / до, МСК',...(tick?['Дата сессии¹','Без B/S','Без ОИ','Без ΔОИ']:['Без B/S','Без ОИ закр.','Без ФИЗ/ЮР'])],r.days,d=>[d.day,fmt(d.count),clock(d.first.slice(11))+' / '+clock(d.last.slice(11)),...(tick?[(d.sessions.slice(0,3).join(', ')||'—')+(d.sessions.length>3?' и ещё '+(d.sessions.length-3):'')+(d.sessionKnown<d.count&&d.sessionKnown?' · частично':''),fmt(d.count-d.sideKnown),fmt(d.count-d.oiKnown),fmt(d.count-d.deltaKnown)]:[fmt(d.count-d.sideKnown),fmt(d.count-d.oiKnown),fmt(d.count-d.futoiKnown)])]);el.append(rows);if(tick)el.append(small('¹ Дата торговой сессии — только из поля поставщика; календарная дата её не заменяет.'));if(r.invalid)el.append(small('Строк с некорректной датой/временем: '+fmt(r.invalid)+'. В покрытие не входят.'));return el
  }
  function showReport(r,back){
    last=r;body.replaceChildren();if(back)body.append(b('← К каталогу',list));body.append(title(r.ticker+' · '+r.source),small(r.scope));if(r.bars)body.append(section(r.bars));if(r.ticks)body.append(section(r.ticks));else body.append(small('Сделок для проверки нет. Заполненность тиковых полей по свечам не оценивается.'));
    const exportBtn=b('Скачать отчёт JSON',()=>download(r));exportBtn.id='hq-export';body.append(exportBtn);status('Снимок отчёта: '+new Date(r.at).toLocaleTimeString('ru-RU')+' (время компьютера).');
  }
  function report(ticker,source,scope){return {ticker,source,scope,at:new Date().toISOString(),ticks:null,bars:null}}
  function replaying(){const el=document.getElementById('replay');return Boolean(el&&!el.hidden)}
  async function chart(){
    const n=reset('chart','Проверяем загруженные поля…');
    try{
      if(replaying()){status('Во время повтора проверка графика недоступна, чтобы не раскрыть будущие сделки.');return}
      const feed=window.siLocalFeed,fs=feed?.getState?.(),br=typeof raw!=='undefined'&&Array.isArray(raw)?raw:[],visible=typeof bars!=='undefined'&&Array.isArray(bars)?bars:[],t=typeof contract!=='undefined'?contract:fs?.ticker;
      if(!t||!visible.length){status('На графике нет загруженного периода. В каталоге можно проверить встроенный архив.');return}
      const from=visible[0].t.slice(0,10),to=visible.at(-1).t.slice(0,10),args={from,to,alive:()=>active(n)&&!replaying()},r=report(t,origin(fs?.label||'Архив Si'),'Период загруженного графика: '+from+' — '+to+' по МСК, независимо от масштаба. Это снимок, не вся биржевая сессия.');
      let tickRows=null,shape='normal';const view=feed?.qualitySnapshot?.();
      if(view?.ticker===t&&Array.isArray(view.records))tickRows=view.records;
      else if(fs?.kind==='local'){const p=feed?.exportCurrent?.();if(p?.ticker===t)tickRows=p.records}
      else if(typeof tapeTicker!=='undefined'&&tapeTicker===t&&typeof ticks!=='undefined'&&Array.isArray(ticks)&&ticks.length){tickRows=ticks;shape='terminal';r.scope+=' Отдельным блоком показан загруженный фрагмент ленты контракта; его источник и покрытие могут отличаться от баров.'}
      if(br.length)r.bars=await analyse(br,{...args,kind:'bars'});if(tickRows?.length)r.ticks=await analyse(tickRows,{...args,shape});if(active(n)&&!replaying())showReport(r,false);
    }catch{if(active(n))status(replaying()?'Проверка остановлена: включён повтор.':'Не удалось проверить источник графика. Обновите отчёт или откройте каталог.')}
  }
  function metadataDetail(x){const n=reset('detail');body.append(b('← К каталогу',list),title(x.ticker+' · '+x.source),small(kinds[x.kind]+' · '+x.dateType+': '+x.from+(x.to===x.from?'':' — '+x.to)));
    const fields=[['Объём выборки',fmt(x.count)+' '+x.unit]];if(x.first)fields.push(['Первая отметка, МСК',x.first]);if(x.last)fields.push(['Последняя отметка, МСК',x.last]);if(x.savedAt)fields.push(['Снимок сохранён (время компьютера)',new Date(x.savedAt).toLocaleString('ru-RU')]);
    for(const [k,l] of [['sideKnown','Известная сторона'],['oiKnown','Известный ОИ'],['deltaKnown','Известная ΔОИ']])if(Number.isFinite(x[k]))fields.push([l,fmt(x[k])+' / '+fmt(x.count)+' ('+rate(x[k],x.count)+')']);
    if(Number.isFinite(x.interruptions))fields.push(['Перерывы опроса всей сессии ISS',fmt(x.interruptions)]);
    body.append(table(['Поле','Значение'],fields));body.append(small('Показаны метаданные конкретной версии, без сложения с другими источниками. Неуказанное поле не означает ноль.'));
    if(x.kind==='vault'&&window.siTickVault?.readSnapshot)body.append(b('Проверить сделки снимка',()=>inspect(x)));
    if(x.kind==='vault'&&window.siTickVault?.open)body.append(b('Выбрать версию в тиковом архиве',()=>{dialog.close();window.siTickVault.open(x.ticker)}));
    if(x.kind==='iss'&&window.siISSMulti?.open)body.append(b('Открыть архив сессий ISS',()=>{dialog.close();window.siISSMulti.open(x.ticker)}));
    if(x.kind==='memory')body.append(small('Данные находятся в памяти текущей вкладки. Для разбора по дням откройте этот контракт в терминале и проверьте график.'));if(active(n))status('Карточка источника. График не изменён.');
  }
  async function inspect(x){
    const n=reset('detail','Читаем только выбранный архив…');body.append(b('← К каталогу',list));
    try{
      const r=report(x.ticker,x.source,x.kind==='bars'?'Один встроенный файл 5М. Даты ограничены фильтром каталога; основная лента не переключалась.':'Одна сохранённая версия тиков за '+x.from+'. График не изменён.'),args={from:choice.from,to:choice.to,alive:()=>active(n)};
      if(x.kind==='bars'){
        if(!/^Si[HMUZ]\d{1,2}$/.test(x.ticker))throw Error();
        const res=await fetch('data/'+encodeURIComponent(x.ticker)+'.bin',{credentials:'same-origin',mode:'same-origin',redirect:'error'});if(!res.ok||!res.body)throw Error();
        const rows=await new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).json();if(!active(n))return;
        if(!Array.isArray(rows)||rows.length!==x.count)throw Error();r.bars=await analyse(rows,{...args,kind:'bars'});
      }else{const p=await window.siTickVault.readSnapshot(x.id);if(!active(n))return;if(p?.ticker!==x.ticker||p.records?.length!==x.count)throw Error();r.ticks=await analyse(p.records,args)}
      if(active(n))showReport(r,true);
    }catch{if(active(n))status('Не удалось проверить выбранную версию. Обновите каталог и убедитесь, что файл или снимок доступен.')}
  }
  async function list(){
    const n=reset('list','Читаем описания источников без выгрузки лент…');
    try{
      const vault=window.siTickVault,iss=window.siISSMulti,issues=[];
      async function optional(fn,name){if(!fn){issues.push(name);return []}try{return await fn()}catch{issues.push(name);return []}}
      const [versions,sessions]=await Promise.all([optional(vault?.list,'тиковый архив'),optional(iss?.listCoverage||(()=>{const s=iss?.getState?.();return s?[s]:[]}),'архив ISS')]);if(!active(n))return;
      const all=inventory({catalogue:typeof catalog!=='undefined'?catalog:[],vault:versions,memory:window.siLocalFeed?.inventory?.()||[],iss:sessions});
      const t=E('select'),src=E('select'),a=E('input'),z=E('input'),listBox=E('div'),sum=E('p',null,'hq-range');a.type=z.type='date';opts(t,[['','Все контракты'],...[...new Set(all.map(x=>x.ticker))].sort().map(v=>[v,v])]);opts(src,[['','Все типы'],...Object.entries(kinds)]);
      t.value=choice.ticker;src.value=choice.kind;a.value=choice.from;z.value=choice.to;
      const redraw=()=>{choice={ticker:t.value,kind:src.value,from:a.value,to:z.value};if(choice.from&&choice.to&&choice.from>choice.to){listBox.replaceChildren();sum.textContent='Начало диапазона позже окончания.';return}
        const rows=match(all,choice);sum.textContent='Найдено: '+fmt(rows.length)+' наборов / версий. Пересекающиеся выборки не суммируются.';
        paged(listBox,['Контракт','Набор / источник','Даты','Записей',''],rows,x=>[x.ticker,kinds[x.kind]+' · '+x.source,x.from+(x.from!==x.to?' — '+x.to:'')+(x.kind==='iss'?' · сессия':''),fmt(x.count)+' '+x.unit,b(x.kind==='bars'?'Проверить':'Подробнее',()=>x.kind==='bars'?inspect(x):metadataDetail(x))]);};
      for(const ctrl of [t,src,a,z])ctrl.onchange=redraw;
      body.append(title('Локальные наборы'),small('Встроенный каталог — свечи с полями ОИ и ФИЗ/ЮР; сделки хранятся отдельно. Фильтр ищет пересечения по календарным датам, для ISS — по дате торговой сессии. «Проверить» читает один файл и не меняет график.'),grid([field('Контракт',t),field('Тип набора',src),field('С даты',a),field('По дату',z),b('Сбросить',()=>{t.value=src.value=a.value=z.value='';redraw()})],'hq-filter'),sum,listBox);redraw();
      status(issues.length?'Не удалось прочитать: '+issues.join(', ')+'. Остальные источники показаны.':!iss?.listCoverage?'ISS: показана только выбранная сессия.':'Каталог прочитан. Новые записи появятся после обновления.');
    }catch{if(active(n))status('Не удалось собрать каталог. Попробуйте обновить панель.')}
  }
  function open(){
    if(!dialog){
      dialog=E('dialog',null,'hq-dialog');dialog.id='si-history-quality';dialog.setAttribute('aria-labelledby','hq-title');const h=E('header'),tt=E('div'),heading=E('h2','История и качество');heading.id='hq-title';tt.append(E('small','ДАННЫЕ / ПРОВЕРКА'),heading);h.append(tt,b('Закрыть',()=>dialog.close()));
      tabChart=b('Текущий график',chart);tabChart.id='hq-chart';tabList=b('Каталог истории',list);tabList.id='hq-catalog';const refresh=b('Обновить',()=>mode==='chart'?chart():list());const nav=grid([tabChart,tabList,refresh],'hq-nav');state=E('p',null,'hq-state');state.setAttribute('role','status');body=E('div',null,'hq-content');dialog.append(h,nav,state,body);document.body.append(dialog);dialog.addEventListener('close',()=>{if(dialog.open)return;gen++;last=null;body.replaceChildren()});window.addEventListener('si-feed-changed',()=>{if(dialog.open&&mode==='chart'&&last)status('Источник графика обновился. Показан снимок на '+new Date(last.at).toLocaleTimeString('ru-RU')+'; нажмите «Обновить».')});window.addEventListener('si-vault-changed',()=>{if(dialog.open&&mode==='list')status('Набор снимков изменился. Нажмите «Обновить».')});
    }
    if(!dialog.open)dialog.showModal();return chart();
  }
  window.siHistoryQuality=Object.freeze({open});(window.siUpgradeActions||={}).historyQuality=open;
})();