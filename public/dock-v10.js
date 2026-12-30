/* Si Cluster v10: read-only projection of the current tape and previously obtained book.
   No candle reconstruction, authentication, upstream polling or source switching here. */
(() => {
  'use strict';
  const TICKERS=['SiH7','CRH7','CNYRUBF','USDRUBF'];
  const PHASE={idle:'Не запущена',starting:'Запускается',recording:'Идёт запись',backoff:'Пауза записи',stopped:'Остановлена',error:'Ошибка записи'};
  const number=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:9});
  const msk=new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',day:'2-digit',month:'2-digit',year:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
  const fmt=x=>Number.isFinite(x)?number.format(x):'—';
  const sign=x=>x==null?'—':(x>0?'+':'')+fmt(x);
  const pos=x=>Number.isFinite(x)&&x>0, nat=x=>Number.isSafeInteger(x)&&x>=0;
  const day=x=>typeof x==='string'&&/^\d{4}-\d\d-\d\d$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x;
  const stamp=x=>typeof x==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(x)&&Number.isFinite(Date.parse(x));
  const when=x=>stamp(x)?msk.format(new Date(x))+' МСК':'—';
  const clock=/^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?$/;
  function cut(tape,ticker,tapeSymbol,replaying,edge,from='',to='') {
    if(!ticker||ticker!==tapeSymbol||!Array.isArray(tape))return [];
    if(from&&to){if(from>to)return [];if(tape.length&&(tape[0].day<from||tape.at(-1).day>to))tape=tape.filter(x=>x.day>=from&&x.day<=to);}
    if(!replaying)return tape;
    if(typeof edge!=='string'||!/^\d{4}-\d\d-\d\d (?:(?:[01]\d|2[0-3]):[0-5]\d|24:00)$/.test(edge))return [];
    // Same right-open boundary as the chart's other tape panels.
    return tape.filter(x=>typeof x?.t==='string'&&x.t.slice(0,16)<edge);
  }
  function method(label,warning) {
    if(/ProfitChart/i.test(label)||/ΔОИ из соседних значений ОИ|непрерывность подтверждена пользователем/i.test(warning))return 'estimate';
    if(/^Импорт сделок$|^Тик-архив/i.test(label)||!label)return 'asIs';
    return 'field';
  }
  function profile(tape) {
    const levels=new Map();let total=0,covered=0,volume=0;
    for(const x of tape) {
      if(!pos(x?.p)||!pos(x?.v))continue;
      let a=levels.get(x.p);if(!a){a={p:x.p,v:0,n:0,k:0,net:null};levels.set(x.p,a);}
      total++;volume+=x.v;a.v+=x.v;a.n++;
      if(Number.isFinite(x.d)){a.net=(a.net??0)+x.d;a.k++;covered++;}
    }
    const sorted=Array.from(levels.values()).sort((a,b)=>b.v-a.v||a.p-b.p);
    return {levels:sorted,total,covered,volume,poc:sorted[0]?.p??null};
  }
  function cleanBook(s) {
    if(!s||!TICKERS.includes(s.ticker)||s.source!=='MOEX ISS · AlgoPack'||s.board!=='RFUD'||!stamp(s.receivedAt)||
        !(s.tradeDate==null||day(s.tradeDate))||!(s.updateTime==null||clock.test(s.updateTime)))return null;
    const side=(rows,direction)=>{
      if(!Array.isArray(rows)||rows.length>20)return null;
      const out=[];
      for(const r of rows){
        if(!pos(r?.price)||!nat(r.quantity)||!r.quantity||(out.length&&direction*(r.price-out.at(-1).price)<=0))return null;
        out.push({price:r.price,quantity:r.quantity});
      }return out;
    };
    const bids=side(s.bids,-1),asks=side(s.asks,1);
    if(!bids||!asks||((bids.length||asks.length)&&!s.updateTime))return null;
    return {ticker:s.ticker,receivedAt:s.receivedAt,tradeDate:s.tradeDate??null,updateTime:s.updateTime??null,bids,asks};
  }
  function status(s) {
    if(!s||!Object.hasOwn(PHASE,s.state)||typeof s.running!=='boolean'||s.coverage!=='fragment'||!nat(s.rows)||
       !TICKERS.every(t=>nat(s.byTicker?.[t]))||TICKERS.reduce((v,t)=>v+s.byTicker[t],0)!==s.rows||
       (s.sessionId==null?s.sessionDate!=null:(!day(s.sessionId)||s.sessionId!==s.sessionDate))||
       (s.lastSuccessAt!=null&&!stamp(s.lastSuccessAt)))return null;
    return {phase:s.state,rows:s.rows,byTicker:Object.fromEntries(TICKERS.map(t=>[t,s.byTicker[t]])),day:s.sessionDate??null,
      last:s.lastSuccessAt??null,backlog:s.backlogPossible===true};
  }
  if(typeof document==='undefined'){globalThis.siDockMathV10={cut,method,profile,cleanBook,status};return;}
  const $=id=>document.getElementById(id);
  const el=(tag,cls='',txt)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(txt!=null)n.textContent=String(txt);return n;};
  const action=(txt,fn,cls='')=>{const b=el('button',cls,txt);b.type='button';b.addEventListener('click',fn);return b;};
  const windowSize=24,priceSize=12;
  const cacheBooks=new Map(),tabs=new Map();
  let tab='tape',root,header,value,meta,panel,paneContent,service,svcText,svcDetail,svcButton;
  let lastView=[],retained=null,statusFetched=false,pending=false,nextCheck=0,queue=false;
  const same=(a,b)=>a.length===b.length&&a.every((v,i)=>v===b[i]);
  function snapshot() {
    const ticker=typeof contract==='string'?contract:'',tape=typeof ticks!=='undefined'&&Array.isArray(ticks)?ticks:null;
    const symbol=typeof tapeTicker==='string'?tapeTicker:'',replaying=$('replay')?.hidden===false;
    const edge=replaying&&typeof bars!=='undefined'&&typeof limit!=='undefined'?String(bars[limit-1]?.t||'').slice(0,16):'';
    const origin=window.siTapeOrigin?.read?.(),label=origin?.ticker===ticker?String(origin.label||'').slice(0,110):'';
    const quality=window.siLocalFeed?.qualitySnapshot?.(),active=quality?.ticker===ticker&&quality.label===label;
    // Do not call getState on each animation/update (it scans the bar data).
    const chart=typeof bars!=='undefined'&&Array.isArray(bars)?bars:[];
    return {ticker,tape,symbol,replaying,edge,label,active,from:chart[0]?.t?.slice(0,10)||'',to:chart.at(-1)?.t?.slice(0,10)||''};
  }
  function methodOf(s) {
    const warning=s.active?window.siLocalFeed?.getState?.()?.warning||'':'';
    return method(s.label,warning);
  }
  function sourceText(s){
    if(s.replaying)return 'Повтор · '+(s.label||'источник ленты не указан');
    if(/демо|demo/i.test(s.label))return 'Демо · не рыночные данные';
    if(/опрос|поток/i.test(s.label))return 'Снимок источника: '+s.label;
    return s.label||'Источник ленты не указан';
  }
  function explain(title,detail,cta,fn){
    const box=el('div','d10-empty');
    box.append(el('div','d10-empty-mark','—'),el('h3','',title),el('p','',detail));if(cta)box.append(action(cta,fn,'d10-action'));
    return box;
  }
  function table(titles,label){const sc=el('div','d10-scroll'),t=el('table'),h=el('thead'),r=el('tr'),body=el('tbody');t.setAttribute('aria-label',label);
    for(const title of titles){const th=el('th','',title);th.scope='col';r.append(th);}h.append(r);t.append(h,body);sc.append(t);return [sc,body];}
  const cell=(x='',cls='')=>el('td',cls,x);
  function range(t) {const a=t[0]?.t||'',b=t.at(-1)?.t||'';return a.slice(0,19)+(a===b?'':' → '+(a.slice(0,10)===b.slice(0,10)?b.slice(11,19):b.slice(0,19)))+' МСК';}
  const profileAction=()=>window.siClusterLab?.open?.();
  function showTape(tape){
    const [sc,body]=table(['МСК','Цена','Лоты','Стор.'],'Последние сделки из загруженного фрагмента');
    for(let i=tape.length-1;i>=Math.max(0,tape.length-windowSize);i--){
      const x=tape[i],tr=el('tr'),m=x.side==='B'?['Куп.','d10-buy','Агрессивная покупка']:x.side==='S'?['Прод.','d10-sell','Агрессивная продажа']:['—','','Сторона неизвестна'];
      const t=cell(x.t.slice(11,19),'d10-time');t.title=x.t+' МСК'+(x.no?' · № '+x.no:'');const c=cell(m[0],m[1]);c.title=m[2];
      tr.append(t,cell(fmt(x.p)),cell(fmt(x.v)),c);body.append(tr);
    }
    return [sc,el('p','d10-help','Последние '+fmt(Math.min(tape.length,windowSize))+' из '+fmt(tape.length)+' сделок, новые сверху. «—» в стороне означает, что источник её не указал.')];
  }
  function showProfile(tape,s) {
    const m=profile(tape),kind=methodOf(s),est=kind==='estimate';
    const [sc,body]=table(['Цена','Лоты',est?'≈ ΔОИ':'ΔОИ','Охват'],'Уровни по объёму сделок');
    const peak=m.levels[0]?.v;
    for(const a of m.levels.slice(0,priceSize)){
      const tr=el('tr'),price=cell(fmt(a.p),'d10-level'),vol=cell(fmt(a.v),'d10-vol');
      if(a.p===m.poc){price.append(el('small','d10-poc','POC'));price.title='Максимум объёма; при равенстве выбрана меньшая цена';}
      vol.style.setProperty('--d10-vol',(100*a.v/peak).toFixed(2)+'%');
      const d=cell((est&&a.k?'≈':'')+sign(a.net)+(a.k&&a.k<a.n?'*':''),a.net>0?'d10-buy':a.net<0?'d10-sell':'');
      const cov=cell(fmt(a.k)+'/'+fmt(a.n),'d10-cov');cov.title='Число сделок с ΔОИ / все сделки на уровне';
      tr.append(price,vol,d,cov);body.append(tr);
    }
    const tag=el('div','d10-profile-note');tag.append(el('span','','Объём фрагмента'),el('b','',fmt(m.volume)+' лот.'));
    const note=(est?'≈ Оценка по допущению о непрерывности ленты. ':kind==='asIs'?'ΔОИ взята из импорта: способ расчёта не подтверждён. ':'ΔОИ из записей ленты, пропуски не достраиваются. ')+
      '«—» нет значения, * частичный итог. Охват: '+fmt(m.covered)+' из '+fmt(m.total)+' сделок. В таблице '+Math.min(m.levels.length,priceSize)+' из '+fmt(m.levels.length)+' цен по объёму.';
    return [tag,sc,el('p','d10-help',note),action('Открыть полный профиль',profileAction,'d10-action')];
  }
  function bookTab(s,book) {
    const open=()=>window.siOrderbook?.open?.(s.ticker);
    if(!TICKERS.includes(s.ticker))return [explain('Нет стакана этого контракта','Для просмотра доступны SiH7, CRH7, CNYRUBF и USDRUBF.')];
    if(!book)return [explain('Стакан не загружен','Для '+s.ticker+' в этой вкладке нет снимка заявок. По сделкам и свечам стакан не восстанавливается.','Открыть стакан MOEX',open)];
    const stat=el('div','d10-profile-note'),spread=book.bids.length&&book.asks.length?book.asks[0].price-book.bids[0].price:null;
    stat.append(el('span','','Спред снимка'),el('b','',fmt(spread)));
    const note=el('p','d10-help','Биржа: '+(book.tradeDate||'дата не указана')+(book.updateTime?' '+book.updateTime+' МСК':'')+'. Получен '+when(book.receivedAt)+'. Снимок независим от графика; актуальность не подтверждена.');
    if(!book.bids.length&&!book.asks.length)return [stat,note,el('p','d10-help','Биржа вернула пустой стакан.'),action('Открыть стакан MOEX',open,'d10-action')];
    const [sc,b]=table(['Лоты','Покупка','Продажа','Лоты'],'Глубина заявок по сторонам');
    for(let i=0;i<Math.min(8,Math.max(book.bids.length,book.asks.length));i++){
      const bid=book.bids[i],ask=book.asks[i],tr=el('tr');
      tr.append(cell(fmt(bid?.quantity)),cell(fmt(bid?.price),'d10-buy'),cell(fmt(ask?.price),'d10-sell'),cell(fmt(ask?.quantity)));b.append(tr);
    }
    return [stat,sc,note,action('Открыть стакан MOEX',open,'d10-action')];
  }
  function refresh(force=false) {
    if(!root?.isConnected||document.hidden||root.closest('[hidden]'))return;
    const s=snapshot(),book=cacheBooks.get(s.ticker);
    const key=[tab,s.ticker,s.tape,s.tape?.length,s.symbol,s.label,s.active,s.edge,s.replaying,s.from,s.to,book];
    if(force||!same(lastView,key)){
      lastView=key;value.textContent=s.ticker||'—';
      const tape=cut(s.tape,s.ticker,s.symbol,s.replaying,s.edge,s.from,s.to);
      if(tab==='book'){
        meta.textContent='MOEX ISS · RFUD · отдельный снимок';
        header.textContent=book?'Снимок заявок':'Глубина рынка';
        paneContent.replaceChildren(...bookTab(s,book));
      }else{
        const has=tape.length>0;
        header.textContent=s.replaying?'Срез повтора':/демо|demo/i.test(s.label)?'Демонстрационная лента':has?'Загруженный фрагмент':'Нет ленты сделок';
        meta.textContent=has?sourceText(s)+' · '+fmt(tape.length)+' сделок\n'+range(tape):'Показаны только сделки выбранного контракта.';
        paneContent.replaceChildren(...(!has?[explain(s.replaying?'Нет сделок до среза':s.ticker===s.symbol&&s.tape?.length?'Нет сделок за даты графика':'Нужна лента сделок',s.replaying?'Более поздние сделки скрыты.':'Свечи не содержат цены и объёмы отдельных исполнений. Откройте записанную сессию или импортируйте ленту.','Выбрать источник',()=>$('sources-hub')?.click())]:tab==='tape'?showTape(tape):showProfile(tape,s)));
      }
    }
    drawService(s.ticker);
    if(!pending&&Date.now()>=nextCheck)void checkRecorder();
  }
  function drawService(ticker) {
    const s=retained;const text=s?PHASE[s.phase]:statusFetched?'Статус недоступен':'Проверяем статус…';
    const detail=s?[s.day&&'Фрагмент '+s.day,s.day&&TICKERS.includes(ticker)&&ticker+' · '+fmt(s.byTicker[ticker])+' сделок',s.last&&'Опрос: '+when(s.last),s.backlog&&'Есть отставание'].filter(Boolean).join(' · ')||'Биржевая сессия ещё не определена':statusFetched?'Нет подтверждения от локального сервера. График не изменён.':'Локальный сервер · отдельно от графика';
    if(svcText.textContent!==text)svcText.textContent=text;
    if(svcDetail.textContent!==detail)svcDetail.textContent=detail;
    service.dataset.phase=s?.phase||'unknown';svcButton.title='Открыть окно записи на диск (отдельно от источника графика)';
  }
  async function checkRecorder(){
    pending=true;nextCheck=Date.now()+20000;
    try{
      if(location.protocol!=='http:'||!['localhost','127.0.0.1','[::1]'].includes(location.hostname))throw Error();
      const r=await fetch('/api/recorder',{method:'POST',mode:'same-origin',credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',headers:{'Content-Type':'application/json'},body:'{"action":"status"}',signal:AbortSignal.timeout(6000)});
      if(!r.ok)throw Error();retained=status(await r.json());
    }catch{retained=null;}
    finally{pending=false;statusFetched=true;nextCheck=Date.now()+20000;if(root?.isConnected)drawService(typeof contract==='string'?contract:'');}
  }
  function selectTab(k,focus=false){
    if(!tabs.has(k))return;
    tab=k;
    for(const [name,b] of tabs){b.setAttribute('aria-selected',String(name===k));b.tabIndex=name===k?0:-1;}
    panel.setAttribute('aria-labelledby',tabs.get(k).id);refresh(true);
    if(focus)tabs.get(k).focus();
  }
  function schedule(){if(!queue){queue=true;queueMicrotask(()=>{queue=false;refresh();});}}
  function mount(){
    const host=$('v10-right-dock');if(!host||root?.isConnected)return;
    tabs.clear();
    root=el('section','d10');root.id='v10-instrument-data';root.setAttribute('aria-label','Данные выбранного инструмента');
    const row=el('div','d10-tabs');row.setAttribute('role','tablist');row.setAttribute('aria-label','Данные инструмента');
    for(const [key,text] of [['tape','Лента'],['profile','Профиль'],['book','Стакан']]){
      const b=action(text,()=>selectTab(key));b.id='d10-tab-'+key;b.setAttribute('role','tab');b.setAttribute('aria-controls','d10-panel');
      row.append(b);tabs.set(key,b);
    }
    row.addEventListener('keydown',e=>{const names=Array.from(tabs.keys()),i=names.indexOf(tab);const j={ArrowRight:(i+1)%3,ArrowLeft:(i+2)%3,Home:0,End:2}[e.key];if(j==null)return;e.preventDefault();e.stopPropagation();selectTab(names[j],true);});
    panel=el('div','d10-panel');panel.id='d10-panel';panel.setAttribute('role','tabpanel');panel.tabIndex=0;
    const info=el('div','d10-info');value=el('b','d10-symbol');header=el('span','d10-phase');meta=el('p','d10-meta');
    info.append(value,header,meta);paneContent=el('div','d10-body');panel.append(info,paneContent);
    service=el('div','d10-service');const l=el('div','d10-svc-row');svcText=el('b');svcButton=action('Запись на диск',()=>window.siDiskRecorder?.open?.(typeof contract==='string'?contract:undefined),'d10-svc-button');l.append(svcButton,svcText);
    svcDetail=el('p');service.append(l,svcDetail);root.append(row,panel,service);host.append(root);selectTab(tab);
  }
  window.addEventListener('si-v10-orderbook-snapshot',e=>{const b=cleanBook(e.detail);if(b){const old=cacheBooks.get(b.ticker);if(!old||Date.parse(b.receivedAt)>=Date.parse(old.receivedAt)){cacheBooks.set(b.ticker,b);if(tab==='book')schedule();}}});
  window.addEventListener('si-v10-workspace-ready',mount);
  window.addEventListener('si-v10-workspace-change',schedule);
  window.addEventListener('si-feed-changed',schedule);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden){nextCheck=0;schedule();}});
  document.addEventListener('DOMContentLoaded',mount,{once:true});
  // Classic-script globals are not all evented, e.g. archive changes and replay steps.
  // Cache by array identity and replay boundary: no rescans of unchanged trade rows.
  window.setInterval(schedule,1400);mount();
})();
