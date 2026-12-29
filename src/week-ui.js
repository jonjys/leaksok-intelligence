/* Veckorapport (Mer → Veckorapport): visar LeakWeekReport för vald vecka,
   skriver ut eller sparar som PDF med webbläsarens utskrift och laddar ner
   samma rapport som Excel. Läser bara appens tillstånd; ändrar inget. */
(function (root) {
  const doc = root.document;
  const W = () => root.LeakWeekReport;
  const app = () => root.LeakApp;
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const category = (c) => root.LeakEngine?.CATEGORY?.[c]?.label || c || "";
  const time = (d) => (d ? `${W().fmtDay(d)} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}` : "–");
  const SHOWN = 25;

  let dialog = null, weekKey = "", current = null;

  function ensure() {
    if (dialog) return dialog;
    dialog = doc.createElement("dialog");
    dialog.id = "weekDialog";
    dialog.className = "wide-dialog week-dialog";
    dialog.setAttribute("aria-labelledby", "weekTitle");
    dialog.addEventListener("click", onClick);
    dialog.addEventListener("change", (event) => { if (event.target.id === "weekSelect") { weekKey = event.target.value; render(); } });
    doc.body.append(dialog);
    return dialog;
  }

  function input() {
    const a = app();
    return { meters: a.state.meters, labels: a.state.labels, files: a.state.files, onsetOf: a.onsetOf, selfCheck: a.state.selfCheck, latestExport: a.state.latestExport, now: new Date() };
  }

  function open(key) {
    if (!W() || !app()?.state) return;
    ensure();
    if (key) weekKey = key;
    render();
    if (!dialog.open) dialog.showModal();
  }

  function render() {
    const data = input();
    const list = W().weeks(data);
    const week = list.find((w) => w.key === weekKey) || W().defaultWeek(list);
    weekKey = week?.key || "";
    const head = `<div class="dialog-head"><div><h2 id="weekTitle">Veckorapport</h2><p class="small">Räknas på enheten ur importerade exporter och dina beslut. Skickas ingenstans.</p></div>
      <div class="week-actions no-print">${list.length ? `<label class="week-pick">Vecka <select id="weekSelect">${list.map((w) => `<option value="${esc(w.key)}"${w.key === weekKey ? " selected" : ""}>${esc(w.label)}${w.ongoing ? " (pågår)" : ""}</option>`).join("")}</select></label>
      <button type="button" class="secondary" data-week="print">Skriv ut / PDF</button><button type="button" class="primary" data-week="excel">Excel</button>` : ""}<button type="button" class="secondary" data-close>Stäng</button></div></div>`;
    if (!week) { current = null; dialog.innerHTML = `${head}<div class="week-report"><p>Importera exporter först. Rapporten visar sedan veckans läge.</p></div>`; return; }
    const r = current = W().compute({ ...data, week });
    dialog.innerHTML = head + body(r, list.find((w) => w.key === week.key)?.ongoing);
  }

  function tile(label, value, tone, note = "") {
    return `<div class="week-tile tone-${tone}"><b>${esc(value)}</b><span>${esc(label)}</span>${note ? `<small>${esc(note)}</small>` : ""}</div>`;
  }

  function meterLink(row) {
    const known = app()?.state?.byId?.has(row.id);
    return known ? `<button type="button" class="link week-meter" data-week-meter="${esc(row.id)}">${esc(row.address)}</button>` : esc(row.address);
  }

  function body(r, ongoing) {
    const W_ = W();
    const tiles = [
      tile("vardagar med export", `${r.exportDays.length}/${r.workdays.length}`, "ink", r.missing.length ? `saknas ${r.missing.map((k) => W_.fmtDay(new Date(`${k}T00:00:00`))).join(", ")}` : ""),
      tile("nya signaler", r.signals.length, "amber"),
      tile("Åk ut (beslut)", r.byType.manual_dispatch || 0, "red"),
      tile("konstaterade läckor", r.confirmed.length, "leak"),
      tile("lagade", r.repaired.length, "green"),
      tile("reaktionstid", r.reactionMedian == null ? "–" : W_.fmtDays(r.reactionMedian), "blue", r.reactions.length ? `median av ${r.reactions.length} beslut` : "inga åtgärder med känd start"),
    ].join("");
    const facts = [
      ongoing ? "Veckan pågår: siffrorna gäller fram till i dag." : "",
      r.current ? `Läget vid senaste export: ${r.current.dispatch} Åk ut, ${r.current.suspect} Misstänk, ${r.current.activeLeaks} ${r.current.activeLeaks === 1 ? "aktiv läcka" : "aktiva läckor"}.` : "",
      r.selfCheck ? `Din träffsäkerhet: ${r.selfCheck.seen} av ${r.selfCheck.tested} registrerade läckor syntes i förväg som Misstänk eller Åk ut (${r.selfCheck.share} %).` : "",
    ].filter(Boolean).map((t) => `<p>${esc(t)}</p>`).join("");

    const leaks = [...r.confirmed.map((c) => ({ ...c, kind: c.uncertain ? "Konstaterad (osäkert datum)" : "Konstaterad läcka" })), ...r.repaired.map((c) => ({ ...c, kind: "Lagad" }))];
    const leakTable = leaks.length ? `<div class="week-scroll"><table class="week-table"><thead><tr><th>Adress</th><th>Händelse</th><th>Datum</th><th class="opt">Ledning</th><th>Flaggad i förväg</th></tr></thead><tbody>${leaks.map((c) => `<tr><td>${meterLink(c)}</td><td>${esc(c.kind)}</td><td>${esc(W_.fmtDay(c.date))}</td><td class="opt">${esc(W_.lineText(c.lineType) || "–")}</td><td>${c.leadDays == null ? "–" : esc(W_.fmtDays(c.leadDays))}</td></tr>`).join("")}</tbody></table></div>` : `<p class="hint">Inga konstaterade läckor eller lagningar registrerade med datum den här veckan.</p>`;

    const signals = r.signals.slice(0, SHOWN);
    const signalTable = r.signals.length ? `<div class="week-scroll"><table class="week-table"><thead><tr><th>Adress</th><th>Status</th><th>Började</th><th class="opt">Nivå nu</th><th>Beslut</th></tr></thead><tbody>${signals.map((s) => `<tr><td>${meterLink(s)}</td><td>${esc(category(s.category))}</td><td>${esc(W_.fmtDay(s.onset))}</td><td class="opt">${s.value == null ? "–" : esc(s.value)}</td><td>${esc(s.decision || "–")}</td></tr>`).join("")}</tbody></table></div>${r.signals.length > SHOWN ? `<p class="hint">${r.signals.length - SHOWN} till finns i Excel.</p>` : ""}` : `<p class="hint">Inga nya Misstänk eller Åk ut började den här veckan enligt dagens analys.</p>`;

    const counts = Object.entries(r.byType).sort((a, b) => b[1] - a[1]).map(([t, n]) => `<span class="week-chip">${esc(W_.DECISION_LABELS[t])} <b>${n}</b></span>`).join("");
    const decisionTable = r.decisions.length ? `<div class="week-chips">${counts}</div><div class="week-scroll"><table class="week-table"><thead><tr><th>Tid</th><th>Adress</th><th>Beslut</th></tr></thead><tbody>${r.decisions.slice(0, SHOWN * 2).map((d) => `<tr><td>${esc(time(d.at))}</td><td>${meterLink(d)}</td><td>${esc(d.label)}</td></tr>`).join("")}</tbody></table></div>${r.decisions.length > SHOWN * 2 ? `<p class="hint">${r.decisions.length - SHOWN * 2} till finns i Excel.</p>` : ""}` : `<p class="hint">Inga beslut den här veckan.</p>`;

    return `<div class="week-report">
      <p class="week-period">${esc(r.week.label)}</p>
      <p class="week-summary">${esc(W_.summary(r))}</p>
      <div class="week-tiles">${tiles}</div>
      ${facts ? `<div class="week-facts">${facts}</div>` : ""}
      <section><h3>Konstaterade läckor och lagningar <span>${leaks.length}</span></h3>${leakTable}</section>
      <section><h3>Nya signaler <span>${r.signals.length}</span></h3>${signalTable}</section>
      <section><h3>Beslut <span>${r.decisions.length}</span></h3>${decisionTable}</section>
      <p class="hint week-defs">Nya signaler = Misstänk och Åk ut vars ökning började under veckan enligt dagens analys. Reaktionstid = dagar från ökningens start till Åk ut, Konstaterad läcka, Lagad eller Kontakta FÄ. Flaggad i förväg kommer från Din träffsäkerhet. Utskrivet ${esc(time(r.generatedAt))}.</p>
    </div>`;
  }

  async function excel(button) {
    if (!current) return;
    const label = button.textContent;
    button.disabled = true;
    button.textContent = "Skapar Excel…";
    try {
      const bytes = await root.LeakXlsx.write(W().workbook(current, { categoryLabel: category }));
      const url = URL.createObjectURL(new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
      const a = doc.createElement("a");
      a.href = url; a.download = W().fileName(current);
      doc.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      button.textContent = "Excel sparad";
      setTimeout(() => { button.textContent = label; button.disabled = false; }, 2000);
    } catch (error) {
      button.textContent = "Försök igen";
      button.disabled = false;
      const p = dialog.querySelector(".week-error") || dialog.querySelector(".week-report").insertAdjacentElement("afterbegin", Object.assign(doc.createElement("p"), { className: "form-error week-error" }));
      p.textContent = `Excel kunde inte skapas: ${error.message}`;
    }
  }

  // Utskrift: bara rapporten, med veckan i dokumentets namn (blir PDF-filens
  // namn). Under utskriften visas dialogen som vanlig (inte modal) dialog: en
  // modal ligger i webbläsarens översta lager och delas sämre på flera sidor.
  let modalBefore = false, titleBefore = "";
  function printMode(on) {
    if (!dialog) return;
    if (on) {
      if (doc.body.classList.contains("print-week")) return;
      doc.body.classList.add("print-week");
      titleBefore = doc.title;
      if (current) doc.title = `LeakSök veckorapport ${current.week.key}`;
      let modal = true;
      try { modal = dialog.matches(":modal"); } catch { /* äldre webbläsare */ }
      if (dialog.open && modal) { modalBefore = true; dialog.close(); dialog.show(); }
    } else {
      if (!doc.body.classList.contains("print-week")) return;
      doc.body.classList.remove("print-week");
      doc.title = titleBefore || doc.title;
      if (modalBefore) { modalBefore = false; dialog.close(); dialog.showModal(); }
    }
  }
  function print() {
    if (!current) return;
    printMode(true);
    const done = () => { root.removeEventListener("afterprint", done); printMode(false); };
    root.addEventListener("afterprint", done);
    try { root.print(); } finally {
      // Webbläsare utan afterprint: återställ när utskriften inte längre pågår.
      setTimeout(() => { if (!root.matchMedia("print").matches) done(); }, 1500);
    }
  }

  function onClick(event) {
    const act = event.target.closest("[data-week]")?.dataset.week;
    if (act === "print") print();
    if (act === "excel") excel(event.target.closest("button"));
    const id = event.target.closest("[data-week-meter]")?.dataset.weekMeter;
    if (id) app()?.openChart(id);
  }

  doc.addEventListener("click", (event) => {
    if (event.target instanceof Element && event.target.closest('[data-info="week"]')) open();
  });

  root.LeakWeekUI = { open, printMode, report: () => current };
})(window);
