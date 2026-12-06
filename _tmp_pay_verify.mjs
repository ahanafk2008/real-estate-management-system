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
  for(const w of [320,390]){
    const ctx=await browser.newContext({viewport:{width:w,height:844},isMobile:true,hasTouch:true});
    const page=await ctx.newPage();
    await staffLogin(page);
    await page.goto(BASE+'/financial/payments');
    await page.locator('main h1').waitFor({timeout:15000});
    const touch=await page.evaluate(()=>{
      const b=(sel)=>{const el=document.querySelector(sel);if(!el) return null;const r=el.getBoundingClientRect();return {w:Math.round(r.width),h:Math.round(r.height)};};
      // first card
      const card=document.querySelector('main ul.lg\\:hidden > li');
      const receipt=card?.querySelector('a[href^="/financial/payments/"]');
      const bmr=card?.querySelector('a[href^="/bmrs/"]');
      const open=[...card?.querySelectorAll('a')||[]].find(a=>/Open/.test(a.textContent||''));
      const chip=document.querySelector('main a.filter-chip');
      return {
        receipt:receipt?{w:Math.round(receipt.getBoundingClientRect().width),h:Math.round(receipt.getBoundingClientRect().height)}:null,
        bmr:bmr?{w:Math.round(bmr.getBoundingClientRect().width),h:Math.round(bmr.getBoundingClientRect().height)}:null,
        open:open?{w:Math.round(open.getBoundingClientRect().width),h:Math.round(open.getBoundingClientRect().height)}:null,
        chip:chip?{w:Math.round(chip.getBoundingClientRect().width),h:Math.round(chip.getBoundingClientRect().height)}:null,
        docOver:Math.max(0,document.documentElement.scrollWidth-document.documentElement.clientWidth)
      };
    });
    console.log(JSON.stringify({w, touch}));
    // detail dd long
    const href=await page.locator('main ul.lg\\:hidden a[href^="/financial/payments/"]').first().getAttribute('href');
    await page.goto(BASE+href);
    await page.locator('main h1').waitFor({timeout:15000});
    const det=await page.evaluate((tok)=>{
      const dls=[...document.querySelectorAll('main dl > div')];
      for(const row of dls){const dt=row.querySelector('dt');const dd=row.querySelector('dd');if(!dd||!dt)continue;const label=dt.textContent.trim();
        if(['Receipt','Customer','Notes'].includes(label)){ dd.textContent=tok; }}
      void document.documentElement.offsetWidth;
      return {docOver:Math.max(0,document.documentElement.scrollWidth-document.documentElement.clientWidth), vw:document.documentElement.clientWidth};
    }, 'X'.repeat(80));
    console.log(JSON.stringify({w, det}));
    await ctx.close();
  }
  await browser.close();
}
run();
