/* Browser-local reader for the observed 50-byte ProfitChart TickData layout.
   No terminal binary, account credentials, network requests or persistent storage. */
'use strict';
(() => {
  const RECORD=50, MAX_SELECTED=150000, MAX_SCANNED=2400000, MAX_FILES=16, MiB=1024*1024;
  const DAY=86400000, TICKERS=['SiH7','CRH7','CNYRUBF','USDRUBF'];
  const error=s=>{throw new Error(s)};
  function dayFrom(name){
    const m=/^(\d{4})\.(\d{2})\.(\d{2})\.(?:zip|gz|gzip)$/i.exec(name);
    if(!m)error('Дата должна быть в имени файла: ГГГГ.ММ.ДД.zip (или .gz).');
    const day=m.slice(1).join('-'),ts=Date.parse(day+'T00:00:00Z');
    if(!Number.isFinite(ts)||new Date(ts).toISOString().slice(0,10)!==day)error('Некорректная дата в имени файла.');
    return day;
  }
  function millis(n){
    if(!Number.isInteger(n)||n<1000000000||n>1235959999) return null;
    n-=1000000000;
    const h=Math.floor(n/10000000),m=Math.floor(n/100000)%100,s=Math.floor(n/1000)%100;
    return m<60&&s<60?((h*60+m)*60+s)*1000+n%1000:null;
  }
  const pad=(n,w=2)=>String(n).padStart(w,'0');
  const hhmmss=n=>`${pad(Math.floor(n/3600000))}:${pad(Math.floor(n/60000)%60)}:${pad(Math.floor(n/1000)%60)}.${pad(n%1000,3)}`;
  const fmt=n=>n.toLocaleString('ru-RU');
  function timeMinute(str){
    if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(str))error('Введите время в формате ЧЧ:ММ.');
    return (+str.slice(0,2)*60 + +str.slice(3))*60000;
  }
  // Use only prints EXACTLY at one best quote in an uncrossed, two-sided book.
  // A sign-to-aggressor convention is accepted only with balanced evidence
  // from BOTH signs, never by assuming +1=B. Evaluate each source day separately.
  function vote(price,bid,ask,bsize,asize){
    if(!(Number.isFinite(bid)&&Number.isFinite(ask)&&bid>0&&bid<ask&&bsize>0&&asize>0))return null;
    return price===ask?'B':price===bid?'S':null;
  }
  function calibrate(v){
    const strong=a=>{const n=a.B+a.S;return n>=20&&Math.max(a.B,a.S)/n>=0.95?(a.B>a.S?'B':'S'):null};
    const pos=strong(v.pos),neg=strong(v.neg);
    return pos&&neg&&pos!==neg?{pos,neg}:null;
  }
  async function walk(file,onChunk,signal){
    if(typeof DecompressionStream!=='function')error('Этот браузер не умеет распаковывать gzip. Откройте страницу в актуальном браузере.');
    const magic=new Uint8Array(await file.slice(0,2).arrayBuffer());
    if(magic[0]!==31||magic[1]!==139)error('Ожидался gzip из TickData (даже при расширении .zip), а не обычный ZIP/CSV.');
    if(signal?.aborted)error('Импорт отменён.');
    const reader=file.stream().pipeThrough(new DecompressionStream('gzip')).getReader();
    const abort=()=>{reader.cancel().catch(()=>{})};signal?.addEventListener('abort',abort,{once:true});
    let carry=null,complete=false;
    try{
      for(;;){let chunk;try{chunk=await reader.read()}catch{error('Повреждён или обрезан поток gzip. Выберите целый дневной архив.')}
        if(signal?.aborted)error('Импорт отменён.');if(chunk.done)break;
        let bytes=chunk.value;
        if(carry){const joined=new Uint8Array(carry.length+bytes.length);joined.set(carry);joined.set(bytes,carry.length);bytes=joined;carry=null}
        const end=bytes.byteLength-bytes.byteLength%RECORD;
        if(end)onChunk(new DataView(bytes.buffer,bytes.byteOffset,end));
        if(end!==bytes.byteLength)carry=bytes.slice(end);
      }
      if(carry)error('Распакованный файл обрывается посередине 50-байтовой записи.');
      complete=true;
    }finally{signal?.removeEventListener('abort',abort);if(!complete){try{await reader.cancel()}catch{}} reader.releaseLock()}
  }
  function convertDate(day,offsetMin){
    const base=Date.parse(day+'T00:00:00Z');
    const labels=[-2,-1,0,1,2].map(n=>new Date(base+n*DAY).toISOString().slice(0,10));
    return ms=>{const z=ms+(180-offsetMin)*60000,k=Math.floor(z/DAY);return [labels[2+k],hhmmss(z-k*DAY)]};
  }
  async function loadFiles(fileList,options={}){
    const files=Array.from(fileList||[]),offsetMin=options.offsetMin??180;
    if(!Number.isInteger(offsetMin)||offsetMin<-720||offsetMin>840)error('Некорректный сдвиг исходного времени относительно UTC.');
    if(files.length===0||files.length>MAX_FILES)error('Выберите от 1 до '+MAX_FILES+' дневных архивов.');
    if(files.some(f=>!Number.isSafeInteger(f.size)||f.size<=0||f.size>40*MiB)||files.reduce((s,f)=>s+f.size,0)>100*MiB)error('Лимит сжатых архивов: 40 МиБ на файл, 100 МиБ на подборку.');
    const start=timeMinute(options.start||'00:00'), end=timeMinute(options.end||'23:59')+59999;
    if(start>end)error('Начало интервала должно быть не позже окончания в пределах одного дня.');
    const dated=files.map(file=>({file,day:dayFrom(file.name)})).sort((a,b)=>a.day.localeCompare(b.day));
    for(let i=1;i<dated.length;i++)if(dated[i].day===dated[i-1].day)error('Два файла на '+dated[i].day+'. Выберите один дневной архив этого контракта, чтобы не удвоить сделки.');
    let scanned=0,unknown=0,knownOi=0;const records=[],days=[];
    for(const {file,day} of dated){
      let fileN=0,previous=-1,ordered=true;
      const rows=[],v={pos:{B:0,S:0},neg:{B:0,S:0}},stamp=convertDate(day,offsetMin);
      options.progress?.(day);
      try{await walk(file,data=>{
        if(scanned+data.byteLength/RECORD>MAX_SCANNED)error('Более '+fmt(MAX_SCANNED)+' распакованных записей. Выберите меньше файлов.');
        for(let i=0;i<data.byteLength;i+=RECORD){
          fileN++;scanned++;
          const ms=millis(data.getInt32(i,true)),price=data.getFloat64(i+4,true),quantity=data.getInt32(i+12,true),sign=data.getInt8(i+16);
          if(ms===null||!(Number.isFinite(price)&&price>0)||quantity<=0||(sign!==-1&&sign!==1))error('Запись №'+fileN+': время, цена, объём или байт направления не соответствуют известному формату.');
          if(ms<previous)ordered=false;previous=ms;
          const at=vote(price,data.getFloat64(i+21,true),data.getFloat64(i+29,true),data.getInt32(i+37,true),data.getInt32(i+41,true));
          if(at) v[sign===1?'pos':'neg'][at]++;
          if(ms<start||ms>end)continue;
          if(records.length+rows.length>=MAX_SELECTED)error('Более '+fmt(MAX_SELECTED)+' сделок в выбранном интервале. Сузьте часы или выберите меньше дней. Ничего не импортировано.');
          const rawOi=data.getInt32(i+17,true);
          rows.push({ms,price,quantity,sign,at,oi:rawOi>0?rawOi:null});
        }
      },options.signal)}catch(e){throw new Error(day+': '+e.message)}
      if(!fileN)error(day+': архив пуст.');
      const mapping=calibrate(v);let dayUnknown=0,dayKnown=0,prev=null;
      if(!ordered) rows.sort((a,b)=>a.ms-b.ms); // stable sort for display, not a proof of execution order
      for(let j=0;j<rows.length;j++){
        const x=rows[j],[tradedate,tradetime]=stamp(x.ms);let side=mapping?.[x.sign===1?'pos':'neg']??null;
        if(x.at&&x.at!==side)side=null;
        // No exchange sequence numbers. Repeated millisecond, adjacent uncertain
        // order, calendar/session boundary, missing snapshot or unattested daily
        // continuity: do NOT manufacture a per-trade OI difference.
        const unique=x.ms!==rows[j-1]?.ms&&x.ms!==rows[j+1]?.ms;
        const d=options.continuous===true&&ordered&&unique&&prev?.unique&&prev.day===tradedate&&prev.oi!==null&&x.oi!==null?x.oi-prev.oi:null;
        records.push({tradedate,tradetime,price:x.price,quantity:x.quantity,buysell:side,openposition:x.oi,oi_delta:d,...(d===null?{}:{oi_delta_kind:'estimated',oi_delta_estimated:true})});
        if(side===null){unknown++;dayUnknown++}if(d!==null){knownOi++;dayKnown++}
        prev={unique,day:tradedate,oi:x.oi};
      }
      days.push({day,total:fileN,selected:rows.length,mapping,votes:v,unknown:dayUnknown,knownOi:dayKnown,ordered});
    }
    if(!records.length)error('В указанном интервале нет записей. Измените часы исходного архива.');
    return {records,days,scanned,unknown,knownOi};
  }
  const api=Object.freeze({loadFiles,dayFrom,millis,calibrate,vote,MAX_SELECTED});globalThis.SiProfitArchive=api;
  if(typeof window==='undefined'||typeof document==='undefined')return;
  function show(){
    const existing=document.getElementById('si-pc-dialog');if(existing?.open)return;
    const d=document.createElement('dialog');d.id='si-pc-dialog';d.setAttribute('aria-labelledby','si-pc-title');d.style.cssText='width:min(590px,96vw);max-height:90dvh;overflow:auto';
    d.innerHTML=`<div class="head"><b id="si-pc-title">ProfitChart · архив сделок</b><button type="button" data-pc="close" aria-label="Закрыть">×</button></div>
      <div style="padding:14px 16px;line-height:1.45;display:grid;gap:12px">
      <p style="margin:0">Выберите дневные файлы <b>ГГГГ.ММ.ДД.zip</b> из папки TickData. Они читаются в браузере и не отправляются на сервер.</p>
      <label>Дневные архивы <input data-pc="files" type="file" accept=".zip,.gz,.gzip" multiple style="width:100%;height:auto;padding:6px;box-sizing:border-box"></label>
      <label>Контракт архива <select data-pc="ticker" style="width:100%"><option value="">Выберите контракт</option>${TICKERS.map(t=>'<option>'+t+'</option>').join('')}</select></label>
      <label>Часовой пояс времени в файле <select data-pc="zone" style="width:100%"></select></label>
      <div style="display:flex;flex-wrap:wrap;gap:10px"><label>С <input data-pc="start" type="time" value="00:00"></label><label>По <input data-pc="end" type="time" value="23:59"></label> <small>По часам архива, для каждого дня</small></div>
      <label style="display:flex;align-items:flex-start;gap:8px"><input data-pc="continuous" type="checkbox" style="height:18px;flex-shrink:0"><span>Подтверждаю, что дневная лента непрерывна. Вычислять ΔОИ только между однозначно упорядоченными сделками.</span></label>
      <details><summary style="cursor:pointer">Как определяется сторона и ΔОИ</summary><p>Для каждого файла сверяем оба знака направления с исполнениями точно по Bid или Ask при положительных объёмах заявок и ненулевом спреде. Нужно не менее 20 таких наблюдений для каждого знака и не менее 95% согласия с противоположными сторонами. Если сверка не удалась или конкретная котировка противоречит знаку, сторона неизвестна.</p><p>В файле нет биржевого номера сделки. Совпадения по миллисекундам не удаляются. На границах дней, рядом с одинаковыми метками, при нарушении хронологии или отсутствии положительного снимка ОИ разность не вычисляется. Без подтверждения непрерывности ΔОИ не вычисляется вообще.</p></details>
      <button type="button" data-pc="preview">Проверить файлы</button><div data-pc="out" role="status" aria-live="polite" style="white-space:pre-line;overflow-wrap:anywhere"></div><button hidden type="button" data-pc="apply">Подтвердить импорт</button>
      </div>`;
    const $=n=>d.querySelector('[data-pc="'+n+'"]'),z=$('zone');
    const offsets=new Set(Array.from({length:27},(_,i)=>(i-12)*60));for(const q of [-570,-210,210,270,330,345,390,525,570,630,765])offsets.add(q);
    for(const n of [...offsets].sort((a,b)=>a-b)){const o=document.createElement('option');o.value=String(n);o.textContent=n===180?'МСК · UTC+03:00 (предположение по умолчанию)':`UTC${n<0?'−':'+'}${pad(Math.floor(Math.abs(n)/60))}:${pad(Math.abs(n)%60)}`;o.selected=n===180;z.append(o)}
    let source=null,parsed=null,busy=false;
    const fields=['files','ticker','zone','start','end','continuous'];
    const reset=()=>{parsed=null;$('out').textContent='';$('apply').hidden=true};
    fields.forEach(k=>$(k).addEventListener('change',reset));
    const setBusy=b=>{busy=b;fields.forEach(k=>$(k).disabled=b);$('preview').disabled=b;$('apply').disabled=b};
    $('close').onclick=()=>d.close();
    d.addEventListener('close',()=>{source?.abort();parsed=null;d.remove()},{once:true});
    $('preview').onclick=async()=>{
      if(busy)return;reset();if(!TICKERS.includes($('ticker').value)){$('out').textContent='Выберите контракт: в дневном файле его код не записан.';return}
      setBusy(true);source=new AbortController();
      try{const res=await loadFiles($('files').files,{signal:source.signal,offsetMin:Number(z.value),start:$('start').value,end:$('end').value,continuous:$('continuous').checked,progress:day=>{$('out').textContent='Проверяю '+day+'…'}});
        if(!d.open)return;parsed={...res,ticker:$('ticker').value};
        const lines=parsed.days.map(x=>`${x.day}: ${fmt(x.selected)} из ${fmt(x.total)} сделок; ${x.mapping?`+1 → ${x.mapping.pos}, −1 → ${x.mapping.neg}`:'знак не подтверждён'} (сверок +1/−1: ${fmt(x.votes.pos.B+x.votes.pos.S)}/${fmt(x.votes.neg.B+x.votes.neg.S)}).${x.ordered?'':' Исходный порядок нарушен: ΔОИ нет.'}`);
        $('out').textContent=`${parsed.ticker} · ${fmt(parsed.records.length)} сделок; отображение в МСК.\n${lines.join('\n')}\nБез стороны: ${fmt(parsed.unknown)}. Известная ΔОИ: ${fmt(parsed.knownOi)} из ${fmt(parsed.records.length)}.\nИмпорт заменит текущий набор данных графика.`;
        $('apply').textContent=`Подтвердить импорт · ${parsed.ticker}`;$('apply').hidden=false;
      }catch(e){if(d.open)$('out').textContent=e.message}finally{setBusy(false)}
    };
    $('apply').onclick=async()=>{if(busy||!parsed)return;setBusy(true);
      try{const {ticker,records,unknown,knownOi,days}=parsed;
        if(typeof window.siLocalFeed?.apply!=='function')error('Модуль локальной ленты недоступен. Обновите страницу.');
        await window.siLocalFeed.apply({ticker,records,label:'ProfitChart · '+ticker,warning:`Файлов: ${days.length}. Сторона неизвестна: ${fmt(unknown)}. ΔОИ известна у ${fmt(knownOi)} из ${fmt(records.length)}. Приведено к МСК; исходный пояс: ${z.selectedOptions[0].textContent}.`});d.close();
      }catch(e){$('out').textContent=e.message}finally{setBusy(false)}
    };
    document.body.append(d);d.showModal();
  }
  (window.siSourceModules??={}).profitchart=show;
})();
