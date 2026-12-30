/* Finam REST is deliberately snapshot-only. No API credentials leave the private
   same-origin route and Finam; none are persisted or returned to the page. */
'use strict';
(()=>{
  const symbols=['SiH7','CRH7','CNYRUBF','USDRUBF'];
  const price=n=>n===null||n===undefined?'—':Number(n).toLocaleString('ru-RU',{maximumFractionDigits:8});
  let dialogNode=null;
  function open(){
    if(dialogNode?.isConnected && dialogNode.open) { dialogNode.querySelector('input')?.focus(); return; }
    const previous=document.querySelector('#modal'); if(previous?.open)previous.close();
    const d=document.createElement('dialog');dialogNode=d;
    d.id='finam-dialog';d.setAttribute('aria-labelledby','finam-title');
    d.innerHTML='<div class="head"><b id="finam-title">Финам · рыночные данные</b><button type="button" aria-label="Закрыть подключение">×</button></div>'+
      '<section style="padding:14px 16px;line-height:1.55;display:grid;gap:10px">'+
      '<div><b>Котировка и последние сделки</b><p style="margin:3px 0">Снимок REST, не непрерывный поток. Глубина и задержка зависят от доступа на RTSX.</p></div>'+
      '<label>Контракт <select id="finam-ticker" style="float:right"></select></label>'+
      '<p style="font-size:13px;margin:0">Сайт запрашивает точный символ с площадкой @RTSX. Если Финам его не подтвердит, другой контракт подставлен не будет.</p>'+
      '<label for="finam-secret">Секретный ключ Финама · только чтение</label>'+
      '<input type="password" id="finam-secret" placeholder="Новый ключ без торговых прав" autocomplete="off" spellcheck="false" autocapitalize="none" maxlength="8192">'+
      '<p style="font-size:13px;margin:0">Не вводите ключ, который отправляли в чат. Выпустите новый в личном кабинете Финама и выберите «Только чтение». При запросе приватный сервер сайта проверит права у api.finam.ru. Ключ не сохраняется и удаляется из формы при закрытии.</p>'+
      '<div class="panelGrid" style="margin:0"><button type="button" id="finam-check">Проверить ключ</button><button type="button" class="primary" id="finam-snapshot">Загрузить снимок</button></div>'+
      '<label style="display:flex;align-items:center;gap:7px"><input type="checkbox" id="finam-auto" style="width:16px;height:16px">Обновлять каждые 30 с, пока окно видно</label>'+
      '<div id="finam-status" role="status" aria-live="polite">Подключение не проверено.</div>'+
      '<div id="finam-result" style="border-top:1px solid #3b4255;padding-top:8px;white-space:pre-line" hidden></div></section>';
    document.body.appendChild(d);
    const get=sel=>d.querySelector(sel);
    const pick=get('#finam-ticker'),key=get('#finam-secret'),check=get('#finam-check'),load=get('#finam-snapshot');
    const auto=get('#finam-auto'),status=get('#finam-status'),result=get('#finam-result');
    const chosen=document.querySelector('#ticker')?.value;
    for(const s of symbols)pick.append(new Option(s,s));pick.value=symbols.includes(chosen)?chosen:symbols[0];
    let aborter=null,timer=0,ended=false,busy=false;
    const state=msg=>{status.textContent=msg;};
    function cancelTimer(){clearTimeout(timer);timer=0;}
    function cleanup(){
      if(ended)return;
      ended=true;cancelTimer();aborter?.abort();key.value='';auto.checked=false;
      window.removeEventListener('pagehide',teardown);
      document.removeEventListener('visibilitychange',visibility);
      d.remove(); if(dialogNode===d)dialogNode=null;
    }
    function teardown(){if(d.open)d.close();cleanup();}
    function schedule(){
      cancelTimer();if(!ended&&!busy&&auto.checked&&!document.hidden&&d.open)
        timer=window.setTimeout(()=>void run('snapshot'),30000);
    }
    function visibility(){if(document.hidden){cancelTimer();aborter?.abort();}else schedule();}
    function showResults(data,applied){
      const q=data.quote;
      const lines=[data.symbol+' · последний снимок',q?('Котировка: '+q.tradedate+' '+q.tradetime+' МСК\nПоследняя '+price(q.last)+' · Bid '+price(q.bid)+' · Ask '+price(q.ask)+' · ОИ '+price(q.openposition)):'Котировка отсутствует.'];
      lines.push('Сделок в ответе: '+data.received+' · показано на графике: '+(applied?data.records.length:0)+'.');
      if(data.records.length){
        const f=data.records[0],l=data.records[data.records.length-1];
        lines.push('Фрагмент: '+f.tradedate+' '+f.tradetime+' — '+l.tradedate+' '+l.tradetime+' МСК.');
      }
      lines.push(data.warning); result.textContent=lines.join('\n');result.hidden=false;
    }
    async function run(action){
      if(ended||busy||!d.open||document.hidden)return;
      if(!window.isSecureContext){state('Для ввода ключа требуется защищённое HTTPS-соединение.');auto.checked=false;return;}
      if(!key.value || !/^[!-~]+$/.test(key.value)){state('Введите новый ключ без пробелов.');auto.checked=false;key.focus();return;}
      cancelTimer();busy=true;check.disabled=load.disabled=pick.disabled=key.disabled=true;
      aborter=new AbortController();const controller=aborter;
      const deadline=window.setTimeout(()=>controller.abort(),25000);
      const ticker=pick.value;
      state(action==='connect'?'Проверка прав у Финама…':'Проверка прав и загрузка снимка…');
      try{
        const r=await fetch('/api/finam',{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',
          mode:'same-origin',cache:'no-store',redirect:'error',referrerPolicy:'same-origin',signal:controller.signal,
          body:JSON.stringify({action,ticker,secret:key.value})});
        const data=await r.json();if(ended||!d.open||controller.signal.aborted)return;
        if(!r.ok){
          if(r.status===401||r.status===403)key.value='';
          throw Error(typeof data.error==='string'?data.error:'Нет ответа Финама.');
        }
        if(action==='connect'){if(data.readonly!==true)throw Error('Режим только чтения не подтверждён.');
          state('Финам подтвердил режим «Только чтение». Теперь можно загрузить снимок.');return;}
        if(data.coverage!=='snapshot'||data.ticker!==ticker||!Array.isArray(data.records))throw Error('Ответ не соответствует выбранному контракту.');
        let applied=false;
        if(data.records.length){
          if(typeof window.siLocalFeed?.apply!=='function')throw Error('Модуль графика недоступен. Обновите страницу.');
          await window.siLocalFeed.apply({ticker,records:data.records,label:'Финам · снимок',warning:data.warning});
          applied=true;
        }
        if(ended||!d.open)return;
        showResults(data,applied);
        state(applied?'Снимок передан на график. Закройте это окно, чтобы посмотреть.':'Для графика нет сделок. Предыдущий график не изменён.');
      }catch(e){
        if(!ended){auto.checked=false;state(controller.signal.aborted?'Запрос остановлен. Повторите вручную.':(e?.message||'Не удалось получить данные. Автообновление остановлено.'));}
      }finally{
        clearTimeout(deadline);busy=false;aborter=null;
        if(!ended){check.disabled=load.disabled=pick.disabled=key.disabled=false;schedule();}
      }
    }
    check.onclick=()=>void run('connect');load.onclick=()=>void run('snapshot');
    auto.onchange=()=>{if(auto.checked)void run('snapshot');else cancelTimer();};
    key.oninput=()=>{auto.checked=false;cancelTimer();state('Новый ключ ещё не проверен.');};
    pick.onchange=()=>{auto.checked=false;cancelTimer();result.hidden=true;state('Выбран '+pick.value+'. Загрузите снимок.');};
    const quit=get('.head button');quit.onclick=teardown;
    d.addEventListener('close',cleanup,{once:true});d.addEventListener('cancel',()=>{cancelTimer();aborter?.abort();});
    d.addEventListener('click',e=>{if(e.target===d)teardown();});
    window.addEventListener('pagehide',teardown);
    document.addEventListener('visibilitychange',visibility);
    d.showModal();
  }
  open.open=open;
  (window.siSourceModules??={}).finam=open;
})();
