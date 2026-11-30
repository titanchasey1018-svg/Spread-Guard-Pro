'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const Net=require('../public/net-profit-engine');
const Profiles=require('../settings-profiles');
const {assets}=require('../assets-config');
const nativeFetch=global.fetch;
const {server,getBot,getCoinBot,step,placeOrder,ledgerBuy,ledgerSell,publicState,sellWithRetry,DEFAULT_SETTINGS}=require('./net-profit-fixture.cjs').loadApp();

let serial=0;
const flush=()=>new Promise(resolve=>setImmediate(resolve));
const key=side=>side.toLowerCase()+'Enabled';
const level=(price,count=10)=>[String(price),String(count)];
const almost=(x,y)=>assert.ok(Math.abs(x-y)<1e-9,`${x} != ${y}`);
function makeBot(asset){
  const root=getBot('net-profit-fixture-'+ ++serial);
  return getCoinBot(root,asset);
}

// Ten 50¢ contracts cost $5.18 including the buy fee. At a 5% target,
// 56.19¢ is exactly enough: $5.619 gross minus $0.18 sell fee = $5.439.
async function position(t,{asset='BTC',side='UP',entry=50,bid='0.5619',rows=[level(bid)],enabled=true}={}){
  let clock=Date.now();
  t.mock.method(Date,'now',()=>clock);
  const b=makeBot(asset),ticker=assets[asset].series+'-SYNTHETIC',requests=[];
  b.market={ticker,closeTime:clock+350000,openTime:clock-350000,strike:100};
  b.lastMarketFetch=clock;b.coinReviewed=true;
  const state={
    rows,bid,status:'active',quoteTicker:ticker,depthError:false,quoteDelay:0,depthDelay:0,
    advance(ms){clock+=ms;},
  };
  t.mock.method(global,'fetch',async (input,options)=>{
    assert.equal(options.method,'GET','No exchange mutations are allowed in tests');
    const {pathname}=new URL(input);
    const endpoint=`/trade-api/v2/markets/${ticker}`;
    assert.ok([endpoint,endpoint+'/orderbook'].includes(pathname),`Unexpected request: ${pathname}`);
    assert.equal(options.headers['KALSHI-ACCESS-KEY'],undefined);
    requests.push(pathname===endpoint?'quote':'depth');
    if(pathname===endpoint+'/orderbook'){
      state.advance(state.depthDelay);
      return state.depthError?Response.json({}, {status:503}):
        Response.json({orderbook_fp:{yes_dollars:side==='UP'?state.rows:[level('0.85')],
          no_dollars:side==='DOWN'?state.rows:[level('0.85')]}});
    }
    state.advance(state.quoteDelay);
    return Response.json({market:{ticker:state.quoteTicker,status:state.status,floor_strike:100,
      yes_bid_dollars:side==='UP'?state.bid:'0.88',no_bid_dollars:side==='DOWN'?state.bid:'0.88',
      yes_ask_dollars:'0.99',no_ask_dollars:'0.99',last_price_dollars:'0.99'}});
  });
  b.phase='MANUAL';
  b.quote={ticker,status:'active',ts:clock,upAsk:entry,downAsk:entry};
  // Exercise the unchanged Paper buy branch and the new fill provenance.
  const bought=await placeOrder(b,side,'buy',10);
  ledgerBuy(b,bought._fill);
  assert.equal(b.open.netProfitPaperEntryPrice,entry/100);
  b.settings.netProfit.paper[key(side)]=enabled;
  b.running=true;b.phase='MONITOR_EXIT'; // In-memory fixture only; no /start or loop.
  const tick=async()=>{await step(b);await flush();};
  return {b,state,requests,side,tick};
}

test('fee-inclusive threshold uses exact arithmetic above, at and below',()=>{
  const e=Net.basis(10,0.49,0.10,5);
  assert.ok(e);
  for(const [bid,expected] of [['0.5431',true],['0.5430',true],['0.5429',false]]){
    const p=Net.proceeds(e,Net.bids([level(bid)]));
    assert.equal(p.qualifies,expected);
    assert.equal(p.fee,.18);
    if(bid==='0.5430')almost(p.gross-p.fee,5.25);
  }
  for(const fee of [null,undefined,NaN,-.01])assert.equal(Net.basis(10,.5,fee,5),null);
  assert.equal(Net.proceeds(e,Net.bids([level('0.9000','9.99')])),null);
  assert.equal(Net.bids([level('0.5500'),level('0.55')]),null);
  assert.equal(Net.bids([level('0.55000001')]),null);
});

