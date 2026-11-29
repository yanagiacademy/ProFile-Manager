/* Menu a panino: in ogni pagina i pulsanti della barra in alto (← Suite, Chat, Sincronizza, Account, Esci, Notifiche, Aggiorna…)
   e il nome utente stanno in un menu ☰. Restano visibili solo il pallino di sincronizzazione, il logo e il campo di ricerca.
   Le pagine ridisegnano la barra a ogni aggiornamento: un MutationObserver la trasforma di nuovo e il menu resta aperto se lo era. */
(() => {
  if (window.__pfmPanino) return; window.__pfmPanino = true;
  const st = document.createElement("style");
  st.textContent = `.pm-burger{flex:none;min-width:42px;min-height:42px;display:inline-flex;align-items:center;justify-content:center;border:1px solid var(--ln,#D3D9E3);background:transparent;color:var(--tx,#14213D);border-radius:10px;padding:0;cursor:pointer}
.pm-burger svg{width:22px;height:22px}
.pm-panel{position:absolute;top:100%;left:8px;min-width:210px;max-width:calc(100vw - 16px);background:var(--sf,#fff);color:var(--tx,#14213D);border:1px solid var(--ln,#D3D9E3);border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,.22);padding:6px;display:flex;flex-direction:column;gap:4px;z-index:8}
.pm-panel[hidden]{display:none}
.pm-panel .btn,.pm-panel .ib{display:flex;align-items:center;gap:10px;width:100%;max-width:none;min-height:44px;justify-content:flex-start;text-align:left;text-decoration:none;box-sizing:border-box}
.pm-panel .ib span{display:inline!important}
.pm-panel .who{display:block!important;max-width:none;white-space:normal;padding:6px 10px 8px;font-size:.85rem;color:var(--mu,#667);border-bottom:1px solid var(--ln,#D3D9E3);margin-bottom:2px}`;
  document.head.appendChild(st);

  let aperto = false;
  const imposta = v => {
    aperto = v;
    document.querySelectorAll(".pm-panel").forEach(p => { p.hidden = !v });
    document.querySelectorAll(".pm-burger").forEach(b => b.setAttribute("aria-expanded", v ? "true" : "false"));
  };
  function trasforma(top) {
    const voci = [...top.children].filter(el => !el.matches(".pfm-led,.pm-burger,.pm-panel") && (el.matches("a,button") || el.classList.contains("who")));
    top.dataset.pm = "1";
    if (!voci.length) return;
    const b = document.createElement("button");
    b.type = "button"; b.className = "pm-burger"; b.setAttribute("aria-label", "Menu"); b.setAttribute("aria-haspopup", "true"); b.setAttribute("aria-expanded", "false");
    b.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true" focusable="false"><line x1="4" y1="7" x2="20" y2="7"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="17" x2="20" y2="17"/></svg>';
    const p = document.createElement("div");
    p.className = "pm-panel"; p.setAttribute("role", "region"); p.setAttribute("aria-label", "Menu"); p.hidden = !aperto;
    voci.forEach(v => p.appendChild(v));        // i nodi si spostano con i loro gestori di click già collegati
    top.insertBefore(b, top.firstChild);
    top.insertBefore(p, b.nextSibling);
    b.setAttribute("aria-expanded", aperto ? "true" : "false");
    b.onclick = e => { e.stopPropagation(); imposta(!aperto) };
  }
  const scansiona = () => document.querySelectorAll(".top:not([data-pm])").forEach(trasforma);
  document.addEventListener("click", e => {
    if (!aperto) return;
    if (e.target.closest(".pm-panel a,.pm-panel button")) { setTimeout(() => imposta(false), 0); return }   // dopo la scelta il menu si chiude
    if (!e.target.closest(".pm-panel,.pm-burger")) imposta(false);
  });
  document.addEventListener("keydown", e => { if (e.key === "Escape" && aperto) imposta(false) });
  new MutationObserver(scansiona).observe(document.documentElement, {childList: true, subtree: true});
  scansiona();
})();
