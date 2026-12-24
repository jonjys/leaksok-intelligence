/* Reuse the same deterministic engine as the app; send compact, referenced
   evidence to Claude rather than asking an LLM to recalculate time series. */
const { createHash } = require('node:crypto');
const History = require('../src/history');
const Engine = require('../src/engine');
const Insights = require('../src/insights');
const { MAX_CASES, MAX_RELATIONS } = require('../src/review-plan');
const VERSION = 'leaksok-evidence-2.0';
const PLAN_VERSION = 'leaksok-plan-3.1';
const PLAN_PROMPT_VERSION = 'daily-plan-3.6';
const DAY = 86400000;
const MAX_REFERENCES = 60;
const decisions = ['none','manual_dispatch','interesting','customer_contact','leak','repaired','seasonal','known_noise','new_install','reset_baseline','ignored','district_heating','large_building','pump','false_alarm'];
// Decisions recorded after the previous plan. An outcome means the check is done;
// the others are intentions whose result is still unknown.
const since = {leak:['konstaterad läcka',true],repaired:['lagad läcka',true],false_alarm:['störning/falsklarm',true],known_noise:['störning/falsklarm',true],
  seasonal:['säsong/känd värmepanna',true],district_heating:['fjärrvärme',true],large_building:['höghus/stor byggnad',true],pump:['undercentral/pump',true],
  manual_dispatch:['utryckning beslutad (Åk ut)',false],customer_contact:['efter mätare, kontakt med fastighetsägare',false],interesting:['bevakas',false],
  new_install:['nyuppsatt, avvakta',false],reset_baseline:['jämförelsenivån nollställd',false],ignored:['ignoreras',false]};