test('new and legacy settings default OFF in both modes, including incomplete profile fields',()=>{
  const expected={paper:{...Net.DEFAULTS},live:{...Net.DEFAULTS}};
  for(const asset of Object.keys(assets)){
    const b=makeBot(asset);
    assert.deepEqual(b.settings.netProfit,expected);
    const old=structuredClone(DEFAULT_SETTINGS);
    delete old.netProfit;
    old.dollars=29;old.upBuyNow=17;
    const legacy={id:'legacy',config:old};
    b.settings.netProfit.paper.upEnabled=true;b.settings.netProfit.live.downEnabled=true;
    b.settings.mode='live';
    Profiles.apply(b,DEFAULT_SETTINGS,legacy);
    assert.deepEqual(b.settings.netProfit,expected);
    assert.equal(b.settings.mode,'live');
    assert.equal(b.settings.dollars,29);
    assert.equal(b.settings.upBuyNow,17);
    assert.equal(Object.hasOwn(old,'netProfit'),false);
    assert.equal(b.running,false);assert.equal(b.armedLive,false);
    Profiles.apply(b,DEFAULT_SETTINGS,b.profileUndo,true);
    assert.equal(b.settings.netProfit.paper.upEnabled,true);
    assert.equal(b.settings.netProfit.live.downEnabled,true);
  }
  assert.deepEqual(Net.settings({paper:{upEnabled:true,downEnabled:true,upPercent:'5'}}),expected);
});

for(const [asset,side] of Object.keys(assets).flatMap(a=>['UP','DOWN'].map(s=>[a,s]))){
  test(`${asset} ${side}: synthetic fill at target uses only its bids, charges fee once and closes`,async t=>{
    const {b,requests,tick}=await position(t,{asset,side});
    await tick();assert.equal(b.paper.pos,10);
    await tick();
    assert.equal(b.guardDecision.exitKind,'net-profit');
    assert.equal(b.paper.pos,0);assert.equal(b.open,null);assert.equal(b.phase,'WAIT_NEXT');
    assert.equal(b.history.length,1);assert.equal(b.history[0].how,'Sell at Net Profit %');
    assert.equal(b.history[0].fees,.36);almost(b.history[0].pnl,.26);almost(b.paper.pnl,.259);
    almost(b.paper.cash,1000.259);
    assert.equal(b.history[0].exitAudit.submissionCount,1);
    assert.equal(b.history[0].exitAudit.events.find(e=>e.type==='submission').exitKind,'net-profit');
    await tick();
    assert.equal(b.history.length,1);
    assert.equal(requests.filter(r=>r==='depth').length,1);
  });
}

test('opposite switch, other mode and other coin cannot enable the held side',async t=>{
  const {b,requests,tick}=await position(t,{enabled:false});
  b.settings.netProfit.paper.downEnabled=true;b.settings.netProfit.live.upEnabled=true;
  getCoinBot(b,'ETH').settings.netProfit.paper.upEnabled=true;
  await tick();await tick();
  assert.equal(b.paper.pos,10);assert.deepEqual(requests,['quote','quote']);
});

test('fresh depth walks bid levels, uses only the requested quantity and rounds fees conservatively',async t=>{
  const {b,tick}=await position(t,{asset:'SOL',side:'DOWN',bid:'0.6000',
    rows:[level('0.5600',9),level('0.6000',2)]});
  await tick();await tick();
  assert.equal(b.open,null);
  assert.equal(b.history[0].count,10);
  almost(b.history[0].exit,.568);
  almost(b.history[0].fees,.36);
  almost(b.paper.pnl,.32);
});

test('below target even if quote was higher before fees; asks and last cannot trigger',async t=>{
  const {b,requests,tick}=await position(t,{asset:'ETH',bid:'0.5618'});
  await tick();await tick();
  assert.equal(b.paper.pos,10);assert.deepEqual(requests,['quote','depth','quote']);
});

test('stopping after a qualifying public book request leaves the position untouched',async t=>{
  const {b,requests,tick}=await position(t);
  await tick();
  b.running=false;b.phase='IDLE';
  await tick();
  assert.equal(b.paper.pos,10);assert.equal(b.history.length,0);
  assert.deepEqual(requests,['quote','depth','quote']);
});

