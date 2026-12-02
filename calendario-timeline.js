/* Calendario timeline: gli eventi dei prossimi mesi in un elenco a «caselle» come un foglio Excel.
   Raccoglie: gli eventi della scheda Eventi (interni), le tappe scritte a mano qui (interne) e gli eventi letti dagli indirizzi (URL) dei siti esterni.
   Dati su Firebase: sections/calendario-timeline/items con kind 'tappa' (a mano) e kind 'fonte' (anagrafica + URL + eventi letti, in eventi[]).
   Permessi: Gestione account → Calendario timeline (Lettura per vedere, Scrittura per modificare). Aggiornare i siti e creare la scheda in Eventi: solo chi può scrivere
   (la lettura dei siti passa dal ponte Apps Script, azione «url-leggi», riservata all'admin). Regole Firestore: quelle generiche di sections/{sec}/items. */
import {initializeApp} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {getAuth,onAuthStateChanged,signOut} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {getFirestore,doc,collection,onSnapshot,addDoc,updateDoc,deleteDoc,serverTimestamp,logEvento,erroreTesto} from "./fsx.js";
import {firebaseConfig} from "./firebase-config.js";
import {esc,fmtD,oggiISO} from "./scheda-lista.js";
import {TIPI,ORDINI,raccogli,ordina} from "./timeline-core.js";
import {leggiEventi,chiaveEvento,paginaBloccata} from "./timeline-fonti.js";

const SEC='calendario-timeline',$=s=>document.querySelector(s),app=$('#app');
const CAT=['Gara','Esame','Stage','Allenamento straordinario','Scadenza','Evento','Altro'];
const TIPO_FONTE=['Auto',...TIPI];
const CSS=`.hd{display:flex;gap:6px 12px;align-items:center;margin-bottom:12px;flex-wrap:wrap;min-width:0}
.lgbox{background:#1B2A4A;border-radius:10px;padding:6px 10px;display:inline-flex;flex:none}.lgbox img{height:52px;width:auto;display:block}
.tlf{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;margin:8px 0}.tlf label{display:block;font-size:.8rem;color:var(--mu);margin:0 0 2px}
.tlf .ck{display:flex;align-items:center;gap:8px;min-height:44px;font-size:.95rem;color:var(--tx)}.tlf .ck input{width:auto}
.xlw{overflow-x:auto;border:1px solid var(--ln);border-radius:10px;background:var(--sf);margin-top:8px;-webkit-overflow-scrolling:touch}
table.xl{border-collapse:collapse;width:100%;min-width:920px;font-size:1rem}
table.xl th,table.xl td{border:1px solid var(--ln);padding:14px;text-align:left;vertical-align:middle;overflow-wrap:anywhere;min-height:56px}
table.xl th{background:var(--bg);font-weight:700;white-space:nowrap;position:sticky;top:0}
table.xl td.n,table.xl th.n{width:44px;text-align:center;color:var(--mu);background:var(--bg);font-size:.85rem;padding:14px 6px}
table.xl tbody tr{cursor:pointer}table.xl tbody tr:hover td:not(.n){background:var(--bg)}
table.xl tr.hl td{background:rgba(184,162,74,.28)}table.xl tr.hl{outline:3px solid var(--ac2);outline-offset:-3px}
table.xl tr.pas td{opacity:.55}
table.xl td.dt{white-space:nowrap;font-weight:700}table.xl td.tt b{display:block}
table.xl a.lk{color:var(--ac);font-weight:700;text-decoration:underline;white-space:nowrap}
.bd{display:inline-block;margin:2px 6px 0 0;padding:1px 8px;border-radius:999px;font-size:.78rem;border:1px solid var(--ln)}
.bd.w{background:#FFF3CD;color:#7a5b00;border-color:#e8d48a}.bd.g{background:#E3F4E6;color:#1d5a2a;border-color:#a9d6b2}.bd.r{background:#FDE2E1;color:#8a1f1a;border-color:#efb1ad}.bd.b{background:#E4ECFB;color:#1B2A4A;border-color:#b9c9ea}
.ch{display:flex;gap:6px;flex-wrap:wrap;margin:8px 0}.dl{margin:10px 0 0}.dl dt{font-size:.8rem;color:var(--mu);margin-top:10px}.dl dd{margin:2px 0 0;overflow-wrap:anywhere;white-space:pre-wrap}
.dlg textarea{min-height:90px}.hint{font-size:.8rem;color:var(--mu);margin:2px 0}.msg{margin:8px 0;font-size:.9rem}.msg.er{color:var(--er)}
.sect{margin-top:22px}.sect h3{margin:0 0 2px;font-size:1.05rem}`;
const st0=document.createElement('style');st0.textContent=CSS;document.head.append(st0);

