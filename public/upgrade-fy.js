/* F&Y workspace. FUTOI measures positions of the underlying, not executed orders or prices. */
(() => {
  'use strict';
  const known = Number.isFinite;
  const minus = (a,b) => known(a) && known(b) ? a-b : null;
  const plus = (a,b) => known(a) && known(b) ? a+b : null;
  const average = (a,b) => known(a) && known(b) && b>0 && a>=b ? a/b : null;
  const timeMs = t => Date.parse(t.replace(' ','T')+':00+03:00');
  // FUTOI short magnitudes may be signed in an older archive. Counts must not be negative.
  const quantity = n => Number.isSafeInteger(n) && n>=0;
  const metrics = r => Array.from({length:8},(_,i)=>{
    const x=r?.[10+i],n=i===1||i===3?(Number.isSafeInteger(x)?Math.abs(x):null):x;
    return quantity(n)?n:null;
  });
  const ratios = f => f.slice(0,4).map((n,i)=>average(n,f[4+i]));
  const delta = (a,b) => a.map((n,i)=>minus(n,b?.[i]));
  const hasSnapshot = r => metrics(r).some(known);
  function sideTotals(f) {
    const long=plus(f[0],f[2]),short=plus(f[1],f[3]);
    const l=Number.isSafeInteger(long)?long:null,s=Number.isSafeInteger(short)?short:null;
    return {long:l,short:s,balance:minus(l,s),agreed:l!==null&&s!==null&&l===s};
  }
  // Last observed balanced snapshot on the immediately preceding loaded civil date.
  // Never skip an observed previous date with no suitable snapshot, or invent an official close.
  function snapshotContext(all,visible,asOf) {
    let last=null,previous=null,previousDay=null;
    for(const r of visible){if(r[0]>asOf)break;if(hasSnapshot(r))last=r;}
    if(!last)return {last:null,previous:null,previousDay:null};
    const day=last[0].slice(0,10);
    for(const r of all){
      const d=r[0].slice(0,10);if(d>=day)break;
      if(d!==previousDay){previous=null;previousDay=d;}
      if(sideTotals(metrics(r)).agreed)previous=r;
    }
    return {last,previous,previousDay};
  }
  function compareSnapshots(last,previous) {
    const f=metrics(last),old=metrics(previous),a=ratios(f),oldA=ratios(old);
    const now=sideTotals(f),base=sideTotals(old);
    const longDelta=minus(now.long,base.long),shortDelta=minus(now.short,base.short);
    const netOi=now.agreed&&base.agreed&&longDelta===shortDelta?longDelta:null;
    return {f,old,a,oldA,now,base,longDelta,shortDelta,netOi,
      matrix:[f.slice(0,4),delta(f.slice(0,4),old.slice(0,4)),
        f.slice(4),delta(f.slice(4),old.slice(4)),a,delta(a,oldA)]};
  }
  // A family selector is not a continuous price instrument. Perpetuals are independent.
  const quarterly=['H','M','U','Z'], FAMILY_LABELS=Object.freeze({
    SI:'SI — Доллар/Рубль',CR:'CR — Юань/Рубль',RI:'RI — Индекс РТС',
    CNYRUBF:'CNYRUBF — вечный (отдельно)',USDRUBF:'USDRUBF — вечный (отдельно)'
  });
  const seriesCode=s=>{
    const v=String(s||'').trim().toUpperCase();
    if(v==='CNYRUBF'||v==='USDRUBF')return v;
    return /^(SI|CR|RI)[FGHJKMNQUVXZ][0-9]$/.test(v)?(v.startsWith('SI')?'Si'+v.slice(2):v):null;
  };
  const seriesFamily=s=>{const k=seriesCode(s);return k?(/RUBF$/.test(k)?k:k.slice(0,2).toUpperCase()):null;};
  function priorQuarter(code){
    const k=seriesCode(code),m=/^(Si|CR|RI)([HMUZ])(\d)$/.exec(k||'');
    if(!m)return null;
    const i=quarterly.indexOf(m[2]),y=+m[3];
    return m[1]+quarterly[(i+3)%4]+(i?y:(y+9)%10);
  }
  function seriesChoices(family,{current='',catalogue=[],options=[],memory=[],supported=['SiH7','CRH7','CNYRUBF','USDRUBF']}={}){
    const list=new Map(),add=(k,source,details='')=>{
      k=seriesCode(k);if(!k||seriesFamily(k)!==family)return;
      if(!list.has(k))list.set(k,{code:k,sources:new Set(),dates:new Set()});
      const a=list.get(k);a.sources.add(source);if(details)a.dates.add(details);
    };
    add(current,'График');for(const r of catalogue)if(Array.isArray(r))add(r[0],'Локальный архив',r[1]&&r[2]?r[1]+' — '+r[2]:'');
    for(const r of memory)if(r?.count>0)add(r.ticker,'Память',r.from&&r.to?String(r.from).slice(0,10)+' — '+String(r.to).slice(0,10):'');
    for(const k of options)add(k,'Список терминала');
    for(const k of supported)add(k,'Поддерживаемый код');
    return [...list.values()].map(({code,sources,dates})=>({code,sources:[...sources],dates:[...dates]}));
  }
  const exactStamp=t=>typeof t==='string'&&/^\d{4}-\d\d-\d\d (?:(?:[01]\d|2[0-3]):[0-5]\d|24:00)$/.test(t)&&Number.isFinite(Date.parse(t.slice(0,10)+'T00:00:00Z'))&&new Date(t.slice(0,10)+'T00:00:00Z').toISOString().slice(0,10)===t.slice(0,10)&&+t.slice(-2)%5===0&&Number.isFinite(timeMs(t));
  const priceRow=r=>Array.isArray(r)&&r.length>=10&&exactStamp(r[0])&&r.slice(1,5).every(v=>Number.isFinite(v)&&v>0)&&r[2]>=Math.max(r[1],r[4])&&r[3]<=Math.min(r[1],r[4])&&r[2]>=r[3]&&quantity(r[5])&&r.slice(6,10).every(v=>v===null||quantity(v));
  function validSeries(rows){
    const now=Date.now();
    return Array.isArray(rows)&&rows.length>0&&rows.length<=250000&&rows.every((r,i)=>priceRow(r)&&timeMs(r[0])<=now&&(!i||timeMs(r[0])>timeMs(rows[i-1][0])));
  }
  function availableRoll({ticker,current,visible,catalogue,live=false,demo=false,source='archive'}={}){
    const code=seriesCode(ticker),before=priorQuarter(code),fail=reason=>({ok:false,reason,prior:before});
    if(!before)return fail('Склейка только для квартальных H/M/U/Z; вечные и другие серии не подставляются.');
    if(demo)return fail('Учебный пример не содержит реального предыдущего контракта.');
    if(live||source!=='archive')return fail('Автоматическое сращивание разных источников запрещено. Нужны оба локальных архива.');
    if(!Array.isArray(current)||!current.length||typeof current[0]?.[0]!=='string'||!visible?.length||current[0][0].slice(0,10)!==String(visible[0].t||'').slice(0,10))return fail('Для склейки откройте начало архива выбранной серии.');
    const prev=catalogue?.find(r=>Array.isArray(r)&&seriesCode(r[0])===before);
    const own=catalogue?.find(r=>Array.isArray(r)&&seriesCode(r[0])===code);
    if(!own||!prev)return fail('Нет обоих подтверждённых локальных архивов смежных кварталов: '+before+' → '+code+'.');
    const day=current[0][0].slice(0,10);
    if(typeof prev[1]!=='string'||typeof prev[2]!=='string'||day<prev[1]||day>prev[2])return fail('Каталог не подтверждает совпадающую календарную дату цен на стыке.');
    return {ok:true,reason:'Смещение только отображаемых цен предыдущей серии по общему закрытию M5; полная непрерывная история не гарантируется.',prior:before,count:quantity(prev[3])?prev[3]:null};
  }
  function planRoll(ticker,previousTicker,previous,current){
    const code=seriesCode(ticker),prior=seriesCode(previousTicker),fail=reason=>({ok:false,reason});
    if(!code||!prior||priorQuarter(code)!==prior)return fail('Нужны точно смежные квартальные контракты одного семейства.');
    if(!validSeries(previous)||!validSeries(current))return fail('Неверные OHLC, время M5, порядок или дубли строк. Склейка не выполнена.');
    const boundary=current[0][0],anchor=previous.find(r=>r[0]===boundary),before=previous.filter(r=>timeMs(r[0])<timeMs(boundary));
    if(!anchor||!before.length)return fail('Нет общего закрытия M5 на границе и предшествующей истории. Разницу цен во времени нельзя считать техническим роллом.');
    const shift=current[0][4]-anchor[4];
    if(!Number.isFinite(shift)||!before.every(r=>r.slice(1,5).every(v=>Number.isFinite(v+shift)&&v+shift>0)))return fail('Получено недопустимое смещение цены.');
    return {ok:true,code,prior,shift,boundary,before,previous,anchor};
  }
  const plotted=(b,shift=0)=>Object.fromEntries(['o','h','l','p'].map(k=>[k,known(b[k])?b[k]+shift:null]));
  // The legacy native OHLC converter joins FUTOI by minute and is not provenance.
  // This F&Y view accepts only packets previously captured from strict FIZ/YUR validation.
  function publicationNs(s){
    const m=/^(\d{4}-\d\d-\d\d)[ T]([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(?:[.,](\d{1,9}))?)?(Z|[+-]\d\d:\d\d)?$/.exec(typeof s==='string'?s:'');
    if(!m||!exactStamp(m[1]+' '+m[2]+':'+String(Math.floor(+m[3]/5)*5).padStart(2,'0')))return null;
    const tz=m[6]||'+03:00';if(tz!=='Z'&&(+tz.slice(1,3)>14||+tz.slice(4)>59||(+tz.slice(1,3)===14&&+tz.slice(4)>0)))return null;
    const base=Date.parse(m[1]+'T'+m[2]+':'+m[3]+':'+(m[4]||'00')+tz);
    return Number.isFinite(base)?BigInt(base)*1000000n+BigInt((m[5]||'').padEnd(9,'0')):null;
  }
  const exactDay=d=>typeof d==='string'&&/^\d{4}-\d\d-\d\d$/.test(d)&&exactStamp(d+' 00:00');
  function nativeRows(ticker,rows,packets,now=Date.now(),priceProof=()=>null){
    const family=seriesFamily(ticker),slots=new Map(),prices=new Map();let verifiedPriceCount=0;
    // Even legacy price-only display must not expose future or malformed calendar slots.
    const dated=(rows||[]).filter(a=>Array.isArray(a)&&exactStamp(a[0])&&timeMs(a[0])<=now);
    for(const a of dated)prices.set(a[0],(prices.get(a[0])||0)+1);
    for(const p of packets||[]){
      if(!p||!exactStamp(p.closeTime)||!prices.has(p.closeTime))continue;
      const t=p.closeTime,ms=timeMs(t),pub=publicationNs(p.publishedAt);
      const values=p.values,ok=p.tradeDate===p.closeTime.slice(0,10)&&p.sourceId==='moex'&&String(p.family||'').toUpperCase()===family&&Array.isArray(values)&&values.length===8&&values.every((v,i)=>quantity(v)||(i>=4&&v===null))&&
        Number.isSafeInteger(p.session)&&p.session>=0&&Number.isSafeInteger(p.seq)&&p.seq>=0&&
        (p.tradeSessionDate==null||exactDay(p.tradeSessionDate))&&pub!==null&&pub>=BigInt(ms)*1000000n&&pub<=BigInt(now)*1000000n&&ms<=now;
      const normalized=ok?values.map((v,i)=>i<4?v:quantity(v)&&v<=values[i-4]&&((v===0)===(values[i-4]===0))?v:null):null;
      const candidate=ok?{stamp:t,family,values:normalized,session:p.session,seq:p.seq,tradeSessionDate:p.tradeSessionDate??null,publishedAt:p.publishedAt}:null;
      if(!slots.has(t))slots.set(t,candidate);
      else if(JSON.stringify(slots.get(t))!==JSON.stringify(candidate))slots.set(t,null);
    }
    const meta=new Map(),safe=dated.map(r=>{
      if(!Array.isArray(r))return r;
      const evidence=prices.get(r[0])===1?priceProof(ticker,r,now):null,price=evidence?.ticker===ticker&&evidence.closeTime===r[0]?evidence:null;
      if(price)verifiedPriceCount++;
      const got=price?slots.get(r[0]):null,p=got&&(got.tradeSessionDate==null||price.tradeSessionDate==null||got.tradeSessionDate===price.tradeSessionDate)?got:null;
      if(p)meta.set(r[0],p);
      return [...r.slice(0,10),...(p?p.values:Array(8).fill(null))];
    });
    return {rows:safe,meta,count:meta.size,verifiedPriceCount};
  }
  function nativePair(meta,before,after){
    if(meta==null)return true; // retrospective local archive, not a session-proven native packet
    const a=meta.get(before),b=meta.get(after);
    return !!a&&!!b&&a.family===b.family&&a.session===b.session&&a.tradeSessionDate===b.tradeSessionDate&&b.seq===a.seq+1&&publicationNs(b.publishedAt)>=publicationNs(a.publishedAt)&&sideTotals(a.values).agreed&&sideTotals(b.values).agreed;
  }
  // Export provenance after the existing columns; do not make CSV consumers infer quality.
  const fyCsvQualityFields=Object.freeze(['Качество FUTOI M5','SYSTIME FUTOI','sess_id','SEQNUM','TRADE_SESSION_DATE']);
  function csvProvenance(bar,meta,demo=false){
    const blank=label=>[label,null,null,null,null];
    if(demo)return blank('ДЕМО — синтетические данные');
    if(meta!=null){
      const p=meta.get(bar?.t);
      if(!p)return blank('Нет подтверждённого сочетания цены и FUTOI');
      const pair=Array.isArray(bar?.d)&&bar.d.slice(0,4).every(known);
      return ['MOEX пакет — ретроспектива · '+(pair?'Δ M5 подтверждена парой':'Δ M5 недоступна'),p.publishedAt,p.session,p.seq,p.tradeSessionDate??null];
    }
    return blank(bar?.f?.some(known)?'Локальный источник — ретроспектива · публикация и сессия не подтверждены':'Нет наблюдения FUTOI');
  }
  // Separate aggregation per exact series prevents a mixed OHLC/volume bucket at a roll.
  function rollSamples(plan,raw,cur,frame,aggregateFn,provenance=null){
    const right=build(raw,cur,frame,aggregateFn,plan?.boundary||'',cur,provenance).map(b=>({...b,series:plan?.code||null,plot:plotted(b)}));
    if(!plan?.ok)return right;
    return [...build(plan.previous,plan.before,frame,aggregateFn,'',cur).map(b=>({...b,series:plan.prior,plot:plotted(b,plan.shift),visualShift:plan.shift})),
      ...right.map((b,i)=>i===0?{...b,seam:true,d:Array(8).fill(null),avd:Array(4).fill(null)}:b)];
  }
  // Aggregate price only for the chosen display TF. A sample's Δ М5 always compares two
  // adjacent five-minute raw rows, including at the end of a 15/60/1440-minute bucket.
  function build(all,visible,frame,aggregateFn,boundary='',anchorRows=visible,provenance=null) {
    const field=r=>metrics(r), co=aggregateFn(visible,frame);
    const anchor=anchorRows.find(hasSnapshot),base=field(anchor);
    const index=new Map(all.map((r,i)=>[r[0],i]));
    return co.map(b=>{
      const i=index.get(b.t),r=all[i],p=all[i-1];
      const f=field(r),a=ratios(f);
      const contiguous=r&&p&&b.t!==boundary&&p[0].slice(0,10)===r[0].slice(0,10)&&timeMs(r[0])-timeMs(p[0])===300000&&nativePair(provenance,p[0],r[0]);
      const before=contiguous?field(p):Array(8).fill(null),d=delta(f,before),avd=delta(a,ratios(before));
      return {...b,f,a,d,avd,cum:anchor&&b.t>=anchor[0]?delta(f,base):Array(8).fill(null),seam:b.t===boundary};
    });
  }
  function detections(samples,flags) {
    const list=[];
    samples.forEach((b,j)=>{
      const [fl,fs,yl,ys]=b.d;if(![fl,fs,yl,ys].every(known)||!sideTotals(b.f).agreed||fl+yl!==fs+ys)return;
      const values=[[fl,ys],[fs,yl],[yl,ys]],pairs=values.map((p,i)=>flags[i]?Math.min(...p):0);
      const size=Math.max(...pairs),i=pairs.indexOf(size);
      if(size>0)list.push({j,i,size,values:values[i],match:100*size/Math.max(...values[i])});
    });
    return list.sort((a,b)=>b.size-a.size||b.j-a.j).slice(0,Math.min(100,Math.ceil(samples.length*.05)));
  }
  if(typeof module!=='undefined' && module.exports && typeof document==='undefined'){
    module.exports={metrics,ratios,snapshotContext,compareSnapshots,sideTotals,seriesCode,seriesFamily,seriesChoices,priorQuarter,availableRoll,planRoll,rollSamples,nativeRows,nativePair,fyCsvQualityFields,csvProvenance,build,detections,minus,plus};return;
  }
  const oldPanes=panes, oldOpenData=openData;
  const sides=['Физлица · лонг','Физлица · шорт','Юрлица · лонг','Юрлица · шорт'];
  const names=[...sides.map(x=>x+' · контракты'),...sides.map(x=>x+' · счета'),'Юрлица · лонг · контрактов/счёт','Юрлица · шорт · контрактов/счёт','Юрлица · лонг · Δ среднего М5','Юрлица · шорт · Δ среднего М5'];
  const sigs=['Ф.Лонг','Ф.Шорт','Юрик/Юрик'],sigColors=['#45d6bd','#ff838c','#f4bd63'];
  const pref=cache('fy3',{}), show=Array.from({length:12},(_,i)=>typeof pref?.show?.[i]==='boolean'?pref.show[i]:i<8);
  const heights=Array.from({length:13},(_,i)=>clamp(Number(pref?.heights?.[i])||(!i?216:79),70,480));
  if(Array.isArray(pref?.signals)&&pref.signals.length===3)signalTypes=pref.signals.map(Boolean);
  let cumulative=!!pref?.cum, chartSize=clamp(Number(pref?.chartSize)||156,24,480), shelf='',tableMode=0,tp=0,firstBar=0,cursor=null,selected=null;
  let previous=null,joinKey=0,rolling=false,busy=false,model=null,chartsFY=[],hits=[],hitMap=new Map(),paintPending=false;
  function save(){storeLocal('fy3',{show,heights,cum:cumulative,chartSize,signals:signalTypes,family:wantedFamily,series:wantedCode})}
  const E=s=>document.getElementById(s),F=x=>!known(x)?'—':x.toLocaleString('ru-RU',{maximumFractionDigits:2}),S=x=>x>0?'+'+F(x):F(x);
  const bu=(k,t)=>'<button type="button" id="'+k+'">'+t+'</button>';
  const labelsFY=['По бару','Накопительно','Счета'];
  // Selection is independent of the currently loaded chart. Never silently show its other family.
  let wantedFamily=Object.hasOwn(FAMILY_LABELS,pref?.family)?pref.family:null,
      wantedCode=seriesFamily(pref?.series)===wantedFamily?seriesCode(pref.series):null,
      pickEpoch=0,pickLoading=false,familyMessage='',rollMessage='';
  const four=new Set(['SiH7','CRH7','CNYRUBF','USDRUBF']);
  const feed25=()=>globalThis.siLocalFeed;
  function choices25(f=wantedFamily){
    return seriesChoices(f,{current:contract,catalogue:typeof catalog!=='undefined'?catalog:[],
      options:Array.from(E('ticker')?.options||[]).map(o=>o.value),memory:feed25()?.inventory?.()||[]});
  }
  function ensureChoice(){
    if(!wantedFamily)wantedFamily=seriesFamily(contract)||'SI';
    if(!wantedCode&&seriesFamily(contract)===wantedFamily)wantedCode=seriesCode(contract);
  }
  function matches25(){return !!wantedCode&&wantedCode===seriesCode(contract)&&seriesFamily(contract)===wantedFamily;}
  function blockedReplay(){return E('replay')?.hidden===false||E('si-hist24')?.open===true;}
  function clearRoll(){++joinKey;previous=null;rolling=false;busy=false;rollMessage='';model=null;}
  function selectFamily(f){
    if(!Object.hasOwn(FAMILY_LABELS,f)||f===wantedFamily)return;
    ++pickEpoch;pickLoading=false;wantedFamily=f;const list=choices25(f);
    wantedCode=seriesFamily(contract)===f?seriesCode(contract):list.length===1?list[0].code:null;
    familyMessage='';clearRoll();cursor=null;selected=null;shelf='';tp=0;save();fresh();firstBar=maxStart();render();
  }
  function selectCode(v){
    const c=seriesCode(v);wantedCode=c&&seriesFamily(c)===wantedFamily?c:null;
    familyMessage=wantedCode?'':'Введите точный биржевой код выбранного семейства.';
    ++pickEpoch;pickLoading=false;clearRoll();cursor=null;selected=null;shelf='';tp=0;save();fresh();firstBar=maxStart();render();
  }
  function syncChart(){
    const f=seriesFamily(contract);if(!f)return;
    ++pickEpoch;pickLoading=false;wantedFamily=f;wantedCode=seriesCode(contract);familyMessage='';
    clearRoll();cursor=null;selected=null;shelf='';tp=0;save();fresh();firstBar=maxStart();render();
  }
  function familyControls(){
    ensureChoice();const opts=choices25(),join=rollCheck(),matching=matches25()&&!blockedReplay(),period=matching&&bars.length?bars[0].t.slice(0,10)+' — '+bars.at(-1).t.slice(0,10):'не загружен';
    const f=feed25()?.getState?.(),label=matching?(f?.ticker===contract?f.label:(online?'MOEX AlgoPack':'Архив')):'другая серия не подставляется';
    return '<div class="band" id="fy25Families"><label>Инструмент <select id="fy25Family" aria-label="Семейство FUTOI">'+Object.entries(FAMILY_LABELS).map(([v,t])=>'<option value="'+v+'"'+(v===wantedFamily?' selected':'')+'>'+escapeHtml(t)+'</option>').join('')+'</select></label>'+
      '<label>Точная серия цены <input id="fy25Series" list="fy25SeriesChoices" maxlength="7" autocomplete="off" value="'+escapeHtml(wantedCode||'')+'" placeholder="Код контракта" aria-label="Точная серия цены"></label>'+
      '<datalist id="fy25SeriesChoices">'+opts.map(x=>'<option value="'+escapeHtml(x.code)+'" label="'+escapeHtml(x.sources.join(' · ')+' '+x.dates.join(' · '))+'"></option>').join('')+'</datalist>'+
      bu('fy25Open',matching?'Обновить серию':'Открыть серию')+bu('fy25Connect','Подключить AlgoPack')+bu('fy25Current','Использовать текущий график')+bu('fy25Futoi','Данные Ф/Ю')+
      '<span id="fy25Period">Период: '+escapeHtml(period)+'</span></div>'+
      '<p class="small" id="fy25FamilyStatus" role="status">'+escapeHtml(blockedReplay()?'F&Y недоступен во время повтора, чтобы не раскрыть будущие снимки.':familyMessage||(matching?'Выбрано семейство '+wantedFamily+' · Цена '+wantedCode+' · '+label+'. Позиции FUTOI относятся ко всему семейству, не к отдельной экспирации.':'Выбрано семейство '+wantedFamily+'. Показан только этот источник после загрузки точной серии; данные текущего графика '+(contract||'—')+' скрыты.'))+'</p>'+
      (matching&&online?'<p class="small" id="fy25NativeProof">Только FIZ+YUR из проверенных пакетов MOEX с точным временем M5: '+(model?.native?.count||0)+' из '+(raw?.length||0)+' строк; точных ценовых M5 TradeStats '+(model?.native?.verifiedPriceCount||0)+'. Для остальных ценовых строк позиции не подставляются; сами цены показаны как legacy/ретроспектива. Независимые от исходных legacy-полей. Δ — соседние SEQNUM одной сессии, баланс сторон; торговая дата и публикация показаны при наличии. Ретроспектива: снимок мог быть опубликован после свечи.</p>':matching?'<p class="small">Локальные/архивные позиции FUTOI в F&Y показаны ретроспективно: публикация и торговая сессия этим окном не подтверждены. Сигналы — оценки, не подтверждённые контрагенты.</p>':'')+
      '<div class="band" id="fy25Roll">'+check('roll',busy?'Читаем предыдущую серию…':'Склейка роллов',rolling)+'<span id="fy25RollStatus">'+escapeHtml(rollMessage||join.reason)+'</span></div>';
  }
  async function openSelected(){
    if(pickLoading||blockedReplay())return;
    const k=seriesCode(E('fy25Series')?.value||wantedCode);
    if(!k||seriesFamily(k)!==wantedFamily){familyMessage='Укажите точную серию выбранного семейства.';render();return;}
    if(wantedCode!==k){clearRoll();cursor=null;selected=null;shelf='';tp=0;}wantedCode=k;model=null;save();const ticket=++pickEpoch;pickLoading=true;familyMessage='Открываем '+k+' только через выбранный источник…';render();
    try{
      if(k===seriesCode(contract)&&bars.length&&typeof load==='function')await load(true);
      else if(four.has(k)&&typeof feed25()?.switchTicker==='function')await feed25().switchTicker(k);
      else if(!online&&(feed25()?.getState?.()?.kind!=='local')&&typeof catalog!=='undefined'&&catalog.some(r=>seriesCode(r[0])===k)&&Array.from(E('ticker')?.options||[]).some(o=>seriesCode(o.value)===k)&&typeof load==='function'){
        const t=E('ticker'),option=Array.from(t.options).find(o=>seriesCode(o.value)===k);t.value=option.value;range();await load(true);
      }else if(typeof connection==='function'){
        // For RI and other native quarterly symbols use the existing exact-code,
        // user-confirmed AlgoPack dialog, never alias to the four tick feed instruments.
        connection(k);familyMessage='Укажите период в диалоге AlgoPack и загрузите '+k+'.';
      }else familyMessage='Нет поддерживаемого источника для '+k+'.';
      if(ticket!==pickEpoch)return;
      if(matches25()&&bars.length){
        familyMessage='Открыта '+k+' · '+(feed25()?.getState?.()?.label||'загруженный источник')+'.';
        // Existing local source loader deliberately returns to Cluster. Only restore
        // F&Y for our own still-current explicit action; a user navigation cancels it.
        if(page.selectedIndex===0){page.selectedIndex=1;renderPage();}
      }else if(!familyMessage.startsWith('Укажите'))familyMessage='Нет загруженных данных '+k+'. Выберите источник/период; старый график не используется для этого семейства.';
    }catch{if(ticket===pickEpoch)familyMessage='Не удалось открыть '+k+'. Данные другого семейства не использованы.';}
    finally{if(ticket===pickEpoch){pickLoading=false;model=null;if(page.selectedIndex===1)render();}}
  }
  function bindFamily(){
    const join=rollCheck(),matching=matches25(),valid=!!wantedCode&&seriesFamily(wantedCode)===wantedFamily;
    E('fy25Family').disabled=pickLoading;E('fy25Family').onchange=e=>selectFamily(e.target.value);
    E('fy25Series').disabled=pickLoading;E('fy25Series').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();openSelected();}};
    E('fy25Series').oninput=e=>{const c=seriesCode(e.target.value),ok=!!c&&seriesFamily(c)===wantedFamily,changed=c!==wantedCode;
      E('fy25Open').disabled=!ok||pickLoading||blockedReplay();E('fy25Open').textContent=changed?'Открыть серию':'Обновить серию';E('fy25Connect').disabled=!ok||typeof connection!=='function'||blockedReplay();
      for(const id of ['fy3Controls','fy3Wrap','fy3Table']){const el=E(id);if(el&&changed)el.hidden=true;}
      if(changed){E('roll').disabled=true;E('fy25Futoi').disabled=true;E('fy25Current').disabled=!seriesFamily(contract);E('fy25FamilyStatus').textContent='Код изменён. Нажмите «Открыть серию»; старые значения скрыты.';}else if(E('fy3Wrap')?.hidden){render();E('fy25Series')?.focus();}
    };
    E('fy25Open').disabled=!valid||pickLoading||blockedReplay();
    E('fy25Open').onclick=openSelected;
    E('fy25Connect').disabled=!valid||pickLoading||typeof connection!=='function'||blockedReplay();
    E('fy25Connect').onclick=()=>{if(blockedReplay())return;const k=seriesCode(E('fy25Series').value);if(!k||seriesFamily(k)!==wantedFamily)return;if(wantedCode!==k){clearRoll();cursor=null;selected=null;shelf='';tp=0;}wantedCode=k;save();model=null;render();connection(k);};
    E('fy25Current').disabled=!seriesFamily(contract)||pickLoading||matching;E('fy25Current').onclick=syncChart;
    E('fy25Futoi').disabled=!matching||!four.has(wantedCode)||!globalThis.siFyDualUIV23?.open||blockedReplay();
    E('fy25Futoi').title=E('fy25Futoi').disabled?'Локальный слой FUTOI доступен только подтверждённым четырём источникам. Для других серий загрузите точный контракт через AlgoPack.':'Независимые снимки FUTOI текущей серии';
    E('fy25Futoi').onclick=()=>{if(!blockedReplay())globalThis.siFyDualUIV23?.open?.();};
    E('roll').disabled=busy||!join.ok||blockedReplay();E('roll').onchange=joinRoll;
    E('roll').parentElement.title=join.reason;
  }

  // Small scoped table renderer: distinguish a missing observation from a genuine zero.
  function fyTable(cols,rows,opts={}) {
    return '<div class="scroll"><table><thead><tr>'+cols.map(t=>'<th>'+escapeHtml(t)+'</th>').join('')+
      '</tr></thead><tbody>'+rows.map((r,j)=>'<tr>'+r.map((v,i)=>{
        const missing=v==null,formatter=opts.format?.(j,i)??(i?F:String);
        const title=missing?' title="'+escapeHtml(opts.reason?.(j,i)||'Нет значения или подходящей базы')+'"':'';
        return '<td'+title+'>'+escapeHtml(missing?'—':formatter(v))+'</td>';
      }).join('')+'</tr>').join('')+'</tbody></table></div>';
  }
  const css=document.createElement('style');css.textContent=`
    #fy25Families{flex-wrap:wrap;gap:7px}#fy25Families label{display:flex;align-items:center;gap:4px}#fy25Series{width:7.5rem}#fy25RollStatus{font-size:12px;color:#c3d6e9;white-space:normal;overflow-wrap:anywhere}#fy25FamilyStatus{overflow-wrap:anywhere}
    #fy3Wrap{display:grid;grid-template-columns:minmax(0,1fr);align-items:start}
    #fy3Wrap.fy3Open{grid-template-columns:minmax(0,1fr) minmax(280px,345px)}
    #fy3Side{background:#1b2230;border-left:1px solid #364059;min-width:0;position:sticky;top:0;max-height:calc(100dvh - 100px);overflow:auto}
    #fy3Side h3,#fy3Side h4{margin:8px 10px}#fy3Side .scroll{max-height:none;overflow:auto}
    #fy3Side table{font-size:12px}#fy3Side td,#fy3Side th{padding:5px 8px}#fy3Side .band{justify-content:space-between}
    #fy3Side .fy3Jump{color:#8cbfff;padding:3px 8px;width:100%;margin-bottom:3px;text-align:left;justify-content:space-between;height:auto;min-height:31px}
    #fy3Side .fy3List{padding:6px 9px}.fy3Lead{font-variant-numeric:tabular-nums}.fy3Lead strong{display:inline}
    #fy3Controls label{font-size:13px}.fy3Flags{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:12px;padding:3px 12px;color:#c2ccdf}
    .fy3Flags label{display:flex;align-items:center;gap:3px}.fy3Flags input{width:15px;height:15px}
    #fy3ChartList{min-width:0}.fy3Pane{min-height:70px;position:relative;border-bottom:1px solid #333d52;background:#141a26}
    .fy3Pane canvas{height:calc(100% - 6px);touch-action:pan-y}.fy3Key{position:absolute;top:4px;left:8px;pointer-events:none;background:#151c28df;padding:1px 5px;color:#c5d2e8;font-size:12px}
    .fy3Size{position:absolute;inset:auto 0 0;height:7px;cursor:ns-resize;touch-action:none;border-bottom:1px solid #324157;outline-offset:-1px}
    .fy3Size::after{content:'';position:absolute;left:50%;width:30px;top:3px;border-top:2px solid #64748e}.fy3Size:focus,.fy3Size:hover{background:#354359}
    #fy3Clock{margin-left:auto;font-variant-numeric:tabular-nums;color:#c3d6ef}.fy3TabNav{margin:0 0 6px}.fy3TabNav button[aria-pressed=true]{color:#8be3d3;border-color:#339b8d}
    #fy3Table .scroll{max-height:50dvh}.fy3Group{margin:8px 0;padding:6px;border:1px solid #364059;display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:4px}#fy3Criteria{padding:5px 8px;font-size:12px;color:#aab8cf}
    @media(max-width:800px){#fy3Wrap.fy3Open{grid-template-columns:minmax(0,1fr)}#fy3Side{grid-row:1;position:relative;border-left:0;border-bottom:1px solid #42506b;max-height:48dvh}
      #fy3Clock{margin-left:0}#fy3Controls,#fy3Controls label{font-size:12px}.fy3Flags{padding:3px 7px}}
  `;document.head.append(css);
  function fresh() {
    ensureChoice();
    const a=bars[0]?.key?.split('/')[0]||id('start')?.value||'',z=bars.at(-1)?.t?.slice(0,10)||id('end')?.value||'';
    const match=matches25()&&!blockedReplay(),choice=wantedCode;
    if(model && model.src===raw && model.barRef===bars && model.pr===previous && model.frame===tf&&model.match===match&&model.choice===choice)return;
    const native=match&&online?nativeRows(contract,raw,globalThis.siFutoiContextV11?.chartObservations?.(contract,raw,'moex')||[],Date.now(),globalThis.siGtcDataV12?.nativePriceObservation||(()=>null)):null;
    const actual=native?.rows||raw;
    const cur=match?actual.filter(r=>r[0].slice(0,10)>=a&&r[0].slice(0,10)<=z):[];
    const plan=match&&previous?.ok&&previous.boundary===cur[0]?.[0]?previous:null,prior=plan?.before||[];
    const rows=[...prior,...cur],sample=cur.length?rollSamples(plan,actual,cur,tf,aggregate,native?.meta??null).map(b=>({...b,series:b.series||choice})): [];
    model={src:raw,actual,native,barRef:bars,pr:previous,frame:tf,match,choice,rows,prior,priorSource:plan?.previous||[],cur,sample,anchor:cur.find(hasSnapshot)?.[0],adjusted:prior.length,split:cur[0]?.[0],plan};
  }
  const stepCount=()=>Math.min(model.sample.length,chartSize);
  const maxStart=()=>Math.max(0,model.sample.length-chartSize);
  const currentView=()=>page.selectedIndex===1&&!!E('fy3ChartList');
  function repaintSoon(){if(paintPending)return;paintPending=true;requestAnimationFrame(()=>{paintPending=false;if(currentView())paint()})}
  function val(b,i){return i<0?(b.plot?.p??b.p):i<8?((cumulative?b.cum:b.d)[i]):i<10?b.a[i-6]:b.avd[i-8];}
  function paint(){
    if(!currentView()||!model)return;
    const shown=model.sample.slice(firstBar,firstBar+chartSize),j=clamp(cursor??shown.length-1,0,shown.length-1),active=shown[j];if(!active)return;
    E('fy3Clock').textContent=active.t+' МСК';
    for(const {canvas,k,i} of chartsFY){
      const w=canvas.clientWidth,h=canvas.clientHeight;if(!w||!h)continue;
      const r=Math.min(devicePixelRatio||1,3),cw=Math.round(w*r),ch=Math.round(h*r);
      if(canvas.width!==cw)canvas.width=cw;if(canvas.height!==ch)canvas.height=ch;
      const g=canvas.getContext('2d');g.setTransform(r,0,0,r,0,0);g.clearRect(0,0,w,h);
      const values=shown.map(b=>val(b,i)),available=values.filter(known),curve=i===8||i===9||(cumulative&&i>=0&&i<8);
      k.textContent=(i<0?(active.series||contract)+' · Цена'+(active.visualShift!==undefined?' (визуально '+S(active.visualShift)+', исходная '+F(active.p)+')':''):names[i])+'   '+(i<0||i===8||i===9?F:S)(values[j]);
      if(!available.length){g.fillStyle='#98a6bf';g.fillText('Нет данных FUTOI в видимом интервале',10,h/2+6);continue;}
      let low=i<0?Math.min(...shown.map(b=>b.plot?.l??b.l)):Math.min(...available),high=i<0?Math.max(...shown.map(b=>b.plot?.h??b.h)):Math.max(...available);
      if(i>=0&&!curve){low=Math.min(0,low);high=Math.max(0,high);}
      if(high===low){high+=1;low-=1;}
      const width=Math.max(1,w-68),dx=width/shown.length,y=v=>h-12-(h-38)*(v-low)/(high-low),x=v=>(v+.5)*dx;
      g.font='11px Arial';g.fillStyle='#99abc6';g.fillText(F(high),width+4,27);g.fillText(F(low),width+4,h-6);
      g.fillStyle='#273044';for(let n=0;n<width;n+=100)g.fillRect(n,0,1,h);
      if(i>=0&&!curve)g.fillRect(0,y(0),width,1);
      for(let n=0;n<shown.length;n++){
        const v=values[n],b=shown[n],cx=x(n);if(!known(v))continue;
        if(i<0){const q=b.plot||b,c=q.p>=q.o?up:down;g.fillStyle=c;g.fillRect(cx,y(q.h),1,Math.max(1,y(q.l)-y(q.h)));g.fillRect(cx-dx*.32,Math.min(y(q.o),y(q.p)),Math.max(1,dx*.64),Math.max(1,Math.abs(y(q.p)-y(q.o))));
          const marker=hitMap.get(firstBar+n);if(marker){g.fillStyle=sigColors[marker.i];g.beginPath();g.arc(cx,Math.max(22,y(q.h)-4),3.1,0,7);g.fill();}if(b.seam){g.fillStyle='#ffcb74';g.fillRect(cx-dx*.5,0,1,h);}
        }else if(curve){
          const c=i%2?'#ee8897':'#4cc7b1';g.fillStyle=c;g.fillRect(cx-1,y(v)-1,2,2);
          if(n&&known(values[n-1])&&!b.seam&&shown[n-1].t.slice(0,10)===b.t.slice(0,10)&&timeMs(b.t)-timeMs(shown[n-1].t)<=tf*60000){
            g.strokeStyle=c;g.beginPath();g.moveTo(x(n-1),y(values[n-1]));g.lineTo(cx,y(v));g.stroke();}
        }else{g.fillStyle=v<0?down:up;g.fillRect(cx-dx*.36,Math.min(y(v),y(0)),Math.max(1,dx*.72),Math.max(1,Math.abs(y(v)-y(0))));}
      }
      if(cursor!=null){g.fillStyle='#9dafce90';g.fillRect(x(j),0,1,h);}
    }
  }
  function resizePane(grip,el,ix){
    const set=n=>{heights[ix]=clamp(Math.round(n),70,480);el.style.height=heights[ix]+'px';grip.setAttribute('aria-valuenow',heights[ix]);repaintSoon();};
    let drag=null;grip.onpointerdown=e=>{drag=[e.clientY,el.offsetHeight];grip.setPointerCapture(e.pointerId);e.preventDefault()};
    grip.onpointermove=e=>{if(drag)set(drag[1]+e.clientY-drag[0]);};
    grip.onlostpointercapture=()=>{if(drag){drag=null;save();}};
    grip.onkeydown=e=>{const shift={ArrowUp:-12,ArrowDown:12}[e.key];if(shift){e.preventDefault();set(heights[ix]+shift);save();}};
  }
  function rollCheck(){
    if(!matches25())return {ok:false,reason:'Откройте точную серию выбранного семейства.'};
    const s=feed25()?.getState?.(),demo=globalThis.siReleaseMarkerDemo?.active?.()===true||/демо|demo|учебн/i.test(String(s?.label||''));
    return availableRoll({ticker:contract,current:raw,visible:bars,catalogue:typeof catalog!=='undefined'?catalog:[],live:online,demo,source:s?.kind||'archive'});
  }
  async function joinRoll(){
    if(rolling){clearRoll();fresh();firstBar=maxStart();render();return;}
    const info=rollCheck();if(!info.ok||blockedReplay())return;
    const key=++joinKey,k=contract,b=bars,r=raw;busy=true;rollMessage='Читаем только подтверждённый архив '+info.prior+'…';render();
    try{
      const response=await fetch('data/'+encodeURIComponent(info.prior)+'.bin',{credentials:'same-origin',mode:'same-origin',redirect:'error'});if(!response.ok||!response.body)throw Error();
      const p=await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).json();
      if(key!==joinKey||k!==contract||b!==bars||r!==raw||!matches25()||page.selectedIndex!==1||blockedReplay())return;
      if(info.count!==null&&p?.length!==info.count){rollMessage='Число строк предыдущего архива не соответствует каталогу. Склейка не выполнена.';return;}
      const plan=planRoll(k,info.prior,p,raw);
      if(!plan.ok){rollMessage=plan.reason;return;}
      previous=plan;rolling=true;rollMessage='Одна смежная пара '+plan.prior+' → '+plan.code+' · совместное закрытие '+plan.boundary+' МСК · сдвиг отображения '+S(plan.shift)+'. Исходный OHLC, объём, ОИ/FUTOI и CSV не изменены.';
      model=null;fresh();firstBar=maxStart();
    }catch{if(key===joinKey&&currentView())rollMessage='Не удалось прочитать предыдущую серию. История не реконструирована.';}
    finally{if(key===joinKey){busy=false;if(currentView())render();}}
  }
  function showSide(s){shelf=shelf===s?'':s;selected=null;render();}
  function dataShelf(){
    const asOf=selected??model.rows.at(-1)?.[0];if(!asOf)return '<p>Нет наблюдений.</p>';
    // Joining contract prices must not change the base for the current contract's dates.
    const beforeRoll=model.adjusted&&asOf<model.split;
    const {last,previous:p,previousDay}=snapshotContext(beforeRoll?model.priorSource:model.actual,beforeRoll?model.prior:model.cur,asOf);
    if(!last)return '<p>К '+escapeHtml(asOf)+' подтверждённых снимков FUTOI нет.</p>';
    const c=compareSnapshots(last,p),{now,base}=c;
    const titles=['Кол-во позиций','Оперативно к пред. закрытию','Кол-во лиц','Изм. лиц','Средний контракт/счёт','Изм. средней позиции/лицо'];
    const rows=c.matrix.map((v,i)=>[titles[i],...v]);
    const checkRows=[['Σ Лонги',now.long,base.long,c.longDelta],['Σ Шорты',now.short,base.short,c.shortDelta],
      ['Баланс (Л − Ш)',now.balance,base.balance,minus(now.balance,base.balance)],
      ['Чистый ΔОИ (одна сторона)',null,null,c.netOi]];
    const proof=model.native?.meta.get(last[0]);
    return '<p class="fy3Lead"><strong>'+escapeHtml(last[0])+'</strong> МСК · '+(selected?'снимок к выбранному бару':'последний сопоставленный снимок FUTOI')+'</p>'+
      (proof?'<p>Пакет MOEX '+escapeHtml(proof.family)+' · SYSTIME '+escapeHtml(proof.publishedAt)+' · sess_id '+proof.session+' · SEQNUM '+proof.seq+' · торговая дата '+escapeHtml(proof.tradeSessionDate||'не указана')+'. Ретроспективное наблюдение.</p>':'<p>Локальный источник: время публикации и торговая сессия не подтверждены этим окном; данные ретроспективны.</p>')+
      (last[0]!==asOf?'<p>На '+escapeHtml(asOf)+' снимка нет. Ниже последний доступный, не текущие значения.</p>':'')+
      '<p>База «пред. закрытие»: '+(p?escapeHtml(p[0])+' МСК, последний согласованный (Σ Л = Σ Ш) снимок предыдущей загруженной даты.':previousDay?'нет согласованного снимка за '+escapeHtml(previousDay)+'.':'предыдущая дата не загружена.')+'</p>'+
      fyTable(['Показатель','Ф.Лонг','Ф.Шорт','Ю.Лонг','Ю.Шорт'],rows,{format:(j,i)=>i?([1,3,5].includes(j)?S:F):String})+
      '<h4>Контроль баланса</h4><p>Оперативный наблюдаемый снимок: '+escapeHtml(last[0])+' · '+(now.agreed?'Σ Л = Σ Ш':now.balance==null?'нет полных данных':'расхождение сторон')+'</p>'+
      fyTable(['Позиции','Снимок','База','Δ к базе'],checkRows,{format:(j,i)=>i===0?String:i===3||j===2?S:F})+
      '<p>Чистый ΔОИ показан только если обе стороны сбалансированы и их изменения равны. Четыре колонки позиционных данных — ФИЗ/ЮР FUTOI; число лиц по ним нельзя складывать в общее число уникальных лиц. Позиции относятся к семейству, не к цене сделки. Снимки сопоставлены с барами по времени; календарная дата МСК не доказывает торговую сессию или официальный клиринг, а время публикации может отличаться.</p>'+
      (selected?bu('fy3Latest','К последнему снимку'):'');
  }
  function renderSide(){
    const aside=E('fy3Side');aside.hidden=!shelf;E('fy3Wrap').classList.toggle('fy3Open',!!shelf);
    if(!shelf){aside.innerHTML='';return;}
    aside.innerHTML='<div class="band"><b>'+(shelf==='signals'?'Сигналы · '+hits.length:'Данные FUTOI')+'</b>'+bu('fy3Close','Закрыть ×')+'</div>'+
      (shelf==='signals'?'<h4>Ликвидные бары · оценка</h4><p>Для каждого бара сравниваем положительные изменения М5 встречных позиций. Среди включённых фильтров выбирается пара с наибольшим меньшим приростом (при равенстве первая); совпадение = меньший / больший × 100%. До 5% баров, максимум 100. Это наша прозрачная оценка FUTOI, а не сделки, не установленные контрагенты и не методика другого сервиса.</p><div class="fy3List">'+
        (hits.length?hits.map((v,n)=>'<button type="button" class="fy3Jump" data-j="'+v.j+'"><span>'+escapeHtml(model.sample[v.j].t)+'</span><span style="color:'+sigColors[v.i]+'">'+sigs[v.i]+'<br>'+(v.i===2?'Ю.Лонг: ':'Физик: ')+S(v.values[0])+' · '+(v.i===2?'Ю.Шорт: ':'Юрик: ')+S(v.values[1])+' · '+F(v.match)+'%</span></button>').join(''):'Нет сигналов с этими фильтрами.')+'</div>':dataShelf());
    E('fy3Close').onclick=()=>showSide(shelf);
    aside.querySelectorAll('.fy3Jump').forEach(button=>button.onclick=()=>{
      const j=+button.dataset.j;firstBar=clamp(j-Math.floor(stepCount()/2),0,maxStart());cursor=j-firstBar;selected=model.sample[j].t;
      E('panRange').value=firstBar;shelf='data';renderSide();repaintSoon();});
    if(E('fy3Latest'))E('fy3Latest').onclick=()=>{selected=null;renderSide();};
  }
  function tableData() {
    const compact=['Ф.Лонг','Ф.Шорт','Ю.Лонг','Ю.Шорт'];
    if(tableMode===0)return {hdr:['Время МСК','Серия','O','H','L','C','Объём','Δ объёма','ОИ серии',...compact.map(x=>'Δ М5 '+x)],vals:b=>[b.t,b.series,b.o,b.h,b.l,b.p,b.v,b.delta,b.oi,...b.d.slice(0,4)]};
    if(tableMode===1)return {hdr:['Время МСК','Серия',...compact.map(x=>x+' контр.'),...compact.map(x=>'Δ от базы '+x),'Нетто Ф','Нетто Ю'],vals:b=>[b.t,b.series,...b.f.slice(0,4),...b.cum.slice(0,4),minus(b.f[0],b.f[1]),minus(b.f[2],b.f[3])]};
    return {hdr:['Время МСК','Серия',...compact.map(x=>x+' счетов'),...compact.map(x=>'Δ М5 '+x),...compact.map(x=>x+' контр./счёт')],vals:b=>[b.t,b.series,...b.f.slice(4),...b.d.slice(4),...b.a]};
  }
  function dataTable(){
    const zone=E('fy3Table');if(!zone)return;const {hdr,vals}=tableData(),n=model.sample.length,size=60,count=Math.max(1,Math.ceil(n/size));tp=clamp(tp,0,count-1);
    const arr=model.sample.slice(Math.max(0,n-(tp+1)*size),n-tp*size).reverse().map(vals);
    zone.innerHTML='<div class="band fy3TabNav">'+labelsFY.map((s,i)=>'<button id="fy3Tab'+i+'" aria-pressed="'+(i===tableMode)+'">'+s+'</button>').join('')+bu('fy3Back','← Новее')+'<span>'+(tp+1)+' / '+count+'</span>'+bu('fy3Next','Старее →')+bu('fy3Csv','CSV: все строки')+'</div>'+
      '<p>'+(tableMode===0?'Исходные, несклеенные OHLC и объём точной серии за выбранный ТФ; изменение позиций семейства за последние 5 минут бара.':tableMode===1?'Остатки и их разность с первым доступным снимком в периоде: '+(model.anchor||'—')+'.':'Число счетов, его изменение за 5 минут и контракты на счёт. Счета по сторонам не суммируются как уникальные участники.')+'</p>'+fyTable(hdr,arr,{format:(j,i)=>i<2?String:/^Δ/.test(hdr[i])?S:F,
        reason:(j,i)=>i>0&&((tableMode===0&&i>=9)||(tableMode!==0))&&!model.sample[n-tp*size-1-j]?.f.some(known)?'Нет снимка на это время':'Нет значения или подходящей базы'});
    labelsFY.forEach((s,i)=>E('fy3Tab'+i).onclick=()=>{tableMode=i;tp=0;dataTable();});
    E('fy3Back').disabled=!tp;E('fy3Next').disabled=tp===count-1;
    E('fy3Back').onclick=()=>{tp--;dataTable()};E('fy3Next').onclick=()=>{tp++;dataTable()};
    E('fy3Csv').onclick=()=>{
      const demo=globalThis.siReleaseMarkerDemo?.active?.()===true||/демо|demo|учебн/i.test(String(feed25()?.getState?.()?.label||''));
      const quality=model.native?.meta??null;
      downloadCSV([[...hdr,...fyCsvQualityFields],...model.sample.map(b=>[...vals(b),...csvProvenance(b,quality,demo)])],contract+'-FY-'+['bars','cumulative','accounts'][tableMode]);
    };
  }
  function settings(){
    const groups=[['Открытый интерес',0,4],['Счета',4,8],['Средний контракт/счёт',8,10],['Изм. средней позиции/лицо',10,12]];
    dialog('Панели F&Y',groups.map(([label,from,to])=>'<fieldset class="fy3Group"><legend>'+label+'</legend>'+
      names.slice(from,to).map((_,j)=>{const i=from+j;return check('fy3Pick'+i,sides[i<8?i%4:2+i%2],show[i])}).join('')+'</fieldset>').join('')+
      '<p>Потяните нижнюю границу индивидуального окна или выберите её и нажимайте ↑ / ↓.</p>');
    show.forEach((_,i)=>E('fy3Pick'+i).onchange=e=>{show[i]=e.target.checked;save();render();});
  }
  let tableOpen=false;
  function render(){
    fresh();if(!model?.sample.length){workspace.innerHTML=familyControls()+'<section id="fy25Empty"><p>Нет загруженных свечей и наблюдений FUTOI для выбранной точной серии. Другой контракт/семейство не используется.</p></section>';bindFamily();return;}
    firstBar=clamp(firstBar,0,maxStart());hits=detections(model.sample,signalTypes);hitMap=new Map(hits.map(v=>[v.j,v]));
    workspace.innerHTML=familyControls()+'<div class="band" id="fy3Controls"><b>'+escapeHtml(contract)+' · F&Y</b>'+bu('sigs','Сигналы')+bu('dataView','Данные')+bu('fy3ShowTab','Таблица')+bu('panels','Панели ▾')+check('cum','Накопительно',cumulative)+'<span id="fy3Clock"></span></div>'+
      '<div class="fy3Flags"><span>Метки:</span>'+sigs.map((s,i)=>check('fy3Flag'+i,s,signalTypes[i])).join('')+'</div>'+
      '<div class="band"><label>Окно '+bu('fy3Wider','−')+bu('fy3Narrow','+')+'</label><input id="panRange" aria-label="Начало видимого участка" type="range" min="0" max="'+maxStart()+'" value="'+firstBar+'">'+bu('fy3End','К последним')+'<span id="fy3Window"></span></div>'+
      '<p class="small">'+(cumulative?'Накопительно: изменение от первого доступного снимка ('+(model.anchor||'—')+').':'Столбцы: изменение между соседними снимками М5. На крупном ТФ показаны последние 5 минут бара.')+
      ' Нажмите на свечу для снимка.'+(model.adjusted?' Начало текущей серии: '+model.split+'. Только отображаемая цена предыдущей серии сдвинута по общему закрытию; таблица/CSV содержат исходный OHLC.':'')+'</p>'+
      '<section id="fy3Table" '+(tableOpen?'':'hidden')+'></section><div id="fy3Wrap"><div id="fy3ChartList"></div><section id="fy3Side"></section></div>';
    E('fy3Window').textContent=stepCount()+' баров';E('sigs').onclick=()=>showSide('signals');E('dataView').onclick=()=>showSide('data');E('panels').onclick=settings;
    E('cum').parentElement.title='Переключить все окна ОИ и счетов между 5-минутными барами со знаком и накопительным итогом от первой доступной точки текущего диапазона.';
    E('cum').onchange=e=>{cumulative=e.target.checked;save();render()};
    E('fy3ShowTab').setAttribute('aria-expanded',tableOpen);E('fy3ShowTab').onclick=()=>{tableOpen=!tableOpen;E('fy3Table').hidden=!tableOpen;E('fy3ShowTab').setAttribute('aria-expanded',tableOpen);if(tableOpen)dataTable();};
    bindFamily();
    sigs.forEach((s,i)=>E('fy3Flag'+i).onchange=e=>{signalTypes[i]=e.target.checked;save();render();});
    E('panRange').oninput=e=>{firstBar=+e.target.value;cursor=null;repaintSoon();};E('fy3End').onclick=()=>{firstBar=maxStart();cursor=null;E('panRange').value=firstBar;repaintSoon();};
    const zoom=factor=>{const end=firstBar+stepCount();chartSize=clamp(Math.round(chartSize*factor),24,480);firstBar=clamp(end-chartSize,0,maxStart());cursor=null;save();render();};
    E('fy3Wider').onclick=()=>zoom(1.4);E('fy3Narrow').onclick=()=>zoom(1/1.4);
    chartsFY=[];
    for(const i of [-1,...show.map((on,j)=>on?j:-1).filter(j=>j>=0)]){
      const el=document.createElement('div');el.className='fy3Pane';el.style.height=heights[i+1]+'px';
      const label=i<0?'Цена':names[i];
      el.innerHTML='<canvas aria-label="'+label+'"></canvas><div class="fy3Key"></div><div class="fy3Size" role="separator" aria-orientation="horizontal" aria-label="Изменить высоту окна '+label+'" aria-valuemin="70" aria-valuemax="480" aria-valuenow="'+heights[i+1]+'" tabindex="0"></div>';
      E('fy3ChartList').append(el);const [canvas,k,grip]=el.children;
      const index=e=>clamp(Math.floor(e.offsetX/Math.max(1,canvas.clientWidth-68)*stepCount()),0,stepCount()-1);
      canvas.onpointermove=e=>{cursor=index(e);repaintSoon()};canvas.onpointerleave=()=>{cursor=null;repaintSoon()};
      canvas.onclick=e=>{cursor=index(e);selected=model.sample[firstBar+cursor].t;shelf='data';renderSide();repaintSoon();};
      resizePane(grip,el,i+1);chartsFY.push({canvas,k,i});
    }
    if(tableOpen)dataTable();renderSide();paint();
  }
  panes=function(reset=false){
    if(page.selectedIndex!==1)return oldPanes(reset);
    if(reset){clearRoll();cursor=null;selected=null;tp=0;fresh();firstBar=maxStart();}
    render();
  };
  openData=function(signals=false){if(page.selectedIndex!==1)return oldOpenData(signals);shelf=signals?'signals':'data';selected=null;render();};
  page.addEventListener('change',()=>{if(page.selectedIndex!==1){++pickEpoch;pickLoading=false;}});
  window.addEventListener('resize',repaintSoon);
})();