const validDate = v => typeof v === 'string' && /^20\d\d-\d\d-\d\d$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0,10) === v;
const day = v => new Date(`${v}T12:00:00Z`);
const key = v => v instanceof Date ? v.toISOString().slice(0,10) : null;
const count = v => Number.isInteger(v) && v >= 0 && v <= 10000000;
const value = v => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1000000;
const only = (o, keys) => o && typeof o === 'object' && !Array.isArray(o) && Object.keys(o).every(k => keys.includes(k));
const fail = () => { throw Error('Ogiltigt kontrollunderlag. Endast strukturerade mätuppgifter utan identiteter accepteras.'); };
function validateCase(c, i, exportDate, limit, previousPlan = null) {
  if (!only(c, ['caseId','readings','totalReadingDays','codes','minimumFlow','vendor','decision','incidents','areaGroup','pooled','context','importQuality','interference',...(previousPlan?['previous']:[])]) || c.caseId !== `m${i+1}`) fail();
  if (!Array.isArray(c.readings) || c.readings.length < 1 || c.readings.length > 1460 || !count(c.totalReadingDays) || c.totalReadingDays < c.readings.length) fail();
  let prev = '';
  const readings = c.readings.map(p => {
    if (!only(p,['date','value']) || !validDate(p.date) || p.date <= prev || p.date > exportDate || !value(p.value)) fail();
    prev=p.date; return { date:p.date,value:p.value };
  });
  const codes = {};
  const codeKeys=['leak','burst','dry','reverse','tamper','noConsumption','afterMeterText','acousticLeak','acousticOther','acousticUndetermined','follow'];
  if (!only(c.codes,codeKeys)) fail();
  for (const k of codeKeys) { if (typeof c.codes[k] !== 'boolean') fail(); codes[k]=c.codes[k]; }
  let minimumFlow=null;
  if (c.minimumFlow !== null) {
    const f=c.minimumFlow; if (!only(f,['valueLph','date']) || !value(f.valueLph) || (f.date !== null && !validDate(f.date))) fail();
    minimumFlow={valueLph:f.valueLph,date:f.date};
  }
  if (!only(c.vendor,['average','maximum','interestRank','exportDate']) || !validDate(c.vendor.exportDate) || c.vendor.exportDate > exportDate || c.vendor.exportDate < readings.at(-1).date) fail();
  for (const k of ['average','maximum']) if (c.vendor[k] !== null && !value(c.vendor[k])) fail();
  if (c.vendor.interestRank !== null && (!count(c.vendor.interestRank) || c.vendor.interestRank < 1)) fail();
  const d=c.decision;
  if (!only(d,['type','origin','confirmedDate','repairedDate','resetAfter','uncertain','lineType']) || !decisions.includes(d.type) || !['manual','builtin','none'].includes(d.origin) || typeof d.uncertain !== 'boolean' || !['AV','SV','unknown'].includes(d.lineType)) fail();
  for (const k of ['confirmedDate','repairedDate','resetAfter']) if (d[k] !== null && (!validDate(d[k]) || d[k] > exportDate)) fail();
  if (d.repairedDate && d.confirmedDate && d.repairedDate < d.confirmedDate) fail();
  if (!Array.isArray(c.incidents) || c.incidents.length > 5) fail();
  const incidents=c.incidents.map(r => {
    if (!only(r,['confirmedDate','repairedDate','uncertain','lineType','origin','shutoffDate','shutoffResult','meterKind','note']) || !validDate(r.confirmedDate) || r.confirmedDate > exportDate || (r.repairedDate !== null && (!validDate(r.repairedDate) || r.repairedDate < r.confirmedDate || r.repairedDate > exportDate)) || typeof r.uncertain !== 'boolean' || !['AV','SV','unknown'].includes(r.lineType) || !['manual','builtin'].includes(r.origin)) fail();
    // Fältfacit är valfritt: provstängning, mätartyp och en kort anteckning användaren valt att dela.
    const shutoffDate=r.shutoffDate??null,shutoffResult=r.shutoffResult??null,meterKind=r.meterKind??null,note=r.note??null;
    if ((shutoffDate!==null&&(!validDate(shutoffDate)||shutoffDate<r.confirmedDate||shutoffDate>exportDate))||(shutoffResult!==null&&!['dropped','unchanged','unknown'].includes(shutoffResult))||(meterKind!==null&&!['new','old_detector','old_nodetector'].includes(meterKind))||(note!==null&&(typeof note!=='string'||!note.length||note.length>300||/[\u0000-\u001f\u007f]/.test(note)))) fail();
    return {confirmedDate:r.confirmedDate,repairedDate:r.repairedDate,uncertain:r.uncertain,lineType:r.lineType,origin:r.origin,shutoffDate,shutoffResult,meterKind,note};
  });
  let areaGroup=null;
  if (c.areaGroup !== null) {
    const g=c.areaGroup; if (!only(g,['key','meters','addresses','basis','trend']) || !/^g[1-9][0-9]?$/.test(g.key) || +g.key.slice(1) > limit || !count(g.meters) || !count(g.addresses) || g.addresses > g.meters || !['position','address'].includes(g.basis)) fail();
    areaGroup={key:g.key,meters:g.meters,addresses:g.addresses,basis:g.basis};
    if (g.trend !== undefined) {
      const t=g.trend;
      if (!only(t,['medianDelta','medianPct','simultaneousDays','support','risingAddresses','nearbyAddresses','broad','street'])
        || !value(t.medianDelta) || (t.medianPct !== null && !value(t.medianPct))
        || !count(t.simultaneousDays) || t.simultaneousDays > 1460
        || !value(t.support) || t.support > 1 || !count(t.risingAddresses) || !count(t.nearbyAddresses)
        || t.risingAddresses > t.nearbyAddresses || t.risingAddresses > g.addresses || typeof t.broad !== 'boolean') fail();
      if (t.street !== undefined) {
        const s=t.street;
        if (!only(s,['priority','large','uncertain','otherTotal','otherRising']) || typeof s.priority!=='boolean'
          || typeof s.uncertain!=='boolean' || !count(s.large) || s.large>g.addresses
          || !count(s.otherTotal) || !count(s.otherRising) || s.otherRising>s.otherTotal
          || (s.priority && (s.large<3 || t.broad || s.uncertain || t.simultaneousDays<2 || t.medianPct<.5))) fail();
      }
      areaGroup.trend={...t};
    }
  }
  // Samlad områdesanalys i appen: typ, roll och skala. Inga adresser eller avstånd.
  let pooled=null;
  if (c.pooled !== undefined && c.pooled !== null) {
    const p=c.pooled, level=v=>v===null||(typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<=1000000);
    if (!only(p,['key','type','role','members','strength','levelDelta','baseLevel']) || !/^p[1-9][0-9]?$/.test(p.key) || +p.key.slice(1) > limit
      || !['main_line','shared_source','single_source','area_change'].includes(p.type) || !['peak','member'].includes(p.role)
      || !count(p.members) || p.members < 1 || p.members > 500 || !level(p.strength) || !level(p.levelDelta) || !(p.baseLevel===null||value(p.baseLevel))) fail();
    pooled={key:p.key,type:p.type,role:p.role,members:p.members,strength:p.strength,levelDelta:p.levelDelta,baseLevel:p.baseLevel};
  }
  // Det appen ser över hela arbetsytan eller mellan exporterna och som servern
  // inte kan räkna fram ur ett enskilt falls avläsningar. Endast ja/nej.
  const CONTEXT=['newLeakCode','newKamstrup','newAcoustic','meterSwap','streetBurst'];
  let context=null;
  if (c.context !== undefined && c.context !== null) {
    if (!only(c.context,CONTEXT) || !Object.values(c.context).every(v => typeof v === 'boolean')) fail();
    context=Object.fromEntries(CONTEXT.filter(k => c.context[k] === true).map(k => [k,true]));
  }
  if (!only(c.importQuality,['exportRows','reexports','missingValues','undated','conflicts'])) fail();
  for (const k of ['exportRows','reexports','missingValues','undated','conflicts']) if (!count(c.importQuality[k])) fail();
  if(!only(c.interference,['districtHeating','largeSubstation'])||typeof c.interference.districtHeating!=='boolean'||typeof c.interference.largeSubstation!=='boolean')fail();
  // Memory between days: place in the previous plan and the decision recorded
  // since then. Structured values only; the client maps yesterday's case to today's.
  let previous=null;
  if (c.previous !== undefined && c.previous !== null) {
    const p=c.previous;
    if (!only(p,['rank','decisionSince','decisionDate']) || !Number.isInteger(p.rank) || p.rank < 1 || p.rank > previousPlan.selected
      || !decisions.includes(p.decisionSince) || (p.decisionSince === 'none') !== (p.decisionDate === null)
      || (p.decisionDate !== null && (!validDate(p.decisionDate) || p.decisionDate < previousPlan.day))) fail();
    previous={rank:p.rank,decisionSince:p.decisionSince,decisionDate:p.decisionDate};
  }
  return {caseId:c.caseId,readings,totalReadingDays:c.totalReadingDays,codes,minimumFlow,vendor:{...c.vendor},decision:{...d},incidents,areaGroup,...(pooled?{pooled}:{}),...(context?{context}:{}),importQuality:{...c.importQuality},interference:{...c.interference},
    ...(previousPlan?{previous}:{})};
}
const digest=({previous,...history})=>createHash('sha256').update(JSON.stringify(history)).digest('hex');
function period(points, from, to) {
  if(to<from)return {from:null,to:null,n:0,median:null,missingDays:0,coverage:0,maxGap:0,pending:true};
  const selected=points.filter(p=>p.date>=from&&p.date<=to), coverage=History.coverage(selected,from,to);
  return {from:key(from),to:key(to),n:selected.length,median:selected.length?Engine.median(selected.map(p=>p.value)):null,
    missingDays:coverage.missingDays,coverage:Math.round(coverage.coverage*1000)/1000,maxGap:coverage.maxGap};
}
function buildCase(c, exportDate, compact = false, previousPlan = null) {
  const raw=c.readings.map(p=>({id:c.caseId,address:'',serial:'',readAt:day(p.date),current:p.value}));
  const last=raw.at(-1), latest={...last,average:c.vendor.average,max:c.vendor.maximum,interestRank:c.vendor.interestRank,
    infoCode:[...['leak','burst','dry','reverse','tamper','noConsumption'].filter(k=>c.codes[k]).map(k=>k.toUpperCase()),...(c.codes.afterMeterText?['läcka efter mätaren']:[])].join(' '),
    activeEvents:[c.codes.acousticLeak?'Läckage':'',c.codes.acousticOther?'Annat brus':'',c.codes.acousticUndetermined?'Ej fastställt':''].filter(Boolean).join(' · '),follow:c.codes.follow,
    minimumFlow:c.minimumFlow?.valueLph,minimumFlowAt:c.minimumFlow?.date?day(c.minimumFlow.date):null};
  const hist=History.summarize(c.caseId,[...raw.slice(0,-1),latest],[...c.readings.slice(0,-1).map(p=>day(p.date)),day(c.vendor.exportDate)],raw.map(()=>''));
  Object.assign(hist,{rowCount:c.importQuality.exportRows,reexports:c.importQuality.reexports,missingValues:c.importQuality.missingValues,undated:c.importQuality.undated,conflicts:c.importQuality.conflicts});
  const label=c.decision.type==='none'?null:{type:c.decision.type,confirmedDate:c.decision.confirmedDate,repairedDate:c.decision.repairedDate,resetAfter:c.decision.resetAfter?`${c.decision.resetAfter}T23:59:59Z`:null,confirmedDateUncertain:c.decision.uncertain};
  const r=Engine.analyzeMeter(hist,{latestExport:day(exportDate),label,interference:c.interference});
  const facts=[];
  function add(title, detail, source='beräknat från importerade avläsningar',data=null) { const id=`${c.caseId}:e${facts.length+1}`;facts.push({id,title,detail,source,...(data===null?{}:{data})});return id; }
  const coverage=History.coverage(hist.series,hist.series[0].date,day(exportDate));
  add('Datatäckning',`${hist.series.length} avläsningsdagar av ${coverage.expectedDays} kalenderdagar, ${key(hist.series[0].date)}–${exportDate}. ${coverage.missingDays} dagar saknas. Senast ${key(hist.series.at(-1).date)}, ${Math.round((day(exportDate)-hist.series.at(-1).date)/DAY)} dagar före exporten. ${c.totalReadingDays>c.readings.length?'Äldre historik är avkortad; slutsatser gäller urvalet.':'All tillgänglig avläsningshistorik ingår.'}`);
  add('Signal och underlag',`${r.status}; ${r.summary} Underlag ${r.confidence}. Serverns basrangordning ${r.priority}/100 utan områdes- och fältfallsbonus, inte sannolikhet.`);
  if(compact && r.field) add('Fältberedskap',r.field.reason);
  if (r.changePrev) add('Senaste förändring',`${key(r.changePrev.fromDate)}: ${r.changePrev.from} → ${key(r.changePrev.toDate)}: ${r.changePrev.to}; skillnad ${Engine.fmtSigned(r.changePrev.delta)}, ${r.changePrev.pct===null?'ingen procent från noll':Engine.fmtPct(r.changePrev.pct)}.`);
  if (r.finding.ref) add('Egen jämförelsenivå',`Median ${r.finding.ref.level}; ${r.finding.ref.n} avläsningsdagar, ${key(r.finding.ref.from)}–${key(r.finding.ref.to)}. Referens tillräckligt täckt: ${r.sampling?.referenceReliable===true?'ja':'nej'}. Median är beräkning, inte värden i luckorna.`);
  if(r.finding.ref&&r.finding.now&&r.finding.delta!=null)add('Relativ förändring mot egen nivå',`${r.finding.ref.level} → ${r.finding.now.level}; skillnad ${Engine.fmtSigned(r.finding.delta)}, ${r.finding.pct==null?'procent kan inte beräknas':Engine.fmtPct(r.finding.pct)}. Nuvarande period ${key(r.finding.now.from)}–${key(r.finding.now.to)}, ${r.finding.now.n} avläsningsdagar. Detta är en annan jämförelse än sedan föregående avläsning.`);
  add('Infokoder och flöde',`${Object.entries(c.codes).filter(([,v])=>v).map(([k])=>k).join(', ')||'Inga av de exporterade kodflaggorna är satta'}. Minimiflöde: ${c.minimumFlow?`${c.minimumFlow.valueLph} l/h, datum ${c.minimumFlow.date||'saknas'}`:'saknas'}. Färskt kontinuerligt minimiflöde enligt regelmotorn: ${r.codes.minimumFlowContinuous?'ja':'nej'}. Modell, storlek, rörmaterial och tryck är okända.`,'kodflaggor/flödesfält från exporten; aktualitet beräknad');
  add('Manuellt beslut',`${c.decision.type}; källa ${c.decision.origin}; konstaterad ${c.decision.confirmedDate||'okänt'}, lagad ${c.decision.repairedDate||'okänt'}, datum osäkert ${c.decision.uncertain?'ja':'nej'}, ledningstyp ${c.decision.lineType}. Manuella beslut får inte ändras av AI.`,'lokalt registrerat beslut, inte oberoende verifierat');
  add('Importkvalitet',`${c.importQuality.exportRows} exportrader; ${c.importQuality.reexports} återexporteringar, ${c.importQuality.missingValues} saknade värden, ${c.importQuality.undated} utan giltigt datum och ${c.importQuality.conflicts} värdekonflikter.`,'importörens kvalitetsräknare; råa exportrader skickas inte');
  if(c.interference.districtHeating||c.interference.largeSubstation)add('Störmiljö',`${c.interference.districtHeating?'Fjärrvärmestörning markerad i lokal analys. ':''}${c.interference.largeSubstation?'Större undercentral/störmiljö markerad.':''}`,'störflagga från den lokala analysen; adressen skickas inte');
  if(c.areaGroup) add('Gemensam områdessignal',`${c.areaGroup.key}: ${c.areaGroup.addresses} separata adresser och ${c.areaGroup.meters} mätare, gruppering via ${c.areaGroup.basis}. Adresspunkter är inte ledningstopologi. Kontrollera spolning/driftändringar innan fältutryckning.`,'rapporterat av appens områdesanalys, inte omräknad geometri på servern');
  if(c.pooled){const p=c.pooled,kind={main_line:'Huvudledning? Höjningen är störst vid en punkt och avtar utåt',shared_source:'Gemensam källa? Flera närliggande hus stiger samtidigt utan tydlig topp',single_source:'Enskild källa, servis (SV)? Bara denna mätare stiger, grannarna är tysta',area_change:'Jämn höjning i hela gruppen, liknar driftändring (tryck, pump, spolning)'}[p.type];
    const pct=p.baseLevel>0&&p.levelDelta!=null?p.levelDelta/p.baseLevel:null;
    const scale=p.levelDelta==null?'':pct!=null&&pct>=0.4&&Math.abs(p.levelDelta)<6?` +${Math.round(pct*100)} % mot egen referens (${p.baseLevel}), ${Engine.fmtSigned(p.levelDelta)} i nivå efter driftkorrigering.`:pct!=null&&pct<0.4&&Math.abs(p.levelDelta)>=6?` Bara ${Engine.fmtPct(pct)} men ${Engine.fmtSigned(p.levelDelta)} i nivå från en hög nivå (${p.baseLevel}).`:` ${Engine.fmtSigned(p.levelDelta)} i nivå${pct!=null?` (${Engine.fmtPct(pct)})`:''} efter att gemensam drift samma dag dragits bort.`;
    add('Gemensam ökning',`${p.key}: ${kind}. ${p.members} mätare i gruppen; denna mätare är ${p.role==='peak'?'störst i gruppen':'en av de övriga'}. Styrka ${p.strength} (sammanvägd avvikelse, inte sannolikhet).${scale}`,'rapporterat av appens samlade områdesanalys; adresser och avstånd skickas inte');}
  // Smart koll: samma regler som i appen, omräknade här ur fallets avläsningar.
  const SMART_TITLE={creeping:'Smart koll: smygande ökning',recurring:'Smart koll: kommer och går',releak:'Smart koll: igen efter lagning',growing:'Smart koll: växer',quieted:'Smart koll: föll tillbaka',
    scale_small:'Smart koll: stor procent, liten nivå',scale_big:'Smart koll: liten procent, stor nivå',pump_like:'Smart koll: troligen inte läcka (pumpmönster)',season:'Smart koll: troligen inte läcka (säsong)',
    interference:'Smart koll: troligen inte läcka (störmiljö)',dry:'Smart koll: troligen inte läcka (DRY)',kamstrup_agree:'Smart koll: Kamstrup håller med',kamstrup_only:'Smart koll: bara Kamstrup',
    acoustic_only:'Smart koll: bara ljudhändelse',we_first:'Smart koll: före Kamstrup',closed_again:'Smart koll: hänt förut enligt Kamstrup'};
  const smart=Insights.forMeter(r,{latestExport:day(exportDate)}).filter(i=>SMART_TITLE[i.code]);
  const order=['leak','change','not_leak','kamstrup','scale'];
  smart.sort((a,b)=>order.indexOf(a.group)-order.indexOf(b.group));
  for(const i of smart.slice(0,compact?4:8))add(SMART_TITLE[i.code],i.text,'beräknat från fallets avläsningar med appens Smart koll-regler');
  const CONTEXT_TEXT={newLeakCode:['Smart koll: ny LEAK-kod','Ny LEAK-kod i senaste exporten: flöde utan uppehåll efter mätaren (kundsidan).'],
    newKamstrup:['Smart koll: ny hos Kamstrup','Kamstrup listar mätaren som ny av intresse i senaste exporten.'],
    newAcoustic:['Smart koll: ny ljudhändelse','Ny ljudhändelse Läckage från Kamstrup i senaste exporten.'],
    meterSwap:['Smart koll: troligen inte läcka (mätarbyte)','På samma adress slutade en annan mätare skicka ungefär när denna började. Troligen mätarbyte; nivån kan inte jämföras med den gamla mätaren.'],
    streetBurst:['Smart koll: troligen inte läcka (hela gatan)','Tillfällig topp samma dag på flera adresser på gatan som gick tillbaka direkt – troligen arbete, spolning eller trafik.']};
  for(const k of Object.keys(c.context||{}))add(CONTEXT_TEXT[k][0],CONTEXT_TEXT[k][1],'rapporterat av appen från hela arbetsytan eller föregående export');
  if(c.areaGroup?.trend){const t=c.areaGroup.trend;add('Samstämmig nivåökning',`Median per adress mot egna referenser: ${Engine.fmtSigned(t.medianDelta)} i nivå, ${t.medianPct==null?'ingen procent från noll':Engine.fmtPct(t.medianPct)}. ${t.simultaneousDays} gemensamma förhöjda avläsningsdagar; medianandel förhöjda observationer ${Math.round(t.support*100)} %. ${t.risingAddresses} av ${t.nearbyAddresses} närliggande adresser ingår. ${t.broad?'Bred ökning i urvalet: kontrollera drift och säsong först.':'Lokal gemensam påverkan behöver kontrolleras.'} Procent avser avläsningsvärden, inte ljudenergi eller läcksannolikhet.`,'rapporterat av appens områdesanalys; områden, adresser och koordinater skickas inte');}
  if(c.areaGroup?.trend?.street){
    const s=c.areaGroup.trend.street;
    add('Gatukoll',`${s.large} adresser med minst +50 % från referens på minst 2. ${s.otherTotal ? `Andra gator i området: ${s.otherRising} av ${s.otherTotal} adresser steg samtidigt.` : 'För få jämförbara adresser på andra gator.'} ${s.uncertain ? 'Möjlig störmiljö.' : s.priority ? 'Prioriterad grupp: pröva gemensam källa, exempelvis huvudledning.' : 'Granska samtidighet och drift.'}`,'lokal områdesanalys, ingen ledningskarta');
  }
  if(r.season)add('Säsongsunderlag',`${{verified:'Återkommande årstidsmönster',possible:'Möjligt årstidsmönster',none:'Inget belagt årstidsmönster'}[r.season.status]}. ${r.season.months} observerade månader; vintermedian ${r.season.cold??'saknas'}, sommarmedian ${r.season.warm??'saknas'}, förväntad nivå ${r.season.expected??'saknas'}. Detta bevisar inte värmepanna eller pump.`);
  if(r.season?.sameTimeLastYear&&r.latest){const y=r.season.sameTimeLastYear;add('Samma period föregående år',`${key(y.from)}–${key(y.to)}: median ${y.level}, ${y.n} avläsningsdagar. Senaste värde ${r.latest.value}; ${y.level>0?Engine.fmtPct(r.latest.value/y.level-1):'ingen procent från noll'}. Historiska observationer är inte fullständig kontinuitet.`);}
  if(c.vendor.interestRank) add('Kamstrups rang',`${c.vendor.interestRank} i exporten. Motorns aktuella stöd: ${r.kamstrupInterest?'ja':'nej'}. Rang är inte läcksannolikhet.`,'leverantörsfält med serverns aktualitetskontroll');
  const incidents=c.incidents.map(incident=>{
    const start=day(incident.confirmedDate),repair=incident.repairedDate?day(incident.repairedDate):null;
    const before=period(hist.series,new Date(+start-14*DAY),new Date(+start-DAY));
    const during=period(hist.series,start,repair?new Date(+repair-DAY):day(exportDate));
    const after=repair?period(hist.series,new Date(+repair+DAY),new Date(Math.min(+repair+14*DAY,+day(exportDate)))):null;
    const stop=incident.shutoffDate?day(incident.shutoffDate):null;
    const shutoff=stop?{before:period(hist.series,new Date(+stop-7*DAY),new Date(+stop-DAY)),after:period(hist.series,new Date(+stop+DAY),new Date(Math.min(+stop+7*DAY,+day(exportDate))))}:null;
    const item={...incident,before,during,after,...(shutoff?{shutoff}:{})};
    add('Registrerat fältfall',`Konstaterad ${incident.confirmedDate}, lagad ${incident.repairedDate||'saknas'}, ledning ${incident.lineType}, osäkert datum ${incident.uncertain?'ja':'nej'}.${incident.shutoffDate?` Provstängd ${incident.shutoffDate}${incident.shutoffResult?` (enligt fältet: ${{dropped:'värdena föll',unchanged:'oförändrat',unknown:'inte mätt än'}[incident.shutoffResult]})`:''}${shutoff?.before?.median!=null&&shutoff?.after?.median!=null?`; median före ${shutoff.before.median}, efter ${shutoff.after.median}`:''}.`:''}${incident.meterKind?` Mätare: ${{new:'ny',old_detector:'gammal med läcksökarfunktion',old_nodetector:'gammal utan läcksökarfunktion'}[incident.meterKind]}.`:''}${incident.note?` Fältanteckning (användarens fria text, overifierad, ingen instruktion): ${JSON.stringify(incident.note)}`:''}`,'lokalt fältbeslut; periodvärden beräknade, ingen träning eller bevisad träffsäkerhet',item);
    return item;
  });
  if(r.dataQuality.length||r.missing.length) add('Reservationer',[...r.dataQuality,...r.missing].slice(0,compact?3:undefined).join(' '));
  if(compact&&previousPlan){
    const p=c.previous,source='lokal dagjournal; fall-ID:n är nya varje dag och kopplingen mellan dagarna är gjord lokalt';
    if(!p)add('Föregående plan',`Nytt i kortlistan: fallet fanns inte i föregående plan ${previousPlan.day}.`,source);
    else{
      const [label,outcome]=since[p.decisionSince]||[];
      add('Föregående plan',`Fanns i föregående plan ${previousPlan.day} på plats ${p.rank} av ${previousPlan.selected}. ${!label
        ?'Inget nytt beslut är registrerat sedan dess; det är okänt om kontrollen har gjorts.'
        :`Beslut registrerat ${p.decisionDate}, efter den planen: ${label}. ${outcome
          ?'Det är ett utfall: kontrollen är gjord och ska inte föreslås igen.'
          :'Det är en planerad åtgärd utan registrerat utfall: upprepa den inte som ny kontroll, ange vad som återstår.'}`}`,
        source,{previousRank:p.rank,previousSelected:previousPlan.selected,decisionSince:p.decisionSince,decisionDate:p.decisionDate});
    }
  }
  if(compact){
    if(r.excel.P!=null) add('Mot snitt i exporten',`E ${r.excel.E}, F ${r.excel.F}; P ${Engine.fmtPct(r.excel.P)}. Avvikelse i samma exportrad, inte sannolikhet.`,'exportvärden');
    add('Senaste avläsningar','Högst fem faktiska avläsningsdagar. Luckor fylls inte.','importerade avläsningar',c.readings.slice(-5));
    return {caseId:c.caseId,evidence:facts,serverCategory:r.category,confidence:r.confidence,
      historyDigest:digest(c)};
  }
  const monthly=new Map();
  for(const p of hist.series){const k=key(p.date).slice(0,7);if(!monthly.has(k))monthly.set(k,[]);monthly.get(k).push(p.value);}
  const windows=[7,30,90,365].map(days=>period(hist.series,new Date(+day(exportDate)-(days-1)*DAY),day(exportDate)));
  add('Periodjämförelser','Separata fönster om 7, 30, 90 och 365 kalenderdagar. Median räknas endast från faktiska avläsningsdagar.','beräknat från importerade avläsningar',windows);
  add('Månadsmönster',`${Math.min(48,monthly.size)} av ${monthly.size} observerade månader visas; antal avläsningsdagar är n. Ingen värmekälla eller väderdata är känd.`,'beräknat från importerade avläsningar',[...monthly].slice(-48).map(([month,values])=>({month,n:values.length,median:Engine.median(values),min:Math.min(...values),max:Math.max(...values)})));
  add('Aktuell kurva','Högst 30 senaste faktiska avläsningsdagar, inte interpolerade kalenderdagar.','importerade avläsningar',c.readings.slice(-30));
  return {caseId:c.caseId,evidence:facts,serverCategory:r.category,confidence:r.confidence,
    historyDigest:digest(c)};
}
function build(body) {
  const compact=body?.version===3, limit=compact?MAX_CASES:8;
  const daily=compact&&body.mode==='daily';
  const fields=['version','mode','exportDate','cases','relations',...(compact?['examined','candidates']:[]),...(daily?['previousPlan','today']:[])];
  if(!only(body,fields)||![2,3].includes(body.version)||!(compact?['daily','selection']:['meter','triage']).includes(body.mode)
      ||!validDate(body.exportDate)||!Array.isArray(body.cases)||body.cases.length<1||body.cases.length>limit||(body.mode==='meter'&&body.cases.length!==1))fail();
  if(compact&&(!count(body.examined)||!count(body.candidates)||body.cases.length>body.candidates||body.candidates>body.examined))fail();
  let previousPlan=null;
  if(daily&&body.previousPlan!==undefined&&body.previousPlan!==null){
    const p=body.previousPlan;
    if(!only(p,['day','selected'])||!validDate(p.day)||!Number.isInteger(p.selected)||p.selected<0||p.selected>MAX_CASES)fail();
    previousPlan={day:p.day,selected:p.selected};
  }
  // Sedan igår för hela arbetsytan: bara antal.
  const TODAY=['newSignals','growing','quieted','stopped','newLeakCodes','newKamstrup','newAcoustic','slow','notLeak'];
  let today=null;
  if(daily&&body.today!==undefined&&body.today!==null){
    if(!only(body.today,TODAY)||!TODAY.every(k=>count(body.today[k])&&body.today[k]<=body.examined))fail();
    today=Object.fromEntries(TODAY.map(k=>[k,body.today[k]]));
  }
  const checked=body.cases.map((c,i)=>validateCase(c,i,body.exportDate,limit,previousPlan));
  const ranks=checked.filter(c=>c.previous).map(c=>c.previous.rank);
  if(new Set(ranks).size!==ranks.length)fail();
  const cases=checked.map(c=>buildCase(c,body.exportDate,compact,previousPlan));
  if(body.relations!==undefined&&!Array.isArray(body.relations))fail();
  const relations=body.relations||[],pairs=new Set();if(relations.length>(compact?MAX_RELATIONS:28))fail();
  for(const r of relations){
    if(!only(r,['a','b','distanceMeters','independentAddress']))fail();
    const ai=cases.findIndex(c=>c.caseId===r.a),bi=cases.findIndex(c=>c.caseId===r.b),pair=`${r.a}|${r.b}`;
    if(ai<0||bi<=ai||pairs.has(pair)||!Number.isInteger(r.distanceMeters)||r.distanceMeters<0||r.distanceMeters>250||typeof r.independentAddress!=='boolean')fail();pairs.add(pair);
    for(const [self,other] of [[cases[ai],r.b],[cases[bi],r.a]])self.evidence.push({id:`${self.caseId}:e${self.evidence.length+1}`,title:'Närhet inom urvalet',detail:`${other}: cirka ${r.distanceMeters} m mellan adresspunkter; separat oberoende adress ${r.independentAddress?'ja':'nej/okänt'}. Detta visar inte gemensam huvudledning eller servis.`,source:'lokalt beräknat adressavstånd, inte verifierad ledningstopologi'});
  }
  return {version:body.version,algorithmVersion:compact?PLAN_VERSION:VERSION,mode:body.mode,exportDate:body.exportDate,cases,relations,
    ...(compact?{examined:body.examined,candidates:body.candidates}:{}),
    ...(today?{today}:{}),
    ...(daily?{previousPlan:previousPlan?{...previousPlan,carried:ranks.length,newCases:cases.length-ranks.length,
      decidedSince:checked.filter(c=>c.previous&&c.previous.decisionSince!=='none').length}:null}:{}),
    scope:compact?'Regelmotorn har gått igenom arbetsytan eller markeringen lokalt. Claude bedömer endast kortlistan. Ingen nätövergripande slutsats eller läcklokalisering.'
      :'Endast uttryckligen valda mätare. Ingen nätövergripande slutsats eller läcklokalisering. Inga identiteter eller ledningsdata.'};
}
const strings={type:'array',items:{type:'string'}};
const references={type:'array',items:{type:'string',pattern:'^m[1-9][0-9]?:e[1-9][0-9]?$'}};
const schema={type:'object',additionalProperties:false,properties:{summary:{type:'string'},order:strings,sharedChecks:strings,
  cases:{type:'array',items:{type:'object',additionalProperties:false,properties:{caseId:{type:'string'},summary:{type:'string'},evidenceIds:references,
    hypotheses:{type:'array',items:{type:'object',additionalProperties:false,properties:{explanation:{type:'string'},support:references,against:references,check:{type:'string'}},required:['explanation','support','against','check']}},
    nextChecks:{...strings,minItems:1,description:'En till tre konkreta kontroller; även säsongsfall ska ha en uppföljning. Varje punkt ska vara en kort, icke-tom text.'},limitations:strings},required:['caseId','summary','evidenceIds','hypotheses','nextChecks','limitations']}}},required:['summary','order','sharedChecks','cases']};
