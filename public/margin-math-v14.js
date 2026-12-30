/* M03. One contract, one explicitly chosen P0/t0. No I/O, account data,
 * clock, defaults for market parameters or broker liquidation calculation.
 * Normalized tickValue is RUB per MINSTEP (never IMSTEPPRICE or a lot cost).
 * All tick counts, budget comparisons and ceil operations use rational arithmetic.
 * UI receives ordinary JSON, including exact decimal priceText/lossRubText.
 * Bare ISO date-time strings are exchange local (MSK); numeric times are epoch ms.
 * Official applicability is [max(asOf,validFrom),validTo); an observed snapshot
 * cannot be applied retrospectively. Manual params describe a counterfactual.
 */
(() => {
  'use strict';
  const DEFAULT = Object.freeze([.25,.5,.75,1,2]), DEFAULT_L=Object.freeze([2,3,4,5,6]), SIDES=['long','short'];
  const MAX_TICKS=BigInt(Number.MAX_SAFE_INTEGER), ZERO={n:0n,d:1n};
  const record=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
  const shortText=x=>typeof x==='string'&&x.trim()!==''&&x.length<=512;
  const absent=x=>x===undefined||x===null;
  const gcd=(a,b)=>{a=a<0n?-a:a;while(b!==0n){const t=a%b;a=b;b=t;}return a||1n;};
  const r=(n,d=1n)=>{if(d<0n){n=-n;d=-d;}const g=gcd(n,d);return {n:n/g,d:d/g};};
  const mul=(a,b)=>r(a.n*b.n,a.d*b.d), div=(a,b)=>r(a.n*b.d,a.d*b.n), sub=(a,b)=>r(a.n*b.d-b.n*a.d,a.d*b.d),add=(a,b)=>r(a.n*b.d+b.n*a.d,a.d*b.d);
  const eq=(a,b)=>a.n*b.d===b.n*a.d, lt=(a,b)=>a.n*b.d<b.n*a.d;
  // Bounded decimal grammar: no implicit JS coercion, hex, NaN, huge-power allocation.
  const re=/^([+-]?)(\d{1,38})(?:\.(\d{1,38}))?(?:[eE]([+-]?\d{1,2}))?$/;
  function dec(v){
    if(typeof v!=='number'&&typeof v!=='string')return null;
    if(typeof v==='number'&&!Number.isFinite(v))return null;
    const s=typeof v==='string'?v:String(v);if(s.length>72)return null;
    const m=re.exec(s.replace(/^([+-]?)\.(?=\d)/,(_,sign)=>sign+'0.'));if(!m)return null;
    const e=Number(m[4]||0);if(Math.abs(e)>38)return null;
    const scale=(m[3]||'').length-e;
    const n=BigInt((m[2]+(m[3]||'')))*(m[1]==='-'?-1n:1n);
    if(scale>=0)return r(n,10n**BigInt(scale));return r(n*10n**BigInt(-scale));
  }
  const pos=x=>x!==null&&x.n>0n, nonneg=x=>x!==null&&x.n>=0n;
  function decimalText(x){
    // Only terminating decimals are needed for quoted prices and RUB per tick.
    let d=x.d, a=0,b=0;while(d%2n===0n){d/=2n;a++;}while(d%5n===0n){d/=5n;b++;}if(d!==1n)return null;
    const k=Math.max(a,b);let n=x.n*(2n**BigInt(k-a))*(5n**BigInt(k-b));const neg=n<0n;if(neg)n=-n;
    let s=n.toString();if(k){s=s.padStart(k+1,'0');s=s.slice(0,-k)+'.'+s.slice(-k);}return (neg?'-':'')+s;
  }
  // Require that conversion to the public numeric API doesn't merge neighboring
  // grid prices. E.g. an exact string 9007199254740992.01 must never become .00.
  function exactNumber(x){const s=decimalText(x);if(s===null)return null;const n=Number(s),back=dec(n);return back&&eq(back,x)?n:null;}
  const approx=x=>{const n=Number(x.n)/Number(x.d);return Number.isFinite(n)?n:null;};
  const reStamp=/^(\d{4}-\d\d-\d\d)[T ]([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(?:\.(\d{1,9}))?)?(Z|[+-]\d\d:\d\d)?$/;
  function stamp(v){
    if(Number.isSafeInteger(v)&&Math.abs(v)<=8640000000000000)return BigInt(v)*1000000n;
    const m=typeof v==='string'&&reStamp.exec(v);if(!m)return null;
    const ds=Date.parse(m[1]+'T00:00:00Z');if(!Number.isFinite(ds)||new Date(ds).toISOString().slice(0,10)!==m[1])return null;
    const z=m[6]||'+03:00';if(z!=='Z'&&(+z.slice(1,3)>14||+z.slice(4)>59||(+z.slice(1,3)===14&&+z.slice(4)!==0)))return null;
    const n=Date.parse(m[1]+'T'+m[2]+':'+m[3]+':'+(m[4]||'00')+z);return Number.isFinite(n)?BigInt(n)*1000000n+BigInt((m[5]||'').padEnd(9,'0')):null;
  }
  const fail=(reason,message)=>({ok:false,reason,message,reference:null,tickSize:null,tickValue:null,kappa:null,notional:null,leverage:{long:null,short:null,base:null},marginBasis:null,provenance:null,levels:[],omitted:[],scenario:null,warnings:[message]});
  const rejected=(reason,message)=>({ok:false,reason,message,levels:[]});
  function calcLevel(anchorTicks,m,v,limitLo,limitHi,side,budget){
    // For nonpositive capital budget the model threshold is already reached at P0.
    const q=budget.n>0n?div(budget,v):ZERO,n=(q.n+q.d-1n)/q.d;
    if(n>MAX_TICKS)return {reason:'unsafe_tick_count'};
    const i=side==='long'?anchorTicks-n:anchorTicks+n;
    if(i<=0n)return {reason:'nonpositive_price'};if(i>MAX_TICKS)return {reason:'unsafe_tick_index'};
    const p=mul(r(i),m),loss=mul(r(n),v),price=exactNumber(p),lossRubText=decimalText(loss);
    if(price===null)return {reason:'unrepresentable_price'};
    return {side,price,priceText:decimalText(p),ticks:Number(n),lossRub:approx(loss),lossRubText,
      outsideLimits:!!((limitLo&&lt(p,limitLo))||(limitHi&&lt(limitHi,p)))};
  }
  function funded(s,ticker,t0){
    // Optional audited historical cashflows, not a quoted funding rate or future
    // projection. Positive RUB is income to that side. Never invent zero funding.
    if(absent(s.funding))return {long:null,short:null,label:'без учёта фандинга'};
    if(ticker!=='CNYRUBF'&&ticker!=='USDRUBF')return null;
    const f=s.funding,end=stamp(s.asOf);if(!record(f)||f.kind!=='published'||f.ticker!==ticker||f.perContract!==true||!shortText(f.source)||end===null||end<t0)return null;
    const pub=stamp(f.publishedAt),when=stamp(f.clearingAt),l=dec(f.longRub),h=dec(f.shortRub);
    if(pub===null||when===null||pub>end||when<=t0||when>end||l===null||h===null)return null;
    return {long:l,short:h,label:'учтён опубликованный фандинг, ₽/контракт',publishedAt:f.publishedAt,clearingAt:f.clearingAt,source:f.source};
  }
  function capital(s,opts){
    if(absent(s))return null;
    if(!record(s))return rejected('invalid_scenario','Нужны явные параметры сценария капитала.');
    const {ticker,t0,N,v,m,ix,lo,hi}=opts;
    if(!absent(s.asOf)&&(stamp(s.asOf)===null||stamp(s.asOf)<t0))return rejected('invalid_scenario_time','Конец сценария не может предшествовать t₀.');
    if(s.variableMaintenance===true||s.variableTickValue===true)return rejected('variable_parameters','Переменные стоимость шага или порог: формула постоянных параметров неприменима.');
    const direct=!absent(s.equityRub),lever=!absent(s.leverage)||!absent(s.reserveRub);
    if(direct===lever)return rejected('equity_required','Укажите либо капитал, либо условное плечо и резерв.');
    let E;
    if(direct){E=dec(s.equityRub);if(!nonneg(E))return rejected('invalid_equity','Капитал должен быть неотрицательным.');}
    else{const L=dec(s.leverage),R=dec(s.reserveRub);if(!N||!pos(L)||!nonneg(R))return rejected('invalid_leverage','Для условного плеча нужны подтверждённая шкала номинала, положительное L и явный резерв.');E=add(div(N,L),R);}
    if(absent(s.maintenanceRub))return rejected('maintenance_required','Остаток капитала H не задан: доступна только стресс-шкала.');
    let fees=null;if(!absent(s.feesRub)){fees=dec(s.feesRub);if(!nonneg(fees))return rejected('invalid_fees','Расходы задаются в рублях на контракт и не могут быть отрицательными.');}
    const funding=funded(s,ticker,t0);if(!funding)return rejected('invalid_funding','Для учёта фандинга нужны опубликованный поток на контракт и подтверждённый момент клиринга в интервале.');
    const out={ok:true,reason:null,equityRub:approx(E),feesRub:fees?approx(fees):null,feesLabel:fees?'с учётом заданных расходов':'без учёта расходов',fundingLabel:funding.label,evaluatedAt:s.asOf??opts.anchorTime,fundingRecordedAt:funding.publishedAt??null,fundingClearingAt:funding.clearingAt??null,fundingSource:funding.source??null,levels:[],omitted:[],label:'Гипотетический порог капитала, не ликвидация брокера.'};
    for(const side of SIDES){const hInput=record(s.maintenanceRub)?s.maintenanceRub[side]:s.maintenanceRub;if(absent(hInput))continue;
      const H=dec(hInput);if(!nonneg(H))return rejected('invalid_maintenance','Остаток капитала H должен быть неотрицательным.');
      const B=add(sub(sub(E,H),fees||ZERO),funding[side]||ZERO),level=calcLevel(ix,m,v,lo,hi,side,B);
      if(level.reason){out.omitted.push({side,reason:level.reason});continue;}
      out.levels.push({...level,budgetRub:approx(B),alreadyReached:B.n<=0n,maintenanceRub:approx(H),fundingRub:funding[side]?approx(funding[side]):null});
    }
    if(!out.levels.length){out.ok=false;out.reason=out.omitted.length?'no_admissible_scenario_price':'maintenance_required';}
    return out;
  }
  const ratioText=x=>x.n.toString()+'/'+x.d.toString();
  const amountText=x=>decimalText(x)??ratioText(x);
  // V17 isolated, one-contract capital-loss geometry. This is intentionally a
  // separate result: never put these prices in the GO/heat-map mass buckets.
  const LOSS_SHARES=[[r(1n,10n),'10%'],[r(1n,4n),'25%'],[r(1n,3n),'⅓'],[r(1n,2n),'50%'],[r(3n,4n),'75%'],[r(1n),'100%']];
  const LOSS_LABEL='Гипотетическая потеря доли начального капитала на один контракт, без комиссий и фандинга. Это не цена ликвидации: брокер может закрыть позицию раньше. Исполнение по этим ценам не гарантировано.';
  const wantsLoss=i=>record(i)&&Object.prototype.hasOwnProperty.call(i,'capitalLossLeverage');
  function emptyLoss(raw,reason,message){
    const L=dec(raw);
    return {ok:false,reason,message,label:LOSS_LABEL,leverage:pos(L)?exactNumber(L):null,capitalRub:null,capitalRubText:null,levels:[],omitted:[]};
  }
  function capitalLoss(rawL,{N,m,v,ix,lo,hi,base,raw,directional,manual}){
    const L=dec(rawL),out=emptyLoss(rawL,null,null);
    if(!pos(L)||out.leverage===null)return {...out,reason:'invalid_capital_loss_leverage',message:'Для потерь капитала задайте положительное числовое плечо.'};
    if(!N)return {...out,reason:'notional_unconfirmed',message:'Не подтверждён линейный рублёвый номинал с нулевым смещением.'};
    const E=div(N,L),leverage=out.leverage;
    out.capitalRub=approx(E);out.capitalRubText=amountText(E);
    if(manual)out.label='Ручные параметры, не историческое ГО биржи. '+out.label;
    for(const side of SIDES){
      // A caller may independently display legacy GO fractions (whose original
      // directional admission rule was looser). Never borrow their Lmax.
      const dir=directional&&raw[side],go=dir||base,basis=dir?'directional':'base';
      if(!go){out.omitted.push({side,leverage,reason:'no_side_margin'});continue;}
      const buffer=sub(E,go);
      if(buffer.n<0n){out.omitted.push({side,leverage,reason:'leverage_exceeds_max'});continue;}
      for(const [share,lossLabel] of LOSS_SHARES){
        const T=mul(E,share),level=calcLevel(ix,m,v,lo,hi,side,T);
        if(level.reason){out.omitted.push({side,leverage,lossLabel,reason:level.reason});continue;}
        out.levels.push({...level,leverage,lossShare:approx(share),lossShareExact:ratioText(share),lossLabel,
          capitalRub:out.capitalRub,capitalRubText:out.capitalRubText,thresholdRub:approx(T),thresholdRubText:amountText(T),
          marginRub:approx(go),basis,zeroMarginBuffer:buffer.n===0n});
      }
    }
    out.ok=out.levels.length>0;
    if(out.levels.some(l=>l.zeroMarginBuffer))out.label+=' При равенстве капитала и ГО запас уже нулевой у цены входа; линии потерь остаются условными.';
    if(!out.ok){const same=out.omitted.every(z=>z.reason===out.omitted[0]?.reason);out.reason=same&&out.omitted.length?out.omitted[0].reason:'no_admissible_capital_loss_levels';
      out.message=out.reason==='leverage_exceeds_max'?'Плечо выше разрешённого выбранным ГО на момент входа.':'Для заданного плеча, ГО и ценовой сетки нет допустимых уровней потери капитала.';}
    return out;
  }
  // V18: each alternative takes the SAME entire starting deposit D, not a
  // separate one-contract equity. Ideal continuous quantity Q=D*L/N with
  // N = contract notional at P0. Loss/D = Q * ticks * v / D, so D cancels.
  // Normalizing internally via N/L reuses the audited exact adverse-tick
  // rounding and needs neither a fictitious deposit in RUB nor rounded lots.
  const wantsGrid=i=>record(i)&&Object.prototype.hasOwnProperty.call(i,'capitalLossLeverages');
  // Exact fractions of the same initial deposit: keep the v17 scalar API unchanged.
  const FULL_DEPOSIT_SHARES=[[r(3n,100n),'3%'],[r(1n,20n),'5%'],...LOSS_SHARES];
  const GRID_LABEL='Каждый сценарий отдельно использует весь один и тот же начальный депозит D при общей цене входа. Номинал позиции = D × плечо. Доли потери считаются от исходного D и не суммируются. Это модель без округления количества контрактов, пополнений, комиссий и фандинга. ГО зафиксировано на момент входа; это не цена ликвидации.';
  const emptyGrid=(reason,message)=>({ok:false,reason,message,label:GRID_LABEL,depositBasis:'same-full-initial-deposit',leverages:[],scenarios:[],byLeverage:{},levels:[],omitted:[]});
  function fullDepositGrid(items,{N,m,v,ix,lo,hi,base,raw,directional,manual}){
    if(!Array.isArray(items)||!items.length||items.length>32)return emptyGrid('invalid_capital_loss_leverages','Выберите от одного до 32 разных положительных плеч.');
    const unique=new Set(),parsed=[];
    for(const item of items){
      const L=dec(item),value=pos(L)?exactNumber(L):null;
      if(value===null)return emptyGrid('invalid_capital_loss_leverages','Плечо должно быть положительным числом.');
      const key=ratioText(L);
      if(unique.has(key))return emptyGrid('duplicate_capital_loss_leverages','Повтор плеча не создаёт ещё одну позицию.');
      unique.add(key);parsed.push({L,value});
    }
    if(!N)return emptyGrid('notional_unconfirmed','Для сравнения нужна подтверждённая линейная рублёвая шкала без смещения.');
    const g=emptyGrid(null,null);
    if(manual)g.label='Ручные параметры, не историческое ГО биржи. '+g.label;
    for(const {L,value:leverage} of parsed){
      const E=div(N,L),s={ok:false,reason:null,message:null,leverage,positionNotionalMultiple:leverage,depositBasis:g.depositBasis,sideStatus:{},levels:[],omitted:[]};
      for(const side of SIDES){
        const directionalGo=directional&&raw[side],go=directionalGo||base,basis=go?(directionalGo?'directional':'base'):null;
        const buffer=go?sub(E,go):null,entryFeasible=buffer?buffer.n>=0n:null;
        const status={entryFeasible,reason:go?(entryFeasible?null:'leverage_exceeds_max'):'no_side_margin',
          basis,marginRubPerContract:go?approx(go):null,marginRubPerContractText:go?decimalText(go):null,
          maxLeverage:go?approx(div(N,go)):null,maxLeverageExact:go?ratioText(div(N,go)):null,
          marginShareAtEntryExact:go?ratioText(div(go,E)):null,zeroMarginBuffer:buffer?buffer.n===0n:null};
        s.sideStatus[side]=status;
        for(const [share,lossLabel] of FULL_DEPOSIT_SHARES){
          const level=calcLevel(ix,m,v,lo,hi,side,mul(E,share)),lossShareExact=ratioText(share);
          if(level.reason){const z={side,leverage,lossLabel,lossShareExact,entryFeasible,reason:level.reason};s.omitted.push(z);g.omitted.push(z);continue;}
          const actual=mul(r(BigInt(level.ticks)),v),realized=div(actual,E),move=div(share,L);
          const marginState=go===null?'unknown':!entryFeasible?'entry-infeasible':lt(actual,buffer)?'before':eq(actual,buffer)?'at':'after';
          const row={side,leverage,price:level.price,priceText:level.priceText,ticks:level.ticks,outsideLimits:level.outsideLimits,
            lossLabel,lossShare:approx(share),lossShareExact,idealAdverseMoveShare:approx(move),idealAdverseMoveShareExact:ratioText(move),
            realizedLossShare:approx(realized),realizedLossShareExact:ratioText(realized),
            entryFeasible,marginState,marginStatus:marginState,basis,zeroMarginBuffer:status.zeroMarginBuffer};
          s.levels.push(row);g.levels.push(row);
        }
      }
      s.ok=s.levels.length>0;
      if(!s.ok){s.reason='no_representable_loss_prices';s.message='Нет положительных представимых цен для выбранных уровней.';}
      g.leverages.push(leverage);g.scenarios.push(s);g.byLeverage[String(leverage)]=s;
    }
    g.ok=g.levels.length>0;
    if(!g.ok){g.reason='no_representable_loss_prices';g.message='Нет положительных представимых цен на сетке.';}
    return g;
  }
  function compute(input){
    const mode=record(input)?input.levelMode:undefined;
    if(mode!==undefined&&!['fraction','fractions','leverage'].includes(mode))return errorShape(fail('invalid_level_mode','Неизвестный режим уровней.'),null,input);
    const levelMode=mode==='leverage'?'leverage':'fraction';
    const out=geometry(input,levelMode);
    return out.reference?out:errorShape(out,levelMode,input);
  }
  function errorShape(out,levelMode,input){
    const none=()=>({base:null,long:null,short:null});
    return {...out,...(wantsGrid(input)?{capitalLossGrid:out.capitalLossGrid??emptyGrid(out.reason,out.message)}:{}),...(wantsLoss(input)?{capitalLoss:emptyLoss(input.capitalLossLeverage,out.reason,out.message)}:{}),levelMode,maxLeverage:none(),maxLeverageExact:none(),maxLeverageBasis:{long:null,short:null}};
  }
  function geometry(input,levelMode){
    if(!record(input))return fail('invalid_request','Не заданы параметры сценария.');
    const {ticker,price,anchorTime,params:p}=input;
    if(typeof ticker!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,31}$/.test(ticker))return fail('ticker_required','Выберите конкретный контракт.');
    const P=dec(price),t0=stamp(anchorTime);if(!pos(P)||t0===null)return fail('anchor_required','Выберите положительную цену P₀ и время t₀.');
    if(!record(p)||p.ticker!==ticker)return fail('parameters_missing','Нет параметров для выбранного контракта.');
    const official=p.sourceKind==='official'||p.sourceKind==='archive',manual=p.sourceKind==='manual';
    if(!official&&!manual)return fail('unknown_source','Источник параметров не подтверждён.');
    const warnings=[];
    if(official){
      if(!absent(p.board)&&p.board!=='RFUD')return fail('incompatible_board','Параметры взяты не для торгового режима RFUD.');
      const a=stamp(p.asOf),b=stamp(p.validFrom),c=stamp(p.validTo);
      if(!shortText(p.source)||a===null||b===null||c===null||b>=c||a>=c)return fail('invalid_validity','Нужны источник, момент доступности и интервал действия параметров.');
      const extra=['publishedAt','observedAt','imTime'].filter(k=>!absent(p[k])).map(k=>stamp(p[k]));
      if(extra.some(t=>t===null))return fail('invalid_validity','Временные метки источника некорректны.');
      if(t0<a||t0<b||extra.some(t=>t>t0))return fail('not_yet_known','На момент t₀ эти параметры ещё не были известны или не действовали.');
      if(t0>=c||p.stale===true)return fail('expired','На момент t₀ действие подтверждённого снимка истекло.');
    }else warnings.push('Ручные параметры: гипотетический сценарий, не историческое ГО биржи.');
    if(p.variableTickValue===true||p.variableTickSize===true||p.linearRuble===false||[p.tickValueCurrency,p.currency].some(c=>!absent(c)&&!['SUR','RUB','RUR'].includes(c)))return fail('incompatible_scale','Нужны постоянные шаг и рублёвая стоимость шага одного линейного контракта.');
    const m=dec(p.tickSize),v=dec(p.tickValue);if(!pos(m)||!pos(v)||exactNumber(m)===null||exactNumber(v)===null)return fail('invalid_tick','Нужны положительные MINSTEP и STEPPRICE (₽ за шаг на контракт).');
    const j=div(P,m);if(j.d!==1n)return fail('off_grid','Выбранная цена P₀ не кратна шагу. Задайте действительную цену без округления.');
    if(j.n>MAX_TICKS||exactNumber(P)===null)return fail('unsafe_anchor','Точность цены P₀ или номера тика не представима.');
    const ix=j.n;
    const lo=absent(p.lowerLimit)?null:dec(p.lowerLimit),hi=absent(p.upperLimit)?null:dec(p.upperLimit);
    if((!absent(p.lowerLimit)&&!nonneg(lo))||(!absent(p.upperLimit)&&!pos(hi))||(lo&&hi&&lt(hi,lo)))return fail('invalid_limits','Ценовые лимиты некорректны.');
    const byLeverage=levelMode==='leverage';
    // The existing fraction API tolerated absent status with a risk category.
    // Leverage bands on exchange data require explicitly verified sides; if
    // absent, use only a labelled actual base margin (or omit that side).
    const rawDirectional=manual||(shortText(p.riskCategory)&&(absent(p.sideStatus)||p.sideStatus==='verified'));
    const canDirectional=rawDirectional&&(!byLeverage||manual||p.sideStatus==='verified');
    const base=dec(p.baseMargin),raw={long:dec(p.longMargin),short:dec(p.shortMargin)};
    if((!absent(p.baseMargin)&&!pos(base))||SIDES.some(s=>!absent(p[s+'Margin'])&&!pos(raw[s])))return fail('invalid_margin','ГО должно быть положительным числом в рублях на один контракт.');
    if(!canDirectional&&SIDES.some(s=>!!raw[s]))warnings.push('ГО по сторонам без подтверждения параметров и категории риска не использовано.');
    const source={};for(const side of SIDES){if(canDirectional&&raw[side])source[side]={val:raw[side],basis:'directional'};else if(base)source[side]={val:base,basis:'base'};}
    const k=div(v,m),N=p.linearRuble===true&&p.zeroOffset===true?mul(r(ix),v):null;
    // Grid validity is separate from the legacy GO overlay. Usable contract
    // geometry without confirmed GO yields mathematical prices marked unknown.
    const lossOpts={N,m,v,ix,lo,hi,base,raw,directional:manual||(shortText(p.riskCategory)&&p.sideStatus==='verified'),manual};
    const gridSidecar=wantsGrid(input)?{capitalLossGrid:fullDepositGrid(input.capitalLossLeverages,lossOpts)}:{};
    const legacyFail=(reason,message)=>({...fail(reason,message),...gridSidecar});
    if(!SIDES.some(s=>source[s]))return legacyFail('no_margin','Нет действительного базового ГО или ГО направления с категорией риска.');
    if(byLeverage&&!N)return legacyFail('notional_unconfirmed','Для плеча нужен подтверждённый линейный рублёвый номинал с нулевым смещением или явно заданное ручное допущение.');
    const values=byLeverage?(input.leverages===undefined?DEFAULT_L:input.leverages):(absent(input.fractions)?DEFAULT:input.fractions);
    const bad=byLeverage?'invalid_leverages':'invalid_fractions';
    if(!Array.isArray(values)||values.length===0||values.length>32)return legacyFail(bad,byLeverage?'Укажите от 1 до 32 различных положительных плеч.':'Нужны 1–32 различные положительные доли ГО.');
    const grid=[],set=new Set();for(const item of values){
      const x=dec(item);if(!pos(x)||exactNumber(x)===null)return legacyFail(bad,byLeverage?'Плечо должно быть положительным представимым числом.':'Доля ГО должна быть положительным числом.');
      const id=ratioText(x);if(set.has(id))return legacyFail(byLeverage?'duplicate_leverages':'duplicate_fractions',byLeverage?'Повтор плеча не является отдельным сценарием.':'Повтор доли ГО не является отдельным сценарием.');set.add(id);grid.push(x);
    }
    const margins={base,long:source.long?.val??null,short:source.short?.val??null};
    const max={},maxExact={};for(const key of ['base',...SIDES]){
      const cap=N&&margins[key]?div(N,margins[key]):null;
      max[key]=cap?approx(cap):null;maxExact[key]=cap?ratioText(cap):null;
    }
    const kinds=new Set(Object.values(source).map(s=>s.basis)),basis=kinds.size===1?[...kinds][0]:'mixed';
    if(kinds.has('base'))warnings.push('Базовое ГО без разбивки по направлениям; линии показывают условный убыток, не стоп-аут.');
    // maxLeverage is a rounded display number; exact ratio and source are
    // exposed for verification. A dynamic maximum is never inserted as a band.
    if(byLeverage)warnings.push('Порог остатка капитала до выбранного ГО при постоянных параметрах. Не цена ликвидации брокера; без комиссий и фандинга.');
    const out={ok:true,reason:null,message:null,levelMode,maxLeverage:max,maxLeverageExact:maxExact,maxLeverageBasis:{long:source.long?.basis??null,short:source.short?.basis??null},reference:{ticker,price:exactNumber(P),priceText:decimalText(P),anchorTime}, tickSize:exactNumber(m),tickValue:exactNumber(v),kappa:approx(k),notional:N?approx(N):null,notionalText:N?decimalText(N):null,
      leverage:{base:base&&N?approx(div(N,base)):null,long:rawDirectional&&raw.long&&N?approx(div(N,raw.long)):null,short:rawDirectional&&raw.short&&N?approx(div(N,raw.short)):null},marginBasis:basis,
      provenance:{sourceKind:p.sourceKind,source:shortText(p.source)?p.source.trim():'Ручной сценарий',asOf:official?p.asOf:null,validFrom:official?p.validFrom:null,validTo:official?p.validTo:null,riskCategory:shortText(p.riskCategory)?p.riskCategory:null},levels:[],omitted:[],scenario:null,warnings};
    for(const x of grid){
      // E = contract notional / hypothetical leverage. Never round RUB,
      // Lmax or the threshold before deciding admission and grid direction.
      const E=byLeverage?div(N,x):null, key=byLeverage?{leverage:exactNumber(x)}:{fraction:exactNumber(x)};
      for(const side of SIDES){const src=source[side];
        if(!src){out.omitted.push({...key,side,reason:'no_side_margin'});continue;}
        const B=byLeverage?sub(E,src.val):mul(src.val,x);
        if(byLeverage&&B.n<0n){out.omitted.push({...key,side,reason:'leverage_exceeds_max'});continue;}
        const level=calcLevel(ix,m,v,lo,hi,side,B);
        if(level.reason){out.omitted.push({...key,side,reason:level.reason});continue;}
        out.levels.push({...level,...key,basis:src.basis,marginRub:approx(src.val),marginRubText:decimalText(src.val),
          ...(byLeverage?{capitalRub:approx(E),capitalRubText:amountText(E),budgetRub:approx(B),budgetRubText:amountText(B),alreadyReached:B.n===0n}:{})});
      }
    }
    Object.assign(out,gridSidecar);
    if(wantsLoss(input))out.capitalLoss=capitalLoss(input.capitalLossLeverage,lossOpts);
    out.scenario=capital(input.scenario,{ticker,t0,anchorTime,N,v,m,ix,lo,hi});
    if(!out.levels.length){out.ok=false;out.reason='no_admissible_levels';out.message=byLeverage?'Для выбранного плеча и доступного ГО нет допустимых уровней.':'В пределах положительных представимых цен сценарных уровней нет.';warnings.push(out.message);}
    return out;
  }
  globalThis.siMarginMathV14=Object.freeze({compute});
})();
