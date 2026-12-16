import {initializeApp} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {getAuth,onAuthStateChanged,signOut} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {getFirestore,doc,collection,onSnapshot,addDoc,setDoc,updateDoc,deleteDoc,getDocs,serverTimestamp,erroreTesto} from "./fsx.js";
/* Iscrizioni e bonifici stanno direttamente su Firebase (non passano da Telegram): così funzionano anche per chi non ha Telegram */
import {collection as fcol,doc as fdoc,onSnapshot as fon,setDoc as fset,updateDoc as fupd,deleteDoc as fdel,getDocs as fget,getDoc as fgetDoc,query,where,arrayUnion,serverTimestamp as fts,Bytes} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import {firebaseConfig} from "./firebase-config.js";
import {memoBar} from "./promemoria.js";
import {archivio,limiteMB} from "./archivio.js";
import {showPreview,saveBlob,guessMime} from "./file-tools.js";
import {isD,fmtD,giorni} from "./atleti-scadenze.js";
import {gruppiHtml,gruppiBind,seguiCorsi} from "./gruppi-atleti.js";
import * as ext from "./eventi-esterni.js";
import {caricaAtleti,attivoDi,impostaAttivo,selettore,nomeAt as nomeAtl} from "./atleta-attivo.js";
import {couponOk,couponTxt,couponId,couponEsaurito,normCoupon,nomeP,ruoloTxt} from "./eventi-esterni-core.js";
import {archiviaEvento} from "./eventi-archivio.js";
import {ricevuteEvento} from "./ricevute-evento.js";
import {leggiParti,collega,caricaECollega,togli,liberaPrimaDiEliminare,condivisaCon} from "./bonifici-condivisi.js";

const $=s=>document.querySelector(s),app=$('#app');
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const box=(t,m)=>`<div class="wrap"><div class="card login"><h1>ProFile Manager</h1><h2 style="margin-top:12px">${esc(t)}</h2><div class="mu">${esc(m)}</div><p style="margin-top:16px"><a href="index.html" class="mu">← Torna alla suite</a></p></div></div>`;
function tick(){const d=new Date();$('#clock').textContent=d.toLocaleDateString('it-IT',{weekday:'short',day:'numeric',month:'long',year:'numeric'})+' · '+d.toLocaleTimeString('it-IT',{hour:'2-digit',minute:'2-digit'})}
tick();setInterval(tick,15000);

const SEC='eventi',ALERT_GG=10,MAXB=20*1024*1024,CH=900000;
const CATS={seminario:'Seminari',gara:'Gare',allenamento:'Allenamenti',altro:'Altro'};
const CAT1={seminario:'Seminario',gara:'Gara',allenamento:'Allenamento',altro:'Altro'};
const catL=e=>{const b=CAT1[e.cat]||e.cat||'';return e.cat==='altro'&&e.catAltro?b+': '+e.catAltro:b};
const MOTIVI=['Sold out','Iscrizioni complete','Altro motivo'];
let payOk=false,auth,db,col,uid=null,me=null,items=[],iscr=[],users=[],q='',cat='all',unsubs=[],started=false,shellFor='',editing=null,memo=null,detail=null,arch=null,rcv=null,pay='',upMsg='',ricEv=new Set(),atl=[],mails={},mailsOk=false,sel=new Set(),dq='';
const isAdmin=()=>!!(me&&me.admin);
const perm=()=>me?(me.admin?'w':((me.perms||{})[SEC]||'n')):'n';
const meName=()=>(me&&(me.name||me.email))||'';
const newId=()=>{const a=new Uint8Array(12);crypto.getRandomValues(a);return Array.from(a,b=>(b%36).toString(36)).join('')};
const money=v=>{const n=parseFloat(String(v??'').replace(',','.'));return isFinite(n)&&n>0?n.toLocaleString('it-IT',{minimumFractionDigits:n%1?2:0,maximumFractionDigits:2})+' €':''};
const dlTxt=g=>g<0?'scaduta da '+(-g)+(g===-1?' giorno':' giorni'):g===0?'scade oggi':g===1?'scade domani':'scade tra '+g+' giorni';

/* copia pubblica degli eventi con link per esterni (solo l'admin la scrive; si riallinea da sola quando cambiano evento o «Come pagare») */
const syncPub=()=>{if(isAdmin()&&payOk&&items.length)ext.sync(db,evs(),pay,catL,docOf)};

/* ---------- dati ---------- */
const evs=()=>items.filter(i=>i.kind==='evento');
const iscOf=id=>iscr.filter(r=>r.evento===id);
/* account con 2+ atleti collegati: un'iscrizione per ogni atleta (id = evento_uid_idAtleta; la vecchia evento_uid resta del primo atleta) */
let ml=[],att=null;
const multi=()=>ml.length>1&&!!att;
const secAperte=new Map();   /* sezioni aperte/chiuse del resoconto: si ricordano tra un ridisegno e l'altro */
const myIsc=id=>multi()?(iscr.find(r=>r.id===id+'_'+uid+'_'+att.id)||(att.id===ml[0].id?iscr.find(r=>r.id===id+'_'+uid):undefined)):iscr.find(r=>r.id===id+'_'+uid);
const selA=()=>isAdmin()?'':selettore(ml,att);
const bonificiOf=r=>[...((r&&r.bonifici)||[])].sort((a,b)=>(a.t||0)-(b.t||0));
const filesOf=(id,ruolo)=>items.filter(i=>i.kind==='file'&&i.evento===id&&i.ruolo===ruolo);
const docOf=ev=>items.find(i=>i.id===ev.docId)||filesOf(ev.id,'doc')[0]||null;
const isPast=ev=>isD(ev.data)&&giorni(ev.data)<0;
const scadPass=ev=>isD(ev.scadReg)&&giorni(ev.scadReg)<0;
/* registrazione chiusa: evento concluso, scadenza superata oppure chiuso dall'admin (sold out, iscrizioni complete…) */
const chiusa=ev=>!!ev.chiuso||isPast(ev)||scadPass(ev);
const motivoChiusura=ev=>ev.chiuso?'Iscrizioni chiuse'+(ev.chiusoMotivo?' ('+ev.chiusoMotivo+')':''):isPast(ev)?'Evento concluso':scadPass(ev)?'Iscrizioni chiuse dal '+fmtD(ev.scadReg):'';
/* in rosso quando mancano ALERT_GG giorni o meno alla scadenza (iscrizione o hotel) */
const urgD=d=>{if(!isD(d))return false;const g=giorni(d);return g>=0&&g<=ALERT_GG};
const num=v=>{const n=parseFloat(String(v??'').replace(',','.'));return isFinite(n)&&n>0?n:0};
/* persone: all'evento (atleta compreso, minimo 1) e in hotel (atleta compreso, 0 = nessuno); senza dato = 1 e 0 */
const persE=r=>Math.min(20,Math.max(1,parseInt(r&&r.persEvento,10)||1));
const persH=r=>Math.min(20,Math.max(0,parseInt(r&&r.persHotel,10)||0));
/* persone effettive: senza «accompagnatori ammessi» all'evento è 1; in hotel è al massimo 1 (solo l'atleta) se non sono ammessi accompagnatori in hotel */
const pE=(ev,r)=>ev.accompEv?persE(r):1;
const pH=(ev,r)=>ev.hotel?(ev.accompHotel?persH(r):Math.min(1,persH(r))):0;
const hotelChiuso=ev=>!ev.hotel||chiusa(ev)||(isD(ev.scadHotel)&&giorni(ev.scadHotel)<0);
/* importo atteso: quota evento (×persone se «per persona») + quota hotel (×persone in hotel se «per persona», una volta sola se c'è almeno una persona) */
/* coupon dell'atleta: all'applicazione si salvano sulla sua iscrizione il codice e il tipo/valore (cpTipo, cpValore): lo sconto già concordato non cambia se il coupon viene poi disattivato */
const scontoCp=(r,lordo)=>{if(!r||!r.coupon||!(lordo>0))return 0;const v=num(r.cpValore);const x=r.cpTipo==='gratis'?lordo:r.cpTipo==='perc'?lordo*Math.min(100,v)/100:r.cpTipo==='euro'?Math.min(lordo,v):0;return Math.round(x*100)/100};
const dovuto=(ev,r)=>{const e=num(ev.quota)*(ev.quotaPP?pE(ev,r):1),h=ev.hotel?num(ev.quotaHotel)*(ev.hotelPP?pH(ev,r):(pH(ev,r)>0?1:0)):0,lordo=e+h,sc=scontoCp(r,lordo);return{e,h,lordo,sconto:sc,tot:Math.max(0,Math.round((lordo-sc)*100)/100)}};
const urgente=ev=>!ev.chiuso&&!isPast(ev)&&(urgD(ev.scadReg)||(ev.hotel&&urgD(ev.scadHotel)));

/* chip di una scadenza: rosso a 10 giorni o meno, neutro se è già passata */
function dlChip(label,d){
  if(!isD(d))return '';
  const g=giorni(d);
  return g<0?`<span class="chip">${label} chiusa</span>`:g<=ALERT_GG?`<span class="chip bad">${label} ${dlTxt(g)}</span>`:`<span class="chip">${label} entro ${fmtD(d)}</span>`}
/* nella scheda la data è già scritta: si aggiunge solo l'avviso quando la scadenza è vicina o passata */
function dlWarn(d){
  if(!isD(d))return '';
  const g=giorni(d);
  return g<0?'<span class="chip">chiusa</span>':g<=ALERT_GG?`<span class="chip bad">${dlTxt(g)}</span>`:''}

/* ---------- destinatari: a quali atleti è rivolto l'evento ---------- */
/* dest = id degli atleti scelti dall'admin (vuoto = tutti). Per le regole di Firestore l'evento (e il suo documento) porta anche destTutti e destUid
   (gli account degli atleti scelti, riconosciuti dall'email in Atleti): gli account «Solo dati utente» leggono solo gli eventi con destTutti o con il proprio uid in destUid. */
const nomeAt=a=>[a.cognome,a.nome].filter(Boolean).join(' ')||a.title||'Atleta';
const emailsOf=ids=>ids.map(id=>String((mails[id]&&mails[id].email)||'').trim().toLowerCase()).filter(Boolean);
/* account segnati «Come atleta» in Gestione account (es. commercialista, tecnico): si scelgono come gli atleti, con id «u:<uid>» */
const persAcc=()=>users.filter(u=>u.comeAtleta).map(u=>({id:'u:'+u.id,title:u.name||u.email||'Account',acc:true}));
const tuttiAt=()=>[...atl,...persAcc()];
const isAcc=id=>String(id).startsWith('u:');
const accOfAt=id=>{if(isAcc(id))return users.filter(u=>u.id===String(id).slice(2));const e=emailsOf([id])[0];return e?users.filter(u=>!u.admin&&String(u.email||'').toLowerCase()===e):[]};
const uidsOf=ids=>{const em=emailsOf(ids.filter(i=>!isAcc(i))),dir=ids.filter(isAcc).map(i=>String(i).slice(2));return [...new Set([...users.filter(u=>!u.admin&&u.email&&em.includes(String(u.email).toLowerCase())).map(u=>u.id),...dir.filter(id=>users.some(u=>u.id===id))])]};
const destCampi=ids=>ids&&ids.length?{dest:ids,destTutti:false,destUid:uidsOf(ids)}:{dest:[],destTutti:true,destUid:[]};
const ristretto=ev=>Array.isArray(ev.dest)&&ev.dest.length>0;
const nomiDest=ev=>(ev.dest||[]).map(id=>{const a=tuttiAt().find(x=>x.id===id);return a?nomeAt(a):'(atleta eliminato)'});
const visibili=()=>{const t=dq.trim().toLowerCase();return tuttiAt().filter(a=>!t||nomeAt(a).toLowerCase().includes(t)).sort((a,b)=>nomeAt(a).localeCompare(nomeAt(b),'it'))};
const contaSel=()=>sel.size?sel.size+(sel.size===1?' atleta scelto':' atleti scelti'):'Nessun atleta scelto';
function setModo(m){document.querySelectorAll('input[name=dm]').forEach(r=>r.checked=r.value===m);paintDest()}
function paintDest(){
  const d=$('#dsel');if(!d)return;
  const sc=(document.querySelector('input[name=dm]:checked')||{}).value==='scelti';
  d.hidden=!sc;if(sc)renderDest()}
function renderDest(){
  const l=$('#dls');if(!l||$('#dsel').hidden)return;
  const v=visibili();
  l.innerHTML=v.length?v.map(a=>`<label class="ck"><input type="checkbox" data-d="${esc(a.id)}" ${sel.has(a.id)?'checked':''}> <span>${esc(nomeAt(a))}${a.acc?' <span class="mu">· account</span>':accOfAt(a.id).length?'':' <span class="mu">· senza account collegato</span>'}</span></label>`).join('')
    :`<div class="mu" style="padding:8px 0">${tuttiAt().length?'Nessun atleta trovato.':'Elenco atleti non disponibile: apri una volta la sezione Atleti e riprova.'}</div>`;
  $('#dn').textContent=contaSel()}
