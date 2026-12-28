const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const kit=require('./browser-kit.cjs');
const {buildDailyExports,toCsv}=require('./fixtures/synthetic-exports');
// Telefonens fältläge med finger: toast och radmeny ovanför bottenmenyn,
// beslut i grafdialogen, Mer i liggande läge, bockrutor i Lista, Välj ruta med
// fingret och stora tryckytor. Varje del kontrollerar också att datorn beter
// sig som förut.
const PORT=4194,URL=`http://127.0.0.1:${PORT}/`;
const files=buildDailyExports({meters:600,days:30}).map(f=>({name:f.name,text:toCsv(f.rows)}));
const phone={viewport:{width:390,height:844},hasTouch:true,isMobile:true};
const desktop={viewport:{width:1280,height:900}};

// Vad som ligger överst i elementets mitt: 'self' eller vad som täcker det.
const hit=(page,selector)=>page.evaluate(sel=>{
  const el=document.querySelector(sel);if(!el)return 'missing';
  const r=el.getBoundingClientRect();if(!r.width||!r.height)return 'hidden';
  const x=r.left+r.width/2,y=r.top+r.height/2;
  if(x<0||y<0||x>innerWidth||y>innerHeight)return `offscreen (${Math.round(x)},${Math.round(y)})`;
  const top=document.elementFromPoint(x,y);
  if(top===el||el.contains(top))return 'self';
  return top?.closest('#fieldNav')?'#fieldNav':top?.closest('dialog')?`#${top.closest('dialog').id}`:top?.id?`#${top.id}`:String(top?.tagName);
},selector);
const navTop=page=>page.evaluate(()=>document.getElementById('fieldNav').getBoundingClientRect().top);
const parentOf=(page,id)=>page.evaluate(id=>document.getElementById(id).parentElement.tagName,id);
// Varje val i menyn: rulla fram det i menyn och kontrollera att det går att träffa.
const menuReachable=(page,limit)=>page.evaluate(limit=>{
  const bad=[];
  for(const b of document.querySelectorAll('#contextMenu button, #contextMenu summary')){
    if(!b.getClientRects().length||b.closest('details:not([open]) > :not(summary)'))continue;
    b.scrollIntoView({block:'nearest'});
    const r=b.getBoundingClientRect(),top=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
    if(r.bottom>limit+.5||r.top<0||!(top===b||b.contains(top)))bad.push(`${b.textContent.trim()} @${Math.round(r.top)}..${Math.round(r.bottom)} under ${top?.closest('#fieldNav')?'#fieldNav':top?.id||top?.tagName}`);
  }
  return bad;
},limit);
// Rulla så att radens ⋯ hamnar strax ovanför bottenmenyn.
const rowNearNav=page=>page.evaluate(()=>{
  const nav=document.getElementById('fieldNav').getBoundingClientRect().top,row=document.querySelectorAll('#rows tr.row')[8];
  scrollBy(0,row.querySelector('[data-act="menu"]').getBoundingClientRect().top-(nav-60));
  return row.dataset.id;
});

async function open(browser,options){
  const context=await browser.newContext({timezoneId:'Europe/Stockholm',...options});
  context.setDefaultTimeout(5000);
  const page=await context.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await kit.routeExternal(page);
  await page.goto(URL);await kit.unlock(page,'Falt');
  await kit.importFiles(page,files);
  await page.waitForFunction(()=>state.meters.length===600&&(!document.body.classList.contains('field-mode')||document.querySelector('.today-card')),null,{timeout:60000});
  return {context,page,errors};
}
async function mapReady(page){
  await page.waitForFunction(()=>window.L&&document.querySelectorAll('#map .leaflet-marker-icon, #map path.leaflet-interactive').length>50,null,{timeout:30000});
}

