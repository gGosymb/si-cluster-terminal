import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const js=readFileSync(new URL('./public/risk-overlay-v15.js',import.meta.url),'utf8');
const app=readFileSync(new URL('./public/app.js',import.meta.url),'utf8');
const base=Date.parse('2026-12-28T10:00:00+03:00'),M=60000;
const btime=t=>new Date(base+t*M+3*3600000).toISOString().slice(0,16).replace('T',' ');
function ctx2(){const calls=[];return new Proxy({calls,measureText:s=>({width:s.length*6})},{get(o,p){return p in o?o[p]:(...a)=>calls.push([p,...a]);}});}
function init(){
  const nodes={ticker:{value:'SiH7'},tf:{value:'5'},replay:{hidden:true},page:{selectedIndex:0}};
  const rows=[0,5,10,75,80].map(n=>({t:btime(n)})),ctx=ctx2(),bit=[];
  const g={id:k=>nodes[k],bars:rows,tf:5,contract:'SiH7',online:false,first:0,span:5,limit:5,pointer:null,draw(){},
    siLocalFeed:{qualitySnapshot:()=>null},OffscreenCanvas:class{constructor(){this.ctx=ctx2();bit.push(this.ctx);}getContext(){return this.ctx;}}};
  vm.createContext(g);vm.runInContext(js,g);const api=g.siRiskOverlayV15;
  const item={anchor:{ticker:'SiH7',price:100,ms:base},end:base+85*M,rows,feedKind:'archive',m:{ok:true,levels:[{price:98,side:'long'},{price:102,side:'short'}]},
    h:null,unwinds:[],params:null};
  const frame=(patch={})=>{const current={...api.chartContext(),ctx,first:0,span:5,px:i=>(i+.5)*40,dx:40,py:p=>100-(p-100)*15,low:95,high:105,right:200,top:25,bottom:175,dpr:2,...patch};
    const p=api.frame(current);p?.under();p?.over();return api.getState().last;};
  return {api,item,frame,nodes,g,bit,ctx,rows};
}
test('native draw wraps actual candles, not a second chart',()=>{
  const lo=app.indexOf('riskV15.priceBounds('),sc=app.indexOf('px=i=>'),u=app.indexOf('riskFrameV15?.under()'),c=app.indexOf('line(x,py(b.h),x,py(b.l)'),o=app.indexOf('riskFrameV15?.over()'),cross=app.indexOf('if(pointer&&!drag)');
  assert.ok(lo>0&&lo<sc&&sc<u&&u<c&&c<o&&o<cross);
});
test('neutral geometry has no heat; native y and x, never joins across missing M5',()=>{
 const {api,item,frame,bit,ctx}=init();assert.ok(api.setScenario(item));
 const s=frame();assert.equal(s.geometryLines,2);assert.equal(s.weightedCells,0);assert.equal(s.weighted,false);assert.equal(s.anchor,true);
 const runs=bit[0].calls;const startIdx=runs.findIndex(a=>a[0]==='moveTo'&&a[1]===20&&a[2]===130);
 assert.ok(startIdx>=0);assert.deepEqual(runs[startIdx+1],['lineTo',100,130]); // 10:00–10:10 covers three native centres
 assert.ok(runs.some(a=>a[0]==='moveTo'&&a[1]===120&&a[2]===130)); // 11:15 run starts at its own left cell, not a bridge
 assert.equal(ctx.calls.filter(x=>x[0]==='drawImage').length,2);
 const p=frame({first:3,span:2,px:i=>(i-3+.5)*80,dx:80,right:160});
 assert.equal(p.status,'drawn');assert.equal(p.anchor,false);assert.equal(bit.length,4);
 frame({first:3,span:2,px:i=>(i-3+.5)*80,dx:80,right:160});assert.equal(bit.length,4);
});
test('heat waits for publication, uses positive mass; observed reductions and hypotheses separate',()=>{
 const {api,item,frame,bit}=init();
 item.h={columns:[
   {ms:base+5*M,availableAt:base+6*M,oi:100,cells:[{side:'short',price:102,mass:6,intensity:.06},{side:'long',price:98,mass:0,intensity:.05}]},
   {ms:base+10*M,oi:100,cells:[]},
 ]};
 const r={ticker:'SiH7',t:btime(5),intervalStart:btime(0),reduction:3,deltaOi:-3,price:100,oiKind:'interval_estimate',candidate:'long_pressure',rolling:{candidate:'short_pressure'}};
 item.unwinds=[r,{...r,t:btime(10),price:101,candidate:null},{...r,t:btime(10),ticker:'CRH7'},{...r,oiKind:'missing'},{...r,intervalStart:btime(-5)}];
 api.setScenario(item,{rolling:true});let s=frame();assert.equal(s.geometryLines,0);assert.equal(s.weightedCells,1);assert.equal(s.m01,2);assert.equal(s.m02,1);assert.equal(s.rolling,2);
 const fill=bit[0].calls.filter(a=>a[0]==='fillRect');assert.deepEqual(fill,[['fillRect',68,67.5,32,5]]);
 api.setScenario(item,{map:false,m01:false,m02:false,rolling:true,lines:true});s=frame();assert.equal(s.weightedCells,0);assert.equal(s.levelLines,2);assert.equal(s.m01,0);assert.equal(s.m02,0);assert.equal(s.rolling,2);
 api.setScenario(item,{map:false,m01:false,m02:false,rolling:false,lines:false});assert.equal(frame().status,'hidden');
});
test('mismatched ticker, feed, local label, selected frame, rows or replay cannot paint',()=>{
 const {api,item,frame,rows,g}=init();api.setScenario(item);frame();
 for(const patch of [{ticker:'USDRUBF'},{selected:'SiM2'},{tf:15},{selectedTF:'15'},{page:1},{online:true},{rows:[...rows]},{replay:true}]){
   assert.equal(frame(patch).status,'stale');assert.equal(api.getState().last.weightedCells,0);
 }
 const loc={...item,feedKind:'local',tapeLabel:'source A'};g.siLocalFeed.qualitySnapshot=()=>({ticker:'SiH7',label:'source B'});
 api.setScenario(loc);assert.equal(frame().status,'stale');g.siLocalFeed.qualitySnapshot=()=>({ticker:'SiH7',label:'source A'});assert.equal(frame().status,'drawn');
 api.setVisible(false);assert.equal(frame().status,'hidden');api.setVisible(true);assert.equal(frame().status,'drawn');api.clear();assert.equal(frame().status,'empty');
});
test('offscale and explicit fit/restore, focus: no automatic change to native bounds or pan',()=>{
 const {api,item,frame,g}=init();item.m.levels.push({side:'short',price:190});g.first=2;g.span=3;
 api.setScenario(item);assert.equal(api.priceBounds(95,105,api.chartContext()),null);assert.equal(g.first,2);
 assert.equal(frame().offscale,1);assert.equal(api.fitRisk(true),true);assert.ok(api.priceBounds(95,105,api.chartContext()).hi>190);
 api.fitRisk(false);assert.equal(api.priceBounds(95,105,api.chartContext()),null);assert.equal(g.first,2);
 assert.equal(api.focusWindow(),true);assert.equal(g.first,0);
 const far={...item,anchor:{...item.anchor,ms:base+2*86400000},end:base+3*86400000};
 api.setScenario(far);assert.equal(frame().status,'outside');assert.equal(api.focusWindow(),false);
});
test('official validity cut stops level strokes; no weight or signals across unobserved gaps',()=>{
 const {api,item,frame,bit}=init();item.params={sourceKind:'archive',validTo:btime(3)};item.h={columns:[{ms:base+11*M,oi:30,cells:[{price:98,side:'long',mass:2,intensity:.04}]}]};
 item.unwinds=[{ticker:'SiH7',t:btime(60),intervalStart:btime(55),oiKind:'interval_estimate',price:100,reduction:2,deltaOi:-2}];
 api.setScenario(item);const s=frame();assert.equal(s.weightedCells,0);assert.equal(s.m01,0);
 const i=bit[0].calls.findIndex(a=>a[0]==='moveTo'&&a[2]===130);assert.deepEqual(bit[0].calls[i+1],['lineTo',44,130]);
});