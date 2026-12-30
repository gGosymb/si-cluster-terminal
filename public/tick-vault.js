/* Tick history: manual, local-only IndexedDB snapshots. No credentials, network or background polling. */
(() => {
  'use strict';
 if(!globalThis.siOiKindV20&&typeof require==='function')require('./upgrade-cluster.js');

  const TICKERS=['SiH7','CRH7','CNYRUBF','USDRUBF'];
  const FIELDS=['tradedate','tradetime','secid','price','quantity','buysell','openposition','oi_delta','oi_delta_kind','oi_delta_estimated','recno','tradeno','passive_group','trade_session_date','source','gap_before'];
  const MAX_ROWS=150000, MAX_STORED=2000000, MAX_SETS=2000;
  const nfmt=n=>n.toLocaleString('ru-RU');
  const tickerOf=v=>TICKERS.find(t=>t.toUpperCase()===String(v??'').trim().toUpperCase());
  function sourceOf(label){
    const s=String(label||'').trim();
    if(/^Тик-архив\s*·/i.test(s))throw Error('Это уже сохранённая копия. Для нового снимка выберите исходную ленту.');
    const demo=/\bDEMO\b|ДЕМО/i.test(s);
    // Persist standardized provenance only; never copy arbitrary provider messages, names or URLs.
    const name=/ProfitChart/i.test(s)?'ProfitChart':/ISS/i.test(s)&&/Finam|Финам/i.test(s)?'Finam + ISS':/ISS/i.test(s)?(/Promo/i.test(s)?'MOEX ISS Promo':'MOEX ISS'):/Finam|Финам/i.test(s)?(/поток/i.test(s)?'Finam · поток':'Finam'):/CSV/i.test(s)?'Локальный CSV':/MOEX|Мосбирж|AlgoPack/i.test(s)?'MOEX AlgoPack':/QUIK|квик/i.test(s)?'QUIK':demo?'Демо':null;
    if(!name)throw Error('Источник текущих записей не распознан. Выберите тиковую ленту через «Источники».');
    return name+(demo&&name!=='Демо'?' · ДЕМО':'');
  }
  const optNum=v=>{
    if(v==null||v==='')return null;
    if((typeof v!=='number'&&typeof v!=='string')||!Number.isFinite(+v))throw Error('Некорректное числовое поле сделки.');
    return +v;
  };
  const idText=v=>{
    if(v==null||v==='')return null;
    if(typeof v==='number'&&!Number.isSafeInteger(v))throw Error('Номер сделки потерял точность в источнике. Используйте текстовые номера.');
    const s=String(v);
    if(!/^[a-zA-Z0-9][a-zA-Z0-9:_.-]{0,127}$/.test(s))throw Error('Нестандартный номер сделки. Используйте цифровой или буквенно-цифровой идентификатор.');
    return s;
  };
  function recordOf(x,ticker,label){
    const d=String(x?.tradedate||''),t=String(x?.tradetime||'').replace(',','.'),m=/^(\d\d):(\d\d):(\d\d)(?:\.(\d{1,9}))?$/.exec(t);
    if(!/^\d{4}-\d\d-\d\d$/.test(d)||!Number.isFinite(Date.parse(d))||new Date(d).toISOString().slice(0,10)!==d||!m||+m[1]>23||+m[2]>59||+m[3]>59)throw Error('Неверные дата или время сделки.');
    if(x.secid!=null&&x.secid!==''&&tickerOf(x.secid)!==ticker)throw Error('Снимок содержит другой контракт. Контракты не смешиваются.');
    const price=optNum(x.price),quantity=optNum(x.quantity),oi=optNum(x.openposition);
    if(!(price>0)||!(quantity>0)||(oi!=null&&oi<0))throw Error('Некорректные цена, объём или ОИ сделки.');
    const side=String(x.buysell||'').toUpperCase(), group=String(x.passive_group||'').trim().toUpperCase();
    const session=String(x.trade_session_date||''),sessionOK=/^\d{4}-\d\d-\d\d$/.test(session)&&Number.isFinite(Date.parse(session))&&new Date(session).toISOString().slice(0,10)===session;
    const source=String(x.source||'').toUpperCase(),provenance=['FINAM','ISS','MOEX ISS','FINAM+ISS','MOEX_ISS','FINAM_ISS','DEMO'].includes(source)?source:null;
    const kind=globalThis.siOiKindV20(x,label);
    return {tradedate:d,tradetime:t,secid:ticker,price,quantity,buysell:side==='B'||side==='S'?side:null,openposition:oi,oi_delta:kind==='unknown'?null:optNum(x.oi_delta),oi_delta_kind:kind,oi_delta_estimated:kind==='estimated',recno:idText(x.recno),tradeno:idText(x.tradeno),passive_group:({'Ф':'FIZ','Ю':'YUR',FIZ:'FIZ',YUR:'YUR'})[group]??null,trade_session_date:sessionOK?session:null,source:provenance,gap_before:typeof x.gap_before==='boolean'?x.gap_before:null};
  }
  const tkey=t=>t.slice(0,8)+'.'+(t.split('.')[1]||'').padEnd(9,'0');
  function prepare(payload,batch,savedAt){
    const ticker=tickerOf(payload?.ticker),rows=payload?.records;
    if(!ticker)throw Error('Нужны тиковые записи одного из четырёх контрактов.');
    if(!Array.isArray(rows)||!rows.length||rows.length>MAX_ROWS)throw Error('За один раз можно сохранить от 1 до 150 000 сделок.');
    const source=sourceOf(payload.label), days=new Map();
    for(const x of rows){const r=recordOf(x,ticker,source);if(!days.has(r.tradedate))days.set(r.tradedate,[]);days.get(r.tradedate).push(r);}
    return Array.from(days,([day,records])=>{
      // Sort stably and never deduplicate: timestamps (or price/qty) are not trade identities.
      records.sort((a,b)=>tkey(a.tradetime).localeCompare(tkey(b.tradetime)));
      const count=records.length,id=batch+'|'+day;
      let first=records[0].tradetime,last=first,oiKnown=0,deltaKnown=0,sideKnown=0;
      for(const r of records){if(tkey(r.tradetime)<tkey(first))first=r.tradetime;if(tkey(r.tradetime)>tkey(last))last=r.tradetime;if(r.openposition!=null)oiKnown++;if(r.oi_delta_kind==='explicit'||r.oi_delta_kind==='strict_derived')deltaKnown++;if(r.buysell)sideKnown++;}
      return {meta:{id,batch,ticker,day,source,count,first,last,savedAt,oiKnown,deltaKnown,sideKnown},records};
    });
  }
  function checkSelection(metas){
    if(!metas.length)throw Error('Отметьте хотя бы один снимок.');
    const base=metas[0], days=new Set();let total=0;
    for(const m of metas){
      if(m.ticker!==base.ticker||m.source!==base.source)throw Error('Выберите один контракт и один источник.');
      if(days.has(m.day))throw Error('Выберите одну версию на каждую дату: данные одинаковых дней не склеиваются.');
      // The upload dialog may accept files of unrelated origin under the same generic label.
      if(/CSV|Демо|ДЕМО/.test(m.source)&&m.batch!==base.batch)throw Error('Для CSV и демо можно выбрать дни только из одного сохранения: происхождение разных файлов может отличаться.');
      days.add(m.day);total+=m.count;
    }
    if(total>MAX_ROWS)throw Error('В выбранных днях больше 150 000 сделок. Откройте меньше дней.');
    return total;
  }
  function asFeed(parts){
    const metas=parts.map(p=>p.meta);checkSelection(metas);
    const sorted=[...parts].sort((a,b)=>a.meta.day.localeCompare(b.meta.day)),m=sorted[0].meta;
    const records=sorted.flatMap(p=>p.records);
    return {ticker:m.ticker,label:'Тик-архив · '+m.source,archived:true,records,
      warning:'Локальный снимок: '+m.source+'. '+sorted.length+' дн.; '+sorted[0].meta.day+' — '+sorted.at(-1).meta.day+'. Только сохранённые сделки; полнота сессии не подтверждена. Полнота и непрерывность сохранённого фрагмента не гарантированы.'};
  }
  function csvOf(rows){
    return '\ufeff'+FIELDS.join(';')+'\r\n'+rows.map(r=>FIELDS.map(k=>k==='gap_before'&&r[k]==null?'':(r[k]??'')).join(';')).join('\r\n')+'\r\n';
  }
  // Metadata is separate: opening a list never clones the stored trade bodies into memory.
  function makeStore(factory,name='si-terminal-tick-vault-v1'){
    let opening=null;
    const connect=()=>{
      if(!factory)return Promise.reject(Error('В этом браузере недоступна локальная база IndexedDB.'));
      if(opening)return opening;
      opening=new Promise((ok,no)=>{
        const req=factory.open(name,1);let failed=false;
        req.onupgradeneeded=()=>{const db=req.result;db.createObjectStore('meta',{keyPath:'id'}).createIndex('ticker','ticker');db.createObjectStore('bodies');};
        req.onerror=()=>no(req.error);
        req.onblocked=()=>{failed=true;no(Error('Закройте старые вкладки терминала и повторите.'));};
        req.onsuccess=()=>{const db=req.result;if(failed){db.close();return;} db.onversionchange=()=>{db.close();opening=null;};ok(db);};
      }).catch(e=>{opening=null;throw e;});
      return opening;
    };
    async function tx(stores,mode,run){
      const db=await connect();
      return new Promise((ok,no)=>{
        let result,reason;const tr=db.transaction(stores,mode);
        tr.oncomplete=()=>ok(result);tr.onabort=()=>no(reason||tr.error||Error('Хранилище не изменено.'));tr.onerror=()=>{};
        const reject=e=>{reason=e;try{tr.abort();}catch{}};
        try{run(tr,x=>{result=x;},reject);}catch(e){reject(e);}
      });
    }
    const newest=(a,b)=>b.day.localeCompare(a.day)||b.savedAt-a.savedAt||b.id.localeCompare(a.id);
    function list(ticker){
      const t=ticker?tickerOf(ticker):null;if(ticker&&!t)return Promise.resolve([]);
      return tx(['meta'],'readonly',(tr,set)=>{const s=tr.objectStore('meta'),r=t?s.index('ticker').getAll(t):s.getAll();r.onsuccess=()=>set(r.result.sort(newest));});
    }
    async function save(p){
      const uuid=globalThis.crypto?.randomUUID?.()||Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
      const parts=prepare(p,uuid,Date.now());
      return tx(['meta','bodies'],'readwrite',(tr,set,reject)=>{
        const ms=tr.objectStore('meta'),bs=tr.objectStore('bodies'),q=ms.getAll();
        q.onsuccess=()=>{try{
          if(q.result.length+parts.length>MAX_SETS||[...q.result,...parts.map(x=>x.meta)].reduce((s,m)=>s+m.count,0)>MAX_STORED)throw Error('Лимит архива: 2 млн сделок или 2 000 снимков. Выгрузите ненужные версии в CSV и удалите их.');
          for(const p of parts){ms.add(p.meta);bs.add(p.records,p.meta.id);}set(parts.map(p=>p.meta));
        }catch(e){reject(e);}};
      });
    }
    async function load(ids){
      if(!Array.isArray(ids)||!ids.length||ids.length>MAX_SETS||new Set(ids).size!==ids.length)throw Error('Проверьте выбранные снимки.');
      return tx(['meta','bodies'],'readonly',(tr,set,reject)=>{
        const ms=tr.objectStore('meta'),bs=tr.objectStore('bodies'),parts=new Array(ids.length);let found=0,loaded=0;
        ids.forEach((id,i)=>{const q=ms.get(id);q.onsuccess=()=>{try{
          if(!q.result)throw Error('Снимок уже удалён. Обновите список.');parts[i]={meta:q.result};
          if(++found!==ids.length)return;checkSelection(parts.map(p=>p.meta));
          parts.forEach(p=>{const r=bs.get(p.meta.id);r.onsuccess=()=>{try{if(!Array.isArray(r.result)||r.result.length!==p.meta.count)throw Error('Сохранённые сделки недоступны.');p.records=r.result;if(++loaded===parts.length)set(asFeed(parts));}catch(e){reject(e);}};});
        }catch(e){reject(e);}};});
      });
    }
    async function latest(ticker){
      if(!tickerOf(ticker))return null;
      const metas=await list(ticker);return metas.length?load([metas[0].id]):null;
    }
    function remove(id){
      return tx(['meta','bodies'],'readwrite',(tr,set)=>{tr.objectStore('meta').delete(id);tr.objectStore('bodies').delete(id);set(true);});
    }
    async function close(){if(opening)(await opening).close();opening=null;}
    return {save,list,load,latest,remove,close};
  }
  if(typeof module!=='undefined'&&module.exports)module.exports={TICKERS,FIELDS,MAX_ROWS,prepare,checkSelection,asFeed,csvOf,makeStore};
  if(typeof document==='undefined'||typeof window==='undefined')return;
  let factory;try{factory=window.indexedDB;}catch{}
  const store=makeStore(factory),eventChange=()=>window.dispatchEvent(new CustomEvent('si-vault-changed'));
  let panel,sel,rowsBox,summary,usage,status,ops,saveBtn,loadBtn,csvBtn,active=false,ticket=0,metadata=[];
  const selected=new Set();
  const el=(tag,txt,cls)=>{const n=document.createElement(tag);if(txt!=null)n.textContent=txt;if(cls)n.className=cls;return n;};
  const btn=(txt,fn,cls)=>{const b=el('button',txt,cls);b.type='button';b.onclick=fn;return b;};
  const note=(s,err=false)=>{status.textContent=s;status.dataset.error=String(err);};
  function enabled(){
    if(!panel)return;loadBtn.disabled=csvBtn.disabled=active||!selected.size;saveBtn.disabled=active;sel.disabled=active;
    for(const b of rowsBox.querySelectorAll('button,input'))b.disabled=active;
  }
  function humanError(e){
    return e?.name==='QuotaExceededError'?'Недостаточно места в браузере. Ничего не сохранено. Выгрузите старые версии в CSV и удалите ненужные.':e?.name==='SecurityError'?'Браузер заблокировал локальное хранилище для этой страницы.':e?.message||'Операция не выполнена.';
  }
  async function act(fn){
    if(active)return;active=true;enabled();try{await fn();}catch(e){note(humanError(e),true);}finally{active=false;enabled();}
  }
  function drawList(){
    rowsBox.replaceChildren();const visible=metadata.filter(m=>!sel.value||m.ticker===sel.value);
    const days=new Set(visible.map(m=>m.day));
    summary.textContent=visible.length?nfmt(visible.length)+' снимк. · '+nfmt(visible.reduce((a,m)=>a+m.count,0))+' записей с учётом версий · '+nfmt(days.size)+' торговых дат':'Снимков: 0';
    if(!visible.length){rowsBox.append(el('div',sel.value?'Для '+sel.value+' пока нет сохранённых тиков.':'Архив пока пуст. Откройте источник сделок, затем сохраните текущую ленту.','tv-empty'));enabled();return;}
    const fragment=document.createDocumentFragment();
    for(const m of visible){
      const row=el('article',null,'tv-row'),label=el('label',null,'tv-check'),box=el('input');box.type='checkbox';box.checked=selected.has(m.id);
      box.setAttribute('aria-label',[m.ticker,m.day,m.source,m.count+' сделок',new Date(m.savedAt).toLocaleString('ru-RU')].join(', '));
      box.onchange=()=>{if(box.checked)selected.add(m.id);else selected.delete(m.id);enabled();};label.append(box);
      const info=el('div',null,'tv-info'),top=el('strong',m.day+' · '+m.ticker+' · '+m.source);
      const pc=n=>Math.round(100*n/m.count)+'%';
      const sub=el('span',nfmt(m.count)+' сделок · '+m.first+' – '+m.last+' МСК');
      const coverage=el('span','Сторона '+pc(m.sideKnown)+' · ОИ '+pc(m.oiKnown)+' · ΔОИ '+pc(m.deltaKnown));
      const created=el('small','Сохранено '+new Date(m.savedAt).toLocaleString('ru-RU')+' (местное время)');info.append(top,sub,coverage,created);label.append(info);
      const del=btn('Удалить',()=>act(async()=>{
        if(!window.confirm('Удалить только этот снимок?\n'+m.ticker+' · '+m.day+' · '+m.source+' · '+nfmt(m.count)+' сделок.\nДругие версии останутся.'))return;
        await store.remove(m.id);selected.delete(m.id);eventChange();await refresh();note('Выбранный снимок удалён.');
      }),'tv-remove');row.append(label,del);fragment.append(row);
    }
    rowsBox.append(fragment);enabled();
  }
  async function refresh(){
    const id=++ticket;
    const all=await store.list();
    if(id!==ticket)return;
    metadata=all;const keys=new Set(all.map(m=>m.id));for(const k of selected)if(!keys.has(k))selected.delete(k);drawList();
    let estimate;try{estimate=await navigator.storage?.estimate?.();}catch{}
    if(id!==ticket)return;
    usage.textContent=(estimate&&Number.isFinite(estimate.quota)&&Number.isFinite(estimate.usage)?'Хранилище сайта: '+(estimate.usage/1048576).toFixed(1)+' МБ из ~'+nfmt(Math.round(estimate.quota/1048576))+' МБ. ':'')+'Лимит архива: 2 млн записей, до 150 000 за загрузку.';
  }
  function download(feed){
    const url=URL.createObjectURL(new Blob([csvOf(feed.records)],{type:'text/csv;charset=utf-8'})),a=el('a');
    a.href=url;a.download=[feed.ticker,feed.records[0].tradedate,feed.records.at(-1).tradedate,feed.label.replace(/[^\p{L}\p{N}-]+/gu,'-')].join('_')+'.csv';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),2000);
  }
  function build(){
    panel=el('dialog',null,'tv-panel');panel.id='tick-vault';panel.setAttribute('aria-labelledby','tv-title');
    const hd=el('header'),h=el('div'),k=el('small','ДАННЫЕ / ЛОКАЛЬНО'),title=el('h2','Архив тиков');title.id='tv-title';h.append(k,title);
    const close=btn('Закрыть',()=>panel.close());hd.append(h,close);
    const description=el('p','Сохраняются только сделки из открытой ленты, по фактическим торговым датам. Каждый снимок — новая версия; предыдущая не перезаписывается.','tv-desc');
    const privacy=el('p','Только в этом браузере. На сервер ничего не отправляется. Браузер может очистить эти данные: сохраните важные дни в CSV.','tv-privacy');
    saveBtn=btn('Сохранить текущие тики',()=>act(async()=>{
      const p=await window.siLocalFeed?.exportCurrent?.();
      if(!p?.records?.length)throw Error('В текущем источнике нет загруженных тиков. Откройте ленту через «Источники», затем сохраните её.');
      if(p.archived)throw Error('Это уже сохранённая копия. Для нового снимка откройте исходную ленту.');
      const saved=await store.save(p);sel.value=saved[0].ticker;selected.clear();saved.forEach(m=>selected.add(m.id));eventChange();await refresh();note('Сохранено: '+nfmt(saved.reduce((a,m)=>a+m.count,0))+' сделок, торговых дат: '+saved.length+'.');
    }),'tv-save');saveBtn.id='tv-save-current';
    sel=el('select');sel.id='tv-ticker';sel.append(new Option('Все контракты',''),...TICKERS.map(t=>new Option(t,t)));sel.onchange=()=>{selected.clear();drawList();note('');};
    const filter=el('label','Контракт ');filter.append(sel);const bar=el('div',null,'tv-bar');bar.append(saveBtn,filter);
    summary=el('p','','tv-summary');rowsBox=el('section',null,'tv-list');rowsBox.setAttribute('aria-label','Сохранённые снимки');
    ops=el('div',null,'tv-ops');loadBtn=btn('Открыть на графике',()=>act(async()=>{
      const p=await store.load([...selected]);if(typeof window.siLocalFeed?.apply!=='function')throw Error('График пока недоступен.');
      const result=await window.siLocalFeed.apply(p);if(!result?.deferred)panel.close();else note('Архив откроется после завершения реплея.');
    }));loadBtn.id='tv-load';csvBtn=btn('Скачать CSV',()=>act(async()=>{download(await store.load([...selected]));note('CSV подготовлен.');}));csvBtn.id='tv-csv';
    ops.append(loadBtn,csvBtn);
    const help=el('p','Отметьте один снимок или разные дни одного контракта и источника. Для локального CSV выбирайте дни из одного сохранения.','tv-help');
    usage=el('small','','tv-usage');status=el('p','','tv-status');status.id='tv-status';status.setAttribute('role','status');
    panel.append(hd,description,privacy,bar,summary,rowsBox,help,ops,status,usage);document.body.append(panel);
  }
  async function open(preferredTicker){
    if(!panel)build();if(!panel.open)panel.showModal();sel.value=tickerOf(preferredTicker||document.getElementById('ticker')?.value)||'';
    selected.clear();note('');try{await refresh();}catch(e){note(humanError(e),true);}
  }
  window.siTickVault={open,list:store.list,latest:store.latest,readSnapshot:id=>store.load([id])};
  (window.siUpgradeActions ||= {}).archiveVault=()=>open();
})();