/* garantisce di avere elenco account e email degli atleti aggiornati prima di salvare i destinatari */
async function collegamenti(){
  if(!isAdmin())return;
  try{
    if(!users.length){const s=await getDocs(collection(db,'users'));users=s.docs.map(d=>({id:d.id,...d.data()}))}
    const m=await fget(fcol(db,'atletiMail'));mails={};m.docs.forEach(d=>mails[d.id]=d.data());mailsOk=true}
  catch(e){console.error(e)}}
/* eventi esistenti (prima dei destinatari) = per tutti; gli account collegati ai destinatari si riallineano quando cambiano email o account */
const tentati=new Set(),tentDest=new Map();
function migraDest(){
  if(!isAdmin())return;
  items.filter(i=>(i.kind==='evento'||(i.kind==='file'&&i.evento))&&typeof i.destTutti!=='boolean'&&!tentati.has(i.id)).forEach(i=>{
    tentati.add(i.id);updateDoc(doc(db,'sections',SEC,'items',i.id),{dest:[],destTutti:true,destUid:[]}).catch(e=>{tentati.delete(i.id);console.warn('Destinatari:',e&&e.message)})})}
function riallineaDest(){
  if(!isAdmin()||!users.length||!mailsOk)return;
  for(const ev of evs().filter(ristretto)){
    const nu=uidsOf(ev.dest).sort(),cur=[...(ev.destUid||[])].sort(),k=JSON.stringify(nu);
    if(k===JSON.stringify(cur)||tentDest.get(ev.id)===k)continue;
    tentDest.set(ev.id,k);
    [ev,...items.filter(x=>x.kind==='file'&&x.evento===ev.id)].forEach(i=>updateDoc(doc(db,'sections',SEC,'items',i.id),{destUid:nu}).catch(()=>tentDest.delete(ev.id)))}}

/* coupon assegnati agli atleti: ciò che serve alla finestra «Coupon» per scegliere i destinatari (singoli, gruppi, tutti) e per le mail */
const emailAcc=id=>users.filter(u=>u.id===String(id).slice(2)).map(u=>String(u.email||'').trim().toLowerCase());
const risolviDest=ids=>({emails:[...new Set(ids.flatMap(id=>isAcc(id)?emailAcc(id):emailsOf([id])).filter(Boolean))],uids:uidsOf(ids)});
const emailsEvento=ev=>ristretto(ev)?risolviDest(ev.dest).emails:[...new Set(Object.values(mails).map(m=>String((m&&m.email)||'').trim().toLowerCase()).filter(Boolean))];
const destCoupon=ev=>({elenco:()=>tuttiAt().map(a=>({id:a.id,nome:nomeAt(a),acc:!!a.acc})),atl:()=>atl,risolvi:risolviDest,emailsEvento:()=>emailsEvento(ev)});
/* lato atleta: i coupon assegnati a lui (perUid) o a tutti (perTutti), in tempo reale; compaiono nella scheda dell'evento */
const cpA=new Map(),cpB=new Map(),cpMiei=()=>[...new Map([...cpA,...cpB]).values()];
function listenCoupon(){
  if(isAdmin())return;
  const col=fcol(db,'eventiCoupon'),mk=m=>s=>{m.clear();s.docs.forEach(d=>m.set(d.id,{id:d.id,...d.data()}));renderList()},er=e=>console.warn('Coupon assegnati:',e&&e.message);
  unsubs.push(fon(query(col,where('perTutti','==',true)),mk(cpA),er));
  unsubs.push(fon(query(col,where('perUid','array-contains',uid)),mk(cpB),er))}

/* ---------- finestra di dialogo generica ---------- */
function modal(title,body,{ok='Salva',cancel='Annulla',onSave}={}){
  const o=document.createElement('div');o.className='ov';o.style.zIndex=30;
  o.innerHTML=`<div class="card dlg big" role="dialog" aria-modal="true" aria-label="${esc(title)}"><h2 style="margin:0 0 4px">${esc(title)}</h2>${body}<p class="err" role="alert" data-er></p><div class="dact"><button class="btn ghost" data-x>${cancel}</button>${onSave?`<button class="btn" data-ok>${ok}</button>`:''}</div></div>`;
  const er=o.querySelector('[data-er]');
  const k=e=>{if(e.key==='Escape'){e.stopPropagation();close()}};
  const close=()=>{o.remove();window.removeEventListener('keydown',k,true)};
  window.addEventListener('keydown',k,true);
  o.addEventListener('click',e=>{if(e.target===o)close()});
  o.querySelector('[data-x]').onclick=close;
  if(onSave){const okb=o.querySelector('[data-ok]'),okt=okb.textContent;let busy=false;okb.onclick=async()=>{if(busy)return;busy=true;okb.disabled=true;okb.textContent='Salvataggio…';er.textContent='';try{if(await onSave(o,er)!==false){close();return}}catch(x){console.error(x);er.textContent=erroreTesto(x,'Salvataggio non riuscito')}busy=false;okb.disabled=false;okb.textContent=okt}}
  document.body.append(o);return o}

/* Modalità di pagamento: le scrive solo l'admin, le leggono tutti (copia anche su Firebase, per chi non ha Telegram) */
function openPay(){
  const body=isAdmin()
    ?`<p class="mu" style="margin:6px 0">Scrivi come si può pagare (IBAN e intestatario, causale da usare, PayPal, contanti…). Gli atleti la leggono da qui.</p><textarea id="pt" style="min-height:180px">${esc(pay)}</textarea>`
    :`<div class="pay" style="margin:10px 0">${pay?esc(pay):'<span class="mu">L’admin non ha ancora indicato le modalità di pagamento.</span>'}</div>`;
  modal('Come pagare',body,isAdmin()?{onSave:async o=>{
    const text=o.querySelector('#pt').value.trim();
    await setDoc(doc(db,'sections',SEC,'meta','pagamenti'),{text,fb:true,by:uid,at:serverTimestamp()});pay=text}}:{cancel:'Chiudi'})}

/* ---------- struttura della pagina (creata una volta sola) ---------- */
function shell(){
  const adm=isAdmin();shellFor=perm()+(adm?'a':'');
  app.innerHTML=`<div class="top"><a class="btn ghost sm" href="index.html" style="text-decoration:none">← Suite</a><input id="q" type="search" placeholder="Cerca negli eventi" aria-label="Cerca negli eventi" value="${esc(q)}"><span class="who">${esc(meName())}</span><button class="btn ghost sm" id="out">Esci</button></div>
  <div class="wrap"><div class="hd"><span class="lgbox"><img src="logo-yanagi.png" alt="Yanagi Academy"></span><div class="grow"><h2 style="margin:0">Eventi</h2><div class="hbtn"><button class="btn ghost sm" id="pay">Come pagare</button>${adm?'<button class="btn sm" id="ftg" aria-expanded="false" aria-controls="fb">+ Nuovo evento</button>':''}</div></div></div>
  ${adm?`<div class="card" id="fb" hidden style="margin-bottom:12px"><h3 id="ft" style="margin:0">Nuovo evento</h3>
    <fieldset><legend>Evento</legend>
      <label for="nm">Nome dell’evento</label><input id="nm" type="text" autocomplete="off">
      <div class="two"><div><label for="ct">Categoria</label><select id="ct">${Object.entries(CAT1).map(([k,l])=>`<option value="${k}">${l}</option>`).join('')}</select></div><div><label for="dt">Data</label><input id="dt" type="date"></div></div>
      <label class="ck" id="rcl"><input type="checkbox" id="rcc"> Crea una cartella per questo evento nella scheda Ricevute</label>
      <div class="mu" id="rch" style="font-size:.8rem">Le ricevute dell’evento si numerano 1, 2, 3… con la lettera dell’evento (es. 1A, 2A, 3A; l’evento dopo 1B, 2B, 3B).</div><div class="mu" id="rcs" hidden></div>
      <div id="caw" hidden><label for="ca">Specifica quale (Altro)</label><input id="ca" type="text" maxlength="60" autocomplete="off" placeholder="es. Stage, Esame, Cena sociale"></div>
    </fieldset>
    <fieldset><legend>Destinatari</legend>
      <div class="mu" style="margin-top:8px">Scegli a chi è rivolto l’evento: solo gli atleti scelti lo vedono nell’app e ricevono l’avviso su Telegram.</div>
      <label class="ck"><input type="radio" name="dm" value="tutti" checked> Tutti gli atleti</label>
      <label class="ck"><input type="radio" name="dm" value="scelti"> Solo gli atleti che scelgo</label>
      <div id="dsel" hidden>
        ${gruppiHtml()}
        <input id="dq" type="search" placeholder="Cerca atleta" aria-label="Cerca atleta" autocomplete="off" style="margin-top:6px">
        <div class="fr"><span class="mu" id="dn" role="status"></span><span><button type="button" class="btn ghost sm" id="dall">Seleziona i visibili</button> <button type="button" class="btn ghost sm" id="dnone">Nessuno</button></span></div>
        <div id="dls" class="dlst"></div>
      </div>
    </fieldset>
    <fieldset><legend>Scadenze e quota</legend>
      <div class="two"><div><label for="sr">Scadenza registrazione</label><input id="sr" type="date"></div><div><label for="qt">Quota di partecipazione (€)</label><input id="qt" type="text" inputmode="decimal" autocomplete="off" placeholder="es. 25 oppure 25,50"></div></div>
      <label class="ck"><input type="checkbox" id="ape"> Gli atleti possono portare accompagnatori all’evento</label>
      <label class="ck"><input type="checkbox" id="qpp"> Quota per persona (si moltiplica per le persone all’evento)</label>
      <label class="mu" style="display:flex;gap:8px;align-items:center;margin-top:10px"><input type="checkbox" id="ht" style="width:auto;min-height:0"> È previsto un hotel</label>
      <div id="shw" hidden><label for="sh">Scadenza registrazione hotel</label><input id="sh" type="date">
        <label class="ck"><input type="checkbox" id="aph"> Gli atleti possono portare accompagnatori in hotel</label>
        <label for="qh">Quota hotel (€, facoltativa)</label><input id="qh" type="text" inputmode="decimal" autocomplete="off" placeholder="es. 80 oppure 80,50">
        <label class="ck"><input type="checkbox" id="hpp"> Quota hotel per persona (si moltiplica per le persone in hotel)</label></div>
    </fieldset>
    <fieldset><legend>Iscrizione per esterni (altre associazioni)</legend>
      <label class="ck"><input type="checkbox" id="esx"> Genera un link con il modulo di iscrizione per gli esterni</label>
      <div id="esw" hidden>
        <div class="mu" style="margin:2px 0 6px">Il link compare nella scheda dell’evento dopo il salvataggio. Gli esterni iscrivono atleti e tecnici (separati), applicano un eventuale coupon, leggono le coordinate di «Come pagare» e allegano la copia del bonifico. Restano in attesa finché non confermi la ricezione.</div>
        <label for="qtt">Quota tecnici (€, facoltativa)</label><input id="qtt" type="text" inputmode="decimal" autocomplete="off" placeholder="vuoto = come gli atleti · 0 = gratis">
        <label for="nes">Messaggio per gli esterni (facoltativo)</label><textarea id="nes"></textarea>
        <label for="pes">Causale e indicazioni per il bonifico (facoltative)</label><textarea id="pes" placeholder="es. Causale: Iscrizione Stage Judo 12/12 – nome associazione. Inviare la copia del bonifico entro il…"></textarea>
        <div class="mu" style="margin:2px 0 6px">Compare nel riquadro «Pagamento» del modulo, sotto le coordinate di «Come pagare». Il documento che alleghi all’evento (locandina) è scaricabile anche dagli esterni.</div>
      </div>
    </fieldset>
    <fieldset><legend>Documento e nota per gli atleti</legend>
      <label for="fl">Documento (se c’è)</label><input id="fl" type="file"><div class="mu" id="cur" style="margin-top:4px"></div>
      <label class="mu" id="rml" style="display:none;gap:8px;align-items:center;margin-top:6px"><input type="checkbox" id="rmd" style="width:auto;min-height:0"> Togli il documento attuale</label>
      <label for="nt">Nota per gli atleti</label><textarea id="nt"></textarea>
    </fieldset>
    <p class="err" id="er" role="alert"></p>
    <div class="acts"><button class="btn" id="sv">Salva evento</button><button class="btn ghost" id="cx">Annulla</button></div></div>`:''}
  <div class="card" id="ls" style="padding:8px 14px"></div></div>`;
  $('#out').onclick=()=>signOut(auth).then(()=>location.href='index.html');
  $('#q').oninput=e=>{q=e.target.value;renderList()};
  $('#pay').onclick=openPay;
  $('#ls').onclick=e=>{
    const t=e.target.closest('[data-tab]');if(t){cat=t.dataset.tab;renderList();return}
    const b=e.target.closest('[data-id]');if(b)openDetail(b.dataset.id)};
  if(adm){
    $('#ftg').onclick=()=>resetForm($('#fb').hidden);
    $('#sv').onclick=save;$('#cx').onclick=()=>resetForm(false);
    $('#ht').onchange=()=>{$('#shw').hidden=!$('#ht').checked};
    $('#esx').onchange=()=>{$('#esw').hidden=!$('#esx').checked};
    $('#ct').onchange=togCa;
    document.querySelectorAll('input[name=dm]').forEach(r=>r.onchange=paintDest);
    $('#dq').oninput=e=>{dq=e.target.value;renderDest()};
    $('#dall').onclick=()=>{visibili().forEach(a=>sel.add(a.id));renderDest()};
    $('#dnone').onclick=()=>{sel.clear();renderDest()};
    gruppiBind($('#dsel'),{atleti:()=>atl,getSel:()=>sel,dopo:()=>renderDest()});
    $('#dls').onchange=e=>{const c=e.target.closest('[data-d]');if(!c)return;c.checked?sel.add(c.dataset.d):sel.delete(c.dataset.d);$('#dn').textContent=contaSel()}}
}
const FF=[['nm','nome'],['ct','cat'],['ca','catAltro'],['dt','data'],['sr','scadReg'],['qt','quota'],['sh','scadHotel'],['qh','quotaHotel'],['nt','nota'],['qtt','quotaTecnico'],['nes','notaEsterni'],['pes','causaleEsterni']];
function togCa(){const a=$('#ct').value==='altro';$('#caw').hidden=!a;if(!a)$('#ca').value=''}
function setForm(o){const b=$('#fb'),t=$('#ftg');if(!b)return;b.hidden=!o;t.setAttribute('aria-expanded',String(o));t.textContent=o?'− Chiudi':'+ Nuovo evento'}
function resetForm(open){
  setForm(open);editing=null;FF.forEach(([e])=>$('#'+e).value='');$('#ct').value='seminario';togCa();$('#ht').checked=false;$('#qpp').checked=false;$('#hpp').checked=false;$('#ape').checked=false;$('#aph').checked=false;$('#shw').hidden=true;$('#esx').checked=false;$('#esw').hidden=true;
  $('#fl').value='';$('#cur').textContent='';$('#rml').style.display='none';$('#rmd').checked=false;
  $('#rcc').checked=false;$('#rcl').hidden=false;$('#rch').hidden=false;$('#rcs').hidden=true;
  sel=new Set();dq='';$('#dq').value='';setModo('tutti');
  $('#ft').textContent='Nuovo evento';$('#sv').textContent='Salva evento';$('#er').textContent=''}
