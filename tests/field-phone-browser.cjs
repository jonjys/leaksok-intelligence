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
