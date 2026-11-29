/* Pulsante «Sincronizza»: verifica che quello che hai caricato sia su Telegram e che quello che è su Telegram sia sul tuo dispositivo,
   e RIPETE (fino a 4 giri) finché tutto risulta allineato. Controlla SOLO Telegram: nessuna lettura su Firebase.
   Passi: account e connessione · coda dello storico · dati Telegram → dispositivo · copia salvata nel dispositivo ·
          file presenti su Telegram · avviso agli altri dispositivi. */
import {tgConfigured, hasSession, tgClient, tgEntity, tgErrText, tgReset, withTimeout} from "./telegram.js";
import {GRUPPO_DATI, syncCompleto, syncLeggero, versioneRegistro, svuotaCodaStorico, verificaCacheLocale, verificaFileTelegram, avvisaAltri} from "./fsx.js";

const GIRI = 4;
const PASSI = [
  ["acc", "Account e connessione a Telegram"],
  ["att", "Voci dello storico in attesa di andare su Telegram"],
  ["reg", "Dati su Telegram → questo dispositivo"],
  ["loc", "Copia salvata nel dispositivo"],
  ["tgf", "File presenti su Telegram"],
  ["alt", "Avviso agli altri dispositivi"],
];
const ICO = {att: "·", run: "⏳", ok: "✓", warn: "⚠", ko: "✕"};
const COL = {att: "var(--mu,#667)", run: "var(--ac,#1B2A4A)", ok: "#2E9E5B", warn: "#B7791F", ko: "#D93025"};
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"}[c]));
const pausa = ms => new Promise(r => setTimeout(r, ms));
let aperto = false;

