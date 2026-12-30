/* Finam market-data WebSocket, one connection / four INSTRUMENT_TRADES subscriptions.
   Protocol: FinamWeb/finam-trade-api/specs/asyncapi/asyncapi-v1.0.0.yaml (SubscribeLatestTrades).
   Scoped to open tab. No access to accounts; no storage or logging of credentials. */
(()=>{
  'use strict';
  const TICKERS=['SiH7','CRH7','CNYRUBF','USDRUBF'];
  const WSS='wss://api.finam.ru/ws', TYPE='INSTRUMENT_TRADES', LABEL='Finam · поток';
  const symbol=t=>t+'@RTSX';
  const tickerOf=x=>typeof x==='string'?TICKERS.find(t=>symbol(t).toUpperCase()===x.toUpperCase()):null;
  const MAX_ROWS=6000, MAX_SEEN=24000, MAX_FRAME=4*1024*1024, MAX_TRADES=20000;
  const fallback='Если WebSocket недоступен, используйте локальный gRPC-сборщик Finam и источник «Локальный CSV / gRPC».';
  function decimal(v) {
    const x=typeof v==='object'&&v!==null?v.value:v;
    if(typeof x!=='string'&&typeof x!=='number')return null;
    const s=String(x);
    if(s.length>40||!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(s))return null;
    const n=Number(s);return Number.isFinite(n)&&Math.abs(n)<=Number.MAX_SAFE_INTEGER?n:null;
  }
  function moscow(x){
    let ms,frac;
    if(typeof x==='string'){
      const m=/^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/.exec(x);
      if(!m||+m[2]>23||+m[3]>59||+m[4]>59)return null;
      const day=Date.parse(m[1]+'T00:00:00Z');
      if(!Number.isFinite(day)||new Date(day).toISOString().slice(0,10)!==m[1])return null;
      ms=Date.parse(m[1]+'T'+m[2]+':'+m[3]+':'+m[4]+m[6]);frac=m[5]||'';
    }else if(x&&typeof x==='object'){
      if(!['number','string'].includes(typeof x.seconds)||!/^\d{1,11}$/.test(String(x.seconds)))return null;
      const ns=x.nanos===undefined?0:x.nanos;
      if(!Number.isInteger(ns)||ns<0||ns>=1e9)return null;
      ms=Number(x.seconds)*1000;frac=ns?String(ns).padStart(9,'0'):'';
    }else return null;
    if(!Number.isFinite(ms)||ms<946684800000||ms>=4102444800000)return null;
    const wall=new Date(ms+10800000).toISOString();
    return {tradedate:wall.slice(0,10),tradetime:wall.slice(11,19)+(frac?'.'+frac:'')};
  }
  function normalize(x,ticker){
    if(!x||typeof x!=='object'||(x.symbol!==undefined&&tickerOf(x.symbol)!==ticker))return null;
    const time=moscow(x.timestamp),price=decimal(x.price),quantity=decimal(x.size);
    if(!time||!(price>0)||!(quantity>0)||!Number.isSafeInteger(quantity))return null;
    const buysell=x.side==='SIDE_BUY'||x.side===1?'B':x.side==='SIDE_SELL'||x.side===2?'S':'?';
    const r={...time,price,quantity,buysell,source:'FINAM',secid:ticker,oi_delta:null};
    const oi=decimal(x.open_interest);if(Number.isSafeInteger(oi)&&oi>=0)r.openposition=oi;
    // Provider ID is opaque, not a transaction sequence; never coerce large IDs to Number.
    if(typeof x.trade_id==='string'&&/^[a-zA-Z0-9._:-]{1,100}$/.test(x.trade_id))r.tradeno=x.trade_id;
    return r;
  }
  const stamp=r=>r.tradedate+' '+r.tradetime.slice(0,8)+'.'+r.tradetime.slice(9).padEnd(9,'0');
  function buffers(){return Object.fromEntries(TICKERS.map(t=>[t,{
    rows:[],head:0,seen:new Map(),available:0,conflicts:0,updates:0,snapshots:0,duplicates:0,skipped:0,discarded:0,noId:0,lastTime:null,error:null,version:0,connectionUpdates:0
  }]));}
  function codeHint(n){
    if([401,16,4001,4401].includes(n))return 'Финам отклонил сессию. Подключитесь с новым ключом на чтение.';
    if([403,7,4403].includes(n))return 'Финам отклонил подписку. Проверьте право на рыночные данные RTSX.';
    if([429,4029,8].includes(n))return 'Лимит частоты Finam. Подождите перед повторным подключением.';
    if(n===4030)return 'Превышено число соединений Finam. Закройте лишние подключения.';
    if([404,5].includes(n))return 'Финам не нашёл точный символ инструмента на RTSX.';
    return 'Ошибка Finam'+(Number.isSafeInteger(n)&&n>0?' (код '+n+')':'')+'. Проверьте статус подписки и права на RTSX.';
  }
  const failuresFallback=' '+fallback;
  let data=buffers(),access='',expiry=0,delay=null,active=false,phase='idle',msg='Не подключено.',picked=TICKERS[0];
  let sock=null,checked=false,epoch=0,tryNo=0,auth=null,gaps=[],gapCount=0,subscribedOnce=false,rendered='',dialog=null;
  let helloTimer=0,expiryTimer=0,retryTimer=0,drawTimer=0,lastPaint=0,lastStatus='';
  const getRecords=t=>TICKERS.includes(t)?data[t].rows.slice(data[t].head).filter(r=>!r.id_conflict).sort((a,b)=>{const aT=stamp(a),bT=stamp(b);return aT<bT?-1:aT>bT?1:0;}).map(r=>({...r})):[];
  const getState=()=>({active,phase,selected:picked,message:msg,expiresAt:expiry?new Date(expiry).toISOString():null,delayMinutes:delay,
    gaps:gaps.map(g=>({...g})),gapCount,byTicker:Object.fromEntries(TICKERS.map(t=>{const b=data[t];return [t,{count:b.available,conflicts:b.conflicts,updates:b.updates,snapshots:b.snapshots,duplicates:b.duplicates,skipped:b.skipped,discarded:b.discarded,noId:b.noId,lastTime:b.lastTime,error:b.error}]}))});
  const clear=t=>{if(t)window.clearTimeout(t);};
  function warning(t){
    const b=data[t];
    return ['Finam, только полученные обновления @RTSX. Снимки не входят в объём. Соседство сделок не подтверждено: ΔОИ неизвестно.',
      delay===null?'Задержка рыночных данных не подтверждена.':'Задержка по правам RTSX: '+delay+' мин.',
      'Окно: до '+MAX_ROWS+' последних полученных сделок на контракт.',
      gapCount?'Зарегистрировано разрывов связи: '+gapCount+'. Пропущенные события не восстановлены.':'',
      b.discarded?'Из окна вытеснено записей: '+b.discarded+'.':'',
      b.conflicts?'Конфликтующих ID: '+b.conflicts+'. Все версии таких записей исключены.':'',
      b.skipped?'Пропущено некорректных записей: '+b.skipped+'.':'',b.noId?'Без ID: '+b.noId+'; для них проверка повторов невозможна.':'',b.error||'',
      !active?'Подписка остановлена; это сохранённый в памяти фрагмент.':''].filter(Boolean).join(' ');
  }
  function stateText(){
    if(!active)return msg;
    const b=data[picked];
    if(phase==='authorizing'||phase==='connecting'||phase==='retrying')return msg;
    if(b.error)return picked+': '+b.error;
    if(b.conflicts&&!b.available)return 'У '+picked+' нет подтверждённых сделок: обнаружены конфликтующие ID. Не используйте прежний график для сверки.';
    if(b.connectionUpdates===0)return 'Ждём новую сделку '+picked+' после подписки. Прежний график не изменён.';
    return 'Поток '+picked+' · получено обновлений: '+b.updates+'. Последняя сделка: '+b.lastTime+' МСК.';
  }
  function refreshPanel(){
    if(!dialog?.open)return;
    const $=sel=>dialog.querySelector(sel);
    $('#fl-state').textContent=stateText();$('#fl-key').disabled=active;$('#fl-start').disabled=active;$('#fl-stop').disabled=!active;
    $('#fl-select').value=picked;
    $('#fl-detail').textContent=TICKERS.map(t=>{const b=data[t];return t+' · сделок '+b.available+' · снимков '+b.snapshots+(b.error?' · '+b.error:'');}).join('\n')+
      '\n'+warning(picked)+(expiry?' Чтобы продолжить после истечения сессии, введите ключ заново. Сессия до '+new Date(expiry).toLocaleTimeString('ru-RU',{timeZone:'Europe/Moscow'})+' МСК.':'');
  }
  function announce(){
    refreshPanel();window.dispatchEvent(new Event('si-finam-live-changed'));
    const feed=window.siLocalFeed?.getState?.(),status=stateText();
    if(feed?.label===LABEL&&feed.ticker===picked&&status!==lastStatus){
      lastStatus=status;window.siLocalFeed?.status?.({ticker:picked,phase,text:status});
    }
  }
  function paint(force=false){
    if(force){clear(drawTimer);drawTimer=0;}
    if(drawTimer||document.hidden)return;
    const update=()=>{
      drawTimer=0;lastPaint=Date.now();
      const b=data[picked],ver=picked+':'+b.version+':'+gapCount;
      if(active&&b.available>0&&ver!==rendered&&phase!=='authorizing'){
        try{
          if(typeof window.siLocalFeed?.apply!=='function')throw Error();
          window.siLocalFeed.apply({ticker:picked,records:getRecords(picked),label:LABEL,warning:warning(picked)});
          rendered=ver;
        }catch{end('error','Не удалось показать сделки на графике. '+fallback);return;}
      }
      announce();
    };
    if(force)update();else drawTimer=window.setTimeout(update,Math.max(100,1600-(Date.now()-lastPaint)));
  }
  function markGap(){
    if(!subscribedOnce||gaps.at(-1)?.to===null)return;
    gaps.push({from:new Date().toISOString(),to:null});gapCount++;if(gaps.length>40)gaps.shift();
  }
  function detach(){
    clear(helloTimer);helloTimer=0;checked=false;
    const ws=sock;sock=null;
    if(ws){ws.onmessage=ws.onerror=ws.onclose=null;try{ws.close(1000);}catch{/* already closed */}}
  }
  function end(newPhase,text){
    epoch++;auth?.abort();auth=null;clear(retryTimer);clear(expiryTimer);clear(drawTimer);retryTimer=expiryTimer=drawTimer=0;
    markGap();detach();access='';active=false;phase=newPhase;msg=text;
    announce();
  }
  function stop(){
    if(active)end('stopped','Поток остановлен. Новые сделки не поступают; последний фрагмент остался в памяти вкладки.');
    if(dialog?.open)dialog.querySelector('#fl-key').value='';
  }
  const expired=()=>end('expired','Ключ сессии истёк. Для продолжения снова введите ключ только для чтения.');
  function retry(why,code=0){
    markGap();detach();
    if(!active)return;
    if(Date.now()>=expiry)return expired();
    if(tryNo>=4||[1008,401,403,4401,4403,4001].includes(code))return end('error',why+failuresFallback);
    const wait=Math.max([4029,4030].includes(code)?30000:0,Math.min(30000,1000*2**tryNo)*(0.8+Math.random()*0.4));
    tryNo++;phase='retrying';msg=why+' Повтор соединения через '+Math.ceil(wait/1000)+' с ('+tryNo+'/4).';
    announce();retryTimer=window.setTimeout(()=>{retryTimer=0;dial();},wait);
  }
  function consume(t,items){
    const b=data[t];b.error=null;
    for(const x of items){
      if(x?.is_data_snapshot===true){b.snapshots++;continue;}
      // For the proto3 bool, an omitted is_data_snapshot is the default false.
      if(x?.is_data_snapshot!==undefined&&x.is_data_snapshot!==false){b.skipped++;continue;}
      const r=normalize(x,t);
      if(!r){b.skipped++;continue;}
      if(r.tradeno){
        const id=r.tradedate+'|'+r.tradeno;
        const previous=b.seen.get(id);
        if(previous){
          if(previous.id_conflict)continue;
          if(stamp(previous)===stamp(r)&&previous.price===r.price&&previous.quantity===r.quantity&&previous.buysell===r.buysell&&previous.openposition===r.openposition)b.duplicates++;
          else{
            // A provider correction/collision cannot be reconciled by guessing which is final.
            // Exclude every version of this ID from comparisons and show a count in the UI.
            previous.id_conflict=true;b.conflicts++;b.version++;
            if(!previous.evicted)b.available--;
          }
          continue;
        }
        b.seen.set(id,r);
        if(b.seen.size>MAX_SEEN)b.seen.delete(b.seen.keys().next().value);
      }else b.noId++;
      b.rows.push(r);b.available++;b.updates++;b.version++;b.connectionUpdates++;
      const ts=stamp(r);if(!b.lastTime||ts>b.lastTime)b.lastTime=ts;
      if(b.rows.length-b.head>MAX_ROWS){const old=b.rows[b.head++];old.evicted=true;if(!old.id_conflict)b.available--;b.discarded++;}
    }
    if(b.head>=MAX_ROWS){b.rows=b.rows.slice(b.head);b.head=0;}
  }
  function dial(){
    if(!active||!access)return;
    if(Date.now()>=expiry)return expired();
    let ws;
    try{ws=new window.WebSocket(WSS);}catch{return end('error','Браузер не открыл WebSocket Finam.'+failuresFallback);}
    sock=ws;checked=false;phase='connecting';msg='Ожидаем рукопожатие Finam…';announce();
    helloTimer=window.setTimeout(()=>{if(sock===ws)retry('Нет ответа HANDSHAKE_SUCCESS от Finam.');},12000);
    ws.onmessage=e=>{
      if(sock!==ws||!active)return;
      if(Date.now()>=expiry)return expired();
      if(typeof e.data!=='string'||e.data.length>MAX_FRAME)return end('error','Неожиданный формат или размер кадра Finam.'+failuresFallback);
      let m;try{m=JSON.parse(e.data);}catch{return end('error','Некорректный JSON от Finam.'+failuresFallback);}
      if(!m||typeof m!=='object')return end('error','Неподдерживаемый ответ Finam.'+failuresFallback);
      if(m.type==='EVENT'){
        if(m.event_info?.event==='CONNECTION_CLOSED')return retry('Finam завершил соединение.',Number(m.event_info.code));
        if(m.event_info?.event!=='HANDSHAKE_SUCCESS'||checked)return;
        checked=true;clear(helloTimer);helloTimer=0;
        try{for(const t of TICKERS)ws.send(JSON.stringify({action:'SUBSCRIBE',type:TYPE,data:{symbol:symbol(t)},token:access}));}
        catch{return retry('Не удалось отправить подписки Finam.');}
        subscribedOnce=true;if(gaps.at(-1)?.to===null)gaps.at(-1).to=new Date().toISOString();
        for(const t of TICKERS){data[t].error=null;data[t].connectionUpdates=0;}
        phase='waiting';msg='Подписки отправлены. Ждём обновления от Finam.';announce();return;
      }
      if(m.type==='ERROR'){
        const code=Number(m.error_info?.code);
        const t=tickerOf(m.payload?.symbol)||tickerOf(m.subscription_key);
        if(t&&checked&&![401,16,4401,4001].includes(code)){
          data[t].error=codeHint(code);announce();return;
        }
        // Unidentified errors cannot be safely assigned to just one of four streams.
        return end('error',codeHint(code)+failuresFallback);
      }
      if(!checked||m.type!=='DATA'||m.subscription_type!==TYPE)return;
      const p=m.payload,t=tickerOf(p?.symbol);
      if(p?.error&&Number(p.error.code)!==0){
        if(!t)return end('error',codeHint(Number(p.error.code))+failuresFallback);
        data[t].error=codeHint(Number(p.error.code));announce();return;
      }
      if(!t)return; // Never infer ticker from price, active tab, or a previous message.
      if(p?.trades===undefined)return; // protobuf may omit an empty repeated field.
      if(!Array.isArray(p.trades)||p.trades.length>MAX_TRADES)return end('error','Формат ленты Finam не поддерживается.'+failuresFallback);
      consume(t,p.trades);
      if(data[t].connectionUpdates>0){phase='streaming';msg='Принимаем сделки Finam.';}
      paint();
    };
    ws.onerror=()=>{ // Browser hides the HTTP denial/CSP/network detail; don't claim a cause.
      if(sock===ws&&active)msg='Браузер сообщил об ошибке WebSocket Finam.';
    };
    ws.onclose=e=>{
      if(sock!==ws||!active)return;
      const n=Number(e.code);
      if(n===4029||n===4030)return retry(codeHint(n),n);
      if(n===1008||n===4401||n===4403||n===4001)return end('error','Finam отклонил WebSocket (код '+n+'). Проверьте доступ RTSX.'+failuresFallback);
      retry('Соединение с Finam прервано'+(n?' (код '+n+')':'')+'.',n);
    };
  }
  function select(t){
    if(!TICKERS.includes(t))return false;
    const changed=picked!==t;picked=t;
    if(changed){rendered='';lastStatus='';}
    if(active){if(changed)paint(true);else refreshPanel();return true;}refreshPanel();return false;
  }
  async function connect(field){
    if(active)return;
    if(!window.isSecureContext||typeof window.WebSocket!=='function'){msg='Нужны HTTPS и поддержка WebSocket браузером. '+fallback;refreshPanel();return;}
    if(!/^[!-~]{1,8192}$/.test(field.value)){msg='Введите отдельный ключ Finam с правом «Просмотр», без пробелов.';refreshPanel();field.focus();return;}
    const controller=new AbortController();auth=controller;const gen=++epoch;
    active=true;phase='authorizing';msg='Finam проверяет права ключа…';announce();
    const timeout=window.setTimeout(()=>controller.abort(),25000);
    try{
      const response=fetch('/api/finam',{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',mode:'same-origin',cache:'no-store',redirect:'error',referrerPolicy:'same-origin',signal:controller.signal,body:JSON.stringify({action:'stream',secret:field.value})});
      field.value='';const r=await response, body=await r.json();if(gen!==epoch)return;
      if(!r.ok){end('error',typeof body?.error==='string'?body.error:'Не удалось выпустить сессию Finam.');return;}
      const endMs=Date.parse(body.expiresAt),ttl=endMs-Date.now();
      if(body.readonly!==true||typeof body.token!=='string'||!/^[!-~]{1,16384}$/.test(body.token)||!Number.isFinite(ttl)||ttl<=0||ttl>3600000)
        return end('error','Не подтверждены права или срок краткосрочной сессии.');
      access=body.token;expiry=endMs;delay=Number.isSafeInteger(body.delayMinutes)&&body.delayMinutes>=0?body.delayMinutes:null;
      data=buffers();gaps=[];gapCount=0;subscribedOnce=false;tryNo=0;rendered='';lastStatus='';
      expiryTimer=window.setTimeout(expired,Math.max(1,expiry-Date.now()));dial();
    }catch{if(gen===epoch)end('error',controller.signal.aborted?'Истекло время проверки ключа.':'Не удалось проверить подключение к Finam.');}
    finally{clear(timeout);field.value='';if(auth===controller)auth=null;}
  }
  function open(preferred){
    if(TICKERS.includes(preferred))select(preferred);
    else if(!active)select(document.querySelector('#ticker')?.value);
    if(dialog?.open){refreshPanel();return;}
    const old=document.querySelector('#modal');if(old?.open)old.close();
    const d=document.createElement('dialog');dialog=d;d.id='finam-live-dialog';d.setAttribute('aria-labelledby','fl-title');
    d.innerHTML='<div class="head"><b id="fl-title">Finam · поток сделок</b><button type="button" id="fl-close" aria-label="Закрыть окно">×</button></div>'+
      '<section class="fl-body"><p>Четыре контракта RTSX в одном WebSocket. На графике показывается выбранный контракт. Закрытие этого окна не прерывает поток; закрытие вкладки прерывает.</p>'+
      '<label for="fl-select">Контракт на графике</label><select id="fl-select"></select>'+
      '<label for="fl-key">Секретный ключ Finam · только чтение</label><input id="fl-key" type="password" maxlength="8192" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="Новый ключ с правом «Просмотр»">'+
      '<p class="fl-sub">Не используйте ключ из переписки. После проверки через приватный сервер секрет стирается из формы; в памяти вкладки остаётся только краткосрочный ключ сессии. Когда сессия истечёт, ключ нужно ввести снова. Ордеров и запросов по счетам нет.</p>'+
      '<div class="fl-actions"><button type="button" class="primary" id="fl-start">Подключить поток</button><button type="button" id="fl-stop">Остановить</button></div>'+
      '<div id="fl-state" role="status" aria-live="polite"></div><details><summary>Покрытие и задержка</summary><p id="fl-detail"></p></details></section>';
    document.body.appendChild(d);const $=sel=>d.querySelector(sel),pick=$('#fl-select'),field=$('#fl-key');
    for(const t of TICKERS)pick.append(new Option(t,t));
    pick.onchange=()=>select(pick.value);$('#fl-start').onclick=()=>void connect(field);$('#fl-stop').onclick=stop;
    $('#fl-close').onclick=()=>d.close();
    d.addEventListener('close',()=>{field.value='';if(dialog===d)dialog=null;d.remove();},{once:true});
    d.showModal();refreshPanel();
  }
  const api=Object.freeze({open,stop,select,getRecords,getState});window.siFinamLive=api;
  open.open=open;open.stop=stop;(window.siSourceModules??={}).finamlive=open;
  document.addEventListener('visibilitychange',()=>{if(!document.hidden&&active){if(expiry&&access&&Date.now()>=expiry)return expired();paint(true);}});
  window.addEventListener('pagehide',()=>{stop();if(dialog?.open)dialog.close();data=buffers();gaps=[];gapCount=0;expiry=0;delay=null;subscribedOnce=false;});
})();
