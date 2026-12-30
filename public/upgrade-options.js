/* Independent options overlay for the Si Cluster terminal; all computations use a selected snapshot. */
'use strict';
(() => {
  const day = /^\d{4}-\d{2}-\d{2}$/;
  const dateOK = s => day.test(s) && Number.isFinite(Date.parse(s+'T00:00:00Z')) && new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
  function stampMS(s) {
    const m=/^(\d{4}-\d\d-\d\d)[ T]([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(String(s));
    return m && dateOK(m[1]) ? Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]||'00'}+03:00`) : NaN;
  }
  const closeMS=s=>stampMS(s+' 18:45:00'); // Explicit modelling convention, not a calendar feed.
  const n=v=>v==null||v===''||!Number.isFinite(+v)?null:+v;
  const labels={weekly:'Недельная',monthly:'Месячная',quarterly:'Квартальная',unknown:'Тип не указан'};
  function cadence(row) {
    let t=String(row.seriesType||'').trim().toLowerCase();
    const explicit={w:'weekly',weekly:'weekly','недельная':'weekly',m:'monthly',monthly:'monthly','месячная':'monthly',q:'quarterly',quarterly:'quarterly','квартальная':'quarterly'};
    if(Object.hasOwn(explicit,t))return explicit[t];
    // MOEX short code: base, strike, settlement, expiry month+side, year, optional week A–E.
    let m=/^[A-Z\d]{2}\d+(?:[.,]\d+)?[AB]([A-X])\d([A-E])?$/.exec(String(row.id||'').toUpperCase());
    if(!m)return 'unknown';
    if(m[2])return 'weekly';
    const month=(m[1].charCodeAt(0)-65)%12+1;
    return month%3===0?'quarterly':'monthly';
  }
  const months='FGHJKMNQUVXZ';
  function underlying(s) {
    for (const v of [s.underlyingasset,s.shortname]) {
      let m=/^(Si|CR|RI)([FGHJKMNQUVXZ]\d)(?:$|\s)/i.exec(String(v||''));
      if(m)return (m[1]+m[2]).toUpperCase();
      m=/^(Si|CR|RI)-(\d{1,2})\.(\d{2}|\d{4})(?!\d)/i.exec(String(v||''));
      if(m&&+m[2]>=1&&+m[2]<=12)return m[1].toUpperCase()+months[+m[2]-1]+m[3].slice(-1);
    }
    return null;
  }
  function series(rows,filter='all') {
    let out=new Map();
    for(let r of rows||[]){if(!dateOK(r.date))continue;let type=cadence(r),key=r.date+'|'+type;
      if(filter!=='all'&&type!==filter)continue;
      if(!out.has(key))out.set(key,{key,date:r.date,type,rows:[]});out.get(key).rows.push(r);
    }
    return [...out.values()].sort((a,b)=>a.date.localeCompare(b.date)||a.type.localeCompare(b.type));
  }
  function choose(list,key,time){return key==='auto'?list.find(s=>closeMS(s.date)>time):list.find(s=>s.key===key);}
  function scenario(rows,F,asof,expiry,shockPct){
    const t=(closeMS(expiry)-stampMS(asof))/31536000000,levels=new Map();
    for(const r of rows){let k=n(r.k),oi=n(r.oi),iv=n(r.iv);if(!(k>0))continue;
      let a=levels.get(k)||{k,oi:0,gex:0,hedge:null,missingOI:false,missingG:false};levels.set(k,a);
      if(oi==null||oi<0){a.missingOI=a.missingG=true;continue;}
      a.oi+=oi;
      if(!(t>0&&F>0&&Number.isFinite(F))){a.missingG=true;continue;}
      if(oi===0)continue; // a zero position contributes zero, even without a quoted IV.
      if(!(iv>0)||typeof r.call!=='boolean'){a.missingG=true;continue;}
      let v=iv/100*Math.sqrt(t),d1=Math.log(F/k)/v+v/2;
      let gex=Math.exp(-d1*d1/2)/(Math.sqrt(2*Math.PI)*v)*oi*.01*(r.call?1:-1);
      if(!Number.isFinite(gex)){a.missingG=true;continue;}a.gex+=gex;
    }
    return [...levels.values()].map(a=>{if(a.missingOI)a.oi=null;if(a.missingG)a.gex=null;
      a.hedge=a.gex!=null&&Number.isFinite(shockPct)?-a.gex*shockPct:null;return a;});
  }
  function visibleHedge(row,state){return row.hedge!==null&&Math.abs(row.hedge)>=state.min&&((row.hedge>0&&state.buy)||(row.hedge<0&&state.sell));}
  function fromCSV(input,contract){
    let [h,...lines]=input.replace(/^\ufeff/,'').trim().split(/\r?\n/),sep=h.includes(';')?';':',',names=h.toLowerCase().split(sep).map(s=>s.trim());
    if(!['strike','optiontype','lasttradedate'].every(k=>names.includes(k)))throw Error('Нужны поля STRIKE, OPTIONTYPE и LASTTRADEDATE.');
    let rows=[],at='',spot=null;
    for(const [i,l] of lines.entries()){
      if(!l.trim())continue;let cells=l.split(sep);if(cells.length!==names.length)throw Error('Проверь число полей в строке '+(i+2)+'.');
      let r=Object.fromEntries(names.map((s,j)=>[s,cells[j].trim()]));for(let k of ['strike','openposition','openpositionchange','volatility','theorprice','last','bid','offer','voltoday'])if(r[k])r[k]=r[k].replace(',','.');
      if(r.snapshot_at){if(!Number.isFinite(stampMS(r.snapshot_at)))throw Error('SNAPSHOT_AT: укажи дату и время МСК, ГГГГ-ММ-ДД ЧЧ:ММ:СС.');const t=r.snapshot_at.replace('T',' ').padEnd(19,':00');if(at&&at!==t)throw Error('В одном файле допускается одно время снимка.');at=t;}
      if(r.futures_price){const p=n(r.futures_price.replace(',','.'));if(!(p>0)||spot!=null&&p!==spot)throw Error('В одном файле укажи одну положительную FUTURES_PRICE.');spot=p;}
      if(r.assetcode&&r.assetcode.toUpperCase()!==contract.slice(0,2).toUpperCase()||underlying(r)&&underlying(r)!==contract.toUpperCase())throw Error('Данные другой базовой серии в строке '+(i+2)+'.');
      r.secid||=contract+'-CSV-'+r.lasttradedate+'-'+r.strike+'-'+r.optiontype;r.assetcode=contract.slice(0,2);rows.push(r);
    }return {rows,at,spot};
  }
  const model={stampMS,closeMS,cadence,underlying,series,choose,scenario,visibleHedge,fromCSV,totals,summaryOpt,riskShape};
  if(typeof document==='undefined'){globalThis.siOptionModel=model;return;}
  const oldRows=optionRows,oldBoard=optionView,oldOverlays=overlays,oldAll=allTools;
  optionRows=function(sec,market,base){
    let safe=sec.filter(s=>{const u=underlying(s);return !u||!contract||u===contract.toUpperCase();}),meta=new Map(safe.map(s=>[String(s.secid),s]));
    return oldRows(safe,market,base).filter(r=>dateOK(r.date)&&r.k>0).map(r=>({...r,seriesType:meta.get(r.id)?.series_type||''}));
  };
  const defaults={oi:false,gex:false,buy:false,sell:false,min:200,shock:1,F:null,source:'auto',oiType:'all',gexType:'all',oiKey:'auto',gexKey:'auto'};
  let configs=cache('opt.layers.v3',{});if(!configs||typeof configs!=='object'||Array.isArray(configs))configs={};
  const conf=()=>configs[contract]||(configs[contract]={...defaults});
  const save=()=>{storeLocal('opt.layers.v3',configs);memo=null;draw();};
  const es=x=>escapeHtml(x);
  const fmtShort=x=>x==null?'—':new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2}).format(x);
  const signed=x=>x==null?'—':(x>0?'+':'')+fmtShort(x);
  function choices(arr,v){return arr.map(([k,label])=>`<option value="${es(k)}"${v===k?' selected':''}>${es(label)}</option>`).join('');}
  function select(k,title,arr,v){return `<label>${title}<select id="opx-${k}">${choices(arr,v)}</select></label>`;}
  const dname=s=>s.date+' · '+labels[s.type];
  function available(){return snapshots.filter(s=>s.under===contract&&Array.isArray(s.rows)&&Number.isFinite(stampMS(s.at))).sort((a,b)=>b.at.localeCompare(a.at));}
  function selectSource(a,c,cut){return c.source==='auto'?a.find(s=>stampMS(s.at)<=cut):a.find(s=>s.at===c.source);}
  const chartEnd=()=>stampMS(bars[Math.min(first+span,limit)-1]?.t);
  let memo=null;
  function evaluated(s,c){
    const fp=c.F??n(s.spot),key=[c.oiKey,c.gexKey,c.oiType,c.gexType,fp,c.shock].join(';');if(memo?.s===s&&memo.key===key)return memo;
    const time=stampMS(s.at),oiSet=choose(series(s.rows,c.oiType),c.oiKey,time),gSet=choose(series(s.rows,c.gexType),c.gexKey,time);
    const R=set=>set?scenario(set.rows,fp,s.at,set.date,c.shock):[];
    const os=R(oiSet),gs=oiSet?.key===gSet?.key?os:R(gSet);return memo={s,key,oiSet,gSet,os,gs};
  }
  function visibleLines(a,c){
    let byPrice=new Map();function push(r,txt,col,style,kind,end){let v=byPrice.get(r.k)||[];v.push({txt,col,style,kind,end});byPrice.set(r.k,v);}
    if(c.oi&&a.oiSet)for(let r of a.os.filter(r=>r.oi>0).sort((a,b)=>b.oi-a.oi).slice(0,8))push(r,'ОИ '+short(r.oi),'#f0c77c',[5,4],'oi',a.oiSet.date);
    if(c.gex&&a.gSet)for(let r of a.gs.filter(r=>r.gex!=null&&r.gex!==0).sort((a,b)=>Math.abs(b.gex)-Math.abs(a.gex)).slice(0,8))push(r,'GEX '+signed(r.gex),'#be9eff',[2,4],'gex',a.gSet.date);
    if(a.gSet)for(let r of a.gs.filter(r=>visibleHedge(r,c)).sort((a,b)=>Math.abs(b.hedge)-Math.abs(a.hedge)))push(r,'H'+signed(r.hedge),r.hedge>0?'#62d4ba':'#fa899c',[9,3],'hedge',a.gSet.date);
    return byPrice;
  }
  let lineMemo=null;
  overlays=function(view){oldOverlays(view);const c=conf();if(!view.length||!(c.oi||c.gex||c.buy||c.sell))return;
    const s=selectSource(available(),c,stampMS(view.at(-1).t));if(!s)return;
    const start=view.findIndex(b=>stampMS(b.t)>=stampMS(s.at));if(start<0)return;
    const a=evaluated(s,c),key=[c.oi,c.gex,c.buy,c.sell,c.min].join('|');
    if(lineMemo?.a!==a||lineMemo.key!==key)lineMemo={a,key,ls:visibleLines(a,c)};
    const x0=Math.max(0,px(first+start)),ends=new Map(),placed=[];
    function endX(date){if(!ends.has(date)){let end=view.findLastIndex(b=>stampMS(b.t)<=closeMS(date));ends.set(date,end<start?-1:Math.min(X,px(first+end)+dx/2));}return ends.get(date);}
    for(const [k,items] of lineMemo.ls){const y=py(k);if(y<T+5||y>Y-5)continue;
      let valid=items.filter(a=>endX(a.end)>x0);if(!valid.length)continue;
      for(const [i,item] of valid.entries()){let offset=(i-(valid.length-1)/2)*2;line(x0,y+offset,endX(item.end),y+offset,item.col,.95,item.style);}
      let right=Math.max(...valid.map(a=>endX(a.end)));if(right-x0<48||placed.some(p=>Math.abs(p-y)<15))continue;
      const label=fmt(k)+' · '+valid.map(r=>r.txt).join(' / '),width=Math.min(right-x0-1,Math.ceil(ctx.measureText(label).width+8));
      ctx.save();ctx.beginPath();ctx.rect(x0,y-8,width,16);ctx.clip();box(x0,y-8,width,16,'#192235eb');text(label,x0+3,y,valid.at(-1).col,'left',10);ctx.restore();placed.push(y);
    }
  };
  function goBoard(){D.close();page.selectedIndex=3;renderPage();}
  function panel(){
    const c=conf(),a=available(),cut=chartEnd(),shown=selectSource(a,c,cut),sourceOptions=[['auto','Авто · к правой границе графика'],...a.map(s=>[s.at,s.at+' МСК'])];
    if(c.source!=='auto'&&!a.some(x=>x.at===c.source)){c.source='auto';return panel();}
    let html=select('source','Снимок',sourceOptions,c.source);
    if(!a.length)html+='<p>Нет снимков по этому контракту. Открой доску и загрузи опционные данные MOEX или собственный CSV. Без данных линии не строятся.</p>';
    else if(!shown)html+='<p>К правой границе графика ещё не было сохранённых снимков. Для просмотра параметров выбери конкретный снимок. На более ранних барах он не отображается.</p>';
    const chooser=(prefix,title)=>{let sets=series(shown?.rows,c[prefix+'Type']);if(c[prefix+'Key']!=='auto'&&!sets.some(s=>s.key===c[prefix+'Key']))c[prefix+'Key']='auto';return select(prefix+'Type',title+' · тип',[['all','Все'],...Object.entries(labels)],c[prefix+'Type'])+select(prefix+'Key','Экспирация',[['auto','Авто · ближайшая на дату снимка'],...sets.map(s=>[s.key,dname(s)])],c[prefix+'Key']);};
    html+='<h3>Опционные уровни</h3>'+check('opx-oi','Показать 8 страйков с максимальным ОИ',c.oi)+chooser('oi','Серия уровней')+'<h3>Гамма и хедж</h3>'+chooser('gex','Серия GEX / хеджа')+check('opx-gex','GEX на 1% · 8 крупнейших |GEX|',c.gex)+check('opx-buy','Hedge+ · покупка фьючерса',c.buy)+check('opx-sell','Hedge− · продажа фьючерса',c.sell)+`<label>Мин. |хедж|, фьючерсов<input id="opx-min" type="number" min="0" step="any" value="${es(c.min)}"></label><label>Сдвиг фьючерса, %<input id="opx-shock" type="number" step="any" value="${es(c.shock)}"></label><label>Цена сценария<input id="opx-F" type="number" min="0" step="any" value="${es(c.F??'')}" placeholder="${es(shown?.spot??'Нет цены')}"></label>`+
    '<p class="small">Black-76, ставка 0, конец серии в расчёте 18:45 МСК, 1 опцион = 1 фьючерс. Условные позиции +Call/−Put. GEX = γ × ОИ × знак × 1% цены, в эквиваленте фьючерсов; хедж = −GEX × сдвиг в процентах. Это линейный сценарий, а не наблюдаемые сделки или позиции дилеров. Пропуски не заменяются нулём. Пустая цена берётся из снимка.</p><p id="opx-status" role="status"></p>'+'<p class="small">Тип серии берётся из CSV или из <a href="https://www.moex.com/s205" target="_blank" rel="noreferrer">короткого кода MOEX</a>: недельный суффикс, иначе месячная или квартальная по месяцу исполнения. Неизвестный код остаётся без типа.</p>'+btn('opx-board','Опционная доска и импорт')+actionBtn('opx-chart','На график');
    dialog('Опционные уровни · '+contract,html);
    const describe=()=>{const el=id('opx-status');if(!shown){el.textContent='';return;}
      let e=evaluated(shown,c),count=e.gs.filter(r=>visibleHedge(r,c)).length;
      el.textContent=`Снимок ${shown.at} МСК · ОИ: ${e.oiSet?.date||'нет серии'} · GEX: ${e.gSet?.date||'нет серии'} · ${count} стр. хеджа после фильтра. Линии видны от времени снимка до конца серии и только в диапазоне цен графика.`;};
    for(let k of ['source','oiType','gexType','oiKey','gexKey'])id('opx-'+k).onchange=e=>{c[k]=e.target.value;if(k.endsWith('Type'))c[k.slice(0,-4)+'Key']='auto';save();panel();};
    for(let k of ['oi','gex','buy','sell'])id('opx-'+k).onchange=e=>{c[k]=e.target.checked;save();describe();};
    for(let k of ['min','shock','F'])id('opx-'+k).onchange=e=>{let v=n(e.target.value);if((k==='F'&&v!==null&&v<=0)||(k==='min'&&(v===null||v<0))||(k==='shock'&&v===null)){e.target.value=c[k]??'';return;}c[k]=v;save();describe();};
    id('opx-board').onclick=goBoard;id('opx-chart').onclick=()=>{D.close();page.selectedIndex=0;renderPage();};describe();
  }
  function totals(rows,key,side){let a=rows.filter(r=>side===null||r.call===side),v=a.map(r=>n(r[key]));return a.length&&v.every(x=>x!==null&&x>=0)?v.reduce((p,x)=>p+x,0):null;}
  function summaryOpt(rows,F,at,ex){
    const strikes=[...new Set(rows.map(r=>r.k))].sort((a,b)=>a-b),oi=totals(rows,'oi',null),call=totals(rows,'oi',true),put=totals(rows,'oi',false),vc=totals(rows,'volume',true),vp=totals(rows,'volume',false);
    const atm=F>0&&strikes.length?strikes.reduce((a,b)=>Math.abs(a-F)<=Math.abs(b-F)?a:b):null;
    let pain=null;if(oi>0&&strikes.length){let k=strikes[0],y=0,slope=0,best=Infinity,w=new Map();for(let r of rows){w.set(r.k,(w.get(r.k)||0)+r.oi);if(!r.call){y+=r.oi*(r.k-k);slope-=r.oi;}}
      for(let x of strikes){y+=slope*(x-k);if(y<best){best=y;pain=x;}slope+=w.get(x);k=x;}}
    return [['ОИ, всего',oi],['PCR · ОИ',call>0&&put!==null?put/call:null],['PCR · объём',vc>0&&vp!==null?vp/vc:null],['ATM',atm],['Max Pain',pain],['До эксп., дн.',Number.isFinite(closeMS(ex)-stampMS(at))?Math.max(0,(closeMS(ex)-stampMS(at))/86400000):null]];
  }
  let boardFilter='all',historyOpen=false,hStrike=null;
  function customImport(fileEl){fileEl.onchange=async e=>{try{const f=e.target.files?.[0],k=contract;if(!f)return;
    const {rows,at,spot}=fromCSV(await f.text(),k);if(k!==contract)return;
    let data=optionRows(rows,rows,k.slice(0,2));if(!data.length)throw Error('Нет подходящих опционных строк.');
    const ts=at||new Date(Date.now()+10800000).toISOString().slice(0,19).replace('T',' '),bar=bars.findLast(b=>stampMS(b.t)<=stampMS(ts));
    const snap={under:k,at:ts,spot:spot??bar?.p??null,spotAt:spot!=null?ts:bar?.t||null,rows:data};
    snapshots=[snap,...snapshots.filter(s=>s.under!==k||s.at!==ts)].sort((a,b)=>b.at.localeCompare(a.at)).slice(0,12);storeLocal('options',snapshots);selection=snapshots.filter(s=>s.under===k).indexOf(snap);if(selection<0)throw Error('Снимок старше 12 уже сохранённых.');expiry='';optionView();
  }catch(e){let out=id('optStatus');if(out)out.textContent=e.message;}};}
  function visualHistory(a,selected){
    const traces=a.map(s=>({s,rows:s.rows.filter(r=>r.date===expiry)})).filter(x=>x.rows.length).sort((a,b)=>a.s.at.localeCompare(b.s.at));
    const strikes=[...new Set(traces.flatMap(x=>x.rows.map(r=>r.k)))].sort((a,b)=>a-b);
    if(!strikes.includes(hStrike))hStrike=strikes.reduce((v,k)=>v==null||Math.abs(k-selected.spot)<Math.abs(v-selected.spot)?k:v,null);
    const slot=id('optData');if(!slot)return;
    slot.innerHTML='<div class="band">'+select('hstrike','Страйк',strikes.map(x=>[String(x),fmt(x)]),String(hStrike))+'</div><p>ОИ Call и Put по выбранному страйку и экспирации, только сохранённые снимки. Прочерк означает отсутствие данных.</p><div id="opx-hist"></div>';
    function historyDraw(){const rows=traces.map(({s,rows})=>{let a=rows.filter(r=>r.k===hStrike);return [s.at,totals(a,'oi',true),totals(a,'oi',false)];});const times=rows.map(r=>stampMS(r[0])),max=Math.max(1,...rows.flatMap(r=>r.slice(1).filter(x=>x!=null))),x=i=>36+(times[i]-times[0])*430/(times.at(-1)-times[0]||1),y=v=>110-v/max*90;
      const curves=[1,2].map(j=>{let prev=null;return rows.map((r,i)=>{const v=r[j],color=j===1?'#3ad3be':'#ff8295';if(v==null){prev=null;return '';}let cur=[x(i),y(v)],line=prev?`<line x1="${prev[0]}" y1="${prev[1]}" x2="${cur[0]}" y2="${cur[1]}" stroke="${color}"/>`:'';prev=cur;return line+`<circle cx="${cur[0]}" cy="${cur[1]}" r="3" fill="${color}"><title>${es(r[0])}: ${fmt(v)}</title></circle>`;}).join('');}).join('');
      id('opx-hist').innerHTML=`<svg aria-label="Динамика открытого интереса: Call бирюзовый, Put розовый" role="img" viewBox="0 0 510 121" style="width:min(100%,680px);height:auto;display:block;margin:auto"><path d="M34 14v98h438" stroke="#75849b"/>${curves}</svg>`+table(['Снимок МСК','Call ОИ','Put ОИ'],rows.map(([t,c,p])=>[t,fmt(c),fmt(p)]));}
    id('opx-hstrike').onchange=e=>{hStrike=+e.target.value;historyDraw();};historyDraw();
  }
  // 25-delta IV is interpolated only between observed OTM quotes; sticky-strike gamma flip is a scenario.
  function riskShape(rows,F,at,date){
    const t=(closeMS(date)-stampMS(at))/31536000000,empty={skew:null,flip:null,scan:false};if(!(F>0&&t>0))return empty;
    function cdf(x){const z=Math.abs(x),q=1/(1+.2316419*z),pdf=Math.exp(-.5*z*z)/Math.sqrt(2*Math.PI),p=1-pdf*q*(.31938153+q*(-.356563782+q*(1.781477937+q*(-1.821255978+q*1.330274429))));return x<0?1-p:p;}
    function iv25(side){let points=rows.filter(r=>r.call===side&&r.k>0&&r.iv>0&&(side?r.k>=F:r.k<=F)).map(r=>{let v=r.iv*.01*Math.sqrt(t),d=cdf(Math.log(F/r.k)/v+v/2);return [side?d:1-d,r.iv];}).sort((a,b)=>a[0]-b[0]);
      for(let i=0;i<points.length;i++){let [d,y]=points[i];if(d===.25)return y;if(i&&d>.25&&points[i-1][0]<.25){const [x,v]=points[i-1];return v+(y-v)*(.25-x)/(d-x);}}return null;}
    const c=iv25(true),p=iv25(false),result={skew:c==null||p==null?null:p-c,flip:null,scan:false};
    if(!rows.length||rows.some(r=>n(r.oi)==null||r.oi<0||!(r.k>0)||typeof r.call!=='boolean'||(r.oi>0&&!(r.iv>0))))return result;
    const terms=rows.filter(r=>r.oi>0).map(r=>{const v=r.iv*.01*Math.sqrt(t);return [Math.log(r.k),v,(r.call?1:-1)*r.oi/v];});if(!terms.length)return result;
    const sum=f=>{const l=Math.log(f);return terms.reduce((a,[k,v,weight])=>a+Math.exp(-.5*((l-k)/v+v/2)**2)*weight,0);};
    // Search for sign changes (not minima touching zero); skip underflowed tails and flat-zero books.
    result.scan=true;let last=null;const roots=[];
    for(let i=0;i<=80;i++){const f=F*(.85+.30*i/80),g=sum(f);if(!Number.isFinite(g)||g===0)continue;
      if(last&&Math.sign(last.g)!==Math.sign(g)){let a=last.f,b=f,sign=Math.sign(last.g);for(let j=0;j<30;j++){let mid=(a+b)/2,v=sum(mid);if(v===0){a=b=mid;break;}if(Math.sign(v)===sign)a=mid;else b=mid;}roots.push((a+b)/2);}last={f,g};}
    if(roots.length)result.flip=roots.reduce((a,b)=>Math.abs(a-F)<=Math.abs(b-F)?a:b);return result;
  }
  function smile(rows){
    const clean=rows.filter(r=>r.k>0&&r.iv>0),allK=[...new Set(clean.map(r=>r.k))];if(allK.length<2)return '<p>Для кривой IV недостаточно котировок минимум двух страйков.</p>';
    const kMin=Math.min(...allK),kMax=Math.max(...allK),iv=clean.map(r=>r.iv),min=Math.min(...iv),max=Math.max(...iv);
    const x=k=>46+(k-kMin)*422/(kMax-kMin),y=v=>112-(v-min)*87/(max-min||1);
    const plots=[true,false].map(side=>{const points=clean.filter(r=>r.call===side).sort((a,b)=>a.k-b.k),col=side?'#3ad3be':'#ff8295';return `<polyline points="${points.map(r=>`${x(r.k)},${y(r.iv)}`).join(' ')}" fill="none" stroke="${col}" stroke-width="2"/>`+points.map(r=>`<circle cx="${x(r.k)}" cy="${y(r.iv)}" r="2.6" fill="${col}"><title>${side?'Call':'Put'} · ${fmt(r.k)} · IV ${fmt(r.iv)}%</title></circle>`).join('');}).join('');
    return `<svg role="img" aria-label="Улыбка волатильности: Call бирюзовый, Put розовый" viewBox="0 0 510 139" style="width:min(100%,680px);height:auto;display:block;margin:0 auto"><path d="M42 16v100h430" stroke="#707f97"/>${plots}<g fill="#aebbd3" font-family="Arial" font-size="10" stroke="none"><text x="3" y="26">${fmtShort(max)}%</text><text x="3" y="113">${fmtShort(min)}%</text><text x="45" y="133">${fmt(kMin)}</text><text x="467" y="133" text-anchor="end">${fmt(kMax)}</text></g></svg><p class="small">Страйк → · IV в % · Call бирюзовый, Put розовый. Точки из выбранного снимка, без подстановки IV.</p>`;
  }
  optionView=function(){
    let a=snapshots.filter(s=>s.under===contract),s=a[selection]||a[0];
    if(!s){oldBoard();const file=id('optFile');if(file)customImport(file);if(id('board'))id('board').insertAdjacentHTML('beforeend','<p class="small">Архивный CSV: SNAPSHOT_AT (МСК), FUTURES_PRICE, SERIES_TYPE (W/M/Q) необязательны. Без SNAPSHOT_AT используется время импорта.</p>');return;}
    const allDates=[...new Set(a.flatMap(s=>s.rows.map(r=>r.date)))].filter(dateOK).sort(),dateList=[...new Set(s.rows.map(r=>r.date))].filter(dateOK).sort(),now=stampMS(s.at);
    const chosen=boardFilter==='expired'?allDates.filter(d=>closeMS(d)<=Date.now()):dateList.filter(d=>boardFilter==='all'||closeMS(d)>now);
    if(boardFilter==='expired'&&chosen.length){let d=chosen.includes(expiry)?expiry:chosen.at(-1);if(!dateList.includes(d)){selection=a.findIndex(v=>v.rows.some(r=>r.date===d));expiry=d;return optionView();}expiry=d;}
    if(chosen.length&&!chosen.includes(expiry))expiry=chosen[0];oldBoard();const file=id('optFile');if(file)customImport(file);
    const target=id('optStatus');if(!target)return;
    let seriesEl=id('expiry');seriesEl.innerHTML=choices(chosen.map(d=>[d,d]),expiry);seriesEl.disabled=!chosen.length;seriesEl.onchange=e=>{expiry=e.target.value;optionView();};
    const sorted=a.slice().sort((x,y)=>x.at.localeCompare(y.at)),i=sorted.indexOf(s),days=[...new Set(sorted.map(s=>s.at.slice(0,10)))];
    target.insertAdjacentHTML('beforebegin','<div class="band" id="opx-boardband">'+select('active','Каталог серий',[['all','Все из снимка'],['active','Активные в снимке'],['expired','Исторические из архива']],boardFilter)+btn('opx-prev','← Снимок')+select('date','Дата',days.map(d=>[d,d]),s.at.slice(0,10))+btn('opx-next','Снимок →')+btn('opx-panel','Слои графика')+'</div>');
    function go(x){if(!x)return;selection=a.indexOf(x);if(boardFilter==='expired'&&!x.rows.some(r=>r.date===expiry)){expiry=x.rows.find(r=>closeMS(r.date)<=Date.now())?.date||'';if(!expiry)boardFilter='all';}optionView();}
    id('opx-prev').disabled=i<=0;id('opx-next').disabled=i>=sorted.length-1;
    id('opx-prev').onclick=()=>go(sorted[i-1]);id('opx-next').onclick=()=>go(sorted[i+1]);id('opx-date').onchange=e=>go(sorted.findLast(v=>v.at.startsWith(e.target.value)));
    id('opx-active').onchange=e=>{boardFilter=e.target.value;optionView();};id('opx-panel').onclick=panel;
    if(!chosen.length){id('board').innerHTML='<p>В этом снимке нет серий выбранного типа. Прошедшие экспирации можно посмотреть в ранее сохранённых снимках.</p>';return;}
    const rows=s.rows.filter(r=>r.date===expiry);let stats=summaryOpt(rows,s.spot,s.at,expiry);
    if(id('optCSV'))id('optCSV').onclick=()=>downloadCSV([['SECID','LASTTRADEDATE','STRIKE','OPTIONTYPE','OPENPOSITION','OPENPOSITIONCHANGE','VOLATILITY','THEORPRICE','LAST','BID','OFFER','VOLTODAY','SERIES_TYPE','SNAPSHOT_AT','FUTURES_PRICE','UNDERLYINGASSET'],...rows.map(r=>[String(r.id).replace(/[;\n\r]/g,' ').replace(/^[=+@-]/,"'$&"),r.date,r.k,r.call?'C':'P',r.oi,r.delta,r.iv,r.theory,r.last,r.bid,r.ask,r.volume,cadence(r),s.at,s.spot,contract])],contract+'-options');
    target.insertAdjacentHTML('afterend','<div class="band" id="opx-stat">'+stats.map(([k,x])=>`<span>${k} <b>${fmtShort(x)}</b></span>`).join(' ')+'</div>');
    const top=id('board').querySelector('.band');if(!top)return;
    id('pushOpts').onclick=()=>{let c=conf(),sets=series(rows),set=sets[0];if(!set)return;c.source=s.at;c.oi=true;c.oiKey=set.key;c.oiType='all';optLines=[];save();page.selectedIndex=0;renderPage();notify('Уровни ОИ · '+set.date+' · с '+s.at+' МСК');};
    if(setsCount(rows)>1)id('pushOpts').onclick=panel;
    top.insertAdjacentHTML('beforeend',btn('opx-history','Визуал ист.'));
    for(let i=0;i<6;i++)id('o'+i)?.addEventListener('click',()=>{historyOpen=false;},true);
    id('opx-history').onclick=()=>{historyOpen=true;optionView();};
    if(historyOpen){top.querySelectorAll('button.active').forEach(b=>b.classList.remove('active'));id('opx-history').classList.add('active');visualHistory(a,s);}
    else if(optTab===1){const dates=sorted.filter(x=>x.rows.some(r=>r.date===expiry)),j=dates.indexOf(s);
      top.insertAdjacentHTML('afterend',`<div class="band"><label>Снимок <input type="range" id="opx-range" aria-label="Время снимка" min="0" max="${dates.length-1}" value="${j}" ${dates.length<2?'disabled':''}></label><span>${es(s.at)} МСК</span></div>`);id('opx-range').onchange=e=>go(dates[+e.target.value]);}
    else if(optTab===4){
      id('optData').insertAdjacentHTML('beforeend',smile(rows)+'<div class="band" id="opx-shape"></div><p class="small">Skew 25Δ = IV Put − IV Call (п.п.), интерполяция по дельте только между доступными вне-денежными котировками. Gamma flip: ближайшая смена знака суммарного сценарного GEX по сетке ±15% цены, при неизменных IV по страйкам и ОИ. Не наблюдаемая позиция дилеров.</p>');
      const shape=()=>{let v=riskShape(rows,n(id('spot').value),s.at,expiry);id('opx-shape').textContent='Skew 25Δ: '+(v.skew===null?'нет двух сторон с покрытием 25Δ':signed(v.skew)+' п.п.')+' · Gamma flip: '+(v.flip!==null?fmtShort(v.flip):v.scan?'смены знака на сетке нет':'недостаточно данных');};
      id('calcOpt').addEventListener('click',shape);shape();
    }
    else if(optTab===5)id('optData').insertAdjacentHTML('afterbegin','<p>Крупные заявки и заявки на отдельной свече требуют исходной ленты заявок по опционам. Дневной объём их не заменяет.</p>');
    if(optTab===0&&!historyOpen)id('optData').insertAdjacentHTML('beforeend','<p class="small">PCR = Put / Call. Max Pain: страйк с минимальной суммарной внутренней стоимостью по ОИ (при равенстве показан меньший). ATM: ближайший страйк к цене фьючерса в снимке. Для неполных полей выводится прочерк. Снимки хранятся в этом браузере; у архивного CSV можно задать SNAPSHOT_AT (МСК), FUTURES_PRICE и SERIES_TYPE (W/M/Q).</p>');
  };
  const setsCount=r=>series(r).length;
  allTools=function(){oldAll();const b=id('act10');if(b)b.onclick=panel;};
  const launcher=id('optionsBtn');if(launcher){launcher.textContent='Опц. уровни';launcher.title='Опционные уровни, GEX и хедж';launcher.onclick=panel;}
  (window.siUpgradeActions ||= {}).options=panel;
  document.addEventListener('click',e=>{if(e.target?.id==='clean'){const c=conf();c.oi=c.gex=c.buy=c.sell=false;save();}},true);
})();