function edit(ev){
  setForm(true);editing=ev.id;FF.forEach(([e,k])=>$('#'+e).value=ev[k]??'');if(!$('#ct').value)$('#ct').value='altro';togCa();
  $('#ht').checked=!!ev.hotel;$('#qpp').checked=!!ev.quotaPP;$('#hpp').checked=!!ev.hotelPP;$('#ape').checked=!!ev.accompEv;$('#aph').checked=!!ev.accompHotel;$('#shw').hidden=!ev.hotel;$('#esx').checked=!!ev.esterni;$('#esw').hidden=!ev.esterni;$('#fl').value='';$('#rmd').checked=false;
  $('#rcc').checked=false;{const c=!!ev.ricCart;$('#rcl').hidden=c;$('#rch').hidden=c;$('#rcs').hidden=!c;$('#rcs').textContent=c?'Cartella in Ricevute già creata: lettera '+(ev.ricLettera||'')+'.':''}
  const d=docOf(ev);$('#cur').textContent=d?'Documento attuale: '+d.title+'. Scegli un file per sostituirlo.':'';$('#rml').style.display=d?'flex':'none';
  sel=new Set(ev.dest||[]);dq='';$('#dq').value='';setModo(ristretto(ev)?'scelti':'tutti');
  $('#ft').textContent='Modifica evento';$('#sv').textContent='Salva modifiche';$('#er').textContent='';
  $('#ft').scrollIntoView({behavior:'smooth',block:'start'})}

/* Il documento dell'evento lo carica l'admin: si salva su Telegram e, in copia, su Firebase (così lo aprono anche gli atleti senza Telegram) */
function canUpload(){
  if(arch.needsTelegram()){
    if(confirm('Il documento viene salvato su Telegram (con copia su Firebase): prima devi accedere dalla pagina Chat. Aprire la Chat adesso?'))location.href='chat.html';
    return false}
  return true}

async function save(){
  const g=id=>$('#'+id).value.trim(),er=$('#er');
  const v={nome:g('nm'),cat:g('ct'),catAltro:g('ct')==='altro'?g('ca'):'',data:g('dt'),scadReg:g('sr'),quota:g('qt').replace(',','.'),hotel:$('#ht').checked,scadHotel:$('#ht').checked?g('sh'):'',quotaPP:$('#qpp').checked,accompEv:$('#ape').checked,accompHotel:$('#ht').checked&&$('#aph').checked,quotaHotel:$('#ht').checked?g('qh').replace(',','.'):'',hotelPP:$('#ht').checked&&$('#hpp').checked,nota:g('nt'),esterni:$('#esx').checked,quotaTecnico:$('#esx').checked?g('qtt').replace(',','.'):'',notaEsterni:$('#esx').checked?g('nes'):'',causaleEsterni:$('#esx').checked?g('pes'):''};
  if(!v.nome){er.textContent='Inserisci il nome dell’evento.';return}
  if(v.cat==='altro'&&!v.catAltro){er.textContent='Specifica di che tipo di evento si tratta (Altro).';return}
  if(!isD(v.data)){er.textContent='Indica la data dell’evento.';return}
  if(v.scadReg&&!isD(v.scadReg)){er.textContent='La scadenza della registrazione non è valida.';return}
  if(v.scadReg&&v.scadReg>v.data){er.textContent='La scadenza della registrazione deve essere prima dell’evento.';return}
  if(v.hotel&&v.scadHotel&&!isD(v.scadHotel)){er.textContent='La scadenza dell’hotel non è valida.';return}
  if(v.quota&&!/^\d{1,5}(\.\d{1,2})?$/.test(v.quota)){er.textContent='La quota deve essere un importo (es. 25 o 25,50).';return}
  if(v.quotaHotel&&!/^\d{1,5}(\.\d{1,2})?$/.test(v.quotaHotel)){er.textContent='La quota dell’hotel deve essere un importo (es. 80 o 80,50).';return}
  if(v.quotaTecnico&&!/^\d{1,5}(\.\d{1,2})?$/.test(v.quotaTecnico)){er.textContent='La quota dei tecnici deve essere un importo (es. 15 o 15,50; 0 = gratis).';return}
  const modo=(document.querySelector('input[name=dm]:checked')||{}).value;
  if(modo==='scelti'&&!sel.size){er.textContent='Scegli almeno un atleta, oppure seleziona «Tutti gli atleti».';return}
  const file=$('#fl').files[0];
  if(file&&file.size>arch.maxBytes()){er.textContent='“'+file.name+'” supera il limite di '+limiteMB()+' MB.';return}
  const vuoleCart=!!$('#rcc')&&$('#rcc').checked&&!(editing&&(items.find(i=>i.id===editing)||{}).ricCart);
  if(vuoleCart&&!(rcv&&rcv.ricPronte())){er.textContent='Non riesco a leggere la sezione Ricevute: serve l’accesso a Telegram dalla Chat. Apri la Chat, accedi e riprova (oppure togli la spunta della cartella).';return}
  if(file&&!canUpload())return;
  await collegamenti();
  const D=destCampi(modo==='scelti'?[...sel]:null);
  /* fb:true = l'evento è copiato anche su Firebase, così lo vedono i destinatari, anche senza Telegram */
  const data={...v,...D,fb:true,kind:'evento',title:v.nome,note:[catL(v),fmtD(v.data),money(v.quota),v.nota].filter(Boolean).join(' · ').replace(/\s+/g,' ').slice(0,300)};
  $('#sv').disabled=true;er.textContent='Salvataggio…';
  try{
    const nuovo=!editing;
    let id=editing,old=null;
    if(editing){old=docOf(items.find(i=>i.id===editing)||{});await updateDoc(doc(db,'sections',SEC,'items',editing),data);
      for(const f of items.filter(x=>x.kind==='file'&&x.evento===editing))await updateDoc(doc(db,'sections',SEC,'items',f.id),D)}
    else id=(await addDoc(col,{...data,by:uid,at:serverTimestamp()})).id;
    if(file){
      try{
        const fid=await arch.save(file,{evento:id,ruolo:'doc',fb:true,...D},p=>{er.textContent='Caricamento del documento '+p+'%'});
        await updateDoc(doc(db,'sections',SEC,'items',id),{docId:fid});
        if(old)await arch.remove(old).catch(()=>{});
        if(file.size>MAXB)alert('Il documento supera 20 MB: è salvato solo su Telegram e gli atleti senza Telegram non potranno aprirlo.')
      }catch(e){console.error(e);er.textContent='Evento salvato, ma il documento non è stato caricato ('+arch.errText(e)+'). Riprova da Modifica.';$('#sv').disabled=false;editing=id;return}}
    else if(old&&$('#rmd').checked){await arch.remove(old).catch(()=>{});await updateDoc(doc(db,'sections',SEC,'items',id),{docId:''})}
    let avvisoCart='';
    if(vuoleCart){
      try{const c=await rcv.creaCartella({id,nome:v.nome},items.filter(x=>x.kind==='evento'));await updateDoc(doc(db,'sections',SEC,'items',id),{ricCart:c.id,ricLettera:c.lettera});avvisoCart='Evento salvato. Cartella creata in Ricevute: lettera '+c.lettera+' (ricevute 1'+c.lettera+', 2'+c.lettera+', 3'+c.lettera+'…).'}
      catch(e){console.error(e);avvisoCart='Evento salvato, ma la cartella in Ricevute NON è stata creata. Riapri l’evento con Modifica, spunta «Crea una cartella…» e riprova.'}}
    resetForm(false);
    if(avvisoCart)alert(avvisoCart);
    /* nuovo evento creato dall'admin: invio automatico per mail solo se attivo in Mail → Notifiche (di norma l'evento si sceglie e si invia da lì) */
    if(nuovo&&isAdmin())import('./notifiche-motore.js').then(m=>m.sincronizza(db,{solo:['evento']})).catch(e=>console.warn('Notifica evento:',e&&e.message));
  }catch(e){console.error(e);er.textContent='Salvataggio non riuscito. Controlla i permessi e riprova.'}
  $('#sv').disabled=false}

/* ---------- iscrizioni e bonifici (Firebase: raccolta "iscrizioni", un documento per atleta e per evento) ---------- */
/* nome da scrivere nell'iscrizione: il tesserato (figlio), non il proprietario dell'account (genitore); senza atleti collegati resta il nome dell'account */
const nomeIsc=()=>{const n=att?nomeAtl(att):'';return n&&n!=='Atleta'?n:meName()};
/* ripara le iscrizioni già salvate col nome del genitore. Atleta: le proprie (senza aid = primo/unico atleta collegato). Admin: una volta per sessione, per le iscrizioni il cui nome coincide con quello dell'account, cerca l'atleta collegato a quell'email */
const nomiFix=new Set();let adminFix=false;
function riparaNomi(){
  if(!db||!uid)return;
  if(!isAdmin()){
    if(!ml.length)return;
    for(const r of iscr){
      if(r.uid!==uid||nomiFix.has(r.id))continue;
      const a=r.aid?ml.find(x=>x.id===r.aid):ml[0],n=a?nomeAtl(a):'';
      if(!n||n==='Atleta'||r.nome===n)continue;
      nomiFix.add(r.id);r.nome=n;
      fupd(fdoc(db,'iscrizioni',r.id),{nome:n}).catch(x=>console.error('nome iscrizione',x))}
    return}
  if(adminFix||!users.length||!iscr.length)return;
  adminFix=true;
  (async()=>{
    let fatti=0;
    for(const u of users){
      const nu=u.name||u.email,mie=iscr.filter(r=>r.uid===u.id&&!r.aid&&nu&&r.nome===nu);
      if(!mie.length||!u.email)continue;
      let lista;try{lista=await caricaAtleti(db,u.email)}catch(x){continue}
      const n=lista.length?nomeAtl(lista[0]):'';
      if(!n||n==='Atleta'||n===nu)continue;
      for(const r of mie){try{await fupd(fdoc(db,'iscrizioni',r.id),{nome:n});r.nome=n;fatti++}catch(x){console.error('nome iscrizione',x)}}}
    if(fatti){renderList();paintDetail()}})()}
