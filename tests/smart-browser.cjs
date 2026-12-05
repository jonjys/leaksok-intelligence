const assert=require('node:assert/strict');
const fs=require('node:fs');
const {chromium}=require('playwright');
const kit=require('./browser-kit.cjs');
const {toCsv}=require('./fixtures/synthetic-exports');
const Evidence=require('../server/ai-evidence');
// Smart koll i appen med påhittade gator: smygande ökning, förhöjd igen,
// växer, föll tillbaka (lagad?), slutat skicka, mätarbyte, hela gatan samma dag,
// ny Kamstrup-rang. Bara syntetiska data.
const HEADER=["Serienummer","Adress","Område","Senaste avläsning","Senaste värde","Genomsnittsvärde","Maxvärde","Infokod","Aktiva händelser","Stängda händelser","Mätare av intresse"];
const DAYS=220;
function exportsFor(){
  const end=new Date();end.setHours(6,30,0,0);
  const w=d=>[0,0.4,-0.3,0.2,-0.4,0.3,0][d%7];
  const age=d=>DAYS-1-d;
  const meters=[
    {serial:'73000001',address:'SMYGVÄGEN 4 TUMBA 14730',v:d=>8+9*d/(DAYS-1)+w(d)},
    {serial:'73000002',address:'ÅTERVÄGEN 2 TUMBA 14730',v:d=>(age(d)>=70&&age(d)<78)||age(d)<6?24+w(d):8+w(d)},
    {serial:'73000003',address:'VÄXVÄGEN 1 TUMBA 14730',v:d=>age(d)===0?46:age(d)<20?30+w(d):8+w(d)},
    {serial:'73000004',address:'TYSTVÄGEN 1 TUMBA 14730',v:d=>age(d)<3?8+w(d):age(d)<30?40+w(d):8+w(d)},
    {serial:'73000005',address:'TAPPVÄGEN 1 TUMBA 14730',v:d=>age(d)<4?null:60+w(d)},
    {serial:'73000006',address:'BYTESVÄGEN 3 TUMBA 14730',v:d=>age(d)>=20?9+w(d):null},
    {serial:'73000007',address:'BYTESVÄGEN 3 TUMBA 14730',v:d=>age(d)<=18?30+w(d):null},
    {serial:'73000008',address:'RANGVÄGEN 1 TUMBA 14730',v:d=>60+w(d),rank:d=>age(d)===0?2:''},
    ...[1,3,5,7].map(n=>({serial:String(73000010+n),address:`GRÄVGATAN ${n} TUMBA 14730`,v:d=>age(d)===5?30:8+w(d)})),
    ...Array.from({length:30},(_,i)=>({serial:String(73000100+i),address:`LUGNA ALLÉN ${i+1} TULLINGE 14640`,v:d=>9+((i*3)%7)+w(d)})),
  ];
  const files=[];
  for(let d=0;d<DAYS;d++){
    const at=new Date(end.getTime()-age(d)*864e5),rows=[HEADER];
    const stamp=`${at.getFullYear()}-${String(at.getMonth()+1).padStart(2,'0')}-${String(at.getDate()).padStart(2,'0')}`;
    for(const m of meters){const v=m.v(d);if(v==null)continue;rows.push([m.serial,m.address,'',`${stamp} 04:00`,Math.round(v*10)/10,10,12,'','','',m.rank?m.rank(d):'']);}
    files.push({name:`Filtrerade mätare ${stamp} 06-30.csv`,text:toCsv(rows)});
  }
  return files;
}
(async()=>{
  const server=await kit.startServer(4194),browser=await chromium.launch();
  const out=process.env.SMART_SHOTS||'test-results';fs.mkdirSync(out,{recursive:true});
  try{
    // Telefon: Sedan igår och Smart koll på Idag.
    const page=await browser.newPage({viewport:{width:390,height:844},deviceScaleFactor:Number(process.env.DSF||1)}),errors=[];
    page.on('pageerror',e=>errors.push(e.message));await kit.routeExternal(page);
    await page.goto('http://127.0.0.1:4194/');await kit.unlock(page,'Smart');
    await kit.importFiles(page,exportsFor());
    await page.waitForFunction(()=>state.meters.length===42&&document.querySelector('.today-digest'),null,{timeout:180000});
    const codes=await page.evaluate(()=>Object.fromEntries(state.meters.filter(m=>m.insights.length).map(m=>[m.id,m.insights.map(i=>i.code)])));
    const has=(id,code)=>assert.ok((codes[id]||[]).includes(code),`${id} ${code}: ${JSON.stringify(codes[id])}`);
    has('73000001','creeping');has('73000002','recurring');has('73000003','growing');has('73000004','quieted');
    has('73000005','stopped');has('73000007','meter_swap');has('73000006','meter_replaced');has('73000008','new_kamstrup');
    for(const n of [1,3,5,7])has(String(73000010+n),'street_burst');
    assert.ok(!Object.keys(codes).some(id=>id>='73000100'&&codes[id].some(c=>!['we_first'].includes(c))),'Lugna allén får inga fynd');
    // Siffrorna i Sedan igår är listornas egna antal.
    for(const [target,label] of [['growing','Växer'],['quieted','Föll tillbaka'],['stopped','Slutat skicka']]){
      const tile=page.locator(`.today-digest [data-target="${target}"]`);
      const n=await page.evaluate(t=>state.meters.filter(m=>LeakApp.inList(m,t)).length,target);
      assert.ok(n>=1,`${label} ska ha minst en`);
      assert.equal(await tile.locator('b').textContent(),String(n));
      assert.match(await tile.textContent(),new RegExp(label));
    }
    assert.ok(await page.locator('.smart-card[data-smart="slow"]').count()===1,'Smygande & återkommande visas');
    assert.match(await page.locator('.smart-card[data-smart="slow"]').textContent(),/SMYGVÄGEN 4|ÅTERVÄGEN 2/);
    assert.match(await page.locator('.smart-card[data-smart="kamstrup"]').textContent(),/RANGVÄGEN 1/);
    await page.screenshot({path:`${out}/smart-idag.png`});
    await page.locator('.smart-card[data-smart="slow"]').scrollIntoViewIfNeeded();
    await page.evaluate(()=>window.scrollBy(0,-120));
    await page.screenshot({path:`${out}/smart-idag-koll.png`});
    // Tryck på Växer: listan öppnas med samma antal.
    await page.locator('.today-digest [data-target="growing"]').click();
    await page.waitForFunction(()=>LeakField.tab==='list'&&state.list==='growing');
    assert.equal(await page.locator('#rows tr.row').count(),await page.evaluate(()=>state.visible.length));
    assert.match(await page.locator('#rows tr.row').first().textContent(),/Växer/);
    await page.screenshot({path:`${out}/smart-lista.png`});
    // Dagens AI-paket: Sedan igår som antal och ja/nej-flaggor, inga adresser.
    const packet=await page.evaluate(()=>{const plan=LeakReviewPlan.shortlist(state.meters);return LeakAI.packet(plan.meters,{histories:state.prepared.histories,latestExport:state.latestExport,insights:state.insights},plan);});
    assert.ok(packet.today&&packet.today.growing>=1&&packet.today.quieted>=1,JSON.stringify(packet.today));
    assert.doesNotMatch(JSON.stringify(packet),/VÄGEN|GATAN|ALLÉN|7300/);
    const built=Evidence.build(packet);
    assert.ok(built.cases.some(c=>c.evidence.some(e=>e.title.startsWith('Smart koll'))),'Smart koll-belägg i AI-underlaget');
    // Dator: taggar i listan och Smart koll-listor.
    await page.setViewportSize({width:1440,height:900});
    const desk=page,deskErrors=errors;
    await desk.waitForFunction(()=>!document.body.classList.contains('field-mode'));
    await desk.evaluate(()=>LeakApp.setList('all',null,'list'));
    await desk.locator('#brief .area-signals > summary').click();
    assert.match(await desk.locator('#brief .area-signals > summary').textContent(),/Smart koll · \d+/);
    assert.ok(await desk.locator('#brief .smart-chip[data-list="slow"]').isVisible(),'Smart koll-knappar i panelen');
    await desk.screenshot({path:`${out}/smart-dator-panel.png`});
    await desk.locator('#brief .smart-chip[data-list="slow"]').click();
    await desk.waitForFunction(()=>state.list==='slow'&&document.querySelector('#rows tr.row'));
    assert.match(await desk.locator('#rows').textContent(),/Smygande/);
    assert.match(await desk.locator('#brief').textContent(),/Sedan igår/);
    await desk.screenshot({path:`${out}/smart-dator.png`});
    assert.deepEqual(deskErrors,[]);
    console.log('Smart PASS: creeping, again, growing, fell back, stopped, meter swap, whole street, new Kamstrup rank; tiles match lists; AI packet carries counts and flags without addresses; desktop tags.');
  }finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
