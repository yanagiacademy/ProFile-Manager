/* Preparatore atletico: l'atleta richiede una scheda di allenamento personalizzata, allegando la ricevuta del pagamento;
   l'admin (o chi ha la scrittura) verifica il pagamento, accetta o rifiuta, carica il PDF della scheda e indica il periodo di utilizzo.

   Dove stanno i dati (solo Firebase, fuori da Telegram: l'atleta non ha la sessione Telegram, come ordiniInviati e richieste):
     app/preparatore                       {importo, istruzioni}  importo predefinito in € e istruzioni per il bonifico (le scrive l'admin)
     preparatoreAtletico/<id>              {atleta, nome, cognome, by, at, richiesta, importo, stato:'attesa'|'accettata'|'rifiutata', motivo,
                                            ricevuta:{nome,size,mime,chunks}, completa, scheda:{nome,size,mime,chunks,pre}, usoDal, usoAl}
     preparatoreAtletico/<id>/chunks/<pre><n>   contenuto dei file a blocchi (ricevuta: r0, r1…; scheda: s<ts>_0…), max 10 MB a file
     eventiCoupon (evento = 'preparatore-atletico')  coupon: gli stessi di Eventi (gratuito, % o €, scadenza, utilizzi massimi), gestiti con la stessa finestra
     Ricevute: «Emetti ricevuta» usa lo stesso modulo di Eventi (ricevute-evento.js): copia verde in Commercialista → Ricevute ASD, copia blu all'atleta
     in «Le mie ricevute», dentro la cartella fissa «Ricevute preparatore atletico» (ricCart 'preparatore') */
import {initializeApp} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {getAuth,onAuthStateChanged,signOut} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {getFirestore,doc,collection,onSnapshot,addDoc,setDoc,updateDoc,deleteDoc,deleteField,getDoc,getDocs,serverTimestamp,Bytes,query,where} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import {firebaseConfig} from "./firebase-config.js";
import {saveBlob,guessMime} from "./file-tools.js";
import {COLL_PAG,STATO_DA_RICHIESTA} from "./pagamenti-core.js";
import {couponOk,couponEsaurito,couponTxt,couponId,normCoupon} from "./eventi-esterni-core.js";

const $=s=>document.querySelector(s),app=$('#app');
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const box=(t,m)=>`<div class="wrap"><div class="card login"><h1>ProFile Manager</h1><h2 style="margin-top:12px">${esc(t)}</h2><div class="mu">${esc(m)}</div><p style="margin-top:16px"><a href="index.html" class="mu">← Torna alla suite</a></p></div></div>`;
function tick(){const d=new Date();$('#clock').textContent=d.toLocaleDateString('it-IT',{weekday:'short',day:'numeric',month:'long',year:'numeric'})+' · '+d.toLocaleTimeString('it-IT',{hour:'2-digit',minute:'2-digit'})}
tick();setInterval(tick,15000);

const COLL='preparatoreAtletico',CH=900000,MAX=10*1024*1024,SEC='preparatore-atletico';
/* «evento» fittizio: i coupon e le ricevute della scheda usano gli stessi moduli di Eventi; fissa = cartella fissa in Ricevute */
const PAEV={id:SEC,nome:'Preparatore atletico',fissa:'preparatore'};
let auth,db,uid=null,me=null,unsubs=[],started=false,tab='';
let tutte=[],miei=[],prezzo={importo:0,istruzioni:''},mio=null,mioState='',msg='',per='',testo='',fileRic=null,inInvio='',errForm='';
const aperti=new Set();
let cpCod='',cpApp=null,cpMsg='',rev=null,paMail={v:'',ok:false,err:''},pNome='',mieRic=[],mieRicOk=false,mieRicErr='',tutteRic=[],tutteRicOk=false,tutteRicErr='';const ricFatte=new Set();

/* ---------- permessi: admin = scrittura; chi ha lettura vede e basta; chi è atleta collegato richiede la propria scheda ---------- */
const perm=()=>me?(me.admin?'w':((me.perms||{})[SEC]||'n')):'n';
const gest=()=>perm()==='r'||perm()==='w',scrive=()=>perm()==='w';
/* «Solo dati utente» senza atleta collegato: può comunque richiedere la scheda, scrivendo il nome a mano (come in Ordini) */
const soloU=()=>perm()==='u';
const puoRichiedere=()=>!!mio||soloU();

/* ---------- utilità ---------- */
const ms=t=>t&&t.toMillis?t.toMillis():(typeof t==='number'?t:0);
const quando=m=>m?new Date(m).toLocaleDateString('it-IT',{day:'numeric',month:'short',year:'numeric'}):'';
const num=v=>{const n=parseFloat(String(v==null?'':v).replace(/\s/g,'').replace('€','').replace(',','.'));return isFinite(n)&&n>0?Math.round(n*100)/100:0};
const eur=n=>num(n)?'€ '+num(n).toFixed(2).replace('.',','):'da concordare';
const eurN=n=>'€ '+(Math.round((+n||0)*100)/100).toFixed(2).replace('.',',');
/* importo da pagare con il coupon: gratuito → 0; % o € di sconto sul listino */
const dovutoCp=(lordo,c)=>{if(!c)return lordo;const v=+c.valore||0,x=c.tipo==='gratis'?lordo:c.tipo==='perc'?lordo*Math.min(100,v)/100:c.tipo==='euro'?Math.min(lordo,v):0;return Math.round((lordo-x)*100)/100};
const nomeDi=o=>((o.cognome||'')+' '+(o.nome||'')).trim()||'Atleta';
const dim=b=>b>=1048576?(b/1048576).toFixed(1).replace('.',',')+' MB':Math.max(1,Math.round(b/1024))+' KB';
const pad=n=>String(n).padStart(2,'0');
const isoDi=d=>d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate());
const oggi=()=>isoDi(new Date());
const fmtD=s=>{if(!/^\d{4}-\d{2}-\d{2}$/.test(String(s||'')))return '';const [y,m,g]=s.split('-').map(Number);return new Date(y,m-1,g).toLocaleDateString('it-IT',{day:'numeric',month:'long',year:'numeric'})};
/* fine utilizzo = inizio + durata − 1 giorno (4 settimane dal 1/12 → fino al 28/12) */
function fineDa(dal,n,u){if(!/^\d{4}-\d{2}-\d{2}$/.test(dal||'')||!(n>0))return '';const [y,m,g]=dal.split('-').map(Number),d=new Date(y,m-1,g);if(u==='m'){const dd=d.getDate();d.setMonth(d.getMonth()+n);if(d.getDate()!==dd)d.setDate(0)}else d.setDate(d.getDate()+n*7);d.setDate(d.getDate()-1);return isoDi(d)}
/* stato del periodo di utilizzo: [testo, classe chip] */
function uso(r){
  if(!r.usoDal||!r.usoAl)return null;
  const t=oggi();
  if(t<r.usoDal)return ['Inizia il '+fmtD(r.usoDal),''];
  if(t>r.usoAl)return ['Scaduta il '+fmtD(r.usoAl),'bad'];
  const [y,m,g]=r.usoAl.split('-').map(Number),gg=Math.round((new Date(y,m-1,g)-new Date(new Date().getFullYear(),new Date().getMonth(),new Date().getDate()))/864e5);
  return ['In uso · '+(gg===0?'scade oggi':gg===1?'ancora 1 giorno':'ancora '+gg+' giorni'),gg<=7?'warn':'ok']}
const PAGC=COLL_PAG;
const STATO={attesa:['In verifica','warn'],accettata:['Accettata','ok'],rifiutata:['Rifiutata','bad']};
const errTxt=x=>{const c=x&&x.code||'';return c==='permission-denied'?'Operazione non consentita (controlla i permessi o che le regole Firestore siano pubblicate).':c==='unavailable'?'Connessione assente: riprova tra poco.':(x&&x.message)||'Operazione non riuscita.'};