async function patchIsc(ev,p){
  const ex=myIsc(ev.id),id=ex?ex.id:ev.id+'_'+uid+(multi()?'_'+att.id:''),ref=fdoc(db,'iscrizioni',id);
  if(ex){await fupd(ref,p);Object.assign(ex,p)}
  else{const rec={evento:ev.id,uid,nome:nomeIsc(),...(multi()?{aid:att.id}:{}),...p};await fset(ref,{...rec,at:fts()});iscr.push({id,...rec})}
  paintDetail();renderList()}
async function patchVerif(r){const v=!r.pagatoOk;await fupd(fdoc(db,'iscrizioni',r.id),{pagatoOk:v});r.pagatoOk=v;paintDetail()}
async function patchEv(ev,p){await updateDoc(doc(db,'sections',SEC,'items',ev.id),p);Object.assign(ev,p);paintDetail();renderList()}

function openFile(f){
  showPreview({title:f.title,mime:f.mime,load:say=>arch.getBlob(f,say),errText:e=>'Impossibile aprire il file: '+arch.errText(e)})}
function openBon(r,f){
  showPreview({title:f.nome,mime:f.mime,errText:e=>'Impossibile aprire il file ('+(e&&e.message==='EMPTY'?'non trovato':'errore di lettura')+').',
    load:async say=>{
      say('Preparazione del file…');
      return new Blob(await leggiParti(db,'iscrizioni',r,f),{type:guessMime(f.nome,f.mime)})}})}
async function delChunks(rid,f){await Promise.all(Array.from({length:f.n||1},(_,k)=>fdel(fdoc(db,'iscrizioni',rid,'chunks',f.id+'k'+k)).catch(()=>{})))}

async function uploadBonifico(ev,file,sel=[]){
  if(!file)return;
  if(file.size>MAXB){alert('“'+file.name+'” supera il limite di 20 MB.');return}
  const r=myIsc(ev.id);if(!r||r.partecipa!=='si'){alert('Prima indica che partecipi.');return}
  const fid=newId(),n=Math.max(1,Math.ceil(file.size/CH)),meta={id:fid,nome:file.name,size:file.size,mime:file.type||'',n,t:Date.now()};
  upMsg='Caricamento in corso…';paintDetail();
  try{
    for(let k=0;k<n;k++){
      const buf=new Uint8Array(await file.slice(k*CH,(k+1)*CH).arrayBuffer());
      await fset(fdoc(db,'iscrizioni',r.id,'chunks',fid+'k'+k),{f:fid,i:k,data:Bytes.fromUint8Array(buf)});
      upMsg='Caricamento '+Math.round((k+1)/n*100)+'%';const e=$('#upm');if(e)e.textContent=upMsg}
    await fupd(fdoc(db,'iscrizioni',r.id),{bonifici:arrayUnion(meta)});
    r.bonifici=[...(r.bonifici||[]),meta];upMsg='Copia del bonifico caricata.';
    const ko=[];for(const t of sel){try{await collega(db,'iscrizioni',r,meta,t)}catch(x){console.error(x);ko.push(t)}}
    if(sel.length)upMsg=ko.length?'Copia caricata, ma non collegata a: '+ko.map(x=>evNome(x.evento)).join(', ')+'.':'Copia del bonifico caricata e collegata a '+sel.length+(sel.length===1?' altro evento.':' altri eventi.')}
  catch(e){console.error(e);await delChunks(r.id,meta);upMsg='Caricamento non riuscito'+(e&&e.code==='permission-denied'?' (permessi: l’admin deve pubblicare le regole di Firestore aggiornate)':'')+'.'}
  paintDetail();setTimeout(()=>{upMsg='';paintDetail()},6000)}

/* ---------- bonifici: l'admin carica la copia per conto dell'atleta, un bonifico può valere per più eventi ---------- */
const evNome=id=>{const e=items.find(x=>x.id===id);return e?e.nome:'evento eliminato'};
/* iscrizioni a cui si può collegare lo stesso bonifico: stesso account (altri eventi, ma anche un altro figlio nello stesso evento), con «Partecipo», non già collegate */
function candBon(r,f){
  const own=f&&f.ref?iscr.find(x=>x.id===f.ref):r;
  return iscr.filter(x=>x.uid===r.uid&&x.partecipa==='si'&&x.id!==r.id&&(!own||x.id!==own.id)&&items.some(i=>i.id===x.evento)&&!(f&&bonificiOf(x).some(b=>b.id===f.id)))
    .sort((a,b)=>(((items.find(i=>i.id===a.evento)||{}).data||'')).localeCompare(((items.find(i=>i.id===b.evento)||{}).data||''))||(a.nome||'').localeCompare(b.nome||'','it'))}
const candHtml=(r,l)=>l.length?'<div class="mu" style="margin:10px 0 2px">Collega lo stesso bonifico anche a (es. un unico bonifico per più eventi):</div>'+l.map(x=>`<label style="display:flex;gap:8px;align-items:center;margin:6px 0"><input type="checkbox" data-c="${esc(x.id)}" style="width:auto;min-height:0"><span>${esc(evNome(x.evento))}${x.nome&&x.nome!==r.nome?' · '+esc(x.nome):''}</span></label>`).join(''):'<div class="mu" style="margin-top:10px">Nessun altro evento a cui collegarlo: l’atleta non risulta iscritto («Partecipo») ad altri eventi.</div>';
const scelti=(o,l)=>[...o.querySelectorAll('[data-c]:checked')].map(c=>l.find(x=>x.id===c.dataset.c)).filter(Boolean);
function openAggiungiBon(ev,r){
  const cand=candBon(r,null);
  modal('Aggiungi bonifico · '+(r.nome||'atleta'),`<p class="mu" style="margin:6px 0">Carica tu la copia del bonifico per conto dell’atleta (immagine o PDF, max 20 MB).</p><label for="abf">File del bonifico</label><input id="abf" type="file" accept="image/*,application/pdf">${candHtml(r,cand)}`,{ok:'Carica',onSave:async(o,er)=>{
    const file=o.querySelector('#abf').files[0];
    if(!file){er.textContent='Scegli il file del bonifico.';return false}
    if(file.size>MAXB){er.textContent='“'+file.name+'” supera il limite di 20 MB.';return false}
    const sel=scelti(o,cand),btn=o.querySelector('[data-ok]'),bt=btn.textContent;btn.disabled=true;
    try{
      const {ko}=await caricaECollega(db,'iscrizioni',r,file,sel,t=>{btn.textContent=t});
      paintDetail();renderList();
      if(ko.length)alert('Bonifico caricato, ma non è stato possibile collegarlo a: '+ko.map(x=>evNome(x.evento)).join(', ')+'. Usa il pulsante 🔗 accanto al bonifico per riprovare.')}
    catch(x){console.error(x);btn.disabled=false;btn.textContent=bt;er.textContent='Caricamento non riuscito'+(x&&x.code==='permission-denied'?' (permessi: l’admin deve pubblicare le regole di Firestore aggiornate)':'')+'.';return false}}})}
/* atleta: scelto il file, può indicare che il bonifico vale anche per altri eventi a cui partecipa */
function scegliBon(ev,file){
  if(!file)return;
  if(file.size>MAXB){alert('“'+file.name+'” supera il limite di 20 MB.');return}
  const r=myIsc(ev.id);if(!r||r.partecipa!=='si'){alert('Prima indica che partecipi.');return}
  const cand=candBon(r,null);
  if(!cand.length){uploadBonifico(ev,file);return}
  modal('Copia del bonifico',`<p class="mu" style="margin:6px 0">«${esc(file.name)}»: se con un unico bonifico hai pagato più eventi, spunta quali.</p>${candHtml(r,cand)}`,{ok:'Carica',onSave:async o=>{uploadBonifico(ev,file,scelti(o,cand))}})}
function openCollegaBon(r,f){
  const own=f.ref?iscr.find(x=>x.id===f.ref):r,fo=own&&bonificiOf(own).find(b=>b.id===f.id&&!b.ref);
  if(!own||!fo){alert('Non trovo la copia di origine di questo bonifico.');return}
  const cand=candBon(r,f);
  if(!cand.length){alert('Non ci sono altri eventi a cui collegare questo bonifico: l’atleta non risulta iscritto («Partecipo») ad altri eventi, oppure è già collegato a tutti.');return}
  modal('Collega il bonifico ad altri eventi',`<p class="mu" style="margin:6px 0">«${esc(f.nome)}» (${esc(r.nome||'atleta')}) vale anche per gli eventi scelti: lo vedrai tra i bonifici di ciascuno e lo verifichi separatamente.</p>${candHtml(r,cand)}`,{ok:'Collega',onSave:async(o,er)=>{
    const sel=scelti(o,cand);if(!sel.length){er.textContent='Scegli almeno un evento.';return false}
    for(const t of sel)await collega(db,'iscrizioni',own,fo,t);
    paintDetail();renderList()}})}
/* ricevuta numerata (copia verde ASD + copia blu) per un iscritto interno con bonifico: l'atleta la trova in «Le mie ricevute» */
async function emettiInt(ev,r){
  if(!rcv)return;
  const u=users.find(x=>x.id===r.uid);let at=null;
  try{if(u&&u.email){const l=await caricaAtleti(db,u.email);at=(r.aid?l.find(x=>x.id===r.aid):l[0])||null}}catch(x){console.warn(x)}
  const d=dovuto(ev,r);
  rcv.emetti({tipo:'int',rid:r.id,ev,evNome:ev.nome,da:(at?nomeAtl(at):'')||r.nome||'',cent:Math.round(d.tot*100),per:'Iscrizione '+ev.nome,email:'',uid:r.uid,
    atl:at?{id:at.id,nome:at.nome||'',cognome:at.cognome||''}:null})}   /* senza atleta collegato la copia blu va comunque in Ricevute (id ut-<uid>, vedi ricevute-evento.js) */
async function togliBon(r,f){
  const altri=condivisaCon(r,f,iscr);
  const msg=f.ref?'Scollegare questo bonifico da «'+evNome(r.evento)+'»? Resta negli altri eventi a cui è collegato.'
    :altri.length?'Questo bonifico è collegato anche a: '+altri.map(x=>evNome(x.evento)).join(', ')+'.\nTogliendolo sparisce da TUTTI questi eventi. Continuare?'
    :'Togliere questa copia del bonifico?';
  if(!confirm(msg))return;
  await togli(db,'iscrizioni',r,f,iscr);paintDetail();renderList()}

/* chiusura dell'evento senza eliminarlo (sold out, iscrizioni complete…) */
function openChiudi(ev){
  const body=`<p class="mu" style="margin:6px 0">L’evento resta in elenco con i dati delle iscrizioni, ma gli atleti non possono più iscriversi o cambiare risposta. Puoi riaprirlo quando vuoi.</p>
    <label for="cmo">Motivo</label><select id="cmo">${MOTIVI.map(m=>`<option>${m}</option>`).join('')}</select>
    <label for="cmt">Dettaglio (facoltativo)</label><input id="cmt" type="text" autocomplete="off">`;
  modal('Chiudi le iscrizioni',body,{ok:'Chiudi le iscrizioni',onSave:async o=>{
    const m=o.querySelector('#cmo').value,t=o.querySelector('#cmt').value.trim();
    await patchEv(ev,{chiuso:true,chiusoMotivo:m+(t?': '+t:'')})}})}

