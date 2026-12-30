/* Private terminal -> same-origin /api/market -> fixed MOEX gateway.
 * Keeps the quarterly/archived catalog; daily futures never alias a quarterly family. */
'use strict';
(()=>{
 const targets=Object.freeze(['SiH7','CRH7','CNYRUBF','USDRUBF']);
 const norm=v=>typeof v==='string'?v.trim().toUpperCase().replace(/^SI/,'Si'):'';
 const family=k=>k==='CNYRUBF'||k==='USDRUBF'?k:/^(Si|CR|RI)[FGHJKMNQUVXZ][0-9]$/.exec(k)?.[1]||null;
 const dataset={stats:'tradestats',oi:'futoi',orders:'orderstats',book:'obstats'};
 const withTargets=list=>[...new Set([...targets,...list].filter(k=>family(k)))];
 async function getPages(kind,k,a,z,key,fetcher){
  if(!family(k)||!Object.hasOwn(dataset,kind))throw Error('Источник или контракт не поддерживается.');
  if(kind==='oi'){
   const rd=globalThis.siFutoiLayer?.readDays||globalThis.siFutoiMath?.readDays;
   if(!rd)throw Error('Модуль дневных снимков FUTOI не загружен.');
   return rd(k,a,z,async day=>(await fetcher('oi',k,day,day,0,key)).futoi);
  }
  const result=[],heads=new Set(),field=dataset[kind];
  for(let n=0;n<180;n++){
   const data=(await fetcher(kind,k,a,z,result.length,key))[field];if(!Array.isArray(data))throw Error('MOEX не вернула блок '+field+'.');
   if(!data.length)return result;
   // Stop only on an empty page: a short first page is not proof of completion.
   const head=JSON.stringify(data[0]);if(heads.has(head))throw Error('MOEX повторила страницу '+field+'. Уменьши период.');heads.add(head);
   result.push(...data)
  }
  throw Error('Слишком много страниц MOEX. Уменьши период.')
 }
 async function collect(k,a,z,key,read,convert){
  const f=family(k);if(!f)throw Error('Неизвестный код контракта.');
  const first=new Date(Date.parse(z)-6*86400000).toISOString().slice(0,10),startOI=a>first?a:first;
  let warning=startOI>a?'FUTOI: запрошены последние 7 календарных дней периода (с '+startOI+'); диапазон TradeStats не сокращён.':'';
  const [bars,groups]=await Promise.all([
   read('stats',k,a,z,key),
   read('oi',k,startOI,z,key).catch(e=>{warning='FUTOI '+f+': '+e.message;return []})
  ]);
  if(bars.some(r=>String(r.secid||'').toUpperCase()!==k.toUpperCase()))throw Error('TradeStats не подтвердил контракт '+k+'.');
  const exact=groups.every(r=>String(r.ticker||'').toUpperCase()===f.toUpperCase());
  if(!exact)warning='FUTOI: код '+f+' не подтверждён. Позиции Ф/Ю не показаны.';
  const stamped=r=>/^\d{4}-\d\d-\d\d$/.test(String(r.tradedate))&&/^\d\d:\d\d(:\d\d(\.\d+)?)?$/.test(String(r.tradetime));
  const rows=convert(bars.filter(stamped),exact?groups.filter(stamped):[]);
  // Preserve exact family tickets and publication times before legacy converters can truncate seconds.
  globalThis.siFutoiContextV11?.captureMoex(k,rows,exact?groups:[],startOI,z);
  globalThis.siGtcDataV12?.capturePriceRows(k,rows,bars);
  globalThis.siGtcFlowDataV13?.capturePriceRows(k,rows,bars);
  if(!rows.length)throw Error('Нет пятиминутных свечей TradeStats по '+k+' за эти даты. Проверь период и доступ по подписке.');
  if(!rows.some(r=>r.slice(10).some(v=>v!=null)))warning=warning||'FUTOI '+f+': нет совпадающих снимков Ф/Ю за период.';
  return {rows,warning}
 }
 const api={targets,norm,family,withTargets,getPages,collect};
 if(typeof document==='undefined'){globalThis.MoexSourceMath=api;return}
 const originalContracts=contracts;
 contracts=()=>withTargets(originalContracts());
 pages=(kind,k,a,z,key=token)=>getPages(kind,k,a,z,key,request);
 marketRows=(k,a,z,key=token)=>collect(k,a,z,key,pages,normalise);
 connection=function(preferred){
  const selected=norm(preferred),fallback=norm(contract)||'SiH7',k=family(selected)?selected:family(fallback)?fallback:'SiH7';
  const dateInput=(id,value)=>'<input type="date" id="'+id+'" max="'+today()+'" value="'+escapeHtml(value)+'">';
  dialog('MOEX AlgoPack',
   '<p>Свечи и сделки загружаются по точному биржевому коду. Доступность и задержка зависят от подписки MOEX.</p>'+
   '<label>Токен AlgoPack<input id="key" type="password" autocomplete="off" spellcheck="false" placeholder="'+(token?'Уже введён':'Токен DataShop')+'"></label>'+
   '<label>Контракт<input id="code" maxlength="7" list="codes" autocomplete="off" spellcheck="false" value="'+escapeHtml(k)+'"></label>'+
   '<datalist id="codes">'+contracts().map(v=>'<option value="'+escapeHtml(v)+'"></option>').join('')+'</datalist>'+
   '<div class="pair"><label>С'+dateInput('aDate',online?id('start').value:today(-4))+'</label><label>По'+dateInput('zDate',online?id('end').value:today())+'</label></div>'+
   check('auto','Проверять новые данные раз в 5 минут, пока открыта вкладка',online?auto:true)+
   '<p>TradeStats: пятиминутные бары. FUTOI: фрагмент снимков семейства за последние 7 дней выбранного периода, не состав отдельной сделки. Для вечных фьючерсов принимаются только снимки по их собственному коду.</p>'+
   '<p>Лента MOEX: до 5 000 последних сделок текущей сессии за запрос, не архив тиков. Ключ передаётся только приватному серверу терминала для запросов к apim.moex.com и не сохраняется.</p>'+
   warn+actionBtn('sync','Подключить и загрузить')+(online?btn('disconnect','Отключить и вернуться к архиву'):''));
  if(online){id('disconnect').onclick=offline;errorMsg(stage+(dataWarn?' · '+dataWarn:''))}
  const button=id('sync');
  button.onclick=async()=>{
   const code=norm(id('code').value),key=id('key').value.trim().replace(/^Bearer\s+/i,'')||token;
   const a=id('aDate').value,z=id('zDate').value,enabled=id('auto').checked;
   if(!family(code))return errorMsg('Укажи краткий код: SiH7, CRH7, CNYRUBF, USDRUBF или другую серию Si, CR, RI.');
   if(!/^[!-~]{6,4096}$/.test(key))return errorMsg('Введи токен AlgoPack без пробелов.');
   if(!a||!z||a>z||z>today()||Date.parse(z)-Date.parse(a)>366*86400000)return errorMsg('Проверь даты: не позднее сегодня, период до года.');
   button.disabled=true;errorMsg('Запрашиваю TradeStats и FUTOI для '+code+'…');
   try{
    const {rows,warning}=await marketRows(code,a,z,key);if(!button.isConnected||!D.open)return;
    // Give the source hub a chance to release a previous local feed only after a successful load.
    window.siLocalFeed?.beforeMOEX?.();
    ++serial;token=key;online=true;auto=enabled;autoFollow=z===today();chooseAuto();
    id('ticker').innerHTML=withTargets([...contracts(),code]).map(v=>'<option>'+escapeHtml(v)+'</option>').join('');
    id('ticker').value=code;providerDates();id('start').value=a;id('end').value=z;id('key').value='';
    D.close();setLive(code,rows,warning,true);notify(warning||'Данные AlgoPack получены')
   }catch(e){if(button.isConnected&&D.open)errorMsg(e.message)}
   finally{button.disabled=false}
  }
 };
 id('connect').onclick=()=>connection();
})();