/* ---------- ponte Mail (Apps Script): avviso all'indirizzo scelto dall'admin a ogni richiesta ---------- */
async function ponte(a,p={}){
  let U='';try{U=(await import('./mail-config.js')).MAIL_URL}catch(e){}
  if(!U||U==='INSERISCI')throw new Error('La Mail non è ancora collegata: compila mail-config.js (vedi ponte-mail.gs).');
  const t=await auth.currentUser.getIdToken();
  const r=await fetch(U,{method:'POST',body:JSON.stringify({t,a,...p}),redirect:'follow'});
  let j;try{j=await r.json()}catch(e){throw new Error('Risposta non valida dal servizio Mail: aggiorna e ridistribuisci ponte-mail.gs.')}
  if(!j.ok)throw new Error(j.e||'Errore del servizio Mail');
  return j}
const avvisaMail=id=>ponte('pa-notifica',{id}).catch(e=>console.warn('Mail al preparatore:',e&&e.message));
async function caricaMailPA(){
  if(!me||!me.admin||paMail.ok)return;
  try{const j=await ponte('pa-email-leggi');paMail={v:j.email||'',ok:true,err:''}}catch(x){paMail={v:'',ok:false,err:x.message||'Non riesco a leggere l’indirizzo.'}}
  renderBg()}

/* ---------- file a blocchi ---------- */
async function caricaBlocchi(id,pre,file,say){
  const n=Math.max(1,Math.ceil(file.size/CH));
  for(let k=0;k<n;k++){
    const buf=new Uint8Array(await file.slice(k*CH,(k+1)*CH).arrayBuffer());
    await setDoc(doc(db,COLL,id,'chunks',pre+k),{i:k,data:Bytes.fromUint8Array(buf)});
    if(say)say(Math.round((k+1)/n*100))}
  return n}
async function eliminaBlocchi(id,pre,n){for(let k=0;k<n;k++)await deleteDoc(doc(db,COLL,id,'chunks',pre+k)).catch(()=>{})}
async function leggiFile(id,pre,meta){
  const parti=[];
  for(let k=0;k<(meta.chunks||0);k++){
    const s=await getDoc(doc(db,COLL,id,'chunks',pre+k));
    if(!s.exists())throw new Error('Il file non è completo: chiedi di ricaricarlo.');
    parti.push(s.data().data.toUint8Array())}
  return new Blob(parti,{type:guessMime(meta.nome,meta.mime)})}
async function scaricaFile(id,pre,meta){saveBlob(await leggiFile(id,pre,meta),meta.nome||'file')}
/* id con cui la ricevuta sta nella sezione Ricevute: l'atleta collegato; per un account «Solo dati utente» senza atleta un id dell'account (così compare comunque all'admin) */
const idAtl=r=>r.atleta||('pa-'+r.by);
async function eliminaRichiesta(r){
  await eliminaBlocchi(r.id,'r',(r.ricevuta||{}).chunks||0);
  if(r.scheda)await eliminaBlocchi(r.id,r.scheda.pre||'s',r.scheda.chunks||0);
  await deleteDoc(doc(db,PAGC,r.id)).catch(()=>{});
  await deleteDoc(doc(db,COLL,r.id))}

/* ---------- finestra di dialogo ---------- */
function modal(ttl,body,okLabel,onOk){
  const o=document.createElement('div');o.className='ov';o.style.zIndex=30;
  o.innerHTML=`<div class="card dlg big" role="dialog" aria-modal="true" aria-label="${esc(ttl)}"><h2 style="margin:0 0 4px">${esc(ttl)}</h2>${body}<p class="err" role="alert" data-er></p><div class="dact"><button class="btn ghost" data-x>Annulla</button><button class="btn" data-ok>${esc(okLabel)}</button></div></div>`;
  const er=o.querySelector('[data-er]'),kd=e=>{if(e.key==='Escape'){e.stopPropagation();close()}},close=()=>{o.remove();window.removeEventListener('keydown',kd,true)};
  window.addEventListener('keydown',kd,true);o.addEventListener('click',e=>{if(e.target===o)close()});
  o.querySelector('[data-x]').onclick=close;
  o.querySelector('[data-ok]').onclick=async()=>{const b=o.querySelector('[data-ok]');b.disabled=true;er.textContent='';
    try{if(await onOk(o,er)!==false)close()}catch(x){console.error(x);er.textContent=errTxt(x)}b.disabled=false};
  document.body.append(o);return o}

