const assert=require('node:assert/strict');
const fs=require('node:fs');
const {chromium}=require('playwright');
const kit=require('./browser-kit.cjs');
const {buildDailyExports,toCsv}=require('./fixtures/synthetic-exports');
// Arbetslistan som egen lista: bara de mätare du lagt där, i listan och på kartan.
(async()=>{
  const server=await kit.startServer(4191),browser=await chromium.launch();
  try {
    for(const viewport of [{width:1440,height:1000},{width:390,height:844}]){
      const page=await browser.newPage({viewport}),errors=[];
      page.on('pageerror',e=>errors.push(e.message));await kit.routeExternal(page);
      await page.goto('http://127.0.0.1:4191/');await kit.unlock(page,'Arbetslista');
      await kit.importFiles(page,buildDailyExports({meters:300,days:20}).map(f=>({name:f.name,text:toCsv(f.rows)})));
      await page.waitForFunction(()=>state.meters.length===300);
      // Tre mätare från Alla mätare, plus en dold kategori som annars filtreras bort.
      const picked=await page.evaluate(()=>{
        const hiddenCat=state.meters.find(m=>state.excluded.has(m.category));
        const ids=state.meters.filter(m=>!state.excluded.has(m.category)).slice(5,8).map(m=>m.id);
        if(hiddenCat)ids.push(hiddenCat.id);
        LeakApp.addToWorklist(ids);return ids;
      });
      if(viewport.width>760) await page.locator('#openWorklist').click();
      else { await page.locator('#fieldNav [data-tab="more"]').click(); await page.locator('#fieldMore [data-more="worklist"]').click(); }
      await page.locator('#worklistDialog [data-act="map"]').click();
      await page.waitForFunction(()=>state.list==='worklist'&&state.view==='map');
      assert.equal(await page.locator('#worklistDialog').evaluate(d=>d.open),false);
      if(viewport.width<=760){
        // Telefonen: fliken följer med till Karta och kartan syns, inte Idag.
        assert.equal(await page.evaluate(()=>LeakField.tab),'map');
        assert.equal(await page.locator('#today').isVisible(),false);
        assert.ok((await page.locator('#map').boundingBox())?.height>200,'Kartan syns på telefonen');
      }
      const rows=await page.locator('#rows tr.row').evaluateAll(trs=>trs.map(tr=>tr.dataset.id));
      assert.deepEqual([...rows].sort(),[...picked].sort(),'Listan visar exakt arbetslistan');
      assert.match(await page.locator('#focusTitle').textContent(),/Karta · Arbetslista/);
      if(viewport.width>760){
        assert.match(await page.locator('#rail [data-list="worklist"]').textContent(),new RegExp(`Arbetslista\\s*${picked.length}`));
      } else {
        assert.equal(await page.locator('#listSelect').inputValue(),'worklist');
      }
      // Tas en mätare bort ur arbetslistan försvinner den från listan direkt.
      await page.evaluate(id=>{state.tripList=state.tripList.filter(e=>e.id!==id);LeakApp.render();},picked[0]);
      assert.equal(await page.locator('#rows tr.row').count(),picked.length-1);
      if(viewport.width>760){
        page.on('dialog',d=>d.accept());
        const pins=()=>page.evaluate(()=>[...document.querySelectorAll('#map .map-pin')].map(p=>p.dataset.meterId).filter(Boolean));
        // Dokumenterat flöde: markera, Lägg i arbetslista, Visa på karta. Ta bort
        // tar då mätaren från kartan, även när den fortfarande var markerad.
        await page.locator('#openWorklist').click();
        await page.locator('#worklistDialog [data-act="clear"]').click();
        await page.locator('#worklistDialog [data-act="close"]').click();
        await page.evaluate(()=>LeakApp.setList('suspect',null,'list'));
        const marked=await page.$$eval('#rows tr.row',t=>t.slice(0,3).map(r=>r.dataset.id));
        for(const id of marked){await page.evaluate(()=>LeakApp.setList('suspect',null,'list'));await page.locator(`#rows tr.row[data-id="${id}"] [data-mark]`).check();}
        await kit.selectionAction(page,'worklist');
        await page.locator('#openWorklist').click();
        await page.locator('#worklistDialog [data-act="map"]').click();
        await page.waitForFunction(ids=>ids.every(id=>document.querySelector(`#map .map-pin[data-meter-id="${id}"]`)),marked);
        await page.locator('#openWorklist').click();
        await page.locator(`#worklistDialog tr[data-id="${marked[0]}"] [data-remove]`).click();
        await page.locator('#worklistDialog [data-act="close"]').click();
        await page.waitForFunction(id=>!document.querySelector(`#map .map-pin[data-meter-id="${id}"]`),marked[0],{timeout:5000}).catch(()=>{});
        assert.equal(await page.evaluate(id=>state.marked.has(id),marked[0]),false,'Borttagen mätare är inte längre markerad');
        assert.ok(!(await pins()).includes(marked[0]),'Borttagen mätare försvinner från kartan');
        assert.ok((await pins()).includes(marked[1]),'Övriga mätare i arbetslistan finns kvar på kartan');
        // Ta bort valda och Töm listan släpper också markeringen och fokus.
        await page.locator('#openWorklist').click();
        await page.locator(`#worklistDialog tr[data-id="${marked[1]}"] [data-pick]`).check();
        await page.locator('#worklistDialog [data-act="remove"]').click();
        assert.equal(await page.evaluate(id=>state.marked.has(id),marked[1]),false);
        await page.locator('#worklistDialog [data-act="clear"]').click();
        await page.locator('#worklistDialog [data-act="close"]').click();
        assert.equal(await page.evaluate(()=>state.marked.size),0,'Töm listan släpper markeringarna');
        assert.equal(await page.evaluate(()=>state.focusId),'');

        // En kommentar sparad i Stor graf eller i arbetslistan skrivs inte över av
        // en utfälld rad som visar en äldre kommentar.
        await page.evaluate(()=>LeakApp.setList('all',null,'list'));
        const id=await page.locator('#rows tr.row').first().getAttribute('data-id');
        await page.locator(`#rows tr.row[data-id="${id}"] [data-act="expand"]`).click();
        const rowComment=page.locator(`#rows tr[data-detail="${id}"] [data-comment]`);
        await rowComment.fill('A');await rowComment.blur();
        await page.locator(`#rows tr[data-detail="${id}"] [data-act="chart"]`).click();
        await page.locator('#chartDialogDetail [data-comment]').fill('B från dialogen');
        await page.locator('#chartDialogDetail [data-comment]').blur();
        await page.locator('#chartDialog [data-close]').first().click();
        assert.equal(await rowComment.inputValue(),'B från dialogen','Raden visar kommentaren från Stor graf');
        await rowComment.fill(`${await rowComment.inputValue()} + tillägg`);await rowComment.blur();
        assert.equal(await page.evaluate(id=>state.labels[id].comment,id),'B från dialogen + tillägg');
        await page.evaluate(id=>LeakApp.addToWorklist([id]),id);
        await page.locator('#openWorklist').click();
        await page.locator(`#worklistDialog tr[data-id="${id}"] [data-comment]`).fill('C från arbetslistan');
        await page.locator(`#worklistDialog tr[data-id="${id}"] [data-comment]`).blur();
        await page.locator('#worklistDialog [data-act="close"]').click();
        assert.equal(await rowComment.inputValue(),'C från arbetslistan','Raden visar kommentaren från arbetslistan');
        assert.equal(await page.evaluate(id=>state.labels[id].comment,id),'C från arbetslistan');
      }
      fs.mkdirSync('test-results',{recursive:true});
      await page.screenshot({path:`test-results/worklist-map-${viewport.width}.png`});
      assert.deepEqual(errors,[]);
      await page.close();
    }
    console.log('Worklist map PASS: Visa på karta, own list in rail and mobile select, includes filtered categories, live removal.');
  } finally {await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