for(const [label,setup] of [
  ['missing bid',({state})=>{state.bid=null;}],
  ['stale quote request',({state})=>{state.quoteDelay=3100;}],
  ['wrong BTC quote ticker',({state})=>{state.quoteTicker='KXBTC15M-OTHER';}],
  ['closed quote',({state})=>{state.status='closed';}],
  ['expired market',({b})=>{b.market.closeTime=Date.now();}],
  ['missing legacy basis provenance',({b})=>{delete b.open.netProfitPaperEntryPrice;}],
  ['unverified paid buy fee',({b})=>{delete b.open.fee;}],
  ['unreconciled position',({b})=>{b.paper.pos=9;}],
  ['depth request too old',({state})=>{state.depthDelay=3100;}],
  ['stored depth older than freshness limit',({state})=>{state.afterFirst=3100;}],
  ['unavailable depth',({state})=>{state.depthError=true;}],
  ['insufficient depth',({state})=>{state.rows=[level(state.bid,3)];}],
  ['empty depth',({state})=>{state.rows=[];}],
  ['depth disagrees with market bid',({state})=>{state.rows=[level('0.60')];}],
  ['worse depth misses the after-fee target',({state})=>{state.rows=[level(state.bid,1),level('0.40',9)];}],
]){
  test(`fails closed with ${label}`,async t=>{
    const fixture=await position(t);
    setup(fixture);await fixture.tick();
    if(fixture.state.afterFirst)fixture.state.advance(fixture.state.afterFirst);
    await fixture.tick();
    assert.ok(fixture.b.paper.pos>0);assert.equal(fixture.b.history.length,0);
  });
}

test('an eligible protective exit wins over qualifying profit bids without requesting depth',async t=>{
  const {b,state,requests,tick}=await position(t,{bid:'0.57'});
  b.settings.safety.tradeDollarsEnabled=true;
  b.open.safetyStop={dollars:true};
  state.advance(3000); // Beyond v241's 2.5s contract-loss hold.
  await tick();
  assert.equal(b.history[0].how,'contract loss protection');
  assert.equal(b.history[0].fees,.36);
  assert.equal(requests.includes('depth'),false);
});

test('partial legacy fill leaves exact remainder basis; a manual close ignores the new target',async t=>{
  const {b,state,tick}=await position(t,{asset:'SOL',side:'DOWN',bid:'0.58',rows:[level('0.58',6)]});
  b.running=false;b.phase='MANUAL';b.quote.downBid=52;
  const partial=await placeOrder(b,'DOWN','sell',4);
  ledgerSell(b,partial._fill,'sold');
  assert.equal(b.open.count,6);assert.equal(b.open.netProfitPaperEntryPrice,.5);
  assert.equal(b.history[0].completed,false);assert.equal(b.history[0].fees,.14);
  almost(b.paper.entryCost,3.108);
  almost(b.open.avg*b.open.count+b.open.fee,b.paper.entryCost);
  b.running=true;b.phase='MONITOR_EXIT';
  await tick();await tick();
  assert.equal(b.history[1].count,6);assert.equal(b.history[1].fees,.22);
  assert.equal(b.history[1].how,'Sell at Net Profit %');
  assert.equal(b.history[1].completed,true);almost(b.history[1].pnl,.26);
  almost(b.paper.cash,1000+b.paper.pnl);almost(b.paper.entryCost,0);
  assert.equal(b.paper.pos,0);

  // Existing manual exit path remains available below the target.
  b.running=false;b.phase='MANUAL';b.quote.downAsk=50;
  ledgerBuy(b,(await placeOrder(b,'DOWN','buy',10))._fill);
  state.bid='0.40';
  assert.equal(await sellWithRetry(b,'DOWN'),true);
  assert.equal(b.history[2].how,'sold');assert.equal(b.history[2].fees,.35);
});

test('same Paper position holds one price tick below $1 net and closes at exactly $1',async t=>{
  const {b,state,tick}=await position(t,{bid:'0.6349'});
  b.settings.netProfit.paper.upDollars=1;
  await tick();await tick();
  assert.equal(b.paper.pos,10);assert.equal(b.history.length,0);
  state.bid='0.6350';state.rows=[level(state.bid)];state.advance(500);
  await tick();await tick();
  assert.equal(b.history.length,1);assert.equal(b.history[0].how,'Sell at Net Profit %');
  assert.equal(b.history[0].fees,.35);assert.equal(b.history[0].pnl,1);
  almost(b.paper.cash,1001);almost(b.paper.pnl,1);
});

