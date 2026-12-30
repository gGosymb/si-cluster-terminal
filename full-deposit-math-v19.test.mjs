// v19 independent public API tests. All quotes and margin assumptions are fixed
// fixtures. No network, credentials, account access or orders.
import test from 'node:test';
import assert from 'node:assert/strict';
import './public/margin-math-v14.js';

const {compute}=globalThis.siMarginMathV14, at='2026-12-30T12:00:00+03:00';
const params={ticker:'SiH7',sourceKind:'official',source:'Historical geometry test fixture',board:'RFUD',
  asOf:at,validFrom:at,validTo:'2026-12-30T13:00:00+03:00',linearRuble:true,zeroOffset:true,
  currency:'RUB',tickSize:1,tickValue:1,baseMargin:10000};
const request=(more={},p={})=>({...{ticker:'SiH7',price:81000,anchorTime:at,params:{...params,...p},levelMode:'leverage'},...more});
const run=(more={},p={})=>compute(request({capitalLossLeverages:[4,5,6],...more},p));
const grid=(more,p)=>run(more,p).capitalLossGrid;
const shares=[[3,100],[1,20],[1,10],[1,4],[1,3],[1,2],[3,4],[1,1]];
const labels=['3%','5%','10%','25%','⅓','50%','75%','100%'];
const which=(s,side)=>s.levels.filter(row=>row.side===side);

test('one entry, same full D in each alternative; both SiH7 fixtures, all 96 prices',()=>{
  const fixtures=[[90000,12000],[81000,10000]].map(([p,go])=>[p,go,[4,5,6].map(L=>shares.map(([a,b])=>Math.ceil(p*a/(b*L))))]);
  for(const [P,go,expected] of fixtures){
    const g=grid({price:P},{baseMargin:go});assert.ok(g.ok);assert.deepEqual(g.leverages,[4,5,6]);
    assert.equal(g.depositBasis,'same-full-initial-deposit');assert.equal(g.levels.length,48);assert.deepEqual(g.omitted,[]);
    for(const [j,s] of g.scenarios.entries()){
      const L=j+4;assert.equal(s,g.byLeverage[String(L)]);assert.equal(s.positionNotionalMultiple,L);
      for(const side of ['long','short']){
        const rows=which(s,side),sign=side==='long'?-1:1;
        assert.deepEqual(rows.map(z=>z.lossLabel),labels);
        assert.deepEqual(rows.map(z=>z.ticks),expected[j]);
        assert.deepEqual(rows.map(z=>z.price),expected[j].map(n=>P+sign*n));
        assert.deepEqual(rows.map(z=>z.lossShareExact),shares.map(([a,b])=>a+'/'+b));
        assert.ok(rows.every(z=>z.entryFeasible&&z.basis==='base'&&!('capitalRub' in z)&&!('mass' in z)));
        // A portfolio oracle with integer-sized example positions. D does not
        // change across the three alternatives. Double the entire portfolio:
        // the first attainable adverse price for each fraction must not change.
        for(const multiple of [3,742]){
          const D=P*multiple,Q=multiple*L;
          for(const [i,row] of rows.entries()){
            const [a,b]=shares[i],[num,den]=row.realizedLossShareExact.split('/').map(Number);
            assert.ok(Q*(row.ticks-1)*b < D*a && D*a <= Q*row.ticks*b);
            assert.equal(Q*row.ticks*den,num*D);
            assert.equal(row.marginState,(D-Q*row.ticks)/Q>go?'before':(D-Q*row.ticks)/Q===go?'at':'after');
          }
        }
        assert.equal(rows.at(-1).marginState,'after'); // never a broker liquidation prediction
      }
    }
  }
});

test('same 10% of all D: 4×/5×/6× ideal price moves are 1/40, 1/50, 1/60; thirds and 100% exact',()=>{
  const g=grid({price:6300000},{baseMargin:10000});
  for(const s of g.scenarios){
    const L=s.leverage,z=which(s,'long');
    assert.equal(z.find(t=>t.lossLabel==='10%').idealAdverseMoveShareExact,'1/'+10*L);
    assert.equal(z.find(t=>t.lossLabel==='⅓').idealAdverseMoveShareExact,'1/'+3*L);
    assert.equal(z.at(-1).idealAdverseMoveShareExact,'1/'+L);
    for(const l of z){assert.equal(l.realizedLossShareExact,l.lossShareExact);}
    assert.ok(g.label.includes('не суммируются'));assert.ok(g.label.includes('не цена ликвидации'));
  }
});