export function apriSincronizza() {
  if (aperto) return;
  aperto = true;
  let fermo = false, inCorso = false;

  if (!document.getElementById("pfm-sync-css")) {
    const st = document.createElement("style"); st.id = "pfm-sync-css";
    st.textContent = `#pfm-sync{position:fixed;inset:0;z-index:90;background:rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center;padding:12px}
#pfm-sync .bx{background:var(--sf,#fff);color:var(--tx,#14213D);border:1px solid var(--ln,#D3D9E3);border-radius:12px;width:100%;max-width:520px;max-height:88vh;overflow:auto;padding:16px;box-shadow:0 8px 30px rgba(0,0,0,.3)}
#pfm-sync h2{margin:0 0 4px;font-size:1.1rem}#pfm-sync .sub{margin:0 0 12px;font-size:.88rem;color:var(--mu,#667)}
#pfm-sync ul{list-style:none;margin:0 0 12px;padding:0}#pfm-sync li{display:flex;gap:10px;padding:7px 0;border-top:1px solid var(--ln,#D3D9E3);font-size:.9rem}
#pfm-sync li:first-child{border-top:0}#pfm-sync .i{flex:none;width:22px;text-align:center;font-weight:700}#pfm-sync .t{flex:1;min-width:0}#pfm-sync .d{display:block;font-size:.8rem;color:var(--mu,#667);overflow-wrap:anywhere}
#pfm-sync .fin{padding:10px 12px;border-radius:8px;border:1px solid var(--ln,#D3D9E3);margin:0 0 12px;font-size:.9rem;display:none}
#pfm-sync .az{display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap}#pfm-sync button{min-height:40px;padding:8px 14px;border-radius:8px;border:1px solid var(--ln,#D3D9E3);background:transparent;color:inherit}
#pfm-sync button.pr{background:var(--ac,#1B2A4A);color:var(--bg,#EEF1F4);border-color:transparent;font-weight:700}`;
    document.head.appendChild(st);
  }
  const ov = document.createElement("div"); ov.id = "pfm-sync"; ov.setAttribute("role", "dialog"); ov.setAttribute("aria-modal", "true"); ov.setAttribute("aria-label", "Sincronizza");
  ov.innerHTML = `<div class="bx"><h2>Sincronizza</h2><p class="sub" id="sy-sub">Controllo che tutto sia su Telegram e sul tuo dispositivo…</p>
<ul>${PASSI.map(([k, t]) => `<li data-k="${k}"><span class="i">·</span><span class="t">${esc(t)}<span class="d"></span></span></li>`).join("")}</ul>
<div class="fin" id="sy-fin" role="status"></div>
<div class="az"><button type="button" id="sy-rip" hidden>Ripeti</button><button type="button" class="pr" id="sy-chi">Chiudi</button></div></div>`;
  document.body.appendChild(ov);

  const $ = s => ov.querySelector(s);
  const set = (k, stato, det) => {
    const li = ov.querySelector(`li[data-k="${k}"]`); if (!li) return;
    const i = li.querySelector(".i"); i.textContent = ICO[stato]; i.style.color = COL[stato];
    li.querySelector(".d").textContent = det ? " " + det : "";
  };
  const reset = () => PASSI.forEach(([k]) => set(k, "att", ""));
  const chiudi = () => { fermo = true; ov.remove(); aperto = false };
  $("#sy-chi").onclick = chiudi;
  ov.addEventListener("click", e => { if (e.target === ov && !inCorso) chiudi() });
  $("#sy-rip").onclick = () => { $("#sy-rip").hidden = true; avvia() };

  async function giro(n) {
    const problemi = [];        // cose ancora da sistemare: giustificano un altro giro
    const note = [];            // cose che non si possono sistemare da qui: si riportano alla fine

    /* 1) account e connessione (tutti gli utenti hanno Telegram) */
    if (n === 1) {
      set("acc", "run", "");
      if (!tgConfigured() || !hasSession()) {
        set("acc", "ko", "Telegram non collegato: accedi dalla Chat");
        note.push("Telegram non collegato su questo dispositivo: apri la Chat, accedi e ripeti.");
        return {problemi, note, stop: true};
      }
      const verifica = () => withTimeout((async () => { await tgClient(); await tgEntity(GRUPPO_DATI) })(), 30000, "TIMEOUT_ACCOUNT");
      try { await verifica() } catch (e) { await tgReset(); await verifica() }
      set("acc", "ok", "collegato");
    }
    if (fermo) return {problemi, note, stop: true};

    /* 2) quello che il dispositivo aveva in coda per Telegram (storico dei movimenti) */
    set("att", "run", "");
    try { const k = await svuotaCodaStorico(); set("att", "ok", k ? k + " voci inviate" : "niente in coda") }
    catch (e) { set("att", "warn", tgErrText(e)); problemi.push("Coda dello storico: " + tgErrText(e)) }
    if (fermo) return {problemi, note, stop: true};

    /* 3) dati: Telegram → dispositivo (1° giro completo, poi leggero; si ripete finché non arriva più niente di nuovo) */
    set("reg", "run", n === 1 ? "rileggo tutto da Telegram…" : "controllo le novità…");
    try {
      if (n === 1) await syncCompleto(); else await syncLeggero();
      let v0 = versioneRegistro();
      for (let i = 0; i < 3 && !fermo; i++) {
        await syncLeggero(); const v1 = versioneRegistro();
        if (v1.lastId === v0.lastId && v1.n === v0.n) break; v0 = v1;
      }
      const v = versioneRegistro();
      set("reg", "ok", v.n + " elementi in " + v.sez + " sezioni, tutti scaricati");
    } catch (e) { set("reg", "ko", tgErrText(e)); problemi.push("Lettura da Telegram: " + tgErrText(e)); }
    if (fermo) return {problemi, note, stop: true};

    /* 4) la copia nel dispositivo è davvero salvata? */
    set("loc", "run", "");
    try {
      const c = await verificaCacheLocale();
      if (c.ok) set("loc", "ok", c.elementi + " elementi salvati e riletti");
      else { set("loc", "warn", "il dispositivo non conserva la copia (spazio pieno o navigazione privata?)"); note.push("Il dispositivo non riesce a salvare la copia locale: libera spazio o esci dalla navigazione privata.") }
    } catch (e) { set("loc", "warn", tgErrText(e)); note.push("Copia locale non verificabile.") }

    /* 5) i file esistono ancora su Telegram? (solo al 1° giro: se mancano non si possono ricreare da qui) */
    if (n === 1) {
      set("tgf", "run", "");
      try {
        const t = await verificaFileTelegram((a, b) => set("tgf", "run", a + " di " + b));
        if (t.mancanti.length) { set("tgf", "warn", t.mancanti.length + " su " + t.tot + " non trovati: " + t.mancanti.slice(0, 3).map(x => x.title).join("; ")); note.push(t.mancanti.length + " file registrati non risultano più su Telegram (es. " + t.mancanti[0].title + "): vanno ricaricati.") }
        else set("tgf", "ok", t.tot + " file presenti");
      } catch (e) { set("tgf", "warn", tgErrText(e)); note.push("File su Telegram non verificabili: " + tgErrText(e)) }
    }
    return {problemi, note};
  }

  async function avvia() {
    if (inCorso) return; inCorso = true; fermo = false; reset();
    const fin = $("#sy-fin"); fin.style.display = "none";
    let ris = null, errore = "";
    try {
      for (let n = 1; n <= GIRI && !fermo; n++) {
        $("#sy-sub").textContent = "Giro " + n + " di " + GIRI + (n > 1 ? " — ripeto finché tutto è allineato" : "");
        ris = await giro(n);
        if (ris.stop || ris.problemi.length === 0) break;
        if (n < GIRI) await pausa(2500);
      }
      if (!fermo) { set("alt", "run", ""); const ok = await avvisaAltri(); set("alt", ok ? "ok" : "warn", ok ? "gli altri dispositivi si aggiornano subito" : "non riuscito: si aggiornano entro pochi secondi") }
    } catch (e) { console.error(e); errore = tgErrText(e) }
    inCorso = false;
    if (fermo) return;
    const tutto = !errore && ris && ris.problemi.length === 0 && ris.note.length === 0;
    fin.style.display = "block";
    fin.style.borderColor = tutto ? "#2E9E5B" : "#B7791F";
    if (errore) fin.innerHTML = "<b>Sincronizzazione interrotta:</b> " + esc(errore) + ". Controlla la connessione e riprova.";
    else if (tutto) fin.innerHTML = "<b>✓ Tutto online e sul tuo dispositivo.</b> Quello che hai caricato è su Telegram e quello che è su Telegram è sul dispositivo.";
    else {
      const el = [...(ris ? ris.problemi : []), ...(ris ? ris.note : [])];
      fin.innerHTML = "<b>Non è tutto a posto:</b><br>" + el.map(x => "• " + esc(x)).join("<br>") + (ris && ris.problemi.length ? "<br>Dopo " + GIRI + " giri restano problemi: premi Ripeti, oppure mandami questo elenco." : "");
    }
    $("#sy-sub").textContent = "Fatto.";
    $("#sy-rip").hidden = false;
  }
  avvia();
}
