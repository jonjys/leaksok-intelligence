const assert=require('node:assert/strict');
const fs=require('node:fs');
const {chromium}=require('playwright');
const kit=require('./browser-kit.cjs');
const {toCsv}=require('./fixtures/synthetic-exports');
const Evidence=require('../server/ai-evidence');
// Samlad områdessignal i appen: en påhittad gata med en punktkälla vid nr 10–11,
// en enskild källa på en annan gata och en jämn driftändring. Bara syntetiska data.
const HEADER=["Serienummer","Adress","Område","Senaste avläsning","Senaste värde","Genomsnittsvärde","Maxvärde","Infokod","Aktiva händelser","Stängda händelser"];
function exportsFor(days=40){
  const end=new Date('2026-11-26T06:30:00'),files=[];
  let seed=7;const rnd=()=>{seed=(seed*1103515245+12345)&0x7fffffff;return seed/0x7fffffff;};
  const meters=[];
  for(let n=1;n<=24;n++)meters.push({serial:String(70000000+n),address:`PÅHITTAD GATA ${n} TUMBA 14730`,level:8+((n*7)%9),effect:(d)=>d>=days-8?Math.max(0,6-Math.abs(n-10.5)*0.9):0});
  for(let n=1;n<=24;n++)meters.push({serial:String(71000000+n),address:`TYSTA VÄGEN ${n} TUMBA 14730`,level:10+((n*5)%7),effect:(d)=>n===7&&d>=days-7?12:0});
  for(let n=1;n<=40;n++)meters.push({serial:String(72000000+n),address:`LUGNA ALLÉN ${n} TULLINGE 14640`,level:9+((n*3)%8),effect:()=>0});
  const noise=meters.map(()=>Array.from({length:days},()=>Math.round((rnd()-.5)*2*0.7*10)/10));
  for(let d=0;d<days;d++){
    const at=new Date(end.getTime()-(days-1-d)*864e5),rows=[HEADER];
    const stamp=`${at.getFullYear()}-${String(at.getMonth()+1).padStart(2,'0')}-${String(at.getDate()).padStart(2,'0')}`;
    meters.forEach((m,i)=>rows.push([m.serial,m.address,'',`${stamp} 04:00`,Math.max(0,Math.round((m.level+m.effect(d)+noise[i][d])*10)/10),m.level,m.level+3,'','','']));
    files.push({name:`Filtrerade mätare ${stamp} 06-30.csv`,text:toCsv(rows)});
  }
  return files;
}
(async()=>{
  const server=await kit.startServer(4193),browser=await chromium.launch();
  try{
    for(const viewport of [{width:1440,height:1000},{width:390,height:844}]){
      const page=await browser.newPage({viewport}),errors=[];
      page.on('pageerror',e=>errors.push(e.message));await kit.routeExternal(page);
      await page.goto('http://127.0.0.1:4193/');await kit.unlock(page,'Omrade');
      await kit.importFiles(page,exportsFor());
      await page.waitForFunction(()=>state.meters.length===88);
      const p=await page.evaluate(()=>state.pooledSignals.findings.map(f=>({id:f.id,type:f.type,peak:f.peak.address,ids:f.ids.length,summary:f.summary})));
      const main=p.find(f=>f.type==='main_line'||f.type==='shared_source');
      assert.ok(main&&/PÅHITTAD GATA (8|9|10|11|12|13) /.test(main.peak),JSON.stringify(p));
      const single=p.find(f=>f.type==='single_source');
      assert.ok(single&&/TYSTA VÄGEN 7 /.test(single.peak),JSON.stringify(p));
      assert.ok(!p.some(f=>/LUGNA ALLÉN/.test(f.peak)),'Ingen signal där inget hänt');
      assert.equal(await page.evaluate(()=>state.byId.get('71000007').pooledSignal.type),'single_source');
      if(viewport.width>760){
        // Dagens AI-plan får gruppens topp och den enskilda källan, med skala men utan adresser.
        const packet=await page.evaluate(()=>{const plan=LeakReviewPlan.shortlist(state.meters);return LeakAI.packet(plan.meters,{histories:state.prepared.histories,latestExport:state.latestExport},plan);});
        const pooled=packet.cases.filter(c=>c.pooled).map(c=>c.pooled);
        assert.ok(pooled.some(x=>['main_line','shared_source'].includes(x.type)&&x.role==='peak'),JSON.stringify(pooled));
        assert.ok(pooled.some(x=>x.type==='single_source'&&x.role==='peak'),JSON.stringify(pooled));
        assert.doesNotMatch(JSON.stringify(packet),/PÅHITTAD|TYSTA VÄGEN|7000|7100/);
        const built=Evidence.build(packet);
        assert.ok(built.cases.some(c=>c.evidence.some(e=>e.title==='Gemensam ökning'&&/servis \(SV\)/.test(e.detail))));
      }
      if(viewport.width>760){
        assert.equal(await page.locator('#brief .area-signals').count(),1,'En panel för gemensamma ökningar och områdeskollen');
        await page.locator('#brief .area-signals > summary').click();
        assert.match(await page.locator('#brief .area-signals > summary').textContent(),/Gemensamma ökningar · \d+ · 1 enskilda \(SV\?\)/);
        await page.locator(`.pooled-signals [data-pooled="${main.id}"]`).click();
      }else{
        await page.waitForSelector(`.today-card.pooled [data-pooled="${main.id}"]`);
        await page.locator(`.today-card.pooled [data-pooled="${main.id}"]`).click();
        await page.waitForFunction(()=>LeakField.tab==='map');
      }
      await page.waitForFunction(n=>state.marked.size>=n&&state.view==='map',main.ids);
      fs.mkdirSync('test-results',{recursive:true});
      await page.screenshot({path:`test-results/pooled-${viewport.width}.png`});
      assert.deepEqual(errors,[]);
      await page.close();
    }
    console.log('Pooled PASS: main line on a made-up street, single source with quiet neighbours, nothing on a quiet street, desktop panel and phone card mark the group on the map.');
  }finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
