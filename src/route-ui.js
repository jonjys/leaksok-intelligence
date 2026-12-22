/* Rutt-dialogen: planerar körordning mellan markerade mätare, visar en
   gatukarta, Google Maps-länkar och Excel/PNG-export. */
(function (root) {
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const Route = () => root.LeakRoute;

  function create(api) {
    const dialog = api.dialog;
    let state = null; // { ids, stops, plan, start, title, intro, notes }

    let map, resize, controller, lastRequest = 0, gpsToken = 0;
    function cleanup() {
      controller?.abort();
      controller = null;
      resize?.disconnect();
      map?.remove();
      map = null;
    }
    dialog.addEventListener("close", () => {
      if (!dialog.open) { cleanup(); state = null; gpsToken++; }
    });

    function drawMap(plan) {
      const host = dialog.querySelector(".route-map");
      if (!host) return;
      const L = root.L;
      if (!L?.map) {
        host.innerHTML = Route().svg(plan);
        host.classList.add("route-offline");
        return;
      }
      const touch = matchMedia("(pointer:coarse)").matches;
      const view = map = L.map(host,{scrollWheelZoom:false,dragging:!touch,tap:false,zoomAnimation:false,attributionControl:true});
      const tiles = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png",{
        maxZoom:19, attribution:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
      });
      const warning = dialog.querySelector(".tile-warning");
      let loaded = false;
      tiles.on("tileload",()=>{loaded=true; warning.hidden=true;});
      tiles.on("tileerror",()=>{if (!loaded) warning.hidden=false;});
      tiles.addTo(view);
      const positions = plan.order.map(s=>[s.lat,s.lng]);
      if (plan.start) positions.unshift([plan.start.lat,plan.start.lng]);
      const path = plan.road || positions;
      if (path.length>1) {
        L.polyline(path,{color:"#fff",weight:plan.road?9:5,opacity:.83,interactive:false}).addTo(view);
        L.polyline(path,{color:plan.road?"#155ed4":"#246176",weight:plan.road?5:3,
          dashArray:plan.road?null:"7 9",opacity:.95,interactive:false}).addTo(view);
      }
      const bounds = L.latLngBounds(positions).extend(L.latLngBounds(path));
      const fit = () => view.fitBounds(bounds,{padding:[34,36],maxZoom:17,animate:false});
      fit();
      dialog.querySelector("[data-fit]").onclick=fit;
      if (plan.start) L.circleMarker(positions[0],{radius:8,weight:3,color:"#fff",fillColor:"#146cff",fillOpacity:1})
        .addTo(view).bindTooltip("Din startplats");
      const pins = new Map();
      function select(stop, fromList) {
        const pin = pins.get(stop), row = dialog.querySelector(`[data-stop="${stop}"]`);
        if (!pin || !row) return;
        dialog.querySelector(".route-current")?.classList.remove("route-current");
        row.classList.add("route-current");
        if (fromList) {
          view.setView(pin.getLatLng(),Math.max(view.getZoom(),16),{animate:false});
          if (touch) host.scrollIntoView({block:"nearest"});
        } else row.scrollIntoView({block:"nearest"});
        pin.openPopup();
      }
      for (const s of plan.order) {
        const type = s.stop===1 ? "first" : s.stop===plan.order.length ? "last" : "";
        const icon = L.divIcon({className:`route-pin ${type}`,html:String(s.stop),iconSize:[30,30],iconAnchor:[15,15],popupAnchor:[0,-15]});
        const pin = L.marker([s.lat,s.lng],{icon,title:`${s.stop}. ${s.address}`,riseOnHover:true}).addTo(view);
        pin.bindPopup(`<b>${s.stop}. ${esc(s.address)}</b><br><a href="https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=${s.lat},${s.lng}" target="_blank" rel="noopener noreferrer">Navigera hit →</a>`);
        pin.on("click",()=>select(s.stop,false));
        pins.set(s.stop,pin);
      }
      dialog.querySelectorAll("[data-stop]").forEach(row=>{
        row.querySelector("button").onclick=()=>select(Number(row.dataset.stop),true);
      });
      if (root.ResizeObserver) {
        resize = new ResizeObserver(()=>{ if(map===view) view.invalidateSize({pan:false}); });
        resize.observe(host);
      }
    }

    async function roadRoute(button) {
      const plan = state.plan, url = Route().roadUrl(plan);
      const status = dialog.querySelector(".road-note");
      if (!url || controller) return;
      if (Date.now()-lastRequest<1100) { status.textContent="Vänta en sekund och försök igen."; return; }
      lastRequest=Date.now();
      const request = controller = new AbortController();
      const timer = setTimeout(()=>request.abort(),12000);
      button.disabled=true;
      status.textContent="Beräknar körväg längs gatorna…";
      try {
        const res = await fetch(url,{signal:request.signal,credentials:"omit",referrerPolicy:"origin"});
        if (!res.ok) throw new Error();
        const result = Route().withRoad(plan,await res.json());
        if (!result) throw new Error();
        if (state?.plan!==plan || !dialog.open || controller!==request) return;
        state.plan=result;
        render();
      } catch {
        if (state?.plan===plan && controller===request) status.textContent="Körväg saknas. Strecken visar bara ordningen. Försök igen eller öppna Google Maps.";
      } finally {
        clearTimeout(timer);
        if (controller===request) controller=null;
        button.disabled=false;
      }
    }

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
      cleanup();
      const { plan, stops } = state;
      const R = Route();
      const located = plan.order.length;
      const items = plan.order.map((s) => `<li data-stop="${s.stop}"><button type="button" class="route-n" aria-label="Visa stopp ${s.stop} på kartan">${s.stop}</button><div><b>${esc(s.address)}</b><span class="sub">${esc(s.serial || s.id)}${s.legMeters ? ` · ${esc(R.fmtMeters(s.legMeters))} från förra` : ""}</span>${state.notes?.[s.id] ? `<span class="why">${esc(state.notes[s.id])}</span>` : ""}</div><a class="link" href="https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${s.lat.toFixed(6)},${s.lng.toFixed(6)}`)}" target="_blank" rel="noopener noreferrer">Navigera</a></li>`).join("");
      const lost = plan.unlocated.map((s) => `<li class="no-pos"><span class="route-n">–</span><div><b>${esc(s.address)}</b><span class="sub">Position saknas – ligger sist. Rätta kartadressen i mätarens vy.</span></div><a class="link" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(s.address || "")}" target="_blank" rel="noopener noreferrer">Sök</a></li>`).join("");
      const links = plan.links.map((l) => `<a class="button secondary" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">Google Maps · stopp ${l.from}–${l.to}</a>`).join("");
      dialog.innerHTML = `
        <form method="dialog">
          <div class="dialog-head"><div><h2 id="routeTitle">${esc(state.title || "Rutt")} · ${stops.length} mätare</h2>
            ${state.intro ? `<p class="small">${esc(state.intro)}</p>` : ""}<p class="small">${located ? `${plan.start ? "Från din plats." : "Från stopp 1."} ${plan.unlocated.length ? `${plan.unlocated.length} utan position visas sist.` : ""}` : "Ingen av mätarna har en känd position än."}</p></div>
            <button type="button" class="secondary" data-route="close">Stäng</button></div>
          ${located ? `<div class="route-stats" role="group" aria-label="Ruttens mått">
            <div><b>${located}</b><span>stopp</span></div>
            <div><b>${esc(R.fmtMeters(plan.totalMeters))}</b><span>${plan.road ? "längs väg" : "uppskattad sträcka"}</span></div>
            <div><b>${esc(R.fmtMinutes(plan.driveMinutes))}</b><span>ca tid inkl. 4 min/stopp</span></div>
            ${plan.savedMeters > 100 ? `<div class="good"><b>−${esc(R.fmtMeters(plan.savedMeters))}</b><span>mot markeringsordningen</span></div>` : ""}</div>
          ` : ""}
          ${located ? `<div class="route-start">
            <button type="button" class="secondary" data-route="best" aria-pressed="${!plan.start}">Bästa start</button>
            <button type="button" class="secondary" data-route="near-me" aria-pressed="${!!plan.start}">Börja nära mig</button>
            ${!plan.road && R.roadUrl(plan) ? '<button type="button" class="primary" data-route="road" aria-describedby="roadNote">Visa körväg</button>' : ""}
            <div class="route-links">${links}</div>
          </div>` : ""}
          <div class="route-layout${located ? "" : " no-map"}">
            ${located ? `<div class="route-pane">
              <div class="route-canvas">
                <div class="route-map" aria-label="Gatukarta med numrerade stopp"></div>
                ${root.L?.map ? '<button type="button" class="secondary" data-fit>Visa hela rutten</button>' : ""}
              </div>
              <p class="tile-warning" ${root.L?.map ? "hidden" : ""}>Gatukartan kunde inte laddas. Öppna Google Maps för navigering.</p>
              <p id="roadNote" class="road-note" role="status">${plan.road ? "Blå linje: beräknad körväg utan trafikdata." : !R.roadUrl(plan) && located===1 ? "Välj Börja nära mig för en körväg till stoppet." : "Streckad linje: stoppens ordning, avstånd uppskattat från fågelvägen × 1,3. " + (R.roadUrl(plan) ? "Visa körväg skickar positionerna till routing.openstreetmap.de." : "Använd Google Maps för större rundor.")}</p>
              ${plan.road ? '<small>Rutt: <a href="https://routing.openstreetmap.de/about.html" target="_blank" rel="noopener">OSRM / FOSSGIS</a> · © OpenStreetMap · <a href="https://www.openstreetmap.org/fixthemap" target="_blank" rel="noopener">Rätta kartan</a></small>' : ""}
            </div>` : ""}
            <ol class="route-stops">${items}${lost}</ol>
          </div>
          <p class="form-error" role="alert"></p>
          <div class="route-actions">
            <button type="button" class="primary" data-route="excel" ${located ? "" : "disabled"}>Ladda ner Excel med karta</button>
            <button type="button" class="secondary" data-route="png" ${located ? "" : "disabled"}>Ladda ner kartbild (PNG)</button>
            <button type="button" class="secondary" data-route="worklist">Lägg i arbetslista</button>
          </div>
        </form>`;
      drawMap(plan);
    }

    dialog.addEventListener("click", async (event) => {
      const act = event.target.closest("[data-route]")?.dataset.route;
      if (!act || !state) return;
      event.preventDefault();
      const error = dialog.querySelector(".form-error");
      if (act === "close") { dialog.close(); return; }
      if (act === "road") return roadRoute(event.target.closest("button"));
      if (act === "best") { gpsToken++; state.start = null; replan(); return; }
      if (act === "worklist") { api.addToWorklist(state.ids); dialog.querySelector('[data-route="worklist"]').textContent = "Tillagd"; return; }
      if (act === "near-me") {
        if (!navigator.geolocation) { error.textContent = "Platsbestämning finns inte i den här webbläsaren."; return; }
        error.textContent = "Hämtar din plats…";
        const token=++gpsToken;
        navigator.geolocation.getCurrentPosition((pos) => { if (!dialog.open || token!==gpsToken) return; state.start = { lat: pos.coords.latitude, lng: pos.coords.longitude }; replan(); },
          () => { error.textContent = "Platsen kunde inte hämtas. Tillåt plats i webbläsaren eller använd Bästa start."; }, { enableHighAccuracy: false, timeout: 10000, maximumAge: 120000 });
        return;
      }
      const button = event.target.closest("button");
      const label = button.textContent;
      const snapshot = state, plan = state.plan;
      try {
        button.disabled = true; button.textContent = "Skapar…";
        const image = await Route().toPng(plan);
        if (state!==snapshot || !dialog.open) return;
        const stamp = new Date();
        if (act === "png") {
          if (!image) throw new Error("Kartbilden kunde inte skapas i den här webbläsaren.");
          download(new Blob([image.bytes], { type: "image/png" }), `Leaksok-rutt-${stamp.toISOString().slice(0, 10)}-${plan.order.length}-stopp.png`);
        }
        if (act === "excel") {
          const meters = state.ids.map((id) => api.getMeter(id)).filter(Boolean);
          const workbook = root.LeakFieldExport.buildWorkbook(meters, { labels: api.getLabels(), exportedAt: stamp, listName: "Rutt", population: api.getPopulation?.() || meters, route: { plan, image } });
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
      cleanup(); gpsToken++;
      const session = state = { ids, stops: [], plan: Route().plan([]), start: null, title: options.title, intro: options.intro, notes: options.notes };
      dialog.innerHTML = `<form method="dialog"><div class="dialog-head"><div><h2 id="routeTitle">${esc(options.title || "Rutt")} · ${ids.length} mätare</h2><p class="small">Hämtar positioner…</p></div><button type="button" class="secondary" data-route="close">Stäng</button></div></form>`;
      if (!dialog.open) dialog.showModal();
      session.stops = await locate(ids);
      if (!dialog.open || state!==session) return;
      replan();
    }

    return { open };
  }

  root.LeakRouteUI = { create };
}(typeof globalThis !== "undefined" ? globalThis : this));
