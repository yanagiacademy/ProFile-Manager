/* Apertura "da controllare": quando si arriva da un avviso della Home (indirizzo con ?da=1),
   la sezione scorre da sola sul primo elemento che richiede attenzione e lo evidenzia.
   - riconosce gli elementi già marcati dalle sezioni: .tr.alarm, .card.alarm, .chip.bad (rosso), poi .chip.warn e .hot (giallo);
   - attende che la pagina finisca di disegnarsi (dati dalla cache, poi da Telegram/Firebase) per un massimo di 12 secondi;
   - mostra una barra fissa «Da controllare: N · Prossimo ›» per passare da un elemento al successivo;
   - toglie ?da=1 dall'indirizzo, così un aggiornamento della pagina non ripete lo scorrimento. */
(() => {
  const P = new URLSearchParams(location.search);
  if (!P.has("da")) return;
  try { P.delete("da"); const q = P.toString(); history.replaceState(null, "", location.pathname + (q ? "?" + q : "") + location.hash); } catch (e) {}

  const FORTI = ".tr.alarm,.card.alarm,[data-da],.chip.bad,.bd.r";
  const DEBOLI = ".chip.warn,.hot,.bd.w";
  const RIGA = ".tr,.frow,.rw,.row,.card,.res,li,tr";
  const ridotto = matchMedia("(prefers-reduced-motion: reduce)").matches;

  const st = document.createElement("style");
  st.textContent = `
.pfm-evid{outline:3px solid var(--er,#B3261E);outline-offset:3px;border-radius:8px;scroll-margin-top:110px;scroll-margin-bottom:200px;${ridotto ? "" : "animation:pfmPulse 1.1s ease-in-out 3"}}
@keyframes pfmPulse{0%,100%{outline-color:var(--er,#B3261E)}50%{outline-color:transparent}}
#pfm-da{position:fixed;left:12px;right:12px;top:calc(58px + env(safe-area-inset-top,0px));z-index:14;display:flex;gap:8px;align-items:center;justify-content:space-between;
  background:var(--sf,#fff);color:var(--tx,#14213D);border:1px solid var(--er,#B3261E);border-radius:10px;padding:8px 12px;box-shadow:0 2px 10px rgba(0,0,0,.18);font-size:.92rem}
#pfm-da b{color:var(--er,#B3261E)}
#pfm-da button{border:1px solid var(--ln,#D3D9E3);background:transparent;border-radius:8px;padding:6px 10px;min-height:36px}
#pfm-da .nx{background:var(--ac,#1B2A4A);color:var(--bg,#EEF1F4);border-color:transparent;font-weight:700}`;
  document.head.appendChild(st);

  const elenco = () => {
    const visti = new Set(), out = [];
    for (const sel of [FORTI, DEBOLI]) {
      document.querySelectorAll(sel).forEach(el => {
        if (el.closest("#pfm-da,.ov,.pv-ov,.top")) return;
        const t = el.closest(RIGA) || el;
        if (!visti.has(t)) { visti.add(t); out.push(t); }
      });
      if (out.length) break;                     // gli elementi rossi hanno la precedenza sui gialli
    }
    return out;
  };

  let idx = -1, barra = null;
  const vai = n => {
    const l = elenco(); if (!l.length) return false;
    document.querySelectorAll(".pfm-evid").forEach(x => x.classList.remove("pfm-evid"));
    idx = ((n % l.length) + l.length) % l.length;
    const el = l[idx];
    el.classList.add("pfm-evid");
    el.scrollIntoView({ behavior: ridotto ? "auto" : "smooth", block: "center" });
    disegna(l.length);
    return true;
  };
  const disegna = tot => {
    if (!barra) { barra = document.createElement("div"); barra.id = "pfm-da"; barra.setAttribute("role", "status"); document.body.appendChild(barra); }
    barra.innerHTML = `<span><b>Da controllare:</b> ${idx + 1} di ${tot}</span><span>${tot > 1 ? '<button class="nx" type="button">Prossimo ›</button> ' : ""}<button class="cl" type="button" aria-label="Chiudi">✕</button></span>`;
    const nx = barra.querySelector(".nx"); if (nx) nx.onclick = () => vai(idx + 1);
    barra.querySelector(".cl").onclick = () => { barra.remove(); barra = null; document.querySelectorAll(".pfm-evid").forEach(x => x.classList.remove("pfm-evid")); };
  };

  let fatto = false, t0 = Date.now(), tm = 0;
  const prova = () => {
    if (fatto) return;
    if (vai(0)) { fatto = true; mo.disconnect(); return; }
    if (Date.now() - t0 > 12000) { fatto = true; mo.disconnect(); }
  };
  const mo = new MutationObserver(() => { clearTimeout(tm); tm = setTimeout(prova, 250); });
  const avvia = () => { mo.observe(document.body, { childList: true, subtree: true }); prova(); setTimeout(prova, 12100); };
  if (document.body) avvia(); else addEventListener("DOMContentLoaded", avvia);
})();
