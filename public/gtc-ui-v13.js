/* Phase A indicators. This file owns chart presentation and explicit level selection.
   Sources, mathematical definitions and model eligibility are owned by separate modules.
   Never change the chart, create orders, use persisted anchors or infer counterparties. */
(() => {
  'use strict';
  const colors=['#73d8cb','#acb8ff','#ffc67f','#fc9ab3'];
  const groups=['ФИЗ лонг','ФИЗ шорт','ЮР лонг','ЮР шорт'];
  const sameKeyView=(key,label,unit,opt={})=>({id:key,title:label,keys:[key],labels:[label],colors,unit,...opt});
  const multi=(key,title,unit,fields,labels,extra={})=>({id:key,title,keys:fields,labels,colors,unit,...extra});
  const group=(key,title,unit,extra={})=>multi(key,title,unit,groups.map((_,j)=>key+'.'+j),groups,{...extra});
  const pair=(key,title,unit,extra={})=>multi(key,title,unit,[key+'.0',key+'.1'],groups.slice(0,2),extra);
  const event=(key,label,entries,opt={})=>sameKeyView(key,label,'состояние',{states:entries,...opt});
  // Code, marker lane, readable state. Zero denotes an observed neutral state, never absence.
  const matrix=[['down_down',-2,'Цена ↓ · ОИ ↓'],['down_up',-1,'Цена ↓ · ОИ ↑'],['neutral',0,'Без направления'],['up_down',1,'Цена ↑ · ОИ ↓'],['up_up',2,'Цена ↑ · ОИ ↑']];
  const impulse=[['oi_cut_spike',-1,'Сокращение ОИ · всплеск объёма'],['none',0,'Нет события'],['oi_up_vol_flat_down',1,'ОИ ↑ · объём не вырос'],['oi_up_vol_up',2,'ОИ ↑ · объём вырос']];
  const momentum=[['cut',-1,'Ускоренное сокращение ОИ'],['none',0,'Нет события'],['build',1,'Ускоренный набор ОИ']];
  const yesno=[[false,0,'Нет события'],[true,1,'Есть событие']];
  const direction=[[-1,-1,'Преобладают продажи'],[0,0,'Баланс'],[1,1,'Преобладают покупки']];
  const agrees=[[-1,-1,'Противоположные знаки'],[0,0,'Нулевой знак'],[1,1,'Одинаковые знаки']];
  const relation=[['opposed',-1,'Поток против стороны'],['neutral',0,'Баланс потока'],['aligned',1,'Поток по стороне']];
  const build=(id,title,group,hint,views)=>[id,{id,title:id+' · '+title,group,hint,views}];
  const F='GTC Поток',G='GTC ФИЗ/ЮР',L='Лаборатория';
  const desc='По всему семейству FUTOI, не по цене и не по отдельным участникам.';
  const signed={signed:true}, hist={signed:true,bars:true}, frac='доля', lot='контр.', idx='индекс';
  const modes=Object.fromEntries([
    build('F01','Дельта и дисбаланс',F,'Дельта и CVD в контрактах; дисбалансы объёма и числа сделок показываются отдельно.',[
      sameKeyView('delta','Дельта объёма',lot,hist),multi('imbVol','Дисбалансы','%',['imbVol','imbTrades'],['По объёму','По числу сделок'],{signed:true,displayScale:100}),sameKeyView('cvd','Накопленная дельта',lot,signed)]),
    build('F02','Средний размер сделки',F,'Объём стороны / число сделок стороны. Лог-асимметрия сравнивает средние размеры.',[
      multi('avgBuy','Размер по сторонам','контр./сделка',['avgBuy','avgSell'],['Покупка','Продажа']),sameKeyView('asym','Лог-асимметрия','ln',signed)]),
    build('F03','Относительный объём',F,'Сезонная база: медиана объёма этого времени за 20 предыдущих наблюдавшихся дат. Скользящая: среднее до 48 прошлых M5. Минимум 12 наблюдений; базы не подменяют друг друга.',[
      multi('rvol','Отношение к базам','×',['rvol','rollingRvol'],['Сезонный RVOL','Скользящий RVOL']),
      multi('rvolN','Наблюдения в базе','набл.',['rvolN','rollingRvolN'],['Сезонная','Скользящая'])]),
    build('F04','Нормированный ОИ',F,'z относительного изменения ОИ по тому же времени и z уровня ОИ по скользящей базе до 72 M5. Минимум 12 наблюдений; при постоянной базе оценки нет.',[
      multi('zOi','Отклонения','z',['zOi','zLevel'],['ΔОИ','Уровень ОИ'],signed),
      multi('zOiN','Наблюдения в базе','набл.',['zOiN','zLevelN'],['Для ΔОИ','Для ОИ'])]),
    build('F05','Цена × открытый интерес',F,'Четыре сочетания знаков изменения цены и ОИ. Нулевое изменение даёт нейтральное состояние.',[
      event('oiPriceState','Цена × ОИ',matrix),sameKeyView('deltaOi','Изменение ОИ','ед. ОИ',hist)]),
    build('F06','Импульсы ОИ и объёма',F,'Названия описывают изменение ОИ и объёма, а не действие определённой группы участников.',[
      event('oiVolumeState','Событие ОИ и объёма',impulse),event('momentum','Ускорение ОИ',momentum),
      sameKeyView('oiStreak','Длина серии ОИ','бар.',signed),event('streakMark','Метка серии',yesno),sameKeyView('deltaTotalVol','Изменение объёма',lot,hist)]),
    build('F07','Прокси поглощения',F,'Лаборатория. Сильный дисбаланс при слабом ценовом отклике, а не доказанная пассивная заявка.',[
      multi('absorption','Интенсивность по базам',idx,['absorption','absorptionRolling'],['Сезонная база','Скользящая база']),event('absorptionDirection','Сторона дисбаланса',direction),event('responseAgreement','Цена и дисбаланс',agrees)]),
    build('F08','Ценовой отклик λ',F,'Лаборатория. Наклон регрессии изменения цены на дельту объёма; это наблюдаемая связь, не причина.',[
      sameKeyView('lambda','Наклон λ','тик / 100 контр.',signed),sameKeyView('lambdaSE','Стандартная ошибка','тик / 100 контр.'),sameKeyView('lambdaR2','R²',frac),sameKeyView('lambdaN','Наблюдения','бар.')]),
    build('F09','Стресс потока',F,'Лаборатория. Безразмерная оценка напряжённости потока; знак направленной оценки задаёт дисбаланс объёма.',[
      multi('stress','Сезонная база',idx,['stress','stressSigned'],['Напряжённость','Со знаком'],signed),multi('stressRolling','Скользящая база',idx,['stressRolling','stressSignedRolling'],['Напряжённость','Со знаком'],signed)]),
    build('G01','Из чего сложилось ΔQ',G,'ΔQ = E + I. E отражает изменение числа держателей, I — изменение среднего размера позиции. '+desc,[
      group('E','Эффект числа держателей E',lot,signed),group('I','Эффект размера I',lot,signed),group('dQ','Изменение контрактов ΔQ',lot,signed),
      group('dN','Изменение числа держателей','держ.',signed),group('avgQ','Средний размер','контр./держ.'),group('logSize','Изменение лог-размера','Δln',signed),...groups.map((label,j)=>multi('effects'+j,label+': ΔQ = E + I',lot,['dQ.'+j,'E.'+j,'I.'+j],['Изменение ΔQ','Число E','Размер I'],signed))]),
    build('G02','Укрупнение и поток',G,'Обученные пороги только для сторон ФИЗ семейства Si после даты обучения локальной модели. 0 = порог не пройден; — = нет расчёта. Сырые события не обучены. Поток относится к выбранному контракту, а не ко всем позициям семейства.',[
      pair('largeScore','Укрупнение по порогу Si','лог-%'),group('growthCandidate','Рост Q без роста держателей','состояние',{states:yesno}),
      group('controlCandidate','Рост Q и числа держателей','состояние',{states:yesno}),pair('largeThreshold','Пороги Si','Δln'),
      pair('flowRelation','Поток при укрупнении','состояние',{states:relation}),sameKeyView('context.imbVol','Дисбаланс того же M5','%',{signed:true,displayScale:100}),
      sameKeyView('context.zOi','ΔОИ того же M5','z',signed),sameKeyView('context.rvol','Сезонный RVOL того же M5','×'),
      sameKeyView('context.absorption','Прокси поглощения M5',idx),event('context.priceOi','Цена × ОИ того же M5',matrix)]),
    build('G03','Координаты позиций',G,'C, N и R — разложение изменений семейных позиций. Это не идентификация сделок или контрагентов. '+desc,[
      multi('C','Компоненты C / N / R',lot,['C','N','R'],['C · изменение ОИ','N · нетто ФИЗ','R · сдвиг валовой позиции ФИЗ'],signed),group('dQ','Изменение контрактов ΔQ',lot,signed)]),
    build('G04','Границы распределения',G,'Возможные, а не наблюдавшиеся распределения. HHI ограничен снизу и сверху при известных числах контрактов и держателей. '+desc,[
      multi('xMin','Диапазон ФИЗ ↔ ФИЗ',lot,['xMin','xMax'],['Нижняя граница','Верхняя граница']),sameKeyView('width','Ширина диапазона',lot),
      sameKeyView('count','Допустимые таблицы','вариантов'),sameKeyView('relativeWidth','Ширина / ОИ',frac),group('hhiMin','HHI · нижняя граница',frac),group('hhiMax','HHI · верхняя граница',frac)]),
    build('F14','Реакция на ваш уровень',L,'Учитываются только свечи после выбранного времени. Верхняя/нижняя реакция — описание бара, а не указание купить или продать.',[
      event('rejection','Реакция на уровень',[['lower',-1,'Снизу свечи: возврат выше уровня'],['none',0,'Нет события'],['upper',1,'Сверху свечи: возврат ниже уровня']])])
  ]);
  const isPosition=k=>k.startsWith('G');
  const sameBar=(item,r,ticker)=>!!(r&&item?.input?.exactPair===true&&item.secid===ticker&&r.ticker===ticker&&item.t===r.t
    &&item.family===item.input.family&&!!item.family&&typeof item.publishedAt==='string'&&typeof r.publishedAt==='string'
    &&item.tradeSessionDate!=null&&item.tradeSessionDate===r.sessionDate&&Number.isSafeInteger(item.session)&&item.session===r.session
    &&r.publicationProven===true&&r.timely===true&&r.flowStatus==='session_verified');
  const exact=(r,b)=>!!(r&&b&&b.t===r.t&&[b.o,b.h,b.l,b.p,b.v].every((v,i)=>Number.isFinite(v)&&v===[r.o,r.h,r.l,r.c,r.v][i]));
  const get=(o,key)=>key.split('.').reduce((x,k)=>x?.[k],o);
  const stateOf=(view,v)=>view.states?.find(s=>s[0]===v);
  function cleanAnchor(price,time,ticker){
    const t=typeof time==='string'?time.replace('T',' '):'';
    const p=typeof price==='number'?price:typeof price==='string'&&/^\s*\d+(?:[,.]\d+)?\s*$/.test(price)?Number(price.trim().replace(',','.')):NaN;
    if(!(Number.isFinite(p)&&p>0)||typeof ticker!=='string'||!ticker||!/^\d{4}-\d\d-\d\d (?:[01]\d|2[0-3]):[0-5]\d$/.test(t))return null;
    const day=t.slice(0,10),ms=Date.parse(day+'T00:00:00Z');
    return Number.isFinite(ms)&&new Date(ms).toISOString().slice(0,10)===day?{ticker,price:p,t}:null;
  }
  function controller(globals=globalThis){
    let flows=null,positions=null,pendingFor='',rev=0;
    function invalidate(which='all'){if(which!=='positions')flows=null;if(which!=='flow')positions=null;rev++;}
    function clearSource(){invalidate();pendingFor='';}
    const keys=(s,src,anchor)=>[s.rows,s.k,src?.kind,anchor?.price,anchor?.t];
    const equal=(a,b)=>a?.length===b.length&&a.every((v,i)=>v===b[i]);
    function flowMap(s,src,anchor){
      const k=keys(s,src,anchor);if(flows&&equal(k,flows.k))return flows;
      const a=globals.siGtcFlowDataV13,api=globals.siGtcFlowV13;
      let status=null,obs=[],points=[],diag='';
      if(src?.ticker!==s.k||!['moex','archive'].includes(src?.kind))diag='Для потока нужны исходные TradeStats выбранного контракта; тики и свечи без реквизитов их не заменяют.';
      else if(!a?.project||!api?.compute)diag='Модуль TradeStats не загружен.';
      else {
        status=a.status?.(s.k);
        if(src.kind==='archive'&&pendingFor!==s.k&&(!status||status.state==='idle')){
          pendingFor=s.k;const epoch=rev;
          try{const task=a.prepare?.(s.k);task?.catch?.(()=>{if(epoch===rev)invalidate('flow');});}catch{}
          status=a.status?.(s.k);
        }
        obs=a.project(s.k,s.rows,{frame:5,feed:src});if(!Array.isArray(obs))obs=[];
        points=api.compute(obs,{anchor});if(!Array.isArray(points))points=[];
        diag=src.kind==='archive'&&status?.state!=='ready'&&status?.message||'Нет совпадающего M5 TradeStats по времени и OHLCV.'+(src.kind==='archive'&&status?.first&&status?.last?' Архив: '+status.first+' – '+status.last+' МСК.':'');
      }
      const byTime=new Map(),count=new Map();
      for(const b of s.rows)if(typeof b?.t==='string')count.set(b.t,(count.get(b.t)||0)+1);
      for(const r of points)if(r?.ticker===s.k&&typeof r.t==='string')byTime.set(r.t,byTime.has(r.t)?null:r);
      return flows={k,byTime,count,diag,status};
    }
    function positionRows(s,src){
      const k=[s.rows,s.k,s.a,s.z,src?.kind];if(positions&&equal(k,positions.k))return positions.rows;
      const rows=globals.siGtcDataV12?.project?.(s.k,s.rows,s.a,s.z,{frame:5,feed:src,replay:false})||[];
      positions={k,rows};return rows;
    }
    function base(s,src,id,anchor=null){
      const p=isPosition(id),linked=id==='G02',keyAnchor=id==='F14'&&anchor?.ticker===s.k?anchor:null;
      const problem=s.replay?'В повторе v13 отключена: момент доступности всех данных не подтверждён.'
        :s.frame!==5?'Выберите таймфрейм 5М (M5).':src?.ticker!==s.k?'Источник графика не подтвердил выбранный SECID.'
        :id==='F14'&&!keyAnchor?'Выберите цену и время начала, затем нажмите «Применить».':'';
      const f=problem||p&&!linked?null:flowMap(s,src,keyAnchor);
      const pp=problem||!p?[]:positionRows(s,src);
      const result=[];
      for(let j=s.a;j<s.z;j++){
        const b=s.rows[j],t=b?.t??null,r=f?.byTime.get(t),match=!!(f&&f.count.get(t)===1&&r?.publicationProven===true&&exact(r,b)),row=match?r:null;
        const item=pp[j-s.a]?.t===t?pp[j-s.a]:null;
        let payload=null, reason=problem, srcText='',stampText='',retro=false,join=false;
        if(!reason){
          if(p){
            join=linked&&sameBar(item,row,s.k);
            payload=item?.input?.current?globals.siGtcPositionV13?.score?.(item.input,join?{...row,sameBar:true}:{}):null;
            srcText=[item?.source,item?.timing,payload?.pairKind==='observed'?'Соседние наблюдения: без доказанной сессии.':'',linked&&join?('Поток: '+sourceName(row.sourceId)+' · '+quality(row)):''].filter(Boolean).join(' · ');
            stampText=[item?.publishedAt&&'FUTOI: '+item.publishedAt,linked&&join&&'TradeStats: '+row.publishedAt].filter(Boolean).join(' · ');
            retro=item?.asOfClose!==true||join;
            reason=item?.reason||'Нет снимка FUTOI точно на закрытии M5.';
          }else{
            payload=row;
            srcText=row?[sourceName(row.sourceId),quality(row),'SECID '+s.k].join(' · '):'';
            stampText=row?.publishedAt?'TradeStats: '+row.publishedAt:'';
            retro=!!row; // v13 flow is a retrospective, not a reconstruction of what a trader saw at a close.
            reason=f?.diag||'Нет подтверждённых полей TradeStats.';
          }
        }
        result.push({t,payload,srcText,stampText,reason,retro,join,flow:row,item,sourceId:p?item?.sourceId:row?.sourceId,blocked:!!problem});
      }
      return result;
    }
    return {base,invalidate,clearSource};
  }
  function sourceName(id){return id==='tradestats-archive'?'Архив TradeStats':id==='tradestats-moex'?'MOEX TradeStats':'TradeStats';}
  function quality(r){
    const labels={clock_only:'Оценка по времени M5: сессия не подтверждена.',retrospective:'Ретроспектива: время публикации вне окна или не подтверждено.',session_verified:'Торговая дата и сессия подтверждены.',missing:'Недостаточно данных.'};
    return labels[r?.flowStatus]||'Описательный расчёт; сессия не подтверждена.';
  }
  function why(id,v,b,anchor){
    if(b.blocked||!b.payload)return b.reason;
    if(id==='F14')return !anchor?'Выберите и примените уровень.':Date.parse(b.t.replace(' ','T')+':00Z')-300000<Date.parse(anchor.t.replace(' ','T')+':00Z')?'Начало свечи раньше выбранного времени.':'Нет подтверждённых входов для реакции на уровень (цена, шаг или база).';
    if(id==='G02'){
      if(v.id==='flowRelation'&&b.payload.largeFlag?.slice(0,2).every(x=>x===false))return 'Нет события укрупнения для сравнения с потоком.';
      if(v.id.startsWith('context.')||v.id==='flowRelation')return !b.join?'Связь с потоком не подтверждена: нужны одна серия, M5, торговая дата, сессия и времена публикации обоих источников.':'Нет подходящего события или показателя потока.';
      if(['largeScore','largeThreshold'].includes(v.id)&& (b.item?.input?.family!=='Si'||!globalThis.siGtcFits?.get(b.item?.input)||b.t?.slice(0,10)<=globalThis.siGtcFits.get(b.item.input).cutoff))return 'Калибровка только для ФИЗ Si после даты обучения локальной модели.';
    }
    if(isPosition(id))return b.item?.input?.exactPair||id==='G04'?'Нет достаточных согласованных позиций и числа держателей.':b.reason;
    return 'Недостаточно исходных полей, соседних M5 или истории для этой величины.';
  }
  function series(base,id,v,show,anchor){
    let min=Infinity,max=-Infinity,known=0,retro=0,events=0,prev;
    const points=base.map(b=>{
      const raw=v.keys.map(k=>get(b.payload,k));
      const values=raw.map(x=>v.states?(stateOf(v,x)?.[1]??null):Number.isFinite(x)?x*(v.displayScale??1):null);
      const names=raw.map(x=>v.states?stateOf(v,x)?.[2]??null:null);
      const n=show.map(j=>values[j]).filter(Number.isFinite);
      if(n.length){known++;if(b.retro)retro++;if(v.states&&n.some(x=>x!==0))events++;for(const x of n){min=Math.min(min,x);max=Math.max(max,x);}}
      const gap=!prev||!b.t||prev.t?.slice(0,10)!==b.t.slice(0,10)||Date.parse(b.t.replace(' ','T')+':00Z')-Date.parse(prev.t?.replace(' ','T')+':00Z')!==300000
        ||prev.sourceId!==b.sourceId||b.flow?.gapBefore===true||(b.flow?.session??null)!==(prev.flow?.session??null)
        ||(b.flow?.sessionDate??null)!==(prev.flow?.sessionDate??null)||(b.item?.session??null)!==(prev.item?.session??null)
        ||(b.item?.tradeSessionDate??null)!==(prev.item?.tradeSessionDate??null);
      const missing=n.length?'':why(id,v,b,anchor);
      const counts=b.flow?(id==='F03'?'База: сезонная '+(b.flow.rvolN??'—')+', скользящая '+(b.flow.rollingRvolN??'—')+'.':id==='F04'?'База: ΔОИ '+(b.flow.zOiN??'—')+', уровень '+(b.flow.zLevelN??'—')+'.':id==='F08'?'Окно λ: '+(b.flow.lambdaN??'—')+' / 30 бар.':id==='F07'?'Окно отклика: '+(b.flow.absorptionN??'—')+' / 30.':id==='F09'?'База волатильности: '+(b.flow.stressN??'—')+' / 30.':''):'';
      const extra=[];
      if(id==='F14'&&Number.isFinite(b.flow?.anchorPrice))extra.push('Уровень по шагу цены: '+b.flow.anchorPrice.toLocaleString('ru-RU',{maximumFractionDigits:8}));
      if(id==='F01'&&b.flow)extra.push('Объём / число сделок: '+(b.flow.coverageComplete?'суммы сторон подтверждены.':'неполная проверка сумм сторон.'));
      if(id==='G02'&&v.id==='flowRelation'&&b.payload?.largeFlag?.slice(0,2).every(x=>x===false))extra.push('На этом M5 пороги укрупнения не пройдены.');
      const source=[b.srcText,counts,...extra,b.stampText?'SYSTIME '+b.stampText:''].filter(Boolean).join(' · ');
      const origin=[source,missing].filter(Boolean).join(' · '),title=b.stampText;
      const pt={t:b.t,values,names,missing,origin,title,breakLine:gap};prev=b;return pt;
    });
    return {points,min:known?min:null,max:known?max:null,known,events,retro,show};
  }
  globalThis.siGtcUiV13=Object.freeze({modes,controller,series,cleanAnchor,sameBar,exact});
})();
