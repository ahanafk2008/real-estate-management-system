import { chromium } from 'playwright';
import fs from 'node:fs'; import crypto from 'node:crypto';
const BASE='http://localhost:3000'; const ROOT='E:\\real-estate-management-system';
function base32Decode(s){const a='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';let bits='';for(const ch of s.replace(/=+$/,'').toUpperCase()){const i=a.indexOf(ch);if(i<0)continue;bits+=i.toString(2).padStart(5,'0');}const b=[];for(let i=0;i+8<=bits.length;i+=8)b.push(parseInt(bits.slice(i,i+8),2));return Buffer.from(b);}
function totp(s){const k=base32Decode(s);const c=Math.floor(Date.now()/1000/30);const buf=Buffer.alloc(8);buf.writeUInt32BE(Math.floor(c/2**32),0);buf.writeUInt32BE(c%2**32,4);const h=crypto.createHmac('sha1',k).update(buf).digest();const o=h[h.length-1]&0x0f;return ((h.readUInt32BE(o)&0x7fffffff)%1e6).toString().padStart(6,'0');}
async function adminLogin(page){
  const secret=fs.readFileSync(ROOT+'\\scripts\\_mfa_secret.txt','utf8').trim();
  await page.goto(BASE+'/login'); await page.fill('input[name="email"]','admin@rems-dev.test'); await page.fill('input[name="password"]','password123'); await page.click('button[type="submit"]');
  await page.waitForURL(/mfa-challenge/,{timeout:60000});
  await page.getByRole('textbox',{name:'Verification code'}).fill(totp(secret));
  await page.getByRole('button',{name:'Verify'}).click();
  await page.waitForURL(/\/dashboard/,{timeout:60000});
}
async function run(){
  const browser=await chromium.launch();
  for(const w of [320,390]){
    const ctx=await browser.newContext({viewport:{width:w,height:844},isMobile:true,hasTouch:true});
    const page=await ctx.newPage();
    await adminLogin(page);
    const payId='0805d17d-9f1f-4056-b075-13ad84f8f5d9';
    await page.goto(BASE+'/financial/payments/'+payId);
    await page.locator('main h1').waitFor({timeout:15000});
    const bmrHref=await page.locator('main a[href^="/bmrs/"]').first().getAttribute('href');
    const bmrId=bmrHref?.split('/').pop();
    await page.goto(BASE+'/financial/payments/new?bmr='+bmrId);
    await page.getByRole('heading',{name:/Payment information/}).waitFor({timeout:15000});
    await page.locator('input[type="number"]').first().fill('100');
    await page.getByRole('button',{name:'Continue'}).first().click();
    await page.getByRole('heading',{name:/Method details/}).waitFor({timeout:15000});
    await page.getByRole('button',{name:'Continue'}).first().click();
    await page.getByRole('heading',{name:/Allocation/}).waitFor({timeout:15000});
    await page.waitForTimeout(500);
    const base=await page.evaluate(()=>{
      const vw=document.documentElement.clientWidth;
      return {docOver:Math.max(0,document.documentElement.scrollWidth-document.documentElement.clientWidth), vw,
        count:document.querySelectorAll('ul[aria-label="Allocation targets"] li').length,
        first:document.querySelector('ul[aria-label="Allocation targets"] li p')?(document.querySelector('ul[aria-label="Allocation targets"] li p').textContent||'').slice(0,60):null,
        ws:document.querySelector('ul[aria-label="Allocation targets"] li p')?getComputedStyle(document.querySelector('ul[aria-label="Allocation targets"] li p')).whiteSpace:null};
    });
    console.log(JSON.stringify({w, base}));
    const inj=await page.evaluate(()=>{
      const label=document.querySelector('ul[aria-label="Allocation targets"] li p');
      if(label) label.textContent='X'.repeat(80);
      void document.documentElement.offsetWidth;
      const vw=document.documentElement.clientWidth;
      const docOver=Math.max(0,document.documentElement.scrollWidth-document.documentElement.clientWidth);
      const bad=[];
      const hasScroll=(el)=>{let p=el.parentElement;while(p&&p!==document.body){const cs=getComputedStyle(p);if((cs.overflowX==='auto'||cs.overflowX==='scroll')&&p.scrollWidth>p.clientWidth+1) return true;p=p.parentElement;}return false;};
      for(const el of document.querySelectorAll('main *')){const r=el.getBoundingClientRect();if(r.width===0||r.height===0)continue;const cs=getComputedStyle(el);if(cs.position==='fixed')continue;const ro=Math.round(r.right)-vw;const so=el.scrollWidth-el.clientWidth;if(ro>1&&!hasScroll(el)){bad.push({tag:el.tagName,cls:(el.className||'').slice(0,70),right:Math.round(r.right)});break;}else if(so>1&&cs.overflowX==='visible'&&!hasScroll(el)){bad.push({tag:el.tagName,cls:(el.className||'').slice(0,70),so});break;}}
      return {docOver, vw, ws:label?getComputedStyle(label).whiteSpace:null, so:label?label.scrollWidth-label.clientWidth:null, right:label?Math.round(label.getBoundingClientRect().right):null, bad};
    });
    console.log(JSON.stringify({w, inj}));
    // summary grid
    const sg=await page.evaluate(()=>{
      const g=document.querySelector('div.grid.grid-cols-3');
      if(!g) return null;
      return {w:Math.round(g.getBoundingClientRect().width), right:Math.round(g.getBoundingClientRect().right), vw:document.documentElement.clientWidth, docOver:Math.max(0,document.documentElement.scrollWidth-document.documentElement.clientWidth)};
    });
    console.log(JSON.stringify({w, sumGrid:sg}));
    // review step: select first target to enable continue? toggle first checkbox
    await page.locator('ul[aria-label="Allocation targets"] li input[type="checkbox"]').first().click();
    await page.waitForTimeout(500);
    // check unallocated? Need full allocation (100). The auto-distribute button?
    await page.getByRole('button',{name:'Auto-distribute payment'}).click();
    await page.waitForTimeout(500);
    const cont3=page.getByRole('button',{name:'Continue'}).first();
    console.log(JSON.stringify({w, contEnabled:await cont3.isDisabled().then(d=>!d)}));
    if(!(await cont3.isDisabled())){
      await cont3.click();
      await page.getByRole('heading',{name:/Review/}).waitFor({timeout:15000});
      console.log(JSON.stringify({w, reviewOver:await page.evaluate(()=>Math.max(0,document.documentElement.scrollWidth-document.documentElement.clientWidth))}));
      // inject long notes? notes is on step0, but review shows notes + labels
      const revLong=await page.evaluate(()=>{
        const li=document.querySelector('ul.divide-y li span');
        if(li) li.textContent='X'.repeat(80);
        void document.documentElement.offsetWidth;
        return {docOver:Math.max(0,document.documentElement.scrollWidth-document.documentElement.clientWidth)};
      });
      console.log(JSON.stringify({w, revLong}));
    }
    await ctx.close();
  }
  await browser.close();
}
run();
