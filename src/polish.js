/* Små presentationseffekter och släpp-var-som-helst. Rör aldrig analys, historik
   eller beslut: den enda kopplingen är att skicka släppta filer till importen. */
(function () {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const rows = document.getElementById("rows");
  let enterTimer = 0;
  function enterRows() {
    if (!rows || reduced.matches) return;
    rows.classList.remove("enter");
    requestAnimationFrame(() => {
      rows.classList.add("enter");
      clearTimeout(enterTimer);
      enterTimer = setTimeout(() => rows.classList.remove("enter"), 900);
    });
  }
  // Ny lista: listknappar i menyn, översta siffrorna och fältlägets flikar.
  document.addEventListener("click", (e) => {
    if (e.target instanceof Element && e.target.closest("[data-list], [data-field-lane], [data-target]")) enterRows();
  }, true);

  // Klar import: ljussvep över statusraden och listan glider in.
  const status = document.getElementById("importStatus"), line = document.getElementById("importLine");
  if (status && line && typeof MutationObserver === "function") {
    new MutationObserver(() => {
      if (!/Sparat på denna enhet|redan i historiken/.test(status.textContent || "") || reduced.matches) return;
      line.classList.remove("is-fresh");
      void line.offsetWidth;
      line.classList.add("is-fresh");
      enterRows();
    }).observe(status, { childList: true, characterData: true, subtree: true });
  }

  // Släpp exportfilerna var som helst på sidan. Själva släppytan längre ned
  // sköter sina egna släpp.
  const veil = document.createElement("div");
  veil.className = "drop-veil"; veil.hidden = true; veil.setAttribute("aria-hidden", "true");
  veil.innerHTML = "<div><b>Släpp exportfilerna här</b><span>.xlsx, .xls eller .csv</span></div>";
  document.body.appendChild(veil);
  let depth = 0;
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
  let wanted = false;
  const show = () => { wanted = true; veil.hidden = false; requestAnimationFrame(() => { if (wanted) veil.classList.add("on"); }); };
  const hide = () => { wanted = false; depth = 0; veil.classList.remove("on"); setTimeout(() => { if (!wanted) veil.hidden = true; }, 200); };
  window.addEventListener("dragenter", (e) => { if (!hasFiles(e)) return; if (!depth++) show(); });
  window.addEventListener("dragover", (e) => { if (hasFiles(e)) e.preventDefault(); });
  window.addEventListener("dragleave", (e) => { if (hasFiles(e) && --depth <= 0) hide(); });
  window.addEventListener("drop", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    hide();
    if (e.target instanceof Element && e.target.closest("#dropzone")) return;
    if (e.dataTransfer.files.length) window.LeakApp?.handleFiles(e.dataTransfer.files);
  });
}());