/* ---------- scheda di dettaglio ---------- */
function openDetail(id){
  if(!items.find(x=>x.id===id))return;
  /* la scheda evento è una PAGINA come in Ordini: copre la pagina sotto la barra in alto, i sottomenu sono in alto, scorrimento a destra/sinistra tra un sottomenu e l'altro; «indietro» del telefono torna all'elenco */
  const o=document.createElement('div');o.className='ov pg';
  { const tb=document.querySelector('.top');o.style.top=(tb?tb.offsetHeight:0)+'px' }
  o.innerHTML='<div class="card dlg big dl" role="region" aria-label="Scheda evento"></div>';
  const fine=()=>{(detail&&detail.un||[]).forEach(f=>f());o.remove();detail=null;upMsg='';document.removeEventListener('keydown',kd);removeEventListener('popstate',pp)};
  const pp=()=>{if(detail&&detail.o===o)fine()};
  const close=()=>{if(history.state&&history.state.pfmEv===id)history.back();else fine()};   /* con «indietro» scatta popstate e la pagina si chiude */
  const kd=e=>{if(e.key==='Escape')close()};
  document.addEventListener('keydown',kd);
  addEventListener('popstate',pp);
  try{history.pushState({pfmEv:id},'',location.href)}catch(x){}
  o.firstElementChild.addEventListener('click',async e=>{
    const b=e.target.closest('[data-a]');if(!b||!detail)return;
    const ev=items.find(x=>x.id===detail.id);if(!ev)return;
    const a=b.dataset.a,i=b.dataset.i,s=b.dataset.s;
    try{
      if(a==='x')close();
      else if(a==='tab'){detail.tab=b.dataset.t;paintDetail();detail.o.scrollTop=0}
      else if(a==='pay')openPay();
      else if(a==='doc'){const d=docOf(ev);if(d)openFile(d)}
      else if(a==='si'||a==='no'){if(!chiusa(ev))await patchIsc(ev,{partecipa:a})}
      else if(a==='pw'){
        const v=(o.querySelector('#pw').value||'').trim().replace(',','.');
        if(!/^\d{2,3}(\.\d{1,2})?$/.test(v)){alert('Indica il peso in chilogrammi (es. 66 oppure 66,5).');return}
        if(!chiusa(ev))await patchIsc(ev,{peso:v})}
      else if(a==='pe'){
        const rd=k=>{const x=o.querySelector('#'+k);return x?parseInt(x.value,10):NaN},pe=rd('pe'),ph=rd('ph'),pp={};
        if(!chiusa(ev)){
          if(o.querySelector('#pe')){
            if(!(pe>=1&&pe<=20)){alert('Indica da 1 a 20 persone all’evento (te compreso).');return}
            pp.persEvento=pe}
          if(o.querySelector('#ph')&&!hotelChiuso(ev)){
            const mx=ev.accompHotel?20:1;
            if(!(ph>=0&&ph<=mx)){alert('Indica da 0 a '+mx+' persone in hotel (0 = nessuna).');return}
            pp.persHotel=ph}
          if(Object.keys(pp).length)await patchIsc(ev,pp)}}
      else if(a==='cpa'){
        const r=myIsc(ev.id),inp=o.querySelector('#cpi'),m=o.querySelector('#cpmsg'),cod=normCoupon(b.dataset.c||(inp&&inp.value)),say=(t,ko)=>{if(m){m.textContent=t;m.className=ko?'err':'mu'}};
        if(!r||r.partecipa!=='si'||r.coupon||chiusa(ev))return;
        if(cod.length<3){say('Scrivi il codice del coupon.',true);return}
        b.disabled=true;
        try{
          const ref=fdoc(db,'eventiCoupon',couponId(ev.id,cod)),sn=await fgetDoc(ref),d=sn.exists()?sn.data():null,v=couponOk(d);
          if(!v.ok){say(v.motivo||'Coupon non valido.',true);b.disabled=false;return}
          if(couponEsaurito(d,d.usi)){say('Questo coupon è esaurito.',true);b.disabled=false;return}
          if(+d.max>0)await fupd(ref,{usi:(+d.usi||0)+1});
          await patchIsc(ev,{coupon:d.codice,cpTipo:d.tipo,cpValore:+d.valore||0})}
        catch(x){console.error(x);say('Impossibile applicare il coupon. Riprova.'+(x&&x.code==='permission-denied'?' (il coupon potrebbe essere appena stato esaurito)':''),true);b.disabled=false}}
      else if(a==='rcp'&&isAdmin()){
        const r=iscr.find(x=>x.id===i);if(!r||!r.coupon)return;
        if(!confirm('Togliere il coupon «'+r.coupon+'» a '+(r.nome||'questo atleta')+'? L’importo tornerà intero.'))return;
        try{
          const ref=fdoc(db,'eventiCoupon',couponId(ev.id,r.coupon)),sn=await fgetDoc(ref);
          if(sn.exists()&&+sn.data().max>0&&(+sn.data().usi||0)>0)await fupd(ref,{usi:(+sn.data().usi||0)-1});
          await fupd(fdoc(db,'iscrizioni',r.id),{coupon:'',cpTipo:'',cpValore:0});Object.assign(r,{coupon:'',cpTipo:'',cpValore:0});paintDetail()}
        catch(x){console.error(x);alert('Operazione non riuscita.')}}
      else if(a==='acp'&&isAdmin()){
        /* l'admin applica un coupon a chi si è prenotato e non l'ha inserito */
        const r=iscr.find(x=>x.id===i);if(!r||r.coupon)return;
        let lst=[];
        try{const sn=await fget(query(fcol(db,'eventiCoupon'),where('evento','==',ev.id)));lst=sn.docs.map(d=>({id:d.id,...d.data()})).filter(c=>couponOk(c).ok&&!couponEsaurito(c,c.usi))}
        catch(x){console.error(x);alert('Impossibile leggere i coupon. Riprova.');return}
        if(!lst.length){alert('Non ci sono coupon validi per questo evento: crealo prima con «Gestisci coupon».');return}
        modal('Coupon per '+(r.nome||'atleta'),`<p class="mu" style="margin:6px 0">Scegli il coupon da applicare all’iscrizione: l’importo si ricalcola da solo.</p><label for="acs">Coupon</label><select id="acs">${lst.map(c=>`<option value="${esc(c.codice)}">${esc(c.codice)} · ${esc(couponTxt(c))}</option>`).join('')}</select>`,{ok:'Applica',onSave:async(o,er)=>{
          const cod=o.querySelector('#acs').value,ref=fdoc(db,'eventiCoupon',couponId(ev.id,cod)),sn=await fgetDoc(ref),d=sn.exists()?sn.data():null,v=couponOk(d);
          if(!v.ok){er.textContent=v.motivo||'Coupon non valido.';return false}
          if(couponEsaurito(d,d.usi)){er.textContent='Questo coupon è esaurito.';return false}
          const cur=iscr.find(x=>x.id===r.id);if(!cur||cur.coupon){er.textContent='L’atleta ha già un coupon.';return false}
          if(+d.max>0)await fupd(ref,{usi:(+d.usi||0)+1});
          const cp={coupon:d.codice,cpTipo:d.tipo,cpValore:+d.valore||0};
          await fupd(fdoc(db,'iscrizioni',r.id),cp);Object.assign(r,cp);paintDetail()}})}
      else if(a==='ob'){const r=iscr.find(x=>x.id===s),f=r&&bonificiOf(r).find(x=>x.id===i);if(f)openBon(r,f)}
      else if(a==='rmf'){const r=myIsc(ev.id),f=r&&bonificiOf(r).find(x=>x.id===i);if(f)await togliBon(r,f)}
      else if(a==='bla'){const r=myIsc(ev.id),f=r&&bonificiOf(r).find(x=>x.id===i);if(f)openCollegaBon(r,f)}
      else if(a==='rce'&&isAdmin()){const r=iscr.find(x=>x.id===i);if(r)await emettiInt(ev,r)}
      else if(a==='rcb'&&isAdmin()){const r=iscr.find(x=>x.id===i),rc=r&&rcv&&rcv.di(r.id);if(rc)rcv.apri(rc,'blu')}
      else if(a==='abn'&&isAdmin()){const r=iscr.find(x=>x.id===i);if(r)openAggiungiBon(ev,r)}
      else if(a==='bl'&&isAdmin()){const r=iscr.find(x=>x.id===s),f=r&&bonificiOf(r).find(x=>x.id===i);if(f)openCollegaBon(r,f)}
      else if(a==='bx'&&isAdmin()){const r=iscr.find(x=>x.id===s),f=r&&bonificiOf(r).find(x=>x.id===i);if(f)await togliBon(r,f)}
      else if(a==='vf'){const r=iscr.find(x=>x.id===i);if(r&&isAdmin())await patchVerif(r)}
      else if(a==='csv')csv(ev);
      else if(a==='ext'&&isAdmin())ext.apriEsterni(db,ev,{uid,nomeEv:evNome,rcv});
      else if(a==='cpn'&&isAdmin()){await collegamenti();ext.apriCoupon(db,ev,{uid,interni:()=>iscOf(ev.id),dest:destCoupon(ev)})}
      else if(a==='chk'&&isAdmin())ext.apriCheckin(db,ev,{uid});
      else if(a==='lnk'&&isAdmin()){const ok=await ext.copiaLink(ev);b.textContent=ok?'Copiato ✔':'Copia';setTimeout(()=>{b.textContent='Copia'},2000)}
      else if(a==='shr'&&isAdmin())await ext.condividiLink(ev);
      else if(a==='chiudi'&&isAdmin())openChiudi(ev);
      else if(a==='apri'&&isAdmin())await patchEv(ev,{chiuso:false,chiusoMotivo:''});
      else if(a==='edit'&&isAdmin()){close();edit(ev)}
      else if(a==='del'&&isAdmin()){
        if(!confirm('Eliminare “'+ev.nome+'”?\n\n• L’evento e i suoi file vanno nel Cestino (30 giorni).\n• I bonifici (interni ed esterni) e un elenco degli iscritti, divisi tra interni ed esterni, con quote e utilizzo dei coupon, passano in Archivio per 10 anni; chi ha accesso a Commercialista riceve una notifica.\n• Poi iscrizioni, coupon e check-in vengono cancellati e non si recuperano.\n\nSe vuoi solo fermare le iscrizioni usa “Chiudi iscrizioni”.'))return;
        const bd=b,bt=bd.textContent;bd.disabled=true;
        let es;
        try{es=await archiviaEvento(db,ev,{uid,interni:righeInterne(ev),utenti:users,catL,say:t=>{bd.textContent=t}})}
        catch(x){console.error(x);bd.disabled=false;bd.textContent=bt;alert('Archiviazione dei bonifici non riuscita: '+(x&&x.message==='EMPTY'?'una copia di bonifico non è leggibile':x&&x.code==='permission-denied'?'permessi (l’admin deve pubblicare le regole di Firestore aggiornate)':(x&&x.message)||x)+'.\n\nL’evento NON è stato eliminato: riprova (i file già archiviati non vengono duplicati).');return}
        for(const r of iscOf(ev.id)){try{await liberaPrimaDiEliminare(db,'iscrizioni',r,iscr);await fdel(fdoc(db,'iscrizioni',r.id))}catch(x){console.error(x)}}
        try{await ext.purge(db,ev)}catch(x){console.error(x)}
        for(const it of items.filter(x=>x.evento===ev.id)){try{await arch.remove(it)}catch(x){console.error(x)}}
        await deleteDoc(doc(db,'sections',SEC,'items',ev.id));if(editing===ev.id)resetForm(false);close();
        if(!es.vuoto)alert('Evento eliminato.\nArchiviati '+es.archiviati+' file (elenco iscritti e bonifici) in Archivio, tipologia «Eventi».'+(es.notifica.inviate?'\nNotifica inviata a '+es.notifica.inviate+(es.notifica.inviate===1?' account':' account')+' con accesso a Commercialista.':'')+(es.notifica.nota?'\n'+es.notifica.nota:''))}
    }catch(x){console.error(x);alert(erroreTesto(x))}});
  detail={id,o,tab:'info',un:[],exRegs:[],exChk:new Set()};
  { /* admin: iscrizioni esterne e check-in in tempo reale, per i sottomenu «Totale iscritti» e «Check-in evento» */
    const ev0=items.find(x=>x.id===id),q2=c=>query(fcol(db,c),where('evento','==',id)),mine=()=>detail&&detail.o===o;
    if(isAdmin()&&ev0&&ev0.esterni){
      detail.un.push(fon(q2('iscrizioniEsterne'),s=>{if(mine()){detail.exRegs=s.docs.map(d=>({id:d.id,...d.data()}));paintDetail()}},e=>console.warn('Iscrizioni esterne:',e&&e.message)));
      detail.un.push(fon(q2('eventiCheckin'),s=>{if(mine()){detail.exChk=new Set(s.docs.map(d=>d.data().codice));paintDetail()}},e=>console.warn('Check-in:',e&&e.message)))}}
  document.body.append(o);paintDetail();
  { /* scorrimento a destra/sinistra: passa al sottomenu successivo/precedente (solo gesti chiaramente orizzontali, non dentro la barra, i campi o contenuti che scorrono di lato) */
    const card=o.firstElementChild;let tx=0,ty=0,tt=0,ok=false;
    const scorreDiLato=el=>{for(let n=el;n&&n!==card;n=n.parentElement){if(n.scrollWidth>n.clientWidth+4&&/(auto|scroll)/.test(getComputedStyle(n).overflowX))return true}return false};
    card.addEventListener('touchstart',e=>{
      if(e.touches.length!==1){ok=false;return}
      const t=e.touches[0];tx=t.clientX;ty=t.clientY;tt=Date.now();
      ok=!e.target.closest('.dtabs,input,select,textarea,[contenteditable="true"],canvas')&&!scorreDiLato(e.target)},{passive:true});
    card.addEventListener('touchend',e=>{
      if(!ok||!detail||detail.o!==o)return;ok=false;
      const t=e.changedTouches[0],dx=t.clientX-tx,dy=t.clientY-ty;
      if(Math.abs(dx)<60||Math.abs(dx)<Math.abs(dy)*1.6||Date.now()-tt>800)return;
      const ids=detail.tabIds||[],n=ids.indexOf(detail.tab||'info')+(dx<0?1:-1);
      if(n<0||n>=ids.length)return;
      detail.tab=ids[n];paintDetail();o.scrollTop=0},{passive:true})}
  o.querySelector('[data-a="x"]').focus()}