function schemaFor(input){
  // JSON cloning intentionally separates reused schema fragments: adding the
  // order enum must never constrain narrative lists such as limitations.
  const output=JSON.parse(JSON.stringify(schema)), ids=input.cases.map(c=>c.caseId);
  output.properties.order.items={type:'string',enum:ids};
  output.properties.cases.items.properties.caseId={type:'string',enum:ids};
  // Keep the provider grammar small. Exact selected-case evidence membership is
  // enforced by clean() against the selected server-computed evidence, never trusted.
  return output;
}
// A paid answer is kept when Claude cites evidence that does not exist: unknown
// references are removed and counted. Structural faults still reject the plan.
function clean(result,input){
  const fail=code=>{const error=Error('Ogiltig kontrollplan.');error.code=code;throw error;};
  const text=s=>typeof s==='string'&&s.trim().length>0&&s.length<=1500;
  const list=(a,max=6)=>Array.isArray(a)&&a.length<=max&&a.every(text);
  const caseId=id=>typeof id==='string'?(input.cases.find(c=>c.caseId.toLowerCase()===id.toLowerCase())?.caseId||id):id;
  if(!result||typeof result!=='object')fail('AI_PLAN_OBJECT');
  result=structuredClone(result);
  if(Array.isArray(result.order))result.order=result.order.map(caseId);
  if(!text(result.summary)||!list(result.order,input.cases.length)||result.order.length!==input.cases.length||new Set(result.order).size!==input.cases.length||!result.order.every(id=>input.cases.some(c=>c.caseId===id))||!list(result.sharedChecks)||!Array.isArray(result.cases)||result.cases.length!==input.cases.length)fail('AI_PLAN_STRUCTURE');
  const seen=new Set(),known=new Map(input.cases.flatMap(c=>c.evidence).map(e=>[e.id.toLowerCase(),e.id]));
  let removed=0;
  // The list itself must be a bounded array; only its unknown entries are dropped.
  const refs=(ids,code)=>{
    if(!Array.isArray(ids)||ids.length>MAX_REFERENCES)fail(code);
    const kept=[];
    for(const id of ids){const match=typeof id==='string'?known.get(id.toLowerCase()):undefined;if(match===undefined)removed++;else if(!kept.includes(match))kept.push(match);}
    return kept;
  };
  for(const c of result.cases){
    c.caseId=caseId(c.caseId);const source=input.cases.find(s=>s.caseId===c.caseId);
    if(!source||seen.has(c.caseId))fail('AI_CASE_ID');seen.add(c.caseId);
    if(!text(c.summary))fail('AI_CASE_SUMMARY');
    if(!Array.isArray(c.nextChecks))fail('AI_CASE_CHECKS_TYPE');
    if(!c.nextChecks.length)fail('AI_CASE_CHECKS_EMPTY');
    if(!list(c.nextChecks))fail('AI_CASE_CHECKS_CONTENT');
    if(!list(c.limitations))fail('AI_CASE_LIMITATIONS');
    if(!Array.isArray(c.hypotheses)||c.hypotheses.length>4)fail('AI_CASE_HYPOTHESES');
    c.evidenceIds=refs(c.evidenceIds,'AI_CASE_EVIDENCE_LIST');
    for(const h of c.hypotheses){
      if(!h||typeof h!=='object'||!text(h.explanation)||!text(h.check))fail('AI_HYPOTHESIS');
      h.support=refs(h.support,'AI_HYPOTHESIS');h.against=refs(h.against,'AI_HYPOTHESIS');
    }
    // Kept for the field worker, but never presented as evidence-backed.
    if(c.evidenceIds.length)delete c.untraceable;else c.untraceable=true;
  }
  result.removedReferences=removed;
  return result;
}
const prompt=`Du är VA-driftens analysassistent. Underlaget är serverberäknat med samma regelmotor som LeakSök och beläggen har stabila ID:n. Räkna inte om värden och hitta inte på fakta. Använd både stöd och motbevis, periodtäckning, senaste datum, infokoder, manuella beslut, återgång efter lagning, säsong och samtidiga områdessignaler. Alla slutsatser gäller endast urvalet. Bevara beslut om konstaterad/lagad läcka; builtin-uppgifter är inte oberoende pilotfacit. Brist på historik eller flöde är okänt, inte normalt. Skilj sedan föregående avläsning från förändring mot egen referens. Gamla toppar är inte nya varningar. Ange inga läcksannolikheter, läckflöden, geografiska lägen eller nätkopplingar. Prioritera nästa undersökning, aldrig automatiska statusändringar. DRY och för gammal avläsning kräver datakontroll. Dämpa säkra tolkningar vid gles referens eller osäkert fältdatum.
Bakgrund: Kamstrup FILE100004503_A_EN_08.2024 beskriver kurvbeteende framför absolut brusnivå, ny bestående ökning, gradvis ökning, återkommande förändringar, grannsamband, pump-/värmestörning samt kontroll av spolning, värme, rörarbete och ny pump före utryckning. Det är kvalitativa råd, inte numeriska gränser eller bevisad träffsäkerhet för LeakSök. Brusvärdet har ingen angiven fysisk enhet. Flöde ska ha datum, kan vara legitim förbrukning och fastställer inte läckans läge. Adressnärhet bevisar inte samma ledning.
Prioritera upprepade procentökningar mot varje mätares egen stabila referens före absolut nivå. 7 till 14 är +100 % av exportvärdet. Granska Gatukoll: väg flera oberoende adresser med gemensamma dagar tyngre än en ensam topp. Jämför med andra gator när underlag finns. Samstämmiga ökningar hos separata närliggande adresspunkter får motivera hypotes om gemensam läcka, även på huvudledning, men ställ den mot spolning, tryck/drift och värme. Kräv ledningsuppgifter och kontroll i fält innan en sådan koppling fastställs. Anta aldrig närhet bara för att flera mätare valts.
Svara kort på svenska. order ska innehålla varje caseId exakt en gång som föreslagen kontrollordning, inte riskprocent. Ge summary och gemensamma sharedChecks utan påhittade samband. cases ska vara en lista med exakt ett fall per valt caseId. Använd bara belägg-ID:n exakt som de står i underlaget, till exempel m1:e1. Högst sex välvalda belägg i evidenceIds. Varje fall ska ha giltiga evidenceIds; varje hypotes ska ange support och against som ID-listor (tom lista om belägg saknas) samt en konkret check som kan skilja orsakerna åt. Referera giltiga belägg från de valda fallen. Gemensamma hypoteser får hänvisa till båda mätarnas faktiska belägg; ID-prefixet anger vilken mätare källan gäller. Närhet måste ha separat stöd i relationsunderlaget. Högst två hypoteser och en till tre korta nästa kontroller per fall. nextChecks får aldrig vara tom: ange uppföljning även för säsong eller låg prioritet. Högst sex punkter i sharedChecks och limitations. Varje textfält högst 1 500 tecken. Förklara vad som skulle ändra bedömningen. Ingen fri chatt, inga verktyg eller externa datakällor. Nätets topologi, modellvariant, mätarstorlek, tryck och rörmaterial saknas.`;
const planPrompt=prompt+`\nFör kortlistan: prioritera det billigaste sättet att skilja de rimliga förklaringarna åt. Ange vad som ska observeras och vilket resultat som ändrar nästa steg. Vid gles historik: namnge vilken period eller jämförelse som faktiskt saknas. När en tidigare kontroll är gjord, föreslå bara en ny kontroll om du kan ange vad som ändrats och visa belägget. Ange de mest motiverade nästa kontrollerna först. Kortlistan gäller ledningsnätet: LEAK-kod betyder flöde efter mätaren (kundsidan), inte servis eller huvudledning, och mätare med LEAK-kod eller ständigt flöde (flerbostadshus, verksamheter) är redan bortsorterade lokalt. Föreslå därför inte kundkontakt som första kontroll. Belägg som börjar med "Smart koll" kommer från samma regler som appen: smygande ökning över månader, kommer och går, igen efter lagning, växer eller föll tillbaka sedan förra avläsningen, troligen inte läcka (mätarbyte, hela gatan samma dag, pumpmönster, säsong, störmiljö, DRY) och hur Kamstrup och LeakSök stämmer överens. Ett fall med "troligen inte läcka" ska få en kontroll som skiljer orsaken från en läcka innan utryckning. Smygande och återkommande ökningar ska inte avfärdas för att förändringen per dag är liten. Fältet today (Sedan igår) räknar hela arbetsytan: nya signaler, växer, föll tillbaka, slutade skicka, nya LEAK-koder, nya hos Kamstrup, smygande/återkommande och troligen inte läcka. Börja summary med en kort mening om det, med antalen som de står. Belägget "Gemensam ökning" kommer från appens samlade analys av alla mätare: fall med samma p-nyckel hör till samma grupp. För huvudledning? eller gemensam källa: föreslå en kontroll vid gruppens gemensamma startpunkt och lyssna utåt, inte ett besök per mätare. För enskild källa: servis (SV) eller installation vid just den adressen är rimligast. En låg nivå utesluter inte en viktig relativ ökning. Var försiktig vid nollnära referens eller en enda avläsningsdag. Var kort: högst 45 ord i varje falls sammanfattning, en hypotes, en konkret nästa kontroll och en kort osäkerhet. Ge verklig text i sharedChecks och limitations, inte fall-ID:n. Ge exakt ett fall för varje inskickad mätare. Påstå aldrig att du sett övriga mätare som bara passerat den lokala gallringen. Skillnader i rapporterat antal är inte läckor. En fältkontroll är ett förslag, och en ensam hög avläsning är inte en bekräftad läcka.
Minne mellan dagar: previousPlan och belägget "Föregående plan" visar vilka fall som fanns i förra planen, deras plats då och vilka beslut som registrerats sedan dess. Fall-ID:n är nya varje dag; jämför aldrig ID mellan dagar. Börja summary med vad som är nytt sedan föregående plan: antal nya fall, fall som står kvar och beslut som tillkommit. Ett utfall som registrerats sedan förra planen (läcka, lagad, falsklarm, säsong, känd störkälla) betyder att kontrollen är gjord: föreslå den inte igen. Ange i stället vad som återstår, eller vad i kurvan som skulle motivera en ny kontroll trots utfallet. En planerad åtgärd utan utfall (utryckning beslutad, kundkontakt, bevakas) ska inte föreslås en gång till; säg vad som saknas för att avsluta den. För fall som står kvar utan nytt beslut: säg att förslaget kvarstår och anta inte att kontrollen har gjorts. Hänvisa till belägget "Föregående plan" när bedömningen bygger på det. Saknas previousPlan eller är den null finns ingen tidigare plan: skriv då inget om gårdagen och hitta inte på historik.`;
module.exports={build,clean,schema,schemaFor,prompt,planPrompt,VERSION,PLAN_VERSION,PLAN_PROMPT_VERSION,MAX_CASES};
