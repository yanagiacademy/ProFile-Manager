/* Cassetta medica: per ogni articolo quantità, quantità minima e più scadenze (pezzi + data), sia in cassetta sia in magazzino.
   Evidenzia scaduti, in scadenza (entro 60 giorni) e quantità sotto il minimo. Logica in cassetta-logica.js (usata anche dagli avvisi della Home). */
import {avvia,badge,fmtD} from "./scheda-lista.js";
import {norm,stato} from "./cassetta-logica.js";
const somma=a=>(a||[]).reduce((s,r)=>s+(Number(r.n)||0),0);
const sc=(L,et,b)=>{if(L.sc)b.push(badge(et+': '+L.sc+' scaduti','r'));if(L.inn)b.push(badge(et+': '+L.inn+' in scadenza','w'));if(!L.sc&&!L.inn&&L.prima)b.push(badge(et+': scade il '+fmtD(L.prima),'g'))};
avvia({sec:'cassetta-medica',kind:'cassetta',nome:'Cassetta medica',nuovo:'Nuovo articolo',norm,
  introW:'Per ogni articolo: quantità, quantità minima e scadenze (anche diverse per i singoli pezzi) in cassetta e in magazzino. Scaduti, in scadenza (entro 60 giorni) e sotto il minimo sono evidenziati.',introR:'Il contenuto della cassetta di primo soccorso e del magazzino, con quantità e scadenze.',
  campi:[{k:'nome',label:'Articolo',t:'text',req:1,ph:'Es. Buste ghiaccio'},
    {k:'qtaC',label:'Quantità cassetta',t:'number',def:0},
    {k:'scadC',label:'Scadenze cassetta',t:'scad',hint:'Una riga per ogni scadenza diversa: quanti pezzi e la data.'},
    {k:'minC',label:'Quantità minima cassetta',t:'number',z:1,ph:'Sotto questo numero compare l’avviso'},
    {k:'qtaM',label:'Quantità magazzino',t:'number',def:0,z:1},
    {k:'scadM',label:'Scadenze magazzino',t:'scad',hint:'Una riga per ogni scadenza diversa: quanti pezzi e la data.'},
    {k:'minM',label:'Quantità minima magazzino',t:'number',z:1,ph:'Sotto questo numero compare l’avviso'},
    {k:'dove',label:'Dove si trova',t:'text',ph:'Es. Cassetta in palestra'},{k:'appunti',label:'Note',t:'textarea'}],
  valida:D=>{for(const [l,q,s] of [['In cassetta','qtaC','scadC'],['In magazzino','qtaM','scadM']]){const t=somma(D[s]),n=Number(D[q])||0;if(t>n)return l+': i pezzi con scadenza ('+t+') sono più della quantità ('+n+').'}},
  titolo1:i=>i.nome||'Articolo',sotto:i=>{const x=norm(i);return [i.dove,'Cassetta '+x.qtaC,(x.qtaM||x.minM)?'Magazzino '+x.qtaM:''].filter(Boolean).join(' · ')},
  ordina:(a,b)=>(stato(a).prima||'9999').localeCompare(stato(b).prima||'9999')||String(a.nome||'').localeCompare(String(b.nome||''),'it'),
  riga:i=>{const s=stato(i),b=[badge('Cassetta: '+s.C.q,s.C.q===0?'r':s.C.sotto?'w':'')];
    if(s.M.usato)b.push(badge('Magazzino: '+s.M.q,s.M.sotto?'w':''));
    sc(s.C,'Cassetta',b);sc(s.M,'Magazzino',b);
    if(s.C.sotto)b.push(badge('Cassetta: da rifornire','w'));if(s.M.sotto)b.push(badge('Magazzino: da riordinare','w'));
    return {t:i.nome,s:i.dove||'',b}},
  riepilogo:l=>{const S=l.map(stato),sc=S.filter(s=>s.C.sc||s.M.sc).length,im=S.filter(s=>!(s.C.sc||s.M.sc)&&(s.C.inn||s.M.inn)).length,rf=S.filter(s=>s.C.sotto).length,ro=S.filter(s=>s.M.sotto).length;
    return (sc||im||rf||ro)?`<div style="margin-bottom:6px">${sc?badge(sc+(sc===1?' articolo con pezzi scaduti':' articoli con pezzi scaduti'),'r'):''}${im?badge(im+' in scadenza','w'):''}${rf?badge(rf+' da rifornire in cassetta','w'):''}${ro?badge(ro+' da riordinare','w'):''}</div>`:'<div style="margin-bottom:6px">'+(l.length?badge('Tutto in regola','g'):'')+'</div>'}});