/* senza risposta = account con accesso a Eventi (anche «Solo dati utente», che vedono gli eventi per tutti) che non hanno ancora risposto (solo l'admin può leggere l'elenco account) */
const senzaRisposta=ev=>ristretto(ev)?users.filter(u=>(ev.destUid||[]).includes(u.id)&&!iscOf(ev.id).some(r=>r.uid===u.id)):users.filter(u=>!u.admin&&['r','w','u'].includes((u.perms||{})[SEC])&&!iscOf(ev.id).some(r=>r.uid===u.id));

function paintDetail(){
  if(!detail||!document.body.contains(detail.o))return;
  const ev=items.find(x=>x.id===detail.id);
  if(!ev||ev.kind!=='evento'){(detail.un||[]).forEach(f=>f());detail.o.remove();detail=null;return}
  const c=detail.o.firstElementChild,adm=isAdmin(),gara=ev.cat==='gara',closed=chiusa(ev),past=isPast(ev);
  const dd=(l,v)=>`<dt>${l}</dt><dd>${v!==''&&v!=null?v:'<span class="mu">—</span>'}</dd>`;
  const d=docOf(ev),my=myIsc(ev.id),mf=bonificiOf(my),hasQ=num(ev.quota)>0||num(ev.quotaHotel)>0,dv=dovuto(ev,my);
  const sr=isD(ev.scadReg)?esc(fmtD(ev.scadReg))+' '+(ev.chiuso?'':dlWarn(ev.scadReg)):'';
  const info=`<dl>${dd('Categoria',esc(catL(ev)))}${dd('Data',isD(ev.data)?esc(fmtD(ev.data)):'')}${dd('Scadenza registrazione',sr)}${ev.hotel?dd('Hotel: scadenza registrazione',isD(ev.scadHotel)?esc(fmtD(ev.scadHotel))+' '+(ev.chiuso?'':dlWarn(ev.scadHotel)):'<span class="mu">da definire</span>'):''}${dd('Quota',esc(money(ev.quota))+(ev.quota&&ev.quotaPP?' <span class="chip">a persona</span>':''))}${ev.esterni&&String(ev.quotaTecnico??'').trim()!==''?dd('Quota tecnici (esterni)',esc(num(ev.quotaTecnico)>0?money(ev.quotaTecnico):'gratis')):''}${ev.hotel&&num(ev.quotaHotel)?dd('Quota hotel',esc(money(ev.quotaHotel))+(ev.hotelPP?' <span class="chip">a persona</span>':'')):''}${dd('Accompagnatori',esc((ev.accompEv?'ammessi all’evento':'non ammessi all’evento')+(ev.hotel?', '+(ev.accompHotel?'ammessi in hotel':'non ammessi in hotel'):'')))}${adm?dd('Destinatari',ristretto(ev)?esc(nomiDest(ev).join(', ')):'Tutti gli atleti'):''}${dd('Documento',d?`<button class="btn ghost sm" data-a="doc">${esc(d.title)}</button>`:'')}</dl>${ev.nota?`<h3>Nota per gli atleti</h3><div style="white-space:pre-wrap;overflow-wrap:anywhere;font-size:.92rem">${esc(ev.nota)}</div>`:''}`;
  /* parte dell'atleta */
  const si=my&&my.partecipa==='si',no=my&&my.partecipa==='no';
  let mine=`<h3>La tua partecipazione${multi()?' · '+esc(nomeAtl(att)):''}</h3>${selA()}${closed?`<div class="mu">${esc(motivoChiusura(ev))}.</div>`:''}
    <div class="sel"><button class="btn ${si?'':'ghost'}" data-a="si" aria-pressed="${!!si}" ${closed?'disabled':''}>Partecipo</button><button class="btn ${no?'':'ghost'}" data-a="no" aria-pressed="${!!no}" ${closed?'disabled':''}>Non partecipo</button></div>`;
  if(gara&&si)mine+=`<label for="pw">Peso previsto per la gara (kg)</label><div class="fr"><input id="pw" type="text" inputmode="decimal" autocomplete="off" value="${esc(my.peso||'')}" ${closed?'disabled':''}><button class="btn sm" data-a="pw" ${closed?'disabled':''}>Salva peso</button></div>${my.peso?'':'<div class="err">Manca il peso previsto.</div>'}`;
  if(si&&(ev.accompEv||ev.hotel)){
    const ph=ev.hotel,hc=hotelChiuso(ev),ae=!!ev.accompEv,ah=!!ev.accompHotel;
    mine+=`<h3>${ae||ah?'Persone':'Hotel'}</h3><div class="mu" style="margin-bottom:4px">${ae||ah?'Quante persone vengono, te compreso (es. atleta + un genitore = 2).':'Indica se dormi in hotel.'}</div><div class="two">${ae?`<div><label for="pe">Persone all’evento</label><input id="pe" type="number" min="1" max="20" inputmode="numeric" value="${pE(ev,my)}" ${closed?'disabled':''}></div>`:''}${ph?(ah?`<div><label for="ph">Persone in hotel (0 = nessuna)</label><input id="ph" type="number" min="0" max="20" inputmode="numeric" value="${pH(ev,my)}" ${hc?'disabled':''}></div>`:`<div><label for="ph">Dormi in hotel?</label><select id="ph" ${hc?'disabled':''}><option value="0"${pH(ev,my)?'':' selected'}>No</option><option value="1"${pH(ev,my)?' selected':''}>Sì</option></select></div>`):''}</div>${ph&&hc&&!closed?'<div class="mu">Registrazione hotel chiusa: non si può più cambiare.</div>':''}<div class="acts" style="margin-top:6px"><button class="btn sm" data-a="pe" ${closed?'disabled':''}>Salva</button></div>`}
  const brk=dv.tot>0&&(ev.quotaPP||ev.hotelPP||dv.h>0)?`<div class="mu" style="margin:2px 0 6px">${[dv.e>0?'Evento: '+money(dv.e):'',dv.h>0?'Hotel: '+money(dv.h):''].filter(Boolean).join(' + ')}</div>`:'';
  const mieiCp=cpMiei().filter(c=>c.evento===ev.id&&couponOk(c).ok&&!couponEsaurito(c,c.usi)),
    asgCp=mieiCp.length?`<div class="mu" style="margin:6px 0 4px"><b>🎟 Coupon per te</b></div>${mieiCp.map(c=>`<div class="fr"><span><b style="font-family:ui-monospace,Menlo,Consolas,monospace">${esc(c.codice)}</b> · ${esc(couponTxt(c))}${c.scadenzaMs?' · fino al '+esc(new Date(c.scadenzaMs).toLocaleDateString('it-IT')):''}</span><button class="btn sm" data-a="cpa" data-c="${esc(c.codice)}" ${closed?'disabled':''}>Applica</button></div>`).join('')}`:'';
  /* all'apertura dell'evento: se ha un coupon assegnato (e non l'ha ancora applicato) lo vede subito, anche prima di scegliere «Partecipo» */
  const cpbox=!(si&&dv.lordo>0)?'':my.coupon?`<div class="mu" style="margin:2px 0 6px">Coupon <b>${esc(my.coupon)}</b> applicato: ${esc(couponTxt({tipo:my.cpTipo,valore:my.cpValore}))}${dv.sconto>0?' (− '+esc(money(dv.sconto))+')':''}${dv.tot<=0?' · nulla da pagare':''}</div>`:`${asgCp}<label for="cpi">${mieiCp.length?'Oppure scrivi un altro codice':'Hai un coupon?'} (facoltativo)</label><div class="fr"><input id="cpi" type="text" maxlength="24" autocomplete="off" autocapitalize="characters" spellcheck="false" ${closed?'disabled':''}><button class="btn ghost sm" data-a="cpa" ${closed?'disabled':''}>Applica</button></div><div class="mu" id="cpmsg" role="status" style="margin-bottom:4px"></div>`;
  if(si)mine+=`<h3>Pagamento${dv.tot>0?' · '+esc(money(dv.tot)):dv.lordo>0?' · nulla da pagare':''}<button class="btn ghost sm" data-a="pay">Come pagare</button></h3>${brk}${cpbox}
    ${mf.length?mf.map(f=>`<div class="fr"><button class="btn ghost sm" data-a="ob" data-i="${esc(f.id)}" data-s="${esc(my.id)}">${esc(f.nome)}</button>${condivisaCon(my,f,iscr).length?'<span class="chip" title="Lo stesso bonifico vale per più eventi">🔗 anche in altri eventi</span>':''}${my.pagatoOk?'<span class="chip ok">verificato</span>':`<button class="btn ghost sm" data-a="bla" data-i="${esc(f.id)}" title="Questo bonifico vale anche per altri eventi" aria-label="Collega questo bonifico ad altri eventi">🔗</button><button class="xb" data-a="rmf" data-i="${esc(f.id)}" aria-label="Togli questa copia">✕</button>`}</div>`).join(''):'<div class="mu">Nessuna copia del bonifico caricata.</div>'}
    <label for="bf">Carica la copia del bonifico${dv.lordo>0&&dv.tot<=0?' (facoltativa: nulla da pagare)':''} (immagine o PDF, max 20 MB)</label><input id="bf" type="file" accept="image/*,application/pdf"><div class="mu" id="upm" style="margin-top:4px">${esc(upMsg)}</div>`;
  /* resoconto per l'admin */
  let rep='';
  if(adm){
    const all=iscOf(ev.id).sort((a,b)=>(a.nome||'').localeCompare(b.nome||'','it')),yes=all.filter(r=>r.partecipa==='si'),nos=all.filter(r=>r.partecipa==='no'),sen=senzaRisposta(ev);
    const paid=yes.filter(r=>bonificiOf(r).length).length,ok=yes.filter(r=>r.pagatoOk).length,tp=yes.reduce((t,r)=>t+pE(ev,r),0),th=yes.reduce((t,r)=>t+pH(ev,r),0),att=money(yes.reduce((t,r)=>t+dovuto(ev,r).tot,0));
    const rigaI=(r,k)=>{
      const bs=bonificiOf(r),d0=dovuto(ev,r),oggi=ricEv.has(ev.id+'_'+r.uid);
      const ch=`${gara?(r.peso?`<span class="chip">${esc(r.peso)} kg</span>`:'<span class="chip bad">peso mancante</span>'):''}${pE(ev,r)>1?`<span class="chip">👥 ${pE(ev,r)} all’evento</span>`:''}${pH(ev,r)>0?`<span class="chip">🏨 ${pH(ev,r)} hotel</span>`:''}${hasQ?`<span class="chip ${d0.tot>0?'warn':'ok'}">${d0.tot>0?esc(money(d0.tot)):'nulla da pagare'}</span>`:''}${r.coupon?`<span class="chip ok">coupon ${esc(r.coupon)}</span><button class="xb" data-a="rcp" data-i="${esc(r.id)}" aria-label="Togli il coupon">✕</button>`:(hasQ&&d0.lordo>0?`<button class="btn ghost sm" data-a="acp" data-i="${esc(r.id)}">🎟 Aggiungi coupon</button>`:'')}`;
      const bon=bs.map((f,j)=>{const cw=condivisaCon(r,f,iscr);return `<span style="display:inline-flex;gap:4px;align-items:center;flex-wrap:wrap"><button class="btn ghost sm" data-a="ob" data-i="${esc(f.id)}" data-s="${esc(r.id)}">Bonifico${bs.length>1?' '+(j+1):''}</button>${cw.length?`<span class="chip" title="Collegato anche a: ${esc(cw.map(x=>evNome(x.evento)).join(', '))}">🔗 condiviso con ${esc(cw.map(x=>evNome(x.evento)).join(', '))}</span>`:''}<button class="btn ghost sm" data-a="bl" data-i="${esc(f.id)}" data-s="${esc(r.id)}" title="Collega questo bonifico ad altri eventi" aria-label="Collega questo bonifico ad altri eventi">🔗</button><button class="xb" data-a="bx" data-i="${esc(f.id)}" data-s="${esc(r.id)}" aria-label="Togli questa copia del bonifico" style="min-height:34px;min-width:34px">✕</button></span>`}).join('');
      const add=`<button class="btn ghost sm" data-a="abn" data-i="${esc(r.id)}" title="Carica tu la copia del bonifico per conto dell’atleta">📎 Aggiungi bonifico</button>`;
      const rc=rcv&&rcv.di(r.id);
      const ric=bs.length?(rc?`<span class="chip ok">🧾 ricevuta n. ${esc(rc.num)}</span><button class="btn ghost sm" data-a="rcb" data-i="${esc(r.id)}">Copia blu</button>`:`<button class="btn sm" data-a="rce" data-i="${esc(r.id)}" title="Emetti la ricevuta numerata (copia verde ASD + copia blu)">🧾 Emetti ricevuta</button>`):(oggi?'<span class="chip ok">ricevuta caricata</span>':'');
      const az=!hasQ?'':k==='verif'?bon+add+ric+`<button class="btn sm" data-a="vf" data-i="${esc(r.id)}">✔ Verifica pagamento</button>`
        :k==='manca'?add+`<button class="btn ghost sm" data-a="vf" data-i="${esc(r.id)}" title="Per un pagamento arrivato in altro modo (contanti…)">Segna come pagato</button>`
        :bon+add+(r.pagatoOk?`<span class="chip ok">✔ verificato</span><button class="btn ghost sm" data-a="vf" data-i="${esc(r.id)}">Annulla verifica</button>`:`<button class="btn sm" data-a="vf" data-i="${esc(r.id)}" title="Nulla da pagare (coupon o quota zero): conferma di averlo controllato">✔ Verifica</button>`)+ric;
      return `<div class="ir"><div class="l1"><b>${esc(r.nome||'—')}</b></div><div class="l2">${ch}</div>${az?`<div class="l2">${az}</div>`:''}</div>`};
    const ok2=r=>r.pagatoOk||dovuto(ev,r).tot<=0;
    const daV=hasQ?yes.filter(r=>!ok2(r)&&bonificiOf(r).length):[],manca=hasQ?yes.filter(r=>!ok2(r)&&!bonificiOf(r).length):[],aPosto=hasQ?yes.filter(ok2):[];
    const aperta=(k,def)=>secAperte.has(ev.id+k)?secAperte.get(ev.id+k):def;
    const sez=(k,titolo,lista,sub,def,cl,corpo)=>lista.length?`<details class="sez" data-k="${k}" ${aperta(k,def)?'open':''}><summary><span class="t">${titolo}</span><span class="chip ${cl||''}">${lista.length}</span></summary>${sub?`<div class="sub">${sub}</div>`:''}<div class="corpo">${corpo||lista.map(r=>rigaI(r,k)).join('')}</div></details>`:'';
    const tile=(n,l,hot)=>`<div${hot?' class="hot"':''}><b>${n}</b><small>${l}</small></div>`;
    rep=`<h3>Resoconto iscritti<button class="btn ghost sm" data-a="csv">Scarica CSV</button></h3>
      <div class="tiles">${tile(yes.length,'Partecipano')}${tile(tp,'Persone all’evento')}${ev.hotel?tile(th,'In hotel'):''}${tile(nos.length,'Non partecipano')}${users.length?tile(sen.length,'Senza risposta'):''}${hasQ?tile(ok+'/'+yes.length,'Pagamenti verificati',daV.length>0):''}${hasQ&&att?tile(esc(att),'Quota attesa'):''}</div>
      ${hasQ?sez('verif','Da verificare',daV,'Il bonifico è stato caricato: aprilo, controlla l’importo e premi «Verifica pagamento».',true,'warn')
        +sez('manca','In attesa del bonifico',manca,'Non hanno ancora caricato la copia del bonifico.',true,'bad')
        +sez('ok','Pagamenti a posto',aPosto,'Verificati o con nulla da pagare.',false,'ok')
        :sez('ok','Partecipano',yes,'',true,'ok')}
      ${yes.length?'':'<div class="mu">Nessun atleta ha ancora confermato la partecipazione.</div>'}
      ${sez('no','Non partecipano',nos,'',false,'',`<div class="mu" style="padding:2px 0 6px">${esc(nos.map(r=>r.nome||'—').join(', '))}</div>`)}
      ${users.length?sez('sen','Senza risposta',sen,'Non hanno ancora risposto all’invito.',false,'',`<div class="mu" style="padding:2px 0 6px">${esc(sen.map(u=>u.name||u.email).join(', '))}</div>`):''}`;
  }
  const exb=adm&&ev.esterni?`<h3>Iscrizioni per esterni<button class="btn ghost sm" data-a="ext">Elenco e conferme</button></h3>
    <div class="mu" style="margin:2px 0 6px">Link del modulo da inviare alle altre associazioni:</div>
    <div class="fr" style="gap:6px"><input type="text" readonly value="${esc(ext.linkEsterno(ev.id))}" onclick="this.select()" aria-label="Link del modulo per gli esterni" style="min-width:0;flex:1 1 auto"><button class="btn ghost sm" data-a="lnk">Copia</button>${navigator.share?'<button class="btn ghost sm" data-a="shr">Condividi</button>':''}</div>`:'';
  /* sottomenu della scheda evento: Info · Coupon (admin; atleta solo se ha coupon) · La mia partecipazione · Iscrizione interni · Iscrizione esterni · Totale iscritti · Check-in (admin; esterni e check-in solo se l'evento ha gli esterni) */
  const exR=detail.exRegs||[],exChk=detail.exChk||new Set(),exConf=r=>r.stato==='confermata';
  const mioCp=!!(my&&my.coupon),cpTab=adm||(hasQ&&(mieiCp.length>0||mioCp));
  const tabs=[['info','Info evento']].concat(cpTab?[['cp','Coupon']]:[],[['mia','La mia partecipazione']]).concat(adm?[['int','Iscrizione interni']]:[],adm&&ev.esterni?[['est','Iscrizione esterni']]:[],adm?[['tot','Totale iscritti']]:[],adm&&ev.esterni?[['chk','Check-in evento']]:[]);
  let tab=detail.tab;if(!tabs.some(t=>t[0]===tab))tab='info';
  detail.tabIds=tabs.map(t=>t[0]);detail.tab=tab;
  const tabsHtml=`<div class="dtabs" role="tablist" aria-label="Sezioni dell’evento">${tabs.map(t=>`<button type="button" role="tab" data-a="tab" data-t="${t[0]}" aria-selected="${t[0]===tab}" aria-pressed="${t[0]===tab}">${t[1]}</button>`).join('')}</div>`;
  const tl=(n,l,hot)=>`<div${hot?' class="hot"':''}><b>${n}</b><small>${l}</small></div>`;
  const payChip=r=>!hasQ?'':r.pagatoOk?'<span class="chip ok">✔ verificato</span>':dovuto(ev,r).tot<=0?'<span class="chip ok">nulla da pagare</span>':bonificiOf(r).length?'<span class="chip warn">da verificare</span>':'<span class="chip bad">in attesa del bonifico</span>';
  const cI=r=>`${gara&&r.peso?`<span class="chip">${esc(r.peso)} kg</span>`:''}${pE(ev,r)>1?`<span class="chip">👥 ${pE(ev,r)}</span>`:''}${pH(ev,r)>0?`<span class="chip">🏨 ${pH(ev,r)}</span>`:''}${payChip(r)}`;
  let corpo='';
  if(tab==='info')corpo=info;
  else if(tab==='mia')corpo=mine;
  else if(tab==='cp'){
    /* coupon: l'atleta vede quelli assegnati a lui (e quello già applicato); l'admin li crea e li gestisce */
    const cpL=c=>`<span><b style="font-family:ui-monospace,Menlo,Consolas,monospace">${esc(c.codice)}</b> · ${esc(couponTxt(c))}${c.scadenzaMs?' · fino al '+esc(new Date(c.scadenzaMs).toLocaleDateString('it-IT')):''}</span>`;
    let mio='';
    if(mioCp)mio=`<div class="mu" style="margin:2px 0 6px">Coupon <b>${esc(my.coupon)}</b> applicato: ${esc(couponTxt({tipo:my.cpTipo,valore:my.cpValore}))}${dv&&dv.sconto>0?' (− '+esc(money(dv.sconto))+')':''}${dv&&dv.tot<=0?' · nulla da pagare':''}</div>`;
    else if(hasQ&&mieiCp.length)mio=si&&!closed?asgCp:`${mieiCp.map(c=>`<div class="fr">${cpL(c)}</div>`).join('')}<div class="mu" style="margin:2px 0 6px">${closed?'Le iscrizioni sono chiuse.':'Lo applichi nella scheda «La mia partecipazione», nella sezione «Pagamento», dopo aver scelto «Partecipo».'}</div>`;
    else mio='<div class="mu">Nessun coupon disponibile per te.</div>';
    corpo=`<h3>${adm?'I tuoi coupon':'Coupon'}</h3>${mio}`+(adm?`<h3>Gestione coupon<button class="btn ghost sm" data-a="cpn">Gestisci coupon</button></h3><div class="mu" style="margin:2px 0 6px">Crea, modifica e assegna codici sconto o gratuità: gli atleti li applicano nella sezione «Pagamento»${ev.esterni?', gli esterni nel modulo di iscrizione':''}.</div>`:'')}
  else if(tab==='int')corpo=rep;
  else if(tab==='est')corpo=exb;
  else if(tab==='chk'){
    const pers=exR.filter(exConf).flatMap(r=>(r.persone||[]).filter(p=>p.codice)),ing=pers.filter(p=>exChk.has(p.codice)).length;
    corpo=`<h3>Check-in evento</h3><div class="mu" style="margin:2px 0 6px">Registra l’ingresso degli esterni confermati: scansiona il QR con la fotocamera, oppure scrivi il codice o cerca per nome.</div>
      <div class="tiles">${tl(ing,'Ingressi registrati')}${tl(pers.length,'Persone con codice')}${tl(Math.max(0,pers.length-ing),'Ancora da registrare',pers.length>ing)}</div>
      <div class="acts"><button class="btn" data-a="chk">Apri check-in con QR</button></div>`}
  else if(tab==='tot'){
    const intYes=iscOf(ev.id).filter(r=>r.partecipa==='si'&&!(my&&r.id===my.id)).sort((a,b)=>(a.nome||'').localeCompare(b.nome||'','it'));
    const io=`<div class="ir"><div class="l1"><b>${esc((my&&my.nome)||'Io')}</b><span class="chip ${si?'ok':no?'bad':''}">${si?'Partecipo':no?'Non partecipo':'Nessuna risposta'}</span></div>${si?`<div class="l2">${cI(my)}</div>`:''}</div>`;
    const pers=r=>(r.persone||[]).slice().sort((a,b)=>(nomeP(a)).localeCompare(nomeP(b),'it'));
    const exAll=exR.flatMap(r=>pers(r).map(p=>({p,r}))).sort((a,b)=>nomeP(a.p).localeCompare(nomeP(b.p),'it'));
    const exAs=exR.slice().sort((a,b)=>(a.assoc||'').localeCompare(b.assoc||'','it'));
    const exConfN=exR.filter(exConf).reduce((t,r)=>t+(r.persone||[]).length,0),exAttN=exAll.length-exConfN;
    const tot=(si?1:0)+intYes.length+exAll.length;
    corpo=`<h3>Totale iscritti</h3>
      <div class="tiles">${tl(tot,'Totale iscritti')}${tl((si?1:0)+intYes.length,'Interni (con te)')}${ev.esterni?tl(exAll.length,'Esterni'):''}${ev.esterni&&exAttN>0?tl(exAttN,'Esterni in attesa',true):''}</div>
      <div class="sep">Io</div>${io}
      <div class="sep">Interni (${intYes.length})</div>${intYes.length?intYes.map(r=>`<div class="ir"><div class="l1"><b>${esc(r.nome||'—')}</b></div><div class="l2">${cI(r)}</div></div>`).join(''):'<div class="mu">Nessun altro atleta interno ha confermato.</div>'}
      ${ev.esterni?`<div class="sep">Esterni · singoli (${exAll.length})</div>${exAll.length?exAll.map(({p,r})=>`<div class="ir"><div class="l1"><span><b>${esc(nomeP(p))}</b> <span class="mu">· ${esc(ruoloTxt(p.ruolo))} · ${esc(r.assoc||'')}</span></span><span class="chip ${exConf(r)?'ok':'warn'}">${exConf(r)?'Confermato':'In attesa'}</span></div></div>`).join(''):'<div class="mu">Nessuna iscrizione di esterni.</div>'}
      <div class="sep">Esterni · per associazione (${exAs.length})</div>${exAs.length?exAs.map(r=>{const pp=pers(r),na=pp.filter(p=>p.ruolo!=='tecnico').length,nt=pp.length-na;return `<div class="ir"><div class="l1"><b>${esc(r.assoc||'—')}</b><span class="chip ${exConf(r)?'ok':'warn'}">${exConf(r)?'Confermata':'In attesa'}</span></div><div class="l2"><span class="chip">${na} atleti</span><span class="chip">${nt} tecnici</span></div></div>`}).join(''):'<div class="mu">Nessuna associazione iscritta.</div>'}`:''}`}
  c.innerHTML=`<div style="display:flex;gap:10px;align-items:center"><button class="btn ghost sm" data-a="x" aria-label="Torna agli eventi">← Eventi</button><h2 style="margin:0;flex:1;min-width:0;overflow-wrap:anywhere">${esc(ev.nome)}</h2></div>
    <div class="chips" style="justify-content:flex-start;max-width:none;margin-top:6px"><span class="chip">${esc(catL(ev))}</span>${past?'<span class="chip">Concluso</span>':''}${ev.chiuso?`<span class="chip bad">Chiuso${ev.chiusoMotivo?': '+esc(ev.chiusoMotivo):''}</span>`:''}</div>
    ${tabsHtml}${corpo}
    <div class="dact">${adm?`<button class="btn ghost" data-a="del">Elimina</button><button class="btn ghost" data-a="edit">Modifica</button>${past?'':ev.chiuso?'<button class="btn ghost" data-a="apri">Riapri iscrizioni</button>':'<button class="btn ghost" data-a="chiudi">Chiudi iscrizioni</button>'}`:''}<button class="btn" data-a="x">Chiudi</button></div>`;
  c.querySelectorAll('details[data-k]').forEach(d=>d.ontoggle=()=>secAperte.set(ev.id+d.dataset.k,d.open));
  { /* la barra si ricrea a ogni ridisegno: rimette in vista il sottomenu attivo */
    const at=c.querySelector('.dtabs [aria-selected="true"]'),bar=at&&at.parentElement;if(bar)bar.scrollLeft=Math.max(0,at.offsetLeft-(bar.clientWidth-at.offsetWidth)/2)}
  const bf=c.querySelector('#bf');if(bf)bf.onchange=()=>{const f=bf.files[0];bf.value='';scegliBon(ev,f)}}