const box=(t,m)=>`<div class="wrap"><div class="card login"><h1>ProFile Manager</h1><h2 style="margin-top:12px">${esc(t)}</h2><div class="mu">${esc(m)}</div><p style="margin-top:16px"><a href="index.html" class="mu">← Torna alla suite</a></p></div></div>`;
const tick=()=>{const d=new Date();const c=$('#clock');if(c)c.textContent=d.toLocaleDateString('it-IT',{weekday:'short',day:'numeric',month:'long',year:'numeric'})+' · '+d.toLocaleTimeString('it-IT',{hour:'2-digit',minute:'2-digit'})};tick();setInterval(tick,15000);
const msgErr=x=>erroreTesto(x);
const quando=e=>e.dataFine&&e.dataFine>e.data?fmtD(e.data)+' – '+fmtD(e.dataFine):fmtD(e.data);
const fineDi=e=>e.dataFine&&e.dataFine>e.data?e.dataFine:e.data;
const urlOk=u=>/^(https?|webcal):\/\/[^\s]+\.[^\s]+$/i.test(String(u||'').trim());
const tempoFa=ms=>{if(!ms)return 'Mai';const m=Math.round((Date.now()-ms)/6e4);return m<1?'Adesso':m<60?m+' min fa':m<1440?Math.round(m/60)+' h fa':Math.round(m/1440)+' g fa'};

