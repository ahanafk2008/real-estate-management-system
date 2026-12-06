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
  // bounce dialog + edit form
  const ctx=await browser.newContext({viewport:{width:320,height:844},isMobile:true,hasTouch:true});
  const page=await ctx.newPage();
  await adminLogin(page);
  const payId='0805d17d-9f1f-4056-b075-13ad84f8f5d9';
  await page.goto(BASE+'/financial/payments/'+payId);
  await page.locator('main h1').waitFor({timeout:15000});
  // bounce
  await page.getByRole('button',{name:'Bounce cheque'}).first().click();
  const dlg=page.locator('[role="dialog"]:has(h3:text("Bounce this cheque"))');
  await dlg.waitFor({timeout:5000});
  await page.waitForTimeout(400);
  const geo=await dlg.locator('.sheet-panel').first().boundingBox();
  console.log(JSON.stringify({bounceBox:geo?{x:Math.round(geo.x),w:Math.round(geo.width),h:Math.round(geo.height)}:null}));
  const cb=await dlg.getByRole('button',{name:'Cancel'}).first().boundingBox().catch(()=>null);
  const mb=await dlg.getByRole('button',{name:'Mark as bounced'}).first().boundingBox().catch(()=>null);
  console.log(JSON.stringify({bounceFooter:{c:cb?{w:Math.round(cb.width),h:Math.round(cb.height)}:null,m:mb?{w:Math.round(mb.width),h:Math.round(mb.height)}:null}}));
  console.log(JSON.stringify({bounceDocOver:await page.evaluate(()=>Math.max(0,document.documentElement.scrollWidth-document.documentElement.clientWidth))}));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  console.log(JSON.stringify({bounceEsc:await dlg.count()}));
  // edit form
  await page.goto(BASE+'/financial/payments/'+payId+'/edit');
  await page.waitForTimeout(2000);
  const h1=await page.locator('main h1').innerText().catch(e=>'no-h1:'+e.message.slice(0,100));
  console.log(JSON.stringify({editH1:h1}));
  console.log(JSON.stringify({editOver:await page.evaluate(()=>Math.max(0,document.documentElement.scrollWidth-document.documentElement.clientWidth))}));
  const editInner=await page.evaluate(()=>{
    const vw=document.documentElement.clientWidth;const bad=[];
    const hasScroll=(el)=>{let p=el.parentElement;while(p&&p!==document.body){const cs=getComputedStyle(p);if((cs.overflowX==='auto'||cs.overflowX==='scroll')&&p.scrollWidth>p.clientWidth+1) return true;p=p.parentElement;}return false;};
    for(const el of document.querySelectorAll('main *')){const r=el.getBoundingClientRect();if(r.width===0||r.height===0)continue;const cs=getComputedStyle(el);if(cs.position==='fixed')continue;const ro=Math.round(r.right)-vw;const so=el.scrollWidth-el.clientWidth;if(ro>1&&!hasScroll(el)){bad.push({tag:el.tagName,cls:(el.className||'').slice(0,70),right:Math.round(r.right)});break;}else if(so>1&&cs.overflowX==='visible'&&!hasScroll(el)){bad.push({tag:el.tagName,cls:(el.className||'').slice(0,70),so});break;}}
    return {bad,vw};
  });
  console.log(JSON.stringify({editInner}));
  // edit targets list long label injection
  const editLong=await page.evaluate(()=>{
    const p=document.querySelector('main div.max-h-\\[60vh\\] p.text-sm');
    if(p) p.textContent='X'.repeat(80);
    void document.documentElement.offsetWidth;
    return {docOver:Math.max(0,document.documentElement.scrollWidth-document.documentElement.clientWidth), so:p?p.scrollWidth-p.clientWidth:null, ws:p?getComputedStyle(p).whiteSpace:null};
  });
  console.log(JSON.stringify({editLong}));
  // method dropdown on edit
  const mBtn=page.getByRole('button',{name:'Method'});
  if(await mBtn.count()>0){
    await mBtn.first().click();
    await page.waitForTimeout(400);
    const list=page.locator('[role="listbox"]:visible');
    console.log(JSON.stringify({editList:await list.count(), box:await list.first().boundingBox().catch(()=>null)}));
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    console.log(JSON.stringify({editListEsc:await list.count()}));
  }
  // allocation table containment on detail (ACTIVE payment)
  await page.goto(BASE+'/financial/payments/'+payId);
  await page.locator('main h1').waitFor({timeout:15000});
  const tbl=await page.evaluate(()=>{
    const t=document.querySelector('main table');
    if(!t) return {noTable:true};
    const p=t.parentElement; const cs=p?getComputedStyle(p):null;
    return {overflowX:cs?.overflowX, scrolls:p?p.scrollWidth>p.clientWidth+1:false, right:p?Math.round(p.getBoundingClientRect().right):null, vw:document.documentElement.clientWidth, docOver:Math.max(0,document.documentElement.scrollWidth-document.documentElement.clientWidth)};
  });
  console.log(JSON.stringify({allocTable:tbl}));
  await ctx.close();
  // wizard via direct BMR from payment's BMR? Need bmr_id: get from edit page? Use ledger? Simpler: get bmr href from detail
  const ctx2=await browser.newContext({viewport:{width:320,height:844},isMobile:true,hasTouch:true});
  const p2=await ctx2.newPage();
  await adminLogin(p2);
  await p2.goto(BASE+'/financial/payments/'+payId);
  await p2.locator('main h1').waitFor({timeout:15000});
  const bmrHref=await p2.locator('main a[href^="/bmrs/"]').first().getAttribute('href');
  console.log(JSON.stringify({bmrHref2:bmrHref}));
  const bmrId=bmrHref?.split('/').pop();
  if(bmrId){
    await p2.goto(BASE+'/financial/payments/new?bmr='+bmrId);
    await p2.waitForTimeout(2500);
    console.log(JSON.stringify({wizH1:await p2.locator('main h1').innerText().catch(e=>'err')}));
    console.log(JSON.stringify({hasPayInfo:await p2.getByText('Payment information').count(), docOver:await p2.evaluate(()=>Math.max(0,document.documentElement.scrollWidth-document.documentElement.clientWidth))}));
    // fill amount to proceed
    const amt=p2.locator('input[type="number"]').first();
    if(await amt.count()>0){
      await amt.fill('100');
      const cont=p2.getByRole('button',{name:'Continue'}).first();
      console.log(JSON.stringify({contDis:await cont.isDisabled()}));
      if(!(await cont.isDisabled())){
        await cont.click();
        await p2.getByText('Method details').waitFor({timeout:15000});
        await p2.getByRole('button',{name:'Continue'}).first().click();
        await p2.getByText('Allocation').waitFor({timeout:15000});
        await p2.waitForTimeout(500);
        const ag=await p2.evaluate(()=>{
          const vw=document.documentElement.clientWidth;
          const docOver=Math.max(0,document.documentElement.scrollWidth-document.documentElement.clientWidth);
          const lis=[...document.querySelectorAll('ul[aria-label="Allocation targets"] li')];
          const first=lis[0];
          const label=first?.querySelector('p');
          return {docOver,vw,count:lis.length, firstLabel:label?(label.textContent||'').slice(0,60):null, ws:label?getComputedStyle(label).whiteSpace:null, so:label?label.scrollWidth-label.clientWidth:null, liRight:first?Math.round(first.getBoundingClientRect().right):null};
        });
        console.log(JSON.stringify({alloc:ag}));
        const inj=await p2.evaluate(()=>{
          const label=document.querySelector('ul[aria-label="Allocation targets"] li p');
          if(label) label.textContent='X'.repeat(80);
          void document.documentElement.offsetWidth;
          const vw=document.documentElement.clientWidth;
          return {docOver:Math.max(0,document.documentElement.scrollWidth-document.documentElement.clientWidth), so:label?label.scrollWidth-label.clientWidth:null, ws:label?getComputedStyle(label).whiteSpace:null, right:label?Math.round(label.getBoundingClientRect().right):null, vw};
        });
        console.log(JSON.stringify({allocInj:inj}));
        // summary grid
        const sg=await p2.evaluate(()=>{
          const g=document.querySelector('div.grid.grid-cols-3');
          if(!g) return null;
          return {w:Math.round(g.getBoundingClientRect().width), cols:getComputedStyle(g).gridTemplateColumns, vw:document.documentElement.clientWidth};
        });
        console.log(JSON.stringify({sumGrid:sg}));
      }
    }
  }
  await ctx2.close();
  await browser.close();
}
run();
