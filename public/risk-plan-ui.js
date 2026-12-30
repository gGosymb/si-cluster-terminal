/* Display-only planner. No external I/O, orders, brokerage holdings or persistence. */
(() => {
'use strict';
const M=globalThis.siRiskPlanMath;if(!M||typeof document==='undefined')return;
let current=null,gesture=null,lastTap=null,draft=null;
const el=k=>document.getElementById(k),n=id=>{const s=el(id)?.value;return s==null||s.trim()===''?NaN:Number(s)},esc=x=>String(x??'').replace(/[<>&"']/g,k=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&#39;'}[k])),num=x=>Number.isFinite(x)?x.toLocaleString('ru-RU',{maximumFractionDigits:5}):'—';
const state=()=>current&&current.rows===bars&&current.ticker===contract&&current.frame===tf&&current.end<=limit&&el('page')?.selectedIndex===0?current:null;
const cash=x=>Number.isFinite(x)?num(x)+' ₽':'—',chartTime=()=>bars[Math.min(limit-1,first+span-1)]?.t||'';
function nextDraft(){return {mode:'total',dir:'buy',qty:1,risk:1000,reward:2000,kappa:'',entry:bars[Math.min(limit-1,first+span-1)]?.p??'',kind:'Call',strike:bars[Math.min(limit-1,first+span-1)]?.p??'',oqty:1,premium:500,time:chartTime().replace(' ','T'),series:'',rows:bars,ticker:contract};}
function read(){
 const d=draft;for(const k of ['mode','dir','kind','series','time'])if(el('rp-'+k))d[k]=el('rp-'+k).value;
 for(const k of ['qty','risk','reward','kappa','entry','strike','oqty','premium'])if(el('rp-'+k)&&!el('rp-'+k).disabled)d[k]=el('rp-'+k).value;
}
const finitePos=x=>Number.isFinite(x)&&x>0;
function barAt(text){const t=String(text||'').replace('T',' ');if(!/^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(t))return -1;let i=Math.min(limit,bars.length)-1;for(;i>=0;i--)if(bars[i].t<=t)break;return i>=0&&bars[i].t.slice(0,10)===t.slice(0,10)&&t<=bars[Math.min(limit,bars.length)-1]?.t?i:-1;}
function series(d){const t=d.time.replace('T',' ')+':00';if(typeof snapshots==='undefined'||!Array.isArray(snapshots))return [];const s=snapshots.filter(s=>s.under===contract&&typeof s.at==='string'&&s.at<=t).sort((a,b)=>b.at.localeCompare(a.at))[0];if(!s)return [];return [...new Set((s.rows||[]).filter(r=>r.call===(d.kind==='Call')&&/^\d{4}-\d\d-\d\d$/.test(r.date)&&r.date>=t.slice(0,10)).map(r=>r.date))].sort();}
const label=(t,f)=>'<label>'+t+f+'</label>',input=(id,v,opts='')=>'<input id="rp-'+id+'" type="number" step="any" value="'+esc(v)+'" '+opts+'>',select=(id,vs,current)=>'<select id="rp-'+id+'">'+vs.map(([v,t])=>'<option value="'+esc(v)+'"'+(String(v)===String(current)?' selected':'')+'>'+esc(t)+'</option>').join('')+'</select>';
function open(message=''){
 if(!Array.isArray(bars)||!limit)return;if(!draft||draft.rows!==bars||draft.ticker!==contract)draft=nextDraft();const d=draft,p=state(),gain=d.mode==='option'&&Number(d.oqty)<0,loss=d.mode==='option'&&Number(d.oqty)>0;const dates=series(d);
 const options=d.mode==='total'?'<p>Источник: учебные позиции текущего инструмента из «Конструкции». Результат на общей экспирации, не текущая переоценка и не брокерский счёт.</p><p>'+((typeof legs!=='undefined'&&legs.length)?'Позиций: '+legs.length:'Нет открытых учебных позиций. Добавьте их в «Конструкции» или смените ориентир.')+'</p><button id="rp-legs">Открыть конструкцию</button>':d.mode==='entry'?
 label('Направление',select('dir',[['buy','Покупка'],['sell','Продажа']],d.dir))+label('Лотов '+esc(contract),input('qty',d.qty,'min="1"'))+label('Цена входа',input('entry',d.entry,'min="0"')):
 label('Конструкция',select('kind',[['Call','Call'],['Put','Put']],d.kind))+label('Серия опциона',select('series',[['','Вручную · без котировок'],...dates.map(x=>[x,x+' · локальный снимок'])],d.series))+label('Страйк',input('strike',d.strike,'min="0"'))+label('Кол-во (со знаком)',input('oqty',d.oqty))+label('Премия, ₽ за 1 опцион',input('premium',d.premium,'min="0"'))+'<p>'+((Number(d.oqty)<0)?'Продажа':'Покупка')+' '+esc(d.kind)+'. Серия выбирается только из уже загруженного снимка этого инструмента; премия вводится вручную.</p>'+label('Дата и время сделки, МСК','<input id="rp-time" type="datetime-local" value="'+esc(d.time)+'">')+'<button id="rp-bar">По видимому бару</button>';
 const r=loss?Math.abs(Number(d.oqty))*Number(d.premium):d.risk,g=gain?Math.abs(Number(d.oqty))*Number(d.premium):d.reward;
 const shown=p?'<p aria-live="polite"><b>Разметка на графике:</b> '+(p.visible?'видна':'скрыта')+' · середина '+num(p.plan.entry)+', стоп '+num(p.plan.stop)+' ('+cash(p.plan.risk)+'), цель '+num(p.plan.target)+' ('+cash(p.plan.reward)+'). Якорь: '+esc(p.time)+' МСК.</p>':'';
 const body='<section class="risk-plan-box">'+label('Ориентиры',select('mode',Object.entries(M.caption).sort((a,b)=>['total','entry','option'].indexOf(a[0])-['total','entry','option'].indexOf(b[0])),d.mode))+options+shown+label('₽ за 1 пункт на контракт',input('kappa',d.kappa,'min="0" placeholder="Из спецификации"'))+label(loss?'Макс. риск, ₽ · фиксирован':'Риск, ₽',input('risk',r,loss?'disabled':'min="0"'))+label(gain?'Макс. прибыль, ₽ · фиксирована':'Прибыль, ₽',input('reward',g,gain?'disabled':'min="0"'))+'<p id="rp-ratio">Риск : прибыль = 1 : '+(finitePos(+r)&&finitePos(+g)?num(+g/+r):'—')+'</p><button id="rp-apply">Нанести на график</button><button id="rp-fit" '+(!p?'disabled':'')+'>Вписать зоны</button><button id="rp-reset">Масштаб свечей</button><button id="rp-hide" '+(!p?'disabled':'')+'>'+(p?.visible?'Скрыть':'Показать')+'</button><p role="status" id="rp-status">'+esc(message||(p?'Текущая разметка: '+(M.caption[p.plan.mode]||'перенесённый ценовой план')+'.':'Разметка ещё не нанесена.'))+'</p><small>Без комиссий, налогов и проскальзывания. Для опциона/конструкции берётся внутренняя стоимость на экспирации; середина — ближайший однозначный безубыток. Ориентиры не являются заявками. Перенос середины не меняет открытые позиции; для опциона и конструкции после переноса это лишь ценовая разметка без расчёта ₽. Уровни аналитические, без округления на биржевой шаг. Для рисования в пунктах доступен прежний инструмент.</small><button id="rp-legacy">Стандартная разметка в пунктах</button></section>';
 dialog('Риск / прибыль',body,true);
 el('rp-status').textContent=message||el('rp-status').textContent;
 for(const k of ['mode','kind','series'])if(el('rp-'+k))el('rp-'+k).onchange=()=>{read();open();};
 if(el('rp-time'))el('rp-time').onchange=()=>{read();d.series='';open();};
 if(el('rp-oqty'))el('rp-oqty').onchange=()=>{read();open();};
 const ratio=()=>{read();const q=Number(d.oqty),pr=Number(d.premium);if(loss)el('rp-risk').value=Math.abs(q)*pr;if(gain)el('rp-reward').value=Math.abs(q)*pr;const a=n('rp-risk'),b=n('rp-reward');el('rp-ratio').textContent='Риск : прибыль = 1 : '+(finitePos(a)&&finitePos(b)?num(b/a):'—');};
 for(const k of ['risk','reward','premium'])if(el('rp-'+k))el('rp-'+k).oninput=ratio;
 if(el('rp-legs'))el('rp-legs').onclick=()=>{read();strategy();};
 if(el('rp-bar'))el('rp-bar').onclick=()=>{read();d.time=chartTime().replace(' ','T');d.series='';open();};
 el('rp-legacy').onclick=()=>{el('modal').close();tool('risk');};
 el('rp-reset').onclick=()=>{unfit();el('modal').close();resetPriceScaleV17(true);};
 el('rp-fit').onclick=()=>{if(!p)return;el('modal').close();resetPriceScaleV17(false);p.visible=true;p.fit=true;draw();};
 el('rp-hide').onclick=()=>{if(!p)return;p.visible=!p.visible;p.fit=false;el('modal').close();draw();};
 el('rp-apply').onclick=()=>{read();if(d.rows!==bars||d.ticker!==contract)return open('Данные графика сменились. Проверьте параметры.');
 const end=d.mode==='option'?barAt(d.time):Math.min(limit-1,first+span-1);if(end<0){el('rp-status').textContent='Нет предшествующего видимого бара той же даты для указанного времени.';return;}
 if(d.mode==='option'&&d.series&&!dates.includes(d.series)){el('rp-status').textContent='Эта серия отсутствует в снимке на указанный момент.';return;}
 const s={mode:d.mode,spot:bars[end].p,entry:Number(d.entry),kappa:Number(d.kappa),qty:d.mode==='option'?Number(d.oqty):(d.dir==='sell'?-1:1)*Number(d.qty),kind:d.kind,strike:Number(d.strike),premium:d.premium===''?NaN:Number(d.premium),risk:Number(d.risk),reward:Number(d.reward),legs:typeof legs!=='undefined'?legs:[]};
 if(d.mode==='entry'&&!(Number(d.qty)>0)){el('rp-status').textContent='Введите положительное количество лотов.';return;}
 const plan=M.make(s);if(!plan.ok){el('rp-status').textContent=plan.reason;return;}
 current={rows:bars,ticker:contract,frame:tf,end:end+1,visible:true,fit:false,plan,time:bars[end].t};el('modal').close();resetPriceScaleV17(false);current.fit=true;draw();notify('Нанесён сценарный план. Перетаскивайте три горизонтальные линии.');};
}
function visibleWindow(p){return p&&p.visible&&first+span>=p.end;}
function unfit(){const p=state();if(p)p.fit=false;}
function bounds(low,high){const p=state();if(!visibleWindow(p)||!p.fit)return null;if(gesture)return gesture.bounds;const a=Math.min(low,p.plan.stop,p.plan.target,p.plan.entry),b=Math.max(high,p.plan.stop,p.plan.target,p.plan.entry),pad=Math.max((b-a)*.04,1e-8);return {lo:a-pad,hi:b+pad};}
const style={entry:['#bac9e1','Вход / план'],stop:['#f58591','Стоп'],target:['#5cdbad','Цель']};
function paint(){const p=state();if(!visibleWindow(p)||!(Y>T&&X>40))return;const o=p.plan,l=X*.08,r=X-5;
 ctx.save();ctx.beginPath();ctx.rect(0,T,X,Y-T);ctx.clip();ctx.textBaseline='middle';ctx.font='11px Arial';ctx.textAlign='left';
 for(const [k,col] of [['stop','#ff66781a'],['target','#41c99e1a']]){ctx.fillStyle=col;const a=py(o.entry),b=py(o[k]);ctx.fillRect(l,Math.min(a,b),r-l,Math.abs(b-a));}
 for(const k of ['target','stop','entry']){const y=py(o[k]),[col,lab]=style[k];line(l,y,r,y,col,k==='entry'?1.5:1,k==='entry'?[6,3]:[3,2]);const name=lab+' '+num(o[k])+(k==='entry'?'':(' · '+cash(k==='target'?o.reward:o.risk)));const w=ctx.measureText(name).width+8;ctx.fillStyle='#17212aee';ctx.fillRect(l+4,y-8,w,16);ctx.fillStyle=col;ctx.fillText(name,l+8,y);}
 ctx.restore();}
function xy(e){const r=c.getBoundingClientRect();return {x:e.clientX-r.left,y:e.clientY-r.top};}
function start(e){const p=state();if(!visibleWindow(p)||active||!panel.hidden||el('modal')?.open||e.button!==0||e.isPrimary===false||gesture||drag||axisGestureV17)return;const {x,y}=xy(e);if(x<X*.08||x>X-5||y<T||y>Y)return;const handle=['entry','stop','target'].map(k=>[k,Math.abs(y-py(p.plan[k]))]).sort((a,b)=>a[1]-b[1])[0];if(handle[1]>(e.pointerType==='touch'?12:6))return;
 gesture={id:e.pointerId,handle:handle[0],y,orig:p.plan,box:p,bounds:{lo,hi},top:T,bottom:Y,startPrice:p.plan[handle[0]]};e.preventDefault();e.stopImmediatePropagation();c.setPointerCapture?.(e.pointerId);}
function move(e){const g=gesture;if(!g||e.pointerId!==g.id)return; e.preventDefault();e.stopImmediatePropagation();if(state()!==g.box){cancel();return;}const y=xy(e).y;if(Math.abs(y-g.y)<1)return;const v=g.startPrice-(y-g.y)*(g.bounds.hi-g.bounds.lo)/(g.bottom-g.top),next=M.move(g.orig,g.handle,v);if(next.ok){g.box.plan=next;draw();}}
function cancel(rollback=true){const g=gesture;if(!g)return;gesture=null;if(rollback&&state()===g.box)g.box.plan=g.orig;if(c.hasPointerCapture?.(g.id))c.releasePointerCapture(g.id);draw();}
function end(e){if(!gesture||e.pointerId!==gesture.id)return; e.preventDefault();e.stopImmediatePropagation();const a=gesture.box.plan;if(draft&&a.mode==='entry'&&draft.mode==='entry'){draft.entry=a.entry;draft.risk=a.risk;draft.reward=a.reward;}cancel(false);}
c.addEventListener('pointerdown',start,true);c.addEventListener('pointermove',move,true);c.addEventListener('pointerup',end,true);c.addEventListener('pointercancel',e=>{if(gesture?.id===e.pointerId)cancel();},true);c.addEventListener('lostpointercapture',e=>{if(gesture?.id===e.pointerId)cancel();},true);
c.addEventListener('pointerup',e=>{const {x,y}=xy(e);if(e.pointerType!=='touch'||!axisZoneV17({x,y})){lastTap=null;return;}if(lastTap&&e.timeStamp-lastTap.t<330&&Math.hypot(x-lastTap.x,y-lastTap.y)<12){lastTap=null;unfit();resetPriceScaleV17(true);}else lastTap={x,y,t:e.timeStamp};},true);
window.addEventListener('si-price-scale-change',unfit);globalThis.siRiskPlanUI=Object.freeze({open,paint,bounds,unfit});
})();
