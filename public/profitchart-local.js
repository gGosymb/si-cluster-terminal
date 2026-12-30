/* Load explicitly selected ProfitChart day from loopback only. No path input, no automatic import. */
(()=>{
'use strict';
const LIMIT=16*1024*1024,T=['SiH7','CNYRUBF','CRH7','USDRUBF'];
const dateOK=s=>typeof s==='string'&&/^\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
const timeOK=s=>/^([01]\d|2[0-3]):[0-5]\d$/.test(s);
const reason={size:'пустой или >16 МиБ',duplicate:'есть несколько файлов', 'not-file':'не обычный файл'};
const nfmt=n=>new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2}).format(n);
function validList(j,ticker){
  if(j?.ticker!==ticker||j.limitBytes!==LIMIT||!Array.isArray(j.dates)||j.dates.length>3660||!Number.isSafeInteger(j.missing)||j.missing<0||!Number.isSafeInteger(j.unsafe)||j.unsafe<0||typeof j.supported!=='boolean')throw Error('Неожиданный формат каталога.');
  const seen=new Set(),rows=[];
  for(const x of j.dates){if(!dateOK(x?.date)||seen.has(x.date)||typeof x.readable!=='boolean')throw Error('Неожиданный формат каталога.');seen.add(x.date);
    if(x.readable&&(!Number.isSafeInteger(x.bytes)||x.bytes<2||x.bytes>LIMIT||typeof x.mtime!=='string'||! /^-?\d{1,32}$/.test(x.mtime)))throw Error('Недопустимый размер или версия файла.');
    rows.push({date:x.date,bytes:x.bytes,mtime:x.mtime,readable:x.readable,reason:reason[x.reason]||'недоступен'});
  }
  return {...j,dates:rows.sort((a,b)=>b.date.localeCompare(a.date))};
}
function bytesOf(j,ticker,entry){
  if(j?.ticker!==ticker||j.date!==entry.date||j.bytes!==entry.bytes||j.mtime!==entry.mtime||j.encoding!=='base64'||typeof j.name!=='string'||!/^(\d{4})\.(\d{2})\.(\d{2})\.(?:zip|gz|gzip)$/.test(j.name)||j.name.slice(0,10).replace(/\./g,'-')!==entry.date||!Number.isSafeInteger(j.bytes)||j.bytes<2||j.bytes>LIMIT||typeof j.data!=='string'||j.data.length!==4*Math.ceil(j.bytes/3))throw Error('Неожиданный формат архива. Обновите список.');
  let bytes;
  if(typeof Uint8Array.fromBase64==='function'){try{bytes=Uint8Array.fromBase64(j.data,{lastChunkHandling:'strict'})}catch{throw Error('Повреждён ответ локального архива.')}}
  else {let decoded;try{decoded=atob(j.data)}catch{throw Error('Повреждён ответ локального архива.')}bytes=new Uint8Array(decoded.length);for(let i=0;i<bytes.length;i++)bytes[i]=decoded.charCodeAt(i)}
  if(bytes.length!==j.bytes||bytes[0]!==31||bytes[1]!==139)throw Error('Не совпадает размер или сигнатура gzip.');
  return bytes;
}
if(typeof module!=='undefined'&&module.exports)module.exports={validList,bytesOf,dateOK,timeOK};
if(typeof document==='undefined'||typeof window==='undefined')return;
let dialog=null;
const opts=()=>{const set=new Set(Array.from({length:27},(_,i)=>(i-12)*60));for(const q of [-570,-210,210,270,330,345,390,525,570,630,765])set.add(q);return [...set].sort((a,b)=>a-b)};
const pad=n=>String(n).padStart(2,'0');
const zone=n=>n===180?'МСК · UTC+03:00 (предположение)':"UTC"+(n<0?'−':'+')+pad(Math.floor(Math.abs(n)/60))+':'+pad(Math.abs(n)%60);
function replaying(){const el=document.getElementById('replay');return !!el&&!el.hidden}
async function request(payload,signal){
  let r;try{r=await fetch('/api/profitchart-local',{method:'POST',credentials:'same-origin',mode:'same-origin',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),signal})}catch(e){if(signal.aborted)throw e;throw Error('Не удалось связаться с локальным сервером. Перезапустите v9.')}
  let j;try{j=await r.json()}catch{throw Error('Ответ локального сервера недоступен.')}
  if(!r.ok)throw Error(typeof j.error==='string'&&j.error.length<500?j.error:'Не удалось получить архив.');
  return j;
}
function open(preferred){
  if(dialog?.open)return;
  const d=document.createElement('dialog');dialog=d;d.className='pcl-dialog';d.id='si-profit-local';d.setAttribute('aria-labelledby','pcl-title');
  d.innerHTML='<header><div><small>ДАННЫЕ / PROFITCHART</small><h2 id="pcl-title">Локальные архивы TickData</h2></div><button type="button" data-pcl="close">Закрыть</button></header>'+
    '<p class="pcl-note">Чтение доступных дневных файлов из установленных папок ProfitChart без ручного выбора. Файлы не изменяются и не отправляются за пределы локального терминала.</p>'+
    '<div class="pcl-controls"><label>Контракт<select data-pcl="ticker"></select></label><button type="button" data-pcl="list">Обновить список дат</button></div><p data-pcl="availability" class="pcl-note" role="status"></p>'+
    '<div class="pcl-controls"><label class="pcl-wide">Дата в имени файла<select data-pcl="date"></select></label><label>Часовой пояс архива<select data-pcl="zone"></select></label></div>'+
    '<div class="pcl-controls"><label>С <input data-pcl="start" type="time" value="00:00" step="60" required></label><label>По <input data-pcl="end" type="time" value="23:59" step="60" required></label><span class="pcl-note">По часам исходного файла; вывод в МСК.</span></div>'+
    '<label class="pcl-check"><input type="checkbox" data-pcl="continuous"><span>Подтверждаю непрерывность и порядок этой записи. Разрешаю вычислять ΔОИ между однозначно упорядоченными сделками. Без подтверждения ΔОИ останется неизвестной.</span></label>'+
    '<details><summary>Как проверяются данные</summary><p>ProfitChart не содержит в файле код контракта, биржевой номер сделки и доказательство полноты. Связь с контрактом основана на разрешённой папке и сроке инструмента, не на имени файла. Знак стороны проверяется по совпадениям с Bid/Ask; при недостаточной сверке или противоречии остаётся неизвестным. ΔОИ не выводится при неопределённом порядке, на границах дней или без известных положительных снимков ОИ. Импорт до 150 000 сделок: если интервал слишком большой, сузьте часы. Сжатый файл ограничен 16 МиБ.</p></details>'+
    '<div class="pcl-controls"><button type="button" data-pcl="preview">Проверить выбранный день</button><button type="button" data-pcl="cancel" hidden>Отменить чтение</button></div><p class="pcl-result" role="status" data-pcl="result"></p><button type="button" class="pcl-apply" data-pcl="apply" hidden>Заменить данные графика</button>';
  const $=n=>d.querySelector('[data-pcl="'+n+'"]'),get=n=>$(n).value;
  T.forEach(t=>$('ticker').add(new Option(t,t)));for(const n of opts())$('zone').add(new Option(zone(n),String(n)));$('zone').value='180';
  const guessed=preferred||document.getElementById('ticker')?.value;$('ticker').value=T.includes(guessed)?guessed:T[0];
  let ctl=null,serial=0,busy=false,list=null,parsed=null;
  function msg(s){$('result').textContent=s}
  function valid(n){return n===serial&&d.open}
  function selected(){return list?.dates?.find(x=>x.date===get('date')&&x.readable)||null}
  function resetResult(){parsed=null;$('apply').hidden=true;msg('')}
  function state(){
    for(const k of ['ticker','list','date','zone','start','end','continuous'])$(k).disabled=busy||k==='date'&&!list?.dates?.length;
    $('preview').disabled=busy||!selected();$('cancel').hidden=!busy;$('apply').disabled=busy||!parsed;
  }
  function stop(){ctl?.abort();++serial;busy=false;state();msg('Чтение отменено. Данные графика не изменены.')}
  async function loadList(){
    ctl?.abort();const n=++serial;ctl=new AbortController();busy=true;list=null;resetResult();$('continuous').checked=false;
    $('date').replaceChildren(new Option('Загрузка…',''));$('availability').textContent='Читаем только разрешённые папки…';state();
    const t=get('ticker');
    try{
      const data=validList(await request({action:'list',ticker:t},ctl.signal),t);if(!valid(n))return;list=data;
      const available=data.dates.filter(x=>x.readable);
      const issues=(data.missing?' Папок не найдено: '+data.missing+'.':'')+(data.unsafe?' Папок заблокировано из-за ссылок: '+data.unsafe+'.':'');
      $('availability').textContent=!data.supported?'Для '+t+' не настроен подтверждённый архив TickData.':available.length?'Доступно '+nfmt(available.length)+' из '+nfmt(data.dates.length)+' дневных файлов · '+available.at(-1).date+' — '+available[0].date+'.'+issues:'В разрешённых папках '+t+' нет доступных дневных архивов.'+issues;
      $('date').replaceChildren();
      if(!data.dates.length)$('date').add(new Option('Нет доступных файлов',''));
      for(const row of data.dates){const o=new Option(row.date+' · '+(row.readable?nfmt(row.bytes/1024/1024)+' МиБ':'недоступно: '+row.reason),row.date);o.disabled=!row.readable;$('date').add(o)}$('date').value=available[0]?.date||'';
    }catch(e){if(valid(n)){$('availability').textContent='Каталог недоступен.';msg(e?.message||'Не удалось прочитать список.')}}finally{if(valid(n)){busy=false;state()}}
  }
  async function preview(){
    if(busy)return;resetResult();const row=selected(),t=get('ticker'),start=get('start'),end=get('end'),offsetMin=Number(get('zone')),continuous=$('continuous').checked;
    if(!row)return msg('Выберите доступный день.');if(!timeOK(start)||!timeOK(end)||start>end)return msg('Проверьте часы: начало не позже окончания в пределах одного дня.');
    if(typeof window.SiProfitArchive?.loadFiles!=='function')return msg('Модуль декодирования ProfitChart недоступен. Перезапустите v9.');
    if(replaying())return msg('Выйдите из режима повтора для просмотра и импорта локальных архивов.');
    ctl?.abort();const n=++serial;ctl=new AbortController();busy=true;state();const signal=ctl.signal;msg('Читаем '+row.date+' из локального архива…');
    try{
      const data=await request({action:'read',ticker:t,date:row.date,mtime:row.mtime,bytes:row.bytes},signal);if(!valid(n))return;
      const bytes=bytesOf(data,t,row),file=new File([bytes],data.name,{type:'application/gzip'});
      const result=await window.SiProfitArchive.loadFiles([file],{start,end,offsetMin,continuous,signal,progress:day=>{if(valid(n))msg('Проверяем формат и сделки за '+day+'…')}});
      if(!valid(n))return;
      if(replaying())return msg('Включён режим повтора. Импорт отменён.');
      const day=result.days[0],p=result.records[0],z=result.records.at(-1);
      const mapped=day.mapping?' +1 → '+day.mapping.pos+', −1 → '+day.mapping.neg:' знак не подтверждён';
      parsed={...result,ticker:t,row,offsetMin,continuous,start,end};
      msg(t+' · '+nfmt(result.records.length)+' из '+nfmt(day.total)+' сделок дневного архива.\nМСК: '+p.tradedate+' '+p.tradetime+' — '+z.tradedate+' '+z.tradetime+'.\nСверка направления:'+mapped+'; без стороны: '+nfmt(result.unknown)+'.\nИзвестная ΔОИ: '+nfmt(result.knownOi)+' из '+nfmt(result.records.length)+'.'+(continuous?' Непрерывность отмечена вами, не проверена биржей.':' Непрерывность не подтверждена.')+(day.ordered?'':' Исходный порядок нарушен.')+'\nНичего не импортировано. Кнопка ниже заменит текущий набор графика и может остановить прежний источник.');
      $('apply').hidden=false;
    }catch(e){if(valid(n))msg((e?.message||'Не удалось проверить файл.')+' Ничего не импортировано.')}finally{if(valid(n)){busy=false;state()}}
  }
  async function apply(){
    if(busy||!parsed)return;if(replaying()){resetResult();state();msg('Выйдите из режима повтора для импорта.');return}
    const p=parsed;busy=true;state();
    try{
      if(typeof window.siLocalFeed?.apply!=='function')throw Error('Приёмник данных недоступен.');
      const r=await window.siLocalFeed.apply({ticker:p.ticker,records:p.records,label:'ProfitChart · локальный TickData · '+p.ticker,warning:'Дневной файл '+p.row.date+'; часы файла '+p.start+'–'+p.end+'; исходный пояс '+zone(p.offsetMin)+'. Без стороны: '+p.unknown+'; известная ΔОИ: '+p.knownOi+' из '+p.records.length+'. '+(p.continuous?'Непрерывность подтверждена пользователем, не проверена биржей.':'Непрерывность не подтверждена.')});
      if(r?.deferred){msg('Импорт отложен режимом повтора. Проверьте график после его завершения.');parsed=null;$('apply').hidden=true;return}
      d.close();
    }catch(e){if(d.open)msg(e?.message||'Импорт не удался.')}finally{busy=false;state()}
  }
  for(const k of ['date','zone','start','end','continuous'])$(k).onchange=()=>{if(k==='date')$('continuous').checked=false;resetResult();state()};
  $('close').onclick=()=>d.close();$('cancel').onclick=stop;$('ticker').onchange=loadList;$('list').onclick=loadList;$('preview').onclick=preview;$('apply').onclick=apply;
  d.addEventListener('close',()=>{ctl?.abort();serial++;parsed=null;if(dialog===d)dialog=null;d.remove()},{once:true});
  document.body.append(d);d.showModal();void loadList();
}
window.siProfitLocal=Object.freeze({open});(window.siUpgradeActions||={}).profitChartLocal=open;
})();