test('execution rechecks stale/expired and mismatched quantities; Live route rejects before requests',async t=>{
  const {b,state,requests}=await position(t);
  b.phase='SELLING';b.guardDecision.exitKind='net-profit';
  await assert.rejects(placeOrder(b,'UP','sell',9,null,'net-profit'),/No sale made/);
  state.advance(5000);b.market.closeTime=Date.now();
  await assert.rejects(placeOrder(b,'UP','sell',10,null,'net-profit'),/No sale made/);
  b.settings.mode='live';b.settings.netProfit.live.upEnabled=true;b.armedLive=true;
  assert.equal(publicState(b).netProfitExecution.live,false);
  await assert.rejects(placeOrder(b,'UP','sell',10,null,'net-profit'),/Paper-only/);
  assert.deepEqual(requests,[]);
  assert.equal(b.paper.pos,10);
});

test('only a completed automatic Paper bounce-bail queues observation, after the close is recorded',async t=>{
  const {b}=await position(t,{side:'DOWN'});
  b.phase='SELLING';b.guardDecision={action:'SELL',exitKind:'bounce-bail'};
  const observed=[],observe=f=>{observed.push(f);return new Promise(()=>{});};
  const fill={side:'no',filled:4,px:.48,fee:.07};
  ledgerSell(b,fill,'spread exit',observe);await flush();
  assert.equal(observed.length,0);assert.equal(b.open.count,6);
  ledgerSell(b,{...fill,filled:6,fee:.11},'spread exit',observe);
  assert.equal(observed.length,0);assert.equal(b.open,null);assert.equal(b.history.at(-1).completed,true);
  const original=b.market.ticker;b.market={...b.market,ticker:'NEXT'};
  await flush();assert.equal(observed.length,1);assert.equal(observed[0].ticker,original);
  assert.equal(observed[0].count,6);almost(observed[0].entryCostUsd,3.108);
});

test('local settings API isolates all scopes, rejects stale mode/config, preserves older request fields',async t=>{
  global.fetch=()=>{throw Error('Exchange network disabled');};
  t.after(()=>{global.fetch=nativeFetch;});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>new Promise(r=>server.close(r)));
  const origin=`http://127.0.0.1:${server.address().port}`;
  async function api(asset,action,body){
    const response=await nativeFetch(`${origin}/api/coins/${asset}/${action}`,{
      headers:{'x-visitor-id':'scope-fixture','content-type':'application/json'},
      ...(body===undefined?{}:{method:'POST',body:JSON.stringify(body)}),
    });
    return {status:response.status,state:await response.json()};
  }
  for(const [i,asset] of Object.keys(assets).entries()){
    const d=Net.DEFAULTS,paper={...d,upEnabled:true,upPercent:5+i},live={...d,downEnabled:true,downPercent:15+i};
    assert.deepEqual((await api(asset,'state')).state.settings.netProfit,{paper:d,live:d});
    const save=async(mode,netProfit,expectedNetProfit)=>api(asset,'settings',{netProfitMode:mode,netProfit,expectedNetProfit});
    assert.equal((await save('paper',paper,d)).status,200);
    assert.equal((await save('paper',{...paper,upPercent:9},d)).status,409);
    assert.equal((await save('paper',{...paper,upPercent:0},paper)).status,400);
    assert.equal((await api(asset,'settings',{mode:'live',dollars:23})).status,200);
    assert.equal((await save('paper',d,paper)).status,409);
    assert.equal((await save('live',live,d)).status,200);
    const {state}=await api(asset,'settings',{dollars:24});
    assert.deepEqual(state.settings.netProfit,{paper,live});assert.equal(state.settings.dollars,24);
    assert.equal(state.running,false);assert.equal(state.armedLive,false);
  }
  for(const [i,asset] of Object.keys(assets).entries()){
    const {state}=await api(asset,'settings',{mode:'paper'});
    assert.equal(state.settings.netProfit.paper.upPercent,5+i);
    assert.equal(state.settings.netProfit.live.downPercent,15+i);
  }
});
