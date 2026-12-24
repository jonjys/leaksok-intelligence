const test=require('node:test');const assert=require('node:assert/strict');
const Evidence=require('../server/ai-evidence');const {createHandler}=require('../api/ai-review');
function fixture(values=Array.from({length:30},(_,i)=>i<25?5:15)){
  return {version:2,mode:'meter',exportDate:'2026-10-31',cases:[{caseId:'m1',readings:values.map((value,i)=>({date:`2026-10-${String(i+1).padStart(2,'0')}`,value})),totalReadingDays:values.length,
    codes:Object.fromEntries(['leak','burst','dry','reverse','tamper','noConsumption','afterMeterText','acousticLeak','acousticOther','acousticUndetermined','follow'].map(k=>[k,false])),minimumFlow:null,
    vendor:{average:5,maximum:15,interestRank:null,exportDate:'2026-10-31'},
    decision:{type:'none',origin:'none',confirmedDate:null,repairedDate:null,resetAfter:null,uncertain:false,lineType:'unknown'},incidents:[],areaGroup:null,
    importQuality:{exportRows:values.length,reexports:0,missingValues:0,undated:0,conflicts:0},interference:{districtHeating:false,largeSubstation:false}}]};
}
function result(input){return {summary:'Kontrollera förändringen.',order:input.cases.map(c=>c.caseId),sharedChecks:[],cases:input.cases.map(c=>({caseId:c.caseId,summary:'Ändrat mönster.',evidenceIds:[c.evidence[0].id],hypotheses:[{explanation:'En hypotes.',support:[c.evidence[0].id],against:[],check:'Jämför efter kontroll.'}],nextChecks:['Kontrollera på plats.'],limitations:['Ingen bekräftelse från brus ensamt.']}))};}
test('Server evidence uses the existing engine, actual coverage and labelled reference windows',()=>{
 const e=Evidence.build(fixture()),c=e.cases[0];assert.ok(c.evidence.some(f=>f.title==='Egen jämförelsenivå'));
 assert.equal(c.evidence.find(e=>e.title==='Periodjämförelser').data[1].n,29);assert.equal(c.evidence.find(e=>e.title==='Aktuell kurva').data.length,30);assert.match(c.evidence[0].detail,/1 dagar saknas/);
 assert.equal(c.evidence.find(e=>e.title==='Månadsmönster').data[0].median,5);assert.equal(c.historyDigest.length,64);
 assert.ok(!c.evidence.some(e=>/exporterats 2 gånger/.test(e.detail)),'Adding latest export metadata must not invent a reexport');
});
test('Sparse annual history cannot become a stable high claim',()=>{
 const f=fixture();f.cases[0].readings=[{date:'2026-01-01',value:384},{date:'2026-07-01',value:385},{date:'2026-10-30',value:394}];f.cases[0].totalReadingDays=3;f.cases[0].vendor.average=null;
 const c=Evidence.build(f).cases[0];assert.equal(c.serverCategory,'sparse_history');assert.equal(c.confidence,'tunt');
 assert.match(c.evidence[0].detail,/301 dagar saknas/);assert.doesNotMatch(c.evidence.find(e=>e.title==='Signal och underlag').detail,/stabilt hög/i);
});
test('Dates, identities, instructions and too many cases are rejected before provider use',()=>{
 for(const mutate of [f=>f.cases[0].address='PRIVATE',f=>f.cases[0].decision.comment='PRIVATE',f=>f.cases[0].codes.prompt='instruction',f=>f.cases[0].readings[1].date=f.cases[0].readings[0].date,f=>f.cases[0].vendor.exportDate='2026-01-01',f=>f.cases[0].areaGroup={key:'PRIVATE',addresses:2,meters:2,basis:'address'},f=>{f.mode='triage';f.cases=Array.from({length:9},(_,i)=>({...f.cases[0],caseId:`m${i+1}`}));}]){const f=fixture();mutate(f);assert.throws(()=>Evidence.build(f));}
});
test('Manual repair, uncertain dates and own before/during/after periods remain explicit',()=>{
 const f=fixture(Array.from({length:30},(_,i)=>i<10?5:i<18?15:5));f.cases[0].decision={type:'repaired',origin:'manual',confirmedDate:'2026-10-11',repairedDate:'2026-10-19',resetAfter:null,uncertain:true,lineType:'SV'};
 f.cases[0].incidents=[{confirmedDate:'2026-10-11',repairedDate:'2026-10-19',uncertain:true,lineType:'SV',origin:'manual'}];
 const c=Evidence.build(f).cases[0],incident=c.evidence.find(e=>e.title==='Registrerat fältfall').data;assert.equal(c.serverCategory,'repaired');assert.equal(incident.before.median,5);assert.equal(incident.during.median,15);assert.equal(incident.after.median,5);assert.equal(incident.uncertain,true);
});
test('Old vendor rank and missing dated flow cannot imply current supplier interest or continuous flow',()=>{
 const f=fixture([5,5,5]);f.cases[0].vendor={average:5,maximum:5,interestRank:1,exportDate:'2026-10-03'};f.cases[0].minimumFlow={valueLph:20,date:null};
 const c=Evidence.build(f).cases[0];assert.match(c.evidence.find(e=>e.title==='Kamstrups rang').detail,/stöd: nej/);assert.match(c.evidence.find(e=>e.title==='Infokoder och flöde').detail,/minimiflöde enligt regelmotorn: nej/);
});
test('Anonymous groups stay hypotheses about shared influence, never pipeline topology',()=>{
 const f=fixture();f.mode='triage';f.cases.push({...structuredClone(f.cases[0]),caseId:'m2'});f.cases.forEach(c=>c.areaGroup={key:'g1',meters:5,addresses:3,basis:'address'});
 const e=Evidence.build(f);assert.equal(e.cases.length,2);assert.match(e.cases[0].evidence.find(e=>e.title==='Gemensam områdessignal').detail,/3 separata adresser.*inte ledningstopologi/);
});

