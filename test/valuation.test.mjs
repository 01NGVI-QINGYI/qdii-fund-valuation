import test from 'node:test';
import assert from 'node:assert/strict';
import { computeValuation } from '../server/valuation.mjs';
import { marketStatus } from '../server/lib/time.mjs';
import { hasUsableEstimate } from '../web/js/format.js';
import { derivePosition } from '../web/js/store.js';

const now = new Date('2026-12-15T17:00:00Z');
const makeQuote = (props={}) => ({
  price: 100, prevClose: 100, changePct: 0, localDate: '2026-12-15',
  localTime: '12:00:00', valid: true, ...props,
});
const evaluate = ({ prof={}, quotes=[['US:AAPL',makeQuote()]], stock=[{code:'AAPL',name:'Apple',weight:20}], fx={USD:{changePct:0}}, includeFx=true } = {}) =>
  computeValuation({
    profile: { code:'017436', name:'测试基金', equityPct:80, latestNav:{date:'2026-12-14',nav:2}, ...prof },
    holdings: { reportDate:'2026-09-30', holdings:stock }, quoteMap:new Map(quotes), fx, includeFx, now,
  });
const pos = { amount: 1000, profit: 0, rate: null };

test('缺行情时无估算，与实际持平区分', () => {
  const no = evaluate({quotes:[]}).estimate;
  assert.equal(no.state,'nodata');
  assert.equal(no.changePct,null);
  assert.equal(no.nav,null);
  assert.equal(no.coveragePct,0);
  assert.equal(derivePosition(pos,no).todayPnl,null);
  const flat=evaluate().estimate;
  assert.equal(flat.state,'full');
  assert.equal(flat.changePct,0);
  assert.equal(flat.nav,2);
  assert.equal(derivePosition(pos,flat).todayPnl,0);
});

test('标为无效的报价不参与估算，也不提高覆盖度', () => {
  const result=evaluate({
    stock:[{code:'AAPL',weight:20},{code:'MSFT',weight:20}],
    quotes:[['US:AAPL',makeQuote({changePct:2})],['US:MSFT',makeQuote({changePct:40,valid:false})]],
  });
  assert.equal(result.estimate.state,'partial');
  assert.equal(result.estimate.coveragePct,50);
  assert.equal(result.estimate.changePct,0.8);
  const rejected=result.holdings.find(r=>r.code==='MSFT');
  assert.equal(rejected.fresh,false);
  assert.equal(rejected.status,'suspended');
});

test('旧交易日报价不当成新行情', () => {
  const r=evaluate({quotes:[['US:AAPL',makeQuote({localDate:'2026-12-14',changePct:3})]]});
  assert.equal(r.estimate.state,'pending');
  assert.equal(r.estimate.changePct,null);
  assert.equal(r.estimate.pending[0].marketOpen,true);
});

test('缺仓位或资产比例时只计算已知重仓，不假定满仓', () => {
  for (const prof of [
    {equityPct:null},
    {equityPct:0, name:'测试 ETF 联接', assetAllocation:[{bond:null,cash:0}]},
    {equityPct:null, assetAllocation:[{bond:0,cash:0}]},
  ]) {
    const {estimate}=evaluate({prof,quotes:[['US:AAPL',makeQuote({changePct:4})]]});
    assert.equal(estimate.equityPct,20);
    assert.equal(estimate.equityBasis,'holdings');
    assert.equal(estimate.confidence,'low');
    assert.equal(estimate.changePct,0.8);
  }
  const {estimate}=evaluate({prof:{equityPct:0,name:'测试 ETF 联接',assetAllocation:[{bond:4,cash:8}]}});
  assert.equal(estimate.equityPct,88);
  assert.equal(estimate.equityBasis,'feeder');
});

test('无法识别的持仓仍留在覆盖度分母', () => {
  const {estimate}=evaluate({stock:[{code:'AAPL',weight:20},{code:'',name:'未识别基金',weight:20}]});
  assert.equal(estimate.coveragePct,50);
  assert.equal(estimate.heldWeightPct,40);
});

test('缺净值不输出可使用的估值', () => {
  const {estimate}=evaluate({prof:{latestNav:{date:'2026-12-14',nav:0}}});
  assert.equal(estimate.state,'nodata');
  assert.equal(estimate.changePct,null);
  assert.equal(estimate.nav,null);
});

test('汇率不全显示提示，关闭汇率选项时不提示', () => {
  const a=evaluate({fx:null});
  assert.deepEqual(a.estimate.missingFx,['USD']);
  assert.equal(a.estimate.confidence,'low');
  assert.ok(a.issues.some(r=>r.scope==='fx'&&r.message.includes('USD')));
  const b=evaluate({fx:null,includeFx:false});
  assert.deepEqual(b.estimate.missingFx,[]);
  assert.equal(b.estimate.changePct,0);
});

test('前端兼容旧 API，不把缺数据的历史零值作为今日收益', () => {
  for (const state of ['pending','nodata','settled']) {
    assert.equal(hasUsableEstimate({state,changePct:0}),false);
    assert.equal(derivePosition(pos,{state,changePct:0}).todayPnl,null);
  }
  assert.equal(hasUsableEstimate({state:'full',changePct:0}),true);
});

test('东京股票下午交易到日本时间 15:30', () => {
  assert.equal(marketStatus('JP',new Date('2026-12-15T06:29:00Z')).open,true);
  assert.equal(marketStatus('JP',new Date('2026-12-15T06:30:00Z')).open,false);
});
