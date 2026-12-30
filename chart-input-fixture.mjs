import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const app=readFileSync(new URL('./public/app.js',import.meta.url),'utf8');
export function native(){
 const calls=[],stack=[],captures=new Set(),nodes=new Map(),ev=[],listeners={};
 const ctx=new Proxy({save:()=>stack.push(1),restore:()=>{assert.equal(stack.pop(),1)},fillRect(...a){calls.push([this.fillStyle,...a])}},{get(o,p){return p in o?o[p]:()=>{}}});
 const node=()=>{const css=new Set();return {style:{},hidden:true,textContent:'',offsetHeight:64,offsetWidth:80,clientWidth:960,clientHeight:520,
   classList:{add:k=>css.add(k),remove:k=>css.delete(k),contains:k=>css.has(k),toggle:(k,on)=>on?css.add(k):css.delete(k)},setAttribute(){},addEventListener(k,f){(listeners[k]??=[]).push(f)},
   append(x){nodes.set('#'+x.id,x)},getBoundingClientRect:()=>({left:11,top:18}),querySelector(){return null},insertAdjacentHTML(){},
   getContext:()=>ctx,setPointerCapture:k=>captures.add(k),releasePointerCapture:k=>captures.delete(k),hasPointerCapture:k=>captures.has(k)};};
 const q=s=>{if(!nodes.has(s))nodes.set(s,node());return nodes.get(s)};
 const g={document:{querySelector:q,createElement:node,addEventListener(){}},catalog:[['SiH7','a','z']],innerWidth:1000,devicePixelRatio:1,
   clearInterval(){},clearTimeout(){},setTimeout(){},Event,dispatchEvent:e=>ev.push(e.type),priceStep:()=>1,roundP:Math.round,otc:new Map(),ticksOn:false,overlays(){},saveMarks(){g.markSaves++},markSaves:0,
   online:false,localLabel:null,siLocalFeed:{qualitySnapshot:()=>g.localLabel==null?null:{label:g.localLabel}},fit:false,fitClears:0};
 g.siRiskOverlayV15={chartContext:()=>null,clearPriceFit(){g.fit=false;g.fitClears++}};
 vm.createContext(g);const run=code=>vm.runInContext(code,g);run(app);
 run(`W=960;H=520;contract='SiH7';tf=5;bars=Array.from({length:80},(_,i)=>({t:'2026-12-01 10:00',h:102+i%10,l:95+i%6,o:100,p:101,v:i+1,buy:12,sell:8,delta:0,doi:0,oi:20,f:[],change:[]}));limit=80;span=20;first=30;draw()`);
 const bounds=()=>Array.from(run('[lo,hi,first,span,T,Y,X]')),canvas=q('#chart');
 function event(kind,x,y,options={}){
   const e={type:kind,button:0,buttons:kind==='pointermove'||kind==='pointerdown'?1:0,pointerId:1,isPrimary:true,clientX:11+x,clientY:18+y,preventDefault(){this.prevented=true},...options};
   canvas['on'+kind]?.(e);for(const cb of listeners[kind]||[])cb(e);return e;
 }
 const axis=(dist=-70,offset=.3)=>{const a=bounds(),x=a[6]+1,y=a[4]+offset*(a[5]-a[4]);event('pointerdown',x,y);event('pointermove',x+80,y+dist);event('pointerup',x+80,y+dist);return {x,y}};
 return {run,q,g,bounds,canvas,event,axis,stack,captures,ev,calls,state:()=>g.siPriceScaleV17.getState()};
}
