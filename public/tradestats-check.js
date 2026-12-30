/* TradeStats quality check. Read-only snapshot: never ingest, patch, or manufacture a tick. */
(() => {
 'use strict';
 const TICKERS=['SiH7','CRH7','CNYRUBF','USDRUBF'], M5=300000, MSK=10800000, DAY=86400000;
 const dims=['trades','vol','trades_b','trades_s','vol_b','vol_s','oi_close'];
 const day=d=>typeof d==='string'&&/^\d{4}-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
 const int=n=>Number.isSafeInteger(n)&&n>=0?n:null;
 const stamp=n=>new Date(n+MSK).toISOString().slice(0,16).replace('T',' ');
 const stampMS=s=>Date.parse(s.replace(' ','T')+':00+03:00');
 function tickTime(r){
  const m=/^([01]\d|2[0-3]):([0-5]\d):([0-5]\d)(?:[.,](\d{1,9}))?$/.exec(r.tradetime);
  if(!day(r.tradedate)||!m)throw Error('Не подтверждены дата или время сделки. Снимок не использован.');
  const sec=Date.parse(r.tradedate+'T'+m[1]+':'+m[2]+':'+m[3]+'+03:00');
  return {sec,full:r.tradedate+'T'+m[1]+':'+m[2]+':'+m[3]+'.'+(m[4]||'').padEnd(9,'0'),end:Math.floor(sec/M5)*M5+M5}
 }
 const goodID=x=>typeof x==='string'&&/^[\w.:-]{1,100}$/.test(x)?x:Number.isSafeInteger(x)&&x>0?String(x):null;
 const blank=()=>({trades:0,vol:0,trades_b:0,trades_s:0,vol_b:0,vol_s:0,oi_close:null,unknownSide:0,unknownScope:0,noID:0,last:[],lastFull:'',lastSec:null});
 function totalsFor(records,ticker,from,till,cutoff){
  const map=new Map(),sources=new Set(),diag={duplicates:0,offmarket:0,unknownScope:0,noID:0,unknownSide:0,heldTicks:0,sessionDifferent:0},ids=new Map();
  if(!Array.isArray(records)||!TICKERS.includes(ticker))throw Error('Неизвестный источник сделок.');
  for(const r of records){
   if(!r||r.secid!==ticker)throw Error('Код сделки не совпал с выбранным контрактом. Источники не объединены.');
   if(/DEMO|ДЕМО/i.test(String(r.source||'')))throw Error('Демонстрационные сделки не сверяются с биржей.');
   const t=tickTime(r),k=stamp(t.end);if(k.slice(0,10)<from||k.slice(0,10)>till)continue;
   if(t.end>cutoff){diag.heldTicks++;continue}
   if(r.board!=null&&r.board!=='RFUD')throw Error('Режим торгов не RFUD. Состав этого источника не сопоставим.');
   const sess=day(r.trade_session_date)?r.trade_session_date:r.tradedate;
   const source=String(r.source||''),no=goodID(r.tradeno),rec=goodID(r.recno);
   const qty=int(r.quantity)>0?int(r.quantity):null,side=['B','S'].includes(r.buysell)?r.buysell:null,oi=int(r.openposition);
   const off=r.offmarketdeal===0||r.offmarketdeal===1?r.offmarketdeal:null;
   const keys=[no&&'N'+no,rec&&'R'+rec].filter(Boolean).map(id=>JSON.stringify([source,sess,id]));
   const sig=JSON.stringify([t.full,no,rec,r.price,qty,side,oi,off]);
   if(keys.some(id=>ids.has(id))){if(keys.some(id=>ids.get(id)!==sig))throw Error('Конфликт записей с одним ID. Сверка остановлена.');diag.duplicates++;continue}
   for(const id of keys)ids.set(id,sig);
   if(off===1){diag.offmarket++;continue} // Exclude explicit negotiated/off-market; never infer a flag.
   sources.add(source||'не указан');const b=map.get(k)||blank();map.set(k,b);b.trades++;
   if(!keys.length){diag.noID++;b.noID++}
   if(off===null){diag.unknownScope++;b.unknownScope++}
   if(sess!==r.tradedate)diag.sessionDifferent++;
   b.vol=b.vol===null||qty===null?null:int(b.vol+qty);
   if(side){const s=side.toLowerCase();b['trades_'+s]++;b['vol_'+s]=b['vol_'+s]===null||qty===null?null:int(b['vol_'+s]+qty)}
   else {diag.unknownSide++;b.unknownSide++}
   if(t.full>b.lastFull){b.lastFull=t.full;b.last=[];b.lastSec=t.sec}
   if(t.full===b.lastFull)b.last.push({oi,rec,source,sess});
  }
  for(const b of map.values()){
   if(b.last.length===1||b.last.every(r=>r.oi===b.last[0].oi))b.oi_close=b.last[0]?.oi??null;
   else if(b.last.every(r=>r.source==='MOEX ISS'&&r.sess===b.last[0].sess&&r.rec&&/^\d{1,19}$/.test(r.rec)))
    b.oi_close=b.last.reduce((a,r)=>BigInt(r.rec)>BigInt(a.rec)?r:a).oi;
   if(b.unknownSide)for(const d of ['trades_b','trades_s','vol_b','vol_s'])b[d]=null;
   delete b.last;delete b.lastFull
  }
  diag.mixed=sources.size>1;return {map,diag}
 }
 function reconcile(records,packet){
  const {ticker,from,till,bars,asOf}=packet;
  if(!TICKERS.includes(ticker)||!day(from)||!day(till)||from>till||!Array.isArray(bars)||!Number.isFinite(asOf)||packet.graceSec!==20)throw Error('Формат ответа сверки не подтверждён.');
  const cutoff=asOf-20000,ref=new Map();
  for(const r of bars){
   if(!r||typeof r.stamp!=='string'||!/^\d{4}-\d\d-\d\d (?:[01]\d|2[0-3]):[0-5]\d$/.test(r.stamp)||!day(r.stamp.slice(0,10))||+r.stamp.slice(14)%5||r.stamp.slice(0,10)<from||r.stamp.slice(0,10)>till||stampMS(r.stamp)>cutoff||ref.has(r.stamp))throw Error('Не подтверждены границы пятиминутки TradeStats.');
   ref.set(r.stamp,r)
  }
  const {map,diag}=totalsFor(records,ticker,from,till,cutoff),rows=[],stats=Object.fromEntries(dims.map(k=>[k,{equal:0,known:0,local:0,ref:0}]));
  const tally={match:0,diff:0,partial:0,missing:0,empty:0,noRef:0,conditional:0};
  for(const k of [...new Set([...map.keys(),...ref.keys()])].sort()){
   const b=map.get(k),r=ref.get(k),local=b||{},pairs={};
   const empty=!b&&int(r?.trades)===0&&int(r?.vol)===0;
   for(const d of dims){
    const ex=int(r?.[d]);let l=int(local[d]);if(empty&&d!=='oi_close'&&ex===0)l=0;
    const sideBase=d.startsWith('trades_')?'trades':d.startsWith('vol_')?'vol':null;
    const splitOK=!sideBase||int(r?.[sideBase])===null||int(r?.[sideBase+'_b'])===null||int(r?.[sideBase+'_s'])===null||r[sideBase+'_b']+r[sideBase+'_s']===r[sideBase];
    // Comparing a fragment's last observed OI to OI at exchange close is misleading.
    // Require tick-count agreement, no conflict with observed volume, and an unambiguous last observation.
    const closeOK=!!(b&&int(r?.trades)!==null&&b.trades===r.trades&&(int(r?.vol)===null||b.vol===null||b.vol===r.vol));
    const known=splitOK&&ex!==null&&l!==null&&(d!=='oi_close'||closeOK)&&(!['trades_b','trades_s','vol_b','vol_s'].includes(d)||!!b||empty);
    const p=pairs[d]={local:l,ref:ex,known,equal:known&&l===ex};
    if(known){const s=stats[d];s.known++;if(p.equal)s.equal++;s.local=s.local===null?null:int(s.local+l);s.ref=s.ref===null?null:int(s.ref+ex)}
   }
   const ps=Object.values(pairs);
   const state=!r?'noRef':empty?'empty':!b?'missing':ps.some(p=>p.known&&!p.equal)?'diff':
      ps.some(p=>!p.known)?'partial':b.noID||b.unknownScope||diag.mixed?'conditional':'match';
   tally[state]++;rows.push({stamp:k,state,pairs,unknownScope:b?.unknownScope||0,noID:b?.noID||0,unknownSide:b?.unknownSide||0})
  }
  return {rows,stats,tally,diag,reference:ref.size,observed:[...map.values()].reduce((s,b)=>s+b.trades,0),withTicks:map.size}
 }
 const labels={match:'Совпало',conditional:'Условно',diff:'Расхождение',partial:'Не всё известно',missing:'Нет тиков',empty:'Биржа: без сделок',noRef:'Нет эталона'};
 const m=Object.freeze({tickTime,totalsFor,reconcile});
 if(typeof document==='undefined'){globalThis.siTradeStatsMath=m;return}
 const fmt=x=>x===null?'?':x.toLocaleString('ru-RU');
 const pct=(n,d)=>n!==null&&d?((100*n/d).toLocaleString('ru-RU',{maximumFractionDigits:1})+'%'):'—';
 const el=(tag,txt,cls)=>{const a=document.createElement(tag);if(txt!==undefined)a.textContent=txt;if(cls)a.className=cls;return a};
 let panel=null,abort=null;
 async function snapshot(ticker,mode){
  if(mode==='multi'){
   const multi=window.siISSMulti,id=multi?.getState?.()?.archiveId;
   const records=await multi?.getRecords?.(ticker,id);
   if(records!=null&&!Array.isArray(records))throw Error('Неверный формат локального буфера ISS.');
   return {label:'Мульти-ISS · фрагмент сессии '+(records?.[0]?.trade_session_date||'')+' · '+ticker,records:records||[]}
  }
  const s=window.siLocalFeed?.getState?.();
  if(s?.ticker!==ticker)return {label:'График другого контракта',records:[]};
  const data=window.siLocalFeed?.exportCurrent?.();
  if(data?.ticker!==ticker||!Array.isArray(data.records))return {label:'Нет тиков на графике',records:[]};
  if(/DEMO|ДЕМО/i.test(String(data.label)+' '+String(data.warning)))throw Error('На графике демонстрационные данные. Выберите реальную ленту.');
  return {label:(data.label||'График')+' · загруженный фрагмент',records:data.records}
 }
 function open(preferred){
  if(panel?.open)return;
  const outer=document.getElementById('modal');if(outer?.open)outer.close();
  const d=el('dialog');panel=d;d.id='tradestats-check-dialog';d.setAttribute('aria-labelledby','tsc-title');
  d.innerHTML='<div class="head"><b id="tsc-title">Сверка с TradeStats</b><button type="button" aria-label="Закрыть">×</button></div><div class="tsc-body"><p>Сколько биржевых сделок и контрактов попало в вашу ленту? Сравните её снимок с пятиминутками MOEX. График не изменится.</p>'+
   '<div class="tsc-controls"><label>Контракт<select data-k="ticker"></select></label><label>Снимок тиков<select data-k="src"><option value="active">Текущий график</option><option value="multi">Буфер мульти-ISS</option></select></label><label>С даты<input data-k="from" type="date"></label><label>По дату<input data-k="till" type="date"></label></div>'+
   '<div class="tsc-token"><label>Токен AlgoPack<input data-k="key" type="password" maxlength="8192" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="Токен DataShop"></label><button data-k="check" class="primary" type="button">Сверить M5</button></div>'+
   '<small>До 7 календарных дней. В MOEX отправляется запрос по контракту, не ваша лента. Токен используется в памяти только для этой сверки.</small><p data-k="info" role="status" aria-live="polite"></p><div data-k="out"></div>'+
   '<details><summary>Как читать результат</summary><p>Ключ бара: точный контракт, TRADEDATE и конец интервала по Москве. Например, 10:05 включает сделки от 10:00:00 до, но не включая, 10:05:00. Дата торговой сессии может отличаться от календарной даты сделки: мы не переносим вечерние или выходные тики на другой день.</p>'+
   '<p>Только опубликованные биржей бары, закрытые не менее 20 секунд назад. Отсутствие строки TradeStats не считается нулём. Пара в таблице: лента / MOEX. «?» означает, что поля нет или сравнение ненадёжно. Проценты отражают объём наблюдений, а не доказанную полноту истории или точность уровней кластера.</p>'+
   '<p>OFFMARKETDEAL=1 исключён из ленты. Если признак не передан, строка остаётся, но состав выборки не подтверждён; состав TradeStats не пересчитывается. Расхождение может быть связано с режимом торгов. При неизвестной стороне покупки и продажи не достраиваются. ОИ сопоставим только при однозначном последнем ОИ, совпадении числа сделок и отсутствии противоречий по объёму. Если у TradeStats итог B и S не сходится с общим, стороны показаны для справки и не входят в число совпадений.</p>'+
   '<p>Одинаковые записи с подтверждённым ID учитываются один раз, противоречивые останавливают сверку; сделки без ID оставлены раздельно. Мульти-ISS читает все записанные тики одной активной или выбранной сессии, а не все биржевые сделки за день. Текущий график даёт только загруженный фрагмент. Снимки Ф/Ю и свечи не превращаются в тики.</p></details></div>';
  document.body.append(d);
  const q=k=>d.querySelector('[data-k="'+k+'"]'),out=q('out'),info=q('info');
  const current=window.siLocalFeed?.getState?.()?.ticker,tk=q('ticker'),src=q('src');
  for(const t of TICKERS)tk.add(new Option(t,t));
  tk.value=TICKERS.includes(preferred)?preferred:TICKERS.includes(current)?current:TICKERS[0];
  let generation=0,report=null,page=0,filter='all';
  function reset(){
   generation++;abort?.abort();abort=null;q('check').disabled=false;report=null;out.replaceChildren();page=0;filter='all';info.textContent='';
  }
  async function context(autoSource){
   reset();const ticket=generation;q('check').disabled=true;let s,err='';
   try{s=await snapshot(tk.value,src.value);if(ticket!==generation)return;if(!s.records.length&&autoSource&&src.value==='active'){
    const other=await snapshot(tk.value,'multi');if(ticket!==generation)return;if(other.records.length){src.value='multi';s=other}
   }}catch(e){err=e.message}
   if(ticket!==generation)return;q('check').disabled=false;
   const recent=s?.records?.reduce((a,r)=>day(r.tradedate)&&r.tradedate>a?r.tradedate:a,'');
   const last=recent||stamp(Date.now()).slice(0,10);
   q('from').value=last;q('till').value=last;
   info.textContent=err||(recent?s.label+': '+fmt(s.records.length)+' сделок в снимке. Выбран последний день ленты.':'Загрузите реальные сделки по '+tk.value+' в выбранный источник. Одних свечей недостаточно.');
  }
  function draw(){
   if(!report)return;
   out.replaceChildren();const {result:r,packet:p,name}=report,main=el('section',undefined,'tsc-summary');
   main.append(el('h3','Результат по '+p.ticker),el('p',p.from+' — '+p.till+' · '+name+' · ответ на '+stamp(p.asOf)+' МСК'));
   const cards=el('div',undefined,'tsc-cards');
   for(const [key,label] of [['trades','Сделки · общие бары'],['vol','Контракты · общие бары']]){
    const s=r.stats[key],card=el('div');card.append(el('span',label),el('strong',pct(s.local,s.ref)),el('small',fmt(s.local)+' / '+fmt(s.ref)+' · баров: '+s.known+'/'+r.reference));cards.append(card)
   }
   const known=el('div');known.append(el('span','Сторона в ленте'),el('strong',pct(r.observed-r.diag.unknownSide,r.observed)),el('small',fmt(r.observed-r.diag.unknownSide)+' / '+fmt(r.observed)+' сделок'));cards.append(known);
   const oi=el('div');oi.append(el('span','Совпадение ОИ'),el('strong',r.stats.oi_close.equal+' / '+r.stats.oi_close.known),el('small','сопоставимых баров из '+r.reference));cards.append(oi);main.append(cards);
   main.append(el('p','Бары с тиками: '+(r.withTicks-r.tally.noRef)+' из '+r.reference+' опубликованных MOEX · без тиков: '+r.tally.missing+' · без эталона: '+r.tally.noRef+' · с расхождением: '+r.tally.diff+'.'));
   main.append(el('small','Проценты сделок и контрактов рассчитаны только по барам, где есть оба измерения. Пропущенные бары показаны отдельно; это не процент полноты сессии.'));
   const sideLine=el('small','Совпало / сопоставимо по стороне: сделки B '+r.stats.trades_b.equal+'/'+r.stats.trades_b.known+', S '+r.stats.trades_s.equal+'/'+r.stats.trades_s.known+'; контракты B '+r.stats.vol_b.equal+'/'+r.stats.vol_b.known+', S '+r.stats.vol_s.equal+'/'+r.stats.vol_s.known+'.');main.append(sideLine);
   const notes=[];if(r.diag.mixed)notes.push('Выбранная лента уже содержит несколько источников. Совпадение ID у разных поставщиков не считается подтверждением одной сделки.');
   if(r.diag.unknownScope)notes.push('Без признака внебиржевой сделки: '+fmt(r.diag.unknownScope)+'; сопоставимость условная.');
   if(r.diag.offmarket)notes.push('Исключено внебиржевых: '+fmt(r.diag.offmarket)+'.');
   if(r.diag.duplicates||p.duplicates)notes.push('Удалены дубли: тики '+fmt(r.diag.duplicates)+', бары '+fmt(p.duplicates)+'.');
   if(r.diag.noID)notes.push('Без проверяемого ID: '+fmt(r.diag.noID)+'.');
   if(r.diag.sessionDifferent)notes.push('Иная дата сессии у '+fmt(r.diag.sessionDifferent)+' сделок; использована дата сделки.');
   if(p.held||r.diag.heldTicks)notes.push('Ещё не учитываются: баров MOEX '+fmt(p.held)+', тиков '+fmt(r.diag.heldTicks)+'.');
   if(notes.length)main.append(el('p',notes.join(' '),'tsc-warn'));out.append(main);
   if(!r.rows.length){out.append(el('p','За эти даты нет закрытых баров TradeStats и тиков. Проверьте даты, тариф и источник.'));return}
   const controls=el('div',undefined,'tsc-nav'),select=el('select');select.setAttribute('aria-label','Показать бары');
   for(const [v,title] of [['all','Все бары'],['issues','Без совпадения'],['missing','Нет тиков'],['noRef','Нет эталона']])select.add(new Option(title,v));select.value=filter;
   select.onchange=()=>{filter=select.value;page=0;draw()};controls.append(select);
   const set=r.rows.filter(v=>filter==='all'||(filter==='issues'?v.state!=='match':v.state===filter)).slice().reverse();
   const pages=Math.max(1,Math.ceil(set.length/25)),prev=el('button','Назад'),next=el('button','Далее');
   prev.disabled=page===0;next.disabled=page+1>=pages;prev.onclick=()=>{page--;draw()};next.onclick=()=>{page++;draw()};
   controls.append(prev,el('span',(page+1)+' / '+pages),next);out.append(controls);
   const wrap=el('div',undefined,'tsc-scroll'),table=el('table'),h=el('tr');
   for(const label of ['Конец M5, МСК','Статус','Сделки','Контракты','Сделки B','Сделки S','Объём B','Объём S','ОИ закрытия'])h.append(el('th',label));
   table.createTHead().append(h);const body=table.createTBody();
   for(const b of set.slice(page*25,(page+1)*25)){const tr=el('tr');tr.append(el('td',b.stamp),el('td',labels[b.state], 'tsc-'+b.state));
    for(const k of dims){const p=b.pairs[k];tr.append(el('td',(!p.known&&!['missing','noRef'].includes(b.state)?'?':fmt(p.local))+' / '+fmt(p.ref),p.known&&!p.equal?'tsc-diff':''))}
    body.append(tr)
   }wrap.append(table);out.append(wrap);
  }
  tk.onchange=()=>context(true);src.onchange=()=>context(false);q('from').onchange=reset;q('till').onchange=reset;
  q('check').onclick=async()=>{
   if(q('check').disabled)return;
   reset();const ticket=generation,ticker=tk.value,from=q('from').value,till=q('till').value,key=q('key').value.trim().replace(/^Bearer\s+/i,'');
   q('key').value='';
   try{
    if(!window.isSecureContext)throw Error('Требуется защищённое соединение HTTPS.');
    if(!day(from)||!day(till)||from>till||Date.parse(till)-Date.parse(from)>6*DAY)throw Error('Выберите от 1 до 7 календарных дней.');
    if(!key||!/^[A-Za-z0-9._~+\/-]+=*$/.test(key)||key.length>8192)throw Error('Введите токен AlgoPack для этой сверки.');
    q('check').disabled=true;const s=await snapshot(ticker,src.value);if(ticket!==generation)return;if(!s.records.length)throw Error('В источнике нет загруженных сделок по этому контракту. Сначала загрузите ленту.');
    abort=new AbortController();q('check').disabled=true;info.textContent='Запрашиваем TradeStats. Снимок тиков зафиксирован.';
    const res=await window.fetch('/api/tradestats-check',{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',credentials:'same-origin',mode:'same-origin',redirect:'error',referrerPolicy:'same-origin',signal:abort.signal,body:JSON.stringify({ticker,from,till,key})});
    if(ticket!==generation)return;
    const packet=await res.json();if(ticket!==generation)return;
    if(!res.ok){const safe={400:'Проверьте контракт, даты и токен.',401:'Проверьте вход на сайт и токен AlgoPack.',403:'Нет доступа к TradeStats. Проверьте права токена и тариф.',404:'TradeStats по этому контракту не найден.',409:'Контракт или повторные строки не подтверждены. Сверка отменена.',413:'Слишком большой запрос.',429:'Лимит MOEX. Повторите позже.',502:'Не получен полный согласованный ответ TradeStats. Проверьте соединение и попробуйте снова.'};throw Error(safe[res.status]||'Источник TradeStats недоступен.')}
    if(packet.ticker!==ticker||packet.from!==from||packet.till!==till)throw Error('Контракт или период ответа не совпал. Сверка отменена.');
    report={result:reconcile(s.records,packet),packet,name:s.label};window.siInstrumentCatalogV24?.rememberComparison(packet,report.result);info.textContent='Сверка завершена. Это снимок на момент запроса.';draw();
   }catch(e){if(ticket===generation)info.textContent=e.name==='SyntaxError'||e.name==='TypeError'?'Шлюз не вернул данные. Проверьте соединение и вход на сайт.':e.message}
   finally{if(ticket===generation){q('check').disabled=false;abort=null}}
  };
  const dispose=()=>{if(panel!==d)return;panel=null;reset();q('key').value='';d.remove()};
  d.addEventListener('close',dispose,{once:true});d.querySelector('.head button').onclick=()=>d.close();
  d.addEventListener('click',e=>{if(e.target===d)d.close()});
  context(true);d.showModal();
 }
 window.siTradeStatsCheck=Object.freeze({open});
 window.addEventListener('pagehide',()=>{if(panel){const d=panel;d.querySelector('[data-k="key"]').value='';abort?.abort();if(d.open)d.close()}});
})();
