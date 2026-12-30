/* node --test visual-v10.test.mjs. Uses NO live API, real recorder, or
   personal browser. The browser case embeds the production Footprint engine. */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,realpath,rm,access} from 'node:fs/promises';
import {createServer} from 'node:http';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {tmpdir} from 'node:os';
import {join,dirname,basename} from 'node:path';
import vm from 'node:vm';
const asset=name=>readFile(new URL('./public/'+name,import.meta.url),'utf8');
const sandbox={};vm.runInNewContext(await asset('visual-v10.js'),sandbox);
const policy=sandbox.siVisualV10Math,plain=x=>JSON.parse(JSON.stringify(x));
test('persist only validated visual enums, never unrelated keys or arbitrary identifiers',()=>{
  const map=new Map(),storage={getItem:k=>map.get(k),setItem:(k,v)=>map.set(k,v)};
  policy.save(storage,'SiH7',{mode:'oi',group:'5',heat:'soft',token:'unrelated',source:'unknown'});
  policy.save(storage,'not-a-ticker',{mode:'delta'});assert.equal(map.size,1);
  assert.deepEqual(plain(policy.read(storage,'sih7')),{mode:'oi',group:'5',heat:'soft'});
  assert.deepEqual(plain(policy.read(storage,'CRH7')),plain(policy.defaults));
  assert.deepEqual(JSON.parse([...map.values()][0]),{mode:'oi',group:'5',heat:'soft'});
  assert.equal(policy.symbol('CNYRUBF'),'CNYRUBF');assert.equal(policy.symbol('SiZ0'),'SIZ0');assert.equal(policy.symbol('../SiH7'),'');
});
test('corrupt/blocked storage falls back without changing data and rejects non-enum values',()=>{
  assert.deepEqual(plain(policy.read({getItem(){return 'bad json';}},'SiH7')),plain(policy.defaults));
  const denied={getItem(){throw Error()},setItem(){throw Error()}};
  assert.deepEqual(plain(policy.read(denied,'SiH7')),plain(policy.defaults));policy.save(denied,'SiH7',{mode:'oi'});
  assert.deepEqual(plain(policy.clean({mode:['oi'],group:'0;extra',heat:'url(example)'})),plain(policy.defaults));
});
const exe=process.env.SI_BROWSER || join(process.env['ProgramFiles(x86)']||'C:/Program Files (x86)','Microsoft','Edge','Application','msedge.exe');
const hasBrowser=await access(exe).then(()=>true,()=>false);
function checkUI(){
  const qs=k=>document.querySelector(k),all=k=>Array.from(document.querySelectorAll(k));
  const check=(v,msg)=>{if(!v)throw Error(msg);};
  const eq=(a,b,msg)=>{if(JSON.stringify(a)!==JSON.stringify(b))throw Error(msg+'; actual '+JSON.stringify(a)+' expected '+JSON.stringify(b));};
  const click=id=>qs(id).click(),mode=m=>click('[data-v10-mode="'+m+'"]');
  const select=(id,v)=>{const s=qs(id);s.value=v;s.dispatchEvent(new Event('change',{bubbles:true}));};
  const cell=p=>qs('.fp-cell[data-row="'+p+'"]');
  const vals=p=>Array.from(cell(p).querySelectorAll('.fp-num'),i=>i.textContent);
  check(qs('#tools #v10-visual-open'),'fallback mount');const host=document.createElement('div');host.id='v10-workbar';host.innerHTML='<div class="v10-actions"></div>';document.body.prepend(host);
  window.dispatchEvent(new Event('si-v10-workspace-ready'));check(qs('#v10-workbar #v10-visual-open'),'mount in workspace');
  click('#v10-visual-open');check(qs('#fp-pro').open,'open through discoverable button');check(qs('#fp-empty').hidden===false,'empty is explicit');
  mode('volume');check(getComputedStyle(qs('#v10-visual')).display!=='none','settings visible without data');eq(window.tapeCount(),0,'no invented bars or ticks');
  window.fill('SiH7');eq(qs('#fp-matrix').className,'fp-volume','selected mode survives load');eq(vals(100),['10'],'volume');
  mode('sides');eq(vals(100),['3','7'],'Bid × Ask');eq(vals(101),['—','—'],'unknown side never becomes an observed zero');
  mode('delta');eq(vals(100),['+4'],'volume delta');eq(vals(101),['—'],'missing side delta');
  mode('oi');eq(vals(100),['0'],'measured zero');eq(vals(101),['—'],'missing OI');eq(vals(102),['0'],'explicit zero');
  mode('combined');eq(vals(100),['10','+4','0'],'combined column order');eq(vals(101),['4','—','—'],'combined missing data');
  select('#v10v-group','5');eq(vals(20),['16','+2*','0*'],'aggregated price bins and partial coverage marks');
  select('#v10v-heat','soft');check(getComputedStyle(cell(20)).backgroundImage.includes('linear-gradient'),'actual soft heat');
  select('#v10v-heat','off');eq(getComputedStyle(cell(20)).backgroundColor,'rgba(0, 0, 0, 0)','actual heat removal');check(cell(20).classList.contains('fp-poc'),'POC survives');
  select('#v10v-heat','normal');check(getComputedStyle(cell(20)).backgroundColor!=='rgba(0, 0, 0, 0)','normal original colors');
  mode('sides');select('#v10v-group','2');select('#v10v-heat','soft');
  click('#fp-close');window.fill('CRH7');click('#v10-visual-open');eq([qs('#fp-mode').value,qs('#fp-group').value,qs('#v10v-heat').value],['combined','0','normal'],'ticker isolation');
  mode('oi');click('#fp-close');window.fill('SiH7');click('#v10-visual-open');
  eq([qs('#fp-mode').value,qs('#fp-group').value,qs('#v10v-heat').value],['sides','2','soft'],'ticker restore');
  const keyTarget=qs('[data-v10-mode=sides]');keyTarget.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));eq(qs('#fp-mode').value,'delta','ArrowRight applies mode');eq(document.activeElement.dataset.v10Mode,'delta','radio keyboard focus');
  const panel=qs('#v10-visual').getBoundingClientRect();check(panel.width<=innerWidth,'mobile panel bounds');
  for(const ctl of all('#v10-visual button,#v10-visual select')){const b=ctl.getBoundingClientRect();check(b.left>=0 && b.right<=innerWidth,'mobile control clipped');}
  check(qs('#v10v-guide').textContent.includes('≈'),'estimates distinguished');
  click('#fp-close');
  return 'OK';
}
test('real footprint DOM: all five modes, aggregation, heat paint, controls, unknown/zero, ticker restore and narrow screen',{skip:hasBrowser?false:'No Chromium; set SI_BROWSER for the browser checks.',timeout:50000},async()=>{
  const js=await asset('visual-v10.js'),css=await asset('visual-v10.css'),fp=await asset('footprint-pro.js'),fpStyle=await asset('footprint-pro.css');
  const surface='<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0}'+fpStyle+'\n'+css+'</style><nav id="tools"></nav><script>let contract="SiH7",tapeTicker="SiH7",ticks=[];window.tapeCount=()=>ticks.length;window.fill=k=>{contract=tapeTicker=k;ticks=[[100,7,"B",3],[100,3,"S",-3],[101,4,"?",null],[102,2,"S",0]].map(([p,v,side,d],i)=>({p,v,side,d,t:"2026-03-19 10:00:0"+i,day:"2026-03-19",min:600}));window.dispatchEvent(new Event("si-feed-changed"));if(document.querySelector("#fp-pro").open)window.siUpgradeActions.footprint();};</script><script>'+fp+'</script><script>'+js+'</script><script>window.check='+checkUI.toString()+';</script>';
  const main='<!doctype html><meta charset="utf-8"><pre id="result">PENDING</pre><iframe title="mobile fixture" width="320" height="700"></iframe><script>const f=document.querySelector("iframe");f.onload=()=>{try{document.querySelector("#result").textContent=f.contentWindow.check()}catch(e){document.querySelector("#result").textContent=e.stack||e.message;}};f.src="/surface";</script>';
  const server=createServer((req,res)=>{res.setHeader('content-type','text/html; charset=utf-8');res.end(req.url==='/surface'?surface:main);});
  const tmp=await realpath(tmpdir()),profile=await mkdtemp(join(tmp,'si-visual-v10-ui-'));
  try{
    await new Promise((ok,fail)=>{server.once('error',fail);server.listen(0,'127.0.0.1',ok);});
    const {stdout}=await promisify(execFile)(exe,['--headless=new','--disable-gpu','--disable-extensions','--disable-background-networking','--no-default-browser-check','--no-first-run','--user-data-dir='+profile,'--virtual-time-budget=2000','--dump-dom','http://127.0.0.1:'+server.address().port+'/'],{timeout:32000,maxBuffer:2e6,windowsHide:true});
    const result=stdout.match(/<pre id="result">([\s\S]*?)<\/pre>/)?.[1];assert.equal(result,'OK');
  }finally{
    server.closeAllConnections?.();await new Promise(r=>server.close(r));
    const exact=await realpath(profile);if(dirname(exact)===tmp&&basename(exact).startsWith('si-visual-v10-ui-'))await rm(exact,{force:true,recursive:true,maxRetries:5,retryDelay:200});
  }
});