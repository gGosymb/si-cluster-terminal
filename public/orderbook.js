/* Independent, read-only quotes. Token stays in this closure only while polling.
   Historical footprint, trades and 5-minute OBStats are not inputs for this screen. */
(()=>{
  'use strict';
  const tickers=['SiH7','CRH7','CNYRUBF','USDRUBF'], gap=10000, maxSamples=120;
  const source='MOEX ISS · AlgoPack';
  const messages={
    signin:'Войдите в приватный терминал через ChatGPT.',
    origin:'Откройте стакан в приватном терминале.',
    parameters:'Выберите поддерживаемый контракт и введите токен AlgoPack без пробелов.',
    token:'Мосбиржа отклонила токен AlgoPack.',
    entitlement:'Нет доступа к стакану. Проверьте подписку Promo и права токена.',
    missing:'Мосбиржа не нашла стакан выбранного контракта RFUD.',
    limit:'Мосбиржа ограничила частоту запросов. Повторите позже.',
    protocol:'Неподтверждённые или противоречивые данные. Новый снимок не показан.',
    identity:'Биржа не подтвердила контракт и RFUD. Подмена стакана исключена.',
    network:'Не удалось получить подтверждённый ответ сервера.',
    timeout:'Истекло время ожидания. Повторите запрос позже.',
    regression:'Пришла более ранняя версия. Предыдущий снимок оставлен без изменений.'
  };
  const problem=code=>Object.assign(new Error(messages[code]||messages.protocol),{code});
  const validKey=x=>typeof x==='string'&&x.length>0&&x.length<=8192&&/^[A-Za-z0-9._~+\/-]+=*$/.test(x);
  const seq=x=>typeof x==='string'&&/^(?:0|[1-9]\d{0,18})$/.test(x);
  const time=x=>typeof x==='string'&&/^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?$/.test(x);
  const day=x=>typeof x==='string'&&/^\d{4}-\d\d-\d\d$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x;
  const cmp=(a,b)=>a.length-b.length||(a>b?1:a<b?-1:0);
  const validate=(v,ticker)=>{
    const bad=()=>{throw problem('protocol')};
    if(!v||v.source!==source||v.board!=='RFUD'||v.ticker!==ticker||v.depthLimit!==20||
        typeof v.receivedAt!=='string'||!Number.isFinite(Date.parse(v.receivedAt))||new Date(v.receivedAt).toISOString()!==v.receivedAt||
        (v.edition!==null&&!seq(v.edition))||(v.tradeDate!==null&&!day(v.tradeDate))||(v.sessionDate!==null&&!day(v.sessionDate))||
        !Number.isSafeInteger(v.duplicateRows)||v.duplicateRows<0)bad();
    function side(levels,available,sign){
      if(!Array.isArray(levels)||!Number.isSafeInteger(available)||available<0||available>2000||levels.length!==Math.min(20,available))bad();
      let previous=null,cum=0;
      return levels.map(x=>{
        if(!x||!Number.isFinite(x.price)||x.price<=0||!Number.isSafeInteger(x.quantity)||x.quantity<=0||!seq(x.sequence)||!time(x.updateTime)||
           previous!==null&&sign*(x.price-previous)<=0)bad();
        previous=x.price;cum+=x.quantity;if(!Number.isSafeInteger(cum)||cum!==x.cumulative)bad();
        return {price:x.price,quantity:x.quantity,cumulative:cum,sequence:x.sequence,updateTime:x.updateTime};
      });
    }
    const bids=side(v.bids,v.availableBids,-1),asks=side(v.asks,v.availableAsks,1);
    if(bids.length+asks.length ? !seq(v.sequence)||!time(v.updateTime) : v.sequence!==null||v.updateTime!==null)bad();
    return {ticker,source,board:'RFUD',receivedAt:v.receivedAt,tradeDate:v.tradeDate,sessionDate:v.sessionDate,
      edition:v.edition,sequence:v.sequence,updateTime:v.updateTime,depthLimit:20,availableBids:v.availableBids,availableAsks:v.availableAsks,
      duplicateRows:v.duplicateRows,bids,asks};
  };
  async function fetchBook(ticker,key,signal,send=fetch){
    let res;
    try{res=await send('/api/orderbook',{method:'POST',credentials:'same-origin',mode:'same-origin',cache:'no-store',redirect:'error',
      referrerPolicy:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({ticker,key}),signal});}catch{throw problem('network')}
    let v;try{v=await res.json()}catch{throw problem(res.ok?'protocol':res.status===401?'signin':'network')}
    if(!res.ok)throw problem(Object.hasOwn(messages,v?.code)?v.code:'network');
    return validate(v,ticker);
  }
  const clockMSK=d=>new Date(Date.parse(d)+10800000).toISOString().slice(0,19).replace('T',' ');
  function create(io){
    let ticker=null,active=false,status='idle',message='Выберите контракт и запустите опрос.',snapshot=null,history=[];
    let secret='',version=0,controller=null,timer=null,deadline=null,unchangedSince=0,lastBook=null;
    const getState=()=>({active,status,ticker,message,samples:history.length,bids:snapshot?.bids.length??0,asks:snapshot?.asks.length??0,
      receivedAt:snapshot?.receivedAt??null,exchangeTime:snapshot?.updateTime??null,sequence:snapshot?.sequence??null});
    const paint=()=>io.paint?.(getState(),snapshot);
    function cancel(){
      version++;if(timer!==null)io.cancel(timer);if(deadline!==null)io.cancel(deadline);
      timer=deadline=null;controller?.abort();controller=null;secret='';active=false;
    }
    function stop(why='Опрос остановлен. Токен удалён.'){
      cancel();status='stopped';message=why;paint();
    }
    function select(symbol){
      cancel();ticker=tickers.includes(symbol)?symbol:null;history=[];snapshot=lastBook=null;status='idle';
      message=ticker?'Для '+ticker+' введите токен и запустите опрос.':'Этот контракт не поддерживается. Выберите точный контракт из списка.';
      paint();
    }
    async function sample(n){
      if(n!==version||!active)return;
      if(!io.visible()){stop('Вкладка скрыта. Опрос остановлен, токен удалён.');return}
      const c=new AbortController();controller=c;
      deadline=io.wait(()=>{if(n===version){cancel();status='error';message=messages.timeout+' Опрос остановлен, токен удалён.';paint()}},18000);
      try{
        const s=await io.fetch(ticker,secret,c.signal);
        if(n!==version||c.signal.aborted)return;
        if(!io.visible()){stop('Вкладка скрыта. Опрос остановлен, токен удалён.');return}
        const prev=snapshot,now=io.now(),empty=!s.bids.length&&!s.asks.length;
        // Date/version regression is not a newer snapshot. Never infer events from SEQNUM gaps.
        const earlierDay=(a,b)=>a&&b&&b<a;
        if(prev&&(earlierDay(prev.tradeDate,s.tradeDate)||earlierDay(prev.sessionDate,s.sessionDate)||
           (prev.tradeDate===s.tradeDate&&prev.sessionDate===s.sessionDate&&prev.edition&&s.edition&&cmp(s.edition,prev.edition)<0)))throw problem('regression');
        if(lastBook&&s.tradeDate===lastBook.tradeDate&&s.sessionDate===lastBook.sessionDate&&s.sequence&&lastBook.sequence&&cmp(s.sequence,lastBook.sequence)<0)throw problem('regression');
        const unchanged=prev&&prev.sequence===s.sequence&&prev.updateTime===s.updateTime&&prev.tradeDate===s.tradeDate&&prev.sessionDate===s.sessionDate&&
          JSON.stringify(prev.bids)===JSON.stringify(s.bids)&&JSON.stringify(prev.asks)===JSON.stringify(s.asks);
        if(!unchanged)unchangedSince=now;
        if(!empty)lastBook=s;
        snapshot=s;history.push(s);if(history.length>maxSamples)history.shift();
        const age=s.tradeDate&&s.updateTime?Date.parse(s.receivedAt)-Date.parse(s.tradeDate+'T'+s.updateTime.slice(0,8)+'+03:00'):null;
        const questionable=!empty&&(now-unchangedSince>=120000||age===null||age>120000||age< -5000);
        status=empty?'empty':questionable?'stale':'polling';
        message=empty?'Биржа вернула пустой стакан. Причина и состояние торгов не установлены.':
          questionable?'Свежесть котировок не подтверждена: проверьте дату и время биржи.':
          unchanged?'Получен повторный снимок без изменений.':'Получен снимок Мосбиржи.';
        if(!empty&&(s.bids.length<20||s.asks.length<20))message+=' Показаны только опубликованные уровни.';
        if(s.bids.length&&s.asks.length&&s.bids[0].price>=s.asks[0].price)message+=' Спрос не ниже предложения; режим торгов не подтверждён.';
        paint();timer=io.wait(()=>{timer=null;void sample(n)},gap);
      }catch(e){
        if(n===version){cancel();status='error';message=(messages[e?.code]||messages.network)+' Опрос остановлен, токен удалён.';paint()}
      }finally{if(n===version){if(deadline!==null)io.cancel(deadline);deadline=null;controller=null}}
    }
    function start(symbol,key){
      if(active)return false;
      if(!tickers.includes(symbol)||!validKey(key)||!io.visible()){
        status='error';message=messages.parameters;paint();return false;
      }
      select(symbol);secret=key;active=true;status='loading';message='Запрашиваем стакан '+symbol+'…';paint();
      void sample(version);return true;
    }
    return {getState,start,stop,select,download:()=>history.map(s=>structuredClone(s))};
  }
  if(typeof window==='undefined'||typeof document==='undefined'){
    globalThis.siOrderbookTest={create,fetchBook,validate};return;
  }
  let panel=null,refresh=null,clearInput=null;
  const poll=create({fetch:fetchBook,now:Date.now,wait:(fn,ms)=>window.setTimeout(fn,ms),cancel:id=>window.clearTimeout(id),visible:()=>!!panel?.open&&!document.hidden,
    paint:(state,snapshot)=>refresh?.(state,snapshot)});
  const fmt=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:10}).format;
  const halt=(message)=>{clearInput?.();poll.stop(message)};
  function open(preferred){
    if(panel?.open)return;
    const originTicker=preferred||document.getElementById('ticker')?.value;
    const selected=tickers.includes(originTicker)?originTicker:null;
    const d=document.createElement('dialog');d.id='orderbook-dialog';d.setAttribute('aria-labelledby','ob-title');
    d.innerHTML=`<div class="head"><b id="ob-title">Стакан заявок</b><button type="button" id="ob-close" aria-label="Закрыть стакан">×</button></div>
      <section class="ob-body">
        <div class="ob-kicker">MOEX ISS · ALGOPACK PROMO / RFUD</div>
        <p>До 20 лучших цен покупки и продажи. Источник: стакан выбранного фьючерса, не сделки и не 5-минутные OBStats.</p>
        <div class="ob-controls">
          <label for="ob-ticker">Контракт<select id="ob-ticker"><option value="">Выберите контракт</option><option>SiH7</option><option>CRH7</option><option>CNYRUBF</option><option>USDRUBF</option></select></label>
          <label for="ob-key">Токен AlgoPack<input id="ob-key" type="password" maxlength="8192" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="Только в памяти вкладки"></label>
          <button type="button" id="ob-start" class="primary">Запустить опрос</button>
          <button type="button" id="ob-stop" disabled>Стоп · удалить токен</button>
        </div>
        <div id="ob-state" role="status" aria-live="polite"></div>
        <section id="ob-result" hidden>
          <div class="ob-metrics"><span>Лучшая покупка<b id="ob-best-bid">—</b></span><span>Спред · цена<b id="ob-spread">—</b></span><span>Лучшая продажа<b id="ob-best-ask">—</b></span></div>
          <p id="ob-when"></p>
          <div class="ob-halves">
            <section><h3>Покупка <small id="ob-bid-count"></small></h3><div class="ob-scroll"><table aria-label="Цены и объёмы покупки"><thead><tr><th scope="col">Цена</th><th scope="col">Контр.</th><th scope="col">Сумма¹</th></tr></thead><tbody id="ob-bids"></tbody></table></div></section>
            <section><h3>Продажа <small id="ob-ask-count"></small></h3><div class="ob-scroll"><table aria-label="Цены и объёмы продажи"><thead><tr><th scope="col">Цена</th><th scope="col">Контр.</th><th scope="col">Сумма¹</th></tr></thead><tbody id="ob-asks"></tbody></table></div></section>
          </div>
          <small>¹ Накопительный объём в контрактах от лучшей цены на своей стороне.</small>
          <button type="button" id="ob-export">Скачать снимки (JSON)</button>
        </section>
        <small>Опрос каждые 10 с после ответа, пока окно открыто. Закрытие окна, скрытие вкладки и «Стоп» удаляют токен. Последние 120 полученных снимков доступны для скачивания в этом окне. Отдельные постановки, снятия и исполнения между снимками не наблюдаются.</small>
      </section>`;
    panel=d;document.body.appendChild(d);const $=s=>d.querySelector('#ob-'+s);
    const picker=$('ticker'),key=$('key');picker.value=selected||'';
    const clear=()=>{key.value=''};clearInput=clear;
    function rows(node,levels){
      const frag=document.createDocumentFragment(),row=(texts,empty=false)=>{
        const tr=document.createElement('tr');
        for(const t of texts){const td=document.createElement('td');td.textContent=t;if(empty)td.colSpan=3;tr.appendChild(td)}
        frag.appendChild(tr);return tr;
      };
      if(!levels.length)row(['Нет уровней'],true);
      for(const x of levels){
        const tr=row([fmt(x.price),fmt(x.quantity),fmt(x.cumulative)]);
        tr.style.setProperty('--ob-fill',(100*x.cumulative/levels.at(-1).cumulative).toFixed(2)+'%');
      }
      node.replaceChildren(frag);
    }
    refresh=(st,s)=>{
      if(s) window.dispatchEvent(new CustomEvent('si-v10-orderbook-snapshot',{detail:{ticker:s.ticker,board:s.board,source:s.source,tradeDate:s.tradeDate,receivedAt:s.receivedAt,updateTime:s.updateTime,bids:s.bids.map(x=>({price:x.price,quantity:x.quantity})),asks:s.asks.map(x=>({price:x.price,quantity:x.quantity}))}}));
      $('start').disabled=st.active||!picker.value;$('stop').disabled=!st.active&&!key.value;
      key.disabled=st.active;picker.disabled=st.active;
      $('state').textContent=st.message+(s&&!st.active?' Ниже последний полученный снимок; он не обновляется.':'');$('state').dataset.phase=st.status;
      $('result').hidden=!s;if(!s)return;
      const bestBid=s.bids[0]?.price,bestAsk=s.asks[0]?.price;
      $('best-bid').textContent=bestBid===undefined?'—':fmt(bestBid);$('best-ask').textContent=bestAsk===undefined?'—':fmt(bestAsk);
      $('spread').textContent=bestBid===undefined||bestAsk===undefined?'—':fmt(bestAsk-bestBid);
      $('when').textContent=s.ticker+' · RFUD · дата торгов: '+(s.tradeDate||'не указана')+' · время обновления биржи: '+(s.updateTime?s.updateTime+' МСК':'не указано')+
        ' · SEQNUM: '+(s.sequence??'—')+'. Ответ получен '+clockMSK(s.receivedAt)+' МСК.'+(s.duplicateRows?' Исключено повторных строк: '+s.duplicateRows+'.':'');
      $('bid-count').textContent=s.bids.length+' из '+s.availableBids;$('ask-count').textContent=s.asks.length+' из '+s.availableAsks;
      rows($('bids'),s.bids);rows($('asks'),s.asks);$('export').textContent='Скачать снимки ('+st.samples+' · JSON)';
    };
    picker.addEventListener('change',()=>{clear();poll.select(picker.value)});
    key.addEventListener('input',()=>{$('stop').disabled=!key.value&&!poll.getState().active});
    $('start').onclick=()=>{
      if(window.isSecureContext!==true){clear();poll.stop('Для отправки токена откройте терминал по HTTPS.');return}
      const entered=key.value.trim().replace(/^Bearer\s+/i,'');clear();poll.start(picker.value,entered);
    };
    $('stop').onclick=()=>halt();$('close').onclick=()=>{halt();d.close()};
    $('export').onclick=()=>{
      const samples=poll.download();if(!samples.length)return;
      const url=URL.createObjectURL(new Blob([JSON.stringify({schema:'si.orderbook-samples.v1',source:'MOEX ISS · AlgoPack',ticker:picker.value,
        board:'RFUD',depthLimit:20,intervalAfterResponseMs:gap,completeOrderHistory:false,samples})],{type:'application/json'}));
      const link=document.createElement('a');link.href=url;link.download='MOEX-RFUD-'+picker.value+'-snapshots.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
    };
    function hidden(){if(document.hidden)halt('Вкладка скрыта. Опрос остановлен, токен удалён.')}
    function leave(){halt();if(d.open)d.close()}
    window.addEventListener('pagehide',leave);document.addEventListener('visibilitychange',hidden);
    d.addEventListener('cancel',()=>halt());d.addEventListener('close',()=>{
      halt();refresh=clearInput=null;panel=null;poll.select(null);document.removeEventListener('visibilitychange',hidden);
      window.removeEventListener('pagehide',leave);d.remove();
    },{once:true});
    d.showModal();poll.select(selected);
  }
  window.siOrderbook=Object.freeze({open,stop:()=>halt(),getState:poll.getState});
})();
