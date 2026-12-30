/* Compact visual controls for the existing execution matrix. No data fetching,
   ingestion, trading, inferred OI, or storage of source/connection state. */
(() => {
  'use strict';
  const MODES = Object.freeze([
    ['volume','Объём','Объём всех исполнений, включая сделки без известной стороны.'],
    ['sides','Bid × Ask','Слева объём агрессивных продаж, справа объём агрессивных покупок.'],
    ['delta','Дельта','ΔV = Ask − Bid по сделкам с известной стороной.'],
    ['oi','ΔОИ','Сумма доступных изменений ОИ в сделках на уровне, не остаток позиций.'],
    ['combined','Комби','Слева направо: объём, дельта объёма, изменение ОИ.']
  ]);
  const GROUPS = ['0','1','2','5','10','20','50','100','200','500'];
  const HEAT = ['off','soft','normal'];
  const defaults = Object.freeze({mode:'combined',group:'0',heat:'normal'});
  const clean = v => ({
    mode:MODES.some(x=>x[0]===v?.mode)?v.mode:defaults.mode,
    group:GROUPS.includes(v?.group)?v.group:defaults.group,
    heat:HEAT.includes(v?.heat)?v.heat:defaults.heat
  });
  const symbol = v => typeof v==='string' && /^(?:(?:SI|CR)[HMUZ]\d{1,2}|CNYRUBF|USDRUBF)$/i.test(v)?v.toUpperCase():'';
  const keyFor = v => symbol(v)?'si-cluster:v10:footprint:'+symbol(v):null;
  function read(storage,k) {
    const key=keyFor(k);
    if(!key)return {...defaults};
    try {return clean(JSON.parse(storage?.getItem(key)||'null'));} catch {return {...defaults};}
  }
  function save(storage,k,v) {
    const key=keyFor(k);if(!key)return;
    try{storage?.setItem(key,JSON.stringify(clean(v)));}catch{/* restricted storage: controls still work */}
  }
  if(typeof document==='undefined'){globalThis.siVisualV10Math={defaults,clean,symbol,read,save,keyFor};return;}
  const by=id=>document.getElementById(id);
  const dlg=by('fp-pro'), nativeMode=by('fp-mode'),nativeGroup=by('fp-group'),matrix=by('fp-matrix');
  if(!dlg||!nativeMode||!nativeGroup||!matrix||by('v10-visual'))return;
  const section=document.createElement('section');
  section.id='v10-visual';section.setAttribute('aria-label','Вид кластеров: настройки ячеек Footprint');
  section.innerHTML='<div class="v10v-controls"><div class="v10v-modes" role="radiogroup" aria-label="Что показывать в ячейках" aria-controls="fp-matrix"></div>'+
    '<label class="v10v-field"><span>Шагов цены</span><select id="v10v-group" aria-controls="fp-matrix"></select></label>'+
    '<label class="v10v-field"><span>Заливка</span><select id="v10v-heat" aria-controls="fp-matrix"><option value="off">Нет</option><option value="soft">Мягкая</option><option value="normal">Обычная</option></select></label></div>'+
    '<div class="v10v-caption"><span id="v10v-caption"></span><details id="v10v-guide"><summary>Легенда</summary>'+
    '<p><b>Зелёный фон</b> означает перевес покупок, <b>розовый</b> — продаж. Яркость отражает объём относительно максимума в этой свече, не величину ΔОИ. Рамка POC — уровень максимального объёма в столбце.</p>'+
    '<p><b>Прочерк</b> — нет измерений; <b>0</b> — измеренный ноль; <b>*</b> — часть сделок без нужного поля. Пустая ячейка означает, что во фрагменте нет сделок по этой цене. Шаг объединяет соседние ценовые уровни по биржевому шагу.</p>'+
    '<p>ΔОИ берётся из загруженной ленты и зависит от способа её подготовки. Если при импорте была принята непрерывность, разность ОИ условна. Footprint не оценивает пропуски; отдельный режим «≈ между наблюдениями» находится в профиле ΔОИ.</p>'+
    '</details></div>';
  const bar=section.querySelector('.v10v-modes'), group=section.querySelector('#v10v-group'),heat=section.querySelector('#v10v-heat');
  const buttons=new Map();
  for(const [code,label,hint] of MODES){
    const button=document.createElement('button');button.type='button';button.textContent=label;button.title=hint;button.dataset.v10Mode=code;
    button.setAttribute('role','radio');button.setAttribute('aria-controls','fp-matrix');buttons.set(code,button);bar.append(button);
  }
  // Delegate grouping to the actual matrix; never display an unsupported step.
  for(const o of nativeGroup.options){if(!GROUPS.includes(o.value))continue;
    const e=document.createElement('option');e.value=o.value;e.textContent=o.value==='0'?'Авто':o.value;group.append(e);}
  by('fp-controls').before(section);
  nativeMode.closest('label')?.classList.add('v10v-mirrored');
  nativeGroup.closest('label')?.classList.add('v10v-mirrored');
  const launcher=document.createElement('button');launcher.id='v10-visual-open';launcher.type='button';
  launcher.textContent='Вид кластеров';launcher.setAttribute('aria-haspopup','dialog');launcher.setAttribute('aria-controls','fp-pro');
  launcher.title='Footprint: вид ячеек, шаг цены и интенсивность заливки';
  function mount(){const host=document.querySelector('#v10-workbar .v10-actions')||by('tools');if(host&&launcher.parentElement!==host)host.append(launcher);}
  mount();window.addEventListener('si-v10-workspace-ready',mount);
  let pref={...defaults},activeKey=null,ownChange=false,storage=null;
  try{storage=window.localStorage;}catch{}
  // A selected option may still be loading. Bind preferences to the actual chart.
  const actual=()=>symbol(typeof contract==='string'?contract:(window.siLocalFeed?.getState?.()?.ticker||by('fp-contract')?.textContent));
  function paint() {
    for(const [code,b] of buttons){const on=code===pref.mode;b.setAttribute('aria-checked',String(on));b.tabIndex=on?0:-1;}
    group.value=pref.group;heat.value=pref.heat;matrix.dataset.v10Heat=pref.heat;
    const msg=MODES.find(m=>m[0]===pref.mode)[2];
    by('v10v-caption').textContent=msg;
  }
  function applyNative(el,value) {
    if(el.value===value)return;
    el.value=value;if(el.value===value)el.dispatchEvent(new Event('change',{bubbles:true}));
  }
  function apply() {
    ownChange=true;
    try{applyNative(nativeMode,pref.mode);applyNative(nativeGroup,pref.group);}finally{ownChange=false;}
    paint();
  }
  function activate(){
    if(!dlg.open)return;
    const k=actual();
    if(activeKey!==k){activeKey=k;pref=read(storage,k);apply();}
  }
  function choose(field,value){
    activate();
    pref=clean({...pref,[field]:value});apply();save(storage,activeKey,pref);
  }
  for(const [code,btn] of buttons){
    btn.addEventListener('click',()=>choose('mode',code));
    btn.addEventListener('keydown',e=>{
      if(e.altKey||e.ctrlKey||e.metaKey||e.shiftKey)return;
      const pos=MODES.findIndex(x=>x[0]===code),n=MODES.length;
      const idx={ArrowRight:(pos+1)%n,ArrowLeft:(pos+n-1)%n,Home:0,End:n-1}[e.key];
      if(idx==null)return;e.preventDefault();const next=MODES[idx][0];buttons.get(next).focus();choose('mode',next);
    });
  }
  group.addEventListener('change',()=>choose('group',group.value));
  heat.addEventListener('change',()=>choose('heat',heat.value));
  function syncNative(){
    if(ownChange||!dlg.open)return;
    if(actual()!==activeKey){activate();return;}
    pref=clean({...pref,mode:nativeMode.value,group:nativeGroup.value});save(storage,activeKey,pref);paint();
  }
  nativeMode.addEventListener('change',syncNative);nativeGroup.addEventListener('change',syncNative);
  by('fp-fit')?.addEventListener('click',syncNative);
  launcher.addEventListener('click',()=>{window.siUpgradeActions?.footprint?.();activate();if(dlg.open)buttons.get(pref.mode)?.focus({preventScroll:true});});
  new MutationObserver(activate).observe(dlg,{attributes:true,attributeFilter:['open']});
  const contractLabel=by('fp-contract');if(contractLabel)new MutationObserver(activate).observe(contractLabel,{childList:true});
  window.addEventListener('si-feed-changed',activate);
  paint();activate();
})();