test('Small shared rises reach Claude as bounded numeric evidence without identities',()=>{
 const f=fixture();f.cases[0].areaGroup={key:'g1',meters:3,addresses:3,basis:'address',trend:{medianDelta:6,medianPct:0.75,simultaneousDays:4,support:0.8,risingAddresses:3,nearbyAddresses:5,broad:false}};
 const e=Evidence.build(f).cases[0].evidence.find(x=>x.title==='Samstämmig nivåökning');
 assert.match(e.detail,/\+6.*75 %.*4 gemensamma.*80 %.*3 av 5/);
 assert.match(e.detail,/inte ljudenergi eller läcksannolikhet/);
 for(const change of [t=>t.address='PRIVATE',t=>t.support=2,t=>t.risingAddresses=6,t=>t.medianDelta=Infinity,t=>t.simultaneousDays=-1,t=>t.medianPct='INSTRUCTION']){
   const invalid=structuredClone(f);change(invalid.cases[0].areaGroup.trend);assert.throws(()=>Evidence.build(invalid));
 }
 const trend=f.cases[0].areaGroup.trend;
 trend.street={large:3,priority:true,uncertain:false,otherRising:1,otherTotal:30};
 const built=Evidence.build(f).cases[0].evidence.find(x=>x.title==='Gatukoll');
 assert.match(built.detail,/1 av 30.*huvudledning/);
 for (const change of [{large:4},{otherRising:31},{address:'PRIVAT'},{uncertain:true}]){
   const bad=structuredClone(f);
   Object.assign(bad.cases[0].areaGroup.trend.street,change);
   assert.throws(()=>Evidence.build(bad));
 }
 delete trend.street;
 f.cases[0].areaGroup.trend.broad=true;
 assert.match(Evidence.build(f).cases[0].evidence.find(x=>x.title==='Samstämmig nivåökning').detail,/kontrollera drift och säsong först/);
});
test('Unknown evidence IDs are removed and counted while the rest of a paid plan is kept',()=>{
 const f=fixture();f.mode='triage';f.cases.push({...structuredClone(f.cases[0]),caseId:'m2'});const e=Evidence.build(f);
 const untouched=Evidence.clean(result(e),e);assert.equal(untouched.removedReferences,0);assert.ok(untouched.cases.every(c=>!('untraceable' in c)));
 const r=result(e);r.cases[0].evidenceIds=['m1:e1','made-up','m2:e99'];r.cases[0].hypotheses[0].support=['m2:e99','m1:e2'];r.cases[0].hypotheses[0].against=['m9:e1'];
 const plan=Evidence.clean(r,e);
 assert.deepEqual(plan.cases[0].evidenceIds,['m1:e1']);assert.deepEqual(plan.cases[0].hypotheses[0].support,['m1:e2']);assert.deepEqual(plan.cases[0].hypotheses[0].against,[]);
 assert.equal(plan.removedReferences,4);assert.equal(plan.cases[0].untraceable,undefined);
 assert.equal(plan.cases[0].summary,'Ändrat mönster.');assert.deepEqual(plan.cases[1],untouched.cases[1],'Other cases are untouched');
 assert.deepEqual(plan.order,['m1','m2']);
});
test('A case left without any valid evidence is kept but marked as untraceable',()=>{
 const f=fixture();f.mode='triage';f.cases.push({...structuredClone(f.cases[0]),caseId:'m2'});const e=Evidence.build(f);
 const r=result(e);r.cases[1].evidenceIds=['m2:e99',42];
 const plan=Evidence.clean(r,e);
 assert.equal(plan.cases[1].untraceable,true);assert.deepEqual(plan.cases[1].evidenceIds,[]);assert.equal(plan.removedReferences,2);
 assert.deepEqual(plan.cases[1].nextChecks,['Kontrollera på plats.']);assert.equal(plan.cases[0].untraceable,undefined);
 const empty=result(e);empty.cases[0].evidenceIds=[];assert.equal(Evidence.clean(empty,e).cases[0].untraceable,true);
 const forged=result(e);forged.cases[0].untraceable=true;assert.equal(Evidence.clean(forged,e).cases[0].untraceable,undefined,'Only the server decides the marking');
});
test('Structural faults still reject the whole plan: missing or duplicated cases, wrong order length, malformed lists',()=>{
 const f=fixture();f.mode='triage';f.cases.push({...structuredClone(f.cases[0]),caseId:'m2'});const e=Evidence.build(f);
 for(const [mutate,code] of [[r=>r.order=['m1','m1'],'AI_PLAN_STRUCTURE'],[r=>r.order=['m1'],'AI_PLAN_STRUCTURE'],[r=>r.order=['m1','m2','m1'],'AI_PLAN_STRUCTURE'],
   [r=>r.cases.pop(),'AI_PLAN_STRUCTURE'],[r=>r.cases[1].caseId='m1','AI_CASE_ID'],[r=>r.cases[1].caseId='m7','AI_CASE_ID'],
   [r=>r.cases[0].evidenceIds='m1:e1','AI_CASE_EVIDENCE_LIST'],[r=>delete r.cases[0].evidenceIds,'AI_CASE_EVIDENCE_LIST'],
   [r=>r.cases[0].evidenceIds=Array(61).fill('m1:e1'),'AI_CASE_EVIDENCE_LIST'],
   [r=>r.cases[0].hypotheses[0].support=null,'AI_HYPOTHESIS'],[r=>r.cases[0].hypotheses[0]=null,'AI_HYPOTHESIS'],[r=>r.cases[0].summary='','AI_CASE_SUMMARY']]){
   const r=result(e);mutate(r);assert.throws(()=>Evidence.clean(r,e),{code});
 }
});
test('The endpoint returns a plan with removed references, reports the count and logs counts only',async()=>{
 const code='synthetic-access-code-at-least-24',logs=[],info=console.info;console.info=(...a)=>logs.push(a);
 try{
  const h=createHandler({env:{ANTHROPIC_API_KEY:'not-real',LEAKSOK_AI_ACCESS_CODE:code},fetcher:async(url,opts)=>{
    const input=JSON.parse(JSON.parse(opts.body).messages[0].content),r=result(input);r.cases[0].evidenceIds=['m1:e99'];r.cases[0].hypotheses[0].support=['m1:e1','m3:e1'];
    return {ok:true,json:async()=>({model:'test',stop_reason:'end_turn',content:[{type:'text',text:JSON.stringify(r)}],usage:{input_tokens:100,output_tokens:900,output_tokens_details:{thinking_tokens:400}}})};
  }});
  let status,data;const res={setHeader(){},status(n){status=n;return this},json(v){data=v},end(){}};
  await h({method:'POST',headers:{authorization:`Bearer ${code}`,'content-type':'application/json',host:'example.test'},body:fixture()},res);
  assert.equal(status,200);assert.equal(data.review.removedReferences,2);assert.equal(data.review.cases[0].untraceable,true);assert.deepEqual(data.review.cases[0].hypotheses[0].support,['m1:e1']);
  assert.equal(logs.length,1);assert.equal(logs[0][0],'ai-review-complete');
  assert.deepEqual(Object.keys(logs[0][1]).sort(),['cases','maxTokens','outputTokens','removedReferences','seconds','thinkingTokens','untraceableCases']);
  assert.ok(Object.values(logs[0][1]).every(Number.isInteger),'Only counts are logged, never evidence or readings');
  assert.deepEqual([logs[0][1].removedReferences,logs[0][1].untraceableCases,logs[0][1].thinkingTokens],[2,1,400]);
 }finally{console.info=info;}
});
test('max_tokens leaves room for both thinking and a wordy 24-case answer',()=>{
 const {maxTokens}=require('../api/ai-review'),cases=n=>({length:n});
 assert.equal(maxTokens({version:3,cases:cases(24)}),21000);assert.equal(maxTokens({version:3,cases:cases(5)}),9125);
 assert.equal(maxTokens({version:2,cases:cases(1)}),7000);assert.equal(maxTokens({version:2,cases:cases(8)}),21000);
 // docs/AI-BUDGET.md: a wordy case is at most about 600 tokens; thinking must still fit.
 const wordy=24*600+600;assert.ok(maxTokens({version:3,cases:cases(24)})-wordy>=5000);
 assert.ok(maxTokens({version:3,cases:cases(24)})<21333,'Stay below the non-streaming guidance');
});
test('Selected neighbours have anonymous proximity evidence, while invalid pair identities cannot pass',()=>{
 const f=fixture();f.mode='triage';f.cases.push({...structuredClone(f.cases[0]),caseId:'m2'});f.relations=[{a:'m1',b:'m2',distanceMeters:35,independentAddress:true}];
 const e=Evidence.build(f);assert.match(e.cases[0].evidence.find(x=>x.title==='Närhet inom urvalet').detail,/m2.*35 m.*oberoende adress ja.*inte gemensam huvudledning/);
 f.relations.push({...f.relations[0]});assert.throws(()=>Evidence.build(f));f.relations=[{a:'m1',b:'not-selected',distanceMeters:35,independentAddress:true}];assert.throws(()=>Evidence.build(f));
});
test('Changing old data invalidates the audit fingerprint even outside the recent curve',()=>{
 const f=fixture(),a=Evidence.build(f).cases[0].historyDigest;f.cases[0].readings[0].value=6;assert.notEqual(Evidence.build(f).cases[0].historyDigest,a);
});
test('The v2 endpoint forwards computed evidence, validates references and caches',async()=>{
 const code='synthetic-access-code-at-least-24';let calls=0,modelInput;
 const h=createHandler({env:{ANTHROPIC_API_KEY:'not-real',LEAKSOK_AI_ACCESS_CODE:code},fetcher:async(url,opts)=>{
   calls++;const sent=JSON.parse(opts.body);assert.equal(sent.max_tokens,7000);assert.equal(sent.output_config.effort,'medium');modelInput=JSON.parse(sent.messages[0].content);
   return {ok:true,json:async()=>({model:'test',stop_reason:'end_turn',content:[{type:'text',text:JSON.stringify(result(modelInput))}],usage:{input_tokens:100,output_tokens:100}})};
 }});
 const run=async()=>{let status,data;const res={setHeader(){},status(n){status=n;return this},json(v){data=v},end(){}};await h({method:'POST',headers:{authorization:`Bearer ${code}`,'content-type':'application/json',host:'example.test'},body:fixture()},res);return {status,data}};
 const a=await run(),b=await run();assert.equal(a.status,200);assert.equal(calls,1);assert.equal(b.data.cached,true);assert.equal(a.data.promptVersion,'field-plan-2.0');assert.ok(modelInput.cases[0].evidence);assert.equal(modelInput.cases[0].readings,undefined);
});
test('Two years at 8 followed by 14 yields a +75% own-reference change and a prior-year comparison',()=>{
 const f=fixture(),start=Date.parse('2024-11-01'),end=Date.parse('2026-11-03');f.exportDate='2026-11-03';
 const readings=[];for(let at=start;at<=end;at+=86400000)readings.push({date:new Date(at).toISOString().slice(0,10),value:at>=Date.parse('2026-10-29')?14:8});
 Object.assign(f.cases[0],{readings,totalReadingDays:readings.length});f.cases[0].vendor={average:8,maximum:14,interestRank:null,exportDate:f.exportDate};
 const c=Evidence.build(f).cases[0];assert.equal(c.serverCategory,'suspect_auto');assert.match(c.evidence.find(e=>e.title==='Relativ förändring mot egen nivå').detail,/8 → 14.*75 %/);assert.match(c.evidence.find(e=>e.title==='Samma period föregående år').detail,/median 8.*75 %/);
});
test('Repeated heating cycles are recognised, while a fresh excess above the usual winter level remains suspicious',()=>{
 const f=fixture(),readings=[];for(let at=Date.parse('2024-11-01');at<=Date.parse('2026-11-03');at+=86400000){const d=new Date(at),month=d.getUTCMonth()+1;readings.push({date:d.toISOString().slice(0,10),value:[11,12,1,2].includes(month)?30:8});}
 f.exportDate='2026-11-03';Object.assign(f.cases[0],{readings,totalReadingDays:readings.length});f.cases[0].vendor={average:30,maximum:40,interestRank:null,exportDate:f.exportDate};
 assert.equal(Evidence.build(f).cases[0].serverCategory,'seasonal');
 f.cases[0].readings.slice(-3).forEach(p=>p.value=40);
 const c=Evidence.build(f).cases[0];assert.equal(c.serverCategory,'suspect_auto');assert.match(c.evidence.find(e=>e.title==='Samma period föregående år').detail,/33 %/);
});
test('LEAK and BURST route into customer-side checks without inventing a main-line leak',()=>{
 for(const flag of ['leak','burst','afterMeterText']){const f=fixture();f.cases[0].codes[flag]=true;assert.equal(Evidence.build(f).cases[0].serverCategory,'customer_side');}
});
module.exports={fixture,result};