/* ---------- elenchi ---------- */
const richiesteComplete=()=>tutte.filter(r=>r.completa).sort((a,b)=>ms(b.at)-ms(a.at));
const perStato=s=>richiesteComplete().filter(r=>r.stato===s);
/* l'atleta ha allegato il pagamento (banca/posta) e l'ASD non ha ancora emesso la propria ricevuta (copia verde + copia blu) */
const daEmettere=r=>!!(r&&r.completa&&r.stato!=='rifiutata'&&num(r.importo)>0&&r.ricevuta&&!r.ricNum);
function emettiBox(r){
  if(!scrive()||r.stato==='rifiutata'||!(num(r.importo)>0))return '';
  const x=rev&&rev.pronte()?rev.di(r.id):null,n=x?x.num:r.ricNum;
  if(n)return `<div class=\"fbox\"><b>Ricevuta ASD n. ${esc(n)} emessa</b><div class=\"mu\">L’atleta la scarica da «Le mie ricevute».</div>${x?`<div class=\"fr\"><button class=\"btn ghost sm\" data-a=\"apriBlu\" data-id=\"${esc(r.id)}\">Copia blu</button><button class=\"btn ghost sm\" data-a=\"apriAsd\" data-id=\"${esc(r.id)}\">Copia ASD</button></div>`:''}</div>`;
  return `<div class=\"fbox\" ${daEmettere(r)?'data-da=\"1\"':''}><b>Ricevuta ASD da emettere</b><div class=\"mu\">${r.ricevuta?'L’atleta ha caricato il suo pagamento: emetti la ricevuta dell’ASD. ':''}Copia verde all’ASD (Commercialista → Ricevute ASD), copia blu all’atleta, che la scarica da «Le mie ricevute».</div>${rev&&rev.pronte()?`<div class=\"dact\"><button class=\"btn sm\" data-a=\"emetti\" data-id=\"${esc(r.id)}\">Emetti ricevuta</button></div>`:'<div class=\"mu\">'+(rev?'Per emettere serve l’accesso a Telegram: apri la <a href=\"chat.html\">Chat</a>, accedi e riapri questa pagina.':'Sto collegando il registro delle ricevute…')+'</div>'}</div>`}
const mieiOrd=()=>(gest()?tutte.filter(r=>r.by===uid):miei).slice().sort((a,b)=>ms(b.at)-ms(a.at));
const chi=()=>mio?mio.ids.map(id=>({id,n:nomeDi(mio.nomi[id]||{})})):[];
const acc=(id,titolo,extra,corpo)=>{const a=aperti.has(id);
  return `<div class="card" style="margin-bottom:10px"><button type="button" class="acch" data-a="tog" data-id="${esc(id)}" aria-expanded="${a}"><span class="acct">${titolo}</span>${extra||''}<span class="accp" aria-hidden="true">${a?'−':'+'}</span></button><div class="accb" ${a?'':'hidden'}>${corpo}</div></div>`};
const chipStato=r=>{const [l,c]=STATO[r.stato]||['',''];return `<span class="chip ${c}">${esc(l)}</span>`};
const chipUso=r=>{const u=uso(r);return u?`<span class="chip ${u[1]}">${esc(u[0])}</span>`:''};

/* ---------- lato atleta ---------- */
function nuovaHtml(){
  const W=chi(),sel=W.some(c=>c.id===per)?per:((W[0]||{}).id||''),lordo=num(prezzo.importo),due=cpApp?dovutoCp(lordo,cpApp):lordo,senzaRic=!!cpApp&&due<=0;
  return `${msg?`<div class="card" role="status" style="margin-bottom:12px"><b>${esc(msg)}</b></div>`:''}
    <div class="card"><h2 style="margin:0 0 4px">Richiedi la tua scheda personalizzata</h2>
      <div class="mu">Descrivi le tue esigenze, paga l’importo indicato e allega la ricevuta: il preparatore verifica il pagamento e ti carica la scheda in PDF.</div>
      <div class="fbox"><b>Importo della scheda: ${esc(eur(lordo))}</b>${prezzo.istruzioni?`<div class="mu" style="white-space:pre-wrap;margin-top:4px">${esc(prezzo.istruzioni)}</div>`:''}</div>
      ${cpApp?`<div class="fr"><span>Coupon <b>${esc(cpApp.codice)}</b> · ${esc(couponTxt(cpApp))}</span><button class="btn ghost sm" data-a="cpTogli">Togli</button></div>
        <div class="fbox"><b>Da pagare: ${esc(eurN(due))}</b>${due<=0?'<div class="mu">Nulla da pagare: la ricevuta non serve.</div>':''}</div>`
        :`<label for="cpc">Hai un coupon? (facoltativo)</label><div class="fr"><input id="cpc" type="text" maxlength="24" autocomplete="off" autocapitalize="characters" spellcheck="false" value="${esc(cpCod)}"><button class="btn ghost sm" data-a="cpApplica">Applica</button></div>`}
      ${cpMsg?`<div class="mu" role="status">${esc(cpMsg)}</div>`:''}
      ${!mio?`<label for="pnome">Nome e cognome di chi userà la scheda</label><input id="pnome" type="text" maxlength="80" autocomplete="name" value="${esc(pNome||(me&&me.name)||'')}">`:W.length>1?`<label for="per">Per chi è la scheda</label><select id="per">${W.map(c=>`<option value="${esc(c.id)}" ${c.id===sel?'selected':''}>${esc(c.n)}</option>`).join('')}</select>`:`<div class="mu">Scheda per <b>${esc((W[0]||{}).n||'')}</b></div>`}
      <label for="esig">Le tue esigenze</label><textarea id="esig" style="min-height:120px" placeholder="Obiettivo, sport e livello, giorni di allenamento a settimana, attrezzatura disponibile, infortuni o limitazioni…">${esc(testo)}</textarea>
      ${senzaRic?'':`<label for="ricf">Ricevuta del pagamento (PDF o foto, max 10 MB)</label><input id="ricf" type="file" accept="application/pdf,image/*">
      ${fileRic?`<div class="mu">File scelto: <b>${esc(fileRic.name)}</b> (${esc(dim(fileRic.size))})</div>`:''}`}
      ${errForm?`<p class="err" role="alert">${esc(errForm)}</p>`:''}
      <div class="dact"><button class="btn" data-a="invia" ${inInvio?'disabled':''}>${inInvio?esc(inInvio):'Invia la richiesta'}</button></div></div>`}
function schedaAtleta(r){
  const s=r.stato,u=chipUso(r);
  let corpo=`<div class="dl"><dl><dt>Atleta</dt><dd>${esc(nomeDi(r))}</dd><dt>Inviata il</dt><dd>${esc(quando(ms(r.at)))}</dd><dt>Importo</dt><dd>${esc(r.coupon?eurN(r.importo):eur(r.importo))}</dd>${r.coupon?`<dt>Coupon</dt><dd>${esc(r.coupon)} · ${esc(couponTxt({tipo:r.cpTipo,valore:r.cpValore}))}</dd>`:''}</dl></div>
    <div class="fbox"><div class="mu">Le tue esigenze</div><div style="white-space:pre-wrap">${esc(r.richiesta)}</div></div>`;
  if(s==='attesa')corpo+=`<div class="mu">Il preparatore sta verificando il pagamento. Riceverai qui la scheda appena è pronta.</div><div class="dact"><button class="btn ghost sm" data-a="annulla" data-id="${esc(r.id)}">Annulla la richiesta</button></div>`;
  else if(s==='rifiutata')corpo+=`<div class="fbox"><b>Richiesta rifiutata</b>${r.motivo?`<div style="white-space:pre-wrap">${esc(r.motivo)}</div>`:''}</div>`;
  else{
    corpo+=r.scheda?`<div class="fbox"><b>La tua scheda è pronta</b>${r.usoDal&&r.usoAl?`<div class="mu">Da usare dal ${esc(fmtD(r.usoDal))} al ${esc(fmtD(r.usoAl))}</div>`:''}<div class="dact"><button class="btn sm" data-a="scarica" data-id="${esc(r.id)}">Scarica la scheda (PDF)</button></div></div>`:'<div class="fbox"><b>Pagamento verificato</b><div class="mu">La scheda è in preparazione: comparirà qui.</div></div>'}
  return acc('m_'+r.id,`Scheda del ${esc(quando(ms(r.at)))} · ${esc(nomeDi(r))}`,`<span class="chips">${chipStato(r)}${s==='accettata'&&r.scheda?u:''}</span>`,corpo)}
function mieHtml(){
  const l=mieiOrd();
  return `${msg?`<div class="card" role="status" style="margin-bottom:12px"><b>${esc(msg)}</b></div>`:''}${l.length?l.map(schedaAtleta).join(''):'<div class="card emp"><b>Nessuna scheda richiesta</b><div class="mu">Vai su «Richiedi la scheda» per chiederne una.</div></div>'}`}

/* ---------- lato admin ---------- */
function formScheda(r){
  const dal=r.usoDal||oggi(),al=r.usoAl||'';
  return `<h3 class="gt" style="margin:10px 0 4px">Scheda e periodo di utilizzo</h3>
    ${r.scheda?`<div class="fbox"><b>${esc(r.scheda.nome)}</b> <span class="mu">${esc(dim(r.scheda.size))}</span><div class="fr"><button class="btn ghost sm" data-a="scaricaS" data-id="${esc(r.id)}">Apri / scarica il PDF</button></div></div>`:''}
    ${scrive()?`<label for="f_${esc(r.id)}">${r.scheda?'Sostituisci il PDF (facoltativo)':'PDF della scheda'}</label><input id="f_${esc(r.id)}" type="file" accept="application/pdf">
    <div class="two"><div><label for="dal_${esc(r.id)}">Utilizzo dal</label><input id="dal_${esc(r.id)}" type="date" value="${esc(dal)}"></div>
    <div><label for="al_${esc(r.id)}">Fino al</label><input id="al_${esc(r.id)}" type="date" value="${esc(al)}"></div></div>
    <div class="mu" style="margin-top:6px">Oppure indica la durata e la data di fine si calcola da sola:</div>
    <div class="fr"><input id="dn_${esc(r.id)}" type="number" min="1" max="60" inputmode="numeric" placeholder="Durata" style="max-width:110px"><select id="du_${esc(r.id)}" style="max-width:150px"><option value="s">settimane</option><option value="m">mesi</option></select></div>
    <div class="dact"><button class="btn sm" data-a="salvaS" data-id="${esc(r.id)}">${r.scheda?'Salva':'Carica la scheda'}</button></div>`:''}`}
function richiestaAdmin(r){
  const s=r.stato;
  let corpo=`<div class="dl"><dl><dt>Atleta</dt><dd>${esc(nomeDi(r))}</dd><dt>Inviata il</dt><dd>${esc(quando(ms(r.at)))}</dd></dl></div>
    <div class="fbox"><div class="mu">Esigenze dell’atleta</div><div style="white-space:pre-wrap">${esc(r.richiesta)}</div></div>
    ${r.coupon?`<div class="fbox"><b>Coupon ${esc(r.coupon)}</b> · ${esc(couponTxt({tipo:r.cpTipo,valore:r.cpValore}))}<div class="mu">Importo di listino ${esc(eur(r.lordo))} → da pagare ${esc(eurN(r.importo))}</div></div>`:''}
    <div class="fbox"><b>Ricevuta di pagamento</b>${r.ricevuta?` <span class="mu">${esc(r.ricevuta.nome)} · ${esc(dim(r.ricevuta.size))}</span><div class="fr"><button class="btn ghost sm" data-a="scaricaR" data-id="${esc(r.id)}">Apri / scarica la ricevuta</button><span class="chip ok">Anche in Commercialista → Pagamenti</span></div>`:(r.coupon&&!(num(r.importo)>0)?' <span class="mu">Non serve: il coupon azzera l’importo.</span>':' <span class="mu">Non allegata.</span>')}</div>
    ${scrive()?`<label for="imp_${esc(r.id)}">Importo della scheda (€)</label><div class="fr"><input id="imp_${esc(r.id)}" type="number" min="0" step="0.01" inputmode="decimal" value="${num(r.importo)||''}" style="max-width:150px"><button class="btn ghost sm" data-a="salvaImp" data-id="${esc(r.id)}">Salva importo</button></div>`:`<div class="mu">Importo: <b>${esc(eur(r.importo))}</b></div>`}`;
  corpo+=emettiBox(r);
  if(s==='attesa'&&scrive())corpo+=`<div class="dact"><button class="btn sm" data-a="accetta" data-id="${esc(r.id)}">✔ Pagamento verificato · Accetta</button><button class="btn ghost sm" data-a="rifiuta" data-id="${esc(r.id)}">Rifiuta</button></div>`;
  if(s==='rifiutata')corpo+=`<div class="fbox"><b>Rifiutata</b>${r.motivo?`<div style="white-space:pre-wrap">${esc(r.motivo)}</div>`:''}</div>${scrive()?`<div class="dact"><button class="btn ghost sm" data-a="riattesa" data-id="${esc(r.id)}">Rimetti in verifica</button></div>`:''}`;
  if(s==='accettata')corpo+=formScheda(r)+(scrive()?`<div class="dact"><button class="btn ghost sm" data-a="riattesa" data-id="${esc(r.id)}">Rimetti in verifica</button></div>`:'');
  if(scrive())corpo+=`<div class="dact"><button class="btn ghost sm" data-a="elimina" data-id="${esc(r.id)}">Elimina la richiesta</button></div>`;
  return acc('a_'+r.id,`${esc(nomeDi(r))} · ${esc(quando(ms(r.at)))}`,`<span class="chips">${chipStato(r)}${daEmettere(r)?'<span class="chip warn">Ricevuta da emettere</span>':''}${s==='accettata'?(r.scheda?'':'<span class="chip warn">PDF da caricare</span>')+chipUso(r):''}</span>`,corpo)}
function faseHtml(st){
  const l=perStato(st);
  const sp={attesa:'Richieste da verificare: controlla la ricevuta, poi «Accetta» oppure «Rifiuta».',accettata:'Pagamento verificato: carica il PDF della scheda e indica da quando a quando va usata.',rifiutata:'Richieste rifiutate.'}[st];
  const ord=st==='accettata'?l.slice().sort((a,b)=>(a.scheda?1:0)-(b.scheda?1:0)||String(a.usoAl||'9').localeCompare(String(b.usoAl||'9'))):l;
  return `<div class="mu" style="margin-bottom:8px">${esc(sp)}</div>${ord.length?ord.map(richiestaAdmin).join(''):'<div class="card emp"><b>Nessuna richiesta</b></div>'}`}
function prezzoHtml(){
  return `<div class="card"><h2 style="margin:0 0 4px">Importo e pagamento</h2><div class="mu">L’atleta vede questo importo quando richiede la scheda. Per una singola scheda puoi cambiarlo dalla sua richiesta.</div>
    <label for="pimp">Importo predefinito della scheda (€)</label><input id="pimp" type="number" min="0" step="0.01" inputmode="decimal" value="${num(prezzo.importo)||''}" style="max-width:160px">
    <label for="pist">Come pagare (IBAN, intestatario, causale)</label><textarea id="pist" style="min-height:90px">${esc(prezzo.istruzioni||'')}</textarea>
    ${scrive()?`<div class="dact"><button class="btn" data-a="salvaPrezzo">Salva</button></div>`:'<div class="mu">Hai la sola lettura: non puoi modificarlo.</div>'}</div>
    <div class="card" style="margin-top:12px"><h2 style="margin:0 0 4px">Mail per le richieste</h2><div class="mu">A ogni richiesta di scheda inviata da un atleta arriva una mail automatica a questo indirizzo, con i dati, le esigenze e la ricevuta in allegato. Parte dal Gmail dell’ASD.</div>
    ${me.admin?`<label for="pmail">Indirizzo e-mail</label><input id="pmail" type="email" inputmode="email" autocomplete="off" maxlength="120" value="${esc(paMail.v)}" placeholder="nome@esempio.it">
      ${paMail.err?`<p class="err" role="alert">${esc(paMail.err)}</p>`:''}
      <div class="dact"><button class="btn" data-a="salvaMail" ${paMail.ok?'':'disabled'}>Salva indirizzo</button></div><div class="mu">Lascia vuoto e salva per non ricevere più mail.</div>`
      :`<div class="mu" style="margin-top:6px">L’indirizzo lo imposta l’admin.</div>`}</div>`}

/* ---------- le ricevute dell'account (sections/ricevute con ricUid = suo uid): valgono anche per chi non ha un atleta collegato ---------- */
async function caricaMieRic(){
  try{
    const sn=await getDocs(query(collection(db,'sections','ricevute','items'),where('ricUid','==',uid)));
    mieRic=sn.docs.map(d=>({id:d.id,...d.data()})).filter(x=>x.paId&&!x.archiviatoIl).sort((a,b)=>(+b.ricTs||0)-(+a.ricTs||0));mieRicErr=''
  }catch(x){console.error(x);mieRic=[];mieRicErr=x&&x.code==='permission-denied'?'Non ho il permesso di leggere le ricevute: l’admin deve ripubblicare le regole di Firestore (file firestore.rules).':'Non riesco a leggere le ricevute. Controlla la connessione e riprova.'}
  mieRicOk=true;renderBg()}
/* chi ha scrittura su Preparatore atletico vede tutte le ricevute della cartella «Ricevute preparatore atletico»: senza pagamento non prepara la scheda */
async function caricaTutteRic(){
  if(!scrive())return;
  try{
    const sn=await getDocs(query(collection(db,'sections','ricevute','items'),where('ricCart','==','preparatore')));
    tutteRic=sn.docs.map(d=>({id:d.id,...d.data()})).filter(x=>x.kind!=='folder'&&!x.archiviatoIl).sort((a,b)=>(+b.ricTs||0)-(+a.ricTs||0));tutteRicErr=''
  }catch(x){console.error(x);tutteRic=[];tutteRicErr=x&&x.code==='permission-denied'?'Non ho il permesso di leggere le ricevute: l’admin deve ripubblicare le regole di Firestore (file firestore.rules).':'Non riesco a leggere le ricevute. Controlla la connessione e riprova.'}
  tutteRicOk=true;renderBg()}
async function apriFileRic(r,scarica){
  try{
    const sn=await getDocs(collection(db,'sections','ricevute','items',r.id,'chunks'));
    const parti=sn.docs.map(d=>({i:d.data().i,b:d.data().data.toUint8Array()})).sort((a,b)=>a.i-b.i).map(x=>x.b);
    if(!parti.length)throw new Error('EMPTY');
    const blob=new Blob(parti,{type:guessMime(r.title,r.mime)});
    if(scarica)saveBlob(blob,r.title||'ricevuta');
    else{const u=URL.createObjectURL(blob);window.open(u,'_blank');setTimeout(()=>URL.revokeObjectURL(u),6e4)}
  }catch(x){console.error(x);alert('Impossibile aprire il file. Controlla la connessione e riprova.')}}

/* ---------- coupon e ricevute ---------- */
function cpnHtml(){
  const us=richiesteComplete().filter(r=>r.coupon);
  return `<div class="card"><h2 style="margin:0 0 4px">Coupon</h2><div class="mu">Codici sconto o gratuità per la scheda: gratuito, sconto in % o in €, con scadenza e utilizzi massimi facoltativi (come in Eventi). L’atleta scrive il codice nel modulo di richiesta e l’importo si ricalcola da solo; con un coupon gratuito non serve la ricevuta.</div>
    ${scrive()?'<div class="dact"><button class="btn" data-a="cpGestisci">Gestisci coupon</button></div>':'<div class="mu" style="margin-top:8px">Hai la sola lettura: non puoi creare coupon.</div>'}</div>
    <div class="card" style="margin-top:12px"><h3 style="margin:0 0 6px">Richieste con un coupon</h3>${us.length?us.map(r=>`<div class="fr"><span><b>${esc(r.coupon)}</b> · ${esc(couponTxt({tipo:r.cpTipo,valore:r.cpValore}))}</span><span class="mu">${esc(nomeDi(r))} · ${esc(quando(ms(r.at)))}</span></div>`).join(''):'<div class="mu">Nessuna richiesta ha usato un coupon.</div>'}</div>`}
function ricAdminHtml(){
  const l=[...perStato('attesa'),...perStato('accettata')].filter(r=>num(r.importo)>0).sort((a,b)=>(daEmettere(b)?1:0)-(daEmettere(a)?1:0)||ms(b.at)-ms(a.at));
  const nota=!scrive()?'':!rev?'Sto collegando il registro delle ricevute…':!rev.pronte()?'Per emettere le ricevute serve l’accesso a Telegram (apri la <a href="chat.html">Chat</a>, accedi e riapri questa pagina) e il permesso di lettura su Commercialista e di scrittura su Ricevute: se li hai già, chiedi all’admin di abilitarli.':'';
  const elenco=!scrive()?'':`<h3 style="margin:16px 0 6px">Ricevute in archivio</h3><div class="mu" style="margin-bottom:8px">Le ricevute emesse dall’ASD, nella cartella «Ricevute preparatore atletico» di Ricevute. I file dei pagamenti degli atleti sono in Commercialista → Pagamenti: verifica il pagamento prima di preparare la scheda.</div>${tutteRicErr?`<div class="card" role="alert"><div class="mu">${esc(tutteRicErr)}</div></div>`:''}${tutteRic.length?tutteRic.map(x=>`<div class="card" style="margin-bottom:10px"><div class="fr"><b>${esc(((x.cognome||'')+' '+(x.nome||'')).trim()||'Atleta')}</b><span class="chips">${typeof x.importo==='number'?`<span class="chip ok">${esc(eurN(x.importo))}</span>`:''}</span></div><div class="mu">${esc([fmtD(x.ricData),x.causale,x.ricNum&&'n. '+x.ricNum].filter(Boolean).join(' · '))}</div>${x.chunks?`<div class="fr"><button class="btn sm" data-a="trD" data-id="${esc(x.id)}">Scarica</button><button class="btn ghost sm" data-a="trA" data-id="${esc(x.id)}">Apri</button></div>`:'<div class="mu" style="margin-top:6px">Il file non è disponibile online.</div>'}</div>`).join(''):`<div class="card emp"><div class="mu">${tutteRicOk?'Nessuna ricevuta ancora in archivio.':'Carico le ricevute…'}</div></div>`}<div class="dact"><button class="btn ghost sm" data-a="trAgg">Aggiorna</button></div>`;
  return `<div class="mu" style="margin-bottom:8px">Ricevute delle schede con pagamento (anche da verificare): la copia verde resta all’ASD (Commercialista → Ricevute ASD), la copia blu arriva all’atleta in «Le mie ricevute» e sta nella cartella «Ricevute preparatore atletico» della sezione Ricevute.</div>${nota?`<div class="card" role="status" style="margin-bottom:10px"><div class="mu">${nota}</div></div>`:''}
    ${l.length?l.map(r=>{const x=rev&&rev.pronte()?rev.di(r.id):null,n=x?x.num:r.ricNum;
      return `<div class="card" style="margin-bottom:10px"><div class="fr"><b>${esc(nomeDi(r))}</b><span class="chips">${n?`<span class="chip ok">Ricevuta n. ${esc(n)}</span>`:'<span class="chip warn">Da emettere</span>'}</span></div>
        <div class="mu">Scheda del ${esc(quando(ms(r.at)))} · ${esc(eurN(r.importo))}</div>
        <div class="dact">${x?`<button class="btn ghost sm" data-a="apriBlu" data-id="${esc(r.id)}">Copia blu</button><button class="btn ghost sm" data-a="apriAsd" data-id="${esc(r.id)}">Copia ASD</button>`:(!n&&scrive()&&rev&&rev.pronte()?`<button class="btn sm" data-a="emetti" data-id="${esc(r.id)}">Emetti ricevuta</button>`:'')}</div></div>`}).join(''):'<div class="card emp"><b>Nessuna scheda con un importo da ricevere</b></div>'}${elenco}`}
/* ---------- «I miei pagamenti» (atleta) e «Pagamenti» (gestione ASD) ---------- */
function pagAHtml(){
  const l=mieiOrd().filter(r=>r.completa&&r.ricevuta);
  return `<div class="card" style="margin-bottom:12px"><div class="mu">Qui trovi i file dei pagamenti (bonifico bancario o postale) che hai caricato con le tue richieste. Dopo la verifica l’ASD ti emette la sua ricevuta: la trovi nella scheda «Ricevuta» e in «Le mie ricevute».</div></div>`+
    (l.length?l.map(r=>`<div class="card" style="margin-bottom:10px"><div class="fr"><b>Pagamento del ${esc(quando(ms(r.at)))}</b><span class="chips">${chipStato(r)}${r.ricNum?`<span class="chip ok">Ricevuta n. ${esc(r.ricNum)}</span>`:''}</span></div><div class="mu">${esc(eurN(r.importo))} · ${esc(r.ricevuta.nome||'file')} (${esc(dim(r.ricevuta.size))})</div><div class="dact"><button class="btn sm" data-a="scaricaR" data-id="${esc(r.id)}">Scarica il file</button></div></div>`).join(''):'<div class="card emp"><b>Nessun pagamento caricato</b></div>')}
function ricAtletaHtml(){
  const l=mieiOrd().filter(r=>(r.stato==='accettata'||r.stato==='attesa')&&num(r.importo)>0);
  return `<div class="card" style="margin-bottom:12px"><div class="mu">Dopo aver caricato il tuo pagamento il preparatore emette la ricevuta dell’ASD: la trovi qui sotto e nella sezione «Le mie ricevute».</div><div class="dact"><a class="btn sm" href="ricevute.html" style="text-decoration:none">Apri «Le mie ricevute»</a></div></div>
    ${l.length?l.map(r=>{const mie=mieRic.filter(x=>x.paId===r.id&&x.ricNum);
      return `<div class="card" style="margin-bottom:10px"><div class="fr"><b>Scheda del ${esc(quando(ms(r.at)))} · ${esc(nomeDi(r))}</b><span class="chips">${r.ricNum?`<span class="chip ok">Ricevuta n. ${esc(r.ricNum)}</span>`:'<span class="chip warn">Non ancora emessa</span>'}</span></div><div class="mu">Importo pagato ${esc(eurN(r.importo))}${r.ricData?' · ricevuta del '+esc(fmtD(r.ricData)):''}</div>
        ${r.ricNum&&mieRicOk&&!mie.length&&!mieRicErr?'<div class="mu" style="margin-top:6px">La ricevuta è stata emessa ma il file non è ancora arrivato qui: chiedi al preparatore di riaprirla da «Ricevute» e riprova con «Aggiorna».</div>':''}</div>`}).join(''):'<div class="card emp"><b>Nessuna scheda accettata</b><div class="mu">Compaiono qui le schede accettate per cui hai pagato.</div></div>'}
    <h3 style="margin:16px 0 6px">I tuoi file di ricevuta</h3>
    ${mieRicErr?`<div class="card" role="alert"><div class="mu">${esc(mieRicErr)}</div></div>`:''}
    ${mieRic.filter(x=>!(x.ricPag===1||(x.paId&&!String(x.ricNum||'').trim()))).length?mieRic.filter(x=>!(x.ricPag===1||(x.paId&&!String(x.ricNum||'').trim()))).map(x=>`<div class="card" style="margin-bottom:10px"><div class="fr"><b>${esc(x.causale||'Ricevuta')}</b>${typeof x.importo==='number'?`<span class="chip ok">${esc(eurN(x.importo))}</span>`:''}</div><div class="mu">${esc([fmtD(x.ricData),x.ricNum&&'n. '+x.ricNum,x.metodo].filter(Boolean).join(' · '))}</div>
      ${x.chunks?`<div class="fr"><button class="btn sm" data-a="mrD" data-id="${esc(x.id)}">Scarica</button><button class="btn ghost sm" data-a="mrA" data-id="${esc(x.id)}">Apri</button></div>`:'<div class="mu" style="margin-top:6px">Il file non è disponibile online: chiedi di ricaricarlo.</div>'}</div>`).join(''):`<div class="card emp"><div class="mu">${mieRicOk?'Nessun file di ricevuta ancora disponibile.':'Carico le ricevute…'}</div></div>`}
    <div class="dact"><button class="btn ghost sm" data-a="mrAgg">Aggiorna</button></div>`}
/* il registro delle ricevute (Telegram) lo legge solo chi può scrivere; il numero emesso si copia sulla richiesta, così l'atleta lo vede */
async function iniziaRic(){
  if(rev||!scrive())return;
  try{
    const fx=await import('./fsx.js');fx.getFirestore(auth.app);
    const m=await import('./ricevute-evento.js');
    rev=m.ricevuteEvento(db,{uid});rev.start(()=>{sincRic();renderBg()});
    unsubs.push(()=>{if(rev){rev.stop();rev=null}});renderBg()
  }catch(x){console.warn('Ricevute:',x)}}
/* documento del registro pagamenti (vedi pagamenti-core.js) per una richiesta con file di pagamento */
const docPag=(r,nuovo)=>({fonte:'preparatore-atletico',fonteId:r.id,by:r.by,atleta:r.atleta||'',nome:r.nome||'',cognome:r.cognome||'',importo:num(r.importo),causale:'Scheda preparatore atletico',at:typeof r.at==='number'?r.at:(ms(r.at)||Date.now()),stato:nuovo?'da-verificare':(STATO_DA_RICHIESTA[r.stato]||'da-verificare'),ricNum:String(r.ricNum||''),file:{nome:r.ricevuta.nome||'file',size:r.ricevuta.size||0,mime:r.ricevuta.mime||'',chunks:r.ricevuta.chunks||0,coll:COLL,pre:'r'}});
let pagBusy=false;
/* chi gestisce tiene allineato il registro: crea i pagamenti mancanti (anche delle richieste vecchie), aggiorna stato, importo e n. ricevuta, toglie quelli delle richieste eliminate */
async function sincPag(){
  if(!scrive()||pagBusy)return;pagBusy=true;
  try{
    const sn=await getDocs(query(collection(db,PAGC),where('fonte','==','preparatore-atletico'))),reg=new Map(sn.docs.map(d=>[d.id,d.data()]));
    for(const r of tutte){
      if(!(r.completa&&r.ricevuta))continue;
      const x=reg.get(r.id),w=docPag(r);reg.delete(r.id);
      if(!x){await setDoc(doc(db,PAGC,r.id),w);continue}
      const dif={};for(const k of ['stato','importo','ricNum'])if(String(x[k]??'')!==String(w[k]))dif[k]=w[k];
      if(Object.keys(dif).length)await updateDoc(doc(db,PAGC,r.id),dif)}
    for(const id of reg.keys())if(!tutte.some(r=>r.id===id))await deleteDoc(doc(db,PAGC,id))
  }catch(e){console.warn('Registro pagamenti:',e&&e.message)}finally{pagBusy=false}}
function sincRic(){
  if(!rev||!rev.pronte()||!scrive())return;
  tutte.filter(r=>r.completa&&r.stato==='accettata').forEach(r=>{
    const x=rev.di(r.id);if(!x||String(r.ricNum||'')===String(x.num))return;
    const k=r.id+':'+x.num;if(ricFatte.has(k))return;ricFatte.add(k);
    updateDoc(doc(db,COLL,r.id),{ricNum:String(x.num),ricData:x.data||'',ricAt:Date.now()}).catch(e=>{ricFatte.delete(k);console.warn(e)})})}

/* ---------- azioni ---------- */
const trova=id=>tutte.find(r=>r.id===id)||miei.find(r=>r.id===id);
async function invia(){
  errForm='';
  const W=chi(),sel=mio?(W.some(c=>c.id===per)?per:(W[0]||{}).id):'',at=mio?(sel&&mio.nomi[sel]||{}):{nome:(pNome||(me&&me.name)||'').trim().slice(0,80),cognome:''};
  const lordo=num(prezzo.importo),due=cpApp?dovutoCp(lordo,cpApp):lordo,senzaRic=!!cpApp&&due<=0;
  if(mio&&!sel){errForm='Il tuo account non è collegato a un atleta.';return render()}
  if(!mio&&!at.nome){errForm='Scrivi il nome di chi userà la scheda.';return render()}
  if(!testo.trim()){errForm='Descrivi le tue esigenze.';return render()}
  if(!senzaRic&&!fileRic){errForm='Allega la ricevuta del pagamento.';return render()}
  if(fileRic&&!senzaRic&&fileRic.size>MAX){errForm='La ricevuta supera i 10 MB.';return render()}
  inInvio='Invio in corso…';render();
  let id='',nb=0;
  try{
    let cpDoc=null;
    if(cpApp){   /* il coupon si ricontrolla al momento dell'invio */
      const sn=await getDoc(doc(db,'eventiCoupon',cpApp.id));cpDoc=sn.exists()?sn.data():null;
      const v=couponOk(cpDoc);if(!v.ok)throw new Error(v.motivo);
      if(couponEsaurito(cpDoc,cpDoc.usi))throw new Error('Questo coupon è esaurito.')}
    const d={atleta:sel,nome:at.nome||'',cognome:at.cognome||'',by:uid,at:serverTimestamp(),richiesta:testo.trim().slice(0,3000),importo:due,lordo,stato:'attesa',completa:false};
    if(!senzaRic){nb=Math.max(1,Math.ceil(fileRic.size/CH));d.ricevuta={nome:fileRic.name,size:fileRic.size,mime:fileRic.type||'',chunks:nb}}
    if(cpDoc){d.coupon=cpDoc.codice;d.cpTipo=cpDoc.tipo;d.cpValore=+cpDoc.valore||0}
    const ref=await addDoc(collection(db,COLL),d);
    id=ref.id;
    if(cpDoc&&+cpDoc.max>0)await updateDoc(doc(db,'eventiCoupon',cpApp.id),{usi:(+cpDoc.usi||0)+1});
    if(!senzaRic)await caricaBlocchi(id,'r',fileRic,p=>{inInvio='Caricamento ricevuta '+p+'%';render()});
    await updateDoc(ref,{completa:true});
    if(!senzaRic)await setDoc(doc(db,PAGC,id),docPag({id,atleta:sel,nome:at.nome||'',cognome:at.cognome||'',by:uid,at:Date.now(),importo:due,ricevuta:d.ricevuta,stato:'attesa'},true)).catch(e=>console.warn('Registro pagamenti:',e&&e.message));   /* il file va anche in Commercialista → Pagamenti e in «I miei pagamenti» */
    avvisaMail(id);   /* mail automatica all'indirizzo impostato dall'admin (se c'è) */
    testo='';fileRic=null;cpApp=null;cpCod='';cpMsg='';msg='Richiesta inviata. Il preparatore verificherà il pagamento: troverai la scheda in «Le mie schede».';tab='mie'
  }catch(x){console.error(x);errForm='Invio non riuscito: '+errTxt(x);if(id){if(nb)await eliminaBlocchi(id,'r',nb);await deleteDoc(doc(db,COLL,id)).catch(()=>{})}}
  inInvio='';render()}
async function azione(a,b){
  const id=b.dataset.id,r=id&&trova(id);
  if(a==='invia')return invia();
  if(a==='cpTogli'){cpApp=null;cpMsg='';return}
  if(a==='mrAgg'){mieRicOk=false;await caricaMieRic();return false}
  if(a==='trAgg'){tutteRicOk=false;await caricaTutteRic();return false}
  if(a==='trD'||a==='trA'){const x=tutteRic.find(y=>y.id===b.dataset.id);if(x)await apriFileRic(x,a==='trD');return false}
  if(a==='mrD'||a==='mrA'){const x=mieRic.find(y=>y.id===b.dataset.id);if(x)await apriFileRic(x,a==='mrD');return false}
  if(a==='cpApplica'){
    const cod=normCoupon(cpCod);if(cod.length<3){cpMsg='Scrivi il codice del coupon.';return}
    const sn=await getDoc(doc(db,'eventiCoupon',couponId(PAEV.id,cod))),d=sn.exists()?sn.data():null,v=couponOk(d);
    if(!v.ok){cpMsg=v.motivo;return}
    if(couponEsaurito(d,d.usi)){cpMsg='Questo coupon è esaurito.';return}
    cpApp={id:sn.id,codice:d.codice,tipo:d.tipo,valore:+d.valore||0};cpMsg='';return}
  if(a==='salvaMail'){
    const v=$('#pmail').value.trim();
    if(v&&!/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(v)){msg='L’indirizzo non è valido.';return}
    const j=await ponte('pa-email-salva',{email:v});paMail={v:j.email||'',ok:true,err:''};
    msg=paMail.v?'Indirizzo salvato: le nuove richieste arriveranno a '+paMail.v+'.':'Indirizzo tolto: non partiranno più mail.';return}
  if(a==='cpGestisci'){const m=await import('./eventi-esterni.js');m.apriCoupon(db,PAEV,{uid,interni:()=>tutte.filter(r=>r.coupon)});return false}
  if(a==='annulla'){if(!r||!confirm('Annullare la richiesta? La ricevuta caricata verrà eliminata.'))return;await eliminaRichiesta(r);msg='Richiesta annullata.';return}
  if(a==='scarica'&&r){b.disabled=true;try{await scaricaFile(r.id,r.scheda.pre||'s',r.scheda)}finally{b.disabled=false}return}
  if(a==='scaricaS'&&r){b.disabled=true;try{await scaricaFile(r.id,r.scheda.pre||'s',r.scheda)}finally{b.disabled=false}return}
  if(a==='scaricaR'&&r){b.disabled=true;try{await scaricaFile(r.id,'r',r.ricevuta)}finally{b.disabled=false}return}
  if(a==='salvaPrezzo'){await setDoc(doc(db,'app','preparatore'),{importo:num($('#pimp').value),istruzioni:$('#pist').value.trim().slice(0,1000)});msg='Importo e istruzioni salvati.';return}
  if(!r)return;
  if(a==='salvaImp'){const v=num($('#imp_'+id).value);await updateDoc(doc(db,COLL,id),{importo:v});msg='Importo aggiornato: '+eur(v)+'.';return}
  if(a==='accetta'){
    await updateDoc(doc(db,COLL,id),{stato:'accettata',verificatoAt:Date.now(),verificatoDa:uid,motivo:deleteField()});aperti.add('a_'+id);tab='accettata';
    msg='Richiesta accettata: carica ora il PDF della scheda.';
    return}
  if(a==='rifiuta'){
    modal('Rifiuta la richiesta',`<label for="mot">Motivo (l’atleta lo leggerà)</label><textarea id="mot" placeholder="Es. Ricevuta non leggibile o importo non corretto"></textarea>`,'Rifiuta',async o=>{
      await updateDoc(doc(db,COLL,id),{stato:'rifiutata',motivo:o.querySelector('#mot').value.trim().slice(0,500),verificatoAt:Date.now(),verificatoDa:uid});msg='Richiesta rifiutata.';render()});
    return false}
  if(a==='riattesa'){await updateDoc(doc(db,COLL,id),{stato:'attesa'});msg='Richiesta rimessa in verifica.';tab='attesa';return}
  if(a==='elimina'){if(!confirm('Eliminare definitivamente la richiesta, la ricevuta e la scheda?'))return;await eliminaRichiesta(r);msg='Richiesta eliminata.';return}
  if(a==='salvaS')return salvaScheda(r,b);
  if(a==='emetti'){
    if(!rev)return alert('Il registro delle ricevute non è ancora pronto: riprova tra un momento.');
    rev.emetti({tipo:'int',rid:r.id,ev:PAEV,da:nomeDi(r),cent:Math.round(num(r.importo)*100),per:'Scheda preparatore atletico',email:'',atl:{id:idAtl(r),nome:r.nome||'',cognome:r.cognome||''},uid:r.by,evNome:PAEV.nome});
    return false}
  if(a==='apriBlu'||a==='apriAsd'){const x=rev&&rev.di(r.id);if(x)rev.apri(x,a==='apriBlu'?'blu':'verde');return false}}
async function salvaScheda(r,b){
  const f=$('#f_'+r.id).files[0],dal=$('#dal_'+r.id).value,al=$('#al_'+r.id).value;
  if(!dal||!al)return alert('Indica da quando a quando va usata la scheda (oppure la durata).');
  if(al<dal)return alert('La data di fine è precedente a quella di inizio.');
  if(!f&&!r.scheda)return alert('Scegli il PDF della scheda.');
  if(f){if(f.size>MAX)return alert('Il PDF supera i 10 MB.');if(!(f.type==='application/pdf'||/\.pdf$/i.test(f.name)))return alert('La scheda deve essere un file PDF.')}
  b.disabled=true;const t=b.textContent;
  try{
    let meta=r.scheda||null;const vecchia=r.scheda;
    if(f){const pre='s'+Date.now()+'_',n=await caricaBlocchi(r.id,pre,f,p=>{b.textContent='Caricamento '+p+'%'});meta={nome:f.name,size:f.size,mime:'application/pdf',chunks:n,pre}}
    await updateDoc(doc(db,COLL,r.id),{scheda:meta,usoDal:dal,usoAl:al,schedaAt:Date.now()});
    if(f&&vecchia)await eliminaBlocchi(r.id,vecchia.pre||'s',vecchia.chunks||0);
    msg='Scheda salvata: l’atleta la trova nelle sue schede.'
  }finally{b.disabled=false;b.textContent=t}}

/* ---------- caricamenti ---------- */
async function caricaMio(){
  const e=auth.currentUser&&auth.currentUser.email;if(!e)return false;
  try{
    const k=await getDoc(doc(db,'atletiEmail',e.toLowerCase()));if(!k.exists())return false;
    const d=k.data(),ids=(d.atleti&&d.atleti.length)?d.atleti:(d.atleta?[d.atleta]:[]);if(!ids.length)return false;
    const nomi={};
    for(const id of ids){try{const s=await getDoc(doc(db,'atletiDati',id));nomi[id]=s.exists()?{nome:s.data().nome||'',cognome:s.data().cognome||''}:{nome:'',cognome:''}}catch(x){nomi[id]={nome:'',cognome:''}}}
    mio={ids,nomi};if(!per||!ids.includes(per))per=ids[0];return true
  }catch(x){console.error(x);return false}}
/* richieste lasciate a metà (caricamento interrotto da più di un'ora): le ripulisce chi le ha create */
function ripulisci(l){l.filter(r=>!r.completa&&r.by===uid&&ms(r.at)&&Date.now()-ms(r.at)>36e5).forEach(r=>eliminaRichiesta(r).catch(()=>{}))}

/* ---------- disegno ---------- */
function tabs(){
  const M=[];
  if(gest())M.push(['attesa','Da verificare'],['accettata','Accettate'],['rifiutata','Rifiutate'],['ric','Ricevute'],['cpn','Coupon'],['prezzo','Importo e pagamento']);
  if(puoRichiedere())M.push(['nuova','Richiedi la scheda'],['mie','Le mie schede'],['pagA','I miei pagamenti'],['ricm','Ricevuta']);
  return M}
function render(){
  const M=tabs();
  if(!M.length){app.innerHTML=mioState==='load'?box('Un momento…','Sto controllando il tuo account.'):box('Nessun accesso','Questa sezione è per gli atleti collegati a un account e per chi la gestisce. Chiedi all’admin.');return}
  if(!M.some(x=>x[0]===tab))tab=M[0][0];
  const cnt={};if(gest()){cnt.attesa=perStato('attesa').length;cnt.accettata=perStato('accettata').filter(r=>!r.scheda).length;cnt.ric=tutte.filter(daEmettere).length}
  const corpo=tab==='nuova'?nuovaHtml():tab==='mie'?mieHtml():tab==='ricm'?ricAtletaHtml():tab==='pagA'?pagAHtml():tab==='ric'?ricAdminHtml():tab==='cpn'?cpnHtml():tab==='prezzo'?prezzoHtml():faseHtml(tab);
  const msgBox=(tab==='nuova'||tab==='mie'||tab==='ricm')?'':(msg?`<div class="card" role="status" style="margin-bottom:12px"><b>${esc(msg)}</b></div>`:'');
  app.innerHTML=`<div class="top"><a class="btn ghost sm" href="index.html" style="text-decoration:none">← Suite</a><span class="who">${esc(me.name||me.email||'')}</span><button class="btn ghost sm" id="out">Esci</button></div>
  <div class="wrap"><div class="hd"><span class="lgbox"><img src="logo-yanagi.png" alt="Yanagi Academy"></span><div class="grow"><h2 style="margin:0">Preparatore atletico</h2><span class="badge">${gest()?(scrive()?'Gestione: lettura e scrittura':'Gestione: sola lettura'):'Nuova scheda'}</span></div></div>
  ${M.length>1?`<div class="dtabs" role="tablist" aria-label="Preparatore atletico">${M.map(([k,l])=>`<button type="button" role="tab" aria-selected="${tab===k}" data-tab="${k}">${l}${cnt[k]?` <span class="n">${cnt[k]}</span>`:''}</button>`).join('')}</div>`:''}
  ${msgBox}${corpo}</div>`;
  const at=app.querySelector('.dtabs [aria-selected="true"]'),bar=at&&at.parentElement;if(bar)bar.scrollLeft=Math.max(0,at.offsetLeft-(bar.clientWidth-at.offsetWidth)/2);
  $('#out').onclick=()=>signOut(auth).then(()=>location.href='index.html')}
/* aggiornamenti in arrivo da Firebase: non ridisegna mentre si sta scrivendo in un campo */
function renderBg(){const e=document.activeElement;if(e&&app.contains(e)&&/^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName))return;render()}

