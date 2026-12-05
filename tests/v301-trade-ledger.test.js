const test=require('node:test'),assert=require('node:assert'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const L=require('../trade-ledger.js');
test('ledger rows append and never truncate',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lt-')),file=path.join(dir,'x.jsonl');
  const io={...fs,mkdtempSync:()=>dir};
  const w=L.createLedger({env:{NODE_ENV:'test'},io});
  const b={settings:{mode:'live'},liveTrial:{on:true},market:{ticker:'T'},open:{tradeId:'a',ticker:'T',side:'yes'}};
  w(L.buyRow(b,{side:'yes',filled:14,px:0.69,fee:0.21}));
  w(L.sellRow(b,{filled:14,px:1,fee:0},'won',4.13));
  w(L.closedRow(b,{ticker:'T',side:'yes',count:14,entry:0.69,exit:1,pnl:4.13,fees:0.21,how:'won',path:[1,2,3],entryPrices:{x:1}}));
  const lines=fs.readFileSync(path.join(dir,'trades-ledger.test.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
  assert.deepEqual(lines.map(r=>r.type),['buy','sell','closed']);
  assert.equal(lines[2].path,undefined);
  assert.equal(lines[0].trial,true);
  assert.equal(lines[2].pnl,4.13);
});
test('ledger write errors never throw',()=>{
  const w=L.createLedger({env:{NODE_ENV:'test'},io:{mkdtempSync(){throw new Error('x')}}});
  w({a:1});
});
test('order, fills, transfer, cash, event and path rows',()=>{
  const b={settings:{mode:'live'},liveTrial:{on:true},market:{ticker:'T'},open:{tradeId:'a'}};
  const o=L.orderRow(b,{action:'buy',side:'UP',count:14,askCents:68,bidCents:66,limit:69,clientOrderId:'c',orderId:'o',filled:0,avgPriceYes:null,ms:90});
  assert.equal(o.type,'order');assert.equal(o.filled,0);assert.equal(o.limit,69);assert.equal(o.tradeId,'a');
  const f=L.fillsRow(b,'o',[{fill_id:'f1',trade_id:'t1',count_fp:'14',yes_price_dollars:'0.69',fee_cost:'0.2096',secret:'x'}]);
  assert.equal(f.fills[0].fill_id,'f1');assert.equal(f.fills[0].secret,undefined);
  const t=L.transferRow(b,{fromShard:0,toShard:2,amount:9.31,before:0.58,need:9.89});
  assert.equal(t.amount,9.31);assert.equal(t.fromShard,0);
  const c=L.cashRow(b,{when:'after-close',shardCash:'59.1',totalCash:NaN});
  assert.equal(c.shardCash,59.1);assert.equal(c.totalCash,null);
  assert.equal(L.eventRow(b,'halt','x'.repeat(900)).message.length,400);
  const cl=L.closedRow(b,{ticker:'T',entryPrices:{now:12},entryTally:{a:1},entryFlow:{b:2},entryProfile:{name:'P',config:{k:1}},path:[1,2]});
  assert.deepEqual(cl.entryPrices,{now:12});assert.equal(cl.entryProfile.name,'P');assert.equal(cl.path,undefined);
  const p=L.pathRow(b,{tradeId:'a',ticker:'T'},[1,2,3]);
  assert.equal(p.type,'path');assert.deepEqual(p.path,[1,2,3]);
  assert.ok(o.version===null||/^[0-9a-f]{7}$/.test(o.version));
});
test('event rows carry the new kinds',()=>{
  const b={settings:{mode:'live'},liveTrial:{on:true},market:{ticker:'T'}};
  for(const k of ['skipped-signal','day-loss-breach','mismatch-start','mismatch-cleared','halt-stop']){
    const e=L.eventRow(b,k,'m');assert.equal(e.type,'event');assert.equal(e.kind,k);
  }
});
test('book rows read the ask side from the bid-only book',()=>{
  const b={settings:{mode:'live'},liveTrial:{on:true},market:{ticker:'T'}};
  const book={yes_dollars:[['0.31','20'],['0.30','5']],no_dollars:[['0.40','7'],['0.42','9'],['0.39','1']]};
  const dn=L.bookRow(b,{ticker:'T',orderId:'o',side:'DOWN',limitCents:69,quotedAskCents:68,delayMs:120,book});
  assert.equal(dn.levels[0].askCents,69);assert.equal(dn.levels[0].size,20);assert.equal(dn.levels[1].askCents,70);
  const up=L.bookRow(b,{ticker:'T',orderId:'o',side:'UP',limitCents:57,quotedAskCents:56,delayMs:90,book});
  assert.equal(up.levels[0].askCents,58);assert.equal(up.levels[0].size,9);assert.equal(up.levels.length,3);
  assert.equal(L.bookRow(b,{side:'UP',error:'x'}).levels,null);
  assert.equal(L.orderRow(b,{action:'buy',quoteAgeMs:850}).quoteAgeMs,850);
});
test('book rows record when they were read and link by client order id',()=>{
  const b={settings:{mode:'live'},liveTrial:{on:true},market:{ticker:'T'}};
  const r=L.bookRow(b,{when:'at-send',clientOrderId:'c1',side:'DOWN',quoteAgeMs:700,delayMs:55,book:{yes_dollars:[['0.34','10']]}});
  assert.equal(r.when,'at-send');assert.equal(r.clientOrderId,'c1');assert.equal(r.quoteAgeMs,700);assert.equal(r.levels[0].askCents,66);
  assert.equal(L.bookRow(b,{side:'UP'}).when,'after-miss');
});
test('sell book rows list the real best bids for the side being sold',()=>{
  const b={settings:{mode:'live'},liveTrial:{on:true},market:{ticker:'T'}};
  const book={yes_dollars:[['0.40','5'],['0.43','7']],no_dollars:[['0.33','9'],['0.30','2']]};
  const d=L.bookRow(b,{when:'at-send',action:'sell',side:'DOWN',quotedBidCents:52,book});
  assert.equal(d.action,'sell');assert.equal(d.quotedBidCents,52);assert.equal(d.levels[0].bidCents,33);assert.equal(d.levels[1].bidCents,30);
  assert.equal(L.bookRow(b,{when:'at-send',action:'sell',side:'UP',book}).levels[0].bidCents,43);
  assert.equal(L.bookRow(b,{when:'at-send',action:'buy',side:'DOWN',book}).action,'buy');
});
