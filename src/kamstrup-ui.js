/* LeakSök × Kamstrup (Mer → LeakSök × Kamstrup): visar LeakKamstrupCompare för
   senaste exporten i valt område. Tre grupper som öppnar sina listor och
   försprånget mellan kurvans start och Kamstrups flagga. Läser bara appens
   tillstånd; ändrar inget och skickar inget. */
(function (root) {
  const doc = root.document;
  const K = () => root.LeakKamstrupCompare;
  const app = () => root.LeakApp;
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const dayFmt = new Intl.DateTimeFormat("sv-SE", { day: "numeric", month: "short" });
  const daysText = (n) => `${n} ${Math.abs(n) === 1 ? "dag" : "dagar"}`;
  const SHOWN = 12;
  let dialog = null, current = null;

  function ensure() {
    if (dialog) return dialog;
    dialog = doc.createElement("dialog");
    dialog.id = "kamstrupDialog";
    dialog.className = "wide-dialog kx-dialog";
    dialog.setAttribute("aria-labelledby", "kxTitle");
    dialog.addEventListener("click", onClick);
    doc.body.append(dialog);
    return dialog;
  }

  function compute() {
    const a = app();
    return K().compare({ meters: a.state.meters, files: a.state.files, onsetOf: a.onsetOf, inScope: (m) => a.inArea(m) });
  }

  function open() {
    if (!K() || !app()?.state) return;
    ensure();
    render();
    if (!dialog.open) dialog.showModal();
  }

  function group(key, list, title, text, tone) {
    return `<button type="button" class="kx-group tone-${tone}" data-kx-list="${key}"${list.length ? "" : " disabled"}>
      <b>${list.length}</b><span class="kx-title">${esc(title)}</span><span class="kx-text">${esc(text)}</span>${list.length ? `<span class="kx-go">Visa i listan →</span>` : ""}</button>`;
  }

  function render() {
    const a = app();
    const head = `<div class="dialog-head"><div><p class="eyebrow">Jämförelse · senaste exporten</p><h2 id="kxTitle">LeakSök × Kamstrup</h2><p class="small">Kamstrups egna flaggor (rang i Mätare av intresse och ljudhändelse Läckage) bredvid LeakSöks bedömning av kurvan. Räknas på enheten.</p></div><button type="button" class="secondary" data-close>Stäng</button></div>`;
    if (!a.state.files.length) { current = null; dialog.innerHTML = `${head}<div class="kx-body"><p>Importera exporter först.</p></div>`; return; }
    const r = current = compute();
    const total = Math.max(1, r.total);
    const bar = (n, tone) => n ? `<i class="tone-${tone}" style="flex:${n}" title="${n}"></i>` : "";
    const leadRows = r.leads.slice(0, SHOWN).map((l) => `<tr><td><button type="button" class="link kx-meter" data-kx-meter="${esc(l.id)}">${esc(l.address)}</button></td><td>${esc(dayFmt.format(l.onset))}</td><td>${esc(dayFmt.format(l.kamstrupFirst))}</td><td class="kx-diff ${l.days > 0 ? "ahead" : l.days < 0 ? "behind" : ""}">${l.days > 0 ? `${daysText(l.days)} före` : l.days < 0 ? `${daysText(-l.days)} efter` : "samma dag"}</td></tr>`).join("");
    const lead = r.leads.length ? `<section class="kx-lead">
        <div class="kx-lead-big"><b>${r.medianAhead == null ? "–" : r.medianAhead}</b><span>${r.medianAhead == null ? "inget fall där kurvan steg först" : `${r.medianAhead === 1 ? "dag" : "dagar"} före, median`}</span></div>
        <div class="kx-lead-text"><h3>Försprång i kurvan</h3><p>I <b>${r.ahead}</b> av ${r.leads.length} fall som båda ser började ökningen i kurvan före Kamstrups pågående flagga${r.sameDay ? `, i ${r.sameDay} samma dag` : ""}${r.behind ? ` och i ${r.behind} flaggade Kamstrup först` : ""}. Startdagen är samma som i Nytt 14 dagar.</p></div>
        <div class="kx-scroll"><table class="week-table"><thead><tr><th>Adress</th><th>Kurvan steg</th><th>Kamstrup flaggade</th><th>Skillnad</th></tr></thead><tbody>${leadRows}</tbody></table></div>
        ${r.leads.length > SHOWN ? `<p class="hint">${r.leads.length - SHOWN} till i listan Båda ser.</p>` : ""}
      </section>` : "";
    dialog.innerHTML = `${head}<div class="kx-body">
      <p class="kx-headline">${esc(K().headline(r))}</p>
      <div class="kx-bar" aria-hidden="true">${bar(r.onlyLeakSok.length, "leaksok")}${bar(r.both.length, "both")}${bar(r.onlyKamstrup.length, "kamstrup")}</div>
      <div class="kx-groups">
        ${group("k_leaksok", r.onlyLeakSok, "Bara LeakSök", "Kurvan stiger, Kamstrup har ingen rang eller ljudhändelse än.", "leaksok")}
        ${group("k_both", r.both, "Båda ser", "LeakSök flaggar och Kamstrup har rang eller ljudhändelse Läckage.", "both")}
        ${group("k_kamstrup", r.onlyKamstrup, "Bara Kamstrup", "Kamstrup flaggar men nivån står still i historiken. Kontrollera innan du åker.", "kamstrup")}
      </div>
      ${lead}
      <p class="hint kx-defs">Båda verktygen behövs: Kamstrups ljudhändelser hör läckor som inte syns som en nivåökning, och LeakSök ser förändringar över dagar och veckor. ${a.state.areas.size ? "Gäller valt område. " : ""}${Math.round((100 * r.both.length) / total)} % av de flaggade ser båda.</p>
    </div>`;
  }

  function onClick(event) {
    const list = event.target.closest("[data-kx-list]")?.dataset.kxList;
    if (list) { dialog.close(); app()?.setList(list, null, "list"); root.LeakField?.show?.("list"); return; }
    const id = event.target.closest("[data-kx-meter]")?.dataset.kxMeter;
    if (id) app()?.openChart(id);
  }

  doc.addEventListener("click", (event) => {
    if (event.target instanceof Element && event.target.closest('[data-info="kamstrup"]')) open();
  });

  root.LeakKamstrupUI = { open, report: () => current };
})(window);
