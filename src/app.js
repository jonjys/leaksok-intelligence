/* LeakSök app: state, import, analysis orchestration and the work list UI.
   Analysis lives in engine.js; this file only presents and records decisions. */
(function () {
  const Engine = window.LeakEngine;
  const MeterView = window.LeakMeterView;
  const ReviewPlan = window.LeakReviewPlan;
  const History = window.LeakHistory;
  const Parse = window.LeakParse;
  const Chart = window.LeakChart;
  const Visits = window.LeakVisits;
  const LABEL_BACKUP_KEY = "leaksok-intelligence-labels";
  const PROFILE_KEY = "leaksok-intelligence-profile";
  const VIEW_KEY = "leaksok_workspace_view_v1";
  // Visningsläget (index.html?visning, src/demo-data.js): påhittade data i en
  // egen arbetsyta som aldrig sparas och aldrig blandas med en riktig profil.
  const DEMO = window.LEAKSOK_DEMO === true;
  const WIDE_LIST_KEY = "leaksok_wide_list_v1";

  // Inga verkliga mätare, adresser eller utfall i den publika koden. Beslut
  // som en äldre version lade in som "inbyggt facit" finns kvar i de profiler
  // och säkerhetskopior där de redan sparats.

  const LISTS = [
    { key: "today", label: "Nytt i dag", test: (m) => m.isNewToday, hint: "Nya signaler i senaste exporten" },
    { key: "fresh", label: "Nytt 14 dagar", test: (m) => isFresh(m), hint: "Misstänk och Åk ut som började de senaste 14 dagarna" },
    { key: "all", label: "Alla mätare", test: () => true, hint: "Hela nätet. Sök, markera några och välj Bara markerade för att se bara dem" },
    { key: "dispatch", label: "Åk ut", test: (m) => m.category === "dispatch", hint: "Mätare där analysen eller du bedömt att någon bör åka ut och kontrollera" },
    { key: "suspect", label: "Misstänk", test: (m) => m.category === "suspect_auto", hint: "Automatisk upptäckt" },
    { key: "worklist", label: "Arbetslista", test: (m) => state.tripList.some((e) => e.id === m.id), hint: "Mätarna du lagt i arbetslistan, oavsett status" },
    { key: "watch", label: "Bevaka", test: (m) => m.category === "watch", hint: "Din manuella lista" },
    { group: true, key: "customer_side", label: "Efter mätare", test: (m) => m.category === "customer_side", hint: "LEAK/BURST: flöde efter mätaren, kundens sida" },
    { group: true, key: "always_flow", label: "Ständigt flöde", test: (m) => m.category === "always_flow", hint: "LEAK-kod i de flesta exporter: vattnet går nästan alltid (höghus, verksamheter)", more: true },
    // Smart koll: sedan föregående export och mönster i kurvorna (src/insights.js).
    { group: true, key: "growing", label: "Växer sedan igår", test: (m) => hasInsight(m, "growing"), hint: "Ny topp över de senaste avläsningarna", more: true },
    { group: true, key: "quieted", label: "Föll tillbaka", test: (m) => hasInsight(m, "quieted"), hint: "Förhöjd nivå som föll tillbaka – lagad, avstängd eller tillfällig källa?", more: true },
    { group: true, key: "repaired_curve", label: "Lagade enligt kurvan", test: (m) => Boolean(m.repairs?.last), hint: "Förhöjd nivå som hållit i veckor och gått tillbaka. Kurvan visar ingen orsak: lagning, avstängning och ändrad förbrukning ser lika ut", more: true },
    { group: true, key: "stopped", label: "Slutat skicka", test: (m) => hasInsight(m, "stopped"), hint: "Ingen ny avläsning på 2–13 dagar", more: true },
    { group: true, key: "like_leak", label: "Liknar registrerade läckor", test: (m) => hasInsight(m, "like_known_leak"), hint: "Pågående ökning av ungefär samma storlek som dina registrerade läckor. Likhet i storlek är inget bevis", more: true },
    { group: true, key: "old_street", label: "Gamla mätare vid stigande gata", test: (m) => hasInsight(m, "old_meter_street"), hint: "Gamla mätare utan läcksignal på en gata där grannarna stiger. Läckan syns bara hos grannarna", more: true },
    { group: true, key: "new_outlier", label: "Nya mätare som avviker", test: (m) => hasInsight(m, "new_group_outlier"), hint: "Nya mätare på en gata som ligger tydligt över gatans median. Egen historik saknas, så gatans median är referensen", more: true },
    { group: true, key: "slow", label: "Smygande & återkommande", test: (m) => hasInsight(m, "creeping", "recurring", "releak", "repair_reopened"), hint: "Långsam ökning över månader, nivåer som kommer och går, igen efter lagning", more: true },
    { group: true, key: "not_leak", label: "Troligen inte läcka", test: (m) => ["dispatch", "suspect_auto", "confirmed", "watch"].includes(m.category) && (m.insights || []).some((i) => i.group === "not_leak"), hint: "Åk ut och Misstänk med en annan trolig förklaring: säsong, pump, mätarbyte, hela gatan, störmiljö, DRY", more: true },
    // LeakSök × Kamstrup (src/kamstrup-compare.js): samma grupper som jämförelsen.
    { group: true, key: "k_both", label: "Båda ser (LeakSök + Kamstrup)", test: (m) => hasInsight(m, "kamstrup_agree"), hint: "LeakSök flaggar och Kamstrup har rang eller ljudhändelse Läckage", more: true },
    { group: true, key: "k_leaksok", label: "Bara LeakSök", test: (m) => hasInsight(m, "we_first"), hint: "Kurvan stiger, Kamstrup har ingen rang eller ljudhändelse än", more: true },
    { group: true, key: "k_kamstrup", label: "Bara Kamstrup", test: (m) => hasInsight(m, "kamstrup_only", "acoustic_only"), hint: "Kamstrup flaggar men nivån står still i historiken", more: true },
    { group: true, key: "kamstrup", label: "Kamstrup säger annat", test: (m) => hasInsight(m, "kamstrup_only", "acoustic_only", "new_kamstrup", "new_acoustic"), hint: "Kamstrup flaggar men nivån står still, eller nytt från Kamstrup sedan igår", more: true },
    { key: "confirmed", label: "Läcka", test: (m) => m.category === "confirmed", hint: "Konstaterade läckor som väntar på lagning" },
    { key: "repaired", label: "Lagade", test: (m) => m.label?.type === "repaired", hint: "Läckor du registrerat som lagade. Appen lär sig av dem" },
    { key: "stable_high", label: "Stabilt hög", test: (m) => m.category === "stable_high", hint: "Hög men oförändrad nivå sedan länge", more: true },
    { key: "sparse_history", label: "Glest underlag", test: (m) => m.category === "sparse_history", hint: "För få avläsningar för en säker bedömning ännu", more: true },
    { group: true, key: "noise", label: "Störning / tillfällig", test: (m) => m.category === "noise", hint: "Toppar som gått tillbaka eller störs av omgivningen", more: true },
    { group: true, key: "seasonal", label: "Säsong", test: (m) => m.category === "seasonal" || m.season?.status === "possible" || m.season?.status === "verified", hint: "Möjliga och återkommande säsongsmönster; nya avvikelser behåller sin varning", more: true },
    { key: "learning", label: "Kort historik", test: (m) => m.category === "learning", hint: "Nya i appen: historiken är för kort för att bedöma", more: true },
    { key: "stale_contact", label: "Utan färsk avläsning", test: (m) => m.category === "stale_contact", hint: "Mätare som inte skickat värden på länge", more: true },
    { group: true, key: "ignored", label: "Ignorerade", test: (m) => m.category === "ignored", hint: "Mätare du valt att bortse från", more: true },
    { key: "hidden", label: "Dolda", test: () => true, hint: "Gömda mätare. De kommer tillbaka när tiden gått ut eller när du tar tillbaka dem", more: true },
  ];
  const LIST = Object.fromEntries(LISTS.map((l) => [l.key, l]));
  function hasInsight(m, ...codes) { return (m.insights || []).some((i) => codes.includes(i.code)); }
  // När började ökningen? Bara den ökning motorn godkände (upFinding) räknas:
  // en ökning inom mätarens eget mönster eller under Kamstrups långa snitt har
  // ingen start här. Nivåskifte: skiftdagen. Ny signal: den förhöjda
  // avläsningen. Gradvis ökning: där trenden börjar. En mätare som bara lyfts
  // av Kamstrups rang eller en kod är alltså inte "ny" för att historiken är kort.
  function onsetOf(m) {
    const f = m.upFinding;
    if (!f) return null;
    const at = f.type === "level_shift" ? f.onset?.at : f.type === "new_signal" ? f.now?.from : f.type === "trend" ? f.ref?.to : null;
    return at instanceof Date && !Number.isNaN(+at) ? at : null;
  }
  const FRESH_DAYS = 14;
  function isFresh(m) {
    if (!["dispatch", "suspect_auto"].includes(m.category)) return false;
    const at = onsetOf(m), latest = state.latestExport;
    return Boolean(at && latest && (latest - at) / 86400000 <= FRESH_DAYS);
  }
  const PRIMARY_LISTS = ["all", "dispatch", "suspect", "watch", "confirmed", "worklist"];

  const DEFAULT_HIDDEN = ["customer_side", "always_flow", "noise", "seasonal", "ignored"];
  const DECISIONS = [
    { type: "manual_dispatch", label: "Åk ut" },
    { type: "interesting", label: "Bevaka" },
    { type: "customer_contact", label: "Efter mätare / kontakta FÄ" },
    { type: "leak", label: "Läcka…", form: true },
    { type: "repaired", label: "Lagad…", form: true },
    { type: "seasonal", label: "Säsong / känd värmepanna" },
    { type: "known_noise", label: "Störning / falsklarm" },
    { type: "new_install", label: "Nya mätare (jämför med gatan)" },
    { type: "reset_baseline", label: "Nollställ…", form: true },
    { type: "ignored", label: "Ignorera" },
  ];
  const DECISION_FIELDS = ["shutoffDate", "shutoffResult", "meterKind", "shareNote", "material", "confirmedDate", "confirmedDateUncertain", "repairedDate", "lineType", "distanceMeters", "distanceUncertain", "valveToLeakMeters", "mapMarks", "resetAfter", "noiseTags", "notedDate"];

  const state = {
    files: [], labels: DEMO ? {} : loadLabelBackup(), tripList: [], profileId: null, profileName: null,
    areaSignals: [], coordinatesKey: "", reviewKey: "", prepared: null, cache: new Map(), meters: [], byId: new Map(), latestExport: null,
    list: "all", fieldLane: null, fieldLaneEffective: "ready", fieldCounts: { ready: 0, check: 0 },
    search: "", searchReturn: "", searchTotal: 0, sort: "suspicion", sortReverse: false, areas: new Set(), areaMode: "include", excluded: new Set(DEFAULT_HIDDEN),
    page: 1, pageSize: 50, onlyMarked: false, marked: new Set(), focusId: "", chartHidden: false, expanded: new Set(),
    view: readView(), importing: false, historyDirty: false, storageError: "", visible: [],
  };
  window.state = state; // read-only inspection in tests and the browser console

  const $ = (id) => document.getElementById(id);
  const wideList = $("wideList");
  function setWideList(wide) {
    wideList.setAttribute("aria-pressed", String(wide));
    document.body.classList.toggle("wide-list", wide);
  }
  try { setWideList(localStorage.getItem(WIDE_LIST_KEY) === "1"); } catch { /* standardbredd */ }
  wideList.addEventListener("click", () => {
    const wide = wideList.getAttribute("aria-pressed") !== "true";
    setWideList(wide);
    try { localStorage.setItem(WIDE_LIST_KEY, wide ? "1" : "0"); } catch { /* bara denna flik */ }
  });
  const els = {
    rail: $("rail"), brief: $("brief"), rows: $("rows"), search: $("search"), sort: $("sort"), area: $("areaFilter"),
    groupFilter: $("groupFilter"), groupFilterCount: $("groupFilterCount"), selection: $("selectionBar"), pager: $("pager"),
    pageSize: $("pageSize"), pageInfo: $("pageInfo"), prev: $("prevPage"), next: $("nextPage"), checkPage: $("checkPage"),
    focus: $("focus"), focusTitle: $("focusTitle"), focusMeta: $("focusMeta"), focusChart: $("focusChart"), map: $("map"), mapStatus: $("mapStatus"),
    fileInput: $("fileInput"), pickFiles: $("pickFiles"), importLine: $("importLine"), importStatus: $("importStatus"),
    importLog: $("importLog"), importLogSummary: $("importLogSummary"), importLogEntries: $("importLogEntries"),
    menu: $("contextMenu"), toast: $("toast"), worklistCount: $("worklistCount"),
    profileDialog: $("profileDialog"), profileForm: $("profileForm"), profileName: $("profileName"), profileCode: $("profileCode"),
    profileStatus: $("profileStatus"), profileTitle: $("profileTitle"), profileHelp: $("profileHelp"), profileButton: $("profileButton"),
    decisionDialog: $("decisionDialog"), decisionForm: $("decisionForm"), decisionTitle: $("decisionTitle"), decisionTarget: $("decisionTarget"),
    decisionFields: $("decisionFields"), decisionComment: $("decisionComment"), decisionError: $("decisionError"),
    chartDialog: $("chartDialog"), rulesDialog: $("rulesDialog"),
  };

  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  // Webbläsarens egna fel kommer ofta på engelska. Samma besked på svenska;
  // appens egna felmeddelanden är redan svenska och visas som de är.
  function errorText(error) {
    const name = error?.name || "";
    if (name === "QuotaExceededError") return "lagringsutrymmet på enheten är fullt. Spara en säkerhetskopia och frigör utrymme";
    if (name === "NotReadableError") return "filen kunde inte läsas. Är den öppen i ett annat program?";
    if (name === "NotFoundError") return "filen finns inte längre";
    if (name === "SecurityError" || name === "NotAllowedError") return "webbläsaren tillät inte åtkomsten";
    if (name === "InvalidStateError" || name === "UnknownError" || name === "VersionError") return "den lokala lagringen svarade inte. Ladda om sidan och försök igen";
    if (name === "AbortError") return "åtgärden avbröts";
    return error?.message || "okänt fel";
  }
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  const norm = (v) => String(v || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim();
  const num = Engine.fmtNum;
  // One set of five choices feeds the toolbar and the row menu.
  els.sort.innerHTML = MeterView.sortOptions.map(o => `<option value="${o.key}">${esc(o.label)}</option>`).join("");
  $("sortOptions").innerHTML = MeterView.sortOptions.map(o => `<button type="button" role="menuitemradio" aria-checked="false" data-sort-option="${o.key}"><span>${esc(o.label)}</span><i aria-hidden="true">✓</i></button>`).join("");

  // ---------------- storage ----------------
  function loadLabelBackup() {
    try { return { ...JSON.parse(localStorage.getItem(LABEL_BACKUP_KEY) || "{}") }; }
    catch { return {}; }
  }
  function readView() { try { return localStorage.getItem(VIEW_KEY) === "map" ? "map" : "list"; } catch { return "list"; } }
  function profileConfig() { try { return JSON.parse(localStorage.getItem(PROFILE_KEY) || "null"); } catch { return null; } }

  async function persist(full = false) {
    if (DEMO) { state.storageError = ""; return true; } // visningsläget sparar ingenting
    try { localStorage.setItem(LABEL_BACKUP_KEY, JSON.stringify(state.labels)); } catch { /* IndexedDB is primary */ }
    if (!state.profileId || !window.LeakStorage?.available) {
      state.storageError = "Historiken sparas inte i en lokal profil. Spara en säkerhetskopia.";
      renderSource();
      return false;
    }
    try {
      const snapshot = { files: state.files, labels: state.labels, tripList: state.tripList };
      const saveHistory = full || state.historyDirty;
      await (saveHistory ? LeakStorage.saveAll(state.profileId, snapshot) : LeakStorage.saveState(state.profileId, snapshot));
      if (saveHistory) state.historyDirty = false;
      state.storageError = "";
      renderSource();
      return true;
    } catch (error) {
      state.storageError = `Kunde inte spara lokalt: ${errorText(error)}`;
      toast(state.storageError);
      renderSource();
      return false;
    }
  }

  function hydrateFiles(files) {
    return (files || []).map((file) => {
      const stored = History.validDate(file.exportDate);
      const fromName = Parse.dateFromFileName(file.name);
      const exportDate = fromName && (!stored || fromName >= stored) ? fromName : stored || fromName;
      if (!exportDate) return null;
      return { ...file, exportDate, rows: (file.rows || []).map((row) => ({ ...row, exportDate, readAt: row.readAt ? new Date(row.readAt) : null })) };
    }).filter(Boolean);
  }

  // ---------------- profile ----------------
  async function hashCode(value) {
    if (window.crypto?.subtle) {
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
      return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
    }
    let hash = 0;
    for (let i = 0; i < value.length; i++) hash = ((hash << 5) - hash + value.charCodeAt(i)) | 0;
    return String(hash);
  }
  function randomSalt() {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  const profileKey = (name) => name.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "lokal";

  function showProfile() {
    if (state.importing || folderImport?.isBusy()) { toast("Vänta tills importen är klar innan du låser arbetsytan."); return; }
    // Låset skulle kasta ett svar som redan är betalt.
    if (window.LeakAI?.busy?.()) { toast("Vänta tills AI-granskningen är klar innan du låser arbetsytan."); return; }
    folderImport?.pause();
    window.LeakAI?.lock();
    const config = profileConfig();
    els.profileTitle.textContent = config ? "Öppna LeakSök" : "Skapa lokal profil";
    els.profileHelp.textContent = config ? "Ange din kod. Historik och beslut ligger kvar på denna enhet." : "Välj namn och en kod med minst fyra tecken för din lokala arbetsyta.";
    els.profileName.value = config?.name || "";
    els.profileName.readOnly = Boolean(config);
    els.profileCode.value = "";
    els.profileStatus.textContent = "";
    if (!els.profileDialog.open) els.profileDialog.showModal();
  }
  els.profileDialog.addEventListener("cancel", (e) => e.preventDefault());
  let missingOnLoad = 0;
  els.profileForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const name = els.profileName.value.trim();
    const code = els.profileCode.value;
    const config = profileConfig();
    if (!name || code.length < 4) { els.profileStatus.textContent = "Skriv namn och en kod med minst fyra tecken."; return; }
    const salt = config?.salt || randomSalt();
    const hash = await hashCode(`${name.toLowerCase()}|${code}|${salt}`);
    if (config && (config.name.toLowerCase() !== name.toLowerCase() || config.hash !== hash)) { els.profileStatus.textContent = "Fel kod."; return; }
    const next = config || { name, salt, hash, profileId: profileKey(name) };
    localStorage.setItem(PROFILE_KEY, JSON.stringify(next));
    state.profileId = next.profileId;
    state.profileName = next.name;
    els.profileButton.textContent = `Lås (${next.name})`;
    try {
      els.profileStatus.textContent = "Öppnar historik…";
      const snapshot = await LeakStorage.load(state.profileId);
      if (snapshot) {
        missingOnLoad = snapshot.missing || 0;
        state.files = hydrateFiles(snapshot.files);
        state.historyDirty = false;
        state.tripList = Array.isArray(snapshot.tripList) ? snapshot.tripList : [];
        const local = state.labels;
        state.labels = { ...(snapshot.labels || {}) };
        const time = (l) => Math.max(Date.parse(l?.at || "") || 0, Date.parse(l?.visibilityUpdatedAt || "") || 0, Date.parse(l?.commentAt || "") || 0, Date.parse(l?.visitsAt || "") || 0);
        for (const [id, label] of Object.entries(local)) if (time(label) > time(state.labels[id])) state.labels[id] = label;
      }
    } catch (error) {
      state.profileId = null;
      els.profileStatus.textContent = `Historiken kunde inte öppnas: ${errorText(error)}. Inget har skrivits över.`;
      return;
    }
    els.profileDialog.close();
    if (state.files.length) {
      setImportStatus(`Analyserar ${state.files.length} exporter…`);
      await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
    }
    reanalyze(true);
    if (state.files.length) setImportStatus(`${state.files.length} exporter i historiken · ${state.meters.length.toLocaleString("sv-SE")} mätare.`);
    if (missingOnLoad) {
      // Profilen öppnas ändå: beslut och arbetslista ska aldrig låsas ute.
      const text = `${missingOnLoad} sparade exporter saknades på enheten och kunde inte läsas. Importera dem igen eller återställ en säkerhetskopia.`;
      setImportStatus(`${state.files.length} exporter i historiken · ${text}`);
      toast(text);
      missingOnLoad = 0;
    }
    window.LeakAI?.onWorkspace();
    await folderImport.open(state.profileId);
  });

  // ---------------- import ----------------
  function tableFromWorkbook(buffer) {
    if (typeof XLSX === "undefined") throw Object.assign(new Error("Excel-läsaren är inte laddad; ladda om sidan eller använd CSV"), { temporary: true });
    const workbook = XLSX.read(buffer, { type: "array", cellDates: false });
    if (Parse.isOwnWorkbook(workbook.SheetNames)) throw new Error(Parse.OWN_EXPORT);
    for (const name of workbook.SheetNames) {
      const table = XLSX.utils.sheet_to_json(workbook.Sheets[name], { header: 1, defval: null, raw: true });
      if (Parse.findHeaderIndex(table) >= 0) return table;
    }
    throw new Error("hittade inget blad med Kamstrup-rubriker");
  }

  // background: mappimporten. Den lämnar statusraden orörd när inget nytt kom in.
  async function handleFiles(list, { background = false } = {}) {
    const files = [...list].filter((f) => /\.(xlsx|xls|csv)$/i.test(f.name));
    if (state.importing) { setImportStatus("En import pågår redan."); return { saved: false, accepted: [] }; }
    if (!files.length) { setImportStatus("Ingen Excel- eller CSV-fil vald."); return { saved: false, accepted: [] }; }
    state.importing = true;
    els.pickFiles.disabled = true;
    const previousStatus = els.importLine.hidden ? "" : els.importStatus.textContent;
    const warnings = [], errors = [], accepted = [], rejected = [];
    let added = 0, duplicates = 0, updated = 0, reviewAfter = false;
    const next = [...state.files];
    const signature = LeakComparison.fingerprint;
    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        setImportStatus(`Läser ${i + 1}/${files.length}: ${file.name}`);
        try {
          const table = /\.csv$/i.test(file.name) ? Parse.parseCsvRows(Parse.decodeCsv(await file.arrayBuffer())) : tableFromWorkbook(await file.arrayBuffer());
          const parsed = Parse.parseTable(table, { name: file.name, lastModified: file.lastModified });
          if (!parsed.rows.length) throw new Error("inga mätarrader hittades");
          const sig = signature(parsed.rows);
          const duplicateIndex = next.findIndex((f) => f.exportDate.getTime() === parsed.exportDate.getTime() && f.rows.length === parsed.rows.length && signature(f.rows) === sig);
          if (duplicateIndex >= 0) {
            duplicates++;
            const existing = next[duplicateIndex];
            let changed = false;
            const rows = LeakComparison.mergeRows(existing.rows, parsed.rows);
            changed = JSON.stringify(rows) !== JSON.stringify(existing.rows);
            // Copy, do not mutate: failed analysis can still roll back safely.
            // Ny revision: lagringen skriver då om just den här exporten.
            if (changed) { next[duplicateIndex] = { ...existing, rows, revision: (existing.revision || 0) + 1 }; updated++; }
            accepted.push(file.name);
            continue;
          }
          // A same-named file from another day, or with other content, is kept: history is never dropped.
          next.push({ name: file.name, exportDate: parsed.exportDate, exportDateSource: parsed.exportDateSource, importedAt: new Date().toISOString(), rows: parsed.rows });
          parsed.warnings.forEach((w) => warnings.push(`${file.name}: ${w}`));
          added++;
          accepted.push(file.name);
        } catch (error) {
          errors.push(`${file.name}: ${errorText(error)}`);
          // Ett läsfel eller en Excel-läsare som inte hunnit laddas är tillfälligt:
          // mappimporten försöker igen vid nästa kontroll. Bara filer som
          // faktiskt lästs och underkänts väntar tills de ändras.
          const temporary = error?.temporary || ["NotReadableError", "NotFoundError", "AbortError"].includes(error?.name);
          if (!temporary) rejected.push(file.name);
        }
      }
      const outcome = [added ? `${added} nya exporter` : "", updated ? `${updated} uppdaterade exporter` : "", duplicates && !updated ? `${duplicates} redan i historiken` : ""].filter(Boolean).join(" · ") || "Inga exporter kunde läsas";
      if (!added && !updated) {
        // Inget nytt: ingen ny analys av hela historiken. Osparad historik
        // från en tidigare import sparas ändå.
        const saved = state.historyDirty || state.storageError ? await persist(true) : true;
        if (background) setImportStatus(previousStatus);
        else setImportStatus(`${outcome} · ${state.meters.length.toLocaleString("sv-SE")} mätare. ${saved ? "Sparat på denna enhet." : state.storageError}${rhythmNote()}`);
        if (!background || errors.length) renderImportLog(warnings, errors);
        renderSource();
        return { saved, accepted: saved ? accepted : [], rejected, added, updated, duplicates, errors };
      }
      const previous = state.files;
      const previousDirty = state.historyDirty;
      state.files = next.sort((a, b) => a.exportDate - b.exportDate || a.name.localeCompare(b.name));
      state.historyDirty ||= Boolean(added || updated);
      setImportStatus("Analyserar…");
      await new Promise((r) => setTimeout(r, 0));
      try { reanalyze(true); }
      catch (error) {
        // Never keep (or save) an import the engine cannot analyse.
        state.files = previous;
        state.historyDirty = previousDirty;
        reanalyze(true);
        setImportStatus(`Importen avbröts, inget sparades: ${errorText(error)}`);
        return { saved: false, accepted: [] };
      }
      const saved = state.historyDirty || state.storageError ? await persist(true) : true;
      setImportStatus(`${outcome} · ${state.meters.length.toLocaleString("sv-SE")} mätare. ${saved ? "Sparat på denna enhet." : state.storageError}${rhythmNote()}`);
      renderImportLog(warnings, errors);
      renderSource();
      reviewAfter = saved;
      return { saved, accepted: saved ? accepted : [], rejected, added, updated, duplicates, errors };
    } finally {
      state.importing = false;
      els.pickFiles.disabled = false;
      els.fileInput.value = "";
      if (reviewAfter) window.LeakAI?.onWorkspace();
    }
  }
  // Måndag–fredag: helger är inte saknade dagar, men en saknad vardag nämns.
  function rhythmNote() { const n = window.LeakRhythm ? LeakRhythm.note(state.exportDays || []) : ""; return n ? ` ${n}` : ""; }
  function setImportStatus(text) { els.importLine.hidden = !text; els.importStatus.textContent = text; }
  function renderImportLog(warnings, errors) {
    els.importLogEntries.replaceChildren(...[...errors.map((e) => `Kunde inte läsa: ${e}`), ...warnings.map((w) => `Varning: ${w}`)].map((t) => { const li = document.createElement("li"); li.textContent = t; return li; }));
    els.importLog.hidden = !warnings.length && !errors.length;
    if (errors.length) els.importLog.dataset.errors = String(errors.length); else delete els.importLog.dataset.errors;
    els.importLog.open = false;
    els.importLogSummary.textContent = `Importlogg · ${warnings.length} varningar · ${errors.length} filer kunde inte läsas`;
  }

  // One source, one status. The directory handle stays local in IndexedDB.
  const folderSupported = typeof window.showDirectoryPicker === "function" && window.isSecureContext;
  const folderImport = LeakFolderImport.create({
    storage: LeakStorage,
    pickDirectory: folderSupported ? (options) => window.showDirectoryPicker(options) : null,
    onFiles: (files) => handleFiles(files, { background: true }),
    onStatus: renderSource,
    isReady: () => Boolean(state.profileId) && !els.profileDialog.open && !state.importing && !document.hidden,
  });
  function renderSource() {
    const source = folderImport.getStatus();
    const connected = ["connected", "scanning"].includes(source.phase);
    const needsPermission = source.phase === "permission";
    const button = $("folderButton");
    button.textContent = connected ? "Autoimport aktiv" : needsPermission ? "Återanslut mapp" : source.name ? "Mappimport" : "Anslut mapp";
    button.dataset.phase = source.phase;
    button.title = source.name ? `Exportmapp: ${source.name}` : "Läs nya exporter automatiskt från en mapp";
    const last = source.lastChecked ? new Intl.DateTimeFormat("sv-SE", { hour: "2-digit", minute: "2-digit" }).format(new Date(source.lastChecked)) : "";
    const message = connected ? `Automatisk import från ${source.name}${last ? ` · kontrollerad ${last}` : ""}` : source.message || (source.name ? `Mappimport pausad · ${source.name}` : "");
    $("sourceLine").hidden = !message && !state.storageError;
    $("sourceLine").classList.toggle("is-error", Boolean(state.storageError) || ["error", "permission"].includes(source.phase));
    $("sourceLine").replaceChildren();
    if (state.storageError) {
      const warning = document.createElement("span"); warning.textContent = state.storageError; $("sourceLine").append(warning);
    } else if (message) {
      const label = document.createElement("span"); label.textContent = message; $("sourceLine").append(label);
      if (needsPermission || source.phase === "error") {
        const action = document.createElement("button"); action.className = "link"; action.textContent = needsPermission ? "Tillåt läsning" : "Visa datakälla";
        action.addEventListener("click", () => { if (needsPermission) folderImport.resume(); else openSource(); });
        $("sourceLine").append(action);
      }
    }
    $("sourceStatus").textContent = !folderSupported ? "Automatisk mappimport stöds inte här. Använd Chrome eller Edge på dator, eller knappen Importera Excel." : source.name ? message : "Ingen exportmapp ansluten. Välj mappen där du sparar dina exporter.";
    $("sourceConnect").hidden = !folderSupported || needsPermission;
    $("sourceConnect").textContent = source.name ? "Byt exportmapp" : "Välj exportmapp";
    $("sourceResume").hidden = !needsPermission;
    $("sourceCheck").hidden = !source.name || needsPermission || source.phase === "paused";
    $("sourceDisconnect").hidden = !source.name;
    for (const id of ["sourceConnect", "sourceResume", "sourceCheck", "sourceDisconnect"]) $(id).disabled = folderImport.isBusy() || state.importing;
  }
  function openSource() { renderSource(); $("sourceDialog").showModal(); }
  $("folderButton").addEventListener("click", openSource);
  $("sourceConnect").addEventListener("click", async () => { await folderImport.connect(); renderSource(); });
  $("sourceResume").addEventListener("click", async () => { await folderImport.resume(); renderSource(); });
  $("sourceCheck").addEventListener("click", async () => { await folderImport.scan(); renderSource(); });
  $("sourceDisconnect").addEventListener("click", async () => {
    try { await folderImport.disconnect(); renderSource(); } catch (error) { toast(`Kunde inte koppla från: ${errorText(error)}`); }
  });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) folderImport.scan(); });
  window.addEventListener("focus", () => folderImport.scan());

  // ---------------- analysis ----------------
  let caseGeocoding = false;
  const caseLookups = new Set();
  function resolveCaseNeighbors() {
    if (caseGeocoding || !window.LeakMap?.resolvePositions) return;
    const ids = new Set();
    for (const c of state.leakCases || []) {
      if (!c.repairedDate || !["AV", "SV"].includes(c.lineType)) continue;
      for (const p of c.profiles) if (p.basis === "address" && p.before.sufficient && p.during.sufficient && p.after.sufficient) {
        ids.add(c.anchorId); ids.add(p.id);
      }
    }
    const pending = [...ids].map(id => state.byId.get(id)).filter(m => m && !LeakMap.cachedPosition(m) && !caseLookups.has(`${m.id}|${m.address}`)).slice(0, 12);
    if (!pending.length) return;
    pending.forEach(m => caseLookups.add(`${m.id}|${m.address}`));
    caseGeocoding = true;
    renderFocus();
    LeakMap.resolvePositions(pending).then(() => {
      caseGeocoding = false;
      reanalyze();
    }).catch(() => { caseGeocoding = false; renderFocus(); });
  }
  function reanalyze(filesChanged = false) {
    if (filesChanged || !state.prepared) state.prepared = Engine.prepare(state.files);
    const coords = window.LeakMap ? LeakMap.coordinates([...state.prepared.histories.values()]) : new Map();
    const result = Engine.analyzePrepared(state.prepared, state.labels, { cache: state.cache, coordinates: coords });
    state.meters = result.meters;
    state.areaSignals = result.areaSignals;
    state.pooledSignals = result.pooledSignals || { findings: [] };
    state.insights = result.insights || null;
    state.exportDays = result.exportDays || [];
    state.repairs = result.repairs || null;
    state.newMeters = result.newMeters || null;
    state.learned = result.learned || null;
    state.leakCases = result.leakCases;
    state.coordinatesKey = JSON.stringify([...coords].sort(([a], [b]) => a.localeCompare(b)));
    state.byId = new Map(result.meters.map((m) => [m.id, m]));
    // Gömd en vecka/månad/tills nivån ändras: kommer tillbaka av sig själv.
    if (expireHidden()) return reanalyze();
    state.latestExport = result.latestExport;
    state.reviewKey = ReviewPlan.contextKey(state.meters, { latestExport: state.latestExport, histories: state.prepared.histories,
      labels: state.labels, coordinatesKey: state.coordinatesKey });
    for (const id of [...state.marked]) if (!state.byId.has(id)) state.marked.delete(id);
    if (state.focusId && !state.byId.has(state.focusId)) state.focusId = "";
    render();
    window.LeakAI?.refreshContext();
    resolveCaseNeighbors();
    scheduleSelfCheck();
  }

  // Smart koll som helsida (dator): öppen panel täcker fönstret, sidan bakom står still.
  const wide = () => matchMedia("(min-width: 761px)").matches;
  const smartPanel = () => els.brief.querySelector(".area-signals");
  function syncSmartPage() { document.body.classList.toggle("sk-page", Boolean(smartPanel()?.open && wide())); }
  function closeSmartPage() { const p = smartPanel(); if (p?.open) { p.open = false; } syncSmartPage(); }
  document.addEventListener("toggle", (event) => { if (event.target.matches?.(".area-signals")) syncSmartPage(); }, true);
  addEventListener("resize", syncSmartPage);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && document.body.classList.contains("sk-page") && !document.querySelector("dialog[open]")) { closeSmartPage(); event.stopPropagation(); }
  });
  // Ett val i panelen (lista, mätare, karta) stänger den innan valet utförs; hoppmenyn gör det inte.
  document.addEventListener("click", (event) => {
    const t = event.target;
    if (!document.body.classList.contains("sk-page") || !t.closest) return;
    const jumpTo = t.closest("[data-jump]");
    if (jumpTo) { document.getElementById(jumpTo.dataset.jump)?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" }); return; }
    // Panelens egna val och alla klick utanför den (lista, markera, karta) stänger den.
    if (!t.closest(".area-signals") || t.closest(".area-signals button, .area-signals [data-list]")) closeSmartPage();
  }, true);

  // Din träffsäkerhet: spelar upp registrerade läckor i bakgrunden, ett fall i taget.
  let selfCheckTimer = 0, selfCheckKey = "";
  function scheduleSelfCheck() {
    if (!window.LeakSelfCheck) return;
    const wanted = LeakSelfCheck.casesOf(state.labels);
    const key = `${state.files.length}|${wanted.map((c) => `${c.id}:${c.date}`).join(",")}`;
    if (wanted.length < LeakSelfCheck.RULES.minCases) { state.selfCheck = null; selfCheckKey = ""; clearTimeout(selfCheckTimer); return; }
    if (key === selfCheckKey) return;
    selfCheckKey = key; clearTimeout(selfCheckTimer);
    const ctx = LeakSelfCheck.prepare(state.files, state.labels), done = [];
    const step = () => {
      if (selfCheckKey !== key) return;
      if (done.length < ctx.wanted.length) {
        try { done.push(LeakSelfCheck.replayCase(ctx, ctx.wanted[done.length], Engine)); } catch { done.push({ ...ctx.wanted[done.length], status: "skipped", reason: "kunde inte spelas upp" }); }
        selfCheckTimer = setTimeout(step, 0); return;
      }
      state.selfCheck = LeakSelfCheck.summarize(done);
      render();
    };
    selfCheckTimer = setTimeout(step, 600);
  }
  function selfCheckLine() {
    const c = state.selfCheck;
    return c?.enough ? `Din träffsäkerhet: ${c.seen} av ${c.tested} registrerade läckor syntes i förväg som Misstänk eller Åk ut (${c.share} %). Se Om analysen.` : "";
  }
  // Besöksutfall i Din träffsäkerhet: vad du noterade på plats. Ingen ändring
  // av analysen; "Ingen läcka hörd" före en senare registrerad läcka visas för
  // att den kan vara värd ett nytt besök nästa gång kurvan ser likadan ut.
  function visitSummaryHtml() {
    const v = Visits.summary(state.labels);
    if (!v.total) return `<h4>Fältbesök</h4><p class="hint">Registrera utfallet efter ett besök med <b>Läcka hittad</b>, <b>Ingen läcka hörd</b> eller <b>Ej åtkomst</b> i mätarens detaljer eller på Idag.</p>`;
    const later = v.heardThenLeak.map((x) => `<li>${esc(x.address)} · ingen läcka hörd ${esc(x.visit)} · läcka registrerad ${esc(x.leak)}</li>`).join("");
    return `<h4>Fältbesök</h4><p class="visit-summary">${v.total} besök på ${v.meters} mätare: <b>${v.counts.leak_found}</b> Läcka hittad · <b>${v.counts.no_leak}</b> Ingen läcka hörd · <b>${v.counts.no_access}</b> Ej åtkomst. Besöken ändrar inte bedömningen.</p>${later ? `<details><summary>Ingen läcka hörd, läcka registrerad senare (${v.heardThenLeak.length})</summary><ul>${later}</ul></details>` : ""}`;
  }
  function selfCheckHtml() {
    return selfCheckCoreHtml() + visitSummaryHtml();
  }
  function selfCheckCoreHtml() {
    const c = state.selfCheck;
    if (!c?.tested) return `<h3>Din träffsäkerhet</h3><p>Visas när minst ${LeakSelfCheck.RULES.minCases} läckor är registrerade som Konstaterad läcka eller Lagad.</p>`;
    const missed = c.missed.map((m) => `<li>${esc(m.address)} · läcka ${esc(m.date)} · högsta bedömning före: ${esc(Engine.CATEGORY[m.lastCategory]?.label || m.lastCategory || "–")}</li>`).join("");
    const seen = c.cases.filter((m) => m.status === "seen").map((m) => `<li>${esc(m.address)} · läcka ${esc(m.date)} · flaggad ${m.firstSeen.leadDays} dagar före (${esc(Engine.CATEGORY[m.firstSeen.category]?.label || m.firstSeen.category)})</li>`).join("");
    return `<h3>Din träffsäkerhet</h3><p>${c.seen} av ${c.tested} registrerade läckor syntes i förväg (${c.share} %). Varje läcka spelas upp dag för dag fram till datumet med samma regler som i dag, utan Kamstrups koder och rang. Sedd = Misstänk eller Åk ut någon gång de ${LeakSelfCheck.RULES.windowDays} dagarna före datumet. Siffran gäller dina registrerade fall, inte hur det går framöver.${c.skipped.length ? ` ${c.skipped.length} fall gick inte att pröva (för få exportdagar före datumet).` : ""}</p>${seen ? `<details><summary>Sedda i förväg (${c.seen})</summary><ul>${seen}</ul></details>` : ""}${missed ? `<details open><summary>Missade (${c.missed.length})</summary><ul>${missed}</ul></details>` : ""}`;
  }

  // ---------------- filtering ----------------
  const districtCache = new Map();
  function districtOf(m) {
    const key = `${m.area}|${m.address}`;
    if (!districtCache.has(key)) districtCache.set(key, Parse.districtOf(m.area, m.address));
    return districtCache.get(key);
  }
  const hidden = (m) => state.labels[m.id]?.hidden === true || (state.excluded.has(m.category) && state.labels[m.id]?.hidden !== false);

  function inArea(m) {
    return !state.areas.size || state.areas.has(districtOf(m)) === (state.areaMode === "include");
  }
  // En bekräftad läcka är ett aktivt ärende, inte en ny sökträff.
  function inScope(m, key) {
    if (!inArea(m)) return false;
    if (key === "confirmed") return m.category === "confirmed";
    return m.category !== "confirmed" || key === "worklist" || key === "hidden";
  }
  // Behåll analysen intakt. Visa bara grupper som kan markeras i sin helhet.
  function inSignalScope(signal) {
    return signal.ids.every(id => {
      const meter = state.byId.get(id);
      return meter && inScope(meter, "all");
    });
  }
  function inList(m, key) {
    if (!inScope(m, key)) return false;
    if (key === "hidden") return hidden(m);
    // Arbetslistan är ditt eget urval: dolda och filtrerade kategorier visas ändå.
    if (key === "worklist") return LIST.worklist.test(m);
    if (state.labels[m.id]?.hidden === true) return false;
    if (state.excluded.has(m.category) && state.labels[m.id]?.hidden !== false && !LIST[key]?.group) return false;
    return LIST[key].test(m);
  }

  let indexedMeters, searchMeters;
  function visibleRows() {
    if (indexedMeters !== state.meters) {
      searchMeters = MeterView.searchIndex(state.meters, LeakAddressIndex.parseAddress);
      indexedMeters = state.meters;
    }
    if (state.onlyMarked && !state.marked.size) state.onlyMarked = false;
    if (state.onlyMarked) {
      // Bara de markerade: tvärs över sökningar och filter, i vald sortering.
      const picked = [...state.marked].map(id => state.byId.get(id)).filter(m => m && inScope(m, state.list));
      state.searchTotal = 0;
      return picked.sort(MeterView.comparator(state.sort, state.sortReverse, districtOf));
    }
    const scoped = searchMeters(state.search).filter(m => inScope(m, state.list));
    const searchable = m => m.category !== "confirmed" && state.labels[m.id]?.hidden !== true;
    const searching = /[^\s,;]/.test(state.search);
    const showAll = searching && state.list === "all" && state.searchReturn;
    state.searchTotal = searching ? scoped.filter(searchable).length : 0;
    const order = MeterView.comparator(state.sort, state.sortReverse, districtOf);
    if (showAll) return scoped.filter(searchable).sort(order);
    if (state.list !== "dispatch") return scoped.filter(m => inList(m, state.list)).sort(order);
    const ready = scoped.filter(m => inList(m, "dispatch"));
    const check = scoped.filter(m => !hidden(m) && ReviewPlan.fieldCheck(m, state.labels));
    state.fieldCounts = { ready: ready.length, check: check.length };
    state.fieldLaneEffective = state.fieldLane || (!ready.length && check.length ? "check" : "ready");
    if (state.fieldLaneEffective === "ready") return ready.sort(order);
    const short = ReviewPlan.fieldPreview(check);
    return state.sort === "suspicion" ? (state.sortReverse ? short.reverse() : short) : short.sort(order);
  }

  // ---------------- render ----------------
  function render() {
    // Vanliga markeringar följer med mellan sökningar. Avstängda områden och
    // flyttade läckor ska inte läggas tillbaka som extra kartpunkter.
    const allowed = id => state.byId.has(id) && inScope(state.byId.get(id), state.list);
    for (const id of state.marked) if (!allowed(id)) state.marked.delete(id);
    if (state.focusId && !allowed(state.focusId)) state.focusId = "";
    document.body.dataset.view = state.view;
    document.querySelectorAll("[data-view]").forEach((b) => b.tagName === "BUTTON" && b.setAttribute("aria-pressed", String(b.dataset.view === state.view)));
    state.visible = visibleRows();
    const scope = $("searchScope");
    const outside = state.searchTotal - state.visible.length;
    scope.hidden = !state.searchTotal || ["confirmed", "hidden", "worklist"].includes(state.list)
      || (outside <= 0 && !state.searchReturn);
    scope.textContent = state.searchReturn ? "Tillbaka" : "Visa alla " + state.searchTotal;
    scope.title = state.searchReturn ? "Återgå till " + LIST[state.searchReturn].label : "Visa alla sökträffar i området, även filtrerade grupper. Manuellt gömda mätare förblir dolda.";
    const pages = Math.max(1, Math.ceil(state.visible.length / state.pageSize));
    state.page = Math.min(Math.max(1, state.page), pages);
    renderRail();
    renderBrief();
    renderAreas();
    renderTable();
    renderSelection();
    renderPager(pages);
    renderFocus();
    if (els.chartDialog.open && $("chartDialogDetail").dataset.id) {
      const open = state.byId.get($("chartDialogDetail").dataset.id);
      if (open) $("chartDialogDetail").innerHTML = detailHtml(open);
    }
    els.worklistCount.textContent = String(state.tripList.filter((e) => state.byId.has(e.id)).length);
    window.LeakField?.render();
    refreshRound();
  }

  function renderRail() {
    const counts = Object.fromEntries(LISTS.map((l) => [l.key, 0]));
    for (const m of state.meters) for (const l of LISTS) if (inList(m, l.key)) counts[l.key]++;
    const icons = {
      all:"M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
      dispatch:"M3 11 21 3l-8 18-2-8z",
      suspect:"M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0 M15 15l6 6 M6 10h2l2-3 2 6 1-3h2",
      watch:"M2 12Q12 -3 22 12Q12 27 2 12Z M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
      confirmed:"M12 2C10 6 5 10 5 14a7 7 0 1 0 14 0C19 10 14 6 12 2Z M9 15q0 2 2 2",
      worklist:"M3 6l2 2 3-4 M3 13l2 2 3-4 M11 6h10M11 13h10M11 20h10",
    };
    const icon = key => `<svg aria-hidden="true" class="rail-icon" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${icons[key] || "M3 7h18M3 17h18M8 4v6M16 14v6"}"/></svg>`;
    const button = l => `<button type="button" data-list="${l.key}" aria-label="${esc(l.label)} (${counts[l.key]})" aria-pressed="${state.list === l.key}" title="${esc(l.hint || l.label)}">${icons[l.key] ? icon(l.key) : ""}<span>${esc(l.label)}</span><b>${counts[l.key].toLocaleString("sv-SE")}</b></button>`;
    const main = PRIMARY_LISTS.map(key => LIST[key]);
    const more = LISTS.filter(l => !PRIMARY_LISTS.includes(l.key));
    const activeMore = more.find(l => l.key === state.list);
    const moreOpen = !!els.rail.querySelector(".rail-more[open]");
    const option = l => `<option value="${l.key}"${state.list === l.key ? " selected" : ""}>${esc(l.label)} (${counts[l.key]})</option>`;
    const extra = ["today","customer_side","always_flow","repaired","seasonal","stale_contact","hidden"];
    const group = (title, items) => `<optgroup label="${title}">${items.map(option).join("")}</optgroup>`;
    const history = ["fresh","growing","quieted","stopped","learning","sparse_history","stable_high"];
    const filters = group("Historik", history.map(k=>LIST[k])) + group("Analys och beslut", more.filter(l=>!history.includes(l.key) && !extra.includes(l.key)));
    els.rail.innerHTML = `
      <div class="rail-lists">${main.map(button).join("")}</div>
      <details class="rail-more"${moreOpen ? " open" : ""}><summary aria-label="Fler listor" class="${activeMore ? "has-filter" : ""}">${icon()}<span>Fler filter</span></summary>
        <div class="rail-lists"><select id="insightSelect" aria-label="Historik, analys och beslut"><option value="">Analys & historik</option>${filters}</select>${extra.map(k=>button(LIST[k])).join("")}</div></details>
      <label class="rail-select"><span class="sr-only">Lista</span><select id="listSelect">${main.map(option).join("")}${activeMore ? option(activeMore) : ""}</select></label>`;
  }

  function streetChart(signal) {
    const { comparison, priority, uncertain } = signal.street;
    const rows = [...signal.members].sort((a,b) => (b.pct ?? -1) - (a.pct ?? -1));
    const max = Math.max(1, ...rows.map(m => Math.min(2, m.pct || 0)));
    const evidence = comparison ? `Andra gator i området: ${comparison.rising} av ${comparison.total} adresser steg samtidigt.`
      : "För få jämförbara adresser på andra gator.";
    const hint = signal.broad || uncertain ? "Kontrollera drift, värme och spolning först."
      : priority ? "Börja vid mittadressen ovan och jämför åt båda håll. Kontrollera även drift och spolning."
      : signal.stage === "early" ? "Följ nästa avläsning." : "Jämför med grannarnas kurvor.";
    return `<div class="street-compare">
      <div class="street-caption"><strong>Mot egen referens</strong><span>Median före → efter</span></div>
      <div class="street-rows">${rows.map(m => `<div class="street-row">
        <span>${esc(m.address)}</span>
        <span>${num(m.baseline)} → ${num(m.current)}</span>
        <span class="street-track" aria-hidden="true"><i style="width:${100 * Math.min(2, m.pct || 0) / max}%"></i></span>
        <strong>${m.pct == null ? "–" : esc(Engine.fmtPct(m.pct))}</strong>
      </div>`).join("")}</div>
      <div class="street-caption"><span>${esc(evidence)}</span>${max === 2 ? "<span>Stapeltak +200 %</span>" : ""}</div>
      <p>${hint}</p>
    </div>`;
  }

  function areaSignalHtml(signal, detailed = false) {
    const stage = signal.stage === "early" ? "Preliminär" : "Upprepad ökning";
    const stats = signal.stats, near = signal.neighborhood;
    return `<div class="area-signal${signal.broad ? " is-broad" : signal.street?.priority ? " is-street" : ""}">
      <div class="area-signal-head"><div><b>${esc(signal.anchorAddress)}</b><span class="sub">${esc(stage)} · ${signal.count} mätare / ${signal.buildingCount} adresser · ${esc(Engine.fmtPeriod(signal.onsetFrom, signal.onsetTo, state.latestExport?.getFullYear()))}</span></div><span class="area-kind">${signal.broad ? "Kontrollera drift" : signal.street?.priority ? "Huvudledning?" : signal.subtle ? "Liten gemensam ökning" : "Gemensam ökning"}</span></div>
      ${stats ? `<div class="area-metrics"><div><strong>${esc(Engine.fmtSigned(stats.medianDelta))}</strong><span>medianökning i nivå</span></div><div><strong>${stats.medianPct == null ? "–" : esc(Engine.fmtPct(stats.medianPct))}</strong><span>mot egen referens</span></div><div><strong>${stats.simultaneousDays}</strong><span>gemensamma avläsningsdagar</span></div><div><strong>${near.rising} / ${near.total}</strong><span>adresser med samma ökning nära startpunkten</span></div></div>` : ""}
      <p>${esc(signal.summary)} ${signal.basis === "position" ? `Högst ca ${signal.diameterMeters} m mellan kartpunkterna.` : "Närhet enligt adress – kartpositioner behöver verifieras."}</p>
      ${signal.broad ? '<p class="area-drift">Många i urvalet stiger samtidigt. Kontrollera gemensam drift och säsong först.</p>' : ""}
      ${signal.street && !detailed ? streetChart(signal) : ""}
      <div class="street-actions"><button type="button" class="primary" data-street-map="${esc(signal.id)}">Visa grupp på karta</button>
      <button type="button" class="secondary" data-area-signal="${esc(signal.id)}">Markera ${signal.count} mätare</button></div>
      ${detailed ? `<p>${esc(signal.action)}</p>${list(signal.notes)}<ul class="area-members">${signal.members.map((m) => `<li><button type="button" class="link" data-focus="${esc(m.id)}">${esc(m.address)}</button>: ${num(m.baseline)} → ${num(m.current)} (${m.pct == null ? "ingen procent" : Engine.fmtPct(m.pct)}) · ${m.readings} avläsningsdagar · referens ${esc(Engine.fmtPeriod(m.from, m.beforeTo, state.latestExport?.getFullYear()))}</li>`).join("")}</ul>` : ""}
    </div>`;
  }

  function renderBrief() {
    if (!state.files.length) {
      els.brief.innerHTML = `<div class="brief-empty"><p class="eyebrow">Från signal till åtgärd</p><h2>Se förändringen. Hitta nästa kontroll.</h2><p>Jämför dina Kamstrup-exporter med mätarens egen historik. Få en prioriterad lista, se utvecklingen på kartan och ta arbetslistan med ut.</p><div class="empty-actions"><button type="button" class="primary" data-act="source">Anslut exportmapp</button><button type="button" class="secondary" data-act="import">Importera Excel</button></div><p class="small">Historik och beslut sparas på den här enheten. Du kan börja med en fil och bygga historiken över tid.</p></div>`;
      return;
    }
    const areaOpen = els.brief.querySelector(".area-signals")?.open;
    const report = Engine.morning(state.meters.filter(inArea), state.labels, state.latestExport);
    const exportAt = state.latestExport;
    const ageHours = exportAt ? (Date.now() - exportAt.getTime()) / 3600000 : Infinity;
    const time = exportAt ? `${Engine.fmtDate(exportAt, true)} ${String(exportAt.getHours()).padStart(2, "0")}:${String(exportAt.getMinutes()).padStart(2, "0")}` : "okänt";
    const freshCount = state.meters.filter((m) => inList(m, "fresh")).length;
    els.brief.innerHTML = `
      <div class="brief-row">
        <div class="brief-heading"><p class="page-eyebrow">${esc(state.onlyMarked ? "Bara markerade" : "Lista")}</p><h2>${esc(LIST[state.list]?.label || "Alla mätare")}<span class="page-count" aria-label="${state.visible.length} mätare">${state.visible.length.toLocaleString("sv-SE")}</span></h2>${LIST[state.list]?.hint ? `<p class="page-hint">${esc(LIST[state.list].hint)}</p>` : ""}<p class="brief-date${ageHours > 30 ? " is-old" : ""}">${ageHours > 30 ? "Äldre export" : "Export"} <b>${esc(time)}</b><span> · ${state.insights ? `Sedan ${esc(window.LeakRhythm ? LeakRhythm.since(state.exportDays) : "igår")}: ${esc(state.insights.headline)}` : `${report.newToday.length.toLocaleString("sv-SE")} nya signaler i dag`}</span></p></div>
        <div class="brief-stats" role="group" aria-label="Lägesbild"><button type="button" class="s-red" data-list="dispatch"><b>${report.dispatch.toLocaleString("sv-SE")}</b><span>Åk ut</span></button>
          <button type="button" class="s-amber" data-list="fresh"><b>${freshCount.toLocaleString("sv-SE")}</b><span>Nytt 14 dagar</span></button>
          <button type="button" class="s-ink" data-list="today"><b>${report.newToday.length.toLocaleString("sv-SE")}</b><span>Nytt i dag</span></button></div>
        <div class="daily-tile"><button type="button" data-round id="startRound"><strong>Dagens runda</strong><span id="roundCount"></span></button><div class="round-ai"><small id="dailyStatusLine">Från mätdata till nästa kontroll</small><button type="button" class="primary" id="dailyButton">Granska idag</button></div></div>
      </div>`;
    if (state.list === "dispatch") {
      const { ready, check } = state.fieldCounts, lane = state.fieldLaneEffective;
      let note = "Inga kontrollförslag matchar nuvarande sökning och filter.";
      if (check) note = lane === "check"
        ? `Visar ${Math.min(check, ReviewPlan.FIELD_PREVIEW)} av ${check} förslag. Olika områden och adresser visas först. Granska underlaget innan du åker ut.`
        : "Kontrollera först visar vilka uppgifter som saknas inför fältbesök.";
      els.brief.insertAdjacentHTML("beforeend", `<div class="field-overview"><div><b>${ready ? `${ready} redo för fältkontroll` : "Inga redo för fältkontroll i urvalet"}</b><p>${note}</p></div><div class="field-lanes" role="group" aria-label="Fältberedskap"><button type="button" data-field-lane="ready" aria-pressed="${lane === "ready"}">Åk ut <b>${ready}</b></button><button type="button" data-field-lane="check" aria-pressed="${lane === "check"}">Kontrollera först <b>${check}</b></button></div></div>`);
    }
    const accuracy = selfCheckLine();
    if (state.list === "seasonal") {
      const verified = state.visible.filter(m => m.season?.status === "verified" || m.label?.type === "seasonal").length;
      const possible = state.visible.filter(m => m.season?.status === "possible" && m.label?.type !== "seasonal").length;
      els.brief.insertAdjacentHTML("beforeend", `<p class="season-notice">${verified} återkommande eller manuellt markerade · ${possible} möjliga säsongsmönster i urvalet. Möjlig säsong är en jämförelse mellan varma och kalla månader. Nya avvikelser behåller sin varning.</p>`);
    }
    // En enda panel för allt som stiger tillsammans: samlade grupper
    // (huvudledning?/gemensam källa?), enskilda källor (SV?) och Områdeskollen.
    const findings = (state.pooledSignals?.findings || []).filter(inSignalScope);
    const areaSignals = state.areaSignals.filter(inSignalScope);
    const pooledGroups = findings.filter((f) => f.type !== "single_source");
    const pooledSingles = findings.filter((f) => f.type === "single_source").length;
    const smartLists = state.insights ? ["growing", "quieted", "stopped", "slow", "not_leak", "kamstrup", "new_outlier", "like_leak", "old_street"].map((key) => [key, state.meters.filter((m) => inList(m, key)).length]).filter(([, n]) => n) : [];
    if (pooledGroups.length || pooledSingles || areaSignals.length || smartLists.length || accuracy) {
      const label = { main_line: "Huvudledning?", shared_source: "Gemensam källa?", area_change: "Driftändring" };
      const topPooled = pooledGroups[0], topArea = areaSignals[0];
      const areaPreview = topArea?.street?.priority
        ? `Huvudledning? ${topArea.anchorAddress} · ${Engine.fmtPct(topArea.stats.medianPct)} · ${topArea.buildingCount} adresser`
        : topArea ? topArea.stats ? `${Engine.fmtSigned(topArea.stats.medianDelta)} i nivå · ${topArea.stats.medianPct == null ? "referens 0" : Engine.fmtPct(topArea.stats.medianPct)} · ${topArea.buildingCount} adresser` : topArea.anchorAddress : "";
      const smartCount = smartLists.filter(([k]) => ["slow", "not_leak", "kamstrup", "new_outlier", "like_leak", "old_street"].includes(k)).reduce((n, [, v]) => n + v, 0);
      const parts = [
        areaSignals.length ? `Gatukoll · ${areaSignals.length}` : "",
        smartLists.length || accuracy ? `Smart koll${smartCount ? ` · ${smartCount}` : ""}` : "",
        pooledGroups.length || pooledSingles ? `Gemensamma ökningar · ${pooledGroups.length}${pooledSingles ? ` · ${pooledSingles} enskilda (SV?)` : ""}` : "",
      ].filter(Boolean).join(" · ");
      const preview = topArea?.street?.priority ? areaPreview : topPooled ? `${label[topPooled.type]} ${topPooled.peak.address}` : areaPreview || (pooledSingles ? "Enskilda källor" : "Läckmönster och troliga förklaringar");
      const smartHtml = smartLists.length ? `<div class="smart-chips" role="group" aria-label="Smart koll">${smartLists.map(([key, n]) => `<button type="button" class="smart-chip chip-${key}" data-list="${key}" title="${esc(LIST[key].hint || "")}"><b>${n.toLocaleString("sv-SE")}</b> ${esc(LIST[key].label)}</button>`).join("")}</div>` : "";
      const pooledHtml = pooledGroups.length || pooledSingles ? `<div class="area-signal-list pooled-signals">${pooledGroups.map((f) => `<div class="area-signal"><div class="area-signal-head"><div><b>${esc(label[f.type])} · ${esc(f.peak.address)}</b><span class="sub">${f.risingBuildings} adresser · sedan ${esc(f.onset)} · styrka ${String(f.strength).replace(".", ",")}${f.pattern === "growing" ? " · växer" : ""}</span></div></div><p>${esc(f.summary)}</p><p>${esc(f.action)}</p><button type="button" class="secondary" data-pooled="${esc(f.id)}">Markera ${f.ids.length} och visa på kartan</button></div>`).join("")}${pooledSingles ? `<p class="small">Enskilda källor: ${pooledSingles} mätare stiger tydligt medan grannarna är oförändrade. Pekar på servis (SV), ventil eller fastighet. De är märkta "Enskild källa · SV?" i listan.</p>` : ""}</div>` : "";
      const primary = areaSignals.slice(0, 5), extra = areaSignals.slice(5);
      const areaHtml = areaSignals.length ? `<div class="area-signal-list">${primary.map((signal) => areaSignalHtml(signal)).join("")}${extra.length ? `<details class="area-more"><summary>Visa ${extra.length} fler områden</summary>${extra.map((signal) => areaSignalHtml(signal)).join("")}</details>` : ""}</div>` : "";
      // Enskilda källor (SV?) som egna kort: en mätare stiger medan grannarna står still.
      const singles = findings.filter((f) => f.type === "single_source");
      const singlesHtml = singles.length ? `<div class="area-signal-list single-sources">${singles.map((f) => `<div class="area-signal"><div class="area-signal-head"><div><b>${esc(f.peak.address)}</b><span class="sub">${esc(String(f.peak.base).replace(".", ","))} → ${esc(String(f.peak.current).replace(".", ","))} · sedan ${esc(f.onset)} · ${f.neighborBuildings} grannhus oförändrade</span></div></div><p>${esc(f.action)}</p><button type="button" class="secondary" data-focus="${esc(f.peak.id)}">Visa mätaren</button></div>`).join("")}</div>` : "";
      const sections = [
        areaSignals.length ? ["sk-area", "Gatukoll · samtidiga ökningar", areaHtml] : null,
        smartHtml ? ["sk-smart", "Smart koll", smartHtml] : null,
        pooledGroups.length ? ["sk-pooled", "Gemensamma ökningar", pooledHtml.replace(/<p class="small">Enskilda källor:[^]*?<\/p>/, "")] : null,
        singles.length ? ["sk-single", "Enskilda källor (SV?)", singlesHtml] : null,
      ].filter(Boolean);
      const jump = sections.length > 1 ? `<nav class="sk-jump" aria-label="Hoppa till">${sections.map(([id, title]) => `<button type="button" data-jump="${id}">${esc(title)}</button>`).join("")}</nav>` : "";
      els.brief.insertAdjacentHTML("beforeend", `<details class="area-signals"${areaOpen ? " open" : ""}><summary><span>${esc(parts)}</span><b>${esc(preview)}</b><span class="sk-close" aria-hidden="true">Stäng ✕</span></summary>${accuracy ? `<p class="season-notice self-check">${esc(accuracy)}</p>` : ""}${jump}${sections.map(([id, title, html]) => `<section class="sk-section" id="${id}"><h3 class="sk-title">${esc(title)}</h3>${html}</section>`).join("")}</details>`);
      syncSmartPage();
    }
    syncSmartPage();
    window.LeakAI?.refreshBadge();
  }

  function renderAreas() {
    if (!els.area.childElementCount) {
      els.area.innerHTML = [...Parse.DISTRICTS.map(([n]) => n), "Övrigt"].map(v =>
        `<label><input type="checkbox" value="${esc(v)}">${esc(v)}</label>`).join("");
    }
    const excluded = state.areaMode === "exclude";
    const chosen = [...state.areas];
    const prefix = excluded ? "Alla utom " : "";
    $("areaLabel").textContent = !chosen.length ? "Alla områden" : prefix + (chosen.length === 1 ? chosen[0] : chosen.length + " områden");
    $("areaLabel").title = chosen.length ? prefix + chosen.join(", ") : "Alla områden";
    $("areaMenu").classList.toggle("filtered", !!chosen.length);
    for (const b of $("areaMenu").querySelectorAll(".area-mode button")) b.setAttribute("aria-pressed", String(b.dataset.areas === state.areaMode));
    for (const box of els.area.querySelectorAll("input")) box.checked = state.areas.has(box.value);
    els.search.value !== state.search && document.activeElement !== els.search && (els.search.value = state.search);
    els.sort.value = state.sort;
    els.pageSize.value = String(state.pageSize);
    const shown = DEFAULT_HIDDEN.length - state.excluded.size;
    els.groupFilterCount.textContent = shown ? `(${shown} visas)` : "";
    els.groupFilter.querySelectorAll("input").forEach((i) => { i.checked = !state.excluded.has(i.value); });
  }

  const COPY_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="9" rx="1.5"/><path d="M10.5 3.5v-1a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h1"/></svg>';
  for (const id of ["focusCopy", "chartCopy"]) document.getElementById(id).innerHTML = COPY_ICON;
  function copyButton(m) {
    return `<button type="button" class="copy-addr" data-copy="${esc(m.id)}" title="Kopiera adress" aria-label="Kopiera adress ${esc(shortAddress(m))}">${COPY_ICON}</button>`;
  }
  function shortAddress(m) { return String(m.address || m.id).replace(/\s+\d{3}\s?\d{2}$/, ""); }

  function changeHtml(m) {
    const baselineSort = state.sort === "baseline";
    const c = baselineSort ? (m.finding?.ref && m.finding?.now && m.finding.delta != null ? {
      from: m.finding.ref.level, delta: m.finding.delta, pct: m.finding.pct,
      fromDate: m.finding.ref.to,
    } : null) : m.changePrev;
    if (!m.latest) return `<span class="muted">Inga avläsningar</span>`;
    const old = m.latest.ageDays >= Engine.RULES.oldDays;
    const value = `<span class="val">${num(m.latest.value)}</span><span class="date${old ? " old" : ""}" title="Avläsningsdatum">${esc(Engine.fmtDate(m.latest.date))}${old ? ` · ${m.latest.ageDays} d` : ""}</span>`;
    if (!c) return `${value}<span class="chg muted">${baselineSort ? "jämförelse saknas" : "ingen tidigare"}</span>`;
    const dir = c.delta > 0 ? "up" : c.delta < 0 ? "down" : "flat";
    const pct = c.pct != null ? Engine.fmtPct(c.pct) : c.from === 0 ? "ingen %, från 0" : "–";
    return `${value}<span class="chg ${dir}" title="${baselineSort ? "Mot jämförelsenivå" : "Sedan föregående avläsning"} ${esc(Engine.fmtDate(c.fromDate))}: ${num(c.from)}">${Engine.fmtSigned(c.delta)} (${pct})</span><span class="sub">från ${num(c.from)} · ${esc(Engine.fmtDate(c.fromDate))}</span>`;
  }

  // Viktigaste Smart koll-fynden först: läckmönster, sedan troligen inte läcka,
  // förändring sedan igår och Kamstrup. Högst två per rad.
  const SMART_ORDER = ["leak", "not_leak", "change", "kamstrup", "scale"];
  function smartTags(m, max = 2) {
    return (m.insights || []).filter((i) => i.code !== "new_signal" && i.code !== "we_first")
      .sort((a, b) => SMART_ORDER.indexOf(a.group) - SMART_ORDER.indexOf(b.group)).slice(0, max);
  }

  function rowHtml(m) {
    const marked = state.marked.has(m.id);
    const expanded = state.expanded.has(m.id);
    const field = state.list === "dispatch" ? m.field || (ReviewPlan.fieldCheck(m, state.labels) ? { state: "check", reason: m.areaSignal.action } : null) : null;
    const tags = [];
    if (m.excel.interestRank) tags.push(`<span class="tag" title="Kamstrups mätare av intresse i exporten ${esc(Engine.fmtDate(m.excel.exportDate, true))}">Kamstrup · rang ${m.excel.interestRank}</span>`);
    if (m.learnedLeakMatch) tags.push(`<span class="tag area-tag">Likt tidigare ${esc(m.learnedLeakMatch.lineType)}-läcka</span>`);
    if (m.areaSignal?.street?.priority) tags.push(`<span class="tag area-tag">Gatukoll · ${m.areaSignal.buildingCount} adresser · ${esc(Engine.fmtPct(m.areaSignal.stats.medianPct))}</span>`);
    else if (m.areaSignal) tags.push(`<span class="tag area-tag">Områdessignal · ${m.areaSignal.count} mätare</span>`);
    if (m.pooledSignal) tags.push(`<span class="tag area-tag">${{ main_line: "Huvudledning?", shared_source: "Gemensam källa?", area_change: "Driftändring", single_source: "Enskild källa · SV?" }[m.pooledSignal.type] || "Område"}${m.pooledSignal.role === "peak" && m.pooledSignal.type !== "single_source" ? " · störst här" : ""}</span>`);
    if (m.season?.status === "possible") tags.push('<span class="tag season-tag" title="Skillnad mellan varma och kalla månader. Återkommande säsong är ännu inte verifierad; nya ökningar behåller sin varning.">Möjlig säsong</span>');
    if (m.label?.type) tags.push(`<span class="tag manual">${esc(Engine.LABELS[m.label.type] || m.label.type)}</span>`);
    if (m.codes.leak || m.codes.burst || m.codes.dry) tags.push(`<span class="tag code">Infokod ${esc(m.codes.infoCode)}</span>`);
    if (m.codes.acousticLeak || m.codes.acousticOther || m.codes.acousticUndetermined) tags.push(`<span class="tag code">Händelse: ${esc(m.codes.activeEvents)}</span>`);
    if (m.codes.follow) tags.push(`<span class="tag">Följs i Kamstrup</span>`);
    if (hidden(m)) tags.push(`<span class="tag">${state.labels[m.id]?.hidden === true ? "Gömd" : "Filtrerad grupp"}</span>`);
    if (state.tripList.some((e) => e.id === m.id)) tags.push(`<span class="tag">I arbetslista</span>`);
    return `<tr data-id="${esc(m.id)}" data-category="${esc(m.category)}" style="--meter-color:${MeterView.statuses[m.category]?.color || MeterView.statuses.normal.color}" class="row${marked ? " is-marked" : ""}${state.focusId === m.id ? " is-focus" : ""}">
      <td class="c-check"><label class="mark-hit"><input type="checkbox" data-mark ${marked ? "checked" : ""} aria-label="Markera ${esc(m.address)}"></label></td>
      <td class="c-status"><span class="pill cat-${esc(m.category)}">${esc(field?.state === "check" ? "KONTROLLERA FÖRST" : m.status)}</span>${state.sort === "excelP" ? "" : sortMetricHtml(m)}<span class="conf">underlag ${esc(m.confidence)}</span></td>
      <td class="c-addr"><span class="addr-line"><button type="button" class="addr" data-act="focus">${esc(shortAddress(m))}</button>${copyButton(m)}</span><span class="sub">${esc(m.serial || m.id)} · ${esc(districtOf(m))}</span>${smartTags(m).length ? `<span class="smart-tags">${smartTags(m).map((i) => `<span class="tag smart-tag smart-${esc(i.group)}" title="${esc(i.text)}">${esc(i.tag)}</span>`).join("")}</span>` : ""}${tags.length ? `<span class="tags">${tags.join("")}</span>` : ""}</td>
      <td class="c-latest">${changeHtml(m)}${state.sort === "excelP" ? excelPHtml(m, true) : ""}${field ? `<span class="field-cue">${esc(field.reason)}</span>` : ""}</td>
      <td class="c-reason"><p class="summary">${esc(m.summary)}</p><p class="action">${esc(m.action)}</p></td>
      <td class="c-spark"><button type="button" class="trend-preview" data-act="chart" aria-label="Öppna graf för ${esc(m.address)}" title="Brus de senaste 60 dagarna · öppna graf">${Chart.sparkline(m, { width: state.sparkWidth || 120 }) || "Saknar värde"}</button></td>
      <td class="c-menu"><button type="button" class="row-info" data-act="expand" aria-expanded="${expanded}" aria-label="${expanded ? "Dölj" : "Visa"} underlag" title="${expanded ? "Dölj" : "Visa"} underlag">i</button><button type="button" class="icon" data-act="menu" aria-label="Åtgärder för ${esc(m.address)}">⋯</button></td>
    </tr>${expanded ? `<tr class="detail-row" data-detail="${esc(m.id)}"><td colspan="7">${detailHtml(m)}</td></tr>` : ""}`;
  }

  function excelPHtml(m, compact = false) {
    const { E, F, P } = m.excel;
    const valid = Number.isFinite(P);
    const values = `E ${num(E)} / F ${num(F)} − 1`;
    return `<div class="excel-p${compact ? " compact" : ""}" data-state="${valid ? P > 0 ? "up" : P < 0 ? "down" : "flat" : "missing"}"><div><span>${compact ? "Mot snitt (P)" : "P · E/F − 1"}</span><strong>${valid ? esc(Engine.fmtPct(P)) : "–"}</strong></div><small>${valid ? esc(values) : F === 0 ? "F = 0 · procent saknas" : "E eller F saknas"}</small>${compact ? "" : '<p>Senaste värdet mot genomsnittet i samma exportrad. Nivåavvikelse, inte läcksannolikhet.</p>'}</div>`;
  }

  function sortMetricHtml(m) {
    const metrics = {
      excelP: m.excel.P != null ? [Engine.fmtPct(m.excel.P), "P = E/F − 1 · samma exportrad"] : null,
      suspicion: m.latest ? [`${m.priority} p`, "Analyspoäng 0–100 · rangordning, inte sannolikhet för läcka"] : null,
      priority: m.latest ? [`${m.priority} p`, "Analyspoäng inom arbetsordningen"] : null,
      kamstrup: m.excel.interestRank > 0 ? [`#${m.excel.interestRank}`, "Kamstrups rang i senaste exporten"] : null,
      persistence: m.upFinding ? [`${m.upFinding.persistence?.n ?? m.upFinding.now?.n ?? 0} avl.dagar`, "Faktiska avläsningsdagar i signalen"] : null,
      neighbors: m.areaSignal ? [`${m.areaSignal.buildingCount} adresser`, "Separata adresser i områdessignalen"] : null,
      confidence: [m.confidence, "Analysunderlag"],
      maxValue: m.series.length ? [`max ${num(Math.max(...m.series.map(p => p.value)))}`, "Högsta importerade brusvärde"] : null,
    };
    const metric = metrics[state.sort];
    return metric ? `<span class="sort-metric" title="${esc(metric[1])}">${esc(metric[0])}</span>` : "";
  }

  function comparisonHtml(m, compact = false) {
    const result = LeakComparison.windows(m.series, state.latestExport);
    if (!result) return "";
    const rows = result.periods.map(p => `<div class="comparison-cell${p.reliable ? "" : " is-preliminary"}"><span>Mot tidigare ${p.days} dagar</span><b>${p.reference == null ? "Saknas" : `${num(p.reference)} → ${num(result.current.level)}`}</b><small>${p.delta == null ? "Inga jämförbara värden" : `${Engine.fmtSigned(p.delta)} · ${p.percent == null ? "ingen procent" : esc(Engine.fmtPct(p.percent / 100))}`}</small><span class="comparison-quality">${p.n}/${p.days} dagar · ${p.reliable ? "jämförbart" : "preliminärt"}</span></div>`).join("");
    return `<section class="comparison-panel${compact ? " is-compact" : ""}" aria-label="Jämförelse av brusnivå"><div class="comparison-heading"><b>Nivåjämförelse</b><span>Senaste ${result.current.n}/3 dagar · median ${num(result.current.level)}</span></div><div class="comparison-grid">${rows}</div><p>Median mot skilda perioder före de senaste tre dagarna. ${result.ageDays >= 2 ? "Äldre avläsning. " : ""}Preliminärt vid glest underlag. Visar nivåskillnad, inte läcksannolikhet.</p></section>`;
  }

  function comparisonRows(m) {
    const rows = [];
    const c = m.changePrev;
    const year = state.latestExport?.getFullYear();
    const D = (d) => Engine.fmtDate(d, d && d.getFullYear() !== year);
    if (c) rows.push(["Sedan föregående avläsning", `${D(c.fromDate)} → ${D(c.toDate)}`, `${num(c.from)} → ${num(c.to)}`, Engine.fmtSigned(c.delta), c.pct != null ? Engine.fmtPct(c.pct) : "ingen procent"]);
    const f = m.finding;
    if (f?.ref && f.now) {
      const label = f.type === "stable" && m.sampling?.referenceReliable === false ? "Median av glesa observationer" : { new_signal: "Mot nuvarande nivå", level_shift: "Mot nivån före förändringen", trend: "Trend senaste 60 dagarna", stable: "Nuvarande nivå", transient: "Mot normal nivå" }[f.type] || "Jämförelse";
      const observationOnly = f.type === "stable" && m.sampling?.referenceReliable === false;
      rows.push([`${label}<span class="sub">${esc(m.baseline?.definition || "")}</span>`, `${Engine.fmtPeriod(f.ref.from, f.ref.to, year)} (${f.ref.n} avl.)`, observationOnly ? num(f.ref.level) : `${num(f.ref.level)} → ${num(f.now.level)}`, observationOnly ? "–" : Engine.fmtSigned(f.delta), observationOnly ? "–" : f.pct != null ? Engine.fmtPct(f.pct) : "ingen procent"]);
    }
    if (f?.older) rows.push(["Äldre nivå", `${Engine.fmtPeriod(f.older.from, f.older.to, year)} (${f.older.n} avl.)`, num(f.older.level), "", ""]);
    if (m.excel.E != null) rows.push(["P = E/F − 1 (senaste exportraden)", m.excel.exportDate ? D(m.excel.exportDate) : "", `F ${num(m.excel.F)} · E ${num(m.excel.E)} · G ${num(m.excel.G)}`, "", m.excel.P != null ? Engine.fmtPct(m.excel.P) : "beräknas inte"]);
    rows.push(["Minimiflöde (inte brus)", m.excel.minimumFlowAt ? D(m.excel.minimumFlowAt) : "Datum saknas", m.excel.minimumFlow == null ? "Saknas i exporten" : `${num(m.excel.minimumFlow)} l/h`, "", ""]);
    if (m.season?.sameTimeLastYear) rows.push(["Samma tid i fjol", Engine.fmtPeriod(m.season.sameTimeLastYear.from, m.season.sameTimeLastYear.to, 0), num(m.season.sameTimeLastYear.level), "", ""]);
    return rows.map((r) => `<tr><th scope="row">${r[0]}</th><td>${esc(r[1])}</td><td>${esc(r[2])}</td><td>${esc(r[3])}</td><td>${esc(r[4])}</td></tr>`).join("");
  }

  function importTraceHtml(m) {
    const h = m.history;
    const rows = m.series.slice(-30).map(p => `<tr><td>${esc(Engine.fmtDate(p.date, true))}</td><td>${num(p.value)}</td><td>${num(p.exports)}</td><td>${esc(Engine.fmtDate(p.firstExport, true))}–${esc(Engine.fmtDate(p.lastExport, true))}</td></tr>`).join("");
    return `<details class="import-trace"><summary>${num(h.assessedReadings)} avläsningsdagar från ${num(h.exportRows)} exportrader · visa importspårning</summary><p>Appen använder avläsningsdatum i Excel. Samma avläsning i flera dagsexporter blir en punkt, även om exportdatum är nytt. Dagsexporten innehåller senaste värdet, inte hela Kamstrup-kurvan. ${num(h.reexports)} återexporterade rader, ${num(h.missingValues)} utan värde och ${num(h.undated)} utan giltigt avläsningsdatum. ${num(h.conflicts)} värdekonflikter för samma tidsstämpel.</p><p>Jämför dessa datum med Excel-raderna för mätaren. Tabellen visar högst 30 senaste avläsningsdagar i den analyserade historiken.</p><table class="cmp"><thead><tr><th>Avläsningsdag</th><th>Brusvärde</th><th>Exporter</th><th>Första–senaste export</th></tr></thead><tbody>${rows}</tbody></table></details>`;
  }

  function list(items) { return items.length ? `<ul>${items.map((i) => `<li>${esc(i)}</li>`).join("")}</ul>` : `<p class="muted">–</p>`; }

  // Lagningsminne: troliga lagningar i kurvan och hur väl kurvan stämt med registrerade lagningar.
  function repairsHtml(m) {
    const r = m.repairs;
    if (!r?.events?.length) return "";
    const v = state.repairs?.validation;
    const rows = r.events.map((e) => `<li><b>${esc(e.dropDay)}</b> · ${esc(String(e.plateau))} → ${esc(String(e.after))} (före ${esc(String(e.before))}) · förhöjd i ${e.plateauDays} dagar · ${e.abrupt ? "tvärt fall" : "gradvis"} · ${esc(e.confidence)} säkerhet${e.likelySystem ? " · <i>samtidigt på många adresser, troligen driftändring</i>" : ""}${e.common ? ` · samtidigt som ${e.common.meters - 1} andra på gatan` : ""}</li>`).join("");
    const learned = v?.registered ? `<p class="hint">Lagningsminne: kurvan stämde med ${v.matched} av ${v.registered} registrerade lagningar (${v.share} %).${state.repairs.learned?.adapted ? ` Kravet på förhöjningens längd är anpassat till ${state.repairs.learned.minPlateauDays} dagar.` : ""}</p>` : "";
    const reopened = r.reopened ? `<p class="hint"><b>Ny ökning efter lagning:</b> nivån är ${esc(String(r.reopened.level))} igen efter ${esc(r.reopened.since)}.</p>` : "";
    return `<details class="evidence-section detail-repairs"${r.reopened || r.sinceDays <= 30 ? " open" : ""}><summary>Troliga lagningar i kurvan <span>${r.events.length}</span></summary><ul class="repair-list">${rows}</ul>${reopened}${learned}<p class="hint">Kurvan visar att nivån föll tillbaka, inte varför. Registrera lagning om det stämmer, så lär sig appen av fallet.</p></details>`;
  }
  // Nya mätare på gatan: gemensam median som referens när egen historik saknas.
  function newGroupHtml(m) {
    const g = m.newGroup;
    if (!g) return "";
    const members = (state.newMeters?.groups || []).find((x) => x.key === g.key);
    const how = g.source === "manual" ? "Du har markerat mätarna som nya." : "Appen hittade tre eller fler mätare på gatan vars historik börjar ungefär samtidigt.";
    return `<details class="evidence-section detail-newgroup"${g.outlier ? " open" : ""}><summary>Nya mätare på gatan <span>${g.n} mätare · median ${esc(String(g.median))}</span></summary>
      <p>${esc(window.LeakNewMeters ? LeakNewMeters.describe(g) : "")}</p>
      <p class="hint">${how} Gatans median av de senaste sju avläsningarna är referensen (streckad linje i grafen). Normal spridning ca ${esc(String(g.spread))}${g.outlier ? ` – den här ligger tydligt över.` : "."}</p>
      ${members ? `<p><button type="button" class="secondary" data-newgroup="${esc(g.key)}">Markera de ${members.n} mätarna</button></p>` : ""}
    </details>`;
  }
  // Facit för en registrerad läcka: vad kurvan visade före och efter provstängningen.
  function learnedHtml(m) {
    const c = m.learnedCase;
    if (!c || !window.LeakLearnedCases) return "";
    const wait = c.waiting ? `<p class="hint">Ingen avläsning efter ${esc(c.stopDate)} än. När nästa export är inne räknas nivån efter provstängningen och jämförs automatiskt.</p>` : "";
    const none = !c.stopDate ? `<p class="hint">Fyll i Provstängd eller Lagdatum under Beslut så räknar appen ut nivån före och efter och lär sig av fallet.</p>` : "";
    return `<details class="evidence-section detail-learned" open><summary>Facit för läckan <span>${c.testConfirmed ? "provstängning bekräftad" : c.stopDate ? "väntar eller oklar" : "ofullständigt"}</span></summary><p>${esc(LeakLearnedCases.describe(c))}</p>${wait}${none}<p class="hint">Dina registrerade läckor används för att märka andra mätare med en ökning av liknande storlek (listan Liknar registrerade läckor) och skickas som facit, utan adress, till AI-granskningen.</p></details>`;
  }
  function learnedSummaryHtml() {
    const l = state.learned?.summary;
    if (!l?.total) return `<h3>Lärda läckfall</h3><p>Registrera läckor med <b>Beslut → Läcka</b> eller <b>Lagad</b>. Fyll i provstängning och mätartyp, så lär sig appen hur just dina läckor ser ut i kurvan.</p>`;
    return `<h3>Lärda läckfall</h3><p>${l.total} registrerade läckor (${l.sv} servis SV, ${l.av} huvudledning AV). ${l.withTest} med provstängning, ${l.confirmed} bekräftade.${l.elevated != null ? ` Typisk ökning över vanlig nivå: ${num(l.elevated)}.` : ""}${l.dropPct != null ? ` Typiskt fall vid provstängning eller lagning: ${l.dropPct} %.` : ""} Mätare med en pågående ökning av liknande storlek märks med <i>Liknar registrerad läcka</i> när minst två fall har känd ökning. Det är likhet i storlek, inte bevis.</p>`;
  }
  function caseEvidenceHtml(m) {
    const records = (state.leakCases || []).filter((r) => r.anchorId === m.id);
    if (!records.length && !m.leakProfiles?.length) return "";
    const value = (p) => p.level == null ? "–" : `${num(p.level)} (${p.n} d)`;
    if (!records.length) return `<h4>Registrerade läckfall i närheten</h4>${list(m.leakProfiles.map((p) => `${p.lineType} · ${p.confirmedDate}: ${value(p.before)} → ${value(p.during)} → ${value(p.after)}. ${p.reason}`))}`;
    return records.map((r) => `<details class="case-evidence"><summary>${esc(r.lineType)}-läcka ${esc(r.confirmedDate)} · ${r.profiles.filter((p) => p.validated).length} jämförelsemönster</summary>
      <p class="hint">${r.repairedDate ? `Lagad ${esc(r.repairedDate)}` : "Inväntar lagdatum"}. Före → under → efter, median och avläsningsdagar. Kartnärhet upp till ${r.radiusMeters} m är ingen uppgift om ledningskoppling.</p>
      <ul>${r.profiles.map((p) => `<li><button type="button" class="link" data-focus="${esc(p.id)}">${esc(p.address)}</button><span class="sub">${value(p.before)} → ${value(p.during)} → ${value(p.after)}${p.basis === "position" ? ` · ca ${p.meters} m` : ""}. ${esc(p.reason)}</span></li>`).join("")}</ul></details>`).join("");
  }

  function detailHtml(m) {
    const label = state.labels[m.id] || {};
    const comment = label.comment ?? label.note ?? "";
    const qualityOpen = m.confidence === "tunt" || !m.latest || m.latest.ageDays >= Engine.RULES.oldDays || m.history.conflicts > 0 || m.codes.dry;
    return `<div class="detail">
      <section class="detail-analysis">
        ${comparisonHtml(m)}
        ${excelPHtml(m)}
        <div class="next-step"><h4>Nästa steg</h4><p>${esc(m.action)}</p></div>
        ${m.areaSignal ? `<h4>Möjlig gemensam källa i området</h4>${areaSignalHtml(m.areaSignal, true)}` : ""}
        ${caseEvidenceHtml(m)}
        ${learnedHtml(m)}
        ${newGroupHtml(m)}
        ${repairsHtml(m)}
        <details class="evidence-section detail-assessment"><summary>Bedömning &amp; förklaringar <span>${esc(m.confidence)} underlag</span></summary><p class="assessment-summary">${esc(m.summary)}</p><h4>Observation</h4>${list(m.observations)}<h4>Möjlig förklaring</h4>${list(m.explanations)}</details>
        <details class="evidence-section detail-comparisons"><summary>Jämförelser</summary><table class="cmp"><thead><tr><th>Mått</th><th>Period</th><th>Värden</th><th>Skillnad</th><th>%</th></tr></thead><tbody>${comparisonRows(m)}</tbody></table></details>
        <details class="evidence-section detail-quality"${qualityOpen ? " open" : ""}><summary>Datakvalitet${qualityOpen ? ' <span class="quality-warning">Kontrollera underlaget</span>' : ""}</summary>${list(m.dataQuality)}${m.missing.length ? `<h4>Saknas för säkrare slutsats</h4>${list(m.missing)}` : ""}</details>
        ${importTraceHtml(m)}
        <details class="evidence-section detail-score"><summary>Analyspoäng <span>${m.priority}/100</span></summary><p class="hint">Rangordning, inte sannolikhet för läcka.</p><p class="parts">${m.priorityParts.map((p) => `${esc(p.name)} ${p.points > 0 ? "+" : ""}${p.points}`).join(" · ")}</p></details>
      </section>
      <section class="detail-decision">
        <h4>Beslut</h4><p>${m.label ? esc(Engine.LABELS[m.label.type] || m.label.type) + (m.label.at ? ` · ${esc(String(m.label.at).slice(0, 10))}` : "") : "Automatisk bedömning"}</p>
        <button type="button" class="secondary" data-act="menu">Ändra beslut</button>
        ${visitHtml(m)}
        <label class="stack">Kommentar<textarea data-comment rows="3" placeholder="Följer med i arbetslistan och Excel">${esc(comment)}</textarea></label>
        <div class="detail-actions"><button type="button" class="secondary" data-act="chart">Stor graf</button><button type="button" class="secondary" data-act="ai"${m.series.length ? "" : " disabled"}>Claude-bedömning</button><button type="button" class="secondary" data-act="worklist">Lägg i arbetslista</button></div>
      </section>
    </div>`;
  }

  // The 60-day graph is drawn at the column's real width (no scaling of the page).
  function sparkWidthNow() {
    const th = document.querySelector(".meters thead th.c-spark");
    const w = th && th.offsetParent ? th.clientWidth - 16 : 0;
    return w > 40 ? Math.round(w / 20) * 20 : 120;
  }
  function renderTable() {
    state.sparkWidth = sparkWidthNow();
    const start = (state.page - 1) * state.pageSize;
    const page = state.visible.slice(start, start + state.pageSize);
    if (!state.files.length) {
      els.rows.innerHTML = `<tr><td colspan="7" class="empty">Importera Kamstrup-exporter för att starta.</td></tr>`;
    } else if (!page.length) {
      const empty = state.list === "dispatch" ? (state.fieldLaneEffective === "check" ? "Inga fall att kontrollera i det här urvalet." : "Inga redo för fältkontroll. Byt till Kontrollera först för att se möjliga nästa steg.")
        : `Inga mätare i ${esc(LIST[state.list].label)} med nuvarande sökning och filter.`;
      els.rows.innerHTML = `<tr><td colspan="7" class="empty">${empty}</td></tr>`;
    } else {
      els.rows.innerHTML = page.map(rowHtml).join("");
    }
    const onPage = page.filter((m) => state.marked.has(m.id)).length;
    els.checkPage.checked = page.length > 0 && onPage === page.length;
    els.checkPage.indeterminate = onPage > 0 && onPage < page.length;
    document.querySelectorAll("[data-sort]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.sort === state.sort)));
  }

  // Listans namn i Excel-titel och filnamn, t.ex. "Åk ut".
  function listTitle() { return LIST[state.list]?.label || "Urval"; }

  function renderSelection() {
    const menuOpen = !!els.selection.querySelector(".selection-menu[open]");
    const total = state.visible.length;
    const start = (state.page - 1) * state.pageSize;
    const pageCount = Math.min(state.pageSize, Math.max(0, total - start));
    const marked = state.marked.size;
    const visibleIds = new Set(state.visible.map((m) => m.id));
    const outside = [...state.marked].filter((id) => !visibleIds.has(id)).length;
    const allMarked = total > 0 && state.visible.every((m) => state.marked.has(m.id));
    const resultCount = state.list === "dispatch" && state.fieldLaneEffective === "check"
      ? `${total} av ${state.fieldCounts.check} kontrollförslag` : `${total.toLocaleString("sv-SE")} träffar`;
    els.selection.classList.toggle("has-marked", marked > 0);
    els.selection.innerHTML = !state.files.length ? "" : `
      <p><b>${marked ? `${marked.toLocaleString("sv-SE")} markerade` : resultCount}</b>${outside ? ` <span class="muted" title="Markerade mätare utanför filtret finns kvar på kartan">· ${outside} utanför filtret</span>` : ""}</p>
      <div class="sort-shortcuts" role="group" aria-label="Sortera mätare"><button type="button" data-sort="value">Brus</button><button type="button" data-sort="change" title="Förändring sedan föregående avläsning">%</button><button type="button" data-sort="excelP" title="E/F − 1 från samma exportrad">Mot snitt (P)</button></div>
      <div class="sel-actions">
        ${marked ? `<button type="button" class="secondary wide-only" data-sel="only" aria-pressed="${state.onlyMarked}" title="Visa bara de markerade mätarna i listan, oavsett sökning">${state.onlyMarked ? "Visa alla" : `Bara markerade`}</button>
        <button type="button" class="secondary" data-sel="move">Beslut</button>
        ${marked >= 2 ? `<button type="button" class="secondary wide-only" data-sel="route" title="Planera körordning mellan de markerade mätarna – karta, Google Maps och Excel">Rutt</button>` : ""}
        <button type="button" class="primary" data-sel="excel">Excel</button>` : total ? `<button type="button" class="secondary excel-list" data-sel="excel-list" title="Hela listan ${esc(listTitle())} som Excel med lägesblad (${total.toLocaleString("sv-SE")} mätare)" aria-label="Excel: hela listan ${esc(listTitle())}, ${total.toLocaleString("sv-SE")} mätare">Excel</button>` : ""}
        ${marked ? `<button type="button" class="secondary" data-sel="ai">AI-plan</button>` : ""}
        <details class="menu selection-menu"${menuOpen ? " open" : ""}><summary aria-label="${marked ? "Fler markeringsverktyg" : "Markera mätare"}">${marked ? "⋯" : "Markera"}</summary>
          <div class="menu-panel">
            <button type="button" data-sel="page" ${pageCount ? "" : "disabled"}>Markera sidan (${pageCount})</button>
            <button type="button" data-sel="all" ${total && !allMarked ? "" : "disabled"}>Markera alla ${total.toLocaleString("sv-SE")} träffar</button>
            <button type="button" data-sel="street" ${marked || state.focusId ? "" : "disabled"} title="Markerar alla mätare på samma gata som de markerade (eller den valda mätaren), även de som inte syns i listan">Markera hela gatan</button>
            <button type="button" data-sel="excel-list" ${total ? "" : "disabled"}>Excel: hela listan (${total.toLocaleString("sv-SE")})</button>
            ${marked ? `<button type="button" data-sel="incident">${state.list === "confirmed" ? "Markera som lagad" : "Flytta till Läcka"} (${marked})…</button>
            <button type="button" data-sel="worklist">Lägg i arbetslista (${marked})</button>
            <button type="button" data-sel="only" aria-pressed="${state.onlyMarked}">${state.onlyMarked ? "Visa alla mätare igen" : `Visa bara de markerade (${marked})`}</button>
            <button type="button" data-sel="route">Rutt mellan de markerade (${marked})</button>
            <button type="button" data-sel="hide">${state.list === "hidden" ? "Visa igen" : "Göm"} (${marked})</button>
            <button type="button" data-sel="clear">Avmarkera</button>` : ""}
          </div>
        </details>
      </div>`;
    renderSortControls();
  }

  function renderSortControls() {
    const ascending = MeterView.ascendingSorts.has(state.sort) !== state.sortReverse;
    $("sortHelp").textContent = MeterView.sortHelp[state.sort] || "";
    $("sortLabel").textContent = MeterView.sortOptions.find(o => o.key === state.sort)?.label || "Mest misstänkt";
    $("sortOptions").querySelectorAll("[data-sort-option]").forEach(b => b.setAttribute("aria-checked", String(b.dataset.sortOption === state.sort)));
    const directionButton = $("sortDirection");
    directionButton.textContent = ascending ? "↑" : "↓";
    directionButton.setAttribute("aria-label", `Byt sorteringsriktning · ${ascending ? "stigande" : "fallande"}`);
    directionButton.title = `${ascending ? "Stigande" : "Fallande"} · klicka för att vända`;
    directionButton.setAttribute("aria-pressed", String(state.sortReverse));
    document.querySelectorAll("[data-sort]").forEach((b) => {
      const active = b.dataset.sort === state.sort;
      const ascending = MeterView.ascendingSorts.has(state.sort) !== state.sortReverse;
      b.dataset.sortLabel ||= b.textContent;
      b.textContent = `${b.dataset.sortLabel}${active ? ascending ? " ↑" : " ↓" : ""}`;
      b.setAttribute("aria-pressed", String(active));
    });
    document.querySelectorAll(".meters th").forEach(th => {
      if (th.querySelector('[data-sort]')) th.setAttribute('aria-sort', th.querySelector(`[data-sort="${state.sort}"]`) ? ascending ? 'ascending' : 'descending' : 'none');
    });
  }

  function renderPager(pages) {
    const total = state.visible.length;
    const start = total ? (state.page - 1) * state.pageSize + 1 : 0;
    const end = Math.min(total, state.page * state.pageSize);
    els.pageInfo.textContent = total ? `Visar ${start.toLocaleString("sv-SE")}–${end.toLocaleString("sv-SE")} av ${total.toLocaleString("sv-SE")} träffar · sida ${state.page}/${pages}` : "Inga träffar";
    els.prev.disabled = state.page <= 1;
    els.next.disabled = state.page >= pages;
  }

  // ---------------- focus: chart + map ----------------
  let mapView = null;
  let lastMapKey = "";
  let focusRequest = 0;
  let mapRenderVersion = 0;
  function ensureMap() {
    if (mapView || !window.LeakMap) return mapView;
    mapView = LeakMap.create({
      element: els.map, statusElement: els.mapStatus, legendElement: $("mapLegend"), missingElement: $("mapMissing"),
      onFocus: (id) => setFocus(id, { scroll: false }),
      onMarkMany: (ids) => { ids.forEach((id) => state.marked.add(id)); if (ids.length) setFocus(ids.includes(state.focusId) ? state.focusId : ids[0], { scroll: false }); render(); },
      label: (m) => shortAddress(m),
    });
    return mapView;
  }
  function renderFocus() {
    const m = state.byId.get(state.focusId);
    const showMap = state.view === "map";
    els.focus.hidden = !state.files.length || !showMap;
    els.focus.classList.toggle("no-meter", !m);
    els.focus.classList.toggle("chart-hidden", state.chartHidden);
    els.focusChart.hidden = state.chartHidden || !m;
    $("showFocusChart").hidden = !m || !state.chartHidden;
    $("correctMapAddress").disabled = !m;
    $("focusAI").disabled = !m?.series?.length;
    document.body.classList.toggle("has-focus", !els.focus.hidden);
    if (els.focus.hidden) { mapRenderVersion++; lastMapKey = ""; return; }
    if (m) {
      const change = m.changePrev;
      $("meterSummary").innerHTML = `<div class="meter-reading"><div><span class="sub">Senaste brusvärde</span><strong>${num(m.latest?.value)}</strong></div><span class="pill cat-${esc(m.category)}" style="background:${MeterView.statuses[m.category]?.color || MeterView.statuses.normal.color}">${esc(m.status)}</span></div><p class="meter-change" title="Sedan föregående avläsning">${change ? `${Engine.fmtSigned(change.delta)} (${change.pct == null ? "ingen procent" : esc(Engine.fmtPct(change.pct))}) <span>sedan ${esc(Engine.fmtDate(change.fromDate))}</span>` : "Ingen tidigare avläsning"}</p><dl><div><dt>Analyspoäng</dt><dd>${m.priority}<small>/100</small></dd></div><div><dt>Underlag</dt><dd>${esc(m.confidence)}</dd></div></dl><p class="meter-next">${esc(m.action)}</p><button type="button" class="secondary" data-focus-enlarge="${esc(m.id)}">Visa graf &amp; underlag ↗</button>`;
      $("meterSummary").insertAdjacentHTML("afterbegin", excelPHtml(m));
      $("meterSummary").insertAdjacentHTML("beforeend", comparisonHtml(m, true));
      els.focusTitle.textContent = m.address;
      $("focusCopy").dataset.copy = m.id;
      $("focusCopy").hidden = false;
      els.focusMeta.textContent = `${m.serial || m.id} · ${m.latest ? Engine.fmtDate(m.latest.date) : "Ingen avläsning"}${m.latest?.ageDays >= 2 ? ` · ${m.latest.ageDays} d sedan` : ""}`;
      const cases = (state.leakCases || []).filter((r) => r.anchorId === m.id);
    if (cases.length) els.focusMeta.textContent += caseGeocoding ? " · söker grannmätarnas adresspositioner…" : ` · ${cases.at(-1).profiles.filter((p) => p.validated).length} jämförelsemönster (Visa underlag)`;
      if (!state.chartHidden && (els.focusChart.__chart?.id !== m.id || els.focusChart.__version !== m)) {
        Chart.render(els.focusChart, m, { compact: true, onEnlarge: openChart, visits: window.LeakVisits?.marks(state.labels[m.id]) });
        const close = document.createElement("button");
        close.type = "button";
        close.className = "chart-close";
        close.dataset.chartAction = "close";
        close.setAttribute("aria-label", "Stäng graf");
        close.title = "Stäng graf";
        close.textContent = "×";
        els.focusChart.appendChild(close);
        els.focusChart.__version = m;
      }
    } else {
      els.focusTitle.textContent = `Karta · ${LIST[state.list].label}`;
      $("focusCopy").hidden = true;
      els.focusMeta.textContent = ` · ${state.visible.length.toLocaleString("sv-SE")} mätare i listan`;
    }
    const view = ensureMap();
    if (!view) return;
    const mode = "results";
    const markedButton = $("showMarkedOnMap");
    markedButton.disabled = !state.marked.size;
    markedButton.textContent = `Visa markerade (${state.marked.size})`;
    // The list may change, but marked addresses remain on the map across tabs,
    // search, hidden groups and pagination. Focus only moves the camera.
    const markedMeters = [...state.marked].map((id) => state.byId.get(id)).filter(Boolean);
    const meters = [...new Map([...state.visible, ...markedMeters, ...(m ? [m] : [])].map((meter) => [meter.id, meter])).values()];
    const resultIds = [...new Set([...state.visible.map((meter) => meter.id), ...markedMeters.map((meter) => meter.id)])];
    const key = `${mode}|${focusRequest}|${state.focusId}|${[...state.marked].join(",")}|${state.list}|${state.search}|${state.areaMode}|${[...state.areas]}|${JSON.stringify(meters.map(MeterView.mapRevision))}`;
    if (key === lastMapKey) return;
    lastMapKey = key;
    const run = ++mapRenderVersion;
    const snapshot = { meters, focusId: state.focusId, focusRequest, marked: new Set(state.marked), mode, resultIds };
    requestAnimationFrame(() => {
      if (run !== mapRenderVersion) return;
      const updating = view.update(snapshot);
      view.invalidate();
      Promise.resolve(updating).then(() => {
        if (run !== mapRenderVersion || !state.prepared) return;
        const coords = LeakMap.coordinates([...state.prepared.histories.values()]);
        const key = JSON.stringify([...coords].sort(([a], [b]) => a.localeCompare(b)));
        if (key !== state.coordinatesKey) reanalyze();
      }).catch(() => { /* Map status already reports address lookup failures. */ });
    });
  }

  let addressMeter = null;
  function openAddressDialog(meter) {
    if (!meter) return;
    addressMeter = meter;
    $("addressOriginal").textContent = `Från Excel: ${meter.address}`;
    $("addressInput").value = LeakMap.correctionFor(meter) || meter.address;
    $("addressSuggestions").replaceChildren();
    $("addressError").textContent = "";
    $("addressDialog").showModal();
    $("addressInput").focus();
  }
  $("correctMapAddress").addEventListener("click", () => openAddressDialog(state.byId.get(state.focusId)));
  $("mapMissing").addEventListener("click", event => {
    const button = event.target.closest("[data-correct-address]");
    if (button) openAddressDialog(state.byId.get(button.dataset.correctAddress));
  });
  $("addressInput").addEventListener("input", () => {
    $("addressError").textContent = "";
    $("addressSuggestions").innerHTML = LeakAddressIndex.suggestions($("addressInput").value).map(s => `<option value="${esc(s)}"></option>`).join("");
  });
  async function saveAddress(address) {
    if (!addressMeter) return;
    try {
      await LeakMap.correctAddress(addressMeter, address);
      $("addressDialog").close();
      lastMapKey = "";
      setFocus(addressMeter.id, { scroll: false });
      reanalyze();
    } catch (error) { $("addressError").textContent = errorText(error); }
  }
  $("addressForm").addEventListener("submit", event => { event.preventDefault(); saveAddress($("addressInput").value); });
  $("addressReset").addEventListener("click", () => saveAddress(""));

  // Selecting a meter only updates the focus panel; the table is not rebuilt.
  function setFocus(id, { scroll = true, keepRow = null } = {}) {
    clearTimeout(focusTimer);
    if (id && state.byId.has(id) && !inScope(state.byId.get(id), state.list)) {
      toast("Mätaren ligger utanför urvalet. Kontrollera områdesfiltret eller fliken Läcka.");
      return;
    }
    if (id) state.chartHidden = false;
    const switchToMap = Boolean(id) && state.view !== "map";
    if (switchToMap) {
      state.view = "map";
      try { localStorage.setItem(VIEW_KEY, state.view); } catch { /* optional */ }
    }
    state.focusId = id;
    focusRequest++;
    els.rows.querySelectorAll("tr.row").forEach((tr) => tr.classList.toggle("is-focus", tr.dataset.id === id));
    const rowTop = keepRow?.isConnected ? keepRow.getBoundingClientRect().top : null;
    if (switchToMap) render(); else renderFocus();
    if (rowTop != null && keepRow?.isConnected && window.matchMedia("(min-width: 761px)").matches) {
      const list = keepRow.closest(".table-wrap");
      if (list) list.scrollTop += keepRow.getBoundingClientRect().top - rowTop;
    }
    if (scroll && window.matchMedia("(max-width: 760px)").matches) {
      els.focus.scrollIntoView({ behavior: "smooth", block: "start" });
    }
    // Fältläget: en vald mätare visas på kartan, så fliken Karta följer med.
    if (id) window.LeakField?.show(state.view);
  }

  function openChart(id) {
    const m = state.byId.get(id);
    if (!m) return;
    $("chartDialogTitle").textContent = m.address;
    $("chartCopy").dataset.copy = m.id;
    $("chartDialogMeta").textContent = `${m.serial || m.id} · ${m.status} · ${m.confidence} underlag`;
    $("chartDialogDetail").innerHTML = detailHtml(m);
    $("chartDialogDetail").dataset.id = m.id;
    if (!els.chartDialog.open) els.chartDialog.showModal();
    requestAnimationFrame(() => Chart.render($("chartDialogChart"), m, { compact: false, visits: window.LeakVisits?.marks(state.labels[m.id]) }));
  }

  // Markerar alla mätare på samma gata som de angivna, även utanför filtret.
  function markStreets(ids) {
    const keys = new Set();
    for (const id of ids) { const m = state.byId.get(id); const p = m && Engine.placeOf(m.address, m.area); if (p) keys.add(p.streetKey); }
    let meters = 0;
    for (const m of state.meters) {
      const p = Engine.placeOf(m.address, m.area);
      if (p && keys.has(p.streetKey) && inScope(m, state.list)) { state.marked.add(m.id); meters++; }
    }
    return { meters, streets: keys.size };
  }

  // ---------------- besöksutfall (src/visits.js) ----------------
  // Ett tryck efter besöket: Läcka hittad, Ingen läcka hörd eller Ej åtkomst.
  // Sparas som eget fält på beslutet och ändrar varken kategori eller beslut.
  // Läcka hittad öppnar dessutom det vanliga Läcka…-formuläret.
  const visitDayFmt = new Intl.DateTimeFormat("sv-SE", { day: "numeric", month: "short" });
  function visitHtml(m, { compact = false } = {}) {
    const visits = Visits.of(state.labels[m.id]), lastVisit = visits.at(-1);
    const lastText = lastVisit ? `Senaste besök ${visitDayFmt.format(new Date(`${lastVisit.date}T12:00:00`))} · ${Visits.text(lastVisit)}${visits.length > 1 ? ` · ${visits.length} besök` : ""}` : "Inget besök registrerat";
    return `<div class="visit-box${compact ? " compact" : ""}" data-visit-for="${esc(m.id)}">
      <div class="visit-head"><b>Besök</b><label>Datum <input type="date" data-visit-date value="${today()}" max="${today()}"></label></div>
      <div class="visit-buttons" role="group" aria-label="Besöksutfall">${Visits.ORDER.map((o) => `<button type="button" class="v-${o}" data-visit="${o}">${esc(Visits.OUTCOMES[o])}</button>`).join("")}</div>
      <p class="visit-last">${esc(lastText)}${lastVisit ? ` <button type="button" class="link" data-visit-undo>Ta bort senaste</button>` : ""}</p>
    </div>`;
  }
  function recordVisit(id, outcome, date) {
    const m = state.byId.get(id);
    let next;
    try { next = Visits.add(state.labels[id], { date, outcome }, today()); }
    catch (error) { toast(error.message); return false; }
    undo = { [id]: state.labels[id] ? structuredClone(state.labels[id]) : null };
    next.visitsAt = new Date().toISOString();
    if (m && !next.address) next.address = m.address;
    state.labels[id] = next;
    persist();
    render();
    refreshVisitChart(id);
    if (outcome === "leak_found") {
      openDecision([id], "leak");
      const field = els.decisionFields.querySelector('input[name="confirmedDate"]');
      if (field && !state.labels[id]?.confirmedDate) field.value = date;
    } else toast(`${m ? shortAddress(m) : "Mätaren"} · besök ${date}: ${Visits.OUTCOMES[outcome]}.`, true);
    return true;
  }
  function refreshVisitChart(id) {
    const m = state.byId.get(id);
    if (m && els.chartDialog.open && $("chartDialogDetail").dataset.id === id) Chart.render($("chartDialogChart"), m, { compact: false, visits: Visits.marks(state.labels[id]) });
  }
  function removeLastVisit(id) {
    const lastVisit = Visits.last(state.labels[id]);
    if (!lastVisit) return;
    undo = { [id]: structuredClone(state.labels[id]) };
    state.labels[id] = { ...Visits.remove(state.labels[id], lastVisit), visitsAt: new Date().toISOString() };
    persist();
    render();
    refreshVisitChart(id);
    toast(`Besöket ${lastVisit.date} (${Visits.OUTCOMES[lastVisit.outcome]}) togs bort.`, true);
  }
  document.addEventListener("click", (event) => {
    const box = event.target.closest("[data-visit-for]");
    if (!box) return;
    const outcome = event.target.closest("[data-visit]")?.dataset.visit;
    if (outcome) { event.stopPropagation(); recordVisit(box.dataset.visitFor, outcome, box.querySelector("[data-visit-date]")?.value || today()); return; }
    if (event.target.closest("[data-visit-undo]")) { event.stopPropagation(); removeLastVisit(box.dataset.visitFor); }
  }, true);

  // ---------------- decisions ----------------
  let undo = null;
  function applyDecision(ids, type, fields = {}, comment) {
    const before = Object.fromEntries(ids.map((id) => [id, state.labels[id] ? structuredClone(state.labels[id]) : null]));
    const now = new Date().toISOString();
    for (const id of ids) {
      const m = state.byId.get(id);
      const existing = { ...(state.labels[id] || {}) };
      // Keep the replaced decision with its details; undo covers immediate mistakes.
      if (existing.type) existing.previous = Object.fromEntries(["type", "at", "source", ...DECISION_FIELDS].filter((k) => existing[k] !== undefined).map((k) => [k, existing[k]]));
      if (type === "leak" && before[id]?.type === "repaired" && before[id]?.confirmedDate) {
        const prior = Object.fromEntries(DECISION_FIELDS.filter((k) => before[id][k] !== undefined).map((k) => [k, before[id][k]]));
        existing.leakCases = [...(existing.leakCases || []), prior];
      }
      for (const key of DECISION_FIELDS) delete existing[key];
      const incident = type === "repaired" && ["leak", "repaired"].includes(before[id]?.type)
        ? Object.fromEntries(["confirmedDate", "confirmedDateUncertain", "lineType", "mapMarks", "shutoffDate", "shutoffResult", "meterKind"].filter((k) => before[id][k] !== undefined).map((k) => [k, before[id][k]])) : {};
      // Automatisk bedömning är också ett beslut med tid: annars vinner ett
      // äldre beslut i en säkerhetskopia, i localStorage eller i facit.
      const next = type === "auto"
        ? (() => { delete existing.type; existing.at = now; existing.source = "fältbeslut"; return existing; })()
        : { ...existing, ...incident, ...fields, type, at: now, source: "fältbeslut", address: m?.address || existing.address, serial: m?.serial || existing.serial };
      if (type === "ignored") delete next.hidden;
      if (type === "leak" || type === "repaired") {
        if (ids.length > 1 && comment === undefined) next.shareNote = before[id]?.shareNote === true;
        if (next.hidden) { next.hidden = false; next.visibilityUpdatedAt = now; }
        state.marked.delete(id);
        if (state.focusId === id && state.list === "confirmed" && type === "repaired") state.focusId = "";
      }
      if (type !== "auto" && !next.notedDate && !["leak", "repaired"].includes(type)) next.notedDate = today();
      if (comment !== undefined) { next.comment = comment; next.commentAt = now; }
      state.labels[id] = next;
    }
    undo = before;
    persist();
    reanalyze();
    const label = type === "leak" ? "Läcka" : type === "auto" ? "automatisk bedömning" : Engine.LABELS[type] || type;
    toast(`${ids.length} mätare → ${label}.`, true);
  }

  // Gammal mätare utan läcksignal (t.ex. en gammal bland nya på en gata): läckor syns bara hos grannarna.
  const isOldMeter = (m) => state.labels[m.id]?.oldMeter === true || state.labels[m.id]?.meterKind === "old_nodetector";
  function setOldMeter(ids, value) {
    const before = Object.fromEntries(ids.map((id) => [id, state.labels[id] ? structuredClone(state.labels[id]) : null]));
    for (const id of ids) {
      const next = { ...(state.labels[id] || {}) };
      if (value) next.oldMeter = true; else delete next.oldMeter;
      next.oldMeterAt = new Date().toISOString();
      state.labels[id] = next;
    }
    undo = before;
    persist();
    reanalyze();
    toast(value ? `${ids.length} markerade som gammal mätare. Appen varnar när grannarna på gatan stiger, och räknar dem inte med bland nya mätare.` : `${ids.length} är inte längre markerade som gammal mätare.`, true);
  }
  // Göm med tid: { days } försvinner av sig själv, { untilChange } kommer tillbaka när nivån ändras.
  const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  function setHidden(ids, value, options = {}) {
    const before = Object.fromEntries(ids.map((id) => [id, state.labels[id] ? structuredClone(state.labels[id]) : null]));
    const now = new Date();
    for (const id of ids) {
      const next = { ...(state.labels[id] || {}), hidden: value, visibilityUpdatedAt: now.toISOString() };
      delete next.hiddenUntil; delete next.hiddenUntilChange;
      if (value && options.days) next.hiddenUntil = dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() + options.days));
      if (value && options.untilChange) { const level = state.byId.get(id)?.latest?.value; if (Number.isFinite(level)) next.hiddenUntilChange = { level, at: now.toISOString() }; }
      state.labels[id] = next;
    }
    undo = before;
    ids.forEach((id) => state.marked.delete(id));
    persist();
    render();
    const how = !value ? "" : options.days ? ` till ${Engine.fmtDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() + options.days), true)}` : options.untilChange ? " tills nivån ändras" : " tills du tar tillbaka dem";
    toast(value ? `${ids.length} mätare gömda${how}. Beslut och historik finns kvar under Gömda.` : `${ids.length} mätare visas igen.`, true);
  }
  // Tillfälligt gömda mätare kommer tillbaka när tiden gått ut eller nivån ändrats märkbart.
  function expireHidden() {
    const today = dayKey(new Date());
    const back = [];
    for (const [id, label] of Object.entries(state.labels)) {
      if (label?.hidden !== true) continue;
      let reason = "";
      if (label.hiddenUntil && label.hiddenUntil <= today) reason = "tiden gick ut";
      const ref = label.hiddenUntilChange, now = state.byId.get(id)?.latest?.value;
      if (!reason && ref && Number.isFinite(now) && Math.abs(now - ref.level) >= Math.max(5, ref.level * 0.25)) reason = `nivån ändrades ${num(ref.level)} → ${num(now)}`;
      if (reason) back.push([id, reason]);
    }
    if (!back.length) return 0;
    for (const [id] of back) { const next = { ...state.labels[id] }; delete next.hidden; delete next.hiddenUntil; delete next.hiddenUntilChange; next.visibilityUpdatedAt = new Date().toISOString(); state.labels[id] = next; }
    persist();
    toast(`${back.length} gömd${back.length > 1 ? "a" : ""} mätare visas igen (${back.every(([, r]) => r === back[0][1]) ? back[0][1] : "tid eller nivå"}).`);
    return back.length;
  }

  function setComment(id, text) {
    state.labels[id] = { ...(state.labels[id] || {}), comment: text, commentAt: new Date().toISOString() };
    persist();
    // Samma mätare kan ha en öppen kommentarsruta på flera ställen: utfälld
    // rad, Stor graf och arbetslistan. De visar nu den sparade texten, så en
    // senare ändring där bygger på den och skriver inte över den med en äldre.
    for (const area of document.querySelectorAll("textarea[data-comment]")) {
      if (area === document.activeElement) continue;
      const owner = area.closest("tr[data-detail]")?.dataset.detail ?? area.closest("#chartDialogDetail")?.dataset.id ?? area.closest("tr[data-id]")?.dataset.id;
      if (owner === id && area.value !== text) area.value = text;
    }
  }

  // Facit som appen och AI lär sig av: provstängning, mätartyp och om kommentaren får delas.
  function factsHtml(existing) {
    const radio = (name, list, current) => list.map(([v, text]) => `<label><input type="radio" name="${name}" value="${v}" ${current === v ? "checked" : ""}> ${esc(text)}</label>`).join("");
    return `<fieldset class="facts"><legend>Facit för appen och AI</legend>
      <label class="stack">Provstängd (datum)<input type="date" name="shutoffDate" value="${esc(existing.shutoffDate || "")}"></label>
      <fieldset class="inline"><legend>Efter provstängningen</legend>${radio("shutoffResult", [["dropped", "Värdena föll"], ["unchanged", "Oförändrat"], ["unknown", "Inte mätt än"]], existing.shutoffResult)}</fieldset>
      <fieldset class="inline"><legend>Mätare</legend>${radio("meterKind", [["new", "Ny"], ["old_detector", "Gammal med läcksökarfunktion"], ["old_nodetector", "Gammal utan läcksökarfunktion"]], existing.meterKind)}</fieldset>
      <label class="check"><input type="checkbox" name="shareNote" ${existing.shareNote ? "checked" : ""}> Låt AI läsa kommentaren nedan</label>
      <p class="hint">Kommentaren stannar på enheten om rutan inte är ikryssad. Ikryssad skickas den till AI-tjänsten utan adress och serienummer (ändå: skriv inga namn eller telefonnummer). Appen räknar själv ut vad kurvan visade före och efter provstängningen.</p></fieldset>`;
  }
  const MATERIALS = ["PE", "Stål", "Gjutjärn", "Koppar", "Annat"];
  // Ledning (SV/AV) som två stora val, och material som valfri ruta: snabbt att fylla i ute på plats.
  function lineHtml(existing, allowUnknown) {
    const opts = [["SV", "SV", "servis"], ["AV", "AV", "huvudledning"], ...(allowUnknown ? [["Vet ej", "Vet ej", ""]] : [])];
    return `<fieldset class="line-choice"><legend>Var satt läckan?</legend>${opts.map(([v, big, small]) => `<label class="line-opt"><input type="radio" name="lineType" value="${v}" ${existing.lineType === v ? "checked" : ""}><span><b>${big}</b>${small ? `<small>${small}</small>` : ""}</span></label>`).join("")}</fieldset>`;
  }
  function materialHtml(existing) {
    return `<label class="stack"><span>Material <span class="muted">(valfritt)</span></span><select name="material"><option value="">–</option>${MATERIALS.map((v) => `<option ${existing.material === v ? "selected" : ""}>${v}</option>`).join("")}</select></label>`;
  }
  function factFields(data) {
    const out = { shareNote: data.get("shareNote") === "on" };
    if (data.get("material")) out.material = data.get("material");
    if (data.get("shutoffDate")) out.shutoffDate = data.get("shutoffDate");
    if (data.get("shutoffResult")) out.shutoffResult = data.get("shutoffResult");
    if (data.get("meterKind")) out.meterKind = data.get("meterKind");
    return out;
  }
  function openDecision(ids, type) {
    const meters = ids.map((id) => state.byId.get(id)).filter(Boolean);
    if (!meters.length) return;
    const first = meters[0];
    const bulk = meters.length > 1;
    const existing = bulk ? {} : state.labels[first.id] || {};
    const mark = bulk ? null : window.LeakMap?.markFor(first.id);
    els.decisionForm.dataset.ids = JSON.stringify(ids);
    els.decisionForm.dataset.type = type;
    els.decisionTarget.textContent = meters.length > 1 ? `${meters.length} markerade mätare – samma uppgifter sparas på alla` : first.address;
    els.decisionComment.value = existing.comment ?? existing.note ?? "";
    els.decisionComment.placeholder = bulk ? "Lämna tomt för att behålla varje kommentar" : "Valfritt";
    els.decisionError.textContent = "";
    if (type === "leak") {
      els.decisionTitle.textContent = "Konstaterad läcka";
      els.decisionFields.innerHTML = `
        <label class="stack">Datum konstaterad<input type="date" name="confirmedDate" required value="${esc(existing.confirmedDate || today())}"></label>
        ${lineHtml(existing, true)}
        ${materialHtml(existing)}
        <details class="more-fields"><summary>Fler detaljer (valfritt)</summary>
          <label class="check"><input type="checkbox" name="confirmedDateUncertain" ${existing.confirmedDateUncertain ? "checked" : ""}> Osäkert datum</label>
          <label class="stack">Lagdatum<input type="date" name="repairedDate" value="${esc(existing.repairedDate || "")}"></label>
          <p class="hint">Lagdatum flyttar fallet till Lagade. Ljudnivåerna före, under och efter jämförs även hos närliggande mätare.</p>
          ${factsHtml(existing)}
        </details>`;
    } else if (type === "repaired") {
      els.decisionTitle.textContent = "Lagad";
      const distance = existing.distanceMeters ?? mark?.distanceFromMeter ?? "";
      els.decisionFields.innerHTML = `
        <label class="stack">Lagad (datum)<input type="date" name="repairedDate" required value="${esc(existing.repairedDate || today())}"></label>
        ${lineHtml(existing, false)}
        ${materialHtml(existing)}
        <details class="more-fields"><summary>Fler detaljer (valfritt)</summary>
          <label class="stack">Datum konstaterad${bulk ? " (tomt behåller respektive datum)" : ""}<input type="date" name="confirmedDate" value="${esc(existing.confirmedDate || "")}"></label>
          <label class="check"><input type="checkbox" name="confirmedDateUncertain" ${existing.confirmedDateUncertain ? "checked" : ""}> Osäkert läckdatum</label>
          <p class="hint">Vid känt läckdatum jämförs närliggande mätare automatiskt. Samma dag räcker inte för att mäta en nivå under läckan.</p>
          ${factsHtml(existing)}
          <label class="stack">Ungefärligt avstånd från mätaren (m)<input type="number" name="distanceMeters" min="0" step="1" inputmode="numeric" value="${esc(distance)}" placeholder="t.ex. 55"></label>
          <label class="check"><input type="checkbox" name="distanceUncertain" ${existing.distanceUncertain || (mark?.distanceFromMeter != null && existing.distanceMeters == null) ? "checked" : ""}> Avstånd osäkert${mark?.distanceFromMeter != null ? " (förifyllt från kartans läckpunkt, fågelväg)" : ""}</label>
        </details>`;
    } else if (type === "reset_baseline") {
      const now = new Date();
      els.decisionTitle.textContent = "Nollställ";
      els.decisionFields.innerHTML = `<p>Från och med <b>${esc(Engine.fmtDate(now, true))} kl. ${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}</b> bedöms bara avläsningar som tas efter denna tidpunkt. Äldre historik finns kvar i grafen men påverkar inte bedömningen.</p><p class="hint">Minst två nya avläsningar behövs innan förändringar kan upptäckas.</p>`;
    }
    els.decisionDialog.showModal();
  }

  els.decisionForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const ids = JSON.parse(els.decisionForm.dataset.ids || "[]");
    let type = els.decisionForm.dataset.type;
    const data = new FormData(els.decisionForm);
    const fields = {};
    if (type === "leak") {
      fields.confirmedDate = data.get("confirmedDate");
      if (!fields.confirmedDate) { els.decisionError.textContent = "Ange datum (markera Osäkert datum vid behov)."; return; }
      fields.confirmedDateUncertain = data.get("confirmedDateUncertain") === "on";
      if (data.get("lineType")) fields.lineType = data.get("lineType");
      Object.assign(fields, factFields(data));
      if (data.get("repairedDate")) type = "repaired";
    }
    if (type === "repaired") {
      fields.confirmedDate = data.get("confirmedDate") || undefined;
      fields.confirmedDateUncertain = data.get("confirmedDateUncertain") === "on";
      fields.repairedDate = data.get("repairedDate");
      if (!fields.repairedDate) { els.decisionError.textContent = "Ange reparationsdatum."; return; }
      if (data.get("lineType")) fields.lineType = data.get("lineType");
      Object.assign(fields, factFields(data));
      const distance = Parse.parseNumber(data.get("distanceMeters"));
      if (distance != null) fields.distanceMeters = distance;
      fields.distanceUncertain = data.get("distanceUncertain") === "on";
      const mark = ids.length === 1 ? window.LeakMap?.markFor(ids[0]) : null;
      if (mark?.leak) fields.mapMarks = { valve: mark.valve || null, leak: mark.leak };
    }
    if (fields.confirmedDate && fields.shutoffDate && fields.shutoffDate < fields.confirmedDate) {
      els.decisionError.textContent = "Provstängningen kan inte ligga före läckdatum."; return;
    }
    if (fields.confirmedDate && fields.repairedDate && fields.repairedDate < fields.confirmedDate) {
      els.decisionError.textContent = "Lagdatum kan inte ligga före läckdatum."; return;
    }
    if (type === "reset_baseline") fields.resetAfter = new Date().toISOString();
    const comment = els.decisionComment.value.trim();
    if (ids.length > 1 && type === "repaired" && !fields.confirmedDate) {
      if (ids.some(id => state.labels[id]?.type === "leak" && state.labels[id].confirmedDate > fields.repairedDate)) {
        els.decisionError.textContent = "Lagdatum ligger före ett av läckdatumen."; return;
      }
      delete fields.confirmedDate;
      delete fields.confirmedDateUncertain;
    }
    if (ids.length > 1 && !comment && fields.shareNote) {
      els.decisionError.textContent = "Skriv en gemensam kommentar för att dela den med AI."; return;
    }
    applyDecision(ids, type, fields, ids.length > 1 && !comment ? undefined : comment);
    els.decisionDialog.close();
  });

  function decide(ids, type) {
    if (!ids.length) return;
    const def = DECISIONS.find((d) => d.type === type);
    if (def?.form) openDecision(ids, type);
    else applyDecision(ids, type);
  }

  // ---------------- top layer ----------------
  // En öppen modal dialog ritas överst och gör resten av sidan inert. Menyn och
  // toasten flyttas därför in i den översta öppna dialogen medan de visas, och
  // tillbaka till sidan när den stängs. Ordningen följer när dialogerna öppnades.
  const modals = [];
  const isModal = (dialog) => { try { return dialog.matches(":modal"); } catch { return dialog.open; } };
  function trackModals(records) {
    for (const { target } of records) {
      const i = modals.indexOf(target);
      if (i >= 0) modals.splice(i, 1);
      if (target.open && isModal(target)) modals.push(target);
    }
  }
  const modalWatch = new MutationObserver(trackModals);
  document.querySelectorAll("dialog").forEach((dialog) => {
    if (dialog.open && isModal(dialog)) modals.push(dialog);
    modalWatch.observe(dialog, { attributes: true, attributeFilter: ["open"] });
  });
  function topLayer() {
    trackModals(modalWatch.takeRecords());
    return modals.filter((dialog) => dialog.open && dialog.isConnected).at(-1) || document.body;
  }
  function raise(el) {
    const host = topLayer();
    if (el.parentElement !== host) host.append(el);
  }
  document.addEventListener("close", (event) => {
    if (!(event.target instanceof HTMLDialogElement)) return;
    if (event.target.contains(els.menu)) { closeMenu(); document.body.append(els.menu); }
    if (event.target.contains(els.toast)) raise(els.toast);
  }, true);

  // ---------------- context menu (one place for "Flytta till") ----------------
  let menuIds = [];
  function openMenu(ids, x, y, anchor) {
    menuIds = ids;
    raise(els.menu);
    const single = ids.length === 1 ? state.byId.get(ids[0]) : null;
    const hasManual = ids.some((id) => state.labels[id]?.type);
    const isHidden = ids.every((id) => state.labels[id]?.hidden);
    const main = ["manual_dispatch", "interesting", "leak", "repaired"];
    const decisionButton = (d) => `<button type="button" role="menuitem" data-decision="${d.type}">${esc(d.label)}</button>`;
    const label0 = single ? state.labels[single.id] : null;
    const hideNote = label0?.hiddenUntil ? `Gömd till ${Engine.fmtDate(new Date(`${label0.hiddenUntil}T12:00:00`), true)}` : label0?.hiddenUntilChange ? "Gömd tills nivån ändras" : "";
    els.menu.innerHTML = `
      <p class="menu-title">${single ? esc(shortAddress(single)) : `${ids.length} markerade mätare`}</p>
      ${single ? `<button type="button" role="menuitem" data-menu="navigate"><i aria-hidden="true">➜</i>Kör hit</button>` : ""}
      <p class="menu-sub">Spara i</p>
      <button type="button" role="menuitem" data-menu="worklist"><i aria-hidden="true">▤</i>Arbetslista</button>
      ${ids.length >= 2 ? `<button type="button" role="menuitem" data-menu="route"><i aria-hidden="true">⤳</i>Rutt mellan ${ids.length} mätare</button>` : ""}
      ${single ? `<button type="button" role="menuitem" data-menu="copy"><i aria-hidden="true">⧉</i>Kopiera adress</button>` : ""}
      <p class="menu-sub">Flytta till</p>
      ${DECISIONS.filter((d) => main.includes(d.type)).map(decisionButton).join("")}
      <details class="menu-sort menu-decisions"><summary>Fler beslut</summary>
        ${DECISIONS.filter((d) => !main.includes(d.type)).map(decisionButton).join("")}
      </details>
      ${hasManual ? `<button type="button" role="menuitem" data-decision="auto">Ta bort manuellt beslut</button>` : ""}
      <button type="button" role="menuitem" data-menu="${ids.every((id) => isOldMeter(state.byId.get(id) || { id })) ? "unold" : "old"}" title="Gammal mätare utan läcksignal: appen varnar när grannarna stiger"><i aria-hidden="true">◌</i>${ids.every((id) => isOldMeter(state.byId.get(id) || { id })) ? "Inte gammal mätare" : "Gammal mätare (ingen signal)"}</button>
      <p class="menu-sub">Göm${hideNote ? ` · <span class="menu-note">${esc(hideNote)}</span>` : ""}</p>
      ${isHidden ? `<button type="button" role="menuitem" data-menu="unhide"><i aria-hidden="true">◉</i>Visa igen</button>` : `
      <button type="button" role="menuitem" data-menu="hide-7"><i aria-hidden="true">⊘</i>Göm i 1 vecka</button>
      <button type="button" role="menuitem" data-menu="hide-30"><i aria-hidden="true">⊘</i>Göm i 1 månad</button>
      <button type="button" role="menuitem" data-menu="hide-change"><i aria-hidden="true">⇅</i>Göm tills nivån ändras</button>
      <button type="button" role="menuitem" data-menu="hide"><i aria-hidden="true">⊘</i>Göm tills jag tar tillbaka</button>`}
      <details class="menu-sort"><summary>Sortera efter</summary>
        ${[...els.sort.options].map((o) => `<button type="button" role="menuitemradio" aria-checked="${state.sort === o.value}" data-menu-sort="${esc(o.value)}">${esc(o.text)}${state.sort === o.value ? " ✓" : ""}</button>`).join("")}
      </details>`;
    els.menu.hidden = false;
    const floor = menuFloor();
    els.menu.style.maxHeight = floor < innerHeight ? `${floor - 16}px` : "";
    const w = els.menu.offsetWidth, h = els.menu.offsetHeight;
    if (anchor) { const r = anchor.getBoundingClientRect(); x = r.right - w; y = r.bottom + 4; }
    els.menu.style.left = `${Math.max(8, Math.min(x, innerWidth - w - 8))}px`;
    els.menu.style.top = `${Math.max(8, Math.min(y, floor - h - 8))}px`;
    els.menu.querySelector("button")?.focus();
  }
  // Fältläget har en fast bottenmeny: menyn slutar ovanför den.
  function menuFloor() {
    const nav = $("fieldNav");
    if (els.menu.parentElement !== document.body || !nav?.getClientRects().length) return innerHeight;
    return Math.min(innerHeight, nav.getBoundingClientRect().top);
  }
  els.menu.addEventListener("toggle", (event) => {
    if (!event.target.matches(".menu-sort") || els.menu.hidden) return;
    const top = Math.min(parseFloat(els.menu.style.top) || 8, menuFloor() - els.menu.offsetHeight - 8);
    els.menu.style.top = `${Math.max(8, top)}px`;
  }, true);
  function closeMenu() { els.menu.hidden = true; menuIds = []; }
  els.menu.addEventListener("click", (event) => {
    const b = event.target.closest("button");
    if (!b) return;
    const ids = menuIds;
    closeMenu();
    if (b.dataset.menuSort) { state.sort = b.dataset.menuSort; state.sortReverse = false; els.sort.value = state.sort; state.page = 1; render(); return; }
    if (b.dataset.decision) decide(ids, b.dataset.decision);
    const act = b.dataset.menu;
    if (act === "focus") setFocus(ids[0]);
    if (act === "navigate") window.open(LeakMap.navigationUrl(state.byId.get(ids[0])), "_blank", "noopener,noreferrer");
    if (act === "worklist") addToWorklist(ids);
    if (act === "copy") copyAddress(state.byId.get(ids[0]));
    if (act === "hide") setHidden(ids, true);
    if (act === "hide-7") setHidden(ids, true, { days: 7 });
    if (act === "hide-30") setHidden(ids, true, { days: 30 });
    if (act === "hide-change") setHidden(ids, true, { untilChange: true });
    if (act === "unhide") setHidden(ids, false);
    if (act === "old") setOldMeter(ids, true);
    if (act === "unold") setOldMeter(ids, false);
    if (act === "route") openRoute(ids);
  });
  els.menu.addEventListener("keydown", (event) => {
    const items = [...els.menu.querySelectorAll("button, .menu-sort summary")].filter((el) => el.getClientRects().length);
    const i = items.indexOf(document.activeElement);
    if (event.key === "ArrowDown") { event.preventDefault(); items[(i + 1) % items.length].focus(); }
    if (event.key === "ArrowUp") { event.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
  });
  // Row actions apply to all marked meters when the row itself is marked.
  const targetIds = (id) => (state.marked.has(id) ? [...state.marked] : [id]);

  async function copyAddress(m, button) {
    if (!m) return;
    const text = shortAddress(m).replace(new RegExp(`\\s+(${Parse.DISTRICTS.flatMap(([, n]) => n).join("|")})\\s*$`, "i"), "").trim();
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; }
    catch {
      // Fallback for browsers without the async clipboard (e.g. plain http).
      const area = document.createElement("textarea");
      area.value = text; area.setAttribute("readonly", ""); area.style.position = "fixed"; area.style.opacity = "0";
      document.body.appendChild(area); area.select();
      try { ok = document.execCommand("copy"); } catch { ok = false; }
      area.remove();
    }
    toast(ok ? `Kopierat: ${text}` : `Kunde inte kopiera automatiskt: ${text}`);
    if (ok && button) {
      button.classList.add("copied");
      setTimeout(() => button.classList.remove("copied"), 1200);
    }
  }
  // Visible copy buttons next to addresses (list, focus, chart, work list).
  document.addEventListener("click", (event) => {
    const button = event.target.closest("[data-copy]");
    if (!button) return;
    event.preventDefault();
    copyAddress(state.byId.get(button.dataset.copy), button);
  });

  // ---------------- toast ----------------
  let toastTimer = 0;
  function toast(text, withUndo = false) {
    els.toast.innerHTML = `<span>${esc(text)}</span>${withUndo ? '<button type="button" class="link" data-undo>Ångra</button>' : ""}`;
    raise(els.toast);
    els.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { els.toast.hidden = true; }, withUndo ? 9000 : 5000);
  }
  els.toast.addEventListener("click", (event) => {
    if (!event.target.closest("[data-undo]") || !undo) return;
    for (const [id, label] of Object.entries(undo)) { if (label) state.labels[id] = label; else delete state.labels[id]; }
    undo = null;
    persist();
    reanalyze();
    toast("Ändringen ångrades.");
  });

  // ---------------- worklist ----------------
  const worklist = LeakWorklist.create({
    dialog: $("worklistDialog"), exportDialog: $("exportDialog"),
    getEntries: () => state.tripList, setEntries: (list) => { state.tripList = list; },
    getMeter: (id) => state.byId.get(id), getLabels: () => state.labels, getPopulation: () => state.meters, copyButton,
    onFocus: (id, ids) => { ids.forEach((pickedId) => state.marked.add(pickedId)); setFocus(id); render(); },
    getComment: (id) => state.labels[id]?.comment ?? state.labels[id]?.note ?? "",
    setComment: (id, text) => { setComment(id, text); },
    // En mätare som tas bort ur arbetslistan släpper också sin markering, så
    // att den försvinner från kartan direkt.
    onRemove: (ids) => {
      ids.forEach((id) => state.marked.delete(id));
      if (state.list === "worklist" && ids.includes(state.focusId)) state.focusId = "";
    },
    persist: () => persist(), onChange: () => render(), notify: (t) => toast(t),
    onShowMap: () => setList("worklist", null, "map"),
  });
  function addToWorklist(ids) {
    const { added, already } = worklist.add(ids);
    toast(`${added} mätare lagda i arbetslistan${already ? ` (${already} fanns redan)` : ""}.`);
  }

  // Byggs om vid ny export, ändrat beslut, områdesfilter och färdig AI-granskning.
  // Sökord och sidindelning ska inte ändra vad som är viktigast i området.
  let dailyRound = null;
  function refreshRound() {
    if (!state.files.length) { dailyRound = null; $("roundDialog").close(); return; }
    const ai = window.LeakAI?.status?.();
    const key = JSON.stringify([state.reviewKey,state.areaMode,[...state.areas],[...state.excluded],ai?.phase,ai?.changed,ai?.report?.createdAt]);
    if (dailyRound?.key !== key || dailyRound?.meters !== state.meters) {
      dailyRound = ReviewPlan.round(state.meters.filter(m => inList(m,"all")), state.labels, ai);
      dailyRound.key = key;
      dailyRound.meters = state.meters;
    }
    const {stops, checks} = dailyRound;
    const label = `${stops.length} stopp${checks.length ? ` · ${checks.length} att granska` : ""} →`;
    if ($("roundCount")) $("roundCount").textContent = label;
    const field = document.querySelector(".field-round span");
    if (field) field.textContent = label;
    if ($("roundDialog").open) showRound();
  }

  function showRound() {
    if (!dailyRound) return;
    const dialog = $("roundDialog"), {stops, checks, total} = dailyRound;
    const planned = new Set(state.tripList.map(e=>e.id));
    const missing = stops.filter(r=>!planned.has(r.meter.id)).length;
    const old = !state.latestExport || Date.now() - state.latestExport.getTime() > 30 * 3600000;
    const date = state.latestExport ? Engine.fmtDate(state.latestExport, true) : "okänt datum";
    const source = [...stops,...checks].some(r=>r.review) ? "Mätdata + AI" : "Lokal analys";
    const area = state.areas.size ? ` · ${state.areaMode === "exclude" ? "Utom " : ""}${[...state.areas].join(", ")}` : "";
    const card = (r, i) => {
      const m = r.meter, id = esc(m.id), peerCount = r.peers.length;
      const hint = r.buildings > 1 ? `${r.buildings} adresser · gemensam signal` : peerCount > 1 ? `${peerCount} mätare på adressen` : "";
      return `<article class="stop-card${r.ready ? "" : " wait"}">
        <span class="stop-number">${r.ready ? i+1 : "?"}</span>
        <div class="stop-body"><h3>${esc(m.address || m.id)}</h3>
        ${hint ? `<b class="stop-hint">${esc(hint)}</b>` : ""}
        <p>${esc(r.reason || "Kontrollera kurvan")}</p>
        <p class="stop-next">${esc(r.next)}</p>
        ${r.review ? `<details><summary>AI · ${r.review.rank} i granskningen</summary><p>${esc(r.review.summary)} ${esc(r.review.nextCheck)}</p></details>` : ""}</div>
        <button type="button" class="stop-chart" data-round-chart="${id}" aria-label="Öppna graf för ${esc(m.address)}">${Chart.sparkline(m,{width:116})}<span>Senast <b>${esc(m.latest.value)}</b></span></button>
        <div class="stop-actions"><button type="button" data-round-map="${id}">${peerCount>1 ? `Visa ${peerCount} på karta` : "Visa på karta"}</button>
        <button type="button" data-round-add="${id}" ${planned.has(m.id) ? "disabled" : ""}>${planned.has(m.id) ? "✓ I arbetslistan" : "+ Arbetslista"}</button></div></article>`;
    };
    dialog.innerHTML = `<header class="round-head"><div><p>${source} · ${esc(date + area)}</p><h2 id="roundTitle">Dagens runda</h2></div><button type="button" data-close>Stäng</button></header>
      <div class="round-content">
        ${old ? '<p class="round-warning">Äldre export. Kontrollera senaste mätvärden före avfärd.</p>' : ""}
        <h3 class="round-section">Åk ut · ${stops.length}${total > stops.length ? ` av ${total}` : ""} stopp</h3>
        ${stops.map(card).join("") || "<p>Inga aktuella stopp uppfyller kraven för fältkontroll.</p>"}
        ${checks.length ? `<h3 class="round-section">Kontrollera först · ingår inte i rutten</h3>${checks.map(card).join("")}` : ""}
      </div>
      <footer><button type="button" data-round-ai>AI-granskning</button>
      ${stops.length ? `<button type="button" data-round-save ${missing ? "" : "disabled"}>${missing ? `+ ${missing} i arbetslistan` : "✓ I arbetslistan"}</button><button type="button" data-round-near title="Prioritera stopp nära det första">Nära första</button><button type="button" class="primary" data-round-route>Planera rutt →</button>` : ""}</footer>`;
    if (!dialog.open) dialog.showModal();
  }
  $("roundDialog").addEventListener("click", event => {
    const b = event.target.closest("button");
    if (!b || !dailyRound) return;
    const {stops, checks} = dailyRound;
    const {roundMap,roundChart,roundAdd} = b.dataset;
    const close = () => $("roundDialog").close();
    if (roundAdd || b.hasAttribute("data-round-save")) {
      addToWorklist(roundAdd ? [roundAdd] : stops.map(r=>r.meter.id));
      showRound();
    } else if (b.hasAttribute("data-round-ai")) {
      close(); window.LeakAI?.openDaily();
    } else if (b.hasAttribute("data-round-near")) {
      close(); bestPass(stops);
    } else if (b.hasAttribute("data-round-route")) {
      close();
      openRoute(stops.map(r=>r.meter.id), {title:"Dagens runda",intro:"Körordning för prioriterade stopp. Kontrollera först ingår inte.",
        notes:Object.fromEntries(stops.map((r,i)=>[r.meter.id, `Prio ${i+1} · ${r.reason || r.next}`]))});
    } else if (roundChart) {
      close(); openChart(roundChart);
    } else if (roundMap) {
      const row = [...stops,...checks].find(r=>r.meter.id===roundMap);
      if (!row) return;
      close();
      state.search = row.peers.map(id=>state.byId.get(id)?.serial || id).join("; ");
      setList("all",null,"map");
      setFocus(roundMap);
    }
  });

  // ---------------- rutt mellan markerade mätare ----------------
  const routeUI = LeakRouteUI.create({
    dialog: $("routeDialog"),
    getMeter: (id) => state.byId.get(id), getLabels: () => state.labels, getPopulation: () => state.meters,
    addToWorklist: (ids) => addToWorklist(ids), notify: (t) => toast(t),
  });
  function openRoute(ids, options) {
    const unique = [...new Set(ids)];
    if (!unique.length) { toast("Markera mätare först, så planeras rutten mellan dem."); return; }
    routeUI.open(unique, options);
  }
  // Kortare pass: samma beslutsunderlag som rundan, närhet till prioriterade stopp.
  async function bestPass(stops) {
    if (!stops.length) return;
    let coords = new Map();
    try { coords = await LeakMap.resolvePositions(stops.map(r => r.meter)); } catch { /* use priority order */ }
    if (dailyRound?.stops !== stops) { toast("Underlaget har ändrats. Öppna rundan igen."); return; }
    const picked = LeakRoute.pickPass(stops.map(({meter:m, score}) => ({ id:m.id, score:Math.max(1,score), lat:coords.get(m.id)?.lat, lng:coords.get(m.id)?.lng })), {max:8});
    const notes = Object.fromEntries(stops.map(r => [r.meter.id,r.reason]));
    openRoute(picked.map(c=>c.id), {title:"Bästa passet", intro:"Utgår från högsta prioritet och väger in avstånd där position finns.", notes});
  }

  // ---------------- info menu ----------------
  function openRules() {
    const R = Engine.RULES;
    els.rulesDialog.innerHTML = `
      <div class="dialog-head"><div><h2 id="rulesTitle">Om analysen</h2><p class="small">Dagens runda beräknas lokalt för senaste exporten. Valfri AI-granskning använder ett begränsat urval utan adress och serienummer. Bara aktuella förslag med hänvisning till mätdata kan påverka ordningen.</p></div><button type="button" class="secondary" data-close>Stäng</button></div>
      <div class="rules">
        <h3>Värden</h3><p>Kamstrup Leak Detectors exporterade brusvärde (dagens lägsta filtrerade värde). Kamstrup anger ingen enhet; procent är procent av exportvärdet, inte förändring av ljudintensitet.</p>
        <h3>Så söker Kamstrup – och vad appen gör med det</h3>
        <p>Enligt Kamstrups egen beskrivning mäter flowIQ 2200 ljudnivån (akustiskt brus) vid mätaren och skickar <b>ett värde per dygn</b>. I Leak Detector visas mätarna färgade efter brusnivå på en karta, med kurvor över tid, filter och egna gränsvärden, samt rapporter över mätare med förhöjt eller förändrat brus. En nivå som är <b>hög och håller i sig över tid</b> kan tyda på läcka på ledningen fram till mätaren (servis eller huvudledning), och verktyget ska hjälpa till att skilja läckljud från t.ex. cirkulationspumpar. Bekräftade läckor och andra ljudkällor kan sparas i verktyget. Kamstrup anger varken ljudenhet eller fasta gränsvärden i sina öppna sidor, och mätare inomhus störs lätt av pumpar och fjärrvärme.</p>
        <p>Därför gör appen: jämför varje mätare med <i>sin egen</i> historik (inte ett fast gränsvärde), kräver att en ökning hållit i sig innan den kallas bestående, flaggar störmiljö och pumpmönster som trolig icke-läcka, tittar på grannar på samma gata, och låter dig registrera facit (SV/AV, provstängning, material) så att nästa bedömning lär sig av dina egna läckor. <b>Bästa passet</b> väljer de högst rankade kandidaterna som ligger nära varandra och planerar rutten.</p>
        <p class="small">Källor: <a href="https://www.kamstrup.com/en-en/water-solutions/water-analytics/leak-detector" target="_blank" rel="noopener noreferrer">Kamstrup Leak Detector</a> · <a href="https://www.kamstrup.com/en-en/insights/how-acoustic-measurements-are-used-to-locate-water-leaks" target="_blank" rel="noopener noreferrer">How acoustic measurements are used to locate water leaks</a>. Detta är Kamstrups publika sammanfattning; interna handböcker och tröskelvärden har appen inte tillgång till.</p>
        <h3>Avläsningar</h3><p>Kurvan byggs på avläsningsdatum, inte exportdatum. Samma avläsning i flera exporter räknas en gång. Helger räknas inte: bara saknade vardagar (mån–fre) är luckor, så fre → mån är en obruten kurva. Korta luckor (upp till tre veckor) får en streckad förmodad linje mellan punkterna – en gissning, inte uppmätta värden. Längre luckor förblir gråa: avläsningar saknas i appens importerade filer; Kamstrup kan ha fler värden. Medianen är ett räknat jämförelsemått, inte avläsningar mellan punkterna.</p>
        <p>Glest underlag får inte beskrivas som stabilitet: jämförelseperioden behöver minst ${Math.round(R.stableMinCoverage * 100)} % importerade avläsningsdagar och högst ${R.gapDays} dagar mellan punkterna. Detta är appens egna regler för underlag, inte Kamstrups läckalgoritm. Manuella beslut och verkliga uppåtgående signaler behålls.</p>
        <h3>Jämförelser</h3><ul>
          <li><b>Sedan föregående avläsning</b>: senaste värde mot föregående avläsningsdag, (nytt / tidigare) − 1.</li>
          <li><b>Mot jämförelsenivå</b>: median av mätarens egna avläsningar före förändringen, med angiven period.</li>
          <li><b>P = E/F − 1</b>: Senaste värde och Genomsnittsvärde från samma rad i senaste exporten. Används bara som stöd när egen historik är kort (under ${R.longTermDays} dagar): en ökning som stannar under F dämpas om mätaren före ökningen aldrig nått F, och en nivå på minst dubbla F lyfts som Misstänk med kort historik.</li>
          <li>Tidigare värde 0 ger ingen procentsats. Saknat värde är inte noll.</li></ul>
        <h3>Förändringar</h3><ul>
          <li>En nivåförändring måste vara större än max(${R.absMin}, ${R.sigmaK} × mätarens normala dag-till-dag-variation, ${Math.round(R.relMin * 100)} % av nivån). Med färre än ${R.minOwnPairs} jämförbara avläsningspar används ${Math.round(R.priorSigmaRel * 100)} % av nivån som variation.</li>
          <li><b>Ny signal</b>: en enda avläsning större än max(${R.signalAbs}, ${R.sigmaK} × variationen, ${Math.round(R.signalRel * 100)} % av nivån) – kontrollera nästa.</li>
          <li><b>Ny nivå</b>: minst två avläsningar på samma sida; en återgång inom fyra avläsningar gör den till tillfällig topp. Bestående först efter minst fem avläsningar under minst fem dagar.</li>
          <li><b>Gradvis ökning</b>: robust trend (Theil–Sen) över ${R.trendWindowDays} dagar.</li>
          <li><b>Tillfällig topp</b>: bara när återgången faktiskt har observerats.</li>
          <li>Återkommande kortvariga toppar jämförs med mätarens eget toppmönster.</li>
          <li>En nivå som höjts ligger kvar som jämförelse – den absorberas inte i baslinjen. Nollställ för att börja om.</li></ul>
        <h3>Prioritet 0–100</h3><p>Rangordning av vad som bör kontrolleras först: förändringens storlek, antal avläsningar och varaktighet, aktualitet, absolut nivå, infokoder, störmiljö och säsong. Samma händelse räknas en gång. Inte en sannolikhet för läcka.</p>
        <h3>Infokoder och händelser</h3><ul>
          <li>LEAK: vattnet har inte stått still en sammanhängande timme senaste dygnet – läcka efter mätaren möjlig (lista Efter mätare).</li>
          <li>BURST: högt flöde i 30 minuter – rörbrott efter mätaren möjligt.</li>
          <li>DRY: mätaren är inte vattenfylld. Inte kommunikationsfel.</li>
          <li>Leak Detector-händelse Läckage anger inte om läckan ligger före eller efter mätaren. Ej fastställt och Annat brus är händelser, inte läcka.</li>
          <li>Stängda händelser och Kamstrups Följ-markering visas som information.</li></ul>
        <h3>Säsong och grannar</h3><p>Verifierat årsmönster kräver minst två växlingar vinter/sommar. En vinter och en sommar räknas bara som möjligt mönster. Samtidig ökning på samma adress eller gata visas som möjlig gemensam påverkan – det visar inte läckans plats. Avstånd visas bara när båda adresserna har exakt kartposition.</p>
        ${selfCheckHtml()}
        ${learnedSummaryHtml()}
        <h3>Manuella beslut</h3><p>Konstaterad läcka och Lagad sätts bara manuellt. Automatiken markerar aldrig en läcka som lagad för att värdet sjunker. Bevaka är din manuella lista; Misstänk är automatisk upptäckt. Säsong/störning dämpar ett känt mönster men en tydlig ny avvikelse visas ändå.</p>
      </div>`;
    els.rulesDialog.showModal();
  }
  function backup() {
    const blob = new Blob([LeakBackup.stringify(state)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `leaksok-arbetsyta-${today()}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  let pendingRestore = null;
  $("backupInput").addEventListener("change", async (event) => {
    const file = event.target.files[0];
    if (!file) return;
    pendingRestore = null;
    try {
      pendingRestore = LeakBackup.parse(await file.text());
      $("restoreSummary").textContent = `${pendingRestore.files.length} exporter · ${Object.keys(pendingRestore.labels).length} beslut · ${pendingRestore.tripList.length} mätare i arbetslistan.`;
      $("restoreError").textContent = "";
      $("restoreApply").disabled = false;
      $("restoreDialog").showModal();
    } catch (error) { toast(`Kunde inte öppna säkerhetskopian: ${errorText(error)}`); }
    finally { event.target.value = ""; }
  });
  $("restoreApply").addEventListener("click", async () => {
    if (!pendingRestore || state.importing || folderImport.isBusy()) { $("restoreError").textContent = "Vänta tills pågående import är klar."; return; }
    $("restoreApply").disabled = true;
    state.importing = true;
    const previous = { files: state.files, labels: state.labels, tripList: state.tripList };
    try {
      const merged = LeakBackup.merge(previous, { ...pendingRestore, files: hydrateFiles(pendingRestore.files) });
      // Analyse before committing the transaction; a failed restore leaves
      // both the on-disk snapshot and the current workspace intact.
      const prepared = Engine.prepare(merged.files);
      Engine.analyzePrepared(prepared, merged.labels);
      await LeakStorage.saveAll(state.profileId, merged);
      Object.assign(state, merged);
      state.historyDirty = false;
      state.storageError = "";
      reanalyze(true);
      try { localStorage.setItem(LABEL_BACKUP_KEY, JSON.stringify(state.labels)); } catch { /* IndexedDB saved */ }
      pendingRestore = null;
      $("restoreDialog").close();
      renderSource();
      setImportStatus(`${state.files.length} exporter i historiken · arbetsytan återställd och sparad.`);
      toast("Säkerhetskopian tillagd. Befintlig historik och nyare beslut har behållits.");
    } catch (error) { $("restoreError").textContent = `Kunde inte återställa: ${errorText(error)}. Befintlig arbetsyta finns kvar.`; }
    finally { state.importing = false; $("restoreApply").disabled = false; }
  });
  async function clearFiles() {
    if (state.importing || folderImport.isBusy()) { toast("Vänta tills importen är klar."); return; }
    if (window.LeakAI?.busy?.()) { toast("Vänta tills AI-granskningen är klar."); return; }
    if (!confirm(`Rensa ${state.files.length} importerade filer på den här enheten? Manuella beslut, kommentarer och arbetslistan behålls.`)) return;
    try { await folderImport.disconnect(); }
    catch (error) { toast(`Kunde inte stoppa mappimporten: ${errorText(error)}. Inget har rensats.`); return; }
    const previous = state.files;
    const previousDirty = state.historyDirty;
    state.files = [];
    state.historyDirty = true;
    if (!await persist(true)) { state.files = previous; state.historyDirty = previousDirty; renderSource(); return; }
    reanalyze(true);
    await window.LeakAI?.clearDaily(state.profileId);
    setImportStatus("");
    renderImportLog([], []);
    toast("Importerade filer rensade och mappimport frånkopplad. Beslut och kommentarer finns kvar.");
  }

  // ---------------- events ----------------
  els.pickFiles.addEventListener("click", () => els.fileInput.click());
  els.fileInput.addEventListener("change", (e) => handleFiles(e.target.files));
  const drop = $("dropzone");
  ["dragenter", "dragover"].forEach((n) => drop.addEventListener(n, (e) => { e.preventDefault(); drop.classList.add("is-drag"); }));
  ["dragleave", "drop"].forEach((n) => drop.addEventListener(n, (e) => { e.preventDefault(); drop.classList.remove("is-drag"); }));
  drop.addEventListener("drop", (e) => handleFiles(e.dataTransfer.files));

  document.addEventListener("click", (event) => {
    const t = event.target;
    if (t.closest("[data-round]")) { refreshRound(); showRound(); return; }
    if (t.closest("#dailyButton")) { window.LeakAI?.openDaily(); return; }
    const aiButton = t.closest('[data-act="ai"], #focusAI, [data-sel="ai"]');
    if (aiButton) {
      const id = aiButton.closest('[data-detail]')?.dataset.detail || aiButton.closest('#chartDialogDetail')?.dataset.id || state.focusId;
      const meters=(aiButton.dataset.sel==='ai'?[...state.marked].map(id=>state.byId.get(id)):[state.byId.get(id)]).filter(Boolean);
      if(!meters.some(m=>m.series.length)){toast('Välj en mätare med avläsningar.');return;}
      window.LeakAI?.open(meters,{histories:state.prepared?.histories,latestExport:state.latestExport});
      return;
    }
    if (!t.closest("#contextMenu") && !els.menu.hidden && !t.closest("[data-act='menu']") && !t.closest("#focusMenu") && !t.closest("[data-sel='move']")) closeMenu();
    document.querySelectorAll("details.menu[open]").forEach((d) => { if (!d.contains(t)) d.open = false; });
    const pooledButton = t.closest("[data-pooled]");
    if (pooledButton) {
      const finding = (state.pooledSignals?.findings || []).find((f) => f.id === pooledButton.dataset.pooled);
      if (!finding) return;
      finding.ids.forEach((id) => { if (state.byId.has(id)) state.marked.add(id); });
      // Medlemmarna kan ligga under sina egna trösklar: visa dem i Alla mätare.
      if (!finding.ids.every((id) => state.byId.has(id) && inList(state.byId.get(id), state.list))) { state.list = "all"; state.page = 1; }
      state.focusId = state.byId.has(finding.peak.id) ? finding.peak.id : state.focusId;
      if (state.view !== "map") { state.view = "map"; try { localStorage.setItem(VIEW_KEY, state.view); } catch { /* valfritt */ } }
      lastMapKey = "";
      render();
      window.LeakField?.show("map");
      toast(`${finding.ids.length} mätare i den gemensamma ökningen markerade. Störst vid ${finding.peak.address}.`);
      return;
    }
    const streetMap = t.closest("[data-street-map]");
    if (streetMap) {
      const group = state.areaSignals.find(s => s.id === streetMap.dataset.streetMap);
      if (!group || !inSignalScope(group)) return;
      closeSmartPage();
      state.search = group.ids.map(id => state.byId.get(id).serial || id).join("; ");
      state.focusId = group.anchorId;
      group.ids.forEach(id => state.marked.add(id));
      setList("all", null, "map");
      return;
    }
    const areaButton = t.closest("[data-area-signal]");
    if (areaButton) {
      const signal = state.areaSignals.find((s) => s.id === areaButton.dataset.areaSignal);
      if (!signal) return;
      signal.ids.forEach((id) => state.marked.add(id));
      state.focusId = signal.anchorId;
      state.expanded.add(signal.anchorId);
      lastMapKey = "";
      render();
      toast(`${signal.count} mätare i området markerade. Tidigare markeringar finns kvar.`);
      return;
    }
    const fieldButton = t.closest("[data-field-lane]");
    if (fieldButton) { setList("dispatch", fieldButton.dataset.fieldLane); return; }
    const listButton = t.closest("[data-list]");
    if (listButton) {
      els.rail.querySelector(".rail-more")?.removeAttribute("open");
      if (event.detail) els.rail.classList.add("is-dismissed");
      setList(listButton.dataset.list); return;
    }
    const focusButton = t.closest("[data-focus]");
    if (focusButton) { setFocus(focusButton.dataset.focus); return; }
    const groupButton = t.closest("[data-newgroup]");
    if (groupButton) {
      const group = (state.newMeters?.groups || []).find((x) => x.key === groupButton.dataset.newgroup);
      if (group) { group.ids.forEach((id) => state.marked.add(id)); toast(`${group.ids.length} mätare i gruppen markerade.`); render(); }
      return;
    }
    if (t.closest("[data-act='import']")) els.fileInput.click();
    if (t.closest("[data-act='source']")) openSource();
    const viewButton = t.closest("button[data-view]");
    if (viewButton) {
      state.view = viewButton.dataset.view;
      try { localStorage.setItem(VIEW_KEY, state.view); } catch { /* optional */ }
      render();
      if (state.view === "map" && window.matchMedia("(max-width: 760px)").matches) els.focus.scrollIntoView({ behavior: "smooth", block: "start" });
    }
    if (t.closest("[data-close]")) t.closest("dialog")?.close();
    const info = t.closest("[data-info]")?.dataset.info;
    if (info) document.querySelectorAll("details.menu[open]").forEach((d) => { d.open = false; });
    if (info === "rules") openRules();
    if (info === "demo") { location.href = DEMO ? location.pathname : `${location.pathname}?visning`; return; }
    if (DEMO && ["backup", "restore", "lock", "clear"].includes(info)) { toast("Visningsläge: inget sparas och inget kan återställas här. Avsluta visningsläget för din egen arbetsyta."); return; }
    if (info === "backup") backup();
    if (info === "restore") $("backupInput").click();
    if (info === "lock") showProfile();
    if (info === "clear") clearFiles();
  });
  $("openWorklist").addEventListener("click", () => worklist.open());
  $("rail").addEventListener("change", (e) => { if (e.target.value && ["listSelect","insightSelect"].includes(e.target.id)) {
      e.target.closest(".rail-more")?.removeAttribute("open");
      setList(e.target.value);
    } });
  els.rail.addEventListener("pointerleave", () => els.rail.classList.remove("is-dismissed"));

  // Datorn visar listan bredvid kartan, så ett listval öppnar kartan. I
  // fältläget på telefon är Lista och Karta egna flikar: där behålls vyn om
  // inget annat begärs.
  function setList(key, lane = null, view = null) {
    if (!LIST[key]) return;
    clearTimeout(focusTimer);
    state.list = key;
    state.onlyMarked = false;
    state.searchReturn = "";
    state.fieldLane = key === "dispatch" ? lane : null;
    const fieldMode = Boolean(window.LeakField) && document.body.classList.contains("field-mode");
    state.view = view === "list" || view === "map" ? view : fieldMode ? state.view : "map";
    try { localStorage.setItem(VIEW_KEY, state.view); } catch { /* optional */ }
    state.page = 1;
    if (!state.marked.has(state.focusId) || !state.byId.has(state.focusId)) state.focusId = "";
    focusRequest++;
    lastMapKey = "";
    render();
    if (view) window.LeakField?.show(state.view);
  }

  // Window resize: keep selection and scroll; redraw only the row graphs when their
  // column width changes. Chart and map follow their containers via ResizeObserver.
  let resizeTimer = 0;
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (!state.files.length || sparkWidthNow() === state.sparkWidth) return;
      const y = window.scrollY;
      renderTable();
      window.scrollTo(0, y);
    }, 150);
  });

  let focusTimer = 0;
  // Fliken Lista i fältläget: en markering markerar bara. På datorn och på
  // Karta visar markeringen mätaren på kartan som förut.
  const markOnly = () => document.body.classList.contains("field-mode") && state.view === "list";
  els.rows.addEventListener("click", (event) => {
    const row = event.target.closest("tr[data-id]");
    const detail = event.target.closest("tr[data-detail]");
    const id = row?.dataset.id || detail?.dataset.detail;
    if (!id) return;
    const act = event.target.closest("[data-act]")?.dataset.act;
    if (event.target.matches("[data-mark]")) return;
    if (act === "menu") { openMenu(targetIds(id), 0, 0, event.target.closest("[data-act]")); return; }
    if (act === "expand") { state.expanded.has(id) ? state.expanded.delete(id) : state.expanded.add(id); renderTable(); return; }
    if (act === "chart") { openChart(id); return; }
    if (act === "worklist") { addToWorklist([id]); return; }
    if (detail) return;
    if (act === "focus" || !event.target.closest("button, input, textarea, select, a, label")) {
      // Highlight at once; open the panel after the double-click window so a
      // double-click on the row opens the large chart instead.
      clearTimeout(focusTimer);
      if (event.detail > 1) return;
      els.rows.querySelectorAll("tr.row").forEach((tr) => tr.classList.toggle("is-focus", tr.dataset.id === id));
      focusTimer = setTimeout(() => {
        setFocus(id, { keepRow: row });
      }, event.detail === 0 ? 0 : 230);
    }
  });
  els.rows.addEventListener("change", (event) => {
    if (event.target.matches("[data-mark]")) {
      const id = event.target.closest("tr").dataset.id;
      if (event.target.checked) state.marked.add(id); else state.marked.delete(id);
      event.target.closest("tr").classList.toggle("is-marked", event.target.checked);
      renderSelection();
      const page = state.visible.slice((state.page - 1) * state.pageSize, state.page * state.pageSize);
      const onPage = page.filter((m) => state.marked.has(m.id)).length;
      els.checkPage.checked = onPage === page.length;
      els.checkPage.indeterminate = onPage > 0 && onPage < page.length;
      if (event.target.checked && !markOnly()) setFocus(id, { scroll: false, keepRow: event.target.closest("tr") });
      else renderFocus();
    }
    if (event.target.matches("[data-comment]")) {
      setComment(event.target.closest("tr").dataset.detail, event.target.value);
      toast("Kommentaren sparad.");
    }
  });
  els.rows.addEventListener("dblclick", (event) => {
    const id = event.target.closest("tr[data-id]")?.dataset.id;
    if (id && !event.target.closest('button:not([data-act="focus"]), input, textarea')) {
      clearTimeout(focusTimer);
      openChart(id);
      setFocus(id, { scroll: false, keepRow: event.target.closest("tr[data-id]") });
    }
  });
  els.rows.addEventListener("contextmenu", (event) => {
    const id = event.target.closest("tr[data-id]")?.dataset.id;
    if (!id) return;
    event.preventDefault();
    openMenu(targetIds(id), event.clientX, event.clientY);
  });
  // Long press on touch opens the same menu.
  let pressTimer = 0, pressed = false;
  els.rows.addEventListener("pointerdown", (event) => {
    if (event.pointerType !== "touch") return;
    const id = event.target.closest("tr[data-id]")?.dataset.id;
    if (!id) return;
    pressed = false;
    pressTimer = setTimeout(() => { pressed = true; openMenu(targetIds(id), event.clientX, event.clientY); }, 550);
  });
  ["pointerup", "pointercancel", "pointermove"].forEach((n) => els.rows.addEventListener(n, (e) => { if (n !== "pointermove" || Math.abs(e.movementX) + Math.abs(e.movementY) > 6) clearTimeout(pressTimer); }));
  els.rows.addEventListener("click", (event) => { if (pressed) { event.stopImmediatePropagation(); event.preventDefault(); pressed = false; } }, true);

  $("chartDialogDetail").addEventListener("click", (event) => {
    const id = $("chartDialogDetail").dataset.id;
    const act = event.target.closest("[data-act]")?.dataset.act;
    if (act === "menu") openMenu(targetIds(id), 0, 0, event.target.closest("[data-act]"));
    if (act === "worklist") addToWorklist([id]);
  });
  $("chartDialogDetail").addEventListener("change", (event) => {
    if (event.target.matches("[data-comment]")) { setComment($("chartDialogDetail").dataset.id, event.target.value); toast("Kommentaren sparad."); }
  });

  els.checkPage.addEventListener("change", () => {
    const page = state.visible.slice((state.page - 1) * state.pageSize, state.page * state.pageSize);
    page.forEach((m) => (els.checkPage.checked ? state.marked.add(m.id) : state.marked.delete(m.id)));
    if (els.checkPage.checked && page.length && !markOnly()) {
      setFocus(state.marked.has(state.focusId) ? state.focusId : page[0].id);
      render();
      return;
    }
    render();
  });
  els.selection.addEventListener("click", (event) => {
    const act = event.target.closest("[data-sel]")?.dataset.sel;
    if (!act) return;
    const page = state.visible.slice((state.page - 1) * state.pageSize, state.page * state.pageSize);
    if (act === "page") page.forEach((m) => state.marked.add(m.id));
    if (act === "all") state.visible.forEach((m) => state.marked.add(m.id));
    if (act === "clear") state.marked.clear();
    if (act === "street") {
      const added = markStreets(state.marked.size ? [...state.marked] : [state.focusId].filter(Boolean));
      toast(added.meters ? `${added.meters} mätare på ${added.streets} gata${added.streets > 1 ? "or" : ""} markerade. Välj Beslut → Nya mätare för att jämföra dem med gatans median.` : "Ingen gata hittades för den valda mätaren.");
    }
    if (act === "move") { openMenu([...state.marked], 0, 0, event.target.closest("button")); return; }
    if (act === "incident") {
      els.selection.querySelector(".selection-menu").open = false;
      const repair = state.list === "confirmed";
      const ids = [...state.marked].filter(id => (state.byId.get(id)?.category === "confirmed") === repair);
      if (!ids.length) { toast("Redan registrerade läckor finns under Läcka."); return; }
      decide(ids, repair ? "repaired" : "leak");
      return;
    }
    if (act === "worklist") { addToWorklist([...state.marked]); return; }
    if (act === "route") { els.selection.querySelector(".selection-menu")?.removeAttribute("open"); openRoute([...state.marked]); return; }
    if (act === "only") { state.onlyMarked = !state.onlyMarked; state.page = 1; render(); return; }
    if (act === "excel") { worklist.exportMeters([...state.marked], `${state.marked.size} markerade i listan`, { listName: listTitle() }); return; }
    if (act === "excel-list") { worklist.exportMeters(state.visible.map((m) => m.id), `hela listan ${listTitle()} (${state.visible.length} mätare, i den ordning listan visas)`, { listName: listTitle() }); return; }
    if (act === "hide") { setHidden([...state.marked], state.list !== "hidden"); return; }
    if ((act === "page" || act === "all") && state.marked.size && !markOnly()) {
      const first = state.visible.find((m) => state.marked.has(m.id));
      if (first) { setFocus(state.marked.has(state.focusId) ? state.focusId : first.id); render(); return; }
    }
    render();
  });
  function refreshSearch(restore = true) {
    clearTimeout(focusTimer);
    state.onlyMarked = false;
    // Keep an explicitly marked meter open when clearing the query.
    // A new street, on the other hand, needs its own camera bounds.
    if (state.search.trim() || !state.marked.has(state.focusId)) state.focusId = "";
    state.page = 1;
    state.fieldLane = null;
    if (restore && state.searchReturn) {
      state.list = state.searchReturn;
      state.searchReturn = "";
    }
    render();
    els.rows.closest(".table-wrap").scrollTop = 0;
  }
  els.search.addEventListener("input", () => { state.search = els.search.value; refreshSearch(); });
  els.search.addEventListener("paste", event => {
    const text = event.clipboardData?.getData("text/plain");
    if (!text || !/[\r\n]/.test(text)) return;
    event.preventDefault();
    els.search.setRangeText(text.trim().replace(/[\r\n]+/g, "; "), els.search.selectionStart, els.search.selectionEnd, "end");
    els.search.dispatchEvent(new Event("input", { bubbles: true }));
  });
  $("searchScope").addEventListener("click", () => {
    if (state.searchReturn) return refreshSearch();
    state.searchReturn = state.list;
    state.list = "all";
    refreshSearch(false);
  });
  $("sortDirection").addEventListener("click", () => { state.sortReverse = !state.sortReverse; state.page = 1; render(); });
  function chooseSort(key) {
    if (!MeterView.sortOptions.some(o => o.key === key)) return;
    state.sort = key; state.sortReverse = false; state.page = 1;
    $("sortMenu").open = false; $("sortInfo").open = false;
    render();
  }
  els.sort.addEventListener("change", () => chooseSort(els.sort.value));
  $("sortOptions").addEventListener("click", event => {
    const button = event.target.closest("[data-sort-option]");
    if (button) { chooseSort(button.dataset.sortOption); $("sortMenu").querySelector("summary").focus({ preventScroll: true }); }
  });
  $("sortMenu").addEventListener("toggle", () => {
    if (!$("sortMenu").open) return;
    const panel = $("sortOptions");
    panel.style.maxHeight = `${Math.max(160, innerHeight - panel.getBoundingClientRect().top - 12)}px`;
  });
  $("sortMenu").addEventListener("keydown", event => {
    const menu = $("sortMenu"), buttons = [...menu.querySelectorAll("[data-sort-option]")];
    if (event.key === "Escape") { event.preventDefault(); menu.open = false; menu.querySelector("summary").focus(); return; }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault(); menu.open = true;
    const current = buttons.indexOf(document.activeElement);
    const index = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : current < 0 ? Math.max(0, buttons.findIndex(b => b.dataset.sortOption === state.sort)) : (current + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
    buttons[index].focus();
  });
  els.area.addEventListener("change", (event) => {
    const box = event.target;
    if (box.checked) state.areas.add(box.value); else state.areas.delete(box.value);
    refreshSearch();
  });
  $("areaMenu").addEventListener("click", (event) => {
    const action = event.target.closest("[data-areas]")?.dataset.areas;
    if (!action) return;
    if (action === "done" || action === "reset") {
      $("areaMenu").open = false;
      $("areaMenu").querySelector("summary").focus({ preventScroll: true });
      if (action === "done") return;
      state.areas.clear();
      state.areaMode = "include";
    } else state.areaMode = action;
    refreshSearch();
  });
  els.groupFilter.addEventListener("change", () => {
    state.excluded = new Set([...els.groupFilter.querySelectorAll("input:not(:checked)")].map((i) => i.value));
    refreshSearch();
  });
  document.addEventListener("click", (event) => {
    const b = event.target.closest("[data-sort]");
    if (!b || !MeterView.sortOptions.some(o => o.key === b.dataset.sort)) return;
    state.sortReverse = state.sort === b.dataset.sort ? !state.sortReverse : false;
    state.sort = b.dataset.sort;
    els.sort.value = state.sort;
    state.page = 1;
    render();
  });
  els.pageSize.addEventListener("change", () => { state.pageSize = Number(els.pageSize.value); state.page = 1; render(); });
  els.prev.addEventListener("click", () => { state.page--; render(); els.rows.closest(".table-wrap").scrollIntoView({ block: "start" }); });
  els.next.addEventListener("click", () => { state.page++; render(); els.rows.closest(".table-wrap").scrollIntoView({ block: "start" }); });
  $("focusClose").addEventListener("click", () => { setFocus("", { scroll: false }); });
  $("focusNavigate").addEventListener("click", () => { const m = state.byId.get(state.focusId); if (m) window.open(LeakMap.navigationUrl(m), "_blank", "noopener,noreferrer"); });
  $("focusMenu").addEventListener("click", (event) => { if (state.focusId) openMenu(targetIds(state.focusId), 0, 0, event.currentTarget); });
  els.focus.addEventListener("click", (event) => {
    const enlarge = event.target.closest("[data-focus-enlarge]")?.dataset.focusEnlarge;
    if (enlarge) { openChart(enlarge); return; }
    const chartAction = event.target.closest("[data-chart-action]")?.dataset.chartAction;
    if (chartAction) { state.chartHidden = chartAction === "close"; renderFocus(); return; }
    const style = event.target.closest("[data-map-style]")?.dataset.mapStyle;
    const tool = event.target.closest("[data-map-tool]")?.dataset.mapTool;
    const view = ensureMap();
    if (!view) return;
    if (style) view.setStyle(style);
    if (tool) view.setTool(event.target.closest("button").getAttribute("aria-pressed") === "true" ? "" : tool);
    if (event.target.closest("[data-map-action='locate']")) view.locate();
    if (event.target.closest("[data-map-action='results']")) view.fitResults();
    if (event.target.closest("[data-map-action='marked']")) view.fitMarked();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && $("areaMenu").open) {
      $("areaMenu").open = false;
      $("areaMenu").querySelector("summary").focus({ preventScroll: true });
      return;
    }
    if (event.key !== "Escape" || els.menu.hidden) return;
    // I en dialog stänger Esc först menyn; nästa Esc stänger dialogen.
    if (els.menu.parentElement !== document.body) event.preventDefault();
    closeMenu();
  });

  window.LeakApp = { state, visitHtml, recordVisit, refreshRound, reanalyze, render, applyDecision, markStreets, openDecision, setHidden, openChart, setFocus, worklist, handleFiles, folderImport, addToWorklist, setList, onsetOf, isFresh, inList, inArea, inSignalScope };

  // ---------------- visningsläge ----------------
  // Påhittad stad: samma import, analys och karta som riktiga exporter, men
  // adressregistret är påhittat, AI är avstängd och inget sparas på enheten.
  async function startDemo() {
    document.body.classList.add("demo-mode");
    state.profileName = "Visning";
    els.profileButton.textContent = "Lås";
    const banner = document.createElement("div");
    banner.className = "demo-banner";
    banner.setAttribute("role", "status");
    banner.innerHTML = `<b>Visningsläge</b><span>Påhittad stad, påhittade adresser och värden. Inget sparas.</span><button type="button" data-info="demo">Avsluta</button>`;
    document.body.prepend(banner);
    document.querySelectorAll('#infoMenu [data-info="demo"]').forEach((b) => { b.textContent = "Avsluta visningsläge"; });
    const data = LeakDemo.build(new Date());
    LeakAddressIndex.useDemo(data.addresses);
    const files = data.files.map((f) => new File([f.text], f.name, { type: "text/csv", lastModified: Date.now() }));
    await handleFiles(files);
    state.labels = structuredClone(data.labels);
    state.tripList = data.tripList.filter((e) => state.byId.has(e.id));
    reanalyze();
    setImportStatus(`Visningsläge · ${data.exportDays} påhittade exporter · ${state.meters.length.toLocaleString("sv-SE")} mätare i en påhittad stad.`);
    document.body.dataset.demoReady = "1";
  }

  // ---------------- start ----------------
  if (DEMO) startDemo();
  else if (window.indexedDB && window.LeakStorage) showProfile();
  reanalyze(true);
}());