/* righe degli iscritti interni (partecipanti) per l'elenco archiviato quando si elimina l'evento */
const righeInterne=ev=>iscOf(ev.id).filter(r=>r.partecipa==='si').map(r=>{const d=dovuto(ev,r);return {r,nome:r.nome||'',peso:r.peso||'',persE:pE(ev,r),persH:pH(ev,r),e:d.e,h:d.h,tot:d.tot,verificato:!!r.pagatoOk,bonifici:bonificiOf(r)}});

function csv(ev){
  const rows=[['Nome','Partecipa','Peso previsto (kg)','Persone all’evento','Persone in hotel','Quota attesa (€)','Coupon','Bonifico caricato','Pagamento verificato']];
  iscOf(ev.id).sort((a,b)=>(a.nome||'').localeCompare(b.nome||'','it')).forEach(r=>rows.push([r.nome||'',r.partecipa==='si'?'Sì':r.partecipa==='no'?'No':'',r.peso||'',r.partecipa==='si'?pE(ev,r):'',r.partecipa==='si'?pH(ev,r):'',r.partecipa==='si'?dovuto(ev,r).tot.toFixed(2).replace('.',','):'',r.coupon||'',bonificiOf(r).length?'Sì':'No',r.pagatoOk?'Sì':'No']));
  senzaRisposta(ev).forEach(u=>rows.push([u.name||u.email||'','Senza risposta','','','','','','','']));
  const t='\ufeff'+rows.map(r=>r.map(x=>'"'+String(x).replace(/"/g,'""')+'"').join(';')).join('\r\n');
  saveBlob(new Blob([t],{type:'text/csv;charset=utf-8'}),'Iscritti - '+ev.nome.replace(/[\\/:*?"<>|]/g,' ')+'.csv')}

/* ---------- elenco ---------- */
/* Apertura diretta di un evento da un collegamento (eventi.html#ev=<id>): dalla barra timeline della home e da Calendario timeline */
let hashAperto='';
function apriDaHash(){
  const m=/[#&]ev=([^&]*)/.exec(location.hash||'');if(!m)return;
  let id;try{id=decodeURIComponent(m[1])}catch(e){return}
  if(hashAperto===id||!items.some(x=>x.id===id))return;
  hashAperto=id;openDetail(id)}
window.addEventListener('hashchange',()=>{hashAperto='';apriDaHash()});
function renderList(){
  const ls=$('#ls');if(!ls)return;
  const all=evs(),t=q.trim().toLowerCase(),adm=isAdmin();
  /* si mostrano solo le categorie che hanno eventi */
  const present=Object.keys(CATS).filter(k=>all.some(e=>e.cat===k));
  if(cat!=='all'&&!present.includes(cat))cat='all';
  const tabs=all.length?`<div class="tabs" role="group" aria-label="Categorie">${[['all','Tutti',all.length],...present.map(k=>[k,CATS[k],all.filter(e=>e.cat===k).length])].map(([k,l,n])=>`<button data-tab="${k}" aria-pressed="${cat===k}">${l} (${n})</button>`).join('')}</div>`:'';
  const hay=e=>[e.nome,catL(e),e.nota,fmtD(e.data),e.quota,e.chiusoMotivo].filter(Boolean).join(' ').toLowerCase();
  const list=all.filter(e=>(cat==='all'||e.cat===cat)&&(!t||hay(e).includes(t)));
  const up=list.filter(e=>!isPast(e)).sort((a,b)=>(a.data||'').localeCompare(b.data||'')),pa=list.filter(isPast).sort((a,b)=>(b.data||'').localeCompare(a.data||''));
  const row=e=>{
    const my=myIsc(e.id),n=iscOf(e.id).filter(r=>r.partecipa==='si').length;
    let st='';
    if(my&&my.partecipa==='si')st=`<span class="chip ok">Partecipo</span>`;
    else if(my&&my.partecipa==='no')st=`<span class="chip">Non partecipo</span>`;
    else if(!chiusa(e)&&!adm)st='<span class="chip warn">Da rispondere</span>';
    const dl=e.chiuso?`<span class="chip bad">Chiuso${e.chiusoMotivo?': '+esc(e.chiusoMotivo):''}</span>`:isPast(e)?'':dlChip('Iscrizione',e.scadReg)+(e.hotel?dlChip('Hotel',e.scadHotel):'');
    return `<button class="tr${isPast(e)?' past':''}${e.chiuso?' off':''}${urgente(e)?' alarm':''}" data-id="${esc(e.id)}" aria-label="Apri ${esc(e.nome)}"><div class="inf"><div><b>${esc(e.nome)}</b></div><div class="mu">${esc(catL(e))} · ${esc(fmtD(e.data))}${money(e.quota)?' · '+esc(money(e.quota)):''}</div></div><div class="chips">${st}${dl}${adm&&e.esterni?'<span class="chip">Link esterni</span>':''}${adm&&ristretto(e)?`<span class="chip">Solo ${e.dest.length} atlet${e.dest.length===1?'a':'i'}</span>`:''}${adm?`<span class="chip">${n} iscritt${n===1?'o':'i'}</span>`:''}</div></button>`};
  ls.innerHTML=selA()+tabs+(list.length?(up.map(row).join('')+(pa.length?`<div class="sep">Passati</div>`+pa.map(row).join(''):'')):`<div class="mu" style="padding:8px 0">${all.length?'Nessun risultato.':'Nessun evento in programma.'+(adm?' Crea il primo con “+ Nuovo evento”.':'')}</div>`);
  paintDetail();apriDaHash()}

/* elenco degli account, per sapere chi non ha ancora risposto (lo può leggere solo l'admin) */
async function loadUsers(){
  if(!isAdmin()||users.length)return;
  try{const s=await getDocs(collection(db,'users'));users=s.docs.map(d=>({id:d.id,...d.data()}));riparaNomi();renderList();renderDest();riallineaDest()}catch(e){console.error(e)}}

/* iscrizioni: admin e chi ha Lettura/Scrittura le leggono tutte; con «Solo dati utente» solo le proprie */
function listenIscr(){
  const base=fcol(db,'iscrizioni');
  unsubs.push(fon((isAdmin()||perm()==='r'||perm()==='w')?base:query(base,where('uid','==',uid)),s=>{iscr=s.docs.map(d=>({id:d.id,...d.data()}));riparaNomi();renderList()},e=>console.error('iscrizioni',e)));
  /* ricevute già caricate per questo evento (le scrive la sezione Ricevute con evId e ricUid): solo l'admin */
  if(isAdmin()){rcv=rcv||ricevuteEvento(db,{uid});rcv.start(()=>{if(detail)paintDetail()});unsubs.push(()=>rcv&&rcv.stop())}
  if(isAdmin())unsubs.push(fon(fcol(db,'sections','ricevute','items'),s=>{ricEv=new Set(s.docs.map(d=>d.data()).filter(d=>d.evId&&d.ricUid&&!d.archiviatoIl).map(d=>d.evId+'_'+d.ricUid));if(detail)paintDetail()},()=>{ricEv=new Set()}))}

document.addEventListener('change',e=>{const x=e.target.closest&&e.target.closest('[data-atlsel]');if(!x)return;impostaAttivo(x.value);att=ml.find(a=>a.id===x.value)||att;renderList()});
if(firebaseConfig.apiKey==='INSERISCI'){app.innerHTML=box('Firebase non ancora collegato','Compila firebase-config.js con i dati del progetto.')}
else{
  auth=getAuth(initializeApp(firebaseConfig));db=getFirestore(auth.app);col=collection(db,'sections',SEC,'items');
  onAuthStateChanged(auth,u=>{
    unsubs.forEach(f=>f());unsubs=[];started=false;
    if(!u){location.href='index.html';return}
    uid=u.uid;arch=archivio(db,SEC,uid);
    unsubs.push(onSnapshot(doc(db,'users',uid),sn=>{
      me=sn.exists()?{id:uid,...sn.data()}:null;
      if(!me||perm()==='n'){app.innerHTML=box('Nessun accesso','Non hai i permessi per questa sezione. Chiedi all’admin.');shellFor='';if(memo)memo.setAccess('n',false);return}
      if(!memo)memo=memoBar({db,sec:SEC,uid});memo.setAccess(perm()==='u'?'n':perm(),isAdmin());
      if(shellFor!==perm()+(isAdmin()?'a':''))shell();
      if(!started){
        started=true;
        if(perm()==='u'){
          /* «Solo dati utente»: solo gli eventi per tutti o con il proprio uid (le regole non lasciano leggere gli altri) */
          const A=new Map(),B=new Map(),base=fcol(db,'sections',SEC,'items'),mk=m=>s=>{m.clear();s.docs.forEach(d=>m.set(d.id,{id:d.id,...d.data()}));items=[...new Map([...A,...B]).values()];renderList()};
          unsubs.push(fon(query(base,where('destTutti','==',true)),mk(A),e=>console.error('eventi',e)));
          unsubs.push(fon(query(base,where('destUid','array-contains',uid)),mk(B),e=>console.error('eventi',e)))}
        else{
          unsubs.push(onSnapshot(col,s=>{items=s.docs.map(d=>({id:d.id,...d.data()}));migraDest();riallineaDest();syncPub();renderList()},()=>{}));
          if(isAdmin()){
            unsubs.push(seguiCorsi(onSnapshot,collection(db,'sections','corsi','items')));
            unsubs.push(onSnapshot(collection(db,'sections','atleti','items'),s=>{atl=s.docs.map(d=>({id:d.id,...d.data()})).filter(a=>!a.kind||a.kind==='atleta');renderDest()},()=>{}));
            unsubs.push(fon(fcol(db,'atletiMail'),s=>{mails={};s.docs.forEach(d=>mails[d.id]=d.data());mailsOk=true;renderDest();riallineaDest()},()=>{}))}}
        unsubs.push(onSnapshot(doc(db,'sections',SEC,'meta','pagamenti'),s=>{pay=s.exists()?(s.data().text||''):'';payOk=true;syncPub()},()=>{}));
        if(isAdmin())unsubs.push(ext.seguiPubblici(db));
        listenIscr();listenCoupon();
        if(!isAdmin())caricaAtleti(db,auth.currentUser&&auth.currentUser.email).then(l=>{ml=l;att=attivoDi(l);riparaNomi();renderList()})}
      loadUsers();renderList();
    },()=>{app.innerHTML=box('Errore di connessione','Impossibile leggere l’account. Riprova tra poco.')}));
  });
}