test('fixed starting ГО vs residual on the actual tick, unknown side and counterfactual entry',()=>{
  const g=grid({price:1200},{baseMargin:null,riskCategory:'primary',sideStatus:'verified',longMargin:270,shortMargin:100});
  assert.equal(g.byLeverage[4].sideStatus.long.entryFeasible,true);
  assert.equal(which(g.byLeverage[4],'long').find(t=>t.lossLabel==='10%').marginState,'at'); // remaining exactly 270 per contract
  assert.equal(which(g.byLeverage[4],'long').find(t=>t.lossLabel==='25%').marginState,'after');
  assert.equal(which(g.byLeverage[4],'short').find(t=>t.lossLabel==='10%').marginState,'before');
  for(const L of [5,6]){
    assert.equal(g.byLeverage[L].sideStatus.long.reason,'leverage_exceeds_max');
    assert.ok(which(g.byLeverage[L],'long').every(z=>z.entryFeasible===false&&z.marginState==='entry-infeasible'));
    assert.ok(which(g.byLeverage[L],'short').every(z=>z.entryFeasible===true));
  }
  const eq=grid({price:120,capitalLossLeverages:[6]},{baseMargin:20});assert.ok(eq.levels.every(z=>z.entryFeasible&&z.zeroMarginBuffer&&z.marginState==='after'));
  const rounded=grid({price:121,capitalLossLeverages:[5]},{baseMargin:21.25});
  assert.equal(rounded.levels.find(t=>t.side==='long'&&t.lossLabel==='10%').ticks,3);assert.equal(rounded.levels.find(t=>t.side==='long'&&t.lossLabel==='10%').marginState,'after'); // loss of 3; ideal f·E=2.42 < 2.95 buffer
  const sideMissing=grid({price:1200},{baseMargin:null,riskCategory:'p',sideStatus:'verified',longMargin:100,shortMargin:null});
  assert.ok(sideMissing.levels.filter(z=>z.side==='short').every(z=>z.entryFeasible===null&&z.marginState==='unknown'&&z.basis===null));
  const unknown=run({price:1200},{baseMargin:null});
  assert.equal(unknown.ok,false);assert.equal(unknown.reason,'no_margin');assert.equal(unknown.capitalLossGrid.levels.length,48);
  assert.ok(unknown.capitalLossGrid.levels.every(z=>z.entryFeasible===null&&z.marginState==='unknown'));
});

test('tick/ruble scales, directional tick ceiling, unmoved exchange limits and rejected price zero',()=>{
  const g=grid({price:'121.015',capitalLossLeverages:[4,6]},{tickSize:'.005',tickValue:'2.5',lowerLimit:120,upperLimit:122});
  const ix=24203;
  for(const z of g.levels){
    const [a,b]=z.lossShareExact.split('/').map(Number),d=b*z.leverage;
    assert.ok(z.ticks*d>=ix*a && (z.ticks-1)*d<ix*a);
    assert.equal(Math.round(z.price*200),ix+(z.side==='long'?-1:1)*z.ticks);
    assert.equal(z.outsideLimits,z.price<120||z.price>122);
  }
  const small=grid({price:2,capitalLossLeverages:[1]},{baseMargin:1});
  assert.ok(small.omitted.some(z=>z.side==='long'&&z.lossLabel==='100%'&&z.reason==='nonpositive_price'));
  assert.ok(small.levels.every(z=>z.price>0));
});

test('guardrails: no stale, future, non-RUB, unknown price basis; reject invalid selections atomically, legacy unchanged',()=>{
  for(const [p,why] of [[{zeroOffset:false},'notional_unconfirmed'],[{currency:'USD'},'incompatible_scale'],
    [{observedAt:'2026-12-30T12:00:00.000000001+03:00'},'not_yet_known'],[{stale:true},'expired']]){
    const g=grid({},p);assert.equal(g.reason,why);assert.equal(g.ok,false);assert.deepEqual(g.levels,[]);
  }
  for(const [items,why] of [[undefined,'invalid_capital_loss_leverages'],[[],'invalid_capital_loss_leverages'],
    [[4,0,6],'invalid_capital_loss_leverages'],[[4,'4.0'],'duplicate_capital_loss_leverages'],[Array(33).fill(6),'invalid_capital_loss_leverages']]){
    const x=run({capitalLossLeverages:items});assert.ok(x.ok);assert.equal(x.capitalLossGrid.reason,why);assert.equal(x.capitalLossGrid.levels.length,0);
  }
  for(const more of [{},{capitalLossLeverage:6},{levelMode:'fraction'},{levelMode:'unknown'},{anchorTime:'bad'}]){
    const req=request(more),legacy=compute(req),{capitalLossGrid,...rest}=compute({...req,capitalLossLeverages:[4,5,6]});
    assert.deepEqual(rest,legacy);assert.ok(!('capitalLossGrid' in legacy));assert.ok(capitalLossGrid);
  }
});
