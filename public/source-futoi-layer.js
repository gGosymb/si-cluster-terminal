/* Independent family OI observations; the tick feed is never replaced.
   Official schema: https://github.com/moexalgo/moexalgo.github.io/blob/main/docs/description/futoi.md
   All market times without offsets are Moscow exchange time, not browser time. */
(() => {
  'use strict';
  const families = Object.freeze({SiH7:'Si', CRH7:'CR', CNYRUBF:'CNYRUBF', USDRUBF:'USDRUBF'});
  const family = ticker => Object.hasOwn(families, ticker) ? families[ticker] : null;
  // Exact native quarterly validation; the independent live/tick layer keeps its four-code context.
  const packetFamily = ticker => family(ticker)||/^(Si|CR|RI)[FGHJKMNQUVXZ][0-9]$/.exec(typeof ticker==='string'?ticker:'')?.[1]||null;
  const DAY = 86400000, STEP = 300000, MSK = 10800000;
  const dateOK = d => typeof d === 'string' && /^\d{4}-\d\d-\d\d$/.test(d) && Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0,10) === d;
  const dayAt = ms => new Date(ms + MSK).toISOString().slice(0,10);
  const localStamp = ms => new Date(ms + MSK).toISOString().slice(0,19).replace('T',' ');
  const fail = code => Object.assign(new Error(code),{code});
  const messages = {
    identity:'Биржа не подтвердила запрошенный код семейства. Замена другим инструментом запрещена.',
    access:'Нет доступа к FUTOI. Проверьте токен AlgoPack, подписку и вход на сайт.',
    missing:'Биржа не вернула набор FUTOI для этого инструмента.',
    limit:'Биржа ограничила частоту запросов. Повторите позже.',
    protocol:'Не удалось подтвердить формат или полноту ответа MOEX.',
    network:'Не удалось получить ответ от приватного шлюза MOEX.',
    timeout:'Истекло время ожидания ответа от MOEX.',
    chart:'Не удалось применить снимки к тиковому графику.'
  };
  function exchangeTime(date,time) {
    // ISO offsets are accepted explicitly, never inherited from the host timezone.
    const m = /^(\d\d):(\d\d)(?::(\d\d)(?:\.(\d{1,9}))?)?(Z|[+-]\d\d:\d\d)?$/.exec(typeof time==='string' ? time : '');
    if (!dateOK(date) || !m || +m[1]>23 || +m[2]>59 || +(m[3]||0)>59 ||
        (m[5] && m[5]!=='Z' && (+m[5].slice(1,3)>14 || +m[5].slice(4)>59 || (+m[5].slice(1,3)===14 && +m[5].slice(4)!==0)))) return NaN;
    // Do not truncate a sub-millisecond instant backwards.
    return Date.parse(date+'T'+m[1]+':'+m[2]+':'+(m[3]||'00')+'.'+(m[4]||'').padEnd(3,'0').slice(0,3)+(m[5]||'+03:00')) + (/[^0]/.test((m[4]||'').slice(3)) ? 0.5 : 0);
  }
  const whole = v => typeof v==='number' && Number.isSafeInteger(v) ? v :
    (typeof v==='string' && /^-?\d+$/.test(v) && Number.isSafeInteger(Number(v)) ? Number(v) : null);
  const nonneg = v => {const n = whole(v); return n!==null && n>=0 ? n : null};
  function snapshotMap(rows, ticker, from, to, now) {
    const expected=packetFamily(ticker), slots=new Map(), map=new Map(), packets=new Map();
    if (!expected || !Array.isArray(rows) || !dateOK(from) || !dateOK(to) || !Number.isFinite(now)) throw fail('protocol');
    let rejected=0, duplicates=0, latest=null;
    for(const r of rows) {
      // Fail closed on any missing or substituted family, including perpetuals.
      if (!r || typeof r.ticker!=='string' || r.ticker.toUpperCase()!==expected.toUpperCase()) throw fail('identity');
      const group = String(r.clgroup||'').toUpperCase();
      if(group!=='FIZ' && group!=='YUR') {rejected++; continue}
      const ms=exchangeTime(r.tradedate,r.tradetime);
      if(!Number.isFinite(ms) || ms % STEP !==0 || ms>now) {rejected++; continue}
      const stamp=localStamp(ms).slice(0,16), day=stamp.slice(0,10);
      if (day!==r.tradedate || day<from || day>to) {rejected++; continue}
      const pub=/^(\d{4}-\d\d-\d\d)[ T](.+)$/.exec(typeof r.systime==='string'?r.systime:'');
      const published=pub ? exchangeTime(pub[1],pub[2]) : NaN;
      const session=nonneg(r.sess_id), seq=nonneg(r.seqnum), short=whole(r.pos_short);
      const values=[nonneg(r.pos_long),short===null ? null : Math.abs(short),nonneg(r.pos_long_num),nonneg(r.pos_short_num)];
      const slot=slots.get(stamp)||{id:null,groups:{},bad:false}; slots.set(stamp,slot);
      if(!Number.isFinite(published) || published<ms || session===null || seq===null || (r.trade_session_date!=null && !dateOK(r.trade_session_date)) || values.slice(0,2).includes(null) || (r.pos_long_num!=null && values[2]===null) || (r.pos_short_num!=null && values[3]===null)) {slot.bad=true; rejected++;continue}
      if(published>now) {rejected++; continue} // Never show a packet before it was actually published.
      const id=session+'/'+seq;
      if(slot.id!==null && slot.id!==id) {slot.bad=true; rejected++;continue}
      slot.id=id;
      const got=slot.groups[group];
      if(got) {
        if(published===got.published && r.systime===got.systime && (r.trade_session_date??null)===got.tradingDay && values.every((v,i)=>v===got.values[i]))duplicates++;
        else {slot.bad=true; rejected++}
        continue;
      }
      slot.groups[group]={values,published,systime:r.systime,session,seq,tradingDay:r.trade_session_date??null};
    }
    let incomplete=0;
    for(const [stamp,slot] of slots) {
      const {FIZ:f,YUR:y}=slot.groups;
      if(slot.bad||!f||!y||f.published!==y.published||f.systime!==y.systime||f.tradingDay!==y.tradingDay){incomplete++;continue}
      const a=f.values,b=y.values;
      const values=[a[0],a[1],b[0],b[1],a[2],a[3],b[2],b[3]];
      packets.set(stamp,Object.freeze({closeTime:stamp,tradeDate:stamp.slice(0,10),family:expected,tradeSessionDate:f.tradingDay,session:f.session,seq:f.seq,publishedAt:f.systime,values:Object.freeze(values.slice())}));
      if(values.includes(null)){incomplete++;continue} // Keep legacy chart contract: all eight values.
      map.set(stamp,values);
      if(!latest||stamp>latest)latest=stamp;
    }
    return {map,packets,latest,incomplete,rejected,duplicates};
  }
  function context(state, now) {
    if(state?.kind!=='local'||!family(state.ticker)||!dateOK(state.from)||!dateOK(state.to)||state.from>state.to)return null;
    const today=dayAt(now), to=state.to<today?state.to:today;
    if(state.from>to)return null;
    const earliest=new Date(Date.parse(to)-6*DAY).toISOString().slice(0,10), from=state.from>earliest?state.from:earliest;
    return {ticker:state.ticker,from,to,id:[state.ticker,from,to].join('|'),historical:to<today};
  }
  // The family-by-date endpoint can ignore start and repeat the same block.
  // Read each requested date ONCE. A short response is an observed fragment,
  // not proof of completeness. At the documented 1000-row cap, refuse it.
  async function readDays(ticker,from,to,reader){
    const expected=packetFamily(ticker);
    if(!expected||!dateOK(from)||!dateOK(to)||from>to||Date.parse(to)-Date.parse(from)>6*DAY)throw fail('protocol');
    const all=[];
    for(let d=Date.parse(from);d<=Date.parse(to);d+=DAY){
      const day=new Date(d).toISOString().slice(0,10), rows=await reader(day);
      if(!Array.isArray(rows)||rows.length>=1000)throw fail('protocol');
      for(const row of rows){
        if(!row||typeof row.ticker!=='string'||row.ticker.toUpperCase()!==expected.toUpperCase())throw fail('identity');
        if(row.tradedate!==day)throw fail('protocol');
      }
      all.push(...rows);
    }
    return all;
  }
  async function fetchPacket(ticker,from,to,key,signal,fetcher) {
    return readDays(ticker,from,to,async day=>{
      if(signal.aborted)throw fail('network');
      let resp;
      try {
        resp=await fetcher('/api/market',{method:'POST',mode:'same-origin',credentials:'same-origin',redirect:'error',cache:'no-store',
          headers:{'Content-Type':'application/json'},referrerPolicy:'same-origin',signal,
          body:JSON.stringify({kind:'oi',ticker,from:day,till:day,start:0,key})});
      }catch{throw fail('network')}
      if(!resp.ok) {
        if(resp.status===502){const d=await resp.json().catch(()=>({})); if(typeof d.error==='string' && d.error.includes('не подтвердила код'))throw fail('identity')}
        throw fail(({401:'access',403:'access',404:'missing',429:'limit'})[resp.status]||'network');
      }
      try{return (await resp.json()).futoi}catch{throw fail('protocol')}
    });
  }
  // The search table operates on a snapshot: invalidate it even during replay,
  // when the legacy chart defers a redraw and tick-array identity stays stable.
  const changed=ticker=>{if(typeof window!=='undefined'&&typeof window.dispatchEvent==='function')window.dispatchEvent(new CustomEvent('si-v11-futoi-changed',{detail:{ticker}}))};
  const offState=()=>({enabled:false,phase:'off',text:'Слой отключён.',ticker:null,matched:0,total:0});
  function createController(io) {
    const cache=new Map(), touched=new Set();let secret='', active='', timer=null, inFlight=null, epoch=0, state=offState(), applying=false;
    const getCtx=()=>context(io.feed(),io.now());
    const set=s=>{state={...s,enabled:!!secret};io.paint({...state})};
    const cancel=()=>{epoch++;if(timer!==null)io.cancel(timer);timer=null;if(inFlight){inFlight.abort();inFlight=null}};
    function push(k,map,s){
      applying=true;touched.add(k);
      try {return io.apply(k,map,{status:s.phase,warning:s.text,latest:s.latest||null})||{}}
      finally {applying=false}
    }
    function stop(phase='off',text='Слой отключён. Токен удалён из памяти вкладки.') {
      const keys=[...new Set([...touched,...cache.keys()])];
      cancel();secret='';active='';cache.clear();
      for(const k of keys)try{push(k,new Map(),{phase:'off',text:'Независимый слой FUTOI отключён.'})}catch{}
      touched.clear();set({...offState(),phase,text});for(const k of keys)changed(k);
    }
    const status=()=>({...state});
    function render(ctx,entry,phase,detail) {
      const latest=entry?.latest||null, lastCheck=entry?.checked||null;
      const from=ctx.from,to=ctx.to;
      const metrics=entry?.incomplete||entry?.rejected?' Неполных/спорных отметок: '+entry.incomplete+'; отклонено строк: '+entry.rejected+'.':'';
      const text='FUTOI '+family(ctx.ticker)+' · '+detail+(latest?' Последний снимок: '+latest+' МСК.':'')+metrics;
      const s={ticker:ctx.ticker,from,to,phase,text,latest,lastCheck,matched:0,total:0};
      let n;try{n=push(ctx.ticker,entry?.map||new Map(),s)}catch{set({...s,phase:'error',text:messages.chart});return}
      set({...s,matched:nonneg(n.matched)??0,total:nonneg(n.total)??0});
    }
    function classify(ctx,entry) {
      if(!entry.map.size)return ['unavailable','За период нет полных подтверждённых снимков Ф/Ю.'];
      if(ctx.historical)return ['historical','Исторические снимки за период тиков.'];
      const latestMs=exchangeTime(entry.latest.slice(0,10),entry.latest.slice(11));
      if(io.now()-latestMs>3*STEP)return ['stale','Последний снимок старше 15 минут; причина задержки и режим торгов неизвестны.'];
      return ['snapshot','Получены опубликованные пятиминутные снимки.'];
    }
    function schedule(ctx) {
      if(timer!==null)io.cancel(timer);timer=null;
      if(secret&&!io.hidden()&&getCtx()?.id===ctx.id&&!getCtx().historical)
        timer=io.later(()=>{timer=null;void refresh(false)},STEP);
    }
    async function refresh(full=true) {
      if(!secret)return;
      const ctx=getCtx();
      if(!ctx||io.hidden()){reconcile();return}
      if(inFlight && active===ctx.id)return;
      cancel();active=ctx.id;
      const ticket=epoch, ctrl=new AbortController();inFlight=ctrl;
      const prev=cache.get(ctx.ticker), entry=prev?.id===ctx.id?prev:null;
      if(!full&&entry&&ctx.historical){inFlight=null;render(ctx,entry,...classify(ctx,entry));return}
      const a=(!full&&entry&&!ctx.historical)?ctx.to:ctx.from;
      let timedOut=false;
      const deadline=io.later(()=>{timedOut=true;ctrl.abort()},90000);
      set({...(entry && state.ticker===ctx.ticker ? state : offState()),ticker:ctx.ticker,from:ctx.from,to:ctx.to,phase:'loading',text:'Запрос FUTOI '+family(ctx.ticker)+' за '+a+' – '+ctx.to+'…'});
      const valid=()=>ticket===epoch && !!secret && !io.hidden() && getCtx()?.id===ctx.id;
      try {
        const rows=await io.read(ctx.ticker,a,ctx.to,secret,ctrl.signal);if(!valid())return;
        if(ctrl.signal.aborted)throw fail(timedOut?'timeout':'network');
        const result=snapshotMap(rows,ctx.ticker,a,ctx.to,io.now());
        if(entry && a>ctx.from)for(const [stamp,values] of entry.map)if(stamp.slice(0,10)<a)result.map.set(stamp,values);
        if(entry && a>ctx.from)for(const [stamp,packet] of entry.packets||[])if(stamp.slice(0,10)<a)result.packets.set(stamp,packet);
        result.latest=[...result.map.keys()].sort().at(-1)||null;
        const next={...result,checked:io.now(),id:ctx.id};cache.set(ctx.ticker,next);
        render(ctx,next,...classify(ctx,next));changed(ctx.ticker);
      }catch(e){
        if(!valid())return;
        const code=timedOut?'timeout':Object.hasOwn(messages,e?.code)?e.code:'network';
        if(code==='access'){stop('error',messages.access+' Слой отключён; токен удалён.');return}
        if(code==='missing'||code==='identity'){cache.delete(ctx.ticker);render(ctx,null,'unavailable',messages[code]);changed(ctx.ticker);}
        else {render(ctx,entry,'error',messages[code]+(entry?.map.size?' Показаны ранее полученные снимки, обновление не подтверждено.':''));}
      }finally{
        io.cancel(deadline);
        if(ticket===epoch){inFlight=null;schedule(ctx)}
      }
    }
    function reconcile() {
      if(!secret||applying)return;
      const ctx=getCtx();
      if(io.hidden()||!ctx){
        const phase=io.hidden()?'paused':'waiting';
        if(active||inFlight||timer!==null)cancel();active='';
        if(state.phase!==phase)set({...offState(),phase,text:phase==='paused'?'Пауза: вкладка скрыта. Запросов нет.':'Ожидание тикового источника: загрузите сделки Finam, ISS или локальный файл.'});
        return;
      }
      if(active===ctx.id){
        const cover=io.feed()?.futoi;
        if(cover && nonneg(cover.matched)!==null && nonneg(cover.total)!==null && (cover.matched!==state.matched||cover.total!==state.total))set({...state,matched:cover.matched,total:cover.total});
        return;
      }
      cancel();active=ctx.id;
      const e=cache.get(ctx.ticker);
      if(e?.id===ctx.id){
        render(ctx,e,...classify(ctx,e));
        if(ctx.historical || io.now()-e.checked<STEP){schedule(ctx);return}
      }else render(ctx,null,'waiting','Ожидание снимков для выбранного диапазона.');
      void refresh(!e||e.id!==ctx.id||ctx.historical);
    }
    function connect(value) {
      const k=typeof value==='string'?value.trim().replace(/^Bearer\s+/i,''):'';
      if(!/^[!-~]{6,4096}$/.test(k))return false;
      stop();secret=k;reconcile();return true;
    }
    // Exact published observations only. No token, request object, or writable cache escapes.
    function observations(ticker){
      const ctx=getCtx(), entry=cache.get(ticker);
      if(!secret || ctx?.ticker!==ticker || entry?.id!==ctx.id)return [];
      return [...entry.packets.values()];
    }
    return {connect,stop:()=>stop(),refresh,reconcile,status,observations};
  }
  // Supplied by the local read-only cache integration; never performs a request.
  // Cache is disjoint from the authenticated tab layer. Only normalized, exact
  // observations survive validation; no raw request or credentials are retained.
  function createHistoryStore(apply,now=()=>Date.now()){
    const records=new Map();
    function importHistory(rows,ticker,from,to){
      if(!family(ticker)||!dateOK(from)||!dateOK(to)||from>to||Date.parse(to)-Date.parse(from)>6*DAY||!Array.isArray(rows)||rows.length>6993)throw fail('protocol');
      const daily=new Map();
      for(const row of rows){
        const date=row?.tradedate;if(!dateOK(date)||date<from||date>to)throw fail('protocol');
        const n=(daily.get(date)||0)+1;if(n>=1000)throw fail('protocol');daily.set(date,n);
      }
      const result=snapshotMap(rows,ticker,from,to,now());
      const prior=records.get(ticker)||new Map(),next=new Map();
      for(const [stamp,x] of prior)if(x.tradeDate<from||x.tradeDate>to)next.set(stamp,x);
      for(const [stamp,x] of result.packets)next.set(stamp,x);
      // The interval deliberately loaded by the operator wins, including old archives.
      const keep=new Set([...result.packets.values()].map(x=>x.tradeDate));
      for(const date of [...new Set([...next.values()].map(x=>x.tradeDate))].sort().reverse())if(keep.size<7)keep.add(date);
      for(const [stamp,x] of next)if(!keep.has(x.tradeDate))next.delete(stamp);
      records.set(ticker,next);
      const map=new Map([...next].filter(([,p])=>!p.values.includes(null)).map(([t,p])=>[t,p.values]));
      const coverage=apply(ticker,map)||{};changed(ticker);
      return {accepted:result.packets.size,rejected:result.rejected,incomplete:result.incomplete,ticker,from,to,matched:coverage.matched??0,total:coverage.total??0};
    }
    return {importHistory,observations:ticker=>[...(records.get(ticker)?.values()||[])]};
  }
  if(typeof document==='undefined'){globalThis.siFutoiMath={family,exchangeTime,snapshotMap,context,readDays,fetchPacket,createController,createHistoryStore};return}
  let panel=null;
  function paint(s) {
    if(!panel?.isConnected)return;
    const target=window.siLocalFeed?.getState?.();
    panel.querySelector('[data-fyl=target]').textContent=target?.kind==='local'&&family(target.ticker)?'Активный тиковый график: '+target.ticker+'. Слой следует за выбранным контрактом.':'Сначала загрузите сделки: пока тикового графика нет, слой не запрашивает данные.';
    const p=panel.querySelector('[data-fyl=status]');
    p.dataset.phase=s.phase;p.textContent=s.text;
    const c=panel.querySelector('[data-fyl=coverage]');
    c.textContent=s.from&&s.to?(s.ticker+' · период: ')+s.from+' – '+s.to+'. Совпало M5-баров: '+s.matched+' из '+s.total+
      (s.lastCheck!==null&&s.lastCheck!==undefined?'. Ответ получен: '+localStamp(s.lastCheck)+' МСК.':'.'):'';
    panel.querySelector('[data-fyl=stop]').disabled=!s.enabled;
    panel.querySelector('[data-fyl=refresh]').disabled=!s.enabled||['loading','waiting','paused'].includes(s.phase);
    panel.querySelector('[data-fyl=enable]').textContent=s.enabled?'Заменить токен':'Включить слой';
  }
  const controller=createController({
    now:()=>Date.now(),hidden:()=>document.hidden,feed:()=>window.siLocalFeed?.getState?.(),
    apply:(k,m,s)=>{if(!window.siLocalFeed?.enrichFutoi)throw fail('chart');return window.siLocalFeed.enrichFutoi(k,m,s)},
    read:(k,a,z,key,signal)=>fetchPacket(k,a,z,key,signal,window.fetch.bind(window)),
    later:(f,ms)=>window.setTimeout(f,ms),cancel:t=>window.clearTimeout(t),paint
  });
  function closePanel(){if(panel){const node=panel;node.querySelector('input').value='';panel=null;if(node.open)node.close();node.remove()}}
  function open(){
    if(panel?.open)return;
    const modal=document.getElementById('modal');if(modal?.open)modal.close();
    const d=document.createElement('dialog');panel=d;d.id='futoi-layer-dialog';d.setAttribute('aria-labelledby','futoi-layer-title');
    d.innerHTML='<div class="head"><b id="futoi-layer-title">MOEX · слой FUTOI</b><button type="button" aria-label="Закрыть">×</button></div>'+
      '<section class="fyl-body"><p>Сделки и котировки остаются у выбранного источника. MOEX добавляет только снимки открытых позиций и числа участников Ф/Ю.</p>'+
      '<p data-fyl="target"></p><p><b>SiH7 → Si · CRH7 → CR.</b> Для USDRUBF и CNYRUBF нужен ответ биржи именно по собственному коду. Позиции относятся к семейству, а не к сделке или отдельной серии.</p>'+
      '<label for="futoi-layer-token">Токен AlgoPack для чтения рыночных данных</label><input id="futoi-layer-token" type="password" maxlength="4096" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="Токен DataShop">'+
      '<small>Токен передаётся только приватному серверу сайта для запроса к MOEX; хранится в памяти этой вкладки до отключения или перезагрузки. Торговых запросов нет.</small>'+
      '<div class="fyl-actions"><button type="button" class="primary" data-fyl="enable">Включить слой</button><button type="button" data-fyl="refresh">Обновить</button><button type="button" data-fyl="stop">Отключить</button></div>'+
      '<div class="fyl-state" data-fyl="status" role="status" aria-live="polite"></div><small data-fyl="coverage"></small>'+
      '<small>Загружаем до 7 календарных дней отдельными запросами по датам тиков. Это наблюдаемый фрагмент, не гарантия всех снимков. Сегодня проверяем раз в 5 минут, только в видимой вкладке; историю можно обновить вручную. Сопоставление строго по времени закрытия M5 (МСК), без переноса через пропуски. На истории указано время снимка, а не момент его публикации.</small></section>';
    document.body.append(d);
    const input=d.querySelector('input');
    const activate=()=>{
      if(!window.isSecureContext){d.querySelector('[data-fyl=status]').textContent='Для ввода токена требуется HTTPS.';input.value='';return}
      const k=input.value;input.value='';
      if(!controller.connect(k)){d.querySelector('[data-fyl=status]').textContent='Введите токен AlgoPack без пробелов.';input.focus();}
    };
    d.querySelector('[data-fyl=enable]').onclick=activate;
    input.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();activate()}};
    d.querySelector('[data-fyl=refresh]').onclick=()=>void controller.refresh();
    d.querySelector('[data-fyl=stop]').onclick=()=>{input.value='';controller.stop()};
    d.querySelector('.head button').onclick=closePanel;
    d.addEventListener('close',()=>{input.value='';if(panel===d)panel=null;d.remove()},{once:true});
    d.addEventListener('click',e=>{if(e.target===d)closePanel()});
    paint(controller.status());d.showModal();
  }
  const stop=()=>{if(panel)panel.querySelector('input').value='';controller.stop()};
  const history=createHistoryStore((k,m)=>window.siLocalFeed?.enrichFutoiHistory?.(k,m));
  const api=Object.freeze({open,stop,readDays,importHistory:history.importHistory,historyObservations:history.observations,observations:controller.observations,parseSnapshots:snapshotMap,connect:controller.connect,refresh:()=>controller.refresh(),status:controller.status});
  (window.siSourceModules??={}).futoi=Object.assign(open,api);
  window.siFutoiLayer=api;
  window.addEventListener('si-feed-changed',controller.reconcile);
  document.addEventListener('visibilitychange',controller.reconcile);
  window.addEventListener('pagehide',()=>{closePanel();stop()});
})();
