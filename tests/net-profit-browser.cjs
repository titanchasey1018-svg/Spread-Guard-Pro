'use strict';
// Optional local UI smoke: node tests/net-profit-browser.cjs
// Requires Playwright with Chromium installed. No browser requests can reach
// external hosts and only test-mode, in-memory settings can be modified.
const assert=require('node:assert/strict');
const {once}=require('node:events');
const path=require('node:path');
const {chromium}=require('playwright');
const {server,getBot,DEFAULT_SETTINGS}=require('./net-profit-fixture.cjs').loadApp();
global.fetch=()=>{throw Error('External network is disabled in the browser fixture');};
const bot=getBot('local');
const legacy=structuredClone(DEFAULT_SETTINGS);
delete legacy.netProfit;
bot.profiles.push({id:'legacy-test',name:'Legacy synthetic setup',config:legacy});

async function main(){
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const origin=`http://127.0.0.1:${server.address().port}`;
  const browser=await chromium.launch({channel:'chromium'});
  try{
    const page=await browser.newPage({viewport:{width:1280,height:850}});
    const errors=[],blockedActions=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',r=>{
      const u=new URL(r.request().url());
      if(u.origin!==origin)return r.abort();
      if(u.pathname==='/manifest.webmanifest'||u.pathname==='/icon.svg')return r.fulfill({status:204});
      if(r.request().method()!=='GET'&&!/^\/api\/(?:coins\/(BTC|ETH|SOL)\/)?(settings|profiles)$/.test(u.pathname)){
        blockedActions.push(u.pathname);return r.abort();
      }
      return r.continue();
    });
    const l=id=>page.locator('#'+id);
    const wait=async(fn,arg)=>{await page.waitForFunction(fn,arg);};
    const waitText=(id,str)=>wait(([id,s])=>document.getElementById(id)?.textContent.includes(s),[id,str]);
    const toggle=side=>page.getByRole('checkbox',{name:`Enable ${side} net profit exit`});
    const target=side=>page.getByRole('spinbutton',{name:`${side} net profit target (%)`});
    async function openExit(){
      await page.getByRole('button',{name:'Exits',exact:true}).click();
      if(!await toggle('UP').isVisible())await l('netProfitTitle').click();
      await toggle('UP').waitFor();
    }
    async function mode(name){
      await page.getByRole('button',{name:'Settings',exact:true}).click();
      const option=page.locator('#modeSeg').getByRole('button',{name,exact:true});
      if(!await option.isVisible())await page.getByText('Trading mode',{exact:true}).first().click();
      await option.click();
      await waitText('modeChip',name.toUpperCase());
      await l('closeSettings').click();
    }
    async function scopeCheck({up=false,down=false,upPercent='5',downPercent='5'}={}){
      assert.equal(await toggle('UP').isChecked(),up);
      assert.equal(await toggle('DOWN').isChecked(),down);
      assert.equal(await target('UP').inputValue(),upPercent);
      assert.equal(await target('DOWN').inputValue(),downPercent);
    }
    async function visual(name,width){
      await page.setViewportSize({width,height:850});
      await l('netProfitSection').evaluate(el=>el.scrollIntoView({block:'start',behavior:'instant'}));
      assert.equal(await l('netProfitSection').evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
      const title=await l('netProfitTitle').boundingBox(),nav=await page.locator('.quick-nav').boundingBox();
      assert.ok(title&&nav&&title.y>=nav.y+nav.height);
      for(const side of ['UP','DOWN']){
        const box=await target(side).boundingBox();
        assert.ok(box&&box.x>=0&&box.x+box.width<=width+1&&box.height>=44);
      }
      if(process.env.SG_SCREENSHOTS)await page.screenshot({animations:'disabled',
        path:path.join(process.env.SG_SCREENSHOTS,name+'.png')});
    }
    await page.goto(origin);
    await l('main').waitFor();
    await openExit();await scopeCheck();
    await visual('net-profit-paper-desktop',1280);
    await l('nowExitTitle').click();
    assert.ok(await l('applyNowExit').isVisible());
    await l('nowExitTitle').click();
    assert.ok(await l('lineTrailSection').isVisible());assert.ok(await l('candleReversalSection').isVisible());

    await toggle('UP').check();await target('UP').fill('0');
    await l('applyNetProfit').click();await waitText('netProfitFeedback','Enter 0.01');
    await target('UP').fill('7.25');
    await l('applyNetProfit').click();await waitText('netProfitFeedback','Paper settings saved');
    await scopeCheck({up:true,upPercent:'7.25'});
    await target('DOWN').fill('19');await l('reloadNetProfit').click();
    await scopeCheck({up:true,upPercent:'7.25'});

    // External-to-tab save preserves the draft but disables applying until reload.
    await target('UP').fill('8');
    const expected={upEnabled:true,upPercent:7.25,downEnabled:false,downPercent:5};
    const resp=await page.request.post(`${origin}/api/settings`,{data:{netProfitMode:'paper',expectedNetProfit:expected,
      netProfit:{...expected,upPercent:9}}});
    assert.equal(resp.status(),200);
    await waitText('netProfitSaveState','changed elsewhere');
    assert.equal(await target('UP').inputValue(),'8');
    assert.equal(await l('applyNetProfit').isDisabled(),true);
    await l('reloadNetProfit').click();
    await scopeCheck({up:true,upPercent:'9'});

    await mode('Live');await scopeCheck();
    await waitText('netProfitAvailability','Live execution is blocked');
    await toggle('DOWN').check();await target('DOWN').fill('11');
    await l('applyNetProfit').click();await waitText('netProfitFeedback','Live preferences saved');
    await scopeCheck({down:true,downPercent:'11'});
    await visual('net-profit-live-mobile',375);
    await mode('Paper');await scopeCheck({up:true,upPercent:'9'});

    await page.getByRole('button',{name:'Settings',exact:true}).click();
    await l('settingsProfile').selectOption('legacy-test');
    await waitText('profilePreview','Net profit · LIVE · DOWN');
    await l('loadProfile').click();await l('confirmAccept').click();
    await waitText('profileFeedback','Profile loaded');
    await l('closeSettings').click();await scopeCheck();
    await mode('Live');await scopeCheck();

    for(const asset of ['ETH','SOL']){
      await page.locator(`[data-coin="${asset}"]`).click();
      await waitText('activeCoinPair',asset+' / USD');
      await openExit();await scopeCheck();
    }
    assert.deepEqual(errors,[]);assert.deepEqual(blockedActions,[]);
    assert.equal(bot.running,false);assert.equal(bot.armedLive,false);
    console.log('Chromium: default controls, validation, save/reload and stale draft, mode/coin isolation, legacy profile load, adjacent exit panels, desktop/mobile fit; no page exceptions.');
  }finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>server.close());
