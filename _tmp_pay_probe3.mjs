import { chromium } from 'playwright';
const BASE='http://localhost:3000';
async function staffLogin(page){
  await page.goto(BASE+'/login');
  await page.fill('input[name="email"]','staff@rems-dev.test');
  await page.fill('input[name="password"]','password123');
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/dashboard/,{timeout:60000});
}
async function run(){
  const browser=await chromium.launch();
  const LONG80='X'.repeat(80);
  // DETAIL dd only (no H1), 320
  for(const w of [320,390]){
    const ctx=await browser.newContext({viewport:{width:w,height:844},isMobile:true,hasTouch:true});
    const page=await ctx.newPage();
    await staffLogin(page);
    await page.goto(BASE+'/financial/payments');
    await page.locator('main h1').waitFor({timeout:15000});
    const href=await page.locator('main ul.lg\\:hidden a[href^="/financial/payments/"]').first().getAttribute('href');
    await page.goto(BASE+href);
    await page.locator('main h1').waitFor({timeout:15000});
    const r = await page.evaluate((tok)=>{
      const dls=[...document.querySelectorAll('main dl > div')];
      for(const row of dls){const dt=row.querySelector('dt');const dd=row.querySelector('dd');if(!dd||!dt)continue;const label=dt.textContent.trim();
        if(['Receipt','Customer','Notes','Bank','Transaction reference','Provider','Cheque number','Recorded by'].includes(label)){ dd.textContent=tok; }}
      void document.documentElement.offsetWidth;
      const vw=document.documentElement.clientWidth;
      const docOver=Math.max(0,document.documentElement.scrollWidth-document.documentElement.clientWidth);
      const bad=[];
      const hasScroll=(el)=>{let p=el.parentElement;while(p&&p!==document.body){const cs=getComputedStyle(p);if((cs.overflowX==='auto'||cs.overflowX==='scroll')&&p.scrollWidth>p.clientWidth+1) return true;p=p.parentElement;}return false;};
      for(const el of document.querySelectorAll('main *')){const rect=el.getBoundingClientRect();if(rect.width===0||rect.height===0)continue;const cs=getComputedStyle(el);if(cs.position==='fixed')continue;const ro=Math.round(rect.right)-vw;const so=el.scrollWidth-el.clientWidth;if(ro>1&&!hasScroll(el)){bad.push({tag:el.tagName,cls:(el.className||'').slice(0,70),right:Math.round(rect.right),ro});}else if(so>1&&cs.overflowX==='visible'&&!hasScroll(el)){bad.push({tag:el.tagName,cls:(el.className||'').slice(0,70),so});}if(bad.length>=10)break;}
      const dds=[...document.querySelectorAll('main dl > div dd')].map(dd=>({so:dd.scrollWidth-dd.clientWidth,ws:getComputedStyle(dd).whiteSpace,cls:(dd.className||'').slice(0,60)}));
      return {docOver,bad,dds,vw};
    }, LONG80);
    console.log(JSON.stringify({test:'detail-dd-only',w,r}));
    await ctx.close();
  }
  // WIZARD allocation whitespace check: need a real BMR with targets. Find one via payments/new?bmr from detail's BMR link?
  {
    const ctx=await browser.newContext({viewport:{width:320,height:844},isMobile:true,hasTouch:true});
    const page=await ctx.newPage();
    await staffLogin(page);
    await page.goto(BASE+'/financial/payments');
    await page.locator('main h1').waitFor({timeout:15000});
    // get a bmr id from first card's BMR link
    const bmrHref=await page.locator('main ul.lg\\:hidden a[href^="/bmrs/"]').first().getAttribute('href');
    console.log(JSON.stringify({bmrHref}));
    // try to go to record with that bmr
    const bmrId=bmrHref?bmrHref.split('/').pop():null;
    if(bmrId){
      await page.goto(BASE+'/financial/payments/new?bmr='+bmrId);
      await page.waitForTimeout(2000);
      const hasWizard = await page.getByText('Payment information').count();
      const docOver = await page.evaluate(()=>Math.max(0,document.documentElement.scrollWidth-document.documentElement.clientWidth));
      const allocCheck = await page.evaluate(()=>{
        const labels=[...document.querySelectorAll('li p')].map(p=>({text:(p.textContent||'').slice(0,40),ws:getComputedStyle(p).whiteSpace,so:p.scrollWidth-p.clientWidth}));
        return labels.slice(0,10);
      });
      console.log(JSON.stringify({test:'wizard',bmrId,hasWizard,docOver,allocCheck}));
      // check method dropdown
      const methodBtn = page.getByRole('button',{name:'Method'});
      const hasMethod = await methodBtn.count();
      console.log(JSON.stringify({hasMethod}));
      if(hasMethod>0){
        await methodBtn.first().click();
        await page.waitForTimeout(500);
        const list = page.locator('[role="listbox"]:visible');
        const listCount = await list.count();
        let box=null;
        if(listCount>0){ box=await list.first().boundingBox(); }
        console.log(JSON.stringify({listCount, box, vw:320}));
        // escape
        await page.keyboard.press('Escape');
        await page.waitForTimeout(300);
        console.log(JSON.stringify({afterEsc: await list.count()}));
      }
      // summary grid check
      const sumGrid = await page.evaluate(()=>{
        const grids=[...document.querySelectorAll('.grid.grid-cols-3')];
        return grids.map(g=>{const r=g.getBoundingClientRect();return {w:Math.round(r.width),cols:getComputedStyle(g).gridTemplateColumns, vw:document.documentElement.clientWidth};});
      });
      console.log(JSON.stringify({sumGrid}));
    }
    await ctx.close();
  }
  await browser.close();
}
run();
