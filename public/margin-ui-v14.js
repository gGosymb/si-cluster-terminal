/* Scenario map controller. All imports are optional read-only analytical modules.
   Never change the native chart/marks/feed, remember a key or read a brokerage account. */
(() => {
  'use strict';
  const allowed=['SiH7','CRH7','CNYRUBF','USDRUBF'], G=globalThis, finite=Number.isFinite;
  const nf=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:6});
  const fmt=n=>finite(n)?nf.format(n):'—', msk=ms=>finite(ms)?new Date(ms+10800000).toISOString().slice(0,23):'';
  const timeMs=v=>{
    if(Number.isSafeInteger(v)&&Math.abs(v)<8.6e15)return v;
    if(typeof v!=='string')return null;
    const m=/^(\d{4}-\d\d-\d\d)[T ]([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(?:\.(\d{1,9}))?)?(Z|[+-]\d\d:\d\d)?$/.exec(v);
    if(!m||m[6]&&m[6]!=='Z'&&(+m[6].slice(1,3)>14||+m[6].slice(4)>59||+m[6].slice(1,3)===14&&+m[6].slice(4)!==0))return null;const day=Date.parse(m[1]+'T00:00:00Z');if(!finite(day)||new Date(day).toISOString().slice(0,10)!==m[1])return null;
    const t=Date.parse(m[1]+'T'+m[2]+':'+m[3]+':'+(m[4]||'00')+'.'+(m[5]||'0').slice(0,3).padEnd(3,'0')+(m[6]||'+03:00'));return finite(t)?t:null;
  };
  const decimal=x=>{
    if(finite(x))return x;
    const s=typeof x==='string'?x.trim().replace(',','.'):'';
    return /^\d+(?:\.\d+)?$/.test(s)&&s.replace(/^0+|[.]/g,'').length<=15&&finite(Number(s))?Number(s):null;
  };
  const positive=x=>{const n=decimal(x);return n>0?n:null;};
  function anchor(ticker,p,t) {
    const price=positive(p),ms=timeMs(t);
    if(!allowed.includes(ticker)||!price||ms===null)return null;
    return Object.freeze({ticker,price,ms,anchorTime:new Date(ms).toISOString()});
  }
  // Manual parameters are not a dated exchange specification or an assertion of notional.
  function manual(ticker,v,allowGeometry=false) {
    const values={};for(const k of ['tickSize','tickValue','baseMargin','longMargin','shortMargin']){
      if(v[k]==null||v[k]==='')continue;values[k]=positive(v[k]);if(values[k]===null)return {error:'Параметр должен быть положительным числом: '+({tickSize:'шаг цены',tickValue:'стоимость шага',baseMargin:'базовое ГО',longMargin:'ГО лонг',shortMargin:'ГО шорт'})[k]+'.'};
    }
    if(!Object.keys(values).length)return {params:null};
    if(!values.tickSize||!values.tickValue||(!allowGeometry&&!(values.baseMargin||(values.longMargin&&values.shortMargin))))return {error:'Для ручных уровней укажите шаг и его стоимость, затем базовое ГО или оба ГО по сторонам.'};
    return {params:{ticker,sourceKind:'manual',source:'Ручной сценарий',currency:'RUB',...values}};
  }
  const timeLabel=ms=>msk(ms).slice(0,19).replace('T',' '), key=t=>typeof t==='string'?t.replace('T',' ').slice(0,16):'';
  const fesc=s=>String(s??'').replace(/[<>"'&]/g,k=>({'<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;','&':'&amp;'})[k]);
  const byTime=(a,b)=>a.ms-b.ms;
  const bound=(x,min,max)=>Math.max(min,Math.min(x,max));
  function windowObservations(rows,chart,a,hours) {
    if(!Array.isArray(rows)||!Array.isArray(chart)||!a)return [];
    const shown=new Set(chart.map(b=>key(b?.t))),end=a.ms+hours*3600000;
    return rows.filter(r=>r?.ticker===a.ticker&&finite(r.closeMs)&&r.closeMs>=a.ms&&r.closeMs<=end&&shown.has(key(r.t)));
  }
  const cohortChoices=Object.freeze([2,3,4,5,6]);
  const capChoices=Object.freeze([1,...cohortChoices]);
  const lossTiers=Object.freeze([['3','3%'],['5','5%'],['10','10%'],['25','25%'],['33','⅓'],['50','50%'],['75','75%'],['100','100%']]);
  // Full-deposit alternatives: independent exposures; never split an OI cohort or add them together.
  const capStyle=Object.freeze({1:['#a8d7a0','1 4'],2:['#dfa0b4','3 5'],3:['#7ebced','8 3'],4:['#ceb2ff','10 4'],5:['#69d3c8','5 3'],6:['#f2cd88','2 3']});
  const capMargin=z=>({'before':'до порога ГО','at':'на пороге ГО','after':'за порогом ГО','entry-infeasible':'вход невозможен по ГО','unknown':'ГО не подтверждено'})[z?.marginState??z?.marginStatus]||'ГО не подтверждено';
  const capWarning=z=>z.entryFeasible===false?' · вход невозможен по ГО':z.entryFeasible===null?' · ГО неизвестно':'';
  const zeroBoundary=z=>z.side==='long'&&z.leverage===1&&z.lossLabel==='100%'&&z.reason==='nonpositive_price';
  const capName=z=>(z.side==='long'?'Лонг':'Шорт')+' −'+z.lossLabel+' · '+fmt(z.leverage)+'×';
  const isLev=x=>x?.levelMode==='leverage';
  const multiplier=n=>finite(n)&&n>0?fmt(n)+'×':'нет данных';
  const levelTag=l=>finite(l.leverage)?multiplier(l.leverage):finite(l.fraction)?fmt(100*l.fraction)+'%':'—';
  const drawable=m=>(m?.levels||[]).filter(l=>!isLev(m)||!l.alreadyReached);
  function maxSummary(m,p){
    if(!isLev(m)||!m.maxLeverage)return '';
    const x=m.maxLeverage,b=m.maxLeverageBasis||{};
    const bits=['Базовый максимум: '+multiplier(x.base)];
    for(const [side,title] of [['long','лонг'],['short','шорт']])if(b[side]==='directional'&&finite(x[side]))bits.push(title+' '+multiplier(x[side]));
    const separate=b.long==='directional'||b.short==='directional';
    if(finite(x.base)&&!separate)bits.push('для обеих сторон по базовому ГО');
    if(separate){if(b.long==='base')bits.push('лонг по базовому ГО');if(b.short==='base')bits.push('шорт по базовому ГО');}
    if(separate&&p?.sourceKind==='manual')bits.push('ручная гипотеза');
    else if(separate&&p?.riskCategory)bits.push('категория '+p.riskCategory);
    return bits.join(' · ');
  }
  function omitNote(m){
    if(!isLev(m))return '';
    const group=new Map(),add=(l,c)=>{if(!finite(l.leverage))return;const key=(l.side==='long'?'Лонг':'Шорт')+' · '+c;if(!group.has(key))group.set(key,[]);group.get(key).push(multiplier(l.leverage));};
    for(const o of m.omitted||[])add(o,({leverage_exceeds_max:'выше максимума',no_side_margin:'нет ГО стороны',nonpositive_price:'цена вне положительной шкалы'})[o.reason]||'нет представимой цены');
    for(const l of m.levels||[])if(l.alreadyReached)add(l,'порог в P₀, без веса');
    return [...group].map(([k,v])=>k+': '+v.join(', ')).join('; ');
  }
  function noLeverageLevels(m){return isLev(m)&&!drawable(m).length&&(m.reason==='no_admissible_levels'||m.ok);}
  function stampNote(p){
    if(!p)return 'Снимка ГО нет';
    if(p.sourceKind==='manual')return 'Ручное ГО: гипотеза, не биржевой снимок';
    const t=timeMs(p.asOf);return p.sourceKind==='archive'?'Архив ГО'+(t!==null?' · публикация '+timeLabel(t)+' МСК':''): 'Снимок ГО'+(t!==null?' · '+timeLabel(t)+' МСК':'');
  }
  const options={};function register(){G.siMarginUiV14=Object.freeze({anchor,timeMs,manual,windowObservations,...options});}
  if(typeof document==='undefined'){register();return;}
  const $=s=>document.querySelector(s), chart=$('#chart');
  if(!chart||$('#si-margin-v14'))return;
  let capTooltip='',oldCanvasTitle='';
  const clearCapTip=()=>{if(capTooltip&&chart.title===capTooltip){if(oldCanvasTitle)chart.title=oldCanvasTitle;else chart.removeAttribute('title');}capTooltip='';};
  chart.addEventListener('pointermove',ev=>{
    if(ev.buttons||ev.pointerType==='touch'||!G.siRiskOverlayV15?.inspectCapital){clearCapTip();return;}
    const r=chart.getBoundingClientRect(),msg=G.siRiskOverlayV15.inspectCapital(ev.clientX-r.left,ev.clientY-r.top);
    if(!msg){clearCapTip();return;}if(msg===capTooltip)return;
    if(!capTooltip)oldCanvasTitle=chart.title;chart.title=capTooltip=msg;
  },{passive:true});
  chart.addEventListener('pointerleave',clearCapTip);chart.addEventListener('pointerdown',clearCapTip,{passive:true});
  const field=(title,name,attr='')=>'<label class="m14-field">'+title+'<input autocomplete="off" data-m14="'+name+'" '+attr+'></label>';
  const checkbox=(name,text,checked=false)=>'<label class="m14-check"><input type="checkbox" data-m14="'+name+'" '+(checked?'checked':'')+'>'+text+'</label>';
  const select=(title,name,values)=>'<label class="m14-field">'+title+'<select data-m14="'+name+'">'+values.map(([k,t])=>'<option value="'+k+'">'+t+'</option>').join('')+'</select></label>';
  const btn=(name,label,cls='')=>'<button type="button" class="'+cls+'" data-m14="'+name+'">'+label+'</button>';
  const d=document.createElement('dialog');d.id='si-margin-v14';d.setAttribute('aria-labelledby','m14-heading');
  d.innerHTML='<header class="m14-head"><div><div class="m14-kicker">GTC / лаборатория риска</div><h2 id="m14-heading">Карта риска</h2><p class="m14-sub">Уровни от вашей цены и изменения ОИ. Порог риска по выбранному плечу, не наблюдаемая ликвидация.</p></div><div class="m14-head-actions"><span class="m14-chip" data-m14="ticker">SECID</span>'+btn('showOnChart','Показать на графике','m15-show')+btn('close','×','m14-close')+'</div></header>'+
   '<div class="m14-columns"><form class="m14-form" novalidate><h3>01 · Якорь сценария</h3>'+
   field('Предполагаемая цена входа P₀','price','inputmode="decimal" placeholder="Цена в котировке"')+field('Момент t₀, МСК','time','type="datetime-local" step="0.001"')+
   '<small class="m14-full m14-note">Выберите P₀ сами по наблюдению открытого интереса. Изменение ОИ не раскрывает, кто вошёл по этой цене и с каким плечом.</small>'+btn('pick','Выбрать точку на графике','m14-full')+
   '<div class="m14-pair m14-full">'+field('Полоса входа ± тиков','band','type="number" min="0" max="1000000" step="1" value="200"')+
   select('Окно после t₀','duration',[[1,'1 час'],[4,'4 часа'],[12,'12 часов'],[24,'24 часа'],[72,'3 суток']])+'</div>'+
   '<div class="m14-full m15-widths" data-m14="widths"><span>Полуширина:</span>'+[200,500,1000].map(n=>'<button type="button" data-m15-width="'+n+'">±'+n+'</button>').join('')+'</div><small class="m14-full m14-note" data-m14="bandHint"></small>'+
   '<h3 class="m14-sep">02 · Модель уровней</h3>'+select('Расчёт от вашей цены','levelMode',[['leverage','По плечам'],['fraction','По процентам ГО (старый)']])+
   '<fieldset class="m16-cohorts m14-full" data-m14="leverageGroup"><legend>Плечи карты ГО / ОИ</legend><div>'+cohortChoices.map(n=>checkbox('leverage'+n,n+'×',true)).join('')+'</div><small>Недопустимые плечи исключаются отдельно для лонга и шорта. Максимум рассчитывается по ГО в момент t₀. Если включить цвет, доли выбранных плеч условно равны: биржевая разбивка позиций по плечам неизвестна.</small></fieldset>'+
   '<fieldset class="m16-cohorts m17-capital-form m14-full"><legend>Убыток от всего депозита</legend>'+checkbox('capitalLoss','Показывать на графике',true)+'<span class="m18-group-title" id="m18-lever-title">Сравнить плечи</span><div role="group" aria-labelledby="m18-lever-title" class="m18-levers">'+capChoices.map(n=>checkbox('capitalLossL'+n,n===1?'1× · без плеча':n+'×',true)).join('')+'</div><span class="m18-group-title" id="m18-loss-title">Потеря от начального депозита</span><div role="group" aria-labelledby="m18-loss-title">'+lossTiers.map(([k,t])=>checkbox('capitalLoss'+k,t,true)).join('')+'</div><small>Одна цена входа P₀. На 1× номинал позиции равен депозиту; на 6× он в шесть раз больше. Убыток всегда считаем от всего одного и того же депозита. Плечи — альтернативы, а не части позиции. ⅓ — ровно треть.</small></fieldset>'+
   '<h3 class="m14-sep">03 · Откуда взять ГО</h3>'+select('Параметры контракта','basis',[['archive','Архив SiH7 · локально'],['manual','Ручная гипотеза'],['public','MOEX ISS · текущее'],['promo','MOEX Promo · текущее']])+
   '<div class="m14-controls" data-m14="manualControls" hidden><div class="m14-pair">'+field('Шаг цены','tickSize','inputmode="decimal"')+field('₽ за шаг','tickValue','inputmode="decimal"')+'</div>'+field('Базовое ГО, ₽','baseMargin','inputmode="decimal"')+
   '<div class="m14-pair">'+field('ГО лонг, ₽','longMargin','inputmode="decimal"')+field('ГО шорт, ₽','shortMargin','inputmode="decimal"')+'</div><label class="m14-check m14-full" data-m14="scaleLabel"><input type="checkbox" data-m14="linearScale">Допустить линейный номинал в ₽ без смещения: цена × ₽ за шаг / шаг</label><small class="m14-note">Ручные параметры фиксированы на всё окно. Не исторические данные биржи.</small></div>'+
   '<div class="m14-controls" data-m14="remoteControls" hidden>'+btn('fetchRisk','Запросить текущее ГО')+btn('riskTime','Взять время наблюдения ГО')+'</div><p class="m14-source m14-full" data-m14="source"></p>'+
   '<label class="m14-check m14-full" data-m14="freezeLabel"><input type="checkbox" data-m14="freeze">Фиксировать ГО якоря на всё окно как гипотезу, даже после срока снимка</label>'+
   '<div class="m14-full m15-preset" data-m14="presetBox"><small>Нужен цвет вместо контуров? Только как модель для архива Si, не как реальные ликвидации.</small>'+btn('estimateM5','Применить гипотезу: ОИ / 2, свечи M5, ГО фиксировано')+'</div>'+
   '<details class="m14-full" data-m14="modelOptions"><summary>Допущения карты</summary><div class="m14-stack m14-info">'+select('Единицы ОИ','unit',[['','Не подтверждены'],['assume-both-sides','Гипотеза: парный ОИ = сырой / 2'],['assume-pairs','Гипотеза: парный ОИ = сырой']])+
   select('Выбытие при ΔОИ < 0','method',[['pro-rata','Пропорционально'],['modelled-first','Сначала модельные'],['unknown-first','Сначала неизвестные'],['fifo','FIFO']])+
   checkbox('proxy','Разрешить ≈ по целому M5 внутри полосы')+checkbox('tickEstimate','Разрешить ≈ между тиками ISS')+
   '<small class="m14-note">Единицы и распределение плеч рынком не раскрыты. В единичной гипотезе цвет — только относительный индекс. Сценарии сторон не суммируются.</small></div></details>'+
   '<button class="m14-apply m14-full" type="submit" data-m14="apply">Построить сценарий</button></form>'+
   '<section class="m14-body"><p class="m14-status" data-m14="status" role="status" aria-live="polite"></p>'+
   '<section class="m16-readout" data-m14="leverageInfo" aria-label="Предельное плечо на выбранный момент"></section>'+
   '<section class="m16-readout m17-capital-readout" hidden data-m14="capitalInfo" aria-label="Расчёт потери капитала"></section>'+
   '<div class="m14-toprow">'+select('Сценарии этой вкладки','scenarios',[['','Якорь ещё не задан']])+btn('clear','Очистить сценарии')+'</div>'+
   '<div class="m14-keys" aria-label="Слои графика">'+checkbox('map','Карта M04',true)+checkbox('lines','Линии ГО M03')+checkbox('m01','Сокращения M01',true)+checkbox('m02','Кандидаты M02',true)+checkbox('rolling','△ Диагностика 48 M5')+'</div>'+
   select('Масштаб цены','zoom',[['levels','Все стресс-уровни'],['entry','Только полоса вокруг P₀'],['market','По наблюдаемой цене']])+
   '<div class="m14-figure"><svg data-m14="chart" role="img" aria-label="Сценарная карта: цена по вертикали, биржевое время по горизонтали" tabindex="0"></svg><div class="m14-legend" data-m14="legend"></div></div>'+
   '<p class="m14-status" data-m14="inspect">Касание модельной линии не означает закрытие позиции.</p>'+
   '<div class="m14-kpis" data-m14="kpis"></div><div class="m14-tables">'+
   '<details><summary>Стресс-уровни · M03</summary><div class="m14-table-scroll"><table><thead><tr><th>Сторона</th><th data-m14="levelColumn">Плечо</th><th>Цена</th><th>Тиков</th><th>Убыток, ₽</th><th data-m14="capitalColumn">Капитал, ₽</th><th data-m14="budgetColumn">Запас до ГО, ₽</th></tr></thead><tbody data-m14="levels"></tbody></table></div></details>'+
   '<details data-m14="capitalDetails" hidden><summary>Уровни потери депозита · точные цены</summary><div class="m14-table-scroll"><table><thead><tr><th>Плечо</th><th>Сторона</th><th>Убыток от депозита</th><th>Цена</th><th>Ход цены до округления</th><th>Тиков от P₀</th><th>Относительно ГО в t₀</th></tr></thead><tbody data-m14="capitalLevels"></tbody></table></div></details>'+
   '<details><summary>Наблюдения и кандидаты · M01 / M02</summary><div class="m14-table-scroll"><table><thead><tr><th>Время, МСК</th><th>Цена</th><th>ΔОИ, ед. источника</th><th>Метка</th></tr></thead><tbody data-m14="points"></tbody></table></div><div class="m14-note m14-info" data-m14="pointsNote"></div></details>'+
   '<details><summary>Методика и качество</summary><div class="m14-info m14-note" data-m14="methodNote"></div></details></div>'+
   '<p class="m14-note">P₀ — выбранная вами цена, не известная цена входа рынка. Сценарии не учитывают счета, портфельное неттирование и брокерский стоп-аут. Для вечных фьючерсов: без учёта фандинга.</p></section></div>';
  document.body.append(d);
  const el=k=>d.querySelector('[data-m14="'+k+'"]'), status=t=>{el('status').textContent=t;if(state.directBuilding)summaryText(t);};
  el('duration').value='4';el('close').setAttribute('aria-label','Закрыть карту риска');
  const picker=document.createElement('div');picker.id='m14-picker';picker.hidden=true;picker.innerHTML='<span>Нажмите на цену в основной области графика. Esc — отмена.</span><button type="button">Отмена</button>';document.body.append(picker);
  const state={ticker:'',scenarios:[],seq:0,current:null,official:null,armed:false,revision:0,request:0,busy:false,render:null,flow:null,quick:false,visible:false,overlayReady:false,directBuilding:false};
  const readChart=()=>({ticker:typeof contract==='string'?contract:'',selected:$('#ticker')?.value,frame:typeof tf==='number'?tf:null,rows:typeof bars!=='undefined'&&Array.isArray(bars)?bars:[],feed:G.siLocalFeed?.getState?.(),replay:$('#replay')?.hidden===false});
  // A persistent chart entry and a contextual strip live outside the lab.
  // Never synthesize orders, source changes, or provider requests from a chart click.
  const quick=document.createElement('button');quick.type='button';quick.id='risk-v15-pick';
  quick.textContent='Карта риска';quick.title='Выбрать цену и время одним нажатием на свечной график';
  const actions=$('#v10-workbar .v10-actions');(actions||$('#tools')||document.body).prepend(quick);
  const strip=document.createElement('section');strip.id='risk-v15-strip';strip.hidden=true;strip.setAttribute('aria-label','Сценарий на свечном графике');
  strip.innerHTML='<div class="risk-v15-row"><strong>Карта риска</strong><div class="risk-v15-copy"><span id="risk-v15-status" role="status" aria-live="polite"></span><span id="risk-v16-max"></span><span id="risk-v17-capital"></span><span id="risk-v18-quick-levers" role="group" aria-label="Быстрый выбор плеч депозита"><span>Плечи:</span>'+capChoices.map(n=>'<label title="'+(n===1?'1× — без плеча':'Сценарий '+n+'×')+'" style="--cap-ink:'+capStyle[n][0]+'"><input type="checkbox" aria-label="Убыток депозита, плечо '+n+'×" data-m18-quick-leverage="'+n+'">'+n+'×</label>').join('')+'</span><span id="risk-v15-key" aria-label="Обозначения на свечах"></span></div></div><div class="risk-v15-buttons">'+
    [['capitalLoss','Убыток депозита'],['color','Цвет карты'],['settings','Настройки'],['focus','К окну'],['fit','Уместить уровни'],['toggle','Скрыть'],['clear','Убрать карту'],['cancel','Отмена'],['m5','Перейти на 5М']].map(([id,t])=>'<button type="button" id="risk-v15-'+id+'">'+t+'</button>').join('')+'</div>';
  chart.closest('main').before(strip);
  const quickEl=n=>strip.querySelector('#risk-v15-'+n);
  const selectedTiers=()=>lossTiers.filter(([k])=>el('capitalLoss'+k).checked).map(([,label])=>label);
  const selectedCaps=()=>capChoices.filter(n=>el('capitalLossL'+n).checked);
  const quickLevers=strip.querySelector('#risk-v18-quick-levers'),fastCaps=Array.from(quickLevers.querySelectorAll('input'));
  for(const ctl of fastCaps)ctl.onchange=()=>{if(!state.current||state.busy)return;el('capitalLossL'+ctl.dataset.m18QuickLeverage).checked=ctl.checked;changeCapital();};
  const layers=()=>({...Object.fromEntries(['map','lines','m01','m02','rolling','capitalLoss'].map(k=>[k,el(k).checked])),capitalLossTiers:selectedTiers(),capitalLossLeverages:selectedCaps()});
  const capitalLevels=item=>{
    const c=item?.m?.capitalLossGrid;if(!el('capitalLoss').checked||!c?.ok)return [];
    const ts=selectedTiers(),ls=selectedCaps();return c.levels.filter(z=>ls.includes(z.leverage)&&ts.includes(z.lossLabel));
  };
  const capOmit=z=>zeroBoundary(z)?'1× · лонг −100%: граница цены 0, вне положительной шкалы.':(z.leverage?multiplier(z.leverage)+' ':'')+(z.side==='long'?'Лонг':z.side==='short'?'Шорт':'Сценарий')+(z.lossLabel?' '+z.lossLabel:'')+': '+({nonpositive_price:'цена вне положительной шкалы',off_grid:'цена вне сетки'}[z.reason]||'нет представимой цены');
  function capSummary(item){
    if(!item||!el('capitalLoss').checked)return '';
    const c=item.m.capitalLossGrid,ls=selectedCaps(),ts=selectedTiers(),prefix='Убыток от всего депозита · ';
    if(!ls.length)return prefix+'не выбрано ни одного плеча.';
    if(!ts.length)return prefix+'не выбрано ни одной доли.';
    if(!c?.ok)return prefix+(c?.message||'нет расчёта: проверьте параметры и линейную рублёвую шкалу.');
    const rows=capitalLevels(item),boundary=ts.includes('100%')&&ls.includes(1)&&(c.omitted||[]).some(zeroBoundary);
    const warn=rows.some(z=>z.entryFeasible===false)?' Есть теоретические уровни: вход невозможен по ГО.':'';
    const unknown=rows.some(z=>z.entryFeasible===null)?' Для части уровней ГО не подтверждено.':'';
    return prefix+ls.map(multiplier).join(' / ')+' · '+ts.join(' / ')+' · '+fmt(rows.length)+' ур.'+(boundary?' Граница 1×, лонг −100%: цена 0 (вне шкалы).':'')+warn+unknown;
  }
  function refreshCapital(item){
    if(!item||!el('capitalLoss').checked)return;
    const ls=selectedCaps(),sig=ls.join(',');
    if(item.m.capitalLossGrid&&item.capitalGridSelection===sig)return;
    const base=isLev(item)?{levelMode:'leverage',leverages:item.leverages.length?item.leverages:[ls[0]||4]}:{};
    const m=ls.length?G.siMarginMathV14?.compute?.({...item.anchor,params:item.params,...base,capitalLossLeverages:ls}):null;
    item.m={...item.m,capitalLossGrid:m?.capitalLossGrid};item.capitalGridSelection=sig;
  }
  function changeCapital(reveal=false){
    modeControls();const item=state.current;if(!item){buttons15();return;}
    refreshCapital(item);if(d.open)render();updateNative(reveal);
  }
  function summaryText(text){quickEl('status').textContent=text;}
  function showStrip(text){strip.hidden=false;if(text)summaryText(text);buttons15();}
  function buttons15(){clearCapTip();const active=!!state.current,rr=G.siRiskOverlayV15,canSee=active&&state.visible;
    legend15();quick.setAttribute('aria-pressed',String(state.armed&&state.quick));quick.textContent=state.armed&&state.quick?'Выберите точку':'Карта риска';
    quickLevers.hidden=!active||!el('capitalLoss').checked;
    for(const ctl of fastCaps){ctl.checked=el('capitalLossL'+ctl.dataset.m18QuickLeverage).checked;ctl.disabled=!!state.busy;}
    el('showOnChart').disabled=!active||!rr;
    for(const k of ['focus','fit','toggle','clear','capitalLoss','color'])quickEl(k).hidden=!active;
    quickEl('clear').hidden=!active&&(!state.quick||state.armed||state.directBuilding);
    quickEl('cancel').hidden=!state.armed;quickEl('m5').hidden=typeof tf==='number'&&tf===5;
    quickEl('toggle').disabled=!state.overlayReady;quickEl('focus').disabled=!canSee;quickEl('fit').disabled=!canSee||!rr?.getState?.()?.canFit;
    const enabled=el('capitalLoss').checked;quickEl('capitalLoss').setAttribute('aria-pressed',String(enabled));quickEl('capitalLoss').textContent='Убыток депозита: '+(enabled?'вкл':'выкл');
    const heat=!!state.current?.unit&&el('map').checked;quickEl('color').setAttribute('aria-pressed',String(heat));quickEl('color').textContent=heat?'Цвет карты: вкл':'Включить цвет карты';
    quickEl('capitalLoss').disabled=quickEl('color').disabled=!!state.busy;
    quickEl('toggle').setAttribute('aria-pressed',String(canSee));quickEl('toggle').textContent=canSee?'Скрыть':'Показать';
    const fitted=!!rr?.getState?.()?.priceFit;quickEl('fit').setAttribute('aria-pressed',String(fitted));quickEl('fit').textContent=fitted?'Масштаб свечей':'Уместить уровни';
  }
  window.addEventListener('si-price-scale-change',buttons15);
  quickEl('capitalLoss').title='Показать или скрыть отдельные пунктирные уровни потери капитала. В настройках можно одновременно выбрать плечи и доли убытка от всего депозита.';
  quickEl('color').title='Цвет — условный вес позиций по явно выбранной гипотезе ОИ, не реальные ликвидации.';
  quickEl('focus').title='Прокрутить свечи к времени выбранного сценария';
  quickEl('fit').title='Уместить свечи и расчётные уровни по цене; повторное нажатие вернёт масштаб свечей';
  const cachedWeight=new WeakMap();
  function hasWeight(item){if(cachedWeight.has(item))return cachedWeight.get(item);const cols=item.h?.columns||[],cut=!item.freeze?timeMs(item.params?.validTo):null,stop=Math.min(item.end,cut??item.end),weighted=cols.some((c,i)=>{const t=c.ms??timeMs(c.t),start=Math.max(t,timeMs(c.availableAt)??t),next=cols[i+1];return c.geometryActive!==false&&c.oi>0&&start<stop&&(!next||start<(next.ms??timeMs(next.t)))&&c.cells?.some(z=>z.mass>0&&z.intensity>0);});cachedWeight.set(item,weighted);return weighted;}
  function legend15(){const key=quickEl('key'),item=state.current;const cs=capSummary(item),os=cs&&state.visible?G.siRiskOverlayV15?.getState?.()?.last?.capitalOffscale:0;strip.querySelector('#risk-v17-capital').textContent=cs+(os?' За шкалой: '+os+'. Нажмите «Уместить уровни».':'');const mx=strip.querySelector('#risk-v16-max');mx.textContent=item&&isLev(item)?[maxSummary(item.m,item.params),stampNote(item.params)].filter(Boolean).join(' · '):'';if(!item){key.textContent='';return;}
    const bits=[],add=(c,t)=>bits.push('<span class="risk-v15-key-item"><i aria-hidden="true" class="risk-v15-'+c+'"></i>'+t+'</span>');
    if(drawable(item.m).length&&(el('lines').checked||(el('map').checked&&hasWeight(item)))){add('long','Риск лонгов');add('short','Риск шортов');}
    if(drawable(item.m).length&&el('map').checked&&!hasWeight(item))add('geometry',isLev(item)?'Порог по плечу без веса':'Уровень ГО без веса');
    if(capitalLevels(item).length)add('capital','Пунктир · убыток депозита');
    if(el('m01').checked&&item.unwinds.some(r=>r.reduction>0))add('oi','Сокращение ОИ');
    if(el('m02').checked&&item.unwinds.some(r=>mark(r)))add('candidate','Кандидат, не ликвидация');
    if(el('rolling').checked&&item.unwinds.some(r=>rollingMark(r)))add('diag','Диагностика 48 M5');
    key.innerHTML=bits.join('');key.classList.toggle('muted',!state.visible);
  }
  function describe(item){const t=timeLabel(item.anchor.ms),pre=item.anchor.ticker+' · '+fmt(item.anchor.price)+' · '+t.slice(8,10)+'.'+t.slice(5,7)+' '+t.slice(11,16)+' МСК. ';
    if(!['map','lines','m01','m02','rolling','capitalLoss'].some(k=>el(k).checked))return pre+'Все слои выключены. Выберите нужные в настройках.';
    const observation=item.unwinds.some(r=>r.reduction>0),suffix=observation&&el('m01').checked?' Сокращения ОИ отмечены отдельно.':'';
    if(!el('map').checked&&!el('lines').checked)return pre+(el('capitalLoss').checked?'Карта потенциальных ликвидаций выключена. Сетка убытка от депозита показана отдельно.':'Уровни ГО выключены в настройках.')+suffix;
    if(noLeverageLevels(item.m))return pre+'Нет допустимых плеч с запасом до ГО: карта ГО не построена.'+suffix;
    if(!item.m.ok)return pre+(item.why||item.m.message||'Нет ГО для выбранной точки: уровни ГО не построены.')+suffix;
    if(!item.unit)return pre+(isLev(item)?'Только геометрия: пороги по плечам '+[...new Set(drawable(item.m).map(z=>z.leverage))].map(multiplier).join(', ')+'. Количество позиций неизвестно.'+(omitNote(item.m)?' Исключения по сторонам — в настройках.':''):'Только геометрия: контуры уровней ГО без оценки количества позиций.')+suffix;
    const weighted=el('map').checked&&hasWeight(item);
    if(!el('map').checked)return pre+'Цветовой слой выключен. Показаны линии ГО.'+suffix;
    if(weighted)return pre+(isLev(item)?'Цвет — гипотеза равных долей выбранных плеч, не реальные ликвидации.':'Цвет — условная доля ОИ, не реальные ликвидации.')+(item.freeze?' ГО фиксировано как гипотеза.':'');
    if(!item.flow.length&&!item.tapeLabel)return pre+'Только геометрия: нет подходящих данных ОИ в этом окне.';
    return pre+'Только геометрия: для полосы ±'+fmt(item.band)+' тиков нет подтверждённого модельного веса.'+suffix;
  }
  function updateNative(reveal=false){const item=state.current;if(!item){buttons15();return false;}
    const r=G.siRiskOverlayV15,s=readChart();
    if(blocker(s)||item.rows!==s.rows||item.feedKind!==s.feed?.kind||item.feedLabel!==s.feed?.label){sourceCheck();return false;}
    if(!r?.setScenario){state.overlayReady=state.visible=false;showStrip('Не загрузился слой на свечах. Расчёт доступен в настройках.');return false;}
    if(reveal)state.visible=true;
    try{if(r.setScenario(item,layers())===false){state.overlayReady=state.visible=false;r.setVisible(false);const msg='Слой не принят: проверьте источник и порядок времени свечей. Расчёт в настройках сохранён.';status(msg);showStrip(msg);return false;}state.overlayReady=true;r.setVisible(state.visible);}catch{state.overlayReady=state.visible=false;const msg='Не удалось показать расчёт на свечах. Откройте настройки.';status(msg);showStrip(msg);return false;}
    showStrip(state.visible?describe(item):'Скрыто. '+describe(state.current));return true;
  }
  function stopPick(){state.armed=false;picker.hidden=true;chart.style.removeProperty('cursor');buttons15();}
  function updateBandHint(){const v=decimal(el('band').value),si=state.ticker==='SiH7';
    el('widths').hidden=!si;el('presetBox').hidden=!(si&&el('basis').value==='archive'&&readChart().feed?.kind==='archive');
    el('bandHint').textContent=si&&finite(v)?'Для SiH7 ±'+fmt(v)+' тиков = ±'+fmt(v)+' пунктов от вашей цены. Ширина не гарантирует цвет.':'Для других контрактов стартовая полоса ±10 минимальных шагов цены. Укажите свою ширину в тиках.';
    for(const b of d.querySelectorAll('[data-m15-width]'))b.setAttribute('aria-pressed',String(Number(b.dataset.m15Width)===v));
  }
  for(const b of d.querySelectorAll('[data-m15-width]'))b.onclick=()=>{el('band').value=b.dataset.m15Width;updateBandHint();};
  el('band').addEventListener('input',updateBandHint);
  function dropNative(){state.overlayReady=state.visible=false;state.directBuilding=false;state.quick=false;strip.hidden=true;G.siRiskOverlayV15?.clear?.();}

  function reset(ticker){
    dropNative();state.revision++;state.request++;state.official=null;state.ticker=ticker||'';state.scenarios=[];state.current=null;state.flow=null;state.busy=false;stopPick();
    d.querySelector('form').reset();el('band').value=ticker==='SiH7'?'200':'10';el('duration').value='4';el('basis').value=ticker==='SiH7'?'archive':'manual';el('unit').querySelector('[value=assume-both-sides]').textContent=ticker==='SiH7'?'Гипотеза: обе стороны (поддержана сверкой SiH7)':'Гипотеза: парный ОИ = сырой / 2';el('modelOptions').open=false;el('apply').disabled=false;el('rolling').checked=false;el('zoom').value='levels';
    for(const k of ['map','m01','m02'])el(k).checked=true;el('lines').checked=false;el('ticker').textContent=ticker||'Нет SECID';
    updateOptions();showSource();empty();buttons15();
  }
  function blocker(s){
    if(!allowed.includes(s.ticker)||s.selected!==s.ticker)return 'Выберите и загрузите SiH7, CRH7, CNYRUBF или USDRUBF. Якорь другого SECID не используется.';
    if(s.replay)return 'В повторе карта отключена: момент получения полных данных не подтверждён.';
    if(s.frame!==5||$('#tf')?.value!=='5')return 'Откройте таймфрейм 5М. Данные разных масштабов не смешиваются.';
    return '';
  }
  function modeControls(){
    const lever=el('levelMode').value==='leverage';el('leverageGroup').hidden=!lever;el('scaleLabel').hidden=!lever&&!el('capitalLoss').checked;
  }
  el('levelMode').addEventListener('change',modeControls);
  function showSource(){
    modeControls();
    updateBandHint();const basis=el('basis').value,p=state.official?.access===basis?state.official.params:null;
    el('basis').querySelector('[value=archive]').disabled=state.ticker!=='SiH7';
    el('freezeLabel').hidden=basis==='manual';el('manualControls').hidden=basis!=='manual';el('remoteControls').hidden=!['public','promo'].includes(basis);el('riskTime').disabled=!p;
    el('source').textContent=basis==='archive'?'Локальный архив SiH7: базовое ГО с проверкой публикации на выбранный момент.':basis==='manual'?'Гипотеза пользователя. Пустые параметры оставляют только наблюдения.':p?sourceText(p):'Запрос только по нажатию. Сегодняшнее ГО не подставляется на исторический якорь.';
    if(p&&finite(timeMs(p.validTo))&&Date.now()>=timeMs(p.validTo))el('source').textContent+=' · Снимок устарел для текущего момента.';
  }
  function sourceText(p){
    if(!p)return 'Параметры ГО отсутствуют.';
    const date=v=>v==null?'—':timeMs(v)!==null?timeLabel(timeMs(v))+' МСК':String(v);
    const rub=x=>finite(x)?fmt(x)+' ₽':'—';
    return [p.source||'Источник не указан',p.sourceKind==='manual'?'фиксированный ручной сценарий · ГО '+rub(p.baseMargin):'ГО '+rub(p.baseMargin),
      p.longMargin!=null||p.shortMargin!=null?'лонг '+rub(p.longMargin)+' / шорт '+rub(p.shortMargin):'без разбивки по сторонам',
      'шаг '+fmt(p.tickSize)+' · '+rub(p.tickValue)+'/тик',p.imTime?'IMTIME '+date(p.imTime):p.sourceKind==='archive'?'отдельный IMTIME не опубликован':'',p.observedAt?'наблюдалось '+date(p.observedAt):'',
      p.asOf?'доступно с '+date(p.asOf):'',p.validTo?'граница подтверждения снимка '+date(p.validTo):''].filter(Boolean).join(' · ');
  }
  function updateOptions(){
    const s=el('scenarios');s.replaceChildren();
    if(!state.scenarios.length)s.append(new Option('Якорь ещё не задан',''));
    for(const item of state.scenarios)s.append(new Option('#'+item.id+' · '+fmt(item.anchor.price)+' · '+timeLabel(item.anchor.ms).slice(0,16)+' МСК · '+(isLev(item)?item.leverages.map(multiplier).join('/')||'без плеч M03':'% ГО'),String(item.id)));
    s.value=state.current?String(state.current.id):'';el('clear').disabled=!state.scenarios.length;
  }
  function ensureCluster(){const p=$('#page');if(p&&p.selectedIndex!==0){p.selectedIndex=0;p.dispatchEvent(new Event('change',{bubbles:true}));}}
  function draftPick(direct=false){
    if(state.busy){const msg='Сначала дождитесь текущего расчёта.';if(direct)showStrip(msg);else status(msg);return;}
    if(direct)ensureCluster();
    const s=readChart();if(s.ticker!==state.ticker||s.selected!==s.ticker)reset(s.ticker);
    state.quick=direct;const problem=blocker(s)||($('#page')?.selectedIndex!==0||!chart.clientWidth||!chart.clientHeight||!s.rows.length?'Для выбора точки откройте Cluster с загруженными свечами.':'');
    if(problem){if(direct)showStrip(problem);else status(problem);return;}
    if(d.open)d.close();state.armed=true;picker.hidden=direct;chart.style.cursor='crosshair';
    if(direct)showStrip('Нажмите в области свечей: по горизонтали выбирается время свечи, по вертикали — ваша цена.');
    buttons15();chart.focus({preventScroll:true});
  }
  function cancelPick(){const was=state.quick;stopPick();if(!was){open();return;}if(state.current)showStrip(state.visible?describe(state.current):'Карта скрыта.');else strip.hidden=true;}
  quick.onclick=()=>{if(state.armed&&state.quick)cancelPick();else draftPick(true);};
  quickEl('cancel').onclick=cancelPick;quickEl('settings').onclick=()=>{if(state.armed)stopPick();open();};
  quickEl('capitalLoss').onclick=()=>{if(!state.current||state.busy)return;el('capitalLoss').checked=!el('capitalLoss').checked;changeCapital(el('capitalLoss').checked);};
  quickEl('color').onclick=()=>{
    if(!state.current||state.busy)return;
    if(state.current.unit){el('map').checked=!el('map').checked;if(d.open)render();updateNative(el('map').checked);return;}
    open();el('modelOptions').open=true;const preset=el('presetBox').hidden?el('unit'):el('estimateM5');
    preset.scrollIntoView?.({block:'center'});preset.focus?.({preventScroll:true});
    status(preset===el('unit')?'Цвет — гипотеза. Выберите единицы ОИ и разрешённые источники, затем постройте сценарий.':'Для цвета на архиве Si нажмите «Применить гипотезу». Это ОИ / 2, M5 и фиксированное ГО, не реальные ликвидации.');
  };
  quickEl('toggle').onclick=()=>{if(!state.current||!state.overlayReady)return;state.visible=!state.visible;G.siRiskOverlayV15?.setVisible?.(state.visible);showStrip(state.visible?describe(state.current):'Скрыто. '+describe(state.current));};
  quickEl('clear').onclick=()=>{state.revision++;state.request++;dropNative();state.scenarios=[];state.current=null;state.render=null;state.busy=false;stopPick();el('apply').disabled=false;el('price').value='';el('time').value='';updateOptions();empty();quick.focus({preventScroll:true});};
  quickEl('focus').onclick=()=>{const ok=G.siRiskOverlayV15?.focusWindow?.();if(ok===false)summaryText('Время сценария не попадает в загруженные свечи. Выберите точку внутри графика.');buttons15();};
  quickEl('fit').onclick=()=>{const r=G.siRiskOverlayV15;r?.fitRisk?.(!r?.getState?.()?.priceFit);buttons15();};
  quickEl('m5').onclick=()=>{const node=$('#tf');if(!node)return;node.value='5';node.dispatchEvent(new Event('change',{bubbles:true}));showStrip('После загрузки 5М нажмите «Карта риска» и выберите точку.');};
  el('estimateM5').onclick=()=>{if(state.ticker!=='SiH7'||el('basis').value!=='archive'||readChart().feed?.kind!=='archive')return;
    el('map').checked=true;el('unit').value='assume-both-sides';el('proxy').checked=true;el('freeze').checked=true;el('modelOptions').open=true;
    if(anchor(state.ticker,el('price').value,el('time').value)){void apply();}else status('Выбрана гипотеза: парный ОИ = сырой / 2, целые свечи в полосе, ГО фиксировано от якоря. Теперь выберите точку на графике.');
  };
  chart.addEventListener('pointerdown',e=>{
    if(!state.armed||e.button!==0)return;
    const rect=chart.getBoundingClientRect(),x=e.clientX-rect.left,y=e.clientY-rect.top,s=readChart(),direct=state.quick;
    if(typeof X==='number'&&x>=X)return; // Right-hand price-scale drag is not an anchor pick.
    e.preventDefault();e.stopImmediatePropagation();
    if(blocker(s)||s.ticker!==state.ticker){stopPick();if(direct)showStrip('График изменился. Выберите точку заново.');else open();return;}
    if(typeof ix!=='function'||typeof price!=='function'||typeof X!=='number'||typeof Y!=='number'||typeof T!=='number'||x<0||x>=X||y<T||y>=Y){
      if(direct)showStrip('Нажмите между верхней границей свечей и нижней шкалой цены, не на панели индикаторов.');return;}
    const b=s.rows[ix(x)],p=price(y);if(!b?.t||!finite(p)||p<=0){if(direct)showStrip('В этой точке нет цены или времени. Выберите свечу.');return;}
    stopPick();if(!direct)open();
    const g=el('basis').value==='manual'?positive(el('tickSize').value):state.official?.access===el('basis').value?state.official.params.tickSize:null;
    const step=g||((typeof priceStep==='function')?priceStep():null);el('price').value=String(step?Number((Math.round(p/step)*step).toPrecision(15)):p);el('time').value=b.t.replace(' ','T');
    if(direct){state.directBuilding=true;const rev=state.revision;void apply().finally(()=>{if(state.revision===rev+1||state.revision===rev)state.directBuilding=false;buttons15();});}
    else status('Точка выбрана. Нажмите «Построить сценарий», чтобы нанести расчёт на свечи.');
  },true);
  picker.querySelector('button').onclick=cancelPick;
  document.addEventListener('keydown',e=>{if(state.armed&&e.key==='Escape'){e.preventDefault();cancelPick();}},true);
  function open(){
    const s=readChart();if(s.ticker!==state.ticker||s.selected!==s.ticker)reset(s.ticker);
    if(!d.open)d.showModal();
    const p=blocker(s);showSource();
    if(p){empty(p);return;}
    if(!state.current){empty();return;}
    if(state.current.rows!==s.rows||state.current.feedKind!==s.feed?.kind||state.current.feedLabel!==s.feed?.label){reset(s.ticker);status('Источник или фрагмент изменился. Укажите новый якорь.');return;}
    render();
  }
  G.siUpgradeActions=G.siUpgradeActions||{};G.siUpgradeActions.marginMapV14=open;
  el('pick').onclick=()=>draftPick(false);el('showOnChart').onclick=()=>{ensureCluster();if(updateNative(true)&&d.open){d.close();const r=G.siRiskOverlayV15;if(r?.getState?.()?.last?.status==='outside'){if(r.focusWindow?.()===false)summaryText('Якорь за пределами загруженных свечей. Выберите точку внутри графика или загрузите нужный период.');}chart.focus({preventScroll:true});}};el('close').onclick=()=>d.close();
  el('basis').onchange=()=>{state.request++;showSource();};
  el('fetchRisk').onclick=async()=>{
    const s=readChart(),p=blocker(s),access=el('basis').value;if(p||!['public','promo'].includes(access)){status(p||'Выберите источник.');return;}
    const req=++state.request;status('Запрашиваю параметры RFUD для '+s.ticker+'…');el('fetchRisk').disabled=true;
    try{
      if(!G.siMarginRiskV14?.get)throw Error('Источник текущего ГО не загружен.');
      const v=await G.siMarginRiskV14.get(s.ticker,{access});
      if(req!==state.request||readChart().ticker!==s.ticker||readChart().selected!==s.ticker||access!==el('basis').value)return;
      if(!v||v.ticker!==s.ticker)throw Error('Ответ не соответствует выбранному SECID.');
      state.official={access,params:v};showSource();status('Снимок ГО получен. Время якоря не изменено.');
    }catch(e){if(req===state.request)status(e?.message||'Параметры недоступны. Прежний сценарий не изменён.');}
    finally{el('fetchRisk').disabled=false;}
  };
  el('riskTime').onclick=()=>{const p=state.official;if(!p||p.access!==el('basis').value||p.params.ticker!==readChart().ticker)return;const t=timeMs(p.params.observedAt);if(t===null)return;el('time').value=msk(t);status('Время наблюдения ГО перенесено в черновик. Укажите свою цену и подтвердите сценарий.');};
  // Capture inputs before waiting for a source. Each confirmed application is a
  // separate in-memory scenario; changing a draft never repaints an older one.
  async function apply(ev){
    ev?.preventDefault();if(state.busy)return;
    const s=readChart(),blk=blocker(s);
    if(blk){empty(blk);return;}
    if(s.ticker!==state.ticker){reset(s.ticker);status('Контракт сменился. Укажите новую точку.');return;}
    const a=anchor(s.ticker,el('price').value,el('time').value);
    if(!a){status('Укажите свою положительную цену и время МСК. Предыдущий сценарий не менялся.');return;}
    const band=decimal(el('band').value),hours=Number(el('duration').value);
    if(!Number.isSafeInteger(band)||band<0||band>1000000||![1,4,12,24,72].includes(hours)){status('Нужны целые тики полосы (0–1 000 000) и окно из списка.');return;}
    const basis=el('basis').value,unit=el('unit').value,method=el('method').value,proxy=el('proxy').checked,tickEstimate=el('tickEstimate').checked,freeze=basis!=='manual'&&el('freeze').checked;
    const levelMode=el('levelMode').value,leverages=cohortChoices.filter(n=>el('leverage'+n).checked),linearScale=el('linearScale').checked;
    const lossLs=el('capitalLoss').checked?selectedCaps():[],emptyCohorts=levelMode==='leverage'&&!leverages.length;
    if(emptyCohorts&&!lossLs.length){status('Выберите хотя бы одно плечо 2×–6×. Предыдущий сценарий не менялся.');return;}
    const levelOpts=levelMode==='leverage'?{levelMode,leverages}:{};
    const revision=++state.revision;sameTickerWait();
    function validSource(now){if(revision!==state.revision)return false;if(s.ticker!==now.ticker||now.selected!==s.ticker||s.rows!==now.rows||s.feed?.kind!==now.feed?.kind||s.feed?.label!==now.feed?.label||blocker(now)){status('Данные графика изменились до окончания расчёта. Выберите точку заново.');return false;}return true;}
    function sameTickerWait(){state.busy=true;el('apply').disabled=true;status('Проверяю параметры и наблюдения выбранного контракта…');}
    try{
      let params=null,why='',flow=[],unwinds=[],tape=[],tapeLabel='',srcWarn='';
      if(basis==='manual'){
        const v=Object.fromEntries(['tickSize','tickValue','longMargin','shortMargin','baseMargin'].map(k=>[k,el(k).value.trim()]));
        const q=manual(s.ticker,v,linearScale&&lossLs.length>0);if(q.error){status(q.error);return;}params=q.params;if(params&&linearScale&&(levelMode==='leverage'||lossLs.length>0))params={...params,linearRuble:true,zeroOffset:true};
      }else if(basis==='archive'){
        if(s.ticker==='SiH7'&&G.siMarginRiskV14?.prepareArchive){
          try{await G.siMarginRiskV14.prepareArchive(s.ticker);params=G.siMarginRiskV14.archiveAt(s.ticker,a.anchorTime);}catch{}
        }
        if(!params)why='В архиве нет действующего, уже опубликованного ГО на t₀. Можно выбрать ручную гипотезу.';
      }else{
        if(state.official?.access!==basis||state.official.params.ticker!==s.ticker){
          status('Для этого источника ещё нет снимка. Нажмите «Запросить текущее ГО» или выберите архив / ручную гипотезу.');return;}
        params=state.official.params;
      }
      const result=G.siMarginMathV14?.compute?.({...a,params,...levelOpts,...(emptyCohorts?{leverages:[lossLs[0]]}:{}),...(lossLs.length?{capitalLossLeverages:lossLs}:{})})||{ok:false,message:'Модуль расчёта уровней недоступен.',levels:[]};
      // An independent loss scenario must not invent an M03 cohort or M04 mass.
      const m=emptyCohorts?{...result,ok:false,levels:[],omitted:[],reason:'no_selected_cohort',message:'Для карты ГО не выбраны плечи. Потеря капитала рассчитывается отдельно.'}:result;
      if(params&&!m.ok){
        if(basis==='manual'&&levelMode!=='leverage'&&!m.capitalLossGrid?.ok){status(m.message||'Проверьте параметры. Старый сценарий не изменён.');return;}
        why=m.message||'На выбранную дату параметры неприменимы.';
      }
      if(!params&&!why)why='Без ГО и стоимости шага сценарных уровней нет; наблюдения ОИ показаны отдельно.';
      const end=a.ms+hours*3600000;
      if(['archive','moex'].includes(s.feed?.kind)&&s.feed.ticker===s.ticker){
        const ad=G.siGtcFlowDataV13;
        if(s.feed.kind==='archive'&&ad?.prepare)await ad.prepare(s.ticker);
        const current=readChart();
        if(!validSource(current))return;
        const pack=state.flow?.rows===s.rows&&state.flow.feed===s.feed.kind?state.flow:null;
        const all=pack?.all||ad?.project?.(s.ticker,s.rows,{frame:5,feed:s.feed})||[];
        // M02 needs seasonal history before t0; draw only a pair inside the
        // selected fragment. No warmup data appears on the plotted timeline.
        flow=windowObservations(all,s.rows,a,hours);
        const shown=new Set(flow.map(r=>r.t));
        let futois=[];
        if(flow.length&&G.siGtcDataV12?.project){
          const firstIndex=s.rows.findIndex(b=>b.t===flow[0].t),lastIndex=s.rows.findIndex(b=>b.t===flow.at(-1).t);
          if(firstIndex>=0&&lastIndex>=firstIndex){try{futois=G.siGtcDataV12.project(s.ticker,s.rows,firstIndex,lastIndex+1,{frame:5,feed:s.feed,replay:false})||[];}catch{}}
        }
        // Cache expensive seasonal calculation only while chart identity is
        // unchanged. Family context is selected separately on strict matches.
        const events=!futois.some(x=>x?.input?.exactPair)?pack?.events:null;
        const calculated=events||G.siMarginUnwindV14?.compute?.(all,{ticker:s.ticker,futoiRows:futois,rolling:true})||[];
        state.flow={rows:s.rows,feed:s.feed.kind,all,events:futois.some(x=>x?.input?.exactPair)?null:calculated};
        unwinds=calculated.filter(r=>shown.has(r.t)&&(!r.intervalStart||timeMs(r.intervalStart)>=a.ms));
        if(!flow.length)srcWarn=ad?.status?.(s.ticker)?.message||'В выбранном окне нет сопоставимых TradeStats.';
      }else if(s.feed?.kind==='local'&&s.feed.ticker===s.ticker){
        const snap=G.siLocalFeed?.qualitySnapshot?.();
        if(snap?.ticker===s.ticker&&Array.isArray(snap.records)){
          tapeLabel=snap.label||'';
          // Limit to the current chart date range AND the requested scenario interval.
          const cmin=s.rows[0]?.t?.slice(0,10),cmax=s.rows.at(-1)?.t?.slice(0,10);
          const fragment=snap.records.filter(r=>r?.tradedate>=cmin&&r.tradedate<=cmax);
          unwinds=G.siMarginUnwindV14?.ticks?.(fragment,{ticker:s.ticker,sourceId:tapeLabel,from:a.anchorTime,to:new Date(end).toISOString()})||[];
          if(/^(?:ISS Promo · (?:опрос|снимок)|Диск · MOEX ISS Promo · \d{4}-\d\d-\d\d|MOEX ISS · задержка 15 мин)$/.test(tapeLabel)){
            // Keep every row incl. invalid or discontinuous OI as a barrier.
            tape=fragment.filter(r=>{const t=timeMs(r.tradedate+' '+r.tradetime);return t!==null&&t>=a.ms&&t<=end;});
          }
          if(!tape.length)srcWarn='Лента не подтверждает поток ОИ RFUD: без веса M04. M02 требует отдельный TradeStats M5.';
        }
      }else srcWarn='Для M01/M02 нужен отдельный поток TradeStats или подтверждённая лента. Свечи не подменяют ОИ.';
      const q=readChart();if(!validSource(q))return;
      const modelOpts={...levelOpts,anchor:{ticker:s.ticker,price:a.price,anchorTime:a.anchorTime},params:m.ok?params:null,bandTicks:band,oiUnit:unit?{kind:unit}:null,method,allowM5Proxy:proxy,allowTickEstimate:tickEstimate,freezeParamsAtAnchor:freeze};
      const h=m.ok&&G.siMarginHeatmapV14?.compute?G.siMarginHeatmapV14.compute(tape.length?tape:flow,modelOpts):null;
      const item={id:++state.seq,anchor:a,hours,end,band,basis,unit,method,levelMode,leverages,proxy,tickEstimate,freeze,capitalGridSelection:lossLs.join(','),params,m,h,flow,unwinds,srcWarn,why,tapeLabel,rows:q.rows,feedKind:q.feed?.kind,feedLabel:q.feed?.label};
      state.scenarios.push(item);if(state.scenarios.length>8)state.scenarios.shift();state.current=item;refreshCapital(item);
      updateOptions();if(d.open)render();else state.render=null;updateNative(true);if(d.open){if(innerWidth<=720)el('status').scrollIntoView?.({block:'start',behavior:'smooth'});else d.scrollTop=0;}
    }catch{if(revision===state.revision)status('Не удалось проверить источник или построить сценарий. Предыдущий сценарий сохранён.');}
    finally{if(revision===state.revision){state.busy=false;el('apply').disabled=false;buttons15();}}
  }
  function empty(reason){
    state.render=null;const s=readChart();
    status(reason||blocker(s)||'Выберите свою цену и время. Карта остаётся пустой до подтверждения якоря.');
    const w=720,h=220;
    el('chart').setAttribute('viewBox','0 0 '+w+' '+h);
    el('chart').innerHTML='<text x="50%" y="46%" text-anchor="middle" fill="#aec5d9" font-size="17">Нет активного расчёта</text><text x="50%" y="59%" text-anchor="middle" fill="#889bb0" font-size="13">Цена × время · МСК</text>';
    el('legend').textContent='Нет данных ≠ ноль';el('inspect').textContent='Касание модельной линии не означает закрытие позиции.';
    el('capitalInfo').hidden=el('capitalDetails').hidden=true;el('capitalInfo').replaceChildren();el('capitalLevels').replaceChildren();el('leverageInfo').hidden=true;el('leverageInfo').replaceChildren();el('kpis').replaceChildren();el('levels').replaceChildren();el('points').replaceChildren();el('pointsNote').textContent='';el('methodNote').textContent='Для геометрии нужны только якорь и действительное ГО. Для цвета нужны поступивший контрактный ОИ, единицы и допустимое наблюдение внутри полосы. В архиве SiH7 можно явно включить гипотезу единиц и прокси целого M5; продолжение за пределы окна ГО потребует отдельного разрешения зафиксировать ГО якоря. Цвет не вероятность. Отсутствие слоя ОИ не заменяется нулём.';
  }
  const direction=s=>s==='long'?'Лонг':s==='short'?'Шорт':'—',mark=r=>r.candidate==='long_pressure'?'△ давление на лонги':r.candidate==='short_pressure'?'△ давление на шорты':'';
  const rollingMark=r=>r.rolling?.candidate==='long_pressure'?'◇ 48 M5: лонги':r.rolling?.candidate==='short_pressure'?'◇ 48 M5: шорты':'';
  const dateShort=x=>typeof x==='string'?x.replace('T',' ').slice(5,19):'—';
  const nc=q=>q==null?'—':fmt(q);
  const xinteger=x=>String(Math.round(x*10)/10);
  const isOfficial=p=>['archive','official'].includes(p?.sourceKind);
  function details(item){
    const {m,h,unwinds}=item,cols=h?.columns||[],sum=h?.summary||{},last=sum.latest||cols.at(-1);
    const gaps=sum.gapCount??0,cc=unwinds.filter(r=>r.reduction>0),cand=unwinds.filter(r=>mark(r)),measured=unwinds.filter(r=>finite(r.deltaOi));
    const lever=isLev(item),inRange=drawable(m),drawLev=z=>lever?levelTag(z):fmt(100*z.fraction)+' %',cutNote=omitNote(m),info=el('leverageInfo');info.hidden=!lever;
    const maxText=maxSummary(m,item.params);
    if(lever){
      const facts=[stampNote(item.params),item.params?.imTime?'IMTIME '+timeLabel(timeMs(item.params.imTime))+' МСК':'',item.params?.baseMargin>0?'ГО '+fmt(item.params.baseMargin)+' ₽':'',finite(m.notional)?'Номинал '+fmt(m.notional)+' ₽':''].filter(Boolean).join(' · ');
      const cap=finite(m.maxLeverage?.base)||finite(m.maxLeverage?.long)||finite(m.maxLeverage?.short);
      info.innerHTML='<span class="m16-eyebrow">ПЛЕЧО НА МОМЕНТ ЯКОРЯ · '+fesc(item.anchor.ticker)+'</span><strong>'+fesc(cap?maxText:'Максимум не определён')+'</strong><span>'+fesc(facts)+'</span><small>'+fesc(cap?'На предельном плече капитал равен ГО: в P₀ запаса уже нет. Это справка, не ликвидация и не вес карты.':item.why||m.message||'Нужны действующее ГО и подтверждённая рублёвая шкала номинала.')+'</small>'+(cutNote?'<small class="m16-excluded">'+fesc(cutNote)+'</small>':'');
    }
    const cap=item.m.capitalLossGrid,capOn=el('capitalLoss').checked,capRows=capitalLevels(item),capInfo=el('capitalInfo');
    capInfo.hidden=el('capitalDetails').hidden=!capOn;
    if(capOn){
      const missing=(cap?.omitted||[]).filter(z=>selectedCaps().includes(z.leverage)&&(!z.lossLabel||selectedTiers().includes(z.lossLabel))),omitted=[...new Set(missing.map(capOmit))].join('; ');
      capInfo.innerHTML='<span class="m16-eyebrow">СРАВНЕНИЕ ПЛЕЧ · ВЕСЬ ДЕПОЗИТ</span><strong>'+fesc(capSummary(item))+'</strong><span>Одна цена входа: P₀ = '+fesc(fmt(item.anchor.price))+'. В каждом сценарии номинал позиции = весь начальный депозит × плечо. До округления: изменение цены = доля убытка / плечо. Сценарии не складываются.</span><small>Например, −3% и −5% — две отдельные потери от всего начального депозита. При плече 6× это движение цены против позиции на 0,5% и примерно 0,8333% соответственно, до округления по тику. Расчёт для линейной позиции без округления количества контрактов, комиссий и фандинга. Цена округлена до первого тика, на котором достигнут убыток. Порог ГО может наступить раньше −100%; отметки не прогнозируют закрытие брокером.</small>'+(omitted?'<small>'+fesc(omitted)+'</small>':'');
      const tableRows=[...capRows,...missing.filter(zeroBoundary)].sort((a,b)=>a.leverage-b.leverage||Number(a.side==='short')-Number(b.side==='short')||lossTiers.findIndex(x=>x[1]===a.lossLabel)-lossTiers.findIndex(x=>x[1]===b.lossLabel));
      el('capitalLevels').innerHTML=tableRows.map(z=>{
        const bound=zeroBoundary(z),value=bound?'0 · граница (вне шкалы)':fesc(z.priceText??fmt(z.price))+(z.outsideLimits?' · за лимитом':'');
        const move=bound?100:100*z.idealAdverseMoveShare;
        return '<tr data-m18-capital-row="'+z.leverage+'"'+(bound?' data-m18-zero-boundary':'')+'><td><b style="color:'+capStyle[z.leverage][0]+'">'+(z.leverage===1?'1× без плеча':multiplier(z.leverage))+'</b></td><td>'+direction(z.side)+'</td><td>−'+fesc(z.lossLabel)+'</td><td>'+value+'</td><td>'+(z.side==='long'?'−':'+')+fmt(move)+'%</td><td>'+(bound?'—':fmt(z.ticks))+'</td><td>'+(bound?'Граница, не уровень торгов':capMargin(z))+'</td></tr>';
      }).join('')||'<tr><td colspan="7">Нет расчётных цен для выбранных плеч и долей.</td></tr>';
    }
    el('levelColumn').textContent=lever?'Плечо':'Доля ГО';el('capitalColumn').hidden=el('budgetColumn').hidden=!lever;
    const kpi=(title,val)=>'<div class="m14-kpi"><b>'+fesc(val)+'</b><span>'+fesc(title)+'</span></div>';
    const frac=last?.coverage?.long,weighted=cols.some(c=>c.cells?.some(x=>finite(x.mass)&&x.mass>0));
    el('kpis').innerHTML=kpi('Режим карты',weighted?'≈ сценарный вес':inRange.length?'Геометрия':'Нет уровней')+
      kpi('Покрытие ОИ на последнем наблюдении',finite(frac)?'≈ '+fmt(frac*100)+' %':'—')+
      kpi('Сокращения / кандидаты M02', (measured.length?fmt(cc.length):'—')+' / '+(unwinds.some(r=>r.candidate!=null)?fmt(cand.length):'—'));
    el('levels').innerHTML=(m.levels||[]).map(l=>'<tr><td>'+direction(l.side)+'</td><td>'+drawLev(l)+'</td><td>'+fmt(l.price)+(l.outsideLimits?' · за лимитом':'')+'</td><td>'+fmt(l.ticks)+'</td><td>'+fmt(l.lossRub)+'</td>'+(lever?'<td>'+nc(l.capitalRub)+'</td><td>'+nc(l.budgetRub)+(l.alreadyReached?' · без запаса':'')+'</td>':'')+'</tr>').join('')||'<tr><td colspan="'+(lever?7:5)+'">Нет действительных уровней на момент якоря.</td></tr>';
    const looks=unwinds.filter(r=>(el('m01').checked&&r.reduction>0)||(el('m02').checked&&mark(r))||(el('rolling').checked&&rollingMark(r)));
    const note=r=>[r.oiKind==='source_explicit_tick'?'Поле Δ в файле':'≈ интервал',el('m02').checked?mark(r):'',el('rolling').checked?rollingMark(r):'',!r.sessionVerified?'сессия не подтверждена':''].filter(Boolean).join(' · ');
    el('points').innerHTML=looks.slice(-200).reverse().map(r=>'<tr title="'+fesc([r.intervalStart,r.intervalEnd,r.publishedAt?'SYSTIME '+r.publishedAt:'',r.reason||''].join(' · '))+'"><td>'+fesc(dateShort(r.t))+'</td><td>'+nc(r.price)+'</td><td>'+nc(r.deltaOi)+'</td><td>'+fesc(note(r))+'</td></tr>').join('')||'<tr><td colspan="4">Нет меток для включённых слоёв в выбранном фрагменте.</td></tr>';
    el('pointsNote').textContent='Доступно наблюдений ΔОИ: '+fmt(measured.length)+'; показано последних меток: '+Math.min(200,looks.length)+' из '+fmt(looks.length)+'. '+(!unwinds.some(r=>r.candidate!=null)?'Сезонный M02 не вычислен: данных для проверки недостаточно. ':'')+'Единицы ОИ исходные. Полый треугольник — кандидат, не подтверждение принудительного закрытия.';
    const opt=el('unit').querySelector('[value=assume-both-sides]');opt.textContent=state.ticker==='SiH7'?'Гипотеза: обе стороны (поддержана сверкой SiH7)':'Гипотеза: парный ОИ = сырой / 2';
    const meth=({ 'pro-rata':'пропорциональное', 'modelled-first':'сначала модельные','unknown-first':'сначала неизвестные',fifo:'FIFO'})[item.method];
    const fam=unwinds.filter(x=>x.futoiContext).at(-1)?.futoiContext;
    el('methodNote').textContent=[
      sourceText(item.params),item.why,item.srcWarn,item.freeze?'За пределами подтверждённого окна исходного снимка продолжается только гипотеза с фиксированными параметрами t₀.':null,
      'SECID '+item.anchor.ticker+' · P₀ '+fmt(item.anchor.price)+' · '+timeLabel(item.anchor.ms)+' МСК. Окно '+item.hours+' ч; модельный вход лишь в пределах ±'+item.band+' тиков.',
      lever?'M03: для каждого L номинал N = P₀ × ₽ за шаг / шаг. Капитал E = N / L; запас B = E − ГО стороны (или базовое ГО). Для B > 0 расстояние в тиках = округление B / ₽ за шаг вверх. От P₀ вниз для лонга и вверх для шорта. Модель сравнивает остаток капитала с неизменным ГО; до фактического стоп-аута брокера выводов нет. Плечи выше N / ГО не строятся. При равенстве запас равен нулю уже в P₀.':'M03: n = ceil(f × ГО / ₽ за шаг); лонг P₀ − n × шаг; шорт P₀ + n × шаг. Доли 25 / 50 / 75 / 100 / 200%. 200% — стресс-расширение.',
      item.unit?'M04: гипотеза единиц: '+(item.unit==='assume-both-sides'?'I = сырой ОИ / 2 (только чётный)':'I = сырой ОИ')+'. Это не подтверждённое количество парных контрактов.':'M04: конвенция парного ОИ не задана. Объём и семейный FUTOI не используются вместо контрактного ОИ.',
      'Выбытие: '+meth+'. '+(lever?'Равные доли между выбранными плечами — явная гипотеза, не распределение реальных позиций. Доля плеча, недоступного для этой стороны или не имеющего запаса в P₀, остаётся неизвестной; она не перераспределяется.':'Доли модельной массы по пяти корзинам равны; сумма 1 на сторону.')+' Стороны отражают альтернативный риск, не уникальное число контрактов.',
      'Модельное / неизвестное на каждой стороне: '+nc(last?.modelled?.long)+' / '+nc(last?.unknown?.long)+' (лонг), '+nc(last?.modelled?.short)+' / '+nc(last?.unknown?.short)+' (шорт); исходный ОИ '+nc(last?.rawOi)+'.',
      'Разрывов / сбросов атрибуции: '+fmt(gaps)+'. '+(sum.clockOnlyCount?'≈ M5 по часам, биржевая сессия не подтверждена. ':'')+(sum.truncated?'Фрагмент сокращён модулем карты.':''),
      'M01: ΔОИ привязана к интервалу наблюдений. M02: ΔОИ < 0, z ≤ −2, RVOL ≥ 3, тело ≥ Q90 за прошлые сопоставимые M5 (минимум 12), подтверждена сторона потока. Добровольный выход и перенос не исключены.',
      '◇ Диагностика 48 M5: отдельные пороги только по предыдущим 48 смежным барам, не замена сезонного M02.',
      'Контекст FUTOI: '+(fam?(fam.family+' · '+fam.t+' · Δ позиций '+fam.positionChanges.map(fmt).join(' / ')+'; Δ держателей '+fam.holderChanges.map(fmt).join(' / ')+' (ФИЗ лонг/шорт, ЮР лонг/шорт); только семейство, не по цене.'):'нет строгой привязки по сессии, публикации и M5.'),
      ...new Set([...(m.warnings||[]),...(h?.warnings||[])])
    ].filter(Boolean).join('\n');
    return {weighted,measured,cc,cand,cols};
  }
  function render(){
    const item=state.current;if(!item){empty();return;}
    const b=blocker(readChart());if(b){empty(b);return;}
    const {m,h,anchor:a}=item,{weighted,cols}=details(item),map=el('map').checked,lines=el('lines').checked;
    const cut=isOfficial(item.params)?timeMs(item.params.validTo):null;
    const freeze=item.freeze&&cut!==null&&cut<item.end, strict=cut!==null&&!freeze;
    const endLevels=strict?Math.min(item.end,cut):item.end;
    const rejected=noLeverageLevels(m)?'Карта ГО не построена: ни одно выбранное плечо не даёт положительного запаса и допустимого уровня. Превышение максимума — не отсутствие риска.':m.ok?'':(item.why||m.message||'Нет параметров на t₀.');
    status('Сценарий #'+item.id+' · '+a.ticker+' · P₀ '+fmt(a.price)+' · '+timeLabel(a.ms)+' МСК. '+(rejected||(!item.unit?'Конвенция ОИ не задана: только геометрия. Для условного веса откройте «Допущения карты».':weighted?'≈ Относительный индекс по выбранной гипотезе единиц ОИ.':'Модельного веса в выбранном фрагменте нет.'))+(item.srcWarn?' '+item.srcWarn:''));
    const l=drawable(m),sideColor=s=>s==='long'?'#f2a76e':'#7fb7f5';
    const ink='#b7c8db',grid='#29384a',axis='#91a5bd';
    const plot=el('chart');const width=Math.round(plot.clientWidth||730),mobile=width<500,W=Math.max(300,width),H=mobile?260:320;
    const L=mobile?56:64,R=mobile?11:20,T=28,B=H-35,cw=W-L-R,ch=B-T;
    const obs=item.unwinds.filter(r=>finite(r.price)&&(!(r.oiKind==='interval_estimate')||r.intervalStart&&timeMs(r.intervalStart)>=a.ms)).map(r=>({r,ms:timeMs(r.t)})).filter(p=>p.ms!==null).sort(byTime);
    const tick=m.tickSize||item.flow.find(r=>r.tick)?.tick||null;
    const capital=capitalLevels(item),zoom=el('zoom').value,priceRange=[a.price],ranges=zoom==='levels'?[...(map||lines?l:[]),...capital]:[];
    for(const z of ranges)if(finite(z.price))priceRange.push(z.price);
    if(zoom!=='entry'){for(const b of item.flow)if(finite(b.c))priceRange.push(b.c);for(const {r} of obs)priceRange.push(r.price);}
    if(zoom==='entry'&&tick){const radius=Math.max(1,item.band)*tick;priceRange.push(Math.max(0,a.price-radius),a.price+radius);}
    let low=Infinity,high=-Infinity;for(const p of priceRange){low=Math.min(low,p);high=Math.max(high,p);}
    const pad=zoom==='entry'&&tick?0:Math.max((high-low)*.07,tick||a.price*.0005);low=Math.max(0,low-pad);high+=pad;
    if(!(high>low)){low=a.price*.999;high=a.price*1.001;}
    const x=t=>L+cw*(t-a.ms)/(item.end-a.ms),y=p=>T+ch*(high-p)/(high-low),pl=n=>xinteger(n),part=[];
    const line=(x1,y1,x2,y2,c,more='')=>'<line x1="'+pl(x1)+'" y1="'+pl(y1)+'" x2="'+pl(x2)+'" y2="'+pl(y2)+'" stroke="'+c+'" '+more+'/>';
    const rect=(x1,y1,w,h,fill,more='')=>'<rect x="'+pl(x1)+'" y="'+pl(y1)+'" width="'+pl(Math.max(0,w))+'" height="'+pl(Math.max(0,h))+'" fill="'+fill+'" '+more+'/>';
    const text=(x1,y1,v,c=ink,more='')=>'<text x="'+pl(x1)+'" y="'+pl(y1)+'" fill="'+c+'" '+more+'>'+fesc(v)+'</text>';
    part.push('<defs><clipPath id="m14-clip"><rect x="'+L+'" y="'+T+'" width="'+cw+'" height="'+ch+'"/></clipPath><pattern id="m14-unknown" width="7" height="7" patternUnits="userSpaceOnUse"><path d="M0 7l7-7" stroke="#718195" stroke-opacity=".16"/></pattern></defs>');
    part.push(text(L,16,'ЦЕНА · '+a.ticker,axis,'font-size="10"'),text(W-R,16,'МСК · '+msk(a.ms).slice(0,10),axis,'text-anchor="end" font-size="10"'));
    const stepAim=(high-low)/(mobile?4.5:5.5),mag=10**Math.floor(Math.log10(stepAim)),step=Math.max(tick||0,mag*[1,2,2.5,5,10].find(f=>mag*f>=stepAim)||stepAim);
    for(let i=0,v=Math.ceil(low/step)*step;i<12&&v<=high;i++,v+=step){const pTick=tick?Number((Math.round(v/tick)*tick).toPrecision(14)):v;part.push(line(L,y(pTick),W-R,y(pTick),grid),text(L-5,y(pTick)+3,fmt(pTick),axis,'text-anchor="end" font-size="10"'));}
    for(let i=0,n=item.hours===1?4:item.hours===4?4:item.hours===12?4:item.hours===24?4:3;i<=n;i++){const t=a.ms+i/n*(item.end-a.ms),xx=x(t);part.push(line(xx,T,xx,B,grid),text(xx,B+16,(item.hours>=24?msk(t).slice(8,10)+'. ':'')+msk(t).slice(11,16),axis,'text-anchor="'+(i===0?'start':i===n?'end':'middle')+'" font-size="10"'));}
    part.push('<g clip-path="url(#m14-clip)">');
    const plotEnd=x(endLevels);
    if(m.ok&&(map||lines)&&strict&&cut<item.end)part.push(rect(plotEnd,T,W-R-plotEnd,ch,'url(#m14-unknown)'));
    let weightsMax=0;for(const c of cols){const stamp=c.ms??timeMs(c.t),pub=timeMs(c.availableAt);if(!finite(stamp)||stamp<a.ms||Math.max(stamp,pub??stamp)>=endLevels)continue;for(const z of c.cells||[])if(finite(z.intensity)&&y(z.price)>=T&&y(z.price)<=B)weightsMax=Math.max(weightsMax,z.intensity);}
    if(map&&m.ok&&!weighted){
      // Neutral outlines, NOT a quantity or a heat scale. Do not shade by
      // volume when the unit/ledger is unconfirmed.
      for(const z of l)if(y(z.price)>=T&&y(z.price)<=B)part.push(rect(L,y(z.price)-2,plotEnd-L,4,'none','stroke="#718095" stroke-opacity=".65"'));
    }
    const hitCols=[];
    if(map&&m.ok&&weighted){
      for(let j=0;j<cols.length;j++){
        const c=cols[j],ts=c.ms??timeMs(c.t),pub=timeMs(c.availableAt),nx=cols[j+1];
        if(!finite(ts)||ts<a.ms||ts>=endLevels)continue;
        // Never paint weight backward from a later publication. Unknown tick
        // availability is retrospective and never used by replay.
        const begin=pub===null?ts:Math.max(ts,pub),next=nx?.ms??timeMs(nx?.t);
        if(!finite(begin)||begin>=endLevels)continue;
        const maxSpan=item.tapeLabel?1000:300000,until=Math.min(endLevels,begin+maxSpan,next!==null&&next!==undefined?Math.max(begin,next):begin+maxSpan);
        if(!(until>begin))continue;const xx=x(begin),ww=Math.max(.65,x(until)-xx);
        if(c.oi===null||c.breakBefore)part.push(rect(xx,T,ww,ch,'url(#m14-unknown)'));
        if(c.breakBefore&&j>0){const prev=cols[j-1];const pms=prev.ms??timeMs(prev.t);if(finite(pms)&&ts-pms>maxSpan)part.push(rect(x(pms+maxSpan),T,xx-x(pms+maxSpan),ch,'url(#m14-unknown)'));}
        for(const z of c.cells||[]){
          if(!finite(z.price)||!finite(z.intensity)||z.intensity<=0||!finite(z.mass)||z.mass<=0)continue;
          const yy=y(z.price);
          if(yy<T||yy>B)continue;
          const opacity=.17+.83*Math.sqrt(z.intensity/(weightsMax||1));
          part.push(rect(xx,yy-3.5,ww,7,sideColor(z.side),'opacity="'+opacity.toFixed(3)+'"'));
        }
        hitCols.push({ms:begin,c});
      }
    }
    if(lines&&m.ok)for(const z of l){
      const yy=y(z.price);if(yy<T||yy>B)continue;
      part.push(line(L,yy,plotEnd,yy,sideColor(z.side),'stroke-dasharray="5 4" stroke-width="1" opacity=".8"'));
      if(cw>310)part.push(text(L+4,yy-2,(isLev(item)?direction(z.side)+' ':'')+levelTag(z),sideColor(z.side),'font-size="9"'));
    }
    for(const z of capital){
      const yy=y(z.price);if(yy<T||yy>B)continue;
      const name=capName(z),[color,dash]=capStyle[z.leverage];
      part.push('<g data-m17-capital-line data-m18-capital-leverage="'+z.leverage+'"><title>'+fesc(name+' · '+fmt(z.price)+' · '+capMargin(z))+'</title>'+line(L,yy,W-R,yy,color,'stroke-width="1.25" stroke-dasharray="'+dash+'" opacity=".9"')+'</g>');
    }
    // Close-only observed trace, broken on source gaps. Never invent quotes.
    let prev=null;for(const b of item.flow){
      if(!finite(b.closeMs)||!finite(b.c)){prev=null;continue;}
      if(prev&&!b.gapBefore&&b.closeMs-prev.closeMs===300000)part.push(line(x(prev.closeMs),y(prev.c),x(b.closeMs),y(b.c),'#a6b8c5','stroke-width="1.25"'));
      prev=b;
    }
    // For a large local fragment, bin visually equivalent symbols ONLY for
    // SVG performance. Keep the raw observations available to inspection.
    const bins=new Set();
    function dot(k,xx,yy,draw){const id=k+'|'+Math.round(xx/2)+'|'+Math.round(yy/2);if(!bins.has(id)){bins.add(id);part.push(draw());}}
    for(const {r,ms} of obs){
      const xx=x(ms),yy=y(r.price);if(xx<L||xx>W-R||yy<T||yy>B)continue;
      if(el('m01').checked&&r.reduction>0)dot('o',xx,yy,()=>'<circle cx="'+pl(xx)+'" cy="'+pl(yy)+'" r="2.2" fill="#accfc8"/>');
      if(el('m02').checked&&mark(r))dot('t',xx,yy,()=>'<path d="M'+pl(xx)+' '+pl(yy-8)+'l-5 8h10z" fill="none" stroke="#ffd28b" stroke-width="1.6"/>');
      if(el('rolling').checked&&rollingMark(r))dot('d',xx,yy,()=>'<path d="M'+pl(xx)+' '+pl(yy-5)+'l4 4-4 4-4-4z" fill="none" stroke="#cda7ff" stroke-width="1.6"/>');
    }
    const ay=y(a.price);part.push(line(L,ay,W-R,ay,'#d7e2ee','stroke-dasharray="2 5" opacity=".55"'),text(W-R-2,ay-3,'P₀ '+fmt(a.price),'#d7e2ee','font-size="10" text-anchor="end"'));
    if(freeze&&cut>a.ms)part.push(line(x(cut),T,x(cut),B,'#b4a57a','stroke-dasharray="3 4"'));
    part.push('</g>');plot.setAttribute('viewBox','0 0 '+W+' '+H);plot.innerHTML=part.join('');
    const lg=(color,c)=>'<span class="m14-key"><i style="background:'+color+'"></i>'+fesc(c)+'</span>';
    el('legend').innerHTML=[map&&weighted?lg('linear-gradient(90deg,#302924,#f2a76e)','Лонги · ≈ интенсивность'):'',map&&weighted?lg('linear-gradient(90deg,#202c3b,#7fb7f5)','Шорты · ≈ интенсивность'):'',map&&weighted&&weightsMax>0?'<span>Шкала окна: 0 … '+fmt(weightsMax*100)+'% условного I на корзину</span>':'',
      map&&!weighted&&l.length?lg('#69778c','Контур без веса'):'',lines&&l.length?(isLev(item)?'┄ Порог по плечу':'┄ Стресс-линия ГО'):'',el('m01').checked?'● ≈ Сокращение ОИ':'',el('m02').checked?'△ Кандидат M02':'',el('rolling').checked?'◇ Диагностика 48 M5':'',
      ...[...new Set(capital.map(z=>z.leverage))].map(n=>lg(capStyle[n][0],'Депозит · '+multiplier(n))),freeze?'┆ За окном снимка — только гипотеза':'',strict&&cut<item.end?'▧ M03/M04: за окном подтверждения ГО':'',map&&weighted?'▧ Разрыв данных':'','Светлая линия: закрытия M5'].filter(Boolean).map(x=>x.startsWith('<')?x:'<span>'+fesc(x)+'</span>').join('');
    state.render={a,obs,capital,hitCols:hitCols.sort(byTime),W,L,cw,low,high,T,B,item,plot};
    el('inspect').textContent=(item.freeze&&isOfficial(item.params)?'ГО зафиксировано на t₀. После '+timeLabel(cut)+' МСК параметры следующих баров не утверждаются. ':'')+
      'Наведите на карту или используйте ← →. M01 — интервал, а не цена отдельной сделки.';
  }
  function nearest(list,t){
    if(!list?.length)return null;
    let lo=0,hi=list.length;while(lo<hi){const mid=(lo+hi)>>1;if(list[mid].ms<t)lo=mid+1;else hi=mid;}
    const a=list[Math.max(0,lo-1)],b=list[Math.min(list.length-1,lo)];return Math.abs(a.ms-t)<=Math.abs(b.ms-t)?a:b;
  }
  let keyboardT=null;
  function inspect(t,priceAt){
    const R=state.render;if(!R)return;const {a,item}=R,at=bound(t,a.ms,item.end);
    const max=item.tapeLabel?1000:300000,raw=nearest(R.obs,at),oc=raw&&Math.abs(raw.ms-at)<=max?raw.r:null;
    // Hover never borrows a later cohort or carries a stale one across a gap.
    let lo=0,hi=R.hitCols.length;
    while(lo<hi){const j=(lo+hi)>>1;if(R.hitCols[j].ms<=at)lo=j+1;else hi=j;}
    const prior=lo?R.hitCols[lo-1]:null,column=prior&&at-prior.ms<=max?prior.c:null;
    const cell=column?.cells?.filter(z=>finite(z.price)&&finite(z.intensity)).sort((u,v)=>Math.abs(u.price-priceAt)-Math.abs(v.price-priceAt))[0];
    const cutoff=timeMs(item.params?.validTo);
    const nearby=(R.capital||[]).filter(z=>finite(priceAt)&&Math.abs(z.price-priceAt)<=5*(R.high-R.low)/(R.B-R.T)).sort((u,v)=>Math.abs(u.price-priceAt)-Math.abs(v.price-priceAt));
    const near=nearby.length?nearby.filter(z=>z.price===nearby[0].price).map(z=>capName(z)+' · '+fmt(z.price)+capWarning(z)).join(' / '):'';
    el('inspect').textContent=[
      a.ticker+' · '+timeLabel(at)+' МСК',finite(priceAt)?'Курсор '+fmt(priceAt):'',near?'Депозит: '+near:'',oc?'Ближайшее наблюдение '+dateShort(oc.t)+' · цена '+nc(oc.price)+' · '+(oc.oiKind==='interval_estimate'?'≈ ':'')+'ΔОИ '+nc(oc.deltaOi)+' ед. источника':'Нет наблюдения ОИ рядом',
      oc?.intervalStart?'Интервал '+dateShort(oc.intervalStart)+' → '+dateShort(oc.intervalEnd):'',oc?.publishedAt?'SYSTIME '+oc.publishedAt:'',
      oc?.sessionVerified===false?'Сессия не подтверждена':'',oc&&el('m02').checked?(mark(oc)||(!oc.candidate?'M02: нет достаточной базы':'M02: условия не совпали')):'',
      oc&&el('m02').checked&&mark(oc)?'z '+nc(oc.zOi)+' · RVOL '+nc(oc.rvol)+' · тело '+nc(oc.bodyTicks)+' / Q90 '+nc(oc.bodyQ90):'',
      oc&&el('rolling').checked?(rollingMark(oc)||(oc.rolling?.candidate?'48 M5: условия не совпали':'48 M5: нет базы')):'',
      cell?direction(cell.side)+(isLev(item)&&Array.isArray(cell.leverages)?' '+cell.leverages.map(multiplier).join('/'):'')+' · уровень '+fmt(cell.price)+' · ≈ '+fmt(cell.intensity*100)+'% условного I':'',
      column?'Покрытие ≈ '+nc(finite(column.coverage?.long)?column.coverage.long*100:null)+'% · неизвестно ≈ '+nc(column.unknown?.long):'',
      cell?.touched?'Касание модели ('+(item.tapeLabel?'наблюдалась цена':'диапазон M5')+'), не закрытие':'',
      column?.clockOnly?'≈ по часам M5':'',item.freeze&&cutoff!==null&&at>=cutoff?'ГО t₀ зафиксировано, не текущее':''
    ].filter(Boolean).join(' · ');
  }
  const pointerInspect=e=>{const r=state.render;if(!r)return;const box=r.plot.getBoundingClientRect(),X=(e.clientX-box.left)*r.W/(box.width||1),Y=(e.clientY-box.top)*(r.B+35)/(box.height||1);
    if(X<r.L||X>r.L+r.cw||Y<r.T||Y>r.B)return;keyboardT=r.a.ms+(X-r.L)/r.cw*(r.item.end-r.a.ms);inspect(keyboardT,r.high-(Y-r.T)/(r.B-r.T)*(r.high-r.low));};
  el('chart').addEventListener('pointermove',pointerInspect);el('chart').addEventListener('pointerdown',pointerInspect);
  el('chart').addEventListener('keydown',e=>{const r=state.render;if(!r||!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;e.preventDefault();
    let t=keyboardT??r.a.ms;t=e.key==='Home'?r.a.ms:e.key==='End'?r.item.end:t+(e.key==='ArrowLeft'?-1:1)*(r.item.tapeLabel?1000:300000);keyboardT=bound(t,r.a.ms,r.item.end);inspect(keyboardT,r.a.price);});
  d.querySelector('form').addEventListener('submit',apply);
  for(const k of ['map','lines','m01','m02','rolling','zoom'])el(k).addEventListener('change',()=>{keyboardT=null;render();if(k!=='zoom'&&state.current)updateNative();});
  for(const k of ['capitalLoss',...capChoices.map(n=>'capitalLossL'+n),...lossTiers.map(([k])=>'capitalLoss'+k)])el(k).addEventListener('change',()=>changeCapital());
  el('scenarios').onchange=()=>{const v=state.scenarios.find(x=>String(x.id)===el('scenarios').value);if(!v)return;state.current=v;refreshCapital(v);keyboardT=null;render();updateNative(true);};
  el('clear').onclick=()=>reset(readChart().ticker);
  function sourceCheck(){
    const s=readChart();
    if(s.ticker!==state.ticker||s.selected!==s.ticker){
      if(state.current||state.armed||d.open||state.busy||state.official)reset(s.ticker);return;
    }
    const p=blocker(s);
    if(state.current&&(state.current.rows!==s.rows||state.current.feedKind!==s.feed?.kind||state.current.feedLabel!==s.feed?.label)){
      reset(s.ticker);status('Источник или фрагмент изменился. Укажите новую точку.');return;
    }
    if(p){if(state.current||state.armed||state.busy){reset(s.ticker);}if(d.open)empty(p);}else if(d.open&&state.current&&!state.render)render();
  }
  $('#ticker')?.addEventListener('change',()=>{reset('');});
  $('#page')?.addEventListener('change',()=>{if($('#page').selectedIndex!==0&&state.armed){stopPick();if(!state.current)strip.hidden=true;else showStrip(state.visible?describe(state.current):'Карта скрыта.');}else if($('#page').selectedIndex===0)sourceCheck();});
  $('#tf')?.addEventListener('change',()=>{if(state.current||state.armed||state.busy)reset(readChart().ticker);});
  for(const k of ['si-feed-changed','si-v10-workspace-change'])window.addEventListener(k,sourceCheck);
  for(const [id,opts] of [['replay',{attributes:true,attributeFilter:['hidden']}],['count',{childList:true,characterData:true,subtree:true}]]){
    const z=document.getElementById(id);if(z)new MutationObserver(sourceCheck).observe(z,opts);
  }
  let raf=0,lastWidth=0;
  if(typeof ResizeObserver==='function')new ResizeObserver(()=>{const w=el('chart').clientWidth;if(!d.open||!state.current||w===lastWidth)return;lastWidth=w;
    if(!raf)raf=requestAnimationFrame(()=>{raf=0;if(d.open)render();});}).observe(el('chart'));
  d.addEventListener('close',()=>{keyboardT=null;});
  options.open=open;register();empty();buttons15();
})();