if(firebaseConfig.apiKey==='INSERISCI'){app.innerHTML=box('Firebase non ancora collegato','Compila firebase-config.js con i dati del progetto.')}
else{
  auth=getAuth(initializeApp(firebaseConfig));db=getFirestore(auth.app);
  app.onclick=async e=>{
    const t=e.target.closest('[data-tab]');if(t){tab=t.dataset.tab;msg='';errForm='';render();if(tab==='prezzo')caricaMailPA();if(tab==='ricm')caricaMieRic();if(tab==='ric')caricaTutteRic();return}
    const tg=e.target.closest('[data-a="tog"]');
    if(tg){const id=tg.dataset.id,ap=!aperti.has(id);if(ap)aperti.add(id);else aperti.delete(id);tg.setAttribute('aria-expanded',ap);tg.querySelector('.accp').textContent=ap?'−':'+';tg.nextElementSibling.hidden=!ap;return}
    const b=e.target.closest('[data-a]');if(!b||b.disabled)return;
    try{const r=await azione(b.dataset.a,b);if(r!==false)render()}
    catch(x){console.error(x);alert('Operazione non riuscita: '+errTxt(x))}};
  app.oninput=e=>{
    const t=e.target;
    if(t.id==='esig')testo=t.value;
    else if(t.id==='cpc')cpCod=t.value;
    else if(t.id==='pnome')pNome=t.value;
    else if(/^(dn|du|dal)_/.test(t.id||'')){const id=t.id.slice(t.id.indexOf('_')+1),n=parseInt($('#dn_'+id).value,10),al=fineDa($('#dal_'+id).value,n,$('#du_'+id).value);if(al&&(t.id.startsWith('dn_')||t.id.startsWith('du_')||$('#dn_'+id).value))$('#al_'+id).value=al}};
  app.onchange=e=>{
    const t=e.target;
    if(t.id==='per')per=t.value;
    else if(t.id==='ricf'){fileRic=t.files[0]||null;errForm='';render()}};
  onAuthStateChanged(auth,u=>{
    unsubs.forEach(f=>f());unsubs=[];rev=null;started=false;mio=null;mioState='';tutte=[];miei=[];
    if(!u){location.href='index.html';return}
    uid=u.uid;
    unsubs.push(onSnapshot(doc(db,'users',uid),sn=>{
      me=sn.exists()?{id:uid,...sn.data()}:null;
      if(!me){app.innerHTML=box('Account non abilitato','Chiedi all’admin di abilitare il tuo account.');return}
      if(started){renderBg();return}
      started=true;
      unsubs.push(onSnapshot(doc(db,'app','preparatore'),s=>{prezzo=s.exists()?{importo:num(s.data().importo),istruzioni:s.data().istruzioni||''}:{importo:0,istruzioni:''};renderBg()},()=>{}));
      if(gest())unsubs.push(onSnapshot(collection(db,COLL),s=>{tutte=s.docs.map(d=>({id:d.id,...d.data()}));ripulisci(tutte);sincRic();sincPag();renderBg()},()=>{tutte=[];renderBg()}));
      iniziaRic();
      mioState='load';render();
      caricaMio().then(ok=>{
        mioState=ok?'ok':'no';
        if(puoRichiedere())caricaMieRic();
        if(scrive())caricaTutteRic();
        if(puoRichiedere()&&!gest()){tab='nuova';unsubs.push(onSnapshot(query(collection(db,COLL),where('by','==',uid)),s=>{miei=s.docs.map(d=>({id:d.id,...d.data()}));ripulisci(miei);renderBg()},()=>{miei=[];renderBg()}))}
        render()})},()=>{app.innerHTML=box('Errore di connessione','Impossibile leggere l’account. Riprova tra poco.')}))})}
