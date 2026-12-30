/* One local read-only file. No requests, persistent storage, credentials, or directory handles. */
'use strict';
(()=>{
const TICKERS=['SiH7','CRH7','CNYRUBF','USDRUBF'];
const HEAD=16384, WINDOW=2*1024*1024, ROWS=20000, INTERVAL=4000;
const fields={
 stamp:['timestamp_utc','ts_utc','time_utc','datetime_utc','utc_timestamp','timestamp','datetime','date_time','ts','moment'],
 day:['tradedate','trade_date','trade_day','date','date_utc'],
 time:['tradetime','trade_time','time','time_utc'],
 price:['price','price_deal','trade_price','last_price','last'], qty:['quantity','qty','size','volume','lots'],
 side:['buysell','buy_sell','side','trade_side','direction','aggressor_side'],
 oi:['openposition','open_position','openinterest','open_interest','open_pos','oi'],
 delta:['oi_delta','delta_oi','open_interest_delta'],
 no:['tradeno','trade_no','trade_id','id_deal','deal_id','id_trade','tradeid','id'],
 rec:['recno','rec_no'], symbol:['secid','ticker','symbol','security_code','seccode','instrument','instrument_code']
};
const labels={stamp:'Дата и время',day:'Дата отдельно',time:'Время отдельно',price:'Цена',qty:'Количество (лоты)',side:'Сторона агрессора',oi:'Открытый интерес',delta:'Изменение ОИ',no:'Номер сделки',rec:'Порядковый номер',symbol:'Тикер'};
const norm=s=>String(s??'').trim().toLowerCase().replace(/^#|^<|>$/g,'').replace(/[\s-]+/g,'_');
const canonical=s=>TICKERS.find(t=>t.toUpperCase()===String(s??'').trim().toUpperCase().replace(/@(RTSX|FORTS)$/,''))||null;
const fnameTicker=name=>canonical(String(name).replace(/\.csv$/i,''));
function cells(line,sep){
 const a=[];let s='',q=false,closed=false;
 for(let i=0;i<line.length;i++){
  const c=line[i];if(q){if(c==='"'&&line[i+1]==='"'){s+='"';i++}else if(c==='"'){q=false;closed=true}else s+=c}
  else if(c===sep){a.push(s.trim());s='';closed=false}
  else if(closed){if(!/\s/.test(c))throw Error('Символы после кавычек CSV.')}
  else if(c==='"'){if(s.trim())throw Error('Кавычки внутри поля CSV.');q=true;s=''}
  else s+=c
 }if(q)throw Error('Незакрытые кавычки CSV.');a.push(s.trim());return a
}
function header(line){
 const raw=line.replace(/^\uFEFF/,'').replace(/\r$/,'');
 let winner=null;
 for(const sep of [',',';','\t']){try{const names=cells(raw,sep);if(names.length>=2&&(!winner||names.length>winner.names.length))winner={sep,names}}catch{}}
 if(!winner||winner.names.length>100)throw Error('Проверь заголовок CSV: до 100 столбцов, разделитель запятая, «;» или табуляция.');
 const keys=winner.names.map(norm);
 if(new Set(keys).size!==keys.length||keys.some(k=>!k))throw Error('В заголовке CSV пустые или повторяющиеся имена столбцов.');
 const map={};
 for(const [f,aliases] of Object.entries(fields)){map[f]=aliases.map(k=>keys.indexOf(k)).find(i=>i>=0)??-1}
 // time_utc may also be a clock paired with date_utc rather than an ISO instant.
 return {...winner,map,keys}
}
function number(v){const s=String(v??'').trim().replace(',','.');if(!/^[+\-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+\-]?\d+)?$/.test(s))return null;const n=Number(s);return Number.isFinite(n)?n:null}
function side(v){switch(String(v??'').trim().toUpperCase()){case 'B':case 'BUY':case 'SIDE_BUY':case 'BUY_SELL_BUY':case 'TRADE_SIDE_BUY':case 'BUYSELL_BUY':case 'ПОКУПКА':return 'B';case 'S':case 'SELL':case 'SIDE_SELL':case 'BUY_SELL_SELL':case 'TRADE_SIDE_SELL':case 'BUYSELL_SELL':case 'ПРОДАЖА':return 'S';default:return null}}
function instant(day,time,zone){
 const d=/^(\d{4})-(\d{2})-(\d{2})$/.exec(day),m=/^(\d\d):(\d\d):(\d\d)(?:[.,](\d{1,9}))?$/.exec(time);
 if(!d||+d[1]<1970||!m||+m[1]>23||+m[2]>59||+m[3]>59)return null;
 const n=Date.UTC(+d[1],+d[2]-1,+d[3],+m[1],+m[2],+m[3],+String(m[4]||'').padEnd(3,'0').slice(0,3)),u=new Date(n);
 if(u.toISOString().slice(0,10)!==day)return null;
 let offset=0;
 if(zone!=='Z'){const z=/^([+\-])(\d\d):?(\d\d)$/.exec(zone||'');if(!z||+z[2]>14||+z[3]>59||(+z[2]===14&&+z[3]!==0))return null;offset=(z[1]==='-'?-1:1)*(+z[2]*60 + +z[3])}
 return n-offset*60000
}
function parseDateTime(row,fmt,map,zone){
 const col=f=>map[f]>=0?row[map[f]]:'';
 const tzHint=f=>/(^utc_|_utc$)/.test(fmt.keys[map[f]]||'')?'Z':null;
 const override=zone==='utc'?'Z':zone==='msk'?'+03:00':null;
 const stamp=col('stamp');if(stamp){if(fmt.keys[map.stamp]==='moment'){const m=/^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)(\d{0,7})$/.exec(stamp);if(m)return instant(m[1]+'-'+m[2]+'-'+m[3],m[4]+':'+m[5]+':'+m[6]+(m[7]?'.'+m[7]:''),override||'+03:00')}
 const m=/^(\d{4}-\d\d-\d\d)[Tt ](\d\d:\d\d:\d\d(?:[.,]\d{1,9})?)([Zz]|[+\-]\d\d:?\d\d)?$/.exec(stamp);
 if(m)return instant(m[1],m[2],m[3]?.toUpperCase()||override||tzHint('stamp'));
 if(map.stamp!==map.time)return null}
 const d=col('day').replace(/^(\d{4})(\d\d)(\d\d)$/,'$1-$2-$3'),t=col('time').replace(/^(\d\d)(\d\d)(\d\d)$/,'$1:$2:$3');
 return instant(d,t,override||tzHint('day')||tzHint('time')||'+03:00')
}
// Bound memory even for very large daily files. Cut the first partial record and keep
// only LF-terminated records in a watched file; accept final EOF in manual snapshots.
async function readHeader(file){
 const h=await file.slice(0,HEAD).text(),lf=h.indexOf('\n');
 if(lf<0)throw Error('Нет полной строки заголовка (UTF-8, перевод строки LF/CRLF, до 16 КиБ).');
 return header(h.slice(0,lf))
}
async function readWindow(file,live,limit=WINDOW,maxRows=ROWS){
 const begin=Math.max(0,file.size-limit);
 // Include one preceding byte: if the boundary falls just after LF no row is lost.
 const text=await file.slice(begin?begin-1:0).text(),first=text.indexOf('\n');
 if(first<0)return {lines:[],clipped:begin>0,pending:true};
 const body=text.slice(first+1),pending=live&&body.length>0&&!body.endsWith('\n');
 const end=live?body.lastIndexOf('\n')+1:body.length;
 const full=body.slice(0,end).replace(/\r?\n$/,'');
 // Count/split only the requested tail, even for pathological all-newline files.
 let i=full.length;for(let n=0;n<maxRows&&i>=0;n++)i=full.lastIndexOf('\n',i-1),i=i===0?-1:i;
 const sliced=full.slice(i<0?0:i+1);
 return {lines:sliced?sliced.split(/\r?\n/):[],clipped:begin>0||i>=0,pending}
}
function validateMap(map){if(map.price<0||map.qty<0||(map.stamp<0&&(map.day<0||map.time<0)))throw Error('Укажи цену, количество и дату/время в сопоставлении столбцов.')}
function parseRows(lines,fmt,map,ticker,zone='auto',confirmed=false){
 if(!TICKERS.includes(ticker))throw Error('Неизвестный тикер.');validateMap(map);
 const records=[],ids=new Map(),seq=[],sources=new Set(),sourceTags=new Map(),src=fmt.keys.indexOf('source'),gap=fmt.keys.indexOf('gap_before'),sys=fmt.keys.indexOf('system');
 const collector='timestamp,symbol,series,family,tick_size,price,quantity,side,oi,trade_id,gap_before,source'.split(',').every(x=>fmt.keys.includes(x))&&map.stamp===fmt.keys.indexOf('timestamp')&&map.oi===fmt.keys.indexOf('oi')&&map.symbol===fmt.keys.indexOf('symbol');
 // Old tick-vault exports flattened assumed and explicit deltas into the same column.
 const oldVault=['passive_group','trade_session_date','recno','tradeno','openposition','oi_delta','source','gap_before'].every(k=>fmt.keys.includes(k));
 let gaps=0,derived=0,last=null;let skipped=0,foreign=0,missSide=0,missOI=0,duplicates=0,latest=null;
 for(const line of lines){if(!line.trim())continue;let r;
 try{r=cells(line,fmt.sep)}catch{last=null;skipped++;continue}if(r.length!==fmt.names.length){last=null;skipped++;continue}
 const get=f=>map[f]>=0?r[map[f]]:'';
 if((sys>=0&&fmt.keys[map.stamp]==='moment'&&r[sys].toUpperCase()!=='F')||(map.symbol>=0&&canonical(get('symbol'))!==ticker)){foreign++;continue}
 const t=parseDateTime(r,fmt,map,zone),p=number(get('price')),q=number(get('qty'));
 if(t==null||p==null||p<=0||q==null||q<=0||!Number.isSafeInteger(q)){last=null;skipped++;continue}
 const tag=src<0?'':String(r[src]).trim().toUpperCase();if(tag)sources.add(tag);
 const typedArchive=oldVault&&fmt.keys.includes('oi_delta_kind'),gapText=gap<0?'':String(r[gap]).trim();const isGap=gap>=0&&!/^(false|0)$/i.test(gapText)&&!(typedArchive&&gapText==='');if(isGap)gaps++;
 const m=new Date(t+10800000).toISOString(),s=side(get('side')),oi=number(get('oi')),delta=number(get('delta'));
 const record={...(gap>=0?{gap_before:typedArchive&&gapText===''?null:isGap}:{}),tradedate:m.slice(0,10),tradetime:m.slice(11,23),price:p,quantity:q,buysell:s,openposition:oi!=null&&oi>=0&&Number.isSafeInteger(oi)?oi:null};
 // Preserve no arbitrary CSV metadata. Anonymous aliases merely distinguish source tags in this fragment.
 if(tag){
   if(['FINAM','MOEX ISS','ISS','MOEX_ISS','DEMO','FINAM+ISS','FINAM_ISS'].includes(tag))record.source=tag;
   else {if(!sourceTags.has(tag))sourceTags.set(tag,'CSV_PROVIDER_'+(sourceTags.size+1));record.source=sourceTags.get(tag);}
 }
 if(delta!=null&&Number.isSafeInteger(delta)&&!isGap){record.oi_delta=delta;const ki=fmt.keys.indexOf('oi_delta_kind'),ei=fmt.keys.indexOf('oi_delta_estimated'),kind=ki<0?(oldVault?'unverified':'explicit'):String(r[ki]).trim().toLowerCase();record.oi_delta_kind=ei>=0&&/^(true|1)$/i.test(String(r[ei]).trim())?'estimated':kind==='explicit'||kind==='estimated'?kind:'unverified';if(record.oi_delta_kind==='estimated')record.oi_delta_estimated=true;}if(get('no'))record.tradeno=get('no');if(get('rec'))record.recno=get('rec');
 // No synthetic IDs. Distinct trades without a supplied ID are never coalesced.
 const identity=record.recno?'r'+record.recno:record.tradeno?'t'+record.tradeno:null;
 if(identity){const key=record.tradedate+':'+identity,signature=JSON.stringify(record);if(ids.has(key)){if(ids.get(key)!==signature)throw Error('Один номер сделки соответствует разным записям. Проверь файл и поле номера.');duplicates++;continue}ids.set(key,signature)}
 if(!s)missSide++;if(record.openposition==null)missOI++;
 latest=latest==null?t:Math.max(latest,t);records.push(record);
 // Collector's own gap marker is required. Never bridge arbitrary snapshots,
 // omitted/bad records, UTC/MSK day boundaries, timestamp ties or source switches.
 const item={record,t,tag},prev=last;
 seq.push({item,prev,eligible:confirmed&&collector&&!isGap&&['FINAM','DEMO'].includes(tag)&&map.delta<0});last=item
 }
 if(sources.has('DEMO')&&sources.size>1)throw Error('Файл смешивает демонстрационные и другие данные. Выбери отдельный файл.');
 const freq=new Map(),predecessor=new Map();if(confirmed&&collector){
  for(const {item} of seq)freq.set(item.t,(freq.get(item.t)||0)+1);
  let prev=null;for(const t of [...freq.keys()].sort((a,b)=>a-b)){predecessor.set(t,prev);prev=t}
 }
 for(const {item:x,prev:y,eligible} of seq){if(!eligible||!y||x.tag!==y.tag||predecessor.get(x.t)!==y.t||freq.get(x.t)!==1||freq.get(y.t)!==1||x.record.tradedate!==y.record.tradedate||Math.floor(x.t/86400000)!==Math.floor(y.t/86400000)||x.record.openposition==null||y.record.openposition==null)continue;x.record.oi_delta=x.record.openposition-y.record.openposition;x.record.oi_delta_estimated=true;x.record.oi_delta_kind='estimated';derived++}
 return {records,latest,skipped,foreign,missSide,missOI,duplicates,gaps,derived,demo:sources.has('DEMO')}
}
function clock(ms){return new Date(ms+10800000).toISOString().slice(0,19).replace('T',' ')+' МСК'}
function freshness(ts,now){if(ts==null)return 'Время последней сделки неизвестно.';
 const age=now-ts;return 'Сделка: '+clock(ts)+(age< -60000?' (в будущем: проверь часы/пояс).':age>60000?' ('+Math.floor(age/60000)+' мин назад).':'.')}
function details(result,w){
 const warn=[];if(result.derived)warn.push('ΔОИ из соседних значений ОИ: '+result.derived+' (непрерывность подтверждена пользователем).');if(result.demo)warn.push('ДЕМО: учебные данные, не рынок.');if(result.gaps)warn.push('Возможных разрывов по коллектору: '+result.gaps+'.');if(w.clipped)warn.push('Только хвост файла: до 2 МиБ и 20 000 строк.');
 if(w.pending)warn.push('Незавершённая строка ждёт перевода строки.');
 if(result.skipped)warn.push('Некорректных строк пропущено: '+result.skipped+'.');
 if(result.foreign)warn.push('Строк не по выбранному тикеру: '+result.foreign+'.');
 if(result.duplicates)warn.push('Повторных записей по номеру: '+result.duplicates+'.');
 if(result.missSide)warn.push('Без стороны: '+result.missSide+' (не входят в Bid/Ask).');
 if(result.missOI)warn.push('Без значения ОИ: '+result.missOI+'.');
 return warn.join(' ')
}
function watcher({apply,onStatus,now=Date.now,schedule=setTimeout,unschedule=clearTimeout}){
 let session=null,timer=null,seq=0,status={phase:'idle'},fingerprint='',meta='',shape='',latest=null,lastChange=null,lastRead=null,warning='',count=0,label='Локальный CSV';
 function stop(silent=false){seq++;if(timer!=null)unschedule(timer);timer=null;session=null;fingerprint=meta=shape='';status={...status,phase:'stopped',message:'Чтение остановлено. Новые сделки не поступают.',text:'Чтение остановлено. Новые сделки не поступают.'};if(!silent)onStatus(status)}
 function emit(phase,message,checked=true){
  if(checked)lastRead=now();
  status={phase,message,ticker:session?.ticker,label,warning,lastRead,lastTrade:latest,lastChange,count,
   text:[message,lastRead!=null?'Проверка: '+clock(lastRead)+'.':'',freshness(latest,now()),warning].filter(Boolean).join(' ')};
  onStatus(status);return status
 }
 async function start(s){
  stop(true);session=s;latest=lastChange=lastRead=null;count=0;warning='';label='Локальный CSV';const id=seq,startUTC=new Date(now()).toISOString().slice(0,10);
  async function poll(){
   if(id!==seq)return;
   try{
    const file=await s.getFile();if(id!==seq)return;
    const named=fnameTicker(file.name);if(named&&named!==s.ticker)throw Error('Имя файла соответствует '+named+', а выбран '+s.ticker+'.');
    const info=file.size+'#'+file.lastModified;
    let phase=s.live?'waiting':'snapshot',message=s.live?'Опрос: новых завершённых сделок нет.':'Разовый снимок. Автоопрос выключен.';
    if(info!==meta){
     const fmt=await readHeader(file);if(id!==seq)return;
     const key=JSON.stringify(fmt.names);if(shape&&shape!==key)throw Error('Заголовок изменился. Выбери файл и проверь колонки заново.');
     if(s.expected&&s.expected!==key)throw Error('Заголовок изменился после выбора файла. Выбери его заново.');
     const w=await readWindow(file,s.live);if(id!==seq)return;
     const result=parseRows(w.lines,fmt,s.map||fmt.map,s.ticker,s.zone,s.confirmed),sign=JSON.stringify([result.demo,result.records]);
     warning=details(result,w);label=result.demo?'Локальный CSV · ДЕМО':'Локальный CSV';
     if(!result.records.length){
      if(result.skipped||result.foreign||count)throw Error('Нет пригодных записей для '+s.ticker+'. '+(warning||'Проверь соответствие столбцов.'));
      message=s.live?'Ожидание первой завершённой сделки.':'В снимке нет сделок.';phase=s.live?'waiting':'snapshot';
     }else if(sign!==fingerprint){
      const updated=!!fingerprint;
      await apply({ticker:s.ticker,records:result.records,label,warning,update:updated});
      if(id!==seq)return;fingerprint=sign;latest=result.latest;lastChange=now();count=result.records.length;
      if(s.live){phase=updated?'changed':'opened';message=updated?'Данные файла изменились.':'Прочитан начальный снимок; включён опрос файла.'}
     }
     shape=key;meta=info
    }
    if(s.live&&new Date(now()).toISOString().slice(0,10)!==startUTC)message+=' Начался новый день UTC: выбери сегодняшний файл вручную.';
    emit(phase,message);
    if(s.live&&id===seq)timer=schedule(poll,INTERVAL);
    if(!s.live)session=null;
   }catch(e){if(id!==seq)return;const errorStatus=emit('error','Чтение остановлено: '+(e?.message||'ошибка доступа к файлу.'),false);stop(true);status=errorStatus}
  }return poll()
 }
 return {start,stop,clear:()=>{stop(true);status={phase:'idle',message:'Локальный файл не подключён.'};onStatus(status)},getState:()=>({...status})}
}
const api={TICKERS,fields,header,cells,parseRows,readHeader,readWindow,watcher,freshness};
if(typeof module!=='undefined'&&module.exports)module.exports=api;
if(typeof window==='undefined'||typeof document==='undefined')return;
const $=k=>document.getElementById(k);
let draft=null,rev=0;
const watch=watcher({apply:p=>{if(typeof window.siLocalFeed?.apply!=='function')throw Error('Приёмник локальных данных недоступен.');return window.siLocalFeed.apply(p)},
 onStatus:s=>{if($('lcStatus'))$('lcStatus').textContent=s.text||s.message||'';window.siLocalFeed?.status?.(s)}});
function clear(){rev++;draft=null;watch.clear();window.siLocalFeed?.clear?.();if($('lcStatus'))$('lcStatus').textContent='Локальный файл отключён и данные очищены.'}
function openDialog(){
 const mine=++rev;draft=null;
 const options=TICKERS.map(t=>'<option>'+t+'</option>').join('');
 const capable=typeof window.showOpenFilePicker==='function';
 dialog('Локальный CSV · Finam / MOEX',
 '<p>Открой <b>один дневной файл сделок</b> коллектора: <code>YYYY-MM-DD/тикер.csv</code>. Данные остаются в этой вкладке. Доступ к каталогу и токен не нужны.</p>'+
 '<label>Контракт <select id="lcTicker">'+options+'</select></label>'+
 (capable?'<button id="lcPick" class="primary">Выбрать файл для автоопроса</button>':'<p>В этом браузере доступен только разовый импорт файла.</p>')+
 '<label>Разовый импорт <input type="file" id="lcOnce" accept=".csv,.txt,text/csv,text/plain"></label>'+
 '<p id="lcInfo">Автоопрос проверяет выбранный файл примерно каждые 4 секунды, пока вкладка открыта. Для нового дня UTC выбери новый файл. Разовый импорт не обновляется.</p>'+
 '<div id="lcSetup" hidden><details><summary>Сопоставление столбцов и часовой пояс</summary><p>ISO со смещением пересчитывается в МСК. В авто-режиме ISO без смещения принимается только для UTC-колонки; раздельные дата и время MOEX считаются московскими. Если у источника другая схема, укажи её здесь.</p><div id="lcCols"></div>'+
 '<label>Время без смещения <select id="lcZone"><option value="auto">По схеме</option><option value="utc">UTC</option><option value="msk">МСК</option></select></label></details>'+
 '<label><input id="lcContinuous" type="checkbox">Подтверждаю непрерывность файла</label><p>Только для схемы FlowDesk: рассчитать ΔОИ по соседним сделкам. Разрывы, неоднозначное время и отсутствие ОИ остаются пропусками. Явное поле ΔОИ принимается без этой настройки.</p>'+
 '<button id="lcApply" class="primary">Применить к графику</button></div>'+
 '<p id="lcStatus" role="status" aria-live="polite"></p><button id="lcStop">Остановить опрос</button> <button id="lcClear">Отключить и очистить</button>');
 const owner=$('modal'),active=()=>mine===rev&&owner.open&&!!$('lcSetup');
 const cleanup=()=>{if(mine===rev){rev++;draft=null;}};
 owner.addEventListener('close',cleanup,{once:true});
 if(canonical($('ticker')?.value))$('lcTicker').value=canonical($('ticker').value);
 const state=watch.getState();$('lcStatus').textContent=state.text||state.message||'Файл не подключён.';
 let choice=0;
 async function chosen(getFile,live){
  const n=++choice;
  if(!active())return;draft=null;$('lcSetup').hidden=true;
  try{
   const file=await getFile(),fmt=await readHeader(file);
   if(!active()||choice!==n)return;
   const named=fnameTicker(file.name);if(named)$('lcTicker').value=named;
   $('lcInfo').textContent='Выбран '+file.name+' · '+(live?'опрос каждые 4 с':'разовый снимок')+'. Проверь контракт и колонки.';
   const cols=$('lcCols');cols.replaceChildren();
   for(const f of Object.keys(fields)){
    const label=document.createElement('label'),select=document.createElement('select');select.id='lcCol-'+f;
    label.append(labels[f]+' ',select);select.add(new Option('— не задано —','-1'));
    fmt.names.forEach((v,i)=>select.add(new Option(v,String(i))));select.value=String(fmt.map[f]);cols.append(label)
   }
   $('lcContinuous').checked=false;$('lcContinuous').disabled=!'timestamp,symbol,series,family,tick_size,price,quantity,side,oi,trade_id,gap_before,source'.split(',').every(k=>fmt.keys.includes(k));
   draft={getFile,live,expected:JSON.stringify(fmt.names)};$('lcSetup').hidden=false
  }catch(e){if(active()&&choice===n)$('lcInfo').textContent='Не удалось прочитать файл: '+e.message}
 }
 if(capable)$('lcPick').onclick=async()=>{try{const [h]=await window.showOpenFilePicker({multiple:false,types:[{description:'CSV сделок',accept:{'text/csv':['.csv','.txt']}}]});if(h)await chosen(()=>h.getFile(),true)}
 catch(e){if(active()&&e.name!=='AbortError')$('lcInfo').textContent='Автоопрос недоступен. Воспользуйся разовым импортом.'}};
 $('lcOnce').onchange=e=>{const f=e.target.files[0];e.target.value='';if(f)void chosen(()=>Promise.resolve(f),false)};
 $('lcApply').onclick=async()=>{if(!draft)return;const s={...draft,ticker:$('lcTicker').value,zone:$('lcZone').value,confirmed:$('lcContinuous').checked,map:{}};
  for(const f of Object.keys(fields))s.map[f]=Number($('lcCol-'+f).value);
  try{validateMap(s.map)}catch(e){$('lcInfo').textContent=e.message;return}
  draft=null;$('lcSetup').hidden=true;await watch.start(s)};
 $('lcStop').onclick=()=>watch.stop();$('lcClear').onclick=()=>{clear();owner.close()};
}
openDialog.open=openDialog;openDialog.stop=()=>{rev++;draft=null;watch.stop(true)};openDialog.clear=clear;openDialog.getState=watch.getState;
window.siSourceModules=window.siSourceModules||{};window.siSourceModules.localcsv=openDialog;window.siSourceModules.stopLocalCSV=openDialog.stop;window.addEventListener('pagehide',openDialog.stop);
})();
