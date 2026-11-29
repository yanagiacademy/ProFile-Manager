/* Cassetta medica – logica condivisa dalla scheda (cassetta-medica.js) e dagli avvisi della Home.
   Ogni articolo ha due posti: cassetta e magazzino. Per ciascuno: quantità, quantità minima e più scadenze (pezzi + data).
   Campi: qtaC, minC, scadC[{n,d}]  ·  qtaM, minM, scadM[{n,d}]. Gli articoli salvati col vecchio formato (quantita, minimo, scadenza) vengono letti come «cassetta». */
export const SOGLIA = 60;                                   /* giorni: entro questo limite una scadenza è «in scadenza» */
const oggi = () => new Date().toLocaleDateString("sv-SE");
const gg = d => Math.round((new Date(d + "T00:00:00") - new Date(oggi() + "T00:00:00")) / 864e5);
const num = v => { const n = Math.round(Number(v)); return Number.isFinite(n) && n > 0 ? n : 0 };
const righe = a => (Array.isArray(a) ? a : []).map(r => ({ n: num(r && r.n) || 1, d: String((r && r.d) || "") })).filter(r => /^\d{4}-\d{2}-\d{2}$/.test(r.d)).sort((a, b) => a.d.localeCompare(b.d));

export function norm(i) {
  i = i || {};
  if (["qtaC", "scadC", "minC", "qtaM", "scadM", "minM"].some(k => i[k] !== undefined))
    return { ...i, qtaC: num(i.qtaC), minC: num(i.minC), qtaM: num(i.qtaM), minM: num(i.minM), scadC: righe(i.scadC), scadM: righe(i.scadM) };
  const q = num(i.quantita);
  return { ...i, qtaC: q, minC: num(i.minimo), qtaM: 0, minM: 0, scadC: i.scadenza ? righe([{ n: q || 1, d: i.scadenza }]) : [], scadM: [] };
}

const posto = (q, min, scad) => {
  let sc = 0, inn = 0;
  for (const r of scad) { const g = gg(r.d); if (g < 0) sc += r.n; else if (g <= SOGLIA) inn += r.n }
  const f = scad.find(r => gg(r.d) >= 0);
  return { q, min, sc, inn, prima: f ? f.d : null, sotto: min > 0 && q <= min, usato: q > 0 || min > 0 || scad.length > 0 };
};

export function stato(i) {
  const x = norm(i), C = posto(x.qtaC, x.minC, x.scadC), M = posto(x.qtaM, x.minM, x.scadM);
  const tutte = [...x.scadC, ...x.scadM].map(r => r.d).sort();
  return { x, C, M, prima: tutte[0] || "", problema: !!(C.sc || C.inn || M.sc || M.inn || C.sotto || M.sotto) };
}

/* elementi della scheda (come li legge scheda-lista.js) */
export const articoli = l => l.filter(i => i.kind === "cassetta" || (!i.kind && i.nome));
export const contaProblemi = l => articoli(l).filter(i => stato(i).problema).length;
