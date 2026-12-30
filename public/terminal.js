'use strict';
let online=false,token='',auto=false,interval,stage='',dataWarn='',ticksOn=false,ticks=[],tapeTicker='',alertList=[],snapshots=[],optLines=[],participant=false,acct=false,acctMin=50,fyCum=false,enabled=Array(8).fill(true),signalTypes=[true,true,true],autoFollow=true,roll=false;
const originalOptions=id('ticker').innerHTML,D=id('modal'),inside=id('inside'),workspace=id('workspace'),page=id('page'),today=(delta=0)=>new Date(Date.now()+10800000+delta*86400000).toISOString().slice(0,10),num=v=>v==null||v===''||!Number.isFinite(+v)?null:+v,priceStep=()=>contract.startsWith('CR')||contract==='CNYRUBF'?.001:contract==='USDRUBF'?.01:1,roundP=x=>+x.toFixed(priceStep()<1?3:0),escapeHtml=x=>String(x??'').replace(/[<>&"']/g,v=>'&#'+v.charCodeAt(0)+';'),iso=t=>/^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(t);
const table=(cols,rows)=>'<div class="scroll"><table><thead><tr>'+cols.map(t=>'<th>'+escapeHtml(t)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+r.map(v=>'<td>'+escapeHtml(v??'—')+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>',actionBtn=(id,label)=>'<button class="primary" id="'+id+'">'+label+'</button>',inputN=(k,val,step='any')=>'<input type="number" step="'+step+'" id="'+k+'" value="'+val+'">',check=(k,v,b)=>'<label><input id="'+k+'" type="checkbox" '+(b?'checked':'')+'>'+v+'</label>';
function dialog(title,html,wide=false){closeMenu();pause();D.classList.toggle('wide',wide);D.querySelector('b').textContent=title;inside.innerHTML=html;if(!D.open)D.showModal()}
id('dismiss').onclick=()=>D.close();D.onclose=()=>{inside.innerHTML=''};D.onclick=e=>{if(e.target===D)D.close()};
function errorMsg(msg){let el=id('error');if(el)el.textContent=msg;else notify(msg)}
const warn='<p id="error" role="status"></p>';
function cache(k,def){try{return JSON.parse(localStorage.getItem('si2.'+k))??def}catch{return def}}
function storeLocal(k,v){try{localStorage.setItem('si2.'+k,JSON.stringify(v))}catch{notify('В браузере нет места для сохранения')}}
function markKey(){return [contract,tf,bars[0]?.t].join('.')}
function saveMarks(){storeLocal(markKey(),marks.filter(m=>m.type!=='ruler'))}
function restoreMarks(){marks=cache(markKey(),[]);draw()}
function providerDates(){for(let k of ['start','end'])Object.assign(id(k),{min:'2020-01-01',max:today(),value:k==='start'?today(-4):today()})}
function stamp(r){return String(r.tradedate||r.trade_date||r.systime||'').slice(0,10)+' '+String(r.tradetime||r.trade_time||'').slice(0,5)}
function normalise(stats,oi){
 const map=new Map(),output=new Map();
 for(let r of oi){
 let t=stamp(r),k=String(r.clgroup).trim().toUpperCase(),j=k==='FIZ'?0:k==='YUR'?2:-1;
 if(j<0||!iso(t))continue;
 let a=map.get(t)||Array(8).fill(null);
 for(let [i,key] of ['pos_long','pos_short','pos_long_num','pos_short_num'].entries()){
 let n=num(r[key]);a[j+(i%2)+(i>=2?4:0)]=n==null?null:Math.abs(n)}
 map.set(t,a)
 }
 for(let r of stats){let t=stamp(r),a=['pr_open','pr_high','pr_low','pr_close','vol','vol_b','vol_s','oi_open','oi_close'].map(k=>num(r[k]));
 if(!iso(t)||a.slice(0,5).includes(null)||a[3]<=0)continue;
 output.set(t,[t,...a,...(map.get(t)||Array(8).fill(null))])}
 return [...output.values()].sort((a,b)=>a[0].localeCompare(b[0]))
}
async function request(kind,ticker,from,till,start=0,key=token){
 if(!key)throw Error('Сначала подключи AlgoPack.');
 const r=await fetch('/api/market',{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',redirect:'error',body:JSON.stringify({kind,ticker,from,till,start,key})});
 let d;try{d=await r.json()}catch{throw Error('Не удалось получить ответ терминала. Обнови страницу.')}
 if(!r.ok||d.error)throw Error(d.error||'Ошибка '+r.status);return d
}
async function pages(kind,k,a,z,key=token){
 const field={stats:'tradestats',oi:'futoi',orders:'orderstats',book:'obstats'}[kind],all=[];
 for(let i=0;i<180;i++){
 let data=(await request(kind,k,a,z,all.length,key))[field];if(!data.length)return all;
 if(all.length&&stamp(data[0])===stamp(all[0])&&data[0].clgroup===all[0].clgroup)throw Error('MOEX повторила первую страницу.');
 all.push(...data);if(data.length<1000&&all.length===data.length&&a===z)return all
 }
 throw Error('Уменьши период загрузки')
}
async function marketRows(k,a,z,key=token){
 let warning='';const [stats,oi]=await Promise.all([pages('stats',k,a,z,key),pages('oi',k.slice(0,2)+k.slice(2),a,z,key).catch(e=>{warning='FUTOI · '+e.message;return []})]);
 const rows=normalise(stats,oi);
 if(!rows.length)throw Error('Нет свечей по '+k+'. Проверь срок контракта, даты и задержку тарифа.');
 if(!rows.some(r=>r[10]!=null))warning=warning||'Нет совпавших снимков FUTOI';
 return {rows,warning}
}
function setStatus(msg){
 stage=msg;id('source').textContent=online?'MOEX':'Архив';id('connect').classList.toggle('linked',online);id('connect').title=msg;
 id('src').textContent=online?contract+' · '+msg:'Si · USD/RUB';
 if(online)id('note').textContent=dataWarn?'⚠ '+dataWarn.slice(0,36):'До '+dt(raw.at(-1)[0]);else id('note').textContent='Метки по барам';
 id('note').title=dataWarn;
}
function setLive(k,rows,warning,reset){
 pause();id('replay').hidden=true;pointer=null;drag=null;active='';let end=first+span>=limit;
 if(contract!==k)resetInstrument();
 contract=k;raw=rows;tf=+id('tf').value;bars=aggregate(rows,tf);indexTicks();indexOTC();limit=bars.length;dataWarn=warning;
 if(reset){home();restoreMarks()}else{span=Math.min(limit,span);first=end?limit-span:clamp(first,0,limit-span);draw()}
 id('count').textContent=fmt(limit)+' баров';buttons();setStatus(auto?'Авто 5М':'Вручную');renderPage();checkAlerts()
}
async function refreshMarket(reset,scheduled=false){
 if(!online||scheduled&&(!id('replay').hidden||D.open))return;
 let seq=++serial,k=id('ticker').value,a=id('start').value,z=id('end').value;
 if(auto&&autoFollow&&scheduled){id('end').max=today();id('end').value=z=today()}
 setStatus('Загрузка…');
 try{
 if(!a||!z||a>z)throw Error('Проверь даты');
 let cut=scheduled&&k===contract&&raw.length?raw.at(-1)[0].slice(0,10):a;
 let {rows,warning}=await marketRows(k,cut,z);if(seq!==serial||!online)return;
 if(cut>a)rows=raw.filter(r=>r[0].slice(0,10)<cut).concat(rows);
 setLive(k,rows,warning,reset);
 if(ticksOn&&scheduled)await fetchTicks().catch(e=>notify(e.message))
 }catch(e){if(seq!==serial)return;restoreFilters();dataWarn=e.message;setStatus('Ошибка обновления');notify(e.message)}
}
function chooseAuto(){clearInterval(interval);if(auto)interval=setInterval(()=>refreshMarket(false,true),300000)}
function offline(){
 ++serial;online=false;auto=false;token='';chooseAuto();contract='';resetInstrument();dataWarn='';rangeReset();setStatus('Архив');D.close();load(true)
}
function rangeReset(){id('ticker').innerHTML=originalOptions;range()}
function contracts(){
 let set=new Set([contract,...catalog.map(r=>r[0])].filter(Boolean)),year=+today().slice(0,4);
 for(let base of ['Si','CR','RI'])for(let y=year+1;y>=year-5;y--)for(let m of 'HMUZ')set.add(base+m+(y%10));
 return [...set]
}
function connection(){
 const k=contract||'SiH7';
 dialog('MOEX AlgoPack','<p>Запросы идут через приватный сервер терминала на apim.moex.com. Ключ остаётся в памяти вкладки до перезагрузки или отключения. На сервере он не сохраняется.</p><label>API-токен<input id="key" type="password" autocomplete="off" placeholder="'+(token?'Уже введён':'Токен DataShop')+'"></label><label>Контракт<input id="code" maxlength="4" list="codes" value="'+k+'"></label><datalist id="codes">'+contracts().map(v=>'<option>'+v+'</option>').join('')+'</datalist><div class="pair"><label>С<input type="date" id="aDate" value="'+(online?id('start').value:today(-4))+'"></label><label>По<input type="date" id="zDate" value="'+(online?id('end').value:today())+'"></label></div>'+check('auto','Обновлять раз в 5 минут при открытой вкладке',online?auto:true)+'<p>Для ограниченного тарифа выбери более ранние даты. Доступны Si, CR и RI. ОИ участников относится ко всем сериям базового актива.</p>'+warn+actionBtn('sync','Подключить и загрузить')+(online?btn('disconnect','Отключить и вернуться к архиву'):''));
 if(online){id('disconnect').onclick=offline;errorMsg(stage+' · '+(dataWarn||'Обновлено до '+raw.at(-1)[0]))}
 id('sync').onclick=async()=>{
 let key=id('key').value.trim().replace(/^Bearer\s+/i,'')||token,k=id('code').value.trim().toUpperCase().replace(/^SI/,'Si'),a=id('aDate').value,z=id('zDate').value,enabled=id('auto').checked;
 if(!/^(Si|CR|RI)[FGHJKMNQUVXZ]\d$/.test(k))return errorMsg('Укажи краткий код, например SiH7 или CRH7.');
 if(!a||a>z||z>today())return errorMsg('Проверь даты периода.');
 let button=id('sync');button.disabled=true;errorMsg('Проверяю TradeStats и FUTOI…');
 try{let {rows,warning}=await marketRows(k,a,z,key);if(!button.isConnected||!D.open)return;
 ++serial;token=key;online=true;auto=enabled;autoFollow=z===today();chooseAuto();id('ticker').innerHTML=[...new Set([k,...contracts()])].map(v=>'<option>'+v+'</option>').join('');providerDates();id('start').value=a;id('end').value=z;id('key').value='';D.close();setLive(k,rows,warning,true);notify(warning||'Данные AlgoPack получены')
 }catch(e){if(button.isConnected)errorMsg(e.message)}finally{button.disabled=false}
 }}
id('connect').onclick=connection;id('end').onchange=()=>autoFollow=id('end').value===today();

const fullGroups=groups.concat(groups.map(x=>'Счета · '+x)),types=['Ф. лонг / Ю. шорт','Ф. шорт / Ю. лонг','Юрик / Юрик'];
let viewData=[],startAt=0,charts=[],hover=null,rollRows=null,rollSeq=0;
function signal(b){
 let [fl,fs,yl,ys]=b.change;if([fl,fs,yl,ys].includes(null))return null;
 const matches=[Math.min(fl,ys),Math.min(fs,yl),Math.min(yl,ys)];
 let n=Math.max(...matches);return n>0?{n,i:matches.indexOf(n)}:null
}
function flow(rows){let sums=[0,0,0,0,0,0,0,0,0,0],out=[];
 for(let b of rows){let a=[...b.change,b.doi,b.delta];out.push(a.map((x,j)=>x==null?null:sums[j]+=x))}return out}
function liquid(rows){const signals=rows.map((b,j)=>({b,j,s:signal(b)})).filter(d=>d.s&&signalTypes[d.s.i]).sort((a,b)=>b.s.n-a.s.n);return signals.slice(0,Math.min(100,Math.ceil(rows.length*.05)))}
function openData(signals=false){
 let rows=viewData.length&&[1,2].includes(page.selectedIndex)?viewData:bars.slice(0,limit);
 const build=()=>{const v=signals?liquid(rows).map(({b,s})=>[b.t,types[s.i],fmt(s.n),fmt(b.p),fmt(b.v),sg(b.doi)]):rows.map(b=>[b.t,b.o,b.h,b.l,b.p,b.v,b.delta,b.oi,b.doi,...b.f].map((x,i)=>i?fmt(x):x)).reverse();
 dialog(signals?'Ликвидные бары':'Данные по барам',(signals?'<div class="band">'+types.map((s,i)=>check('st'+i,s,signalTypes[i])).join('')+'</div><p>Оценка по FUTOI. Для каждой пары берём меньший из двух положительных приростов. Выбираем пару с наибольшим совпадением и показываем до 5% баров с максимальным результатом, максимум 100. Это не установленные контрагенты.</p>':'<p>Последние 1 000 баров выбранного диапазона. Все строки доступны в CSV.</p>')+(v.length?table(signals?['Время','Категория','Совпадение','Цена','Объём','Δ ОИ']:['Время','Откр.','Макс.','Мин.','Закр.','Объём','Δ','ОИ','Δ ОИ',...fullGroups],v.slice(0,1000)):'<p>Нет подходящих баров.</p>')+btn('saveData','Скачать CSV'),true);
 if(signals)types.forEach((s,i)=>id('st'+i).onchange=e=>{signalTypes[i]=e.target.checked;build();paintPanes()});
 id('saveData').onclick=()=>downloadCSV([Array.from(inside.querySelectorAll('th'),x=>x.textContent),...v],contract+'-'+(signals?'signals':'bars'))};build()
}
function downloadCSV(rows,name){let link=document.createElement('a');link.download=name+'.csv';link.href=URL.createObjectURL(new Blob(['\ufeff'+rows.map(a=>a.map(x=>String(x??'').replace(/\u00a0/g,'')).join(';')).join('\n')],{type:'text/csv'}));link.click();setTimeout(()=>URL.revokeObjectURL(link.href),2000)}
async function continuous(){
 let i=catalog.findIndex(v=>v[0]===contract);if(i<0||!catalog[i+1])return;
 let n=++rollSeq,seq=serial,prev=catalog[i+1][0],r=await fetch('data/'+prev+'.bin'),data=await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).json();
 if(n!==rollSeq||seq!==serial||!roll)return;
 let offset=raw[0][1]-data.at(-1)[4];rollRows=aggregate(data.map(a=>[a[0],...a.slice(1,5).map(x=>x+offset),...a.slice(5)]),tf);panes(true)
}
function panes(reset=false){
 const isFlow=page.selectedIndex===2;
 viewData=roll&&rollRows&&!online?[...rollRows,...bars]:bars;const max=viewData.length;
 if(reset){startAt=Math.max(0,max-195);hover=null}
 let idx=enabled.map((v,i)=>v?i:-1).filter(i=>i>=0);
 if(isFlow)idx=[8,9,...idx];
 const canRoll=!online&&catalog.findIndex(v=>v[0]===contract)<catalog.length-1&&bars[0].t===aggregate(raw.slice(0,1),tf)[0].t;
 workspace.innerHTML='<div class="band"><b>'+contract+' · '+(isFlow?'Flow':'F&Y')+'</b>'+btn('sigs','Сигналы')+btn('dataView','Данные')+btn('panels','Панели')+(!isFlow?check('cum','Накопительно',fyCum):'')+(canRoll?check('roll','Склейка роллов',roll):'')+'<span class="scale" id="focus"></span><input id="panRange" aria-label="Период" type="range" min="0" max="'+Math.max(0,max-195)+'" value="'+startAt+'"></div><p class="small">'+(isFlow||fyCum?'Сумма доступных изменений от начала периода. Пропуски не заполняются.':'Изменения к предыдущему бару. Метки на графике показывают оценку по FUTOI.')+(canRoll&&roll?' Цена предыдущего контракта сдвинута на разницу при смене серии.':'')+'</p><div id="panes"></div>';
 const totals=flow(viewData),liqs=new Map(liquid(viewData).map(r=>[r.j,r.s]));
 charts=[-1,...idx].map(i=>{
 let el=document.createElement('div');el.className='pane'+(i>=8?' grow':'');el.innerHTML='<canvas></canvas><div class="key"></div>';id('panes').append(el);
 const canvas=el.firstChild;canvas.onpointermove=e=>{hover=clamp(Math.floor(e.offsetX/(el.clientWidth-77)*Math.min(max,195)),0,194);paintPanes()};canvas.onpointerleave=()=>{hover=null;paintPanes()};
 return {canvas,i,title:i<0?contract+' · Цена':fullGroups[i]||['Δ ОИ · контракт','Дельта объёма'][i-8],vals:viewData.map((b,j)=>i<0?b.p:isFlow||fyCum?totals[j][i]:b.change[i]),liqs}
 });
 id('panRange').oninput=e=>{startAt=+e.target.value;paintPanes()};id('sigs').onclick=()=>openData(true);id('dataView').onclick=()=>openData(false);
 if(id('cum'))id('cum').onchange=e=>{fyCum=e.target.checked;panes()};
 if(id('roll'))id('roll').onchange=async e=>{roll=e.target.checked;if(roll){try{await continuous()}catch{roll=false;notify('Не удалось загрузить предыдущий контракт');panes(true)}}else panes(true)};
 id('panels').onclick=()=>{dialog('Панели',fullGroups.map((s,i)=>check('p'+i,s,enabled[i])).join(''));enabled.forEach((v,i)=>id('p'+i).onchange=e=>{enabled[i]=e.target.checked;panes()})};
 paintPanes()
}
function paintPanes(){
 if(!id('panes'))return;
 for(let {canvas,i,title,vals,liqs} of charts){
 const w=canvas.clientWidth,h=canvas.clientHeight,r=devicePixelRatio||1;if(!w||!h)continue;
 canvas.width=w*r;canvas.height=h*r;let g=canvas.getContext('2d');g.scale(r,r);
 let sub=vals.slice(startAt,startAt+195),v=sub.filter(x=>x!=null),N=sub.length,step=(w-77)/N,j=clamp(hover??N-1,0,N-1),curve=i<0||fyCum||page.selectedIndex===2;
 id('focus').textContent=viewData[startAt+j]?.t||'';
 canvas.nextSibling.textContent=title+'   '+fmt(sub[j]);
 if(!v.length){g.fillStyle=mute;g.fillText('Нет снимков в этом диапазоне',14,h/2);continue}
 let min=Math.min(...v),max=Math.max(...v);if(!curve){min=Math.min(0,min);max=Math.max(0,max)}
 const y=n=>h-12-(h-40)*(n-min)/(max-min||1),s=i<0?blue:i%2?down:up;
 g.font='12px Arial';g.fillStyle=mute;g.fillText(fmt(max),w-71,29);g.fillText(fmt(min),w-71,h-9);
 g.fillStyle=grid;for(let x=0;x<w-76;x+=100)g.fillRect(x,0,1,h);g.fillRect(0,y(curve?min:0),w-77,1);
 for(let [k,n] of sub.entries()){if(n==null)continue;let x=(k+.5)*step;
 if(curve){g.strokeStyle=s;g.lineWidth=1.5;if(sub[k-1]!=null){g.beginPath();g.moveTo(x-step,y(sub[k-1]));g.lineTo(x,y(n));g.stroke()}g.fillStyle=s;g.fillRect(x-1,y(n)-1,2,2);
 if(i===-1&&liqs.has(startAt+k)){g.fillStyle=[up,down,'#ffc361'][liqs.get(startAt+k).i];g.beginPath();g.arc(x,y(n),4,0,7);g.fill()}}
 else{g.fillStyle=color(n);g.fillRect(x-step*.36,y(0),Math.max(1,step*.72),y(n)-y(0))}
 }
 if(hover!=null){g.fillStyle='#92a4bf99';g.fillRect(step*(j+.5),0,1,h)}
 }
}
function summary(){
 let days=new Map();for(let b of bars){let k=b.t.slice(0,10);if(!days.has(k))days.set(k,[]);days.get(k).push(b)}
 const rows=[...days].reverse().map(([day,v])=>{let a=v[0],z=v.at(-1),f=v.findLast(b=>!b.f.includes(null));
 return [day,fmt(a.o),fmt(z.p),nfmt((z.p/a.o-1)*100)+'%',fmt(v.reduce((n,b)=>n+b.v,0)),v.every(b=>b.delta!=null)?sg(v.reduce((n,b)=>n+b.delta,0)):'—',z.oi==null||a.oi0==null?'—':sg(z.oi-a.oi0),f?f.t.slice(11):'—',f?sg(f.f[0]-f.f[1]):'—',f?sg(f.f[2]-f.f[3]):'—',f?fmt(f.f[4]):'—',f?fmt(f.f[5]):'—']});
 const cols=['Дата','Открытие','Закрытие','Изм.','Объём','Дельта','Δ ОИ','Снимок','Нетто Ф','Нетто Ю','Ф. лонг, счетов','Ф. шорт, счетов'];
 workspace.innerHTML='<div class="band"><b>'+contract+' · Сводка за '+days.size+' дн.</b>'+btn('sumCSV','Скачать CSV')+btn('datas','Все бары')+'</div><p>По календарным дням МСК. Нетто равно лонгам за вычетом шортов по последнему полному снимку FUTOI за день.</p>'+table(cols,rows);
 id('sumCSV').onclick=()=>downloadCSV([cols,...rows],contract+'-days');id('datas').onclick=()=>openData()
}
function study(){
 workspace.innerHTML='<div class="band"><b>Исследование · '+contract+'</b><select id="factor">'+[...fullGroups,'Δ ОИ','Дельта объёма'].map(x=>'<option>'+x+'</option>').join('')+'</select><label>Порог ±'+inputN('cut',100)+'</label><label>Горизонт, баров '+inputN('horizon',3)+'</label>'+actionBtn('test','Рассчитать')+'</div><p>Для баров с изменением выше порога или ниже его отрицательного значения считаем изменение цены от закрытия сигнального бара до закрытия через N баров. Доходности без комиссий, окна могут пересекаться. Переходы между датами исключены.</p><div id="answer"></div><div class="band"><b>Сопоставить время Si / CR</b><label>Второй контракт <input maxlength="4" id="pairCode" value="'+(contract.startsWith('CR')?'Si':'CR')+contract.slice(2)+'"></label>'+btn('compare','Сравнить в AlgoPack')+'</div><p id="pairResult"></p>';
 function run(){let i=id('factor').selectedIndex,h=clamp(Math.trunc(+id('horizon').value),1,500),t=Math.abs(+id('cut').value);id('horizon').value=h;let samples=[[],[]];
 bars.forEach((b,j)=>{let z=bars[j+h],x=[...b.change,b.doi,b.delta][i];if(x==null||!z||b.t.slice(0,10)!==z.t.slice(0,10)||Math.abs(x)<t||!x)return;samples[x>0?0:1].push((z.p/b.p-1)*100)});
 id('answer').innerHTML=table(['Условие','Наблюдений','Среднее','Медиана','Доля роста','Минимум','Максимум'],samples.map((v,j)=>{let n=v.length;v.sort((a,b)=>a-b);return [j?'≤ −'+t:'≥ +'+t,n,...(n?[v.reduce((a,b)=>a+b)/n,(v[Math.floor(n/2)]+v[Math.floor((n-1)/2)])/2,100*v.filter(x=>x>0).length/n,v[0],v.at(-1)].map(x=>x.toFixed(3)+'%'):Array(5).fill('—'))]}))}
 id('test').onclick=run;run();id('compare').onclick=async()=>{if(!online)return connection();let el=id('pairResult');el.textContent='Загрузка…';
 try{let other=id('pairCode').value.toUpperCase().replace(/^SI/,'Si'),second=aggregate((await marketRows(other,id('start').value,id('end').value)).rows,tf),m=new Map(second.map(b=>[b.t,b])),pairs=bars.filter(b=>m.has(b.t)).map(b=>[b.p/b.o-1,m.get(b.t).p/m.get(b.t).o-1]),n=pairs.length;
 let mean=i=>pairs.reduce((s,p)=>s+p[i],0)/n,a=mean(0),b=mean(1),sum=(i,j)=>pairs.reduce((s,[x,y])=>s+(x-a)**i*(y-b)**j,0),corr=sum(1,1)/Math.sqrt(sum(2,0)*sum(0,2));el.textContent='Общих баров '+n+' · корреляция внутрибара по доходностям '+(Number.isFinite(corr)?corr.toFixed(4):'—')
 }catch(e){el.textContent=e.message}}
}
function renderPage(){
 if(!bars.length)return;roll=false;rollRows=null;rollSeq++;closeMenu();pause();id('replay').hidden=true;limit=bars.length;
 let j=page.selectedIndex;workspace.hidden=!j;document.body.classList.toggle('other',j>0);workspace.innerHTML='';workspace.scrollTop=0;
 if(!j){resize();return}
 if(j<=2)panes(true);else if(j===3)optionView();else if(j===4)summary();else study()
}
page.onchange=renderPage;window.addEventListener('resize',paintPanes);

let tapeIndex=new Map(),book=[],orders=[],optThreshold=200;
function levelsMenu(){
 dialog('Горизонтальные уровни','<p>Потяни уровень мышью на графике или укажи точную цену. Разметка запоминается для контракта, начала диапазона и таймфрейма.</p>'+btn('drawLevel','Поставить уровень на графике')+'<label>Цена '+inputN('priceLevel',bars[first+span-1].p)+'</label><label>Подпись<input maxlength="24" id="levelName"></label><label>Цвет<input id="lineColor" type="color" value="#ffbf63"></label><label>Толщина'+inputN('lineWidth',1,1)+'</label>'+check('solid','Сплошная линия',false)+btn('addLevel','Добавить уровень')+marks.map((m,i)=>m.type==='level'?btn('rm'+i,'Удалить · '+fmt(m.p)+' '+escapeHtml(m.label)):'').join(''));
 id('drawLevel').onclick=()=>{D.close();tool('level')};id('addLevel').onclick=()=>{if(+id('priceLevel').value>0)marks.push({type:'level',p:+id('priceLevel').value,label:id('levelName').value,color:id('lineColor').value,width:clamp(+id('lineWidth').value,1,6),solid:id('solid').checked});saveMarks();draw();D.close()};
 marks.forEach((m,i)=>{if(m.type==='level')id('rm'+i).onclick=()=>{marks.splice(i,1);saveMarks();draw();levelsMenu()}})
}
function tickRows(rows){
 return rows.map(r=>{let when=String(r.systime||''),day=String(r.tradedate||r.tradate||when).slice(0,10),time=String(r.tradetime||when.slice(11)).slice(0,8),p=num(r.price),v=num(r.quantity??r.qty),oi=num(r.openposition??r.open_pos),side=String(r.buysell||'').toUpperCase();
 if(!/^\d{4}-\d\d-\d\d$/.test(day)||!/^\d\d:\d\d:\d\d$/.test(time)||!p||!v||!['B','S'].includes(side))return null;
 let min=+time.slice(0,2)*60 + +time.slice(3,5);
 return {t:day+' '+time,day,min,p,v,side,oi,no:String(r.tradeno||r.recno||[day,time,p,v,side].join('-'))}
 }).filter(Boolean)
}
function indexTicks(){
 let map=new Map();let prev;
 for(let r of ticks){
 const k=r.day+'/'+Math.floor(r.min/tf);let bucket=map.get(k)||new Map(),a=bucket.get(r.p)||{p:r.p,bid:0,ask:0,oi:null,k:[0,0,0,0]};
 a[r.side==='B'?'ask':'bid']+=r.v;
 if(prev&&prev.day===r.day&&prev.oi!=null&&r.oi!=null&&prev.batch===r.batch){
 let d=r.oi-prev.oi;a.oi=(a.oi||0)+d;if(d)a.k[(r.side==='B'?1:0)+(d<0?2:0)]+=Math.abs(d)
 }
 prev=r;bucket.set(r.p,a);map.set(k,bucket)
 }
 tapeIndex=map
}
function ingestTicks(rows,replace=false){
 let list=tickRows(rows);if(!list.length)throw Error('Нет сделок с ценой, количеством, временем и направлением.');
 let batch=Date.now();list.forEach(x=>x.batch=batch);
 const m=new Map((!replace&&tapeTicker===contract?ticks:[]).map(r=>[r.no,r]));for(let r of list)m.set(r.no,r);
 ticks=[...m.values()].sort((a,b)=>a.t.localeCompare(b.t)||Number(a.no)-Number(b.no)).slice(-150000);tapeTicker=contract;ticksOn=true;indexTicks();draw()
}
async function fetchTicks(){let k=contract;const r=await request('trades',k);if(k!==contract)return;ingestTicks(r.trades)}
function tapeMenu(){
 dialog('Лента сделок · '+contract,'<p>Для детального графика нужны сделки текущей сессии из AlgoPack или выгрузка CSV. Доступный фрагмент ленты может быть неполным. Первое изменение ОИ в каждом фрагменте пропускается.</p>'+row('Сделок',fmt(ticks.length))+row('Начало',ticks[0]?.t||'—')+row('Конец',ticks.at(-1)?.t||'—')+check('useTicks','Кластеры по сделкам',ticksOn)+actionBtn('getTape',online?'Загрузить сделки MOEX':'Подключить AlgoPack')+btn('depth','Глубина по ценам')+btn('profile','Выделить профиль ОИ')+'<p>CSV в UTF-8 по выбранному контракту. Колонки TRADEDATE, TRADETIME, PRICE, QUANTITY, BUYSELL (B/S), OPENPOSITION, TRADENO. Дата ГГГГ-ММ-ДД, время ЧЧ:ММ:СС.</p><input type="file" id="tradesFile" accept=".csv,.txt">'+warn);
 id('useTicks').onchange=e=>{ticksOn=e.target.checked&&!!ticks.length;e.target.checked=ticksOn;draw();if(!ticks.length)errorMsg('Сначала загрузи сделки.')};
 id('getTape').onclick=async()=>{if(!online)return connection();try{errorMsg('Загрузка…');await fetchTicks();tapeMenu()}catch(e){errorMsg(e.message)}};
 id('tradesFile').onchange=async e=>{try{let f=e.target.files[0];if(!f)return;if(f.size>30000000)throw Error('Ограничение файла 30 МБ.');let [h,...lines]=(await f.text()).trim().split(/\r?\n/),sep=h.includes(';')?';':',',names=h.toLowerCase().replaceAll('"','').split(sep).map(x=>x.trim());
 let rows=lines.map((l,i)=>{let cells=l.replaceAll('"','').split(sep),r=Object.fromEntries(names.map((s,i)=>[s,cells[i]?.replace(',','.').trim()]));r.tradeno||=i+1;return r}).filter(x=>!x.secid||x.secid===contract);
 ingestTicks(rows,true);tapeMenu()}catch(e){errorMsg(e.message)}};
 id('depth').onclick=depthView;id('profile').onclick=profileTool
}
function combined(from,to,min=-Infinity,max=Infinity){
 let all=new Map();for(let j=from;j<=to;j++){
 let levels=tapeIndex.get(bars[j]?.key);if(!levels)continue;
 for(let r of levels.values()){
 if(r.p<min||r.p>max)continue;
 let x=all.get(r.p)||{p:r.p,bid:0,ask:0,oi:null,add:0,exit:0};x.bid+=r.bid;x.ask+=r.ask;
 if(r.oi!=null){x.oi=(x.oi||0)+r.oi;x.add+=r.k[0]+r.k[1];x.exit+=r.k[2]+r.k[3]}
 all.set(r.p,x)
 }}
 return [...all.values()].sort((a,b)=>b.p-a.p)
}
function depthView(){
 let rows=combined(first,first+span-1);if(!rows.length){tapeMenu();errorMsg('Нет сделок в видимой области. Проверь контракт и даты.');return}
 let cols=['Цена','Bid','Ask','Оборот','Δ объёма','Набор ОИ','Выход ОИ','Δ ОИ'],records=rows.map(r=>[r.p,r.bid,r.ask,r.bid+r.ask,r.ask-r.bid,r.oi==null?null:r.add,r.oi==null?null:r.exit,r.oi]);
 dialog('Глубина · '+contract,'<p>'+dt(bars[first].t)+' — '+dt(bars[first+span-1].t)+' · Сумма доступных сделок по ценам на видимом участке. Bid соответствует агрессивной продаже, Ask — покупке.</p>'+table(cols,records.slice(0,3000))+btn('downTape','Скачать все уровни CSV'),true);id('downTape').onclick=()=>downloadCSV([cols,...records],contract+'-footprint')
}
function profileTool(){if(!ticks.length){tapeMenu();return errorMsg('Профиль строится только по ленте сделок.')}D.close();tool('profile')}
function profilePaint(m){
 const left=px(Math.min(m.i,m.j)),right=px(Math.max(m.i,m.j)),a=Math.min(m.p,m.q),b=Math.max(m.p,m.q),data=combined(Math.min(m.i,m.j),Math.max(m.i,m.j),a,b).filter(x=>x.oi!=null),peak=Math.max(1,...data.map(r=>Math.abs(r.oi)));
 ctx.strokeStyle='#7fa0d5';ctx.strokeRect(left,py(b),right-left,py(a)-py(b));
 if(!data.length)text('Нет тиков с ОИ',left+3,py(b)+14,mute);
 for(let r of data){box(left,py(r.p)-1,Math.abs(r.oi)/peak*(right-left),3,color(r.oi)+'a8');if(Math.abs(r.oi)===peak)text(sg(r.oi),left+3,py(r.p)-10,'white')}
}
function overlays(view){
 if(ticksOn&&tapeTicker===contract){
 let seen=0;
 for(let [j,b] of view.entries()){let levels=tapeIndex.get(b.key);if(!levels)continue;seen++;
 let sets=[...levels.values()],top=Math.max(1,...sets.map(r=>r.bid+r.ask+(r.unknown||0))),gap=Math.abs(py(priceStep())-py(0));
 for(let r of sets){
 let x=px(first+j),y=py(r.p),s=color(r.ask-r.bid);
 if(dx>=58&&gap>=12){box(x-dx*.47,y-gap/2,dx*.94,gap-1,s+'36');text((r.unknown&&!r.bid?'—':r.bid)+' × '+(r.unknown&&!r.ask?'—':r.ask)+(r.unknown?' · ?'+short(r.unknown):''),x,y,'white','center',11)}
 else if(dx>=14)box(x-dx*.46,y,dx*.92*(r.bid+r.ask+(r.unknown||0))/top,Math.max(1,gap),s+'90');
 }
 for(let k=0;k<4;k++)if(flags[k]){
 const r=sets.reduce((a,b)=>a.k[k]>b.k[k]?a:b);if(!r.k[k]||r.k[k]<threshold)continue;
 let x=px(first+j),y=py(r.p),rad=clamp(Math.log2(1+r.k[k]),2,Math.max(3,Math.min(dx/2,13))),s=[up,down,down,up][k];
 // Ticks stay on price: slanted strokes are not FUTOI participant symbols.
 ctx.save();ctx.beginPath();ctx.moveTo(x-rad,y+(k<2?rad:-rad)*.45);ctx.lineTo(x+rad,y-(k<2?rad:-rad)*.45);ctx.strokeStyle=s;ctx.lineWidth=2;ctx.stroke();ctx.restore()
 }}
 if(!seen)text('Нет сделок в видимом диапазоне',X/2,T+14,'#e1ba76','center')
 }
 let prev=-35;for(let [j,b] of view.entries()){let x=px(first+j);if(x-prev<31)continue;
 let sig=participant?signal(b):null,f=acct?b.change.slice(4,6):[],labels=[];
 if(sig&&signalTypes[sig.i]&&sig.n>=threshold)labels.push(['≈ФЛ','≈ФШ','≈Ю'][sig.i]);
 f.forEach((n,j)=>{if(n!=null&&Math.abs(n)>=acctMin)labels.push((j?'Ш':'Л')+sg(n))});if(labels.length){text(labels.join(' '),x,py(b.h)-14,'#efc378','center');prev=x}
 }
 for(let r of optLines.filter(x=>x.under===contract)){let y=py(r.k);if(y<T||y>=Y)continue;let col=r.call?up:down;line(0,y,X,y,col+'a0',1,[6,3]);box(0,y-9,127,18,'#212b3c');text((r.call?'Call ':'Put ')+fmt(r.k)+' · '+short(r.oi),4,y,col)}
}
function alertMenu(){
 dialog('Алерты · '+contract,'<p>Проверка по последнему загруженному бару при обновлении AlgoPack. Срабатывание одноразовое, уведомление появляется в открытой вкладке.</p><label>Условие<select id="cond"><option>Цена ≥</option><option>Цена ≤</option><option>|Δ ОИ| ≥</option><option>Объём ≥</option><option>|Дельта| ≥</option></select></label><label>Значение'+inputN('target',bars.at(-1).p)+'</label>'+btn('addAlert','Добавить')+alertList.map((a,i)=>btn('del'+i,'Удалить · '+escapeHtml(a.name))).join(''));
 id('addAlert').onclick=()=>{let idx=id('cond').selectedIndex,x=num(id('target').value);if(x==null)return;alertList.push({k:contract,idx,x,name:contract+' '+id('cond').selectedOptions[0].text+' '+x});storeLocal('alerts',alertList);alertMenu()};
 alertList.forEach((a,i)=>id('del'+i).onclick=()=>{alertList.splice(i,1);storeLocal('alerts',alertList);alertMenu()})
}
function checkAlerts(){let z=bars.at(-1),hit=[];alertList=alertList.filter(a=>{let n=[z.p,z.p,z.doi==null?null:Math.abs(z.doi),z.v,z.delta==null?null:Math.abs(z.delta)][a.idx];if(a.k===contract&&n!=null&&(a.idx===1?n<=a.x:n>=a.x)){hit.push(a.name);return false}return true});
 if(hit.length){id('alarm').textContent=z.t+' · '+hit.join(' / ')+' ×';id('alarm').hidden=false;storeLocal('alerts',alertList)}}
id('alarm').onclick=()=>id('alarm').hidden=true;
async function orderView(){
 if(!online)return connection();let k=contract;
 dialog('Заявки и стакан · '+k,'<p>Агрегаты по 5 минутам. Отдельные заявки внутри бара не идентифицируются.</p>'+warn,true);errorMsg('Запрашиваю OrderStats и OBStats…');
 let result=await Promise.allSettled(['orders','book'].map(type=>pages(type,k,id('start').value,id('end').value)));
 if(!D.open||!id('error'))return;
 const [orders,book]=result.map(r=>r.value||[]),map=new Map(book.map(r=>[stamp(r),r])),a=new Map(orders.map(r=>[stamp(r),r]));
 let times=[...new Set([...map.keys(),...a.keys()])].sort().reverse();
 errorMsg(result.filter(r=>r.reason).map(r=>r.reason.message).join(' · ')||(!times.length?'Нет данных':''));
 let cols=['Время','Выставлено B','Выставлено S','Отменено B','Отменено S','Спред','Bid L5','Ask L5'],vals=times.map(t=>{let r=a.get(t)||{},b=map.get(t)||{};return [t,r.put_vol_b,r.put_vol_s,r.cancel_vol_b,r.cancel_vol_s,b.spread_l1,b.vol_b_l5,b.vol_s_l5]});
 inside.insertAdjacentHTML('beforeend',table(cols,vals.slice(0,1000))+btn('ordCsv','Скачать CSV'));id('ordCsv').onclick=()=>downloadCSV([cols,...vals],k+'-orders')
}
function allTools(){
 const actions=[['Профиль ОИ',profileTool],['Лента сделок',tapeMenu],['Объём OTC',otcMenu],['Настроить панель',toolbar],['Глубина и наборы',depthView],['Заявки и стакан',orderView],['Алерты',alertMenu],['Сигналы',()=>openData(true)],['Данные',()=>openData()],['Накопительно',()=>{D.close();page.selectedIndex=2;renderPage()}],['Опционные уровни',()=>{D.close();page.selectedIndex=3;renderPage()}],['Конструкция',strategy],['Источники',connection]];
 dialog('Все функции','<div class="panelGrid">'+actions.map(([s],i)=>btn('act'+i,s)).join('')+'</div><p>Метки участников по изменениям FUTOI за бар. ФЛ и ФШ обозначают совпадение прироста позиций физлиц с противоположными позициями юрлиц. Л и Ш показывают изменение числа счетов физлиц.</p>'+check('parts','Оценка Ф/Ю на графике',participant)+check('accMark','Метки счетов',acct)+'<label>Порог по счетам'+inputN('acctMin',acctMin)+'</label>'+btn('removeProf','Удалить профили ОИ'));
 actions.forEach(([,fn],i)=>id('act'+i).onclick=fn);
 id('parts').onchange=e=>{participant=e.target.checked;draw()};id('accMark').onchange=e=>{acct=e.target.checked;draw()};id('acctMin').oninput=e=>{acctMin=Math.max(1,+e.target.value);draw()};id('removeProf').onclick=()=>{marks=marks.filter(m=>m.type!=='profile');saveMarks();D.close();draw()}
}

let selection=0,expiry='',optTab=0,legs=[],shock=1;
function optionRows(sec,market,base){
 let quotes=new Map(market.map(r=>[r.secid,r]));
 return sec.flatMap(s=>{
 let r=quotes.get(s.secid)||{},name=String(s.shortname||s.secid),asset=String(s.assetcode||'').toUpperCase(),type=String(s.optiontype||'').toUpperCase(),k=num(s.strike),date=String(s.lasttradedate||'').slice(0,10);
 if(![asset,name.toUpperCase(),String(s.secid).toUpperCase()].some(x=>x.startsWith(base.toUpperCase()))||!k||!/^\d{4}-\d\d-\d\d$/.test(date))return [];
 const call=/^(C|CALL|КОЛЛ)$/.test(type)||/\bC(A|E)?\b/i.test(name);
 if(!call&&!/^(P|PUT|ПУТ)$/.test(type)&&!(/\bP(A|E)?\b/i.test(name)))return [];
 return [{id:String(s.secid),date,call,k,oi:num(r.openposition),volume:num(r.voltoday),iv:num(r.volatility??r.iv),theory:num(r.theorprice),last:num(r.last),bid:num(r.bid),ask:num(r.offer),delta:num(r.openpositionchange)??(num(s.prevopenposition)!=null&&num(r.openposition)!=null?r.openposition-s.prevopenposition:null)}]
 })
}
async function loadOptions(){
 if(!online)return connection();let target=id('optStatus'),k=contract;
 try{
 target.textContent='Получаю серии MOEX…';let {securities,marketdata}=await request('options',k),rows=optionRows(securities,marketdata,k.slice(0,2));
 if(!rows.length)throw Error('Нет доступных серий по этому активу. Проверь подписку или загрузи снимок CSV.');
 if(k!==contract)return;
 saveSnapshot(rows,k);
 }catch(e){target.textContent=e.message}
}
function saveSnapshot(rows,k){
 let snap={at:new Date(Date.now()+10800000).toISOString().slice(0,19).replace('T',' '),under:k,spot:bars.at(-1).p,rows};
 snapshots=[snap,...snapshots].slice(0,12);storeLocal('options',snapshots);selection=0;expiry='';optionView()
}
function optionView(){
 const available=snapshots.filter(s=>s.under===contract);if(selection>=available.length)selection=0;
 let snap=available[selection],dates=[...new Set(snap?.rows.map(r=>r.date)||[])].sort();if(!dates.includes(expiry))expiry=dates[0]||'';
 workspace.innerHTML='<div class="band"><b>'+contract+' · Опционы</b>'+actionBtn('getOpts',online?'Загрузить MOEX':'Подключить AlgoPack')+btn('uploadOpts','Импорт CSV')+'<input type="file" id="optFile" hidden accept=".csv">'+btn('strategy','Конструкция')+(snap?'<select id="expiry" aria-label="Экспирация">'+dates.map(d=>'<option>'+d+'</option>').join('')+'</select><select id="snap" aria-label="Снимок">'+available.map(s=>'<option>'+escapeHtml(s.at)+'</option>').join('')+'</select>':'')+'</div><p id="optStatus"></p><div id="board"></div>';
 id('strategy').onclick=strategy;id('getOpts').onclick=loadOptions;id('uploadOpts').onclick=()=>id('optFile').click();
 id('optFile').onchange=async e=>{try{let [h,...lines]=(await e.target.files[0].text()).trim().split(/\r?\n/),sep=h.includes(';')?';':',',names=h.toLowerCase().split(sep).map(x=>x.trim());
 let rows=lines.map((l,i)=>{let cells=l.split(sep);let v=Object.fromEntries(names.map((s,j)=>[s,cells[j]?.replace(',','.').trim()]));v.secid||=contract+i;v.assetcode=contract.slice(0,2);return v}),v=optionRows(rows,rows,contract.slice(0,2));if(!v.length)throw Error('Проверь поля LASTTRADEDATE, STRIKE и OPTIONTYPE.');saveSnapshot(v,contract)
 }catch(e){id('optStatus').textContent=e.message}};
 if(!snap){id('board').innerHTML='<div class="empty"><h3>Опционная доска · '+contract+'</h3><p>Для выбранного контракта ещё нет снимков. Выбери «'+(online?'Загрузить MOEX':'Подключить AlgoPack')+'» или импортируй CSV. В браузере сохраняются последние 12 снимков.</p><p class="small">CSV по выбранному базовому активу, UTF-8. Поля SECID, LASTTRADEDATE (ГГГГ-ММ-ДД), STRIKE, OPTIONTYPE (C/P), OPENPOSITION, OPENPOSITIONCHANGE, VOLATILITY (%), THEORPRICE, LAST, BID, OFFER, VOLTODAY.</p></div>';return}
 id('snap').selectedIndex=selection;id('snap').onchange=e=>{selection=e.target.selectedIndex;optionView()};id('expiry').value=expiry;id('expiry').onchange=e=>{expiry=e.target.value;optionView()};
 const rows=snap.rows.filter(x=>x.date===expiry).sort((a,b)=>a.k-b.k),prev=new Map(available[selection+1]?.rows.map(r=>[r.id,r.oi])||[]);
 const tabs=['Доска','Визуал','История ОИ','Δ ОИ за день','IV / GEX','Крупные объёмы'];
 id('board').innerHTML='<div class="band">'+tabs.map((s,i)=>'<button id="o'+i+'" class="'+(optTab===i?'active':'')+'">'+s+'</button>').join('')+btn('pushOpts','Уровни на график')+btn('optCSV','CSV')+'</div><div id="optData"></div>';
 tabs.forEach((s,i)=>id('o'+i).onclick=()=>{optTab=i;optionView()});id('pushOpts').onclick=()=>{optLines=rows.filter(r=>r.oi>0).sort((a,b)=>b.oi-a.oi).slice(0,8).map(r=>({...r,under:contract}));page.selectedIndex=0;renderPage();notify('Уровней по ОИ в серии · '+optLines.length)};
 let cols=['SECID','LASTTRADEDATE','STRIKE','OPTIONTYPE','OPENPOSITION','OPENPOSITIONCHANGE','VOLATILITY','THEORPRICE','LAST','BID','OFFER','VOLTODAY'];
 id('optCSV').onclick=()=>downloadCSV([cols,...rows.map(r=>[r.id.replace(/^[=+@-]/,"'"),r.date,r.k,r.call?'C':'P',r.oi,r.delta,r.iv,r.theory,r.last,r.bid,r.ask,r.volume])],contract+'-options');
 let board=id('optData');if(optTab===1){
 let strikes=[...new Set(rows.map(r=>r.k))],sums=strikes.map(k=>[k,...[true,false].map(flag=>{let v=rows.filter(r=>r.k===k&&r.call===flag&&r.oi!=null);return v.length?v.reduce((s,r)=>s+r.oi,0):null})]),m=Math.max(1,...sums.flatMap(x=>x.slice(1)));
 board.innerHTML='<p>Call · ОИ / Страйк / Put · ОИ</p>'+sums.map(([k,a,b])=>'<div class="plotline"><div>'+short(a)+'<i style="width:'+a/m*70+'%"></i></div><b>'+fmt(k)+'</b><div><i style="width:'+b/m*70+'%"></i>'+short(b)+'</div></div>').join('');return
 }
 if(optTab===2){board.innerHTML=table(['Снимок МСК','Call ОИ','Put ОИ','Страйков'],available.map(s=>{let v=s.rows.filter(x=>x.date===expiry);return [s.at,...[true,false].map(call=>{let a=v.filter(x=>x.call===call&&x.oi!=null);return a.length?fmt(a.reduce((n,x)=>n+x.oi,0)):'—'}),new Set(v.map(x=>x.k)).size]}));return}
 if(optTab===4){
 board.innerHTML='<div class="band"><label>Цена фьючерса '+inputN('spot',snap.spot)+'</label><label>Сдвиг, % '+inputN('shock',shock)+'</label><label>Порог хеджа '+inputN('optThreshold',optThreshold)+'</label>'+btn('calcOpt','Рассчитать')+'</div><p>Сценарий Black-76 при ставке 0. Для знака GEX приняты +Call и −Put. ОИ из источника без пересчёта. Хедж равен −γ × ОИ × знак × сдвиг цены, в эквиваленте фьючерсов. Фактическая позиция ММ неизвестна. Дата расчёта по времени снимка.</p><div id="gex"></div>';
 const calc=()=>{let F=+id('spot').value;shock=+id('shock').value;optThreshold=Math.max(0,+id('optThreshold').value);
 let t=(Date.parse(expiry+'T18:45:00+03:00')-Date.parse(snap.at.replace(' ','T')+'+03:00'))/31536000000;
 id('gex').innerHTML=table(['Опцион','Страйк','IV %','Гамма','GEX на 1%','Хедж','Порог'],rows.map(r=>{
 let st=r.iv/100*Math.sqrt(t),d=(Math.log(F/r.k)+st*st/2)/st,g=st>0&&F>0?Math.exp(-d*d/2)/(Math.sqrt(2*Math.PI)*F*st):null,x=g==null||r.oi==null?null:g*r.oi*(r.call?1:-1)*F*.01;
 return [r.id,fmt(r.k),fmt(r.iv),g?.toFixed(7),x==null?'—':nfmt(x),x==null?'—':sg(Math.round(-x*shock)),x!=null&&Math.abs(x*shock)>=optThreshold?'●':''] }))};
 id('calcOpt').onclick=calc;calc();return
 }
 if(optTab===3)rows.sort((a,b)=>Math.abs(b.delta)-Math.abs(a.delta));
 if(optTab===5)rows.sort((a,b)=>b.volume-a.volume);
 board.innerHTML=(optTab===5?'<p>Сортировка по суммарному дневному объёму. Данных об отдельных заявках в этом снимке нет.</p>':'')+table(['Серия','Тип','Страйк','ОИ','Δ за день','Δ к снимку','Объём','IV %','Теор.','Цена','Bid','Ask'],rows.map(r=>[r.id,r.call?'Call':'Put',fmt(r.k),fmt(r.oi),sg(r.delta),prev.get(r.id)==null||r.oi==null?'—':sg(r.oi-prev.get(r.id)),...['volume','iv','theory','last','bid','ask'].map(x=>fmt(r[x]))]))
}
function strategy(){
 let p=bars.at(-1).p;dialog('Конструкция · результат на экспирации','<p>Одна дата экспирации, расчёт в пунктах, без комиссий. Положительное количество для покупки, отрицательное для продажи. Для фьючерса задай цену входа вместо страйка.</p><label>Тип<select id="legType"><option>Call</option><option>Put</option><option>Фьючерс</option></select></label><label>Страйк / вход '+inputN('strike',p)+'</label><label>Премия '+inputN('premium',0)+'</label><label>Количество '+inputN('qty',1)+'</label>'+btn('addLeg','Добавить позицию')+legs.map((l,i)=>btn('leg'+i,'Убрать · '+l.type+' '+l.k+' × '+l.q+' · премия '+l.pr)).join('')+'<label>Рублей за пункт '+inputN('mult',1)+'</label><div id="payoff"></div>',true);
 function result(){const points=[...new Set([...Array.from({length:21},(_,i)=>roundP(p*(.9+i*.01))),...legs.map(l=>l.k)])].sort((a,b)=>a-b);id('payoff').innerHTML=legs.length?table(['Цена','Результат, п.','Результат, ₽'],points.map(x=>{let y=legs.reduce((s,l)=>s+l.q*(l.type==='Фьючерс'?x-l.k:Math.max(0,(x-l.k)*(l.type==='Call'?1:-1))-l.pr),0);return [fmt(x),nfmt(y),nfmt(y*+id('mult').value)]})):''}
 id('mult').oninput=result;result();id('addLeg').onclick=()=>{if(+id('strike').value>0&&+id('qty').value)legs.push({type:id('legType').value,k:+id('strike').value,q:+id('qty').value,pr:+id('premium').value});strategy()};legs.forEach((l,i)=>id('leg'+i).onclick=()=>{legs.splice(i,1);strategy()})
}
alertList=cache('alerts',[]);snapshots=cache('options',[]);
for(let [k,label,fn] of [['profileBtn','Профиль ОИ',profileTool],['tapeBtn','Глубина',tapeMenu],['optionsBtn','Опционы',()=>{page.selectedIndex=3;renderPage()}],['quick','Алерты',alertMenu]]){
 const el=document.createElement('button');el.id=k;el.textContent=label;el.onclick=fn;
 id('tools').insertBefore(el,id(k==='profileBtn'?'clusters':k==='quick'?'more':'analysis'))
}
id('more').onclick=()=>{allTools();inside.insertAdjacentHTML('beforeend',btn('undoLast','Отменить последнюю разметку')+btn('clean','Очистить разметку и опционные уровни'));
 id('undoLast').onclick=()=>{marks.pop();saveMarks();D.close();draw()};id('clean').onclick=()=>{marks=[];optLines=[];saveMarks();D.close();draw()}}

let otc=new Map(),otcRows=[];
function resetInstrument(){ticksOn=false;ticks=[];tapeIndex.clear();otc.clear();otcRows=[];optLines=[];legs=[];selection=0;expiry='';marks=[]}
function indexOTC(){
 otc.clear();for(const [date,time,n] of otcRows){let t=+time.slice(0,2)*60 + +time.slice(3,5),k=date+'/'+Math.floor((t-1)/tf);otc.set(k,(otc.get(k)||0)+n)}
}
function otcMenu(){
 dialog('OTC объём · '+contract,'<p>В архиве и подключённых свечах нет отдельного поля OTC. Можно загрузить собственные пятиминутные данные по текущему контракту. Непокрытые бары останутся пустыми.</p><p>CSV в UTF-8. Три столбца через точку с запятой. Дата ГГГГ-ММ-ДД, время конца бара ЧЧ:ММ и объём.</p><input type="file" id="otcCsv" accept=".csv">'+warn);
 id('otcCsv').onchange=async e=>{let f=e.target.files[0];if(!f)return;
 let v=(await f.text()).split(/\r?\n/).map(x=>x.split(';')).filter(([d,t,n])=>iso(d+' '+t)&&num(n)!=null&&+n>=0).map(([d,t,n])=>[d,t,+n]);
 if(!v.length)return errorMsg('Проверь формат входного файла.');otcRows=v;indexOTC();D.close();tabMode(6);notify('Загружено строк OTC · '+v.length)}
}
const toolItems=Array.from(id('tools').querySelectorAll('button:not(#more)')),origOrder=toolItems.map(el=>el.id);
let layout=cache('layout',origOrder),hidden=cache('hidden',[]);
function arrange(){id('tools').querySelectorAll('hr').forEach(el=>el.remove());for(let k of layout)if(origOrder.includes(k)){id(k).hidden=hidden.includes(k);id('tools').insertBefore(id(k),id('more'))}}
function toolbar(){
 dialog('Настройка панели',layout.filter(k=>origOrder.includes(k)).map((k,i)=>'<div class="pair">'+check('pin'+i,tools[k]||id(k).textContent,!hidden.includes(k))+'<button style="max-width:92px" id="left'+i+'">Левее</button></div>').join('')+btn('restoreTools','Сбросить'));
 function update(){storeLocal('layout',layout);storeLocal('hidden',hidden);arrange()}
 layout.forEach((k,i)=>{id('pin'+i).onchange=e=>{hidden=e.target.checked?hidden.filter(x=>x!==k):[...hidden,k];update()};id('left'+i).onclick=()=>{if(i>0){layout.splice(i,1);layout.splice(i-1,0,k);update();toolbar()}}});id('restoreTools').onclick=()=>{layout=origOrder.slice();hidden=[];update();toolbar()}
}
arrange();range();buttons();new ResizeObserver(resize).observe(c);resize();load();
