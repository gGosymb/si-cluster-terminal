import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import './public/calibration.js';import './public/gtc-math-v12.js';import './public/gtc-position-v13.js';
const model=JSON.parse(readFileSync(new URL('./examples/synthetic-calibration.json',import.meta.url)));
const base={family:'Si',signalDate:'2000-01-03',exactPair:true,current:[65,39,37,63,10,9,10,10],previous:[60,40,40,60,10,9,10,10],priceReturnBps:5,volume:22};
test('no fitted signal without local calibration, and synthetic calibration cannot be installed for market use',()=>{
 const x=siGtcMathV12.score(base);assert.ok(Number.isFinite(x.gtcFiz));assert.equal(x.anomaly,null);assert.equal(x.transition,null);assert.equal(x.largeFizLong,null);assert.equal(siGtcPositionV13.score(base).largeFlag[0],null);assert.throws(()=>siGtcFits.set(model));
});
test('explicit synthetic fit exercises scoring, without transferring to other families or dates',()=>{
 const req={...base,syntheticCalibrationDemo:true,calibration:model};assert.equal(siGtcPositionV13.score(req).largeFlag[0],true);
 const flow=10000*((37-63)-(40-60))/100,o=10000*(102-100)/100,v=10000*22/100,z=Math.asinh(5),h=Math.asinh(o),q=v/(10+v),b=model.betaFlow;
 assert.equal(siGtcMathV12.score(req).anomaly,Math.asinh(flow)-(b[0]+z*b[1]+h*b[2]+q*b[3]+z*q*b[4]));
 for(const r of [{...req,family:'CR'},{...req,signalDate:model.cutoff}])assert.equal(siGtcMathV12.score(r).anomaly,null);
 assert.throws(()=>siGtcFits.read({...model,largeSi:[-1,1]}));assert.equal(siGtcMathV12.score(base).anomaly,null);
});
