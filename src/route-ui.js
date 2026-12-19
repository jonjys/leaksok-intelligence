/* Rutt-dialogen: planerar körordning mellan markerade mätare, visar en
   schematisk karta, Google Maps-länkar och Excel/PNG-export. */
(function (root) {
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const Route = () => root.LeakRoute;

  function create(api) {
    const dialog = api.dialog;
    let state = null; // { ids, stops, plan, start, title, intro, notes }

    function download(blob, name) {
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    }

    async function locate(ids) {
      const meters = ids.map((id) => api.getMeter(id)).filter(Boolean);
      let coords = new Map();
      try { coords = await root.LeakMap.resolvePositions(meters); } catch { /* adressregistret kunde inte hämtas: stoppen listas utan position */ }
      return meters.map((m) => {
        const c = coords.get(m.id);
        return { id: m.id, address: m.address, serial: m.serial, lat: c?.lat, lng: c?.lng };
      });
    }

    function replan() {
      state.plan = Route().plan(state.stops, { start: state.start });
      render();
    }

    function render() {
      const { plan, stops } = state;
      const R = Route();
      const located = plan.order.length;
      const items = plan.order.map((s) => `<li><span class="route-n">${s.stop}</span><div><b>${esc(s.address)}</b><span class="sub">${esc(s.serial || s.id)}${s.legMeters ? ` · ${esc(R.fmtMeters(s.legMeters))} från förra` : ""}</span>${state.notes?.[s.id] ? `<span class="why">${esc(state.notes[s.id])}</span>` : ""}</div><a class="link" href="https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${s.lat.toFixed(6)},${s.lng.toFixed(6)}`)}" target="_blank" rel="noopener noreferrer">Navigera</a></li>`).join("");
      const lost = plan.unlocated.map((s) => `<li class="no-pos"><span class="route-n">–</span><div><b>${esc(s.address)}</b><span class="sub">Position saknas – ligger sist. Rätta kartadressen i mätarens vy.</span></div><a class="link" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(s.address || "")}" target="_blank" rel="noopener noreferrer">Sök</a></li>`).join("");
      const links = plan.links.map((l) => `<a class="button secondary" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">Google Maps · stopp ${l.from}–${l.to}</a>`).join("");
      dialog.innerHTML = `
        <form method="dialog">
          <div class="dialog-head"><div><h2 id="routeTitle">${esc(state.title || "Rutt")} · ${stops.length} mätare</h2>
            ${state.intro ? `<p class="small">${esc(state.intro)}</p>` : ""}<p class="small">${located ? `Körordning som minimerar sträckan. ${plan.start ? "Startar vid din plats." : "Startpunkten väljs så att vägen blir kortast."}` : "Ingen av mätarna har en känd position än."}</p></div>
            <button type="button" class="secondary" data-route="close">Stäng</button></div>
          ${located ? `<div class="route-stats" role="group" aria-label="Ruttens mått">
            <div><b>${located}</b><span>stopp</span></div>
            <div><b>${esc(R.fmtMeters(plan.totalMeters))}</b><span>ca körsträcka</span></div>
            <div><b>${esc(R.fmtMinutes(plan.driveMinutes))}</b><span>ca tid inkl. 4 min/stopp</span></div>
            ${plan.savedMeters > 100 ? `<div class="good"><b>−${esc(R.fmtMeters(plan.savedMeters))}</b><span>mot markeringsordningen</span></div>` : ""}</div>
          <div class="route-map" aria-label="Schematisk karta över rutten">${R.svg(plan)}</div>
          <p class="small muted">Schematisk karta: stoppens inbördes läge, ingen bakgrundskarta. Sträckor är fågelväg × 1,3 – en uppskattning, inte navigering. Öppna Google Maps för riktiga vägar.</p>` : ""}
          <div class="route-start" role="group" aria-label="Startpunkt">
            <button type="button" class="secondary" data-route="best" aria-pressed="${!plan.start}">Bästa start</button>
            <button type="button" class="secondary" data-route="near-me" aria-pressed="${!!plan.start}">Börja nära mig</button>
          </div>
          <ol class="route-stops">${items}${lost}</ol>
          ${links ? `<div class="route-links">${links}</div>` : ""}
          <p class="form-error" role="alert"></p>
          <div class="route-actions">
            <button type="button" class="primary" data-route="excel" ${located ? "" : "disabled"}>Ladda ner Excel med karta</button>
            <button type="button" class="secondary" data-route="png" ${located ? "" : "disabled"}>Ladda ner kartbild (PNG)</button>
            <button type="button" class="secondary" data-route="worklist">Lägg i arbetslista</button>
          </div>
        </form>`;
    }

    dialog.addEventListener("click", async (event) => {
      const act = event.target.closest("[data-route]")?.dataset.route;
      if (!act || !state) return;
      event.preventDefault();
      const error = dialog.querySelector(".form-error");
      if (act === "close") { dialog.close(); return; }
      if (act === "best") { state.start = null; replan(); return; }
      if (act === "worklist") { api.addToWorklist(state.ids); dialog.querySelector('[data-route="worklist"]').textContent = "Tillagd"; return; }
      if (act === "near-me") {
        if (!navigator.geolocation) { error.textContent = "Platsbestämning finns inte i den här webbläsaren."; return; }
        error.textContent = "Hämtar din plats…";
        navigator.geolocation.getCurrentPosition((pos) => { state.start = { lat: pos.coords.latitude, lng: pos.coords.longitude }; replan(); },
          () => { error.textContent = "Platsen kunde inte hämtas. Tillåt plats i webbläsaren eller använd Bästa start."; }, { enableHighAccuracy: false, timeout: 10000, maximumAge: 120000 });
        return;
      }
      const button = event.target.closest("button");
      const label = button.textContent;
      try {
        button.disabled = true; button.textContent = "Skapar…";
        const image = await Route().toPng(state.plan);
        const stamp = new Date();
        if (act === "png") {
          if (!image) throw new Error("Kartbilden kunde inte skapas i den här webbläsaren.");
          download(new Blob([image.bytes], { type: "image/png" }), `Leaksok-rutt-${stamp.toISOString().slice(0, 10)}-${state.plan.order.length}-stopp.png`);
        }
        if (act === "excel") {
          const meters = state.ids.map((id) => api.getMeter(id)).filter(Boolean);
          const workbook = root.LeakFieldExport.buildWorkbook(meters, { labels: api.getLabels(), exportedAt: stamp, listName: "Rutt", population: api.getPopulation?.() || meters, route: { plan: state.plan, image } });
          const bytes = await root.LeakXlsx.write(workbook);
          const name = `Leaksok-Rutt-${stamp.toISOString().slice(0, 10)}-${meters.length}-matare.xlsx`;
          download(new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), name);
          api.notify?.(`Excel med rutt och karta skapad: ${name}${image ? "" : " (utan kartbild)"}`);
        }
      } catch (e) { error.textContent = `Det gick inte: ${e.message}`; }
      finally { button.disabled = false; button.textContent = label; }
    });

    async function open(ids, options = {}) {
      ids = ids.filter((id) => api.getMeter(id));
      if (ids.length < 1) { api.notify?.("Markera minst en mätare först."); return; }
      state = { ids, stops: [], plan: Route().plan([]), start: null, title: options.title, intro: options.intro, notes: options.notes };
      dialog.innerHTML = `<form method="dialog"><div class="dialog-head"><div><h2 id="routeTitle">${esc(options.title || "Rutt")} · ${ids.length} mätare</h2><p class="small">Hämtar positioner…</p></div><button type="button" class="secondary" data-route="close">Stäng</button></div></form>`;
      if (!dialog.open) dialog.showModal();
      state.stops = await locate(ids);
      if (!dialog.open) return;
      replan();
    }

    return { open };
  }

  root.LeakRouteUI = { create };
}(typeof globalThis !== "undefined" ? globalThis : this));