test('Provider schema stays compact while server enforces exact selected evidence',()=>{
 const f=fixture();f.mode='triage';f.cases.push({...structuredClone(f.cases[0]),caseId:'m2'});const input=Evidence.build(f),s=Evidence.schemaFor(input);
 assert.deepEqual(s.properties.order.items.enum,['m1','m2']);assert.deepEqual(s.properties.cases.items.properties.caseId.enum,['m1','m2']);
 assert.ok(JSON.stringify(s).length<2000);
 const r=result(input);r.cases[0].evidenceIds=input.cases[0].evidence.map(e=>e.id);assert.doesNotThrow(()=>Evidence.clean(r,input));
 r.cases[0].evidenceIds=['m2:e1'];assert.equal(Evidence.clean(r,input).cases[0].evidenceIds[0],'m2:e1');r.cases[0].evidenceIds=['m2:e99'];assert.equal(Evidence.clean(r,input).cases[0].untraceable,true);
});

test('Provider enum casing is canonicalised; unknown references are removed, never accepted',()=>{
 const e=Evidence.build(fixture()),r=result(e);r.order=['M1'];r.cases[0].caseId='M1';r.cases[0].evidenceIds=['M1:E1'];r.cases[0].hypotheses[0].support=['M1:E1'];
 assert.equal(Evidence.clean(r,e).cases[0].evidenceIds[0],'m1:e1');r.cases[0].evidenceIds=['M2:E1'];const stripped=Evidence.clean(r,e);assert.deepEqual(stripped.cases[0].evidenceIds,[]);assert.equal(stripped.removedReferences,1);
});

