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
    page.on('console',m=>{if(m.type()==='error')console.log('CERR',w,m.text().slice(0,150))});
    page.on('pageerror',e=>console.log('PERR',w,String(e).slice(0,150)));
    await staffLogin(page);
    // LIST long-content injection
    await page.goto(BASE+'/financial/payments');
    await page.locator('main h1').waitFor({timeout:15000});
    const long80='X'.repeat(80);
    const longCustomer='Very Long Customer Name That Keeps Going And Going Beyond The Card Width '+long80;
    // inject into first card customer dd + receipt link + notes? cards don't have notes; check wrapping
    const listOver1 = await page.evaluate((tok)=>{
      const card=document.querySelector('main ul.lg\\:hidden > li');
      if(!card) return {err:'no-card'};
      // find customer dd (second in grid)
      const dds=card.querySelectorAll('dd');
      const cust=[...card.querySelectorAll('dt')].findIndex(dt=>/customer/i.test(dt.textContent||''));
      const target = dds[cust] || dds[1];
      if(target) target.textContent=tok;
      const receipt=card.querySelector('a[href^="/financial/payments/"]');
      if(receipt) receipt.textContent=tok;
      const bmr=card.querySelector('a[href^="/bmrs/"]');
      if(bmr) bmr.textContent='BMR '+tok;
      const methodDd=[...card.querySelectorAll('dt')].findIndex(dt=>/method/i.test(dt.textContent||''));
      // force reflow
      void document.documentElement.offsetWidth;
      const vw=document.documentElement.clientWidth;
      const docOver=Math.max(0,document.documentElement.scrollWidth-document.documentElement.clientWidth);
      const bad=[];
      const hasScroll=(el)=>{let p=el.parentElement;while(p&&p!==document.body){const cs=getComputedStyle(p);if((cs.overflowX==='auto'||cs.overflowX==='scroll')&&p.scrollWidth>p.clientWidth+1) return true;p=p.parentElement;}return false;};
      for(const el of card.querySelectorAll('*')){const r=el.getBoundingClientRect();if(r.width===0||r.height===0)continue;const cs=getComputedStyle(el);if(cs.position==='fixed')continue;const ro=Math.round(r.right)-vw;const so=el.scrollWidth-el.clientWidth;if(ro>1&&!hasScroll(el)){bad.push({tag:el.tagName,cls:(el.className||'').slice(0,70),right:Math.round(r.right),vw,ro});}else if(so>1&&cs.overflowX==='visible'&&!hasScroll(el)){bad.push({tag:el.tagName,cls:(el.className||'').slice(0,70),so});}if(bad.length>=8)break;}
      // also check card itself
      return {docOver,bad, cardRight:Math.round(card.getBoundingClientRect().right), vw,
        receiptCS: receipt?{ws:getComputedStyle(receipt).whiteSpace,overflow:receipt.scrollWidth-receipt.clientWidth}:null,
        bmrCS: bmr?{ws:getComputedStyle(bmr.parentElement||bmr).whiteSpace}:null};
    }, longCustomer);
    console.log(JSON.stringify({w, listLong:listOver1}));
    await page.goto(BASE+'/financial/payments'); // reset

    // DETAIL long-content
    const href=await page.locator('main ul.lg\\:hidden a[href^="/financial/payments/"]').first().getAttribute('href');
    await page.goto(BASE+href);
    await page.locator('main h1').waitFor({timeout:15000});
    const detLong = await page.evaluate((tok)=>{
      // inject long notes + receipt + customer
      const dls=[...document.querySelectorAll('main dl > div')];
      for(const row of dls){const dt=row.querySelector('dt');const dd=row.querySelector('dd');if(!dd||!dt)continue;const label=dt.textContent.trim();
        if(['Receipt','Customer','Notes','Bank','Transaction reference','Provider','Cheque number'].includes(label)){ dd.textContent=tok; }}
      // also subtitle h1 + subtitle p
      const h1=document.querySelector('main h1'); if(h1) h1.textContent=tok;
      void document.documentElement.offsetWidth;
      const vw=document.documentElement.clientWidth;
      const docOver=Math.max(0,document.documentElement.scrollWidth-document.documentElement.clientWidth);
      const bad=[];
      const hasScroll=(el)=>{let p=el.parentElement;while(p&&p!==document.body){const cs=getComputedStyle(p);if((cs.overflowX==='auto'||cs.overflowX==='scroll')&&p.scrollWidth>p.clientWidth+1) return true;p=p.parentElement;}return false;};
      for(const el of document.querySelectorAll('main *')){const r=el.getBoundingClientRect();if(r.width===0||r.height===0)continue;const cs=getComputedStyle(el);if(cs.position==='fixed')continue;const ro=Math.round(r.right)-vw;const so=el.scrollWidth-el.clientWidth;if(ro>1&&!hasScroll(el)){bad.push({tag:el.tagName,cls:(el.className||'').slice(0,70),right:Math.round(r.right),ro});}else if(so>1&&cs.overflowX==='visible'&&!hasScroll(el)){bad.push({tag:el.tagName,cls:(el.className||'').slice(0,70),so});}if(bad.length>=10)break;}
      // dd details
      const dds=[...document.querySelectorAll('main dl > div dd')].map(dd=>({text:(dd.textContent||'').slice(0,20),so:dd.scrollWidth-dd.clientWidth,ws:getComputedStyle(dd).whiteSpace,overflowX:getComputedStyle(dd).overflowX,cls:(dd.className||'').slice(0,50)}));
      return {docOver,bad,dds,vw};
    }, long80);
    console.log(JSON.stringify({w, detailLong:detLong}));
    // DIALOG containment: open Cancel dialog via admin? This detail is staff view - may not have cancel (FINALIZED?). Find an ACTIVE payment with cancel.
    // Try to find cancel button; if not present, note.
    const hasCancel = await page.getByRole('button',{name:'Cancel payment'}).count();
    const hasBounce = await page.getByRole('button',{name:'Bounce cheque'}).count();
    console.log(JSON.stringify({w, hasCancel, hasBounce}));
    // Try receipt dialog (Generate Receipt) - staff can open
    try{
      const gen=page.getByRole('button',{name:'Generate Receipt'});
      if(await gen.count()>0){
        await gen.first().click();
        const dlg=page.locator('[role="dialog"]:has(h3:text("Generate Payment Receipt"))');
        await dlg.waitFor({timeout:5000});
        await page.waitForTimeout(350);
        const g=await dlg.locator('.sheet-panel').first().boundingBox();
        const docOver2=await page.evaluate(()=>Math.max(0,document.documentElement.scrollWidth-document.documentElement.clientWidth));
        console.log(JSON.stringify({w, receiptDlg:{box:g, docOver:docOver2, vw:w}}));
        // footer buttons reachable?
        const cancelBtn=dlg.getByRole('button',{name:'Cancel'});
        const genBtn=dlg.getByRole('button',{name:/Generate/});
        const cb=await cancelBtn.first().boundingBox().catch(()=>null);
        const gb=await genBtn.first().boundingBox().catch(()=>null);
        console.log(JSON.stringify({w, receiptFooter:{cancel:cb?{w:Math.round(cb.width),h:Math.round(cb.height)}:null, gen:gb?{w:Math.round(gb.width),h:Math.round(gb.height)}:null}}));
        await page.keyboard.press('Escape');
        await page.waitForTimeout(300);
        console.log(JSON.stringify({w, receiptEsc: await dlg.count()}));
      }
    }catch(e){ console.log(JSON.stringify({w, receiptErr:String(e).slice(0,300)})); }

    // RECORD picker + wizard allocation whitespace check (without BMR, check picker form)
    await page.goto(BASE+'/financial/payments/new');
    await page.locator('main h1').waitFor({timeout:15000});
    const recGeo = await page.evaluate(()=>{
      const vw=document.documentElement.clientWidth;
      const docOver=Math.max(0,document.documentElement.scrollWidth-document.documentElement.clientWidth);
      const form=document.querySelector('main form');
      const fr=form?form.getBoundingClientRect():null;
      const input=document.querySelector('main form input');
      const ir=input?input.getBoundingClientRect():null;
      const btn=document.querySelector('main form button[type="submit"]');
      const br=btn?btn.getBoundingClientRect():null;
      return {docOver, formRight:fr?Math.round(fr.right):null, inputW:ir?Math.round(ir.width):null, btnBox:br?{w:Math.round(br.width),h:Math.round(br.height)}:null, vw};
    });
    console.log(JSON.stringify({w, recPicker:recGeo}));
    // Try to load wizard via known BMR: search for BMR via picker? Use first payment's bmr? Go back to list, get bmr href?
    await ctx.close();
    break; // only first w for quick? Actually loop both but break after? Remove break to test both.
  }
  await browser.close();
}
run();