const sections=[
  ['Ångra och radmenyn ligger ovanför bottenmenyn',async browser=>{
    const {context,page,errors}=await open(browser,phone);
    await page.locator('#fieldNav [data-tab="list"]').tap();
    const id=await page.locator('#rows tr.row').first().getAttribute('data-id');
    await page.locator('#rows tr.row').first().locator('[data-act="menu"]').tap();
    await page.locator('#contextMenu [data-decision="interesting"]').tap();
    await page.waitForSelector('#toast [data-undo]');
    const limit=await navTop(page),undo=await page.locator('#toast [data-undo]').boundingBox();
    assert.ok(undo.y+undo.height<=limit,`Ångra (${Math.round(undo.y)}..${Math.round(undo.y+undo.height)}) ligger ovanför bottenmenyn (${limit})`);
    assert.equal(await hit(page,'#toast [data-undo]'),'self','Ångra täcks inte av bottenmenyn');
    await page.locator('#toast [data-undo]').tap({timeout:3000});
    assert.equal(await page.evaluate(id=>state.labels[id]?.type,id),undefined,'Ångra tog bort beslutet');
    // En rad långt ned: menyn hålls ovanför bottenmenyn, även med Sortera efter öppen.
    const low=await rowNearNav(page);
    await page.locator(`#rows tr.row[data-id="${low}"] [data-act="menu"]`).tap();
    const box=await page.locator('#contextMenu').boundingBox();
    assert.ok(box.y+box.height<=limit+.5,`Menyn (${Math.round(box.y)}..${Math.round(box.y+box.height)}) slutar ovanför bottenmenyn (${limit})`);
    await page.locator('#contextMenu .menu-sort:not(.menu-decisions) summary').tap();
    // Menyn flyttas upp när toggle-händelsen kommer, en bildruta senare.
    await page.waitForFunction(limit=>document.getElementById('contextMenu').getBoundingClientRect().bottom<=limit+.5,limit,{timeout:2000}).catch(()=>{});
    assert.deepEqual(await menuReachable(page,limit),[],'Alla menyval går att nå med Sortera efter öppen');
    await page.locator('#contextMenu .menu-sort:not(.menu-decisions) summary').tap();
    await page.locator('#contextMenu [data-decision="interesting"]').tap();
    assert.equal(await page.evaluate(id=>state.labels[id]?.type,low),'interesting');
    // Med en toast synlig ligger menyn ändå överst.
    await page.waitForSelector('#toast [data-undo]');
    const next=await rowNearNav(page);
    await page.locator(`#rows tr.row[data-id="${next}"] [data-act="menu"]`).tap();
    assert.ok(await page.locator('#toast').isVisible(),'Toasten syns fortfarande');
    assert.deepEqual(await menuReachable(page,limit),[],'Toasten täcker inga menyval');
    assert.deepEqual(errors,[]);
    await context.close();
    // Datorn: toast och meny som förut.
    const pc=await open(browser,desktop);
    assert.deepEqual(await pc.page.evaluate(()=>{const t=getComputedStyle(document.getElementById('toast'));return [t.bottom,t.zIndex];}),['18px','100'],'Toasten ligger där den låg');
    await pc.page.locator('#rows tr.row').first().locator('[data-act="menu"]').click();
    assert.deepEqual(await pc.page.evaluate(()=>{const m=document.getElementById('contextMenu');return [m.style.maxHeight,getComputedStyle(m).zIndex];}),['','90'],'Menyns höjd och lager som förut');
    assert.deepEqual(pc.errors,[]);
    await pc.context.close();
  }],
  ['Ändra beslut och toast i grafdialogen',async browser=>{
    const {context,page,errors}=await open(browser,{...phone,viewport:{width:360,height:740}});
    const id=await page.locator('.today-card[data-meter]').first().getAttribute('data-meter');
    await page.locator('.today-card[data-meter] [data-f="chart"]').first().tap();
    await page.waitForSelector('#chartDialog[open]');
    await page.locator('#chartDialogDetail [data-act="worklist"]').tap();
    assert.match(await page.locator('#toast').textContent(),/lagda i arbetslistan/);
    assert.equal(await hit(page,'#toast'),'self','Bekräftelsen syns ovanför dialogen');
    await page.locator('#chartDialogDetail [data-act="menu"]').tap();
    assert.equal(await hit(page,'#contextMenu [data-decision="interesting"]'),'self','Menyn ligger ovanför den öppna dialogen');
    await page.locator('#contextMenu [data-decision="interesting"]').tap({timeout:3000});
    assert.equal(await page.evaluate(id=>state.labels[id]?.type,id),'interesting','Beslutet sparades från grafdialogen');
    assert.equal(await page.evaluate(()=>document.getElementById('chartDialog').open),true,'Dialogen är kvar');
    await page.waitForSelector('#toast [data-undo]');
    assert.equal(await hit(page,'#toast [data-undo]'),'self','Toasten syns ovanför dialogen');
    await page.locator('#toast [data-undo]').tap({timeout:3000});
    assert.equal(await page.evaluate(id=>state.labels[id]?.type,id),undefined,'Ångra fungerar i dialogen');
    // Konstaterad läcka öppnar formuläret ovanpå grafen; toasten följer med tillbaka.
    await page.locator('#chartDialogDetail [data-act="menu"]').tap();
    await page.locator('#contextMenu [data-decision="leak"]').tap({timeout:3000});
    await page.waitForSelector('#decisionDialog[open]');
    await page.locator('#decisionSave').tap();
    assert.equal(await page.evaluate(id=>state.labels[id]?.type,id),'leak');
    assert.equal(await page.evaluate(()=>document.getElementById('decisionDialog').open),false);
    assert.equal(await hit(page,'#toast [data-undo]'),'self','Toasten syns i grafdialogen när formuläret stängts');
    await page.locator('#chartDialog [data-close]').tap();
    assert.equal(await page.evaluate(()=>document.getElementById('chartDialog').open),false);
    await page.waitForFunction(()=>document.getElementById('toast').parentElement===document.body,null,{timeout:2000}).catch(()=>{});
    assert.deepEqual([await parentOf(page,'toast'),await parentOf(page,'contextMenu'),await page.locator('#contextMenu').isVisible()],['BODY','BODY',false],'Toast och meny tillbaka på sidan när dialogen stängs');
    assert.deepEqual(errors,[]);
    await context.close();
    // Datorn: menyn går att använda i dialogen, Esc stänger först menyn och sedan dialogen.
    const pc=await open(browser,desktop),p=pc.page;
    const other=await p.locator('#rows tr.row').first().getAttribute('data-id');
    await p.evaluate(id=>LeakApp.openChart(id),other);
    await p.waitForSelector('#chartDialog[open]');
    await p.locator('#chartDialogDetail [data-act="menu"]').click();
    assert.equal(await hit(p,'#contextMenu [data-decision="interesting"]'),'self');
    await p.keyboard.press('Escape');
    assert.equal(await p.locator('#contextMenu').isVisible(),false,'Esc stänger menyn');
    assert.equal(await p.evaluate(()=>document.getElementById('chartDialog').open),true,'Esc stänger inte dialogen samtidigt');
    await p.locator('#chartDialogDetail [data-act="menu"]').click();
    await p.locator('#chartDialogTitle').click();
    assert.equal(await p.locator('#contextMenu').isVisible(),false,'Klick utanför stänger menyn');
    await p.locator('#chartDialogDetail [data-act="menu"]').click();
    await p.locator('#contextMenu [data-decision="interesting"]').click({timeout:3000});
    assert.equal(await p.evaluate(id=>state.labels[id]?.type,other),'interesting');
    assert.equal(await hit(p,'#toast [data-undo]'),'self');
    await p.keyboard.press('Escape');
    assert.equal(await p.evaluate(()=>document.getElementById('chartDialog').open),false,'Esc stänger dialogen när menyn är stängd');
    await p.waitForFunction(()=>document.getElementById('toast').parentElement===document.body,null,{timeout:2000}).catch(()=>{});
    assert.equal(await parentOf(p,'toast'),'BODY');
    // Utanför dialoger: menyn öppnas på sidan och Esc stänger den som förut.
    await p.locator('#rows tr.row').first().locator('[data-act="menu"]').click();
    assert.equal(await parentOf(p,'contextMenu'),'BODY');
    await p.keyboard.press('Escape');
    assert.equal(await p.locator('#contextMenu').isVisible(),false);
    assert.deepEqual(pc.errors,[]);
    await pc.context.close();
  }],
  ['Mer går att nå i liggande läge',async browser=>{
    const {context,page,errors}=await open(browser,{viewport:{width:740,height:360},hasTouch:true,isMobile:true});
    assert.equal(await page.evaluate(()=>document.body.classList.contains('field-mode')),true,'740 px bred är fortfarande fältläge');
    // Installera appen syns bara när webbläsaren erbjuder det; visa den här så
    // att även den prövas (flest val i menyn).
    await page.evaluate(()=>document.body.classList.add('can-install'));
    await page.locator('#fieldNav [data-tab="more"]').tap();
    const first=await page.locator('#fieldMore [data-more="import"]').boundingBox();
    assert.ok(first.y>=0,`Importera syns direkt (y=${Math.round(first.y)})`);
    const unreachable=await page.evaluate(()=>[...document.querySelectorAll('#fieldMore button')].filter(b=>{
      b.scrollIntoView({block:'nearest'});
      const r=b.getBoundingClientRect(),top=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
      return r.top<0||r.bottom>innerHeight||!(top===b||b.contains(top));
    }).map(b=>b.dataset.more));
    assert.deepEqual(unreachable,[],'Alla val i Mer går att rulla fram och trycka på');
    assert.equal(await page.locator('#fieldMore [data-more="install"]').count(),1,'Installera appen finns i Mer');
    // Ett tryck ovanför arket stänger det.
    await page.touchscreen.tap(370,10);
    assert.equal(await page.locator('#fieldMore').isVisible(),false,'Ett tryck utanför arket stänger Mer');
    await page.locator('#fieldNav [data-tab="more"]').tap();
    await page.locator('#fieldMore [data-more="worklist"]').tap({timeout:3000});
    await page.waitForSelector('#worklistDialog[open]');
    assert.deepEqual(errors,[]);
    await context.close();
  }],
  ['Bockruta i Lista stannar i Lista',async browser=>{
    const {context,page,errors}=await open(browser,phone);
    await page.locator('#fieldNav [data-tab="list"]').tap();
    const id=await page.locator('#rows tr.row').nth(5).getAttribute('data-id');
    await page.evaluate(id=>{const r=document.querySelector(`#rows tr.row[data-id="${id}"]`).getBoundingClientRect();scrollBy(0,r.top-300);},id);
    const rowTop=()=>page.evaluate(id=>document.querySelector(`#rows tr.row[data-id="${id}"]`).getBoundingClientRect().top,id);
    const y0=await rowTop();
    await page.locator(`#rows tr.row[data-id="${id}"] [data-mark]`).tap();
    await page.waitForTimeout(400);
    assert.deepEqual(await page.evaluate(()=>[LeakField.tab,state.view,state.marked.size]),['list','list',1],'Markeringen byter inte flik');
    assert.ok(Math.abs(await rowTop()-y0)<=2,'Raden ligger kvar på samma ställe på skärmen');
    // Markera sidan i markeringsraden: samma sak.
    await page.locator('#selectionBar .selection-menu summary').tap();
    await page.locator('#selectionBar [data-sel="page"]').tap();
    await page.waitForTimeout(300);
    assert.deepEqual(await page.evaluate(()=>[LeakField.tab,state.view]),['list','list'],'Markera sidan byter inte flik');
    assert.ok(await page.evaluate(()=>state.marked.size)>1);
    // En vald mätare (adressen) öppnar fortfarande Karta.
    await page.locator(`#rows tr.row[data-id="${id}"] .addr`).tap();
    await page.waitForFunction(id=>LeakField.tab==='map'&&state.view==='map'&&state.focusId===id,id);
    assert.deepEqual(errors,[]);
    await context.close();
    // Datorn: en bockruta visar mätaren på kartan som förut.
    const pc=await open(browser,desktop);
    const other=await pc.page.locator('#rows tr.row').nth(3).getAttribute('data-id');
    assert.equal(await pc.page.evaluate(()=>state.view),'list');
    await pc.page.locator(`#rows tr.row[data-id="${other}"] [data-mark]`).check();
    await pc.page.waitForFunction(id=>state.view==='map'&&state.focusId===id,other);
    assert.deepEqual(pc.errors,[]);
    await pc.context.close();
  }],
  ['Välj ruta fungerar med fingret',async browser=>{
    const {context,page,errors}=await open(browser,phone);
    const cdp=await context.newCDPSession(page);
    await page.locator('#fieldNav [data-tab="map"]').tap();
    await mapReady(page);
    const tool=page.locator('[data-map-tool="select"]');
    await tool.tap();
    assert.equal(await tool.getAttribute('aria-pressed'),'true');
    const help=await page.locator('#mapStatus').textContent();
    assert.doesNotMatch(help,/Esc/,'Ingen Esc-hänvisning på telefon');
    assert.match(help,/Välj ruta igen/,'Talar om hur verktyget avbryts');
    const mb=await page.locator('#map').boundingBox();
    const x0=mb.x+110,y0=mb.y+30,x1=mb.x+mb.width-40,y1=mb.y+mb.height-60;
    // Ett finger som drar i lugn takt och stannar innan det lyfts (ingen svepning).
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:x0,y:y0}]});
    for(let i=1;i<=10;i++){await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x0+(x1-x0)*i/10,y:y0+(y1-y0)*i/10}]});await page.waitForTimeout(16);}
    await page.waitForTimeout(150);
    await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    await page.waitForFunction(()=>state.marked.size>0,null,{timeout:3000}).catch(()=>{});
    assert.ok(await page.evaluate(()=>state.marked.size)>0,'En ruta dragen med fingret markerar mätare');
    assert.equal(await tool.getAttribute('aria-pressed'),'false','Verktyget släpps efter rutan');
    // Avbryt utan Esc: tryck på Välj ruta igen.
    await tool.tap();await tool.tap();
    assert.equal(await tool.getAttribute('aria-pressed'),'false');
    assert.equal(await page.locator('#mapStatus').textContent(),'Verktyget avbröts.');
    // Utan aktivt verktyg rullar sidan som förut när fingret drar över kartan.
    assert.notEqual(await page.evaluate(()=>getComputedStyle(document.getElementById('map')).touchAction),'none');
    assert.deepEqual(errors,[]);
    await context.close();
    // Datorn: musen ritar rutan som förut och Esc avbryter.
    const pc=await open(browser,desktop),p=pc.page;
    await p.locator('.view-toggle [data-view="map"]').click();
    await mapReady(p);
    await p.locator('[data-map-tool="select"]').click();
    assert.match(await p.locator('#mapStatus').textContent(),/Esc avbryter/);
    await p.keyboard.press('Escape');
    assert.equal(await p.locator('[data-map-tool="select"]').getAttribute('aria-pressed'),'false');
    // Ett klick på en plupp med Välj ruta aktivt väljer mätaren som förut.
    await p.locator('[data-map-tool="select"]').click();
    const pin=await p.evaluate(()=>{for(const n of document.querySelectorAll('#map path.map-pin[data-meter-id]')){const r=n.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;if(r.width&&document.elementFromPoint(x,y)===n&&n.dataset.meterId!==state.focusId)return {id:n.dataset.meterId,x,y};}});
    await p.mouse.click(pin.x,pin.y);
    await p.waitForFunction(id=>state.focusId===id,pin.id,{timeout:3000});
    await p.waitForTimeout(900);
    if(await p.locator('[data-map-tool="select"]').getAttribute('aria-pressed')!=='true')await p.locator('[data-map-tool="select"]').click();
    const mp=await p.locator('#map').boundingBox();
    await p.mouse.move(mp.x+60,mp.y+40);await p.mouse.down();
    await p.mouse.move(mp.x+mp.width-40,mp.y+mp.height-40,{steps:8});await p.mouse.up();
    await p.waitForFunction(()=>state.marked.size>0,null,{timeout:3000});
    assert.equal(await p.locator('[data-map-tool="select"]').getAttribute('aria-pressed'),'false');
    assert.deepEqual(pc.errors,[]);
    await pc.context.close();
  }],
  ['Fältknapparna är stora nog för fingret',async browser=>{
    const {context,page,errors}=await open(browser,{...phone,viewport:{width:360,height:740}});
    await page.locator('#fieldNav [data-tab="list"]').tap();
    const row=page.locator('#rows tr.row').first();
    for(const [sel,name] of [['[data-act="menu"]','⋯'],['[data-act="expand"]','i']]){
      const b=await row.locator(sel).boundingBox();
      assert.ok(b.width>=44&&b.height>=44,`${name} på raden är ${Math.round(b.width)}x${Math.round(b.height)}`);
    }
    const box=await row.locator('[data-mark]').boundingBox();
    assert.ok(box.width>=24&&box.height>=24,`Bockrutan är ${Math.round(box.width)}x${Math.round(box.height)}`);
    // Hela kolumnen runt bockrutan markerar raden.
    const cell=await row.locator('.c-check').boundingBox();
    assert.ok(cell.width>=40&&cell.height>=44,`Bockrutans tryckyta är ${Math.round(cell.width)}x${Math.round(cell.height)}`);
    await page.touchscreen.tap(cell.x+4,cell.y+cell.height-6);
    await page.waitForTimeout(300);
    assert.deepEqual(await page.evaluate(()=>[state.marked.size,LeakField.tab]),[1,'list'],'Ett tryck i bockrutans kolumn markerar raden');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'Ingen sidledsrullning i Lista');
    await row.locator('[data-act="menu"]').tap();
    const small=await page.evaluate(()=>[...document.querySelectorAll('#contextMenu > button, #contextMenu summary')].filter(b=>b.getClientRects().length&&b.getBoundingClientRect().height<44).map(b=>b.textContent.trim()));
    assert.deepEqual(small,[],'Menyvalen är minst 44 px höga');
    await page.locator('#fieldNav [data-tab="today"]').tap();
    assert.equal(await page.locator('#contextMenu').isVisible(),false,'Ett tryck utanför stänger menyn');
    await page.locator('.today-card[data-meter] [data-f="map"]').first().tap();
    await page.waitForFunction(()=>LeakField.tab==='map'&&state.focusId);
    const low=await page.evaluate(()=>[...document.querySelectorAll('.focus-actions button, .map-tools > button, .map-more > summary')]
      .filter(b=>b.getClientRects().length&&b.getBoundingClientRect().height<44).map(b=>`${b.textContent.trim()}:${Math.round(b.getBoundingClientRect().height)}`));
    assert.deepEqual(low,[],'Kartans knappar är minst 44 px höga');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'Ingen sidledsrullning på Karta');
    assert.deepEqual(errors,[]);
    await context.close();
    // Datorn: knapparna har kvar sin storlek.
    const pc=await open(browser,desktop),first=pc.page.locator('#rows tr.row').first();
    for(const sel of ['[data-act="menu"]','[data-act="expand"]','[data-mark]']){
      const b=await first.locator(sel).boundingBox();
      assert.ok(b.height<32,`${sel} har datorstorlek (${Math.round(b.height)} px)`);
    }
    await pc.page.locator('.view-toggle [data-view="map"]').click();
    await pc.page.locator('#rows tr.row [data-act="focus"]').first().click();
    await pc.page.waitForFunction(()=>state.focusId);
    assert.ok((await pc.page.locator('#focusNavigate').boundingBox()).height<32,'Kartans knappar har datorstorlek');
    assert.deepEqual(pc.errors,[]);
    await pc.context.close();
  }],
];

(async()=>{
  const server=await kit.startServer(PORT),browser=await chromium.launch(),failed=[];
  try{
    for(const [name,run] of sections){
      try{await run(browser);console.log(`ok   ${name}`);}
      catch(e){failed.push(name);console.error(`FAIL ${name}: ${process.env.DEBUG?e.message:e.message.split('\n')[0]}`);}
    }
  }finally{await browser.close();server.close();}
  if(failed.length)throw Error(`${failed.length} av ${sections.length} delar fallerade`);
  console.log(`Field phone PASS: ${sections.map(([name])=>name).join(' · ')}.`);
})().catch(e=>{console.error(e.message);process.exitCode=1;});
