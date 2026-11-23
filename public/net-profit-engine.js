(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory();
  else root.NetProfit=factory();
})(globalThis,function(){
  'use strict';
  const MODES=['paper','live'],SIDES=['up','down'];
  const DEFAULTS=Object.freeze({upEnabled:false,upPercent:5,upDollars:0,downEnabled:false,downPercent:5,downDollars:0,lateSessionHalf:true});
  const KEYS=Object.keys(DEFAULTS),MIN=0.01,MAX=10000;
  const FRESH_MS=3000;
  const object=x=>!!x&&typeof x==='object'&&!Array.isArray(x);
  function settings(input){
    return Object.fromEntries(MODES.map(mode=>{
      const row=input?.[mode],out={...DEFAULTS};
      for(const side of SIDES){
        const pct=row?.[side+'Percent'],dlr=row?.[side+'Dollars'],key=side+'Enabled';
        if(validPercent(pct)){out[side+'Percent']=pct;out[key]=row?.[key]===true;}
        if(validDollars(dlr)){out[side+'Dollars']=dlr;}
      }
      if(typeof row?.lateSessionHalf==='boolean')out.lateSessionHalf=row.lateSessionHalf;
      return [mode,out];
    }));
  }
  function validPercent(x){
    return Number.isFinite(x)&&x>=MIN&&x<=MAX&&fixed(x,100)!==null;
  }
  function validDollars(x){
    return Number.isFinite(x)&&x>=0&&x<=100000&&fixed(x,100)!==null;
  }
  function validateMode(input){
    if(!object(input))throw Error('Provide valid net profit settings.');
    const normalized={...DEFAULTS,...input};
    if(typeof normalized.lateSessionHalf!=='boolean')throw Error('Use on/off for late-session profit lock.');
    for(const side of SIDES){
      if(typeof normalized[side+'Enabled']!=='boolean')throw Error('Use on/off for each net profit switch.');
      if(!validPercent(normalized[side+'Percent']))throw Error(`Enter ${MIN} to ${MAX}% with up to two decimal places for ${side.toUpperCase()}.`);
      if(!validDollars(normalized[side+'Dollars']))throw Error(`Enter $0 to $100,000 with up to two decimal places for ${side.toUpperCase()} dollar target.`);
    }
    return Object.fromEntries(KEYS.map(k=>[k,normalized[k]]));
  }
  function fixed(raw,scale){
    if(typeof raw==='string'){
      const m=raw.length<=24&&/^(\d+)(?:\.(\d+))?$/.exec(raw);
      if(!m)return null;
      const decimals=String(scale).length-1,frac=(m[2]||'').replace(/0+$/,'');
      if(frac.length>decimals)return null;
      const n=BigInt(m[1])*BigInt(scale)+BigInt(frac.padEnd(decimals,'0'));
      return n<=BigInt(Number.MAX_SAFE_INTEGER)?n:null;
    }
    if(typeof raw!=='number')return null;
    const scaled=raw*scale,n=Math.round(scaled);
    return Number.isSafeInteger(n)&&n>=0&&Math.abs(scaled-n)<=1e-7?BigInt(n):null;
  }
  function fresh(at,now){
    return Number.isFinite(at)&&Number.isFinite(now)&&at<=now&&now-at<=FRESH_MS;
  }
  // Keep the boundary exact: price in $0.0001, size in 0.01 contracts,
  // dollar totals in $0.000001, target in hundredths of a percentage point.
  function basis(count,entryPrice,paidBuyFee,percent,dollars=0){
    const qty=fixed(count,100),px=fixed(entryPrice,10000),fee=fixed(paidBuyFee,1000000);
    if(!qty||!px||px>=10000n||fee===null||!validPercent(percent)||!validDollars(dollars))return null;
    const cost=qty*px+fee;
    const pctReq=cost*(10000n+fixed(percent,100));
    const dlrReq=(cost+fixed(dollars,100)*10000n)*10000n;
    const required=dollars>0?(dlrReq>pctReq?dlrReq:pctReq):pctReq;
    return {qty,cost,required};
  }
  function level(price,qty){
    const p=fixed(price,10000),q=fixed(qty,100);
    return p&&p<10000n&&q?{p,q}:null;
  }
  function bids(rows){
    if(!Array.isArray(rows))return null;
    const parsed=rows.map(r=>Array.isArray(r)&&r.length===2?level(r[0],r[1]):null);
    if(parsed.some(r=>!r)||new Set(parsed.map(r=>r.p)).size!==parsed.length)return null;
    return parsed.sort((a,b)=>a.p>b.p?-1:a.p<b.p?1:0);
  }
  function grossCanReach(entry,top){
    return top.p*entry.qty*10000n>=entry.required;
  }
  function proceeds(entry,levels){
    if(!entry||!Array.isArray(levels))return null;
    let left=entry.qty,gross=0n,fee=0n,minP=null;
    for(const {p,q} of levels){
      const take=left<q?left:q;
      gross+=p*take;
      // Existing app's 7% taker curve, rounding each consumed price level up
      // to a full cent rather than applying the curve at a blended price.
      const centDenom=10000000000n;
      fee+=((7n*take*p*(10000n-p)+centDenom-1n)/centDenom)*10000n;
      minP=p;left-=take;
      if(!left)break;
    }
    if(left)return null;
    return {qualifies:(gross-fee)*10000n>=entry.required,
      count:Number(entry.qty)/100,price:Number(gross)/Number(entry.qty)/10000,minPrice:Number(minP)/10000,
      gross:Number(gross)/1000000,fee:Number(fee)/1000000};
  }
  return {MODES,SIDES,DEFAULTS,KEYS,MIN,MAX,settings,validateMode,basis,level,bids,fresh,grossCanReach,proceeds};
});
