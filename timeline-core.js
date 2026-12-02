/* Timeline – logica condivisa dalla home (barra a 30 giorni) e dalla scheda Calendario timeline. Funzioni pure.
   Fonti degli eventi:
   • INTERNI: scheda Eventi (sections/eventi, kind 'evento') e «tappe» scritte a mano in Calendario timeline (kind 'tappa');
   • ESTERNI: letti dagli indirizzi (URL) dei siti esterni, salvati in Calendario timeline dentro la scheda della fonte (kind 'fonte', campo eventi[]).
   Un evento esterno da cui l'admin ha creato la scheda in Eventi (eventoId) non compare due volte: resta quello interno. */
export const TIPI=['Gara','Esame','Stage','Seminario','Allenamento','Scadenza','Evento','Altro'];
export const ORDINI=[['data','Per data'],['tipo','Per tipo di evento'],['interni','Prima gli interni, poi gli esterni'],['esterni','Prima gli esterni, poi gli interni'],['fonte','Per fonte'],['titolo','Per titolo (A–Z)']];
const CAT_EVENTI={seminario:'Seminario',gara:'Gara',allenamento:'Allenamento',altro:'Altro'};
const CAT_TAPPE={'Allenamento straordinario':'Allenamento'};
export const tipoDaTitolo=t=>{
  const s=String(t||'').toLowerCase();
  if(/\b(gara|trofeo|campionat|coppa|torneo|memorial|open|criterium|gran prix|grand prix)/.test(s))return 'Gara';
  if(/\besam/.test(s))return 'Esame';
  if(/\bstage\b/.test(s))return 'Stage';
  if(/\b(seminari|clinic|corso|workshop|formazione)/.test(s))return 'Seminario';
  if(/\ballenament/.test(s))return 'Allenamento';
  if(/\bscadenz/.test(s))return 'Scadenza';
  return 'Altro'};
const fineDi=e=>e.dataFine&&e.dataFine>e.data?e.dataFine:e.data;
const isD=d=>/^\d{4}-\d{2}-\d{2}$/.test(d||'');

/* elenco unico di eventi normalizzati.
   eventi = docs di sections/eventi; tappe = docs kind 'tappa'; fonti = docs kind 'fonte'. Restituisce solo quelli non ancora finiti (fine >= oggi), salvo tuttiIPassati. */
export function raccogli({eventi=[],tappe=[],fonti=[],oggi,tuttiIPassati=false}){
  const out=[],idEventi=new Set(eventi.filter(e=>e.kind==='evento').map(e=>e.id));
  for(const e of eventi){
    if(e.kind!=='evento'||!isD(e.data))continue;
    out.push({key:'ev:'+e.id,origine:'Interno',sorgente:'Eventi',tipo:CAT_EVENTI[e.cat]||'Altro',titolo:e.nome||e.title||'Evento',data:e.data,dataFine:'',luogo:e.luogo||'',link:'',eventoId:e.id,daFonte:e.daFonte||'',chiuso:!!e.chiuso})}
  for(const t of tappe){
    if((t.kind&&t.kind!=='tappa')||!isD(t.data))continue;
    out.push({key:'ta:'+t.id,origine:'Interno',sorgente:'Timeline',tipo:CAT_TAPPE[t.categoria]||t.categoria||'Altro',titolo:t.titolo||'Tappa',data:t.data,dataFine:isD(t.dataFine)?t.dataFine:'',luogo:t.luogo||'',link:'',tappaId:t.id})}
  for(const f of fonti){
    if(f.kind!=='fonte'||f.attiva===false)continue;
    for(const x of (Array.isArray(f.eventi)?f.eventi:[])){
      if(!x||!isD(x.data))continue;
      if(x.eventoId&&idEventi.has(x.eventoId))continue;   /* già diventato scheda in Eventi */
      const tipo=f.tipo&&f.tipo!=='Auto'?f.tipo:tipoDaTitolo(x.titolo);
      out.push({key:'ex:'+f.id+':'+x.k,origine:'Esterno',sorgente:f.nome||'Sito esterno',tipo,titolo:x.titolo,data:x.data,dataFine:isD(x.dataFine)?x.dataFine:'',luogo:x.luogo||'',link:x.link||'',incerto:!!x.incerto,fonteId:f.id,k:x.k,eventoId:x.eventoId||''})}}
  return out.filter(e=>tuttiIPassati||fineDi(e)>=oggi)}

const cmpData=(a,b)=>a.data.localeCompare(b.data)||a.titolo.localeCompare(b.titolo,'it');
export function ordina(lista,modo='data'){
  const L=[...lista],ti=e=>{const i=TIPI.indexOf(e.tipo);return i<0?99:i};
  switch(modo){
    case 'tipo':return L.sort((a,b)=>ti(a)-ti(b)||cmpData(a,b));
    case 'interni':return L.sort((a,b)=>(a.origine===b.origine?0:a.origine==='Interno'?-1:1)||cmpData(a,b));
    case 'esterni':return L.sort((a,b)=>(a.origine===b.origine?0:a.origine==='Esterno'?-1:1)||cmpData(a,b));
    case 'fonte':return L.sort((a,b)=>a.sorgente.localeCompare(b.sorgente,'it')||cmpData(a,b));
    case 'titolo':return L.sort((a,b)=>a.titolo.localeCompare(b.titolo,'it')||a.data.localeCompare(b.data));
    default:return L.sort(cmpData)}}

/* barra della home: un punto per giorno (con eventi) nei prossimi `giorni` giorni. Un evento che dura più giorni compare nel giorno in cui inizia (o oggi, se è già iniziato). */
export function perGiorno(lista,oggi,giorni=30){
  const t0=new Date(+oggi.slice(0,4),+oggi.slice(5,7)-1,+oggi.slice(8,10)),m=new Map();
  const off=d=>Math.round((new Date(+d.slice(0,4),+d.slice(5,7)-1,+d.slice(8,10))-t0)/864e5);
  for(const e of lista){
    const f=fineDi(e);if(f<oggi)continue;
    const o=Math.max(0,off(e.data));if(o>giorni)continue;
    if(!m.has(o))m.set(o,[]);m.get(o).push(e)}
  return [...m.entries()].sort((a,b)=>a[0]-b[0]).map(([o,ev])=>({off:o,data:(()=>{const d=new Date(t0.getFullYear(),t0.getMonth(),t0.getDate()+o);return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')})(),eventi:ordina(ev,'data')}))}
