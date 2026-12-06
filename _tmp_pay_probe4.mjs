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
async function staffLogin(page){
  await page.goto(BASE+'/login'); await page.fill('input[name="email"]','staff@rems-dev.test'); await page.fill('input[name="password"]','password123'); await page.click('button[type="submit"]');
  await page.waitForURL(/\/dashboard/,{timeout:60000});
}
async function run(){
  const browser=await chromium.launch();
  // ADMIN: find ACTIVE payment with Cancel
  {
    const ctx=await browser.newContext({viewport:{width:320,height:844},isMobile:true,hasTouch:true});
    const page=await ctx.newPage();
    await adminLogin(page);
    await page.goto(BASE+'/financial/payments');
    await page.locator('main h1').waitFor({timeout:15000});
    // iterate first 5 cards' hrefs to find one with Cancel payment button
    const hrefs=await page.locator('main ul.lg\\:hidden a[href^="/financial/payments/"]').evaluateAll(els=>els.slice(0,8).map(e=>e.getAttribute('href')));
    console.log(JSON.stringify({hrefs}));
    let found=null;
    for(const h of hrefs){
      await page.goto(BASE+h);
      await page.locator('main h1').waitFor({timeout:15000});
      const c=await page.getByRole('button',{name:'Cancel payment'}).count();
      const b=await page.getByRole('button',{name:'Bounce cheque'}).count();
      const e=await page.locator('main a[href$="/edit"]').count();
      if(c>0){ found=h; console.log(JSON.stringify({found,h,c,b,e})); break; }
    }
    if(found){
      // measure action boxes
      const boxes=await page.evaluate(()=>{
        const out={};
        const btn=(n)=>{const els=[...document.querySelectorAll('button')].filter(el=>(el.textContent||'').trim()===n);const el=els[0];if(!el)return null;const r=el.getBoundingClientRect();return {w:Math.round(r.width),h:Math.round(r.height)};};
        out.cancel=btn('Cancel payment'); out.bounce=btn('Bounce cheque');
        const edit=document.querySelector('main a[href$="/edit"] button, main a[href$="/edit"]');
        if(edit){const r=edit.getBoundingClientRect();out.edit={w:Math.round(r.width),h:Math.round(r.height)};}
        const gen=[...document.querySelectorAll('button')].find(el=>/Generate Receipt/.test(el.textContent||'')); if(gen){const r=gen.getBoundingClientRect();out.gen={w:Math.round(r.width),h:Math.round(r.height)};}
        const docOver=Math.max(0,document.documentElement.scrollWidth-document.documentElement.clientWidth);
        return {boxes:out,docOver,vw:document.documentElement.clientWidth};
      });
      console.log(JSON.stringify({actionGeo:boxes}));
      // open Cancel dialog
      await page.getByRole('button',{name:'Cancel payment'}).first().click();
      const dlg=page.locator('[role="dialog"]:has(h3:text("Cancel this payment"))');
      await dlg.waitFor({timeout:5000});
      await page.waitForTimeout(400);
      const geo=await page.evaluate(()=>{
        const panel=document.querySelector('[role="dialog"] .sheet-panel');
        const r=panel?panel.getBoundingClientRect():null;
        return {box:r?{x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height)}:null, vw:window.innerWidth, vh:window.innerHeight, docOver:Math.max(0,document.documentElement.scrollWidth-document.documentElement.clientWidth)};
      });
      console.log(JSON.stringify({cancelDlg:geo}));
      // footer buttons
      const cb=await dlg.getByRole('button',{name:'Cancel'}).first().boundingBox().catch(()=>null);
      const conf=await dlg.getByRole('button',{name:'Cancel payment'}).first().boundingBox().catch(()=>null);
      console.log(JSON.stringify({footer:{cancel:cb?{w:Math.round(cb.width),h:Math.round(cb.height)}:null, conf:conf?{w:Math.round(conf.width),h:Math.round(conf.height)}:null}}));
      // check footer wrap: does footer overflow?
      const footOver=await dlg.evaluate((d)=>{
        const foot=d.querySelector('.sheet-panel > div:last-child');
        if(!foot) return null;
        return {so:foot.scrollWidth-foot.clientWidth, ws:getComputedStyle(foot).flexWrap, w:Math.round(foot.getBoundingClientRect().width)};
      }).catch(e=>({err:String(e).slice(0,200)}));
      // need element handle: use locator evaluate
      const foot2=await dlg.locator('.sheet-panel > div:last-child').first().evaluate((el)=>({so:el.scrollWidth-el.clientWidth, wrap:getComputedStyle(el).flexWrap, w:Math.round(el.getBoundingClientRect().width)})).catch(e=>({err:String(e).slice(0,200)}));
      console.log(JSON.stringify({footOver:foot2}));
      // validation: try confirm without reason (should show error, stay contained)
      // confirm button should be disabled without reason? confirmDisabled=!reason.trim() so disabled. Check.
      const confBtn=dlg.getByRole('button',{name:'Cancel payment'});
      console.log(JSON.stringify({confDisabled: await confBtn.first().isDisabled()}));
      // type long reason with unbroken token, check containment
      const ta=dlg.locator('textarea').first();
      await ta.fill('X'.repeat(80)+' '+'test reason with long token');
      await page.waitForTimeout(300);
      const docOver2=await page.evaluate(()=>Math.max(0,document.documentElement.scrollWidth-document.documentElement.clientWidth));
      console.log(JSON.stringify({docOverWithLongReason:docOver2}));
      // Escape closes?
      await page.keyboard.press('Escape');
      await page.waitForTimeout(400);
      console.log(JSON.stringify({afterEsc: await dlg.count()}));
      // reopen, outside click
      await page.getByRole('button',{name:'Cancel payment'}).first().click();
      await dlg.waitFor({timeout:5000});
      await page.locator('.sheet-overlay').click({position:{x:4,y:4}});
      await page.waitForTimeout(400);
      console.log(JSON.stringify({afterOutside: await dlg.count()}));
    } else { console.log(JSON.stringify({found:null})); }
    await ctx.close();
  }
  // STAFF wizard allocation step at 320
  {
    const ctx=await browser.newContext({viewport:{width:320,height:844},isMobile:true,hasTouch:true});
    const page=await ctx.newPage();
    await staffLogin(page);
    // need BMR with outstanding: reuse bmr from earlier? Use picker search 218? Try settlements BMR 218? Search via picker.
    await page.goto(BASE+'/financial/payments/new');
    await page.locator('main h1').waitFor({timeout:15000});
    // search for a BMR via picker input
    await page.getByPlaceholder(/BMR number or customer name/).fill('2');
    await page.getByRole('button',{name:'Find'}).click();
    await page.waitForTimeout(3000);
    const rows=await page.locator('main ul li button').count();
    console.log(JSON.stringify({pickerRows:rows}));
    if(rows>0){
      const firstText=await page.locator('main ul li button').first().innerText();
      console.log(JSON.stringify({firstRow:firstText.slice(0,120)}));
      await page.locator('main ul li button').first().click();
      await page.waitForURL(/bmr=/,{timeout:15000});
      await page.getByText('Payment information').waitFor({timeout:15000});
      // fill amount + date to enable Continue? Need to know outstanding. Fill small amount 100?
      await page.locator('input[type="number"]').first().fill('100');
      // payment date already today, method default CASH
      const cont=page.getByRole('button',{name:'Continue'});
      console.log(JSON.stringify({contDisabled: await cont.first().isDisabled()}));
      // check docOver step0
      console.log(JSON.stringify({step0Over: await page.evaluate(()=>Math.max(0,document.documentElement.scrollWidth-document.documentElement.clientWidth))}));
      if(!(await cont.first().isDisabled())){
        await cont.first().click();
        await page.getByText('Method details').waitFor({timeout:15000});
        console.log(JSON.stringify({step1Over: await page.evaluate(()=>Math.max(0,document.documentElement.scrollWidth-document.documentElement.clientWidth))}));
        // CASH needs no details, Continue again
        const cont2=page.getByRole('button',{name:'Continue'});
        await cont2.first().click();
        await page.getByText('Allocation').waitFor({timeout:15000});
        await page.waitForTimeout(500);
        const allocGeo=await page.evaluate(()=>{
          const vw=document.documentElement.clientWidth;
          const docOver=Math.max(0,document.documentElement.scrollWidth-document.documentElement.clientWidth);
          const rows=[...document.querySelectorAll('ul[aria-label="Allocation targets"] li')];
          const info=rows.slice(0,3).map(li=>{
            const label=li.querySelector('p');
            return {text:(label?.textContent||'').slice(0,50), ws:label?getComputedStyle(label).whiteSpace:null, so:label?label.scrollWidth-label.clientWidth:null, liSo:li.scrollWidth-li.clientWidth, right:Math.round(li.getBoundingClientRect().right)};
          });
          const bad=[];
          const hasScroll=(el)=>{let p=el.parentElement;while(p&&p!==document.body){const cs=getComputedStyle(p);if((cs.overflowX==='auto'||cs.overflowX==='scroll')&&p.scrollWidth>p.clientWidth+1) return true;p=p.parentElement;}return false;};
          for(const el of document.querySelectorAll('main *')){const r=el.getBoundingClientRect();if(r.width===0||r.height===0)continue;const cs=getComputedStyle(el);if(cs.position==='fixed')continue;const ro=Math.round(r.right)-vw;const so=el.scrollWidth-el.clientWidth;if(ro>1&&!hasScroll(el)){bad.push({tag:el.tagName,cls:(el.className||'').slice(0,70),right:Math.round(r.right)});break;}else if(so>1&&cs.overflowX==='visible'&&!hasScroll(el)){bad.push({tag:el.tagName,cls:(el.className||'').slice(0,70),so});break;} }
          // summary grid
          const grids=[...document.querySelectorAll('.grid.grid-cols-3')].map(g=>({w:Math.round(g.getBoundingClientRect().width), cols:getComputedStyle(g).gridTemplateColumns}));
          return {docOver,vw,info,bad,grids};
        });
        console.log(JSON.stringify({allocGeo}));
        // inject long label? Labels are from DB, can't change, but test whitespace: set first label to long unbroken
        const longTest=await page.evaluate(()=>{
          const li=document.querySelector('ul[aria-label="Allocation targets"] li p');
          if(li) li.textContent='X'.repeat(80);
          void document.documentElement.offsetWidth;
          const vw=document.documentElement.clientWidth;
          const docOver=Math.max(0,document.documentElement.scrollWidth-document.documentElement.clientWidth);
          const p=document.querySelector('ul[aria-label="Allocation targets"] li p');
          return {docOver, so:p?p.scrollWidth-p.clientWidth:null, ws:p?getComputedStyle(p).whiteSpace:null, right:p?Math.round(p.getBoundingClientRect().right):null, vw};
        });
        console.log(JSON.stringify({allocLong:longTest}));
      }
    }
    await ctx.close();
  }
  await browser.close();
}
run();