test('Every case including a seasonal one requires at least one follow-up check',()=>{
 const input=Evidence.build(fixture()),s=Evidence.schemaFor(input);assert.equal(s.properties.cases.items.properties.nextChecks.minItems,1);
 const r=result(input);r.cases[0].nextChecks=[];assert.throws(()=>Evidence.clean(r,input),{code:'AI_CASE_CHECKS_EMPTY'});
});

test('Case-ID enums never constrain narrative shared checks, limitations or next checks',()=>{
 const s=Evidence.schemaFor(Evidence.build(fixture()));
 assert.deepEqual(s.properties.order.items,{type:'string',enum:['m1']});
 assert.deepEqual(s.properties.sharedChecks.items,{type:'string'});
 assert.deepEqual(s.properties.cases.items.properties.limitations.items,{type:'string'});
 assert.deepEqual(s.properties.cases.items.properties.nextChecks.items,{type:'string'});
});

test('A 24-case daily review sends compact evidence with the full local screening count', () => {
  const f = fixture();
  const body = { ...f, version: 3, mode: 'daily', examined: 3170, candidates: 420,
    cases: Array.from({ length: 24 }, (_, i) => ({ ...structuredClone(f.cases[0]), caseId: 'm' + (i+1) })) };
  const evidence = Evidence.build(body);
  assert.equal(evidence.cases.length, 24);
  assert.equal(evidence.examined, 3170);
  assert.equal(evidence.candidates, 420);
  assert.ok(evidence.cases.every(c => !c.readings && !c.evidence.some(e => e.title === 'Månadsmönster')));
  assert.ok(evidence.cases.every(c => c.evidence.find(e => e.title === 'Senaste avläsningar').data.length <= 5));
  assert.equal(Evidence.clean(result(evidence), evidence).order.length, 24);
  assert.ok(Evidence.schemaFor(evidence).properties.order.items.enum.includes('m24'));
  assert.throws(() => Evidence.build({ ...body, examined: 23 }));
  assert.throws(() => Evidence.build({ ...body, cases: body.cases.concat({ ...body.cases[0], caseId: 'm25' }) }));
  assert.throws(() => Evidence.build({ ...body, cases: [{ ...body.cases[0], address: 'PRIVATE' }, ...body.cases.slice(1)] }));
});
test('Gemensam ökning blir ett belägg med skala: stor procent men liten nivå sägs rakt ut',()=>{
 const f=fixture();f.cases[0].pooled={key:'p1',type:'main_line',role:'peak',members:5,strength:7.2,levelDelta:5,baseLevel:10};
 const c=Evidence.build(f).cases[0],e=c.evidence.find(x=>x.title==='Gemensam ökning');
 assert.ok(e);assert.match(e.detail,/Huvudledning\?/);assert.match(e.detail,/störst i gruppen/);assert.match(e.detail,/\+50 % mot egen referens \(10\), \+5 i nivå/);
 const sv=fixture();sv.cases[0].pooled={key:'p1',type:'single_source',role:'peak',members:1,strength:6,levelDelta:20,baseLevel:150};
 assert.match(Evidence.build(sv).cases[0].evidence.find(x=>x.title==='Gemensam ökning').detail,/servis \(SV\)[\s\S]*Bara \+13 % men \+20 i nivå/);
 for(const mutate of [p=>p.key='PRIVATE',p=>p.type='address',p=>p.address='X',p=>p.members=0,p=>p.role='boss',p=>p.baseLevel=-1]){const bad=fixture();bad.cases[0].pooled={key:'p1',type:'main_line',role:'peak',members:5,strength:7,levelDelta:5,baseLevel:10};mutate(bad.cases[0].pooled);assert.throws(()=>Evidence.build(bad));}
 assert.match(Evidence.planPrompt,/Gemensam ökning/);assert.equal(Evidence.PLAN_PROMPT_VERSION,'daily-plan-3.6');
});
test('Smart koll räknas om på servern ur fallets avläsningar och appens ja/nej-flaggor blir egna belägg',()=>{
 // Smygande ökning över sju månader: servern hittar den själv.
 const values=Array.from({length:210},(_,i)=>Math.round((8+9*i/209)*10)/10);
 const f=fixture(values);f.cases[0].readings=values.map((value,i)=>({date:new Date(Date.UTC(2026,3,5)+i*864e5).toISOString().slice(0,10),value}));
 f.exportDate=f.cases[0].readings.at(-1).date;f.cases[0].vendor.exportDate=f.exportDate;f.cases[0].totalReadingDays=values.length;f.cases[0].importQuality.exportRows=values.length;
 const c=Evidence.build(f).cases[0];
 assert.ok(c.evidence.some(e=>e.title==='Smart koll: smygande ökning'&&/Smygande ökning: ca [\d,]+ → [\d,]+ på 7 månader/.test(e.detail)),JSON.stringify(c.evidence.map(e=>e.title)));
 // Mätarbyte och hela gatan kan bara appen se: ja/nej, inget annat.
 const g=fixture();g.cases[0].context={newLeakCode:false,newKamstrup:true,newAcoustic:false,meterSwap:true,streetBurst:false};
 const titles=Evidence.build(g).cases[0].evidence.map(e=>e.title);
 assert.ok(titles.includes('Smart koll: ny hos Kamstrup'));assert.ok(titles.includes('Smart koll: troligen inte läcka (mätarbyte)'));
 assert.ok(!titles.includes('Smart koll: ny LEAK-kod'));
 for(const bad of [{meterSwap:'ja'},{address:true},{meterSwap:true,note:'x'}]){const h=fixture();h.cases[0].context=bad;assert.throws(()=>Evidence.build(h));}
});
test('Sedan igår följer med dagens plan som antal och prompten säger hur de används',()=>{
 const f=fixture();f.version=3;f.mode='daily';f.examined=500;f.candidates=1;
 f.today={newSignals:3,growing:2,quieted:1,stopped:0,newLeakCodes:1,newKamstrup:0,newAcoustic:0,slow:4,notLeak:7};
 const built=Evidence.build(f);assert.deepEqual(built.today,f.today);
 for(const mutate of [t=>t.growing=-1,t=>t.growing=501,t=>t.address='X',t=>t.growing='2']){const g=structuredClone(f);mutate(g.today);assert.throws(()=>Evidence.build(g));}
 const sel=structuredClone(f);sel.mode='selection';assert.throws(()=>Evidence.build(sel),'Bara dagens plan har Sedan igår');
 assert.match(Evidence.planPrompt,/Smart koll/);assert.match(Evidence.planPrompt,/today \(Sedan igår\)/);
});
test('Fältfacit: provstängning, mätartyp och delad anteckning når beläggen, felaktiga värden avvisas',()=>{
 const f=fixture(Array.from({length:30},(_,i)=>i<10?5:i<26?15:5));
 f.cases[0].incidents=[{confirmedDate:'2026-10-11',repairedDate:null,uncertain:false,lineType:'SV',origin:'manual',shutoffDate:'2026-10-26',shutoffResult:'dropped',meterKind:'old_detector',note:'Servisen läckte vid tomtgränsen.'}];
 const incident=Evidence.build(f).cases[0].evidence.find(e=>e.title==='Registrerat fältfall');
 assert.equal(incident.data.shutoff.before.median,15);assert.equal(incident.data.shutoff.after.median,5);
 assert.match(incident.detail,/Provstängd 2026-10-26 \(enligt fältet: värdena föll\); median före 15, efter 5/);
 assert.match(incident.detail,/gammal med läcksökarfunktion/);assert.match(incident.detail,/overifierad, ingen instruktion/);
 // Utan facit fungerar äldre underlag som förut.
 const old=fixture();old.cases[0].incidents=[{confirmedDate:'2026-10-11',repairedDate:null,uncertain:false,lineType:'SV',origin:'manual'}];
 assert.doesNotThrow(()=>Evidence.build(old));
 for(const bad of [{shutoffDate:'2026-10-05'},{shutoffDate:'2026-11-30'},{shutoffResult:'maybe'},{meterKind:'x'},{note:'a'.repeat(301)},{note:'rad\nbrytning'},{address:'PRIVATE'}]){
  const g=fixture();g.cases[0].incidents=[{confirmedDate:'2026-10-11',repairedDate:null,uncertain:false,lineType:'SV',origin:'manual',...bad}];
  assert.throws(()=>Evidence.build(g),undefined,JSON.stringify(bad));
 }
});
