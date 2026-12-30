/* Independent, local scenario arithmetic: linear futures and intrinsic option value at expiry. No prices or accounts fetched. */
(() => {
'use strict';
const finite=Number.isFinite, pos=x=>finite(x)&&x>0, validQ=q=>Number.isSafeInteger(q)&&q!==0&&Math.abs(q)<=1e6;
const bad=reason=>({ok:false,reason}),near=(a,b)=>Math.abs(a-b)<=1e-8*Math.max(1,Math.abs(a),Math.abs(b));
const caption={entry:'Цена входа',total:'Общий итог конструкции',option:'Опцион'};
function evalLeg(l,x) {return l.q*(l.type==='Фьючерс'?x-l.k:Math.max(0,(l.type==='Call'?1:-1)*(x-l.k))-l.pr);}
function payoff(rows,kappa,x){return rows.reduce((a,l)=>a+evalLeg(l,x)*kappa,0);}
function goodLeg(l){return l&&['Call','Put','Фьючерс'].includes(l.type)&&pos(l.k)&&validQ(l.q)&&(l.type==='Фьючерс'||finite(l.pr)&&l.pr>=0);}
function roots(rows,kappa,target) {
  const edges=[0,...new Set(rows.filter(r=>r.type!=='Фьючерс').map(r=>r.k))].sort((a,b)=>a-b),found=[];
  for(let i=0;i<edges.length;i++){
    const a=edges[i], b=edges[i+1]??Infinity, y=payoff(rows,kappa,a);
    const slope=rows.reduce((s,l)=>s+(l.type==='Фьючерс'||l.type==='Call'&&l.k<=a?l.q:l.type==='Put'&&l.k>a?-l.q:0),0)*kappa;
    if(slope===0){if(near(y,target)){found.push(a);if(finite(b))found.push(b);}continue;}
    const v=a+(target-y)/slope;if(finite(v)&&v>=a-1e-8&&v<=b+1e-8&&v>=0&&near(payoff(rows,kappa,v),target))found.push(v);
  }
  return found.sort((a,b)=>a-b).filter((x,i,arr)=>!i||!near(x,arr[i-1]));
}
function make(s){
  if(!s||!pos(s.spot)||!pos(s.kappa)||s.kappa>1e12)return bad('Укажите цену и подтверждённое число рублей за один пункт для одного контракта.');
  const {mode,kappa,spot}=s; let rows, risk=s.risk,reward=s.reward;
  if(mode==='entry'){
    if(!validQ(s.qty)||!pos(s.entry))return bad('Нужны цена входа и ненулевое целое количество.');rows=[{type:'Фьючерс',k:s.entry,q:s.qty,pr:0}];
  } else if(mode==='option'){
    if(!['Call','Put'].includes(s.kind)||!validQ(s.qty)||!pos(s.strike)||!finite(s.premium)||s.premium<0)return bad('Проверьте тип, страйк, количество и премию в ₽ за один опцион.');
    rows=[{type:s.kind,k:s.strike,q:s.qty,pr:s.premium/kappa}];
    if(s.qty>0)risk=s.qty*s.premium;else reward=-s.qty*s.premium;
  } else if(mode==='total'){if(!Array.isArray(s.legs)||!s.legs.length)return bad('Нет открытых учебных позиций. Добавьте их в «Конструкции» или смените ориентир.');
    if(s.legs.length>128||!s.legs.every(goodLeg))return bad('Некорректная или слишком большая конструкция.');rows=s.legs.map(l=>({type:l.type,k:l.k,pr:l.pr??0,q:l.q}));
  } else return bad('Выберите ориентир.');
  if(!pos(risk)||!pos(reward))return bad('Риск и прибыль должны быть положительными. Нулевая премия не задаёт две зоны.');
  const entries=roots(rows,kappa,0).filter(pos), stops=roots(rows,kappa,-risk), targets=roots(rows,kappa,reward);let pairs=[];
  for(const entry of entries)for(const d of [1,-1]){
    const nearest=(values,dir)=>values.filter(x=>(x-entry)*dir>1e-8).sort((a,b)=>Math.abs(a-entry)-Math.abs(b-entry))[0];
    const stop=nearest(stops,-d),target=nearest(targets,d);
    if(stop===undefined||target===undefined)continue;
    pairs.push({entry,stop,target,dir:d,dist:Math.abs(entry-spot),size:Math.abs(target-stop)});
  }
  pairs.sort((a,b)=>a.dist-b.dist||a.size-b.size);
  if(!pairs.length)return bad('Нет пары достижимых уровней по разные стороны безубытка при заданных суммах на экспирации.');
  if(pairs.length>1&&near(pairs[0].dist,pairs[1].dist)&&near(pairs[0].size,pairs[1].size))return bad('Несколько равнозначных зон: измените опорную цену или выберите отдельную позицию.');
  const {entry,stop,target,dir}=pairs[0];return {ok:true,mode,kappa,entry,stop,target,dir,risk,reward,rows,qty:mode==='entry'?s.qty:null,optionLong:mode==='option'&&s.qty>0,optionShort:mode==='option'&&s.qty<0};
}
function move(plan,handle,price){
 if(!plan?.ok||!pos(price))return bad('Недопустимая цена.');
 const p={...plan};
 if(handle==='entry'){
   const shift=price-p.entry;if(![p.stop+shift,p.target+shift,price].every(x=>Number.isFinite(x)&&x>=0)||p.stop+shift<0||p.target+shift<0)return bad('План пересекает нулевую цену.');
   // A translation is a drawing only. Do not rewrite legs or relabel scenario ₽ as P&L at expiry.
   return {...p,mode:p.mode==='entry'?'entry':'drawing',entry:price,target:p.target+shift,stop:p.stop+shift,rows:p.mode==='entry'?[{...p.rows[0],k:price}]:p.rows,risk:p.mode==='entry'?p.risk:null,reward:p.mode==='entry'?p.reward:null,optionLong:false,optionShort:false};
 }
 if(handle!=='stop'&&handle!=='target')return bad('Неизвестный уровень.');
 const target=handle==='target';if((price-p.entry)*p.dir*(target?1:-1)<=0)return bad('Нельзя перенести уровень через середину.');
 const v=p.mode==='drawing'?null:payoff(p.rows,p.kappa,price);if(v!==null&&(!finite(v)||(target?v<=0:v>=0)))return bad('На этой цене результат не соответствует выбранной зоне.');
 p[handle]=price;p[target?'reward':'risk']=v===null?null:Math.abs(v);
 return p;
}
const api=Object.freeze({make,move,payoff,roots,caption});globalThis.siRiskPlanMath=api;if(typeof module!=='undefined')module.exports=api;
})();
