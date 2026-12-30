/* Daily comparison and research: use only recorded observations, never interpolate gaps. */
(() => {
  'use strict';
  const known=Number.isFinite, change=(a,b)=>known(a)&&known(b)?a-b:null;
  const safeSum=xs=>xs.length&&xs.every(known)?xs.reduce((a,b)=>a+b,0):null;
  const snapshot=r=>r?.slice(10,18), complete=r=>r?.length>=18&&snapshot(r).every(known);
  const balanced=r=>complete(r)&&Math.abs(r[10]+r[12]-r[11]-r[13])===0;
  const gtc=r=>{if(!complete(r))return null;const p=r[10]+r[11],n=r[14]+r[15];return p>0&&n>0?100*((r[10]-r[11])/p-(r[14]-r[15])/n):null};
  function dailyRows(all,from,till){
    const days=new Map();for(const r of all){const date=r[0].slice(0,10);if(!days.has(date))days.set(date,[]);days.get(date).push(r)}
    const out=[];let prior=null;
    for(const [date,v] of days){
      const a=v[0],z=v.at(-1),f=v.findLast(balanced),prev=prior;
      if(date>=from&&date<=till){
        const snap=snapshot(f),base=snapshot(prev);let missing=0;for(let i=1;i<v.length;i++){const gap=(Date.parse(v[i][0].replace(' ','T')+':00Z')-Date.parse(v[i-1][0].replace(' ','T')+':00Z'))/300000;if(gap>1)missing+=Math.round(gap)-1;}
        const vol=safeSum(v.map(r=>r[5])),buy=safeSum(v.map(r=>r[6])),sell=safeSum(v.map(r=>r[7]));
        const posDelta=snap?snap.map((x,i)=>change(x,base?.[i])):Array(8).fill(null),avg=snap?snap.slice(0,4).map((x,i)=>snap[i+4]>0?x/snap[i+4]:null):Array(4).fill(null);
        out.push({date,open:a[1],high:Math.max(...v.map(r=>r[2])),low:Math.min(...v.map(r=>r[3])),close:z[4],ret:a[1]>0?100*(z[4]/a[1]-1):null,vol,delta:change(buy,sell),doi:change(z[9],a[8]),time:f?.[0]??null,baseline:prev?.[0]??null,rCount:v.length,fCount:v.filter(balanced).length,gaps:missing,positions:snap??Array(8).fill(null),posDelta,avg,familyOI:snap?snap[0]+snap[2]:null,familyDelta:snap&&base?change(snap[0]+snap[2],base[0]+base[2]):null,gtc:gtc(f)});
      }
      // Do not jump across a whole day with no balanced snapshot.
      prior=f??null;
    }
    return out.reverse();
  }
  function sampleStudy(rows,h,threshold,factor){
    const samples=[[],[]];let gap=0;
    for(let i=1;i+h<rows.length;i++){
      const a=rows[i-1],r=rows[i],z=rows[i+h],x=factor(a,r);
      if(!known(x)||x===0||Math.abs(x)<threshold||!(r[4]>0&&z[4]>0))continue;
      if(a[0].slice(0,10)!==z[0].slice(0,10)){gap++;continue;}
      let contiguous=true;for(let j=i;j<=i+h;j++)if(Date.parse(rows[j][0].replace(' ','T')+':00Z')-Date.parse(rows[j-1][0].replace(' ','T')+':00Z')!==300000){contiguous=false;break;}
      if(!contiguous){gap++;continue;} samples[x>0?0:1].push(100*(z[4]/r[4]-1));
    }
    return {samples,gap};
  }
  if(typeof module!=='undefined'&&module.exports&&typeof document==='undefined'){module.exports={dailyRows,gtc,sampleStudy};return;}
  const oldStudy=study,cols=['Дата МСК','Откр.','Макс.','Мин.','Закр.','Изм. %','Объём','Δ объёма','ΔОИ контракт','Снимок Ф/Ю','Базовый снимок','ОИ семейства (одна сторона)','ΔОИ семейства','Баров M5','Согласовано Ф/Ю','Пропусков M5*','ФЛ','ФШ','ЮЛ','ЮШ','Δ ФЛ','Δ ФШ','Δ ЮЛ','Δ ЮШ','Счета ФЛ','Счета ФШ','Счета ЮЛ','Счета ЮШ','Δ счетов ФЛ','Δ счетов ФШ','Δ счетов ЮЛ','Δ счетов ЮШ','Средн. ФЛ','Средн. ФШ','Средн. ЮЛ','Средн. ЮШ','GTC (эксп.)'];
  const vals=r=>[r.date,r.open,r.high,r.low,r.close,r.ret,r.vol,r.delta,r.doi,r.time,r.baseline,r.familyOI,r.familyDelta,r.rCount,r.fCount,r.gaps,...r.positions.slice(0,4),...r.posDelta.slice(0,4),...r.positions.slice(4),...r.posDelta.slice(4),...r.avg,r.gtc];
  const display=x=>typeof x==='number'?fmt(x):x??'—';
  summary=function(){
    const from=id('start').value,till=id('end').value,records=dailyRows(raw,from,till),wide=records.map(r=>vals(r).map(display));
    let last=records[0];workspace.innerHTML='<div class="band"><b>'+escapeHtml(contract)+' · Сводка за '+records.length+' дн.</b>'+btn('sumCSV','Скачать полную таблицу CSV')+btn('datas','Все бары')+'</div><p>Свечи относятся к выбранному контракту; FUTOI — ко всему семейству. Для сравнения берём последний согласованный снимок предыдущего доступного торгового дня, без переноса неизвестного значения. *Пропуски между барами включают перерывы торгов. Счета разных категорий не суммируются.</p>'+(last?'<div class="band"><b>'+last.date+'</b><span>ОИ семейства '+display(last.familyOI)+'</span><span>Δ ОИ '+sg(last.familyDelta)+'</span><span>FUTOI '+last.fCount+'/'+last.rCount+'</span><span>Снимок '+display(last.time)+'</span></div>':'')+table(cols,wide);
    id('sumCSV').onclick=()=>downloadCSV([cols,...records.map(vals)],contract+'-daily-full');id('datas').onclick=()=>openData();
  };
  study=function(){
    oldStudy();workspace.insertAdjacentHTML('beforeend','<div class="band"><b>Исследование GTC · эксперимент</b><label>Порог |Δ G| '+inputN('gtcCut',2)+'</label><label>Горизонт M5 '+inputN('gtcH',3)+'</label>'+btn('gtcRun','Рассчитать')+'</div><p>G = 100 × (дисбаланс контрактов физлиц − дисбаланс числа счетов). Изменение G берётся только между соседними наблюдениями M5. Будущая доходность измеряется от закрытия сигнального бара; пропуски и переходы дня исключены. Это проверяемая гипотеза, не торговый сигнал.</p><div id="gtcStudy"></div>');
    const run=()=>{const h=clamp(Math.trunc(Number(id('gtcH').value)||1),1,72),t=Math.max(0,Number(id('gtcCut').value)||0);id('gtcH').value=h;const from=id('start').value,till=id('end').value,part=raw.filter(r=>r[0].slice(0,10)>=from&&r[0].slice(0,10)<=till);const {samples,gap}=sampleStudy(part,h,t,(a,b)=>change(gtc(b),gtc(a)));const rows=samples.map((v,i)=>{v.sort((a,b)=>a-b);let n=v.length;return [i?'ΔG ≤ −'+t:'ΔG ≥ +'+t,n,...(n?[v.reduce((a,b)=>a+b,0)/n,(v[Math.floor(n/2)]+v[Math.floor((n-1)/2)])/2,100*v.filter(x=>x>0).length/n,v[0],v.at(-1)].map(x=>x.toFixed(3)+'%'):Array(5).fill('—'))]});id('gtcStudy').innerHTML=table(['Условие','N','Среднее','Медиана','Доля роста','Мин.','Макс.'],rows)+'<p class="small">Исключено из-за разрывов/смены дня: '+gap+'. Без комиссий, допускаются перекрывающиеся окна.</p>';};id('gtcRun').onclick=run;run();
  };
})();