let auth,db,col,me=null,tappeFonti=[],evItems=[],letto=false,errLet='',shell=false,unsubs=[],autoTentato=false,occupato=false;
let q='',ord='data',fOrig='',fTipo='',passati=false,hl=[],hlFatto='';
const puoVedere=()=>!!me&&(me.admin||['r','w'].includes((me.perms||{})[SEC]));
const puoModif=()=>!!me&&(me.admin||(me.perms||{})[SEC]==='w');
const puoEventi=()=>!!me&&(me.admin||(me.perms||{}).eventi==='w');
const fonti=()=>tappeFonti.filter(i=>i.kind==='fonte');
const tappe=()=>tappeFonti.filter(i=>i.kind==='tappa'||(!i.kind&&i.titolo));
const leggiHash=()=>{const m=/[#&]e=([^&]*)/.exec(location.hash||'');hl=m?m[1].split(',').map(x=>{try{return decodeURIComponent(x)}catch(e){return x}}).filter(Boolean):[]};

function modal(title,body,{ok='Salva',cancel='Annulla',onSave,extra=''}={}){
  const o=document.createElement('div');o.className='ov';o.style.zIndex=30;
  o.innerHTML=`<div class="card dlg big" role="dialog" aria-modal="true" aria-label="${esc(title)}"><h2 style="margin:0 0 4px;overflow-wrap:anywhere">${esc(title)}</h2>${body}<p class="err" role="alert" data-er></p><div class="dact"><button class="btn ghost" data-x>${esc(cancel)}</button>${extra}${onSave?`<button class="btn" data-ok>${esc(ok)}</button>`:''}</div></div>`;
  const er=o.querySelector('[data-er]');
  const k=e=>{if(e.key==='Escape'){e.stopPropagation();close()}};
  const close=()=>{o.remove();window.removeEventListener('keydown',k,true)};
  window.addEventListener('keydown',k,true);o.addEventListener('click',e=>{if(e.target===o)close()});
  o.querySelector('[data-x]').onclick=close;
  if(onSave)o.querySelector('[data-ok]').onclick=async()=>{er.textContent='';try{if(await onSave(o,er)!==false)close()}catch(x){console.error(x);er.textContent=msgErr(x)}};
  document.body.append(o);o.close=close;return o}

/* ---------- ponte Apps Script ---------- */
async function ponte(a,p={}){
  let URL_;try{URL_=(await import('./mail-config.js')).MAIL_URL}catch(e){URL_=''}
  if(!URL_||URL_==='INSERISCI')throw new Error('Il ponte Apps Script non è collegato: compila mail-config.js (vedi ponte-mail.gs).');
  if(!auth.currentUser)throw new Error('Accesso scaduto: rifai il login nella suite.');
  const t=await auth.currentUser.getIdToken();
  let r;try{r=await fetch(URL_,{method:'POST',body:JSON.stringify({t,a,...p}),redirect:'follow'})}catch(e){throw new Error('Impossibile contattare il ponte Apps Script. Controlla la connessione.')}
  let j;try{j=await r.json()}catch(e){throw new Error('Risposta non valida dal ponte: ripubblica lo script aggiornato (ponte-mail.gs).')}
  if(!j.ok)throw new Error(/sconosciuta/i.test(j.e||'')?'Lo script Apps Script non è aggiornato: incolla la nuova ponte-mail.gs e fai «Nuova distribuzione».':(j.e||'Errore del ponte'));
  return j}

/* ---------- lettura dei siti esterni ---------- */
/* unisce gli eventi letti con quelli già salvati: le modifiche a mano (mod) restano, quelli eliminati (esclusi) non tornano */
function unisci(f,letti,additivo=false){
  const prec=new Map((f.eventi||[]).map(x=>[x.k,x])),esclusi=new Set(f.esclusi||[]),visti=new Set(),nuovi=[];
  for(const e of letti){
    const k=chiaveEvento(e);if(visti.has(k)||esclusi.has(k))continue;visti.add(k);
    const p=prec.get(k);
    nuovi.push(p&&p.mod?{...p}:{k,titolo:e.titolo,data:e.data,dataFine:e.dataFine||'',luogo:e.luogo||'',link:e.link||'',incerto:!!e.incerto,eventoId:(p||{}).eventoId||''})}
  const oggi=oggiISO();
  /* modificato a mano: resta anche se il sito non lo mostra più; importando a mano una pagina parziale restano anche gli altri non ancora finiti */
  for(const p of prec.values())if(!visti.has(p.k)&&!esclusi.has(p.k)&&(p.mod||(additivo&&(p.dataFine||p.data)>=oggi)))nuovi.push(p);
  return nuovi}
async function aggiornaFonte(f){
  const upd=d=>updateDoc(doc(db,'sections',SEC,'items',f.id),d);
  try{
    const r=await ponte('url-leggi',{url:f.url});
    if(paginaBloccata(r.text,r.status)){
      const m='Il sito blocca la lettura automatica (verifica «non sono un robot»). Usa «Importa» per incollare la pagina o caricare il file.';
      await upd({agg:Date.now(),aggEsito:'bloccata',aggNote:m});return {f,errore:m}}
    if(r.status>=400)throw new Error('Il sito ha risposto con errore '+r.status+'.');
    const {formato,eventi}=leggiEventi(r.text,{url:String(f.url).replace(/^webcal:/i,'https:'),ctype:r.ctype,oggi:oggiISO()});
    if(!eventi.length){await upd({agg:Date.now(),aggEsito:'vuoto',aggNote:'Nessun evento riconosciuto in questa pagina'+(f.eventi&&f.eventi.length?': tengo quelli già caricati.':'. Se la pagina è un calendario con elenco, prova «Importa».')});return {f,n:0,vuoto:true}}
    const nuovi=unisci(f,eventi);
    await upd({eventi:nuovi,agg:Date.now(),aggEsito:'ok',aggFormato:formato,aggNote:''});
    return {f,n:nuovi.length}
  }catch(e){
    console.error('fonte',f.nome,e);
    try{await upd({agg:Date.now(),aggEsito:'errore',aggNote:String(e.message||e).slice(0,200)})}catch(x){}
    return {f,errore:e.message||String(e)}}}
async function aggiornaTutte(soloVecchie=false){
  if(occupato||!me||!me.admin)return;
  const l=fonti().filter(f=>f.attiva!==false&&urlOk(f.url)&&(!soloVecchie||(f.aggEsito!=='bloccata'&&(!f.agg||Date.now()-f.agg>864e5))));
  if(!l.length){msg(soloVecchie?'':'Nessuna fonte attiva con un indirizzo valido.',!soloVecchie);return}
  occupato=true;let ok=0,ko=0,tot=0;
  for(let i=0;i<l.length;i++){
    msg('Leggo i siti… ('+(i+1)+'/'+l.length+') '+esc(l[i].nome||l[i].url));
    const r=await aggiornaFonte(l[i]);if(r.errore)ko++;else{ok++;tot+=r.n}}
  occupato=false;msg(ok+' '+(ok===1?'fonte letta':'fonti lette')+' ('+tot+' eventi)'+(ko?' · '+ko+' con errore (vedi la colonna «Esito»)':'')+'.',ko>0&&!ok)}
function msg(t,err){const m=$('#msg');if(m){m.className='msg'+(err?' er':'');m.innerHTML=t}}

/* ---------- creare la scheda in Eventi da un evento esterno ---------- */
async function creaEvento(x,f){
  const cat={Gara:'gara',Seminario:'seminario',Allenamento:'allenamento'}[x.tipo]||'altro';
  const nota=[x.luogo?'Luogo: '+x.luogo:'',x.link?'Informazioni: '+x.link:'','Fonte: '+(f.nome||f.url)].filter(Boolean).join('\n');
  const D={kind:'evento',fb:true,nome:x.titolo,cat,catAltro:cat==='altro'?(x.tipo&&x.tipo!=='Altro'?x.tipo:''):'',data:x.data,nota,
    dest:[],destTutti:true,destUid:[],daFonte:f.nome||'',daFonteUrl:x.link||f.url||'',title:x.titolo,
    note:[cat==='gara'?'Gara':cat==='seminario'?'Seminario':cat==='allenamento'?'Allenamento':'Altro',fmtD(x.data),nota].filter(Boolean).join(' · ').replace(/\s+/g,' ').slice(0,300)};
  const ref=await addDoc(collection(db,'sections','eventi','items'),{...D,by:me.id,at:serverTimestamp()});
  const eventi=(f.eventi||[]).map(e=>e.k===x.k?{...e,eventoId:ref.id}:e);
  await updateDoc(doc(db,'sections',SEC,'items',f.id),{eventi});
  logEvento('crea','eventi',ref.id,'Eventi','Evento creato da «'+(f.nome||'sito esterno')+'»: '+x.titolo);
  return ref.id}

/* ---------- finestre ---------- */
function dettaglioEsterno(e){
  const f=fonti().find(z=>z.id===e.fonteId);
  const righe=[['Data',quando(e)],['Tipo',e.tipo],['Fonte',e.sorgente],['Luogo',e.luogo],['Collegamento',e.link]].filter(r=>r[1]).map(r=>`<dt>${esc(r[0])}</dt><dd>${esc(r[1])}</dd>`).join('');
  const gia=e.eventoId?evItems.find(z=>z.id===e.eventoId):null;
  const extra=(e.link?`<a class="btn ghost" href="${esc(e.link)}" target="_blank" rel="noopener" style="text-decoration:none">Apri il sito</a>`:'')
    +(puoModif()&&f?'<button class="btn ghost" data-mod>Modifica</button><button class="btn ghost" data-eli>Elimina</button>':'')
    +(gia?'<button class="btn" data-ap>Apri in Eventi</button>':(puoEventi()&&f?'<button class="btn" data-cr>Crea scheda in Eventi</button>':''));
  const o=modal(e.titolo,`${e.incerto?'<div class="msg">⚠ Letto dal testo della pagina: controlla data e titolo prima di crearne la scheda.</div>':''}<dl class="dl">${righe}</dl>`,{cancel:'Chiudi',extra});
  const cr=o.querySelector('[data-cr]');
  if(cr)cr.onclick=async()=>{
    if(!confirm('Creare la scheda «'+e.titolo+'» in Eventi?\nSarà visibile a tutti gli atleti (puoi scegliere i destinatari dalla scheda Eventi). Le notifiche seguono le tue impostazioni.'))return;
    cr.disabled=true;
    try{const id=await creaEvento(e,f);o.close();location.href='eventi.html#ev='+encodeURIComponent(id)}
    catch(x){console.error(x);cr.disabled=false;o.querySelector('[data-er]').textContent='Non sono riuscito a creare la scheda: '+(x&&x.code==='permission-denied'?'non hai il permesso di scrivere in Eventi.':msgErr(x))}};
  const ap=o.querySelector('[data-ap]');if(ap)ap.onclick=()=>{location.href='eventi.html#ev='+encodeURIComponent(e.eventoId)};
  const md=o.querySelector('[data-mod]');if(md)md.onclick=()=>{o.close();formEsterno(e,f)};
  const el=o.querySelector('[data-eli]');
  if(el)el.onclick=()=>{
    if(!confirm('Eliminare «'+e.titolo+'» dalla timeline?\nNon tornerà con i prossimi aggiornamenti del sito (puoi ripristinarlo dalla fonte).'))return;
    el.disabled=true;
    updateDoc(doc(db,'sections',SEC,'items',f.id),{eventi:(f.eventi||[]).filter(x=>x.k!==e.k),esclusi:[...new Set([...(f.esclusi||[]),e.k])]})
      .then(()=>{logEvento('elimina',SEC,f.id,'Calendario timeline','Eliminato evento esterno «'+e.titolo+'»');o.close()})
      .catch(x=>{console.error(x);el.disabled=false;o.querySelector('[data-er]').textContent=msgErr(x)})}}

/* modifica di un evento letto da un sito (es. data sbagliata): resta anche dopo i prossimi aggiornamenti */
function formEsterno(e,f){
  const x=(f.eventi||[]).find(z=>z.k===e.k)||e,v=k=>esc(x[k]??'');
  const o=modal('Modifica evento',`<div class="hint">Letto da «${esc(f.nome||'sito esterno')}». Le tue correzioni non vengono sovrascritte dagli aggiornamenti.</div>
    <label for="f_titolo">Titolo</label><input id="f_titolo" type="text" maxlength="200" value="${v('titolo')}">
    <label for="f_data">Data (inizio)</label><input id="f_data" type="date" value="${v('data')}">
    <label for="f_dataFine">Data di fine (facoltativo)</label><input id="f_dataFine" type="date" value="${v('dataFine')}">
    <label for="f_tipo">Tipo di evento</label><select id="f_tipo">${TIPI.map(t=>`<option${t===e.tipo?' selected':''}>${esc(t)}</option>`).join('')}</select>
    <label for="f_luogo">Luogo (facoltativo)</label><input id="f_luogo" type="text" maxlength="200" value="${v('luogo')}">
    <label for="f_link">Collegamento (facoltativo)</label><input id="f_link" type="text" inputmode="url" maxlength="500" value="${v('link')}">`,
    {onSave:async(o,er)=>{
      const g=k=>o.querySelector('#f_'+k).value.trim(),D={titolo:g('titolo'),data:g('data'),dataFine:g('dataFine'),tipo:g('tipo'),luogo:g('luogo'),link:g('link')};
      if(!D.titolo){er.textContent='Compila: Titolo.';return false}if(!D.data){er.textContent='Compila: Data (inizio).';return false}
      if(D.dataFine&&D.dataFine<D.data){er.textContent='La data di fine non può essere prima di quella di inizio.';return false}
      if(D.link&&!/^https?:\/\//i.test(D.link)){er.textContent='Il collegamento deve iniziare con http:// o https://';return false}
      await updateDoc(doc(db,'sections',SEC,'items',f.id),{eventi:(f.eventi||[]).map(z=>z.k===e.k?{...z,...D,mod:true,incerto:false}:z)});
      logEvento('modifica',SEC,f.id,'Calendario timeline','Modificato evento esterno «'+D.titolo+'»')}});
  o.querySelector('input').focus()}

/* importazione a mano: per i siti che bloccano la lettura automatica (verifica anti-robot) o pagine copiate dal browser */
function importaFonte(f){
  const o=modal('Importa eventi: '+(f.nome||''),`<div class="hint">Dal telefono: apri la pagina degli eventi, tieni premuto su un testo → «Seleziona tutto» → «Copia», poi incolla qui sotto. Vale anche il codice sorgente o un file salvato (.html, .txt, .ics). Se la pagina mostra un evento alla volta (tasto «Prossimo…»), ripeti per ognuno: gli eventi già importati restano.</div>
    <label for="f_testo">Testo o codice della pagina</label><textarea id="f_testo" style="min-height:160px" placeholder="Incolla qui…"></textarea>
    <label for="f_file">Oppure un file</label><input id="f_file" type="file" accept=".html,.htm,.txt,.ics,.csv,text/*">`,
    {ok:'Importa',onSave:async(o,er)=>{
      let t=o.querySelector('#f_testo').value;const fl=o.querySelector('#f_file').files[0];
      if(fl){if(fl.size>3e6){er.textContent='File troppo grande (massimo 3 MB).';return false}t=await new Promise((ok,ko)=>{const r=new FileReader();r.onload=()=>ok(String(r.result||''));r.onerror=()=>ko(new Error('Lettura del file non riuscita.'));r.readAsText(fl)})}
      if(!t.trim()){er.textContent='Incolla il testo della pagina o scegli un file.';return false}
      const {formato,eventi}=leggiEventi(t,{url:String(f.url).replace(/^webcal:/i,'https:'),oggi:oggiISO()});
      if(!eventi.length){er.textContent='Non ho trovato eventi futuri con una data riconoscibile in questo testo.';return false}
      const nuovi=unisci(f,eventi,true);
      await updateDoc(doc(db,'sections',SEC,'items',f.id),{eventi:nuovi,agg:Date.now(),aggEsito:'ok',aggFormato:formato,aggNote:'Importato a mano'});
      logEvento('modifica',SEC,f.id,'Calendario timeline','Importati eventi in «'+(f.nome||'')+'»: '+nuovi.length);
      msg('«'+esc(f.nome)+'»: '+nuovi.length+' eventi importati'+(formato==='testo'?' (letti dal testo: controlla date e titoli)':'')+'.')}})}

function formTappa(it){
  const ex=it||{},v=k=>esc(ex[k]??'');
  const o=modal(it?'Modifica tappa':'Nuova tappa',`<label for="f_titolo">Titolo</label><input id="f_titolo" type="text" maxlength="150" placeholder="Es. Trofeo Città di…" value="${v('titolo')}">
    <label for="f_data">Data (inizio)</label><input id="f_data" type="date" value="${v('data')}">
    <label for="f_dataFine">Data di fine (facoltativo)</label><input id="f_dataFine" type="date" value="${v('dataFine')}">
    <label for="f_categoria">Categoria</label><select id="f_categoria">${CAT.map(c=>`<option${c===(ex.categoria||'Gara')?' selected':''}>${esc(c)}</option>`).join('')}</select>
    <label for="f_luogo">Luogo (facoltativo)</label><input id="f_luogo" type="text" maxlength="150" value="${v('luogo')}">
    <label for="f_appunti">Note (facoltativo)</label><textarea id="f_appunti" maxlength="1500">${v('appunti')}</textarea>`,
    {onSave:async(o,er)=>{
      const g=k=>o.querySelector('#f_'+k).value.trim(),D={kind:'tappa',titolo:g('titolo'),data:g('data'),dataFine:g('dataFine'),categoria:g('categoria'),luogo:g('luogo'),appunti:g('appunti')};
      if(!D.titolo){er.textContent='Compila: Titolo.';return false}if(!D.data){er.textContent='Compila: Data (inizio).';return false}
      if(D.dataFine&&D.dataFine<D.data){er.textContent='La data di fine non può essere prima di quella di inizio.';return false}
      D.title=D.titolo;D.note=[D.categoria,D.luogo].filter(Boolean).join(' · ');D.fb=true;
      if(it)await updateDoc(doc(db,'sections',SEC,'items',it.id),D);else await addDoc(col,{...D,by:me.id,at:serverTimestamp()});
      logEvento(it?'modifica':'crea',SEC,it?it.id:'','Calendario timeline',(it?'Modificata «':'Aggiunta «')+D.titolo+'»')}});
  o.querySelector('input').focus()}
function dettaglioTappa(t){
  const righe=[['Data',quando(t)],['Categoria',t.categoria],['Luogo',t.luogo],['Note',t.appunti]].filter(r=>r[1]).map(r=>`<dt>${esc(r[0])}</dt><dd>${esc(r[1])}</dd>`).join('');
  const o=modal(t.titolo||'Tappa',`<dl class="dl">${righe}</dl>`,{cancel:'Chiudi',extra:puoModif()?'<button class="btn ghost" data-ed>Modifica</button><button class="btn ghost" data-del>Elimina</button>':''});
  if(puoModif()){
    o.querySelector('[data-ed]').onclick=()=>{o.close();formTappa(t)};
    o.querySelector('[data-del]').onclick=()=>{
      if(!confirm('Eliminare «'+(t.titolo||'tappa')+'»? Va nel Cestino.'))return;
      deleteDoc(doc(db,'sections',SEC,'items',t.id)).then(()=>{logEvento('elimina',SEC,t.id,'Calendario timeline','Eliminata «'+(t.titolo||'')+'»');o.close()}).catch(x=>{o.querySelector('[data-er]').textContent=msgErr(x)})}}}

function formFonte(it){
  const ex=it||{},v=k=>esc(ex[k]??'');
  const o=modal(it?'Modifica fonte':'Nuova fonte',`<label for="f_nome">Nome (anagrafica)</label><input id="f_nome" type="text" maxlength="120" placeholder="Es. Federazione, Comitato regionale, Palazzetto…" value="${v('nome')}">
    <label for="f_url">Indirizzo della pagina o del calendario (URL)</label><input id="f_url" type="text" inputmode="url" maxlength="500" placeholder="https://…" value="${v('url')}">
    <div class="hint">Funziona meglio con un calendario iCal (.ics) o con pagine che pubblicano gli eventi in modo strutturato; altrimenti leggo le date dal testo della pagina.</div>
    <label for="f_tipo">Tipo di evento</label><select id="f_tipo">${TIPO_FONTE.map(c=>`<option${c===(ex.tipo||'Auto')?' selected':''}>${esc(c)}</option>`).join('')}</select>
    <div class="hint">«Auto» = lo deduco dal titolo (gara, stage, seminario…).</div>
    <label for="f_note">Note (facoltativo)</label><textarea id="f_note" maxlength="1500">${v('appunti')}</textarea>
    <label class="ck" style="display:flex;gap:8px;align-items:center;margin-top:8px"><input id="f_attiva" type="checkbox" style="width:auto"${ex.attiva===false?'':' checked'}> Fonte attiva (letta negli aggiornamenti)</label>${(ex.esclusi||[]).length?'<div style="margin-top:10px"><button type="button" class="btn ghost sm" data-ripr>Ripristina '+ex.esclusi.length+(ex.esclusi.length===1?' evento eliminato':' eventi eliminati')+'</button></div>':''}`,
    {onSave:async(o,er)=>{
      const g=k=>o.querySelector('#f_'+k).value.trim(),D={kind:'fonte',nome:g('nome'),url:g('url'),tipo:g('tipo'),note:g('note'),attiva:o.querySelector('#f_attiva').checked};
      if(!D.nome){er.textContent='Compila: Nome.';return false}
      if(!urlOk(D.url)){er.textContent='L’indirizzo deve iniziare con http:// o https:// e essere completo.';return false}
      const altra=fonti().find(f=>f.id!==(it&&it.id)&&String(f.url).trim()===D.url);if(altra){er.textContent='Questo indirizzo è già presente: «'+altra.nome+'».';return false}
      D.title=D.nome;D.fb=true;const dati={...D,note:D.url,appunti:D.note};
      if(it)await updateDoc(doc(db,'sections',SEC,'items',it.id),dati);else await addDoc(col,{...dati,eventi:[],by:me.id,at:serverTimestamp()});
      logEvento(it?'modifica':'crea',SEC,it?it.id:'','Calendario timeline',(it?'Modificata fonte «':'Aggiunta fonte «')+D.nome+'»')}});
  o.querySelector('input').focus();
  const rp=o.querySelector('[data-ripr]');
  if(rp)rp.onclick=async()=>{rp.disabled=true;try{await updateDoc(doc(db,'sections',SEC,'items',it.id),{esclusi:[]});rp.textContent='Ripristinati: tornano al prossimo aggiornamento (o con «Importa»).'}catch(x){rp.disabled=false;o.querySelector('[data-er]').textContent=msgErr(x)}};
  if(it&&puoModif()){
    const del=document.createElement('button');del.className='btn ghost';del.textContent='Elimina';
    o.querySelector('.dact').insertBefore(del,o.querySelector('[data-ok]'));
    del.onclick=()=>{
      if(!confirm('Eliminare la fonte «'+it.nome+'» e i suoi eventi esterni? Va nel Cestino.'))return;
      deleteDoc(doc(db,'sections',SEC,'items',it.id)).then(()=>{logEvento('elimina',SEC,it.id,'Calendario timeline','Eliminata fonte «'+it.nome+'»');o.close()}).catch(x=>{o.querySelector('[data-er]').textContent=msgErr(x)})}}}
function dettaglioFonte(f){
  const righe=[['Nome',f.nome],['Indirizzo',f.url],['Tipo',f.tipo||'Auto'],['Eventi letti',String((f.eventi||[]).length)],['Ultimo aggiornamento',f.agg?new Date(f.agg).toLocaleString('it-IT'):'Mai'],['Esito',f.aggNote||f.aggEsito||''],['Note',f.appunti]].filter(r=>r[1]).map(r=>`<dt>${esc(r[0])}</dt><dd>${esc(r[1])}</dd>`).join('');
  modal(f.nome||'Fonte',`<dl class="dl">${righe}</dl>`,{cancel:'Chiudi',extra:`<a class="btn ghost" href="${esc(String(f.url).replace(/^webcal:/i,'https:'))}" target="_blank" rel="noopener" style="text-decoration:none">Apri il sito</a>`})}

/* ---------- elenco ---------- */
const lista=()=>{
  const oggi=oggiISO();
  let l=raccogli({eventi:evItems,tappe:tappe(),fonti:fonti(),oggi,tuttiIPassati:passati});
  if(fOrig)l=l.filter(e=>e.origine===fOrig);
  if(fTipo)l=l.filter(e=>e.tipo===fTipo);
  if(q.trim()){const t=q.trim().toLowerCase();l=l.filter(e=>[e.titolo,e.tipo,e.sorgente,e.luogo,e.origine,fmtD(e.data)].join(' ').toLowerCase().includes(t))}
  return ordina(l,ord)};
function badgeEsito(f){
  if(f.attiva===false)return '<span class="bd">Disattivata</span>';
  if(f.aggEsito==='ok')return '<span class="bd g">OK'+(f.aggFormato==='testo'?' · da testo':'')+'</span>';
  if(f.aggEsito==='bloccata')return '<span class="bd r">Bloccata dal sito</span> <span class="mu">usa «Importa»</span>';
  if(f.aggEsito==='vuoto')return '<span class="bd w">Nessun evento</span>';
  if(f.aggEsito==='errore')return '<span class="bd r">Errore</span> <span class="mu">'+esc(f.aggNote||'')+'</span>';
  return '<span class="bd">Da leggere</span>'}
function paint(){
  const el=$('#elenco'),fe=$('#fonti');if(!el)return;
  if(errLet){el.innerHTML=`<p class="err" role="alert">${esc(errLet)}</p>`;return}
  if(!letto){el.innerHTML='<div class="mu">Caricamento…</div>';return}
  const oggi=oggiISO(),L=lista(),tot=raccogli({eventi:evItems,tappe:tappe(),fonti:fonti(),oggi}),ni=tot.filter(e=>e.origine==='Interno').length;
  $('#riep').textContent=tot.length?tot.length+(tot.length===1?' evento in programma':' eventi in programma')+' · '+ni+' interni · '+(tot.length-ni)+' esterni':'';
  el.innerHTML=L.length?`<div class="xlw"><table class="xl"><thead><tr><th class="n">#</th><th>Data</th><th>Evento</th><th>Tipo</th><th>Origine</th><th>Fonte</th><th>Luogo</th><th>Link</th></tr></thead><tbody>${L.map((e,i)=>`<tr data-k="${esc(e.key)}" class="${hl.includes(e.key)?'hl':''}${fineDi(e)<oggi?' pas':''}" tabindex="0"><td class="n">${i+1}</td><td class="dt">${esc(quando(e))}</td><td class="tt"><b>${esc(e.titolo)}</b>${e.incerto?'<span class="bd w">da verificare</span>':''}${e.chiuso?'<span class="bd r">chiuso</span>':''}${e.daFonte?`<span class="bd b">da ${esc(e.daFonte)}</span>`:''}</td><td>${esc(e.tipo)}</td><td><span class="bd ${e.origine==='Interno'?'g':'b'}">${esc(e.origine)}</span></td><td>${esc(e.sorgente)}</td><td>${esc(e.luogo)}</td><td>${e.link?`<a class="lk" href="${esc(e.link)}" target="_blank" rel="noopener" data-lk>Apri ↗</a>`:''}</td></tr>`).join('')}</tbody></table></div>`
    :`<div class="mu" style="margin-top:8px">${tot.length?'Nessun risultato con questi filtri.':'Nessun evento in programma. Aggiungi una fonte con il suo indirizzo, oppure una tappa a mano.'}</div>`;
  if(fe){
    const F=[...fonti()].sort((a,b)=>String(a.nome).localeCompare(String(b.nome),'it'));
    fe.innerHTML=F.length?`<div class="xlw"><table class="xl" style="min-width:880px"><thead><tr><th class="n">#</th><th>Nome</th><th>Indirizzo (URL)</th><th>Tipo</th><th>Eventi</th><th>Aggiornata</th><th>Esito</th>${puoModif()?'<th></th>':''}</tr></thead><tbody>${F.map((f,i)=>`<tr data-f="${esc(f.id)}" tabindex="0"><td class="n">${i+1}</td><td><b>${esc(f.nome)}</b>${f.appunti?`<div class="mu">${esc(f.appunti)}</div>`:''}</td><td><a class="lk" style="white-space:normal" href="${esc(String(f.url).replace(/^webcal:/i,'https:'))}" target="_blank" rel="noopener" data-lk>${esc(f.url)}</a></td><td>${esc(f.tipo||'Auto')}</td><td>${(f.eventi||[]).length}</td><td>${esc(tempoFa(f.agg))}</td><td>${badgeEsito(f)}</td>${puoModif()?`<td style="white-space:nowrap">${me.admin?`<button class="btn ghost sm" data-agg="${esc(f.id)}"${occupato?' disabled':''}>Aggiorna</button> `:''}<button class="btn ghost sm" data-imp="${esc(f.id)}">Importa</button></td>`:''}</tr>`).join('')}</tbody></table></div>`
      :`<div class="mu" style="margin-top:8px">Nessuna fonte. ${puoModif()?'Premi «Nuova fonte» per aggiungere il nome e l’indirizzo di un sito.':''}</div>`}
  if(hl.length&&hlFatto!==hl.join(',')){const r=el.querySelector('tr.hl');if(r){hlFatto=hl.join(',');setTimeout(()=>r.scrollIntoView({block:'center',behavior:'smooth'}),60)}}}

function costruisci(){
  shell=true;
  app.innerHTML=`<div class="top"><a class="btn ghost sm" href="index.html" style="text-decoration:none">← Suite</a><span style="flex:1"></span><span class="who">${esc(me.name||me.email||'')}</span><button class="btn ghost sm" id="out">Esci</button></div>
  <div class="wrap"><div class="hd"><span class="lgbox"><img src="logo-yanagi.png" alt="Yanagi Academy"></span><div><h2 style="margin:0">Calendario timeline</h2>${puoModif()?'':'<span class="badge">Sola lettura</span>'}</div></div>
  <div class="card"><div class="mu">Eventi interni (scheda Eventi e tappe) ed esterni (letti dagli indirizzi dei siti). Tocca una riga: un evento interno si apre in Eventi; uno esterno si può trasformare in scheda Eventi.</div><div class="mu" id="riep" style="margin-top:4px"></div>
  <div class="tlf"><div><label for="qs">Cerca</label><input id="qs" type="search" autocomplete="off" placeholder="Cerca…" value="${esc(q)}"></div>
    <div><label for="ord">Ordine</label><select id="ord">${ORDINI.map(([k,t])=>`<option value="${k}"${k===ord?' selected':''}>${esc(t)}</option>`).join('')}</select></div>
    <div><label for="fo">Origine</label><select id="fo"><option value="">Tutti</option><option value="Interno">Interni</option><option value="Esterno">Esterni</option></select></div>
    <div><label for="ft">Tipo di evento</label><select id="ft"><option value="">Tutti</option>${TIPI.map(t=>`<option>${esc(t)}</option>`).join('')}</select></div>
    <label class="ck"><input id="pas" type="checkbox"> Anche i passati</label></div>
  <div id="elenco"></div>
  ${puoModif()?'<div class="dact"><button class="btn" id="nt">Nuova tappa</button></div>':''}</div>
  <div class="card sect"><h3>Anagrafica e indirizzi (URL)</h3><div class="mu">I siti da cui leggo gli eventi esterni.</div><div class="msg" id="msg" role="status"></div>
  <div id="fonti"></div>${puoModif()?`<div class="dact"><button class="btn" id="nf">Nuova fonte</button>${me.admin?'<button class="btn ghost" id="agt">Aggiorna tutte</button>':''}</div>`:''}</div></div>`;
  $('#out').onclick=()=>signOut(auth);
  $('#qs').oninput=e=>{q=e.target.value;paint()};
  $('#ord').onchange=e=>{ord=e.target.value;paint()};
  $('#fo').onchange=e=>{fOrig=e.target.value;paint()};
  $('#ft').onchange=e=>{fTipo=e.target.value;paint()};
  $('#pas').onchange=e=>{passati=e.target.checked;paint()};
  $('#elenco').addEventListener('click',e=>{
    if(e.target.closest('[data-lk]'))return;
    const r=e.target.closest('tr[data-k]');if(!r)return;
    const ev=lista().find(x=>x.key===r.dataset.k);if(!ev)return;
    if(ev.origine==='Interno'&&ev.eventoId){location.href='eventi.html#ev='+encodeURIComponent(ev.eventoId);return}
    if(ev.tappaId){const t=tappe().find(x=>x.id===ev.tappaId);if(t)dettaglioTappa(t);return}
    dettaglioEsterno(ev)});
  $('#elenco').addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target.matches('tr[data-k]'))e.target.click()});
  $('#fonti').addEventListener('click',e=>{
    if(e.target.closest('[data-lk]'))return;
    const im=e.target.closest('[data-imp]');if(im){const f=fonti().find(x=>x.id===im.dataset.imp);if(f)importaFonte(f);return}
    const b=e.target.closest('[data-agg]');
    if(b){const f=fonti().find(x=>x.id===b.dataset.agg);if(f&&!occupato){occupato=true;paint();msg('Leggo «'+esc(f.nome)+'»…');aggiornaFonte(f).then(r=>{occupato=false;msg(r.errore?'Non riesco a leggere «'+esc(f.nome)+'»: '+esc(r.errore):r.vuoto?'Nessun evento riconosciuto in «'+esc(f.nome)+'».':'«'+esc(f.nome)+'»: '+r.n+' eventi.',!!r.errore);paint()})}return}
    const r=e.target.closest('tr[data-f]');if(!r)return;const f=fonti().find(x=>x.id===r.dataset.f);if(!f)return;
    if(puoModif())formFonte(f);else dettaglioFonte(f)});
  if($('#nt'))$('#nt').onclick=()=>formTappa();
  if($('#nf'))$('#nf').onclick=()=>formFonte();
  if($('#agt'))$('#agt').onclick=()=>aggiornaTutte(false);
  paint()}

