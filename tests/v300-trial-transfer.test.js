const test=require('node:test'),assert=require('node:assert');
const LT=require('../live-trial.js');
test('trial transfer limits',()=>{
  assert.equal(LT.LIMITS.maxTransferDollars,11);
  assert.equal(LT.LIMITS.maxTransferTotal,60);
  assert.ok(LT.LIMITS.maxTransferDollars>=LT.LIMITS.maxTradeDollars);
});
test('shard cash reads the market shard exactly',()=>{
  const bal={balance_breakdown:[{exchange_index:0,balance:'58.42'},{exchange_index:2,balance:'0.58'}]};
  assert.equal(LT.shardCash(bal,2),0.58);
  assert.equal(LT.shardCash(bal,1),null);
});
