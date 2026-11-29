/* Cartelle per evento nella scheda Ricevute.
   Ogni evento con cartella ha una LETTERA (A, B, … Z, AA, AB…), assegnata in ordine e mai riusata (si guardano anche gli eventi).
   Le ricevute dentro la cartella hanno numeri progressivi + la lettera dell'evento: Evento Tizio → 1A, 2A, 3A…; Evento Caio → 1B, 2B, 3B… */
export const lettera = i => { let s = ""; for (i = i + 1; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + (i - 1) % 26) + s; return s };   /* 0→A, 25→Z, 26→AA */
export const indiceLettera = l => { let n = 0; for (const c of String(l || "").toUpperCase()) { if (c < "A" || c > "Z") return -1; n = n * 26 + c.charCodeAt(0) - 64 } return n - 1 };
export const isCartella = i => !!i && i.kind === "folder" && !!i.ricLettera;
/* prossima lettera libera: dopo la più alta già usata nelle cartelle e/o negli eventi (liste di elementi con ricLettera) */
export const prossimaLettera = (...liste) => { let max = -1; for (const l of liste) for (const x of l || []) { const k = indiceLettera(x && x.ricLettera); if (k > max) max = k } return lettera(max + 1) };
/* prossimo numero della cartella: il più alto «N + lettera» già usato (anche archiviato) + 1 */
export const numeroSuccessivo = (lett, nums) => { const re = new RegExp("^(\\d+)" + String(lett).toUpperCase() + "$", "i"); let max = 0; for (const n of nums || []) { const m = re.exec(String(n || "").trim()); if (m) max = Math.max(max, parseInt(m[1], 10)) } return (max + 1) + String(lett).toUpperCase() };
