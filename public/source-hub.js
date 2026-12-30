/* Private, browser-local source orchestration. No trading actions or file uploads. */
(()=>{'use strict';
 if(!globalThis.siOiKindV20&&typeof require==='function')require('./upgrade-cluster.js');
 const targets=['SiH7','CRH7','CNYRUBF','USDRUBF'];const valid=n=>typeof n==='number'&&Number.isFinite(n);const val=x=>x==null||String(x).trim()===''?null:Number.isFinite(+x)?+x:null;
 const normalizeTicker=x=>targets.find(k=>k.toUpperCase()===String(x).toUpperCase())||null;
 const validDate=d=>/^\d{4}-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
 function makeRows(input,ticker,futoimap=new Map(),label=''){
  if(!Array.isArray(input)||input.length<1||input.length>150000)throw Error('Нужно от 1 до 150 000 сделок за одну загрузку.');
  const records=input.map((x,i)=>{
    if([x.secid,x.SECID].some(code=>code!=null && String(code).trim()!=='' && String(code).trim().toUpperCase()!==String(ticker).toUpperCase()))throw Error('Код сделки не совпадает с выбранным контрактом (строка '+(i+1)+').');
    const day=String(x.tradedate||''),t=String(x.tradetime||''),m=/^(\d\d):(\d\d):(\d\d)(?:[.,](\d{1,9}))?$/.exec(t),p=val(x.price),q=val(x.quantity??x.qty),side=String(x.buysell||'?').toUpperCase(),d=val(x.oi_delta),oi=val(x.openposition??x.open_pos);
    if(!validDate(day)||!m||+m[1]>23||+m[2]>59||+m[3]>59||!(p>0)||!(q>0))throw Error('Неверные дата, время, цена или объём в строке '+(i+1));
    const ti=day+' '+t.slice(0,8)+(m[4]||'').padEnd(9,'0'),r={...x,tradedate:day,tradetime:t.replace(',','.'),price:p,quantity:q,buysell:['B','S'].includes(side)?side:'?',openposition:oi!=null&&oi>=0?oi:null,oi_delta:d,secid:ticker};return {r,ti,i,min:+m[1]*60 + +m[2]};
  });records.sort((a,b)=>a.ti.localeCompare(b.ti)||a.i-b.i);
  const map=new Map();let known=0,sided=0,vol=0,unknownVol=0;
  for(const {r,min} of records){const day=r.tradedate,bucket=Math.floor(min/5),k=day+'/'+bucket,minute=(bucket+1)*5,t=day+' '+String(Math.floor(minute/60)).padStart(2,'0')+':'+String(minute%60).padStart(2,'0');
   let b=map.get(k);if(!b){b={t,o:r.price,h:r.price,l:r.price,c:r.price,v:0,buy:0,sell:0,u:0,n:0,known:0,ds:0,oi:r.openposition};map.set(k,b)}
   b.h=Math.max(b.h,r.price);b.l=Math.min(b.l,r.price);b.c=r.price;b.v+=r.quantity;b.n++;b.oi=r.openposition;vol+=r.quantity;
   if(r.buysell==='B'){b.buy+=r.quantity;sided++;}else if(r.buysell==='S'){b.sell+=r.quantity;sided++;}else{b.u+=r.quantity;unknownVol+=r.quantity;}
   if(['explicit','strict_derived'].includes(globalThis.siOiKindV20(r,label))){b.known++;b.ds+=r.oi_delta;known++;}
  }
  const rows=[],meta=new Map();for(const b of map.values()){const d=b.known===b.n?b.ds:null,oi0=d!=null&&valid(b.oi)&&b.oi-d>=0?b.oi-d:null;rows.push([b.t,b.o,b.h,b.l,b.c,b.v,b.u?null:b.buy,b.u?null:b.sell,oi0,b.oi,...(futoimap.get(b.t)||Array(8).fill(null))]);meta.set(b.t,{complete:valid(d),d,known:b.known,n:b.n,u:b.u});}
  return {rows,records:records.map(x=>x.r),meta,known,sided,vol,unknownVol,first:records[0].r.tradedate,last:records.at(-1).r.tradedate};
 }
 // The independent FUTOI layer is attached only at exact, confirmed five-minute timestamps.
 function validFutoiMap(input){
  const out=new Map();if(!input||typeof input.entries!=='function')return out;
  for(const [stamp,values] of input.entries()){
   if(typeof stamp!=='string'||!/^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(stamp)||!validDate(stamp.slice(0,10))||+stamp.slice(11,13)>23||+stamp.slice(14)>59||+stamp.slice(14)%5!==0)continue;
   if(!Array.isArray(values)||values.length!==8||values.some(v=>!Number.isSafeInteger(v)||v<0))continue;
   out.set(stamp,Array.from(values));
  }
  return out;
 }
 function composeFutoi(base,layer){return new Map([...validFutoiMap(base),...validFutoiMap(layer)])}
 // A reported per-trade OI is not a per-trade delta. Derive only on proven adjacent
 // ISS records, never across a change of session/date, off-market/unknown rows, or sources.
 function deriveISSDelta(records,ticker){
   if(!Array.isArray(records)||!records.every(r=>r?.source==='MOEX ISS'&&r.secid===ticker&&r.board==='RFUD'))return records;
   const goodID=x=>typeof x==='string'&&/^[1-9]\d{0,18}$/.test(x);
   const goodOI=x=>Number.isSafeInteger(x)&&x>=0;
   const stamp=r=>r.tradedate+' '+r.tradetime.slice(0,8)+'.'+(r.tradetime.split('.')[1]||'').padEnd(9,'0');
   return records.map((r,i)=>{
     const p=records[i-1];let d=null;
     if(p&&r.gap_before!==true&&validDate(r.trade_session_date)&&r.trade_session_date===p.trade_session_date&&r.tradedate===p.tradedate&&
       r.offmarketdeal===0&&p.offmarketdeal===0&&goodID(r.recno)&&goodID(p.recno)&&BigInt(r.recno)===BigInt(p.recno)+1n&&
       goodOI(r.openposition)&&goodOI(p.openposition)&&typeof r.tradetime==='string'&&typeof p.tradetime==='string'&&stamp(r)>=stamp(p)){
       const change=r.openposition-p.openposition;if(Number.isSafeInteger(change))d=change;
     }
     return {...r,oi_delta:d,oi_delta_kind:d==null?'unknown':'strict_derived',oi_delta_estimated:false};
   })
 }
 function calcBars(part,frame,aggregateFn,meta){
  const a=aggregateFn(part,frame),buckets=new Map();for(const r of part){const v=+r[0].slice(11,13)*60 + +r[0].slice(14),k=r[0].slice(0,10)+'/'+Math.floor((v-1)/frame),m=meta.get(r[0]);let b=buckets.get(k)||{d:0,complete:true,n:0,known:0,u:0};b.d+=m?.d??0;b.complete=b.complete&&!!m?.complete;b.n+=m?.n||0;b.known+=m?.known||0;b.u+=m?.u||0;buckets.set(k,b)}
  for(const b of a){const x=buckets.get(b.key);b.doi=x?.complete?x.d:null;b.coverage=x?.n?x.known/x.n:0;b.unknownVolume=x?.u||0}return a;
 }
 if(typeof document==='undefined'){globalThis.siFeedMath={makeRows,calcBars,normalizeTicker,validFutoiMap,composeFutoi,deriveISSDelta};return;}
 const oldLoad=load,oldRange=range,oldSetStatus=setStatus,oldDraw=draw,moexConnect=connection,oldOffline=offline,oldSetLive=setLive;
 const archiveOptions=originalOptions;let current=null,sourceState=null,pending=null;let archiveFUTOI=new Map();const memory=new Map(),layers=new Map(),historyLayers=new Map();let switchSerial=0;
 const esc=escapeHtml;
 const mks=()=>window.siSourceModules||{};
 function stopCSV(){const m=mks();if(typeof m.stopLocalCSV==='function')m.stopLocalCSV();else m.localcsv?.stop?.()}
 function stopFinam(){mks().finam?.stop?.();window.siFinamLive?.stop?.()}
 function stopOthers(except){if(except!=='localcsv')stopCSV();if(except!=='finam')mks().finam?.stop?.();if(except!=='finamlive')window.siFinamLive?.stop?.();if(except!=='isslive')window.siISSLive?.stop?.()}
 function pauseLiveForImport(except){stopOthers(except==='isslive'?'isslive':undefined);++switchSerial;return true}
 function resetLocal(){current=null;pending=null;sourceState=null;archiveFUTOI=new Map()}
 function emit(){window.dispatchEvent(new CustomEvent('si-feed-changed'))}
 function restore(clearCache=false){++switchSerial;stopOthers();if(clearCache&&current)memory.delete(current.ticker);resetLocal();const r=offline();emit();return r}
 function statusLabel(){if(!current)return;const d=current.data,idSrc=id('source');idSrc.textContent=current.label==='ISS Promo · опрос'&&!window.siISSLive?.getState?.()?.active?'ISS Promo · снимок':current.label;const n=d.records.length;id('count').textContent=fmt(n)+' сделок';id('note').textContent='ΔОИ '+Math.round(100*d.known/n)+'% · сторона '+Math.round(100*d.sided/n)+'%';id('note').title=[current.warning,sourceState?.text||sourceState?.message,'Сделок '+n,'Неизвестный объём '+d.unknownVol].filter(Boolean).join(' · ');id('src').textContent=contract+' · '+(current.label==='ISS Promo · опрос'?(window.siISSLive?.getState?.()?.active?'ISS Promo · опрос':'ISS Promo · снимок'):/Finam · поток/i.test(current.label)?(window.siFinamLive?.getState?.()?.active?(sourceState?.phase==='streaming'?'Finam · поток':'Finam · '+(sourceState?.phase||'ожидание')):'Finam · снимок потока'):['waiting','changed','opened'].includes(sourceState?.phase)?'CSV · авто':current.label);id('src').title=sourceState?.text||sourceState?.message||current.warning;id('connect').classList.remove('linked');id('archive').title=id('note').title;}
 function selectDates(){if(!current)return;for(const k of ['start','end'])Object.assign(id(k),{min:current.data.first,max:current.data.last,value:k==='start'?current.data.first:current.data.last})}
 function showLocal(reset){
  const data=current.data,a=id('start').value,z=id('end').value,part=data.rows.filter(r=>r[0].slice(0,10)>=a&&r[0].slice(0,10)<=z);if(!part.length){selectDates();throw Error('Нет сделок за выбранный период.');}
  const prevFirst=bars[first]?.t,oldSpan=span,wasEnd=first+span>=limit,oldTF=tf;tf=+id('tf').value;contract=current.ticker;raw=data.rows;bars=calcBars(part,tf,aggregate,data.meta);limit=bars.length;indexTicks();indexOTC();
  if(reset||oldTF!==tf){pointer=null;drag=null;home();restoreMarks();}else{span=Math.max(1,Math.min(limit,oldSpan));first=wasEnd?limit-span:clamp(bars.findIndex(b=>b.t>=prevFirst),0,limit-span);draw()}
  buttons();statusLabel();renderPage();checkAlerts();
 }
 function layerMessage(ticker,d){
   const matched=d.rows.filter(r=>r.slice(10,18).every(valid)).length,layer=layers.get(ticker),added=d.rows.filter(r=>layer?.map.has(r[0])).length,saved=d.rows.filter(r=>!layer?.map.has(r[0])&&historyLayers.get(ticker)?.map.has(r[0])).length;
   return [added?'AlgoPack: '+added+' из '+d.rows.length+' совпавших 5М-снимков семейства.':'Нет совпавших снимков независимого слоя AlgoPack.',saved?'Локальный кэш MOEX: '+saved+' совпавших M5.':'',matched>added+saved?'Архив M5: '+(matched-added-saved)+' снимков семейства.':'',layer?.warning||''].filter(Boolean).join(' ');
 }
 function composed(ticker,baseline){return composeFutoi(composeFutoi(baseline,historyLayers.get(ticker)?.map),layers.get(ticker)?.map)}
 function enrichFutoi(ticker,map,info={},history=false){
   ticker=normalizeTicker(ticker);if(!ticker)return {matched:0,total:0};
   const layer={map:validFutoiMap(map),warning:String(info.warning||info.status||'').slice(0,500)};
   (history?historyLayers:layers).set(ticker,layer);
   const item=current?.ticker===ticker?current:memory.get(ticker);
   if(!item){emit();return {matched:0,total:0}}
   const resultMap=composed(ticker,item.baseline||new Map());
   const stats={matched:item.data.rows.filter(r=>layer.map.has(r[0])).length,total:item.data.rows.length};
   if(item===current){
    if(!id('replay').hidden){if(!pending)pending={ticker:item.ticker,records:item.data.records,label:item.label,warning:item.baseWarning};return {...stats,deferred:true}}
    const data={...item.data,rows:item.data.rows.map(r=>[...r.slice(0,10),...(resultMap.get(r[0])||Array(8).fill(null))])};
    current={...item,data,warning:[item.baseWarning,layerMessage(ticker,data)].filter(Boolean).join(' ')};
    memory.set(ticker,current);showLocal(false);statusLabel();emit();
   }else{
    const data={...item.data,rows:item.data.rows.map(r=>[...r.slice(0,10),...(resultMap.get(r[0])||Array(8).fill(null))])};
    memory.set(ticker,{...item,data,warning:[item.baseWarning,layerMessage(ticker,data)].filter(Boolean).join(' ')});emit();
   }
   return stats
 }
 function summaryObj(d){return {count:d.records.length,oiKnown:d.known,sideKnown:d.sided,bars:d.rows.length,from:d.first,to:d.last}}
 function apply(payload){
  if(payload.archived)stopOthers();
  else {
   if(payload.label!=='Finam · поток'&&window.siFinamLive?.getState?.()?.active)window.siFinamLive.stop();
   if(payload.label!=='ISS Promo · опрос'&&window.siISSLive?.getState?.()?.active)window.siISSLive.stop();
  }
  const ticker=normalizeTicker(payload.ticker);if(!ticker)throw Error('Выбери один из четырёх контрактов: '+targets.join(', '));
  const label=String(payload.label||'Локальный источник').trim().slice(0,70),isISSPoll=label==='ISS Promo · опрос',isISSMulti=label==='ISS Promo · архив 4',warning=[String(payload.warning||'').slice(0,1200),(isISSPoll||isISSMulti)?'ΔОИ в графике только между соседними RECNO одной сессии, при известном ОИ и подтверждённых биржевых сделках; покрытие частичное.':''].filter(Boolean).join(' '),same=current?.ticker===ticker&&current?.label===label;
  if(same&&!id('replay').hidden){pending=payload;return {deferred:true};}
  // Existing local source can retain historical FUTOI from the matching previously loaded data only, same timestamp.
  if(!same){
   sourceState=null;archiveFUTOI=new Map(memory.get(ticker)?.baseline||[]);
   if(contract===ticker){
    if(current)archiveFUTOI=new Map(current.baseline||[]);
    else if(ticker!=='CNYRUBF'&&ticker!=='USDRUBF')for(const r of raw)if(r.slice(10,18).every(valid)){
      const v=r.slice(10,18);archiveFUTOI.set(r[0],v);
      window.siFutoiContextV11?.rememberBaseline(ticker,r,v,online?'moex':'archive');
    }
   }
  }
  const d=makeRows((isISSPoll||isISSMulti)?deriveISSDelta(payload.records,ticker):payload.records,ticker,composed(ticker,archiveFUTOI),label),oldFrom=id('start').value,oldTo=id('end').value,oldLast=current?.data.last;
  current={ticker,label,baseWarning:warning,baseline:new Map(archiveFUTOI),warning:[warning,layerMessage(ticker,d)].filter(Boolean).join(' '),data:d};
  if(!same){pending=null;pause();id('replay').hidden=true;++serial;online=false;auto=false;token='';chooseAuto();resetInstrument();contract=ticker;id('ticker').innerHTML=archiveOptions; if(![...id('ticker').options].some(o=>o.value===ticker))id('ticker').add(new Option(ticker,ticker),0);id('ticker').value=ticker;selectDates();page.selectedIndex=0;marks=[];}
  else{for(const k of ['start','end']){id(k).min=d.first;id(k).max=d.last}id('start').value=oldFrom<d.first?d.first:oldFrom;id('end').value=oldTo===oldLast||oldTo>d.last?d.last:oldTo;if(id('start').value>id('end').value)selectDates();}
  showLocal(!same);ingestTicks(d.records,true,{continuous:false,sourceLabel:current.label});memory.set(ticker,current);statusLabel();emit();return summaryObj(d);
 }
 range=function(){if(current&&id('ticker').value===current.ticker)return selectDates();if(current&&id('ticker').value!==current.ticker){const k=id('ticker').value;stopOthers();resetLocal();contract='';resetInstrument();id('ticker').innerHTML=archiveOptions;if([...id('ticker').options].some(o=>o.value===k))id('ticker').value=k;}return oldRange()};
 load=async function(reset=false){if(!current){try{return await oldLoad(reset)}finally{emit()}};if(id('ticker').value!==current.ticker){const k=id('ticker').value;stopOthers();resetLocal();contract='';resetInstrument();id('ticker').innerHTML=archiveOptions;if([...id('ticker').options].some(o=>o.value===k))id('ticker').value=k;oldRange();try{return await oldLoad(true)}finally{emit()}}try{showLocal(reset)}catch(e){notify(e.message)}finally{emit()}};
 setStatus=function(m){if(current)return statusLabel();return oldSetStatus(m)};
 draw=function(){oldDraw();if(current&&id('legend')&&!globalThis.siParticipantMarkersV21)id('legend').textContent='Сделки · '+current.label+' · покрытие ΔОИ '+Math.round(100*current.data.known/current.data.records.length)+'%'};
 const oldReplay=replay;replay=function(on){if(on&&window.siISSLive?.getState?.()?.active){window.siISSLive.stop();notify('Опрос ISS остановлен для режима повтора.')}oldReplay(on);if(!on&&pending){const p=pending;pending=null;apply(p)}};
 const feedState=()=>current?{ticker:current.ticker,label:current.label,...summaryObj(current.data),kind:'local',phase:sourceState?.phase||'snapshot',warning:current.warning,futoi:{matched:current.data.rows.filter(r=>layers.get(current.ticker)?.map.has(r[0])).length,total:current.data.rows.length}}:contract?{ticker:contract,label:online?'MOEX AlgoPack':'Архив Si',kind:online?'moex':'archive',count:bars.length,bars:bars.length,from:bars[0]?.t?.slice(0,10),to:bars.at(-1)?.t?.slice(0,10),phase:online?'snapshot':'archive'}:null;
 const inventory=()=>[...memory.values()].map(x=>({ticker:x.ticker,label:x.label,...summaryObj(x.data),kind:'cache'}));
 function exportCurrent(){if(current)return {ticker:current.ticker,label:current.label,warning:current.warning,records:current.data.records.map(x=>({...x}))};if(normalizeTicker(contract)&&tapeTicker===contract&&ticks.length){const records=ticks.map(x=>({tradedate:x.day,tradetime:x.t.slice(11),price:x.p,quantity:x.v,buysell:x.side,openposition:x.oi,oi_delta:x.d,recno:x.rec||undefined,tradeno:x.no||undefined,passive_group:x.g===0?'FIZ':x.g===1?'YUR':undefined,secid:contract}));return {ticker:contract,label:online?'MOEX · фрагмент сделок':'CSV · фрагмент сделок',warning:'Сохранён только загруженный фрагмент, полный охват истории не подтверждён.',records}}return null;}
 function activateCached(x){stopOthers();resetLocal();archiveFUTOI=new Map(x.baseline||[]);++serial;online=false;auto=false;token='';chooseAuto();resetInstrument();current=x;contract=x.ticker;id('ticker').innerHTML=archiveOptions;if(![...id('ticker').options].some(o=>o.value===x.ticker))id('ticker').add(new Option(x.ticker,x.ticker),0);id('ticker').value=x.ticker;selectDates();page.selectedIndex=0;marks=[];showLocal(true);ingestTicks(x.data.records,true,{continuous:false,sourceLabel:x.label});statusLabel();emit();return summaryObj(x.data);}
 async function switchTicker(requested){
   const k=normalizeTicker(requested);if(!k)throw Error('Неизвестный контракт.');const n=++switchSerial;
   if(window.siFinamLive?.getState?.()?.active&&window.siFinamLive.select(k)){return feedState()}
   if(window.siISSMulti?.getState?.()?.active&&window.siISSMulti.getState().byTicker?.[k]?.count>0){if(await window.siISSMulti.show(k))return feedState();if(n!==switchSerial)return null;}
   const iss=window.siISSLive?.getState?.();if(iss?.active&&iss.ticker!==k)window.siISSLive.stop();
   if(iss?.active&&iss.ticker===k&&contract!==k){notify('Ожидаем сделки ISS '+k);return feedState()}
   if(contract===k&&bars.length)return feedState();
   const saved=memory.get(k);if(saved)return activateCached(saved);
   let archived=null;if(window.siTickVault?.latest)try{archived=await window.siTickVault.latest(k)}catch{}if(n!==switchSerial)return null;
   if(archived)return apply({...archived,archived:true});
   if(online&&[...id('ticker').options].some(o=>o.value===k)){id('ticker').value=k;providerDates();return await load(true)}
   if(catalog.some(row=>row[0]===k)){stopOthers();resetLocal();++serial;online=false;auto=false;token='';chooseAuto();resetInstrument();contract='';id('ticker').innerHTML=archiveOptions;id('ticker').value=k;oldRange();return await load(true)}
   chooseSource(k);return null;
 }
 setLive=function(...args){const result=oldSetLive(...args);emit();return result};
 // Read-only metadata for the exact M5 table. Never read chart aggregates at higher timeframes.
 function futoiContextInput(ticker){
   const api=window.siFutoiContextV11;if(!api||ticker!==contract)return [];
   if(current)return api.baseObservations(ticker,current.baseline);
   return api.chartObservations(ticker,raw,online?'moex':'archive');
 }
 window.siLocalFeed={futoiContextInput,enrichFutoiHistory:(k,m)=>enrichFutoi(k,m,{},true),apply,enrichFutoi,pauseLiveForImport,clear:()=>restore(true),beforeMOEX:()=>{++switchSerial;stopOthers();if(current){resetInstrument();contract='';}resetLocal();},status:s=>{if(current&&(!s.ticker||s.ticker===current.ticker)){sourceState=s;statusLabel();emit()}},getState:feedState,inventory,exportCurrent,switchTicker,qualitySnapshot:()=>current?{ticker:current.ticker,label:current.label,records:current.data.records}:null};
 function openSource(key,preferred){const module=mks()[key];if(typeof module!=='function'){notify('Источник пока недоступен.');return;}if(!['futoi','iss','issmulti'].includes(key))stopOthers(key);if(key!=='localcsv'&&D.open)D.close();module(preferred||(key==='finamlive'&&window.siFinamLive?.getState?.()?.active?undefined:normalizeTicker(contract)));if(preferred){const selector={profitchart:'[data-pc="ticker"]',localcsv:'#lcTicker',finam:'#finam-ticker',iss:'#iss-ticker'}[key],el=selector&&document.querySelector(selector);if(el){el.value=preferred;el.dispatchEvent(new Event('change',{bubbles:true}))}}}
 function chooseSource(requested){
  const preferred=normalizeTicker(requested),d=current?.data,bodyText=current?'<p><b>'+esc(current.label)+' · '+esc(current.ticker)+'</b><br>'+fmt(d.records.length)+' сделок · '+d.first+' – '+d.last+'<br>ОИ известно: '+fmt(d.known)+' / '+fmt(d.records.length)+' · сторона: '+fmt(d.sided)+' / '+fmt(d.records.length)+'</p><p>'+esc(current.warning)+'</p>':'<p>Биржевая история не входит в эту сборку. Подключи поток Finam, загрузи биржевой фрагмент ISS и добавь независимый слой ФИЗ/ЮР.</p>';
  dialog('Источники рыночных данных'+(preferred?' · '+preferred:''),(preferred?'<p>Для '+preferred+' в текущем сеансе нет загруженных сделок. Выбери источник.</p>':'')+bodyText+'<div class="source-grid"><button id="src_finam_live"><b>Finam · онлайн (WS)</b><span>Поток рыночных сделок по 4 контрактам, ключ только чтение</span></button><button id="src_iss"><b>MOEX ISS · догрузка</b><span>Anon или Promo: догрузка, проверка ID и опрос</span></button><button id="src_iss_multi"><b>MOEX ISS · архив 4</b><span>Одновременная локальная запись четырёх контрактов Promo</span></button><button id="src_futoi"><b>AlgoPack · ФИЗ/ЮР</b><span>Независимый слой открытых позиций; обновление 5 минут</span></button><button id="src_calibration"><b>Калибровка Si</b><span>Только ваш локальный JSON; без отправки файла</span></button><button id="src_archive"><b>Учебный пример</b><span>Синтетическая лента без сети и ключа</span></button><button id="src_moex"><b>MOEX AlgoPack</b><span>TradeStats, FUTOI и доступная лента</span></button><button id="src_profit"><b>ProfitChart</b><span>Локальные архивы .zip/.gz, без передачи файлов</span></button><button id="src_csv"><b>Локальный CSV / gRPC</b><span>Файл сборщика Finam, импорт или чтение при открытой вкладке</span></button><button id="src_finam"><b>Finam REST</b><span>Только ключ read-only: последний доступный фрагмент сделок</span></button><button id="src_vault"><b>Тиковый архив</b><span>Сохранённые в браузере собственные сделки</span></button></div><p class="small">Источники разделены: ISS можно сверить и явно применить; AlgoPack добавляет только снимки семейства. Торговые команды отсутствуют.</p>',true);
  id('src_finam_live').onclick=()=>openSource('finamlive',preferred);id('src_iss').onclick=()=>openSource('iss',preferred);id('src_iss_multi').onclick=()=>openSource('issmulti',preferred);id('src_futoi').onclick=()=>openSource('futoi',preferred);id('src_calibration').onclick=()=>window.siLoadReleaseFit();id('src_archive').onclick=()=>{D.close();window.siOpenReleaseDemo();};id('src_moex').onclick=()=>moexConnect(preferred);id('src_profit').onclick=()=>openSource('profitchart',preferred);id('src_csv').onclick=()=>openSource('localcsv',preferred);id('src_finam').onclick=()=>openSource('finam',preferred);id('src_vault').onclick=()=>{if(!window.siTickVault){notify('Архив недоступен');return;}D.close();window.siTickVault.open(preferred||contract)};
 }
 const button=document.createElement('button');button.id='sources-hub';button.textContent='Источники';button.title='Finam онлайн, ISS Promo/публичный, AlgoPack, ProfitChart, CSV';id('connect').before(button);button.onclick=chooseSource;
 const upgrades=(window.siUpgradeActions??={});
 upgrades.finamLive=()=>openSource('finamlive');
 upgrades.issBackfill=()=>openSource('iss');
 upgrades.issMulti=()=>openSource('issmulti');
 upgrades.tradeStatsCheck=()=>window.siTradeStatsCheck?.open(normalizeTicker(contract)||undefined);
 upgrades.orderbook=()=>window.siOrderbook?.open(normalizeTicker(contract)||undefined);
 upgrades.futoiLayer=()=>openSource('futoi');
 const originalChange=id('ticker').onchange;
 id('ticker').onchange=()=>{
   const candidate=normalizeTicker(id('ticker').value),live=window.siFinamLive?.getState?.(),iss=window.siISSLive?.getState?.();
   if(window.siISSMulti?.getState?.()?.active&&candidate&&window.siISSMulti.getState().byTicker?.[candidate]?.count>0){id('ticker').value=contract;void switchTicker(candidate);return}
   if(live?.active&&candidate){id('ticker').value=contract;void switchTicker(candidate);return}
   if(iss?.active&&candidate&&candidate!==iss.ticker){id('ticker').value=contract;void switchTicker(candidate);return}
   if((live?.active||iss?.active)&&!candidate)stopOthers();
   originalChange();
 };
 id('archive').onclick=()=>{if(current)chooseSource();else menu('archive')};id('connect').onclick=()=>{if(current)chooseSource();else moexConnect()};
 const css=document.createElement('style');css.textContent='.source-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin:12px 0}.source-grid button{text-align:left;white-space:normal;height:auto;min-height:84px;display:grid;align-content:center;gap:4px;padding:12px;border:1px solid #405674;border-radius:8px;color:#dcf6ef;background:#202a38}.source-grid button span{font-size:13px;color:#bbc8da}.source-grid button:hover{border-color:#5ac9b8}#sources-hub{border-color:#4a8f84;color:#b1e6d9}#archive #source{display:inline-block;max-width:145px;overflow:hidden;text-overflow:ellipsis;vertical-align:bottom;white-space:nowrap}@media(max-width:700px){.source-grid{grid-template-columns:1fr}#sources-hub{min-width:80px}}';document.head.append(css);
})();