window.addEventListener('hashchange',()=>{leggiHash();hlFatto='';if(shell)paint()});
leggiHash();
if(firebaseConfig.apiKey==='INSERISCI'){app.innerHTML=box('Firebase non ancora collegato','Apri index.html e incolla i dati del progetto Firebase.')}
else{
  const fa=initializeApp(firebaseConfig);auth=getAuth(fa);db=getFirestore(fa);col=collection(db,'sections',SEC,'items');
  onAuthStateChanged(auth,u=>{
    unsubs.forEach(f=>f());unsubs=[];shell=false;letto=false;errLet='';
    if(!u){location.href='index.html';return}
    unsubs.push(onSnapshot(doc(db,'users',u.uid),sn=>{
      me=sn.exists()?{id:u.uid,...sn.data()}:null;
      if(!puoVedere()){app.innerHTML=box('Nessun accesso','Non hai accesso a questa scheda. Chiedi all’admin di abilitarti.');shell=false;return}
      if(shell)return;
      costruisci();
      /* gli eventi interni: chi non ha il permesso su Eventi vede solo le tappe e gli esterni */
      unsubs.push(onSnapshot(collection(db,'sections','eventi','items'),s=>{evItems=s.docs.map(d=>({id:d.id,...d.data()}));paint()},()=>{evItems=[]}));
      unsubs.push(onSnapshot(col,s=>{
        tappeFonti=s.docs.map(d=>({id:d.id,...d.data()}));letto=true;errLet='';paint();
        if(!autoTentato&&me.admin&&fonti().length){autoTentato=true;setTimeout(()=>aggiornaTutte(true),600)}},
        e=>{console.error(SEC,e);errLet='Impossibile leggere i dati. Controlla la connessione e riprova.';paint()}))},
    ()=>{app.innerHTML=box('Errore di connessione','Impossibile leggere l’account. Riprova tra poco.')}))})}
