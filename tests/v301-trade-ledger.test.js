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
