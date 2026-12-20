/* Backup (solo admin): crea una copia di tutti i dati (e, se si vuole, dei file), la CIFRA con una password scelta al momento
   e la invia su Telegram al contatto indicato in DESTINATARIO. Se la password si perde il backup non si può aprire.
   Contenuto del backup (ZIP, poi cifrato): dati/<sezione>.json (registro), firestore/<raccolta>.json (account, atleti collegati, iscrizioni…),
   file/<sezione>/… (i file, già decifrati), LEGGIMI.txt. Non include le chiavi di cifratura, le password degli account né i bonifici caricati dagli atleti
   (blocchi delle iscrizioni). Una "Apri un backup" su questa pagina decifra il file e lo scarica come ZIP. */
import {initializeApp} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {getAuth,onAuthStateChanged,signOut} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {getDoc as getDocSdk} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import {getFirestore,doc,collection,getDocs,getDoc,setDoc,serverTimestamp,caricaDati,esportaRegistro,logEvento} from "./fsx.js";
import {firebaseConfig} from "./firebase-config.js";
import {archivio} from "./archivio.js";
import {tgClient,tgErrText,hasSession,tgConfigured,tgSendFile} from "./telegram.js";
import {saveBlob} from "./file-tools.js";
import {cifraPassword,decifraPassword,isBackup} from "./cifra.js";

/* A chi si manda il backup (nome utente Telegram, senza @). Cambialo qui se serve. */
const DESTINATARIO='LorisAntolini';
const PARTE_MAX=200*1024*1024;                 /* ogni parte resta sotto questa dimensione: la cifratura tiene in memoria il file e la sua copia */
const TOTALE_MAX=1.5*1024*1024*1024;        /* tetto dei file in tutto il backup (1,5 GB). Nessun limite per il singolo file: uno più grande di una parte va in una parte tutta sua */
const RACCOLTE=['users','app','atletiMail','atletiEmail','atletiDati','atletiModifiche','iscrizioni'];

const $=s=>document.querySelector(s),app=$('#app');
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const box=(t,m)=>`<div class="wrap"><div class="card login"><h1>ProFile Manager</h1><h2 style="margin-top:12px">${esc(t)}</h2><div class="mu">${esc(m)}</div><p style="margin-top:16px"><a href="index.html" class="mu">← Torna alla suite</a></p></div></div>`;
function tick(){const d=new Date();$('#clock').textContent=d.toLocaleDateString('it-IT',{weekday:'short',day:'numeric',month:'long',year:'numeric'})+' · '+d.toLocaleTimeString('it-IT',{hour:'2-digit',minute:'2-digit'})}
tick();setInterval(tick,15000);
const MB=b=>(b/1048576).toFixed(b<10485760?1:0)+' MB';
const pad=n=>String(n).padStart(2,'0');
const stamp=d=>d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate())+'_'+pad(d.getHours())+pad(d.getMinutes());
const safe=s=>String(s||'file').replace(/[\\/:*?"<>|\u0000-\u001f]+/g,'_').replace(/\s+/g,' ').trim().slice(0,90)||'file';

let zp=null;
const loadZip=()=>zp||(zp=new Promise((res,rej)=>{
  if(window.JSZip)return res(window.JSZip);
  const s=document.createElement('script');s.src='https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js';
  s.onload=()=>res(window.JSZip);s.onerror=()=>{zp=null;rej(new Error('Impossibile caricare lo strumento ZIP (serve la connessione)'))};document.head.append(s)}));

let auth,db,me=null,running=false,stop=false,logEl=null;
const log=t=>{if(!logEl)return;logEl.textContent+=(logEl.textContent?'\n':'')+t;logEl.scrollTop=logEl.scrollHeight};

function ui(){
  app.innerHTML=`<div class="top"><a class="btn ghost sm" href="index.html" style="text-decoration:none">← Suite</a><span style="flex:1"></span><span class="who">${esc(me.name||me.email||'')}</span><button class="btn ghost sm" id="out">Esci</button></div>
  <div class="wrap"><div class="hd"><span class="lgbox"><img src="logo-yanagi.png" alt="Yanagi Academy"></span><div><h2 style="margin:0">Backup</h2><span class="badge">Solo admin</span></div></div>
  <div class="card"><h2>Crea e invia un backup</h2>
    <div class="mu" id="ult">Ultimo backup: …</div>
    <p class="mu">Crea una copia di tutti i dati (e, se vuoi, dei file), la cifra con una password e la invia su Telegram a <b>@${esc(DESTINATARIO)}</b>.</p>
    <div class="pw"><div><label for="p1" style="margin-top:0">Password del backup</label><input id="p1" type="password" autocomplete="new-password"></div><div><label for="p2" style="margin-top:0">Ripeti la password</label><input id="p2" type="password" autocomplete="new-password"></div></div>
    <p class="mu" style="margin:6px 0 0"><b>Annotala in un posto sicuro:</b> non viene salvata da nessuna parte e senza di lei il backup non si può aprire. Minimo 8 caratteri.</p>
    <label class="ck" style="margin-top:12px"><input type="checkbox" id="cf" checked style="width:auto;min-height:0"> Includi anche i file</label>
    <div class="mu" id="stima"></div>
    <p class="err" id="er" role="alert"></p>
    <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn" id="go">Crea e invia il backup</button><button class="btn ghost" id="st" disabled>Interrompi</button></div>
    <div class="stt ok" id="stt" role="status" aria-live="polite" hidden></div>
    <button class="btn" id="rip" hidden style="margin-top:8px">Clicca qui per farlo continuare da dove si è fermato</button>
    <div class="lg" id="log" role="log" aria-live="polite" hidden></div></div>
  <div class="card" id="rsc" style="margin-top:12px" hidden></div>
  <style>.stt{padding:9px 11px;border-radius:8px;margin:12px 0 0;font-weight:600}.stt.ok{background:rgba(46,160,67,.14)}.stt.warn{background:rgba(224,160,0,.18)}.stt.bad{background:rgba(220,53,69,.16)}.stt .pl{display:flex;justify-content:space-between;font-weight:500;font-size:.9em;margin-top:6px}.stt .pb{height:6px;border-radius:4px;background:rgba(128,128,128,.28);overflow:hidden;margin-top:2px}.stt .pb i{display:block;height:100%;background:currentColor;opacity:.55;transition:width .4s}</style>
  <div class="card" style="margin-top:12px"><h2>Apri un backup</h2>
    <p class="mu">Scegli un file <code>.pfmb</code> scaricato da Telegram e inserisci la password: viene decifrato e scaricato come ZIP (apribile con il computer).</p>
    <label for="bf" style="margin-top:0">File del backup</label><input id="bf" type="file" accept=".pfmb">
    <label for="bp">Password</label><input id="bp" type="password" autocomplete="off">
    <p class="err" id="er2" role="alert"></p><button class="btn" id="ap">Decifra e scarica lo ZIP</button></div></div>`;
  $('#out').onclick=()=>signOut(auth).then(()=>location.href='index.html');
  $('#go').onclick=()=>crea(false);$('#rip').onclick=()=>{if(passo)passo.riprova()};mostraRipresa();$('#st').onclick=()=>{stop=true;log('Interruzione richiesta: finisco la parte in corso…')};$('#ap').onclick=apri;
  $('#cf').onchange=stima;
  getDoc(doc(db,'app','backup')).then(s=>{if(s.exists()){const d=s.data(),t=d.at&&d.at.toDate?d.at.toDate():null;
    $('#ult').textContent='Ultimo backup: '+(t?t.toLocaleDateString('it-IT')+' alle '+t.toLocaleTimeString('it-IT',{hour:'2-digit',minute:'2-digit'}):'data non disponibile')+(d.by?' · '+d.by:'')+(d.parti?' · '+d.parti+(d.parti===1?' parte':' parti'):'')+(d.conFile?' con i file':' solo dati')+'.'}
    else $('#ult').textContent='Nessun backup eseguito finora.'}).catch(()=>{$('#ult').textContent=''});
  stima()}
async function elencoFile(){
  await caricaDati();const reg=await esportaRegistro(),out=[];
  for(const sec in reg){if(sec==='cestino'||sec==='storico'||sec.startsWith('meta-'))continue;
    for(const id in reg[sec]){const st=reg[sec][id];if(st.kind==='file'&&(st.tg||st.chunks))out.push({sec,id,st})}}
  return {reg,files:out}}
async function stima(){
  const el=$('#stima');if(!el)return;
  if(!$('#cf').checked){el.textContent='Solo dati: pochi secondi.';return}
  if(!tgConfigured()||!hasSession()){el.textContent='';return}
  try{const {files}=await elencoFile(),b=files.reduce((s,f)=>s+(f.st.size||0),0);
    el.textContent=files.length+(files.length===1?' file':' file')+', circa '+MB(b)+(b>PARTE_MAX?' · verrà diviso in '+Math.ceil(Math.min(b,TOTALE_MAX)/PARTE_MAX)+' parti circa':'')+(b>TOTALE_MAX?' · limite 1,5 GB: i file oltre il tetto restano fuori (elenco in errori.txt)':'')+'.'}catch(e){el.textContent=''}}

/* ---------- stato dell'operazione: sta lavorando / sembra bloccato / da riprendere ---------- */
let passo=null,statoFin=null,G={fatto:0};
const tocca=()=>{if(passo)passo.t=Date.now()};          /* ogni segno di vita (avanzamento) azzera il conteggio del blocco */
const pc=v=>{if(passo){passo.pct=Math.max(0,Math.min(100,Math.round(v)));passo.t=Date.now()}};   /* % dell'azione in corso */
/* esegue un passo lungo; se si blocca, il pulsante «Clicca qui» lo interrompe e lo RIPROVA dallo stesso punto.
   peso = quanti punti (su 100) vale questo passo nell'avanzamento totale */
async function esegui(nome,fn,limMs,peso=0){
  for(;;){
    let rej;const ab=new Promise((_,r)=>{rej=r});
    passo={nome,t:Date.now(),lim:limMs||90000,peso,pct:null,riprova:()=>rej(new Error('RIPROVA'))};
    try{const r=await Promise.race([fn(),ab]);G.fatto=Math.min(100,G.fatto+peso);return r}
    catch(e){if(e&&e.message==='RIPROVA'){log('Riprovo da qui: '+nome+'…');continue}throw e}
    finally{passo=null}}}
const totPct=()=>Math.min(99,Math.round(G.fatto+(passo?passo.peso*(passo.pct||0)/100:0)));
const barra=(et,v)=>`<div class="pl"><span>${et}</span><b>${v==null?'in corso…':v+'%'}</b></div><div class="pb"><i style="width:${v==null?0:v}%"></i></div>`;
function aggiornaStato(){
  const el=$('#stt'),rb=$('#rip');if(!el||!rb)return;
  const put=(c,t,az,tot)=>{el.hidden=false;el.className='stt '+c;el.innerHTML='<div>'+t+'</div>'+(az===false?'':barra('Azione in corso',az))+(tot==null?'':barra('Avanzamento totale',tot))};
  if(statoFin){put(statoFin.c,esc(statoFin.t),false,statoFin.c==='ok'?100:totPct());rb.hidden=true;return}
  if(!running){el.hidden=true;rb.hidden=true;return}
  if(stop){put('warn','◼ Interruzione richiesta: finisco la parte in corso…',false,totPct());rb.hidden=true;return}
  if(!passo){put('ok','● Sta lavorando…',false,totPct());rb.hidden=true;return}
  const s=Math.round((Date.now()-passo.t)/1000),az=passo.pct;
  if(s*1000>passo.lim){put('bad','⚠ Sembra bloccato: «'+esc(passo.nome)+'» non dà segni di vita da '+s+' secondi.',az,totPct());rb.hidden=false}
  else{put('ok','● Sta lavorando: '+esc(passo.nome)+(s>=5?' (da '+s+' s)':''),az,totPct());rb.hidden=true}}
setInterval(aggiornaStato,1000);

/* avanzamento salvato nel browser dopo ogni parte inviata: se la pagina si chiude o si blocca, si riparte dalla parte successiva (serve la stessa password) */
const SALVA='pfmBackupInCorso';
const leggiSalvato=()=>{try{return JSON.parse(localStorage.getItem(SALVA)||'null')}catch(e){return null}};
const salva=S=>{try{localStorage.setItem(SALVA,JSON.stringify({nomeBase:S.nomeBase,t0:S.t0.getTime(),parti:S.parti,nFile:S.nFile,tot:S.tot,totFile:S.totFile,cf:S.cf,fatti:[...S.fatti],errori:S.errori,fuori:S.fuori}))}catch(e){}};
const scarta=()=>{try{localStorage.removeItem(SALVA)}catch(e){}};
function mostraRipresa(){
  const c=$('#rsc');if(!c)return;const sv=leggiSalvato();
  if(!sv||!sv.parti||running){c.hidden=true;return}
  c.hidden=false;
  c.innerHTML=`<h2>Backup rimasto a metà</h2><p class="mu">Sono già ${sv.parti===1?'state inviate 1 parte':'state inviate '+sv.parti+' parti'} (${sv.nFile} file${sv.cf?'':', solo dati'}). Scrivi <b>la stessa password</b> nei due campi qui sopra e continua da dove si era fermato: ripartono solo i file mancanti.</p><div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn" id="rs">Continua da dove si era fermato</button><button class="btn ghost" id="rsx">Scarta e ricomincia da capo</button></div>`;
  $('#rs').onclick=()=>crea(true);$('#rsx').onclick=()=>{if(confirm('Scartare il backup rimasto a metà? Le parti già inviate restano su Telegram ma non verranno completate.')){scarta();mostraRipresa()}}}

async function crea(riprendi){
  if(running)return;
  const sv=riprendi===true?leggiSalvato():null;
  if(riprendi===true&&!sv){mostraRipresa();return}
  const p1=$('#p1').value,p2=$('#p2').value,er=$('#er');
  if(p1.length<8){er.textContent='La password deve avere almeno 8 caratteri.';return}
  if(p1!==p2){er.textContent='Le due password non coincidono.';return}
  if(!tgConfigured()||!hasSession()){er.textContent='Telegram non è collegato: accedi dalla pagina Chat e riprova.';return}
  if(!sv&&leggiSalvato()&&!confirm('C’è un backup rimasto a metà. Se ne avvii uno nuovo, quello vecchio non potrà più essere continuato. Procedere?'))return;
  er.textContent='';running=true;stop=false;statoFin=null;G={fatto:0};logEl=$('#log');logEl.hidden=false;logEl.textContent='';
  $('#go').disabled=true;$('#st').disabled=false;const rsc=$('#rsc');if(rsc)rsc.hidden=true;
  const t0=sv?new Date(sv.t0):new Date(),cf=sv?sv.cf:$('#cf').checked;
  const S=sv?{nomeBase:sv.nomeBase,t0,parti:sv.parti,nFile:sv.nFile,tot:sv.tot,totFile:sv.totFile,cf,fatti:new Set(sv.fatti),errori:sv.errori||[],fuori:sv.fuori||0}
            :{nomeBase:'pfm-backup-'+stamp(t0),t0,parti:0,nFile:0,tot:0,totFile:0,cf,fatti:new Set(),errori:[],fuori:0};
  if(!sv)scarta();
  try{
    const J=await loadZip();
    log(sv?'Riprendo il backup: già inviate '+S.parti+(S.parti===1?' parte':' parti')+', '+S.nFile+' file.':'Lettura dei dati…');
    /* pesi dell'avanzamento totale (su 100): con i file contano le dimensioni (lettura 35%, ZIP 10%, cifratura 20%, invio 35% del 95% non di setup); senza file ogni fase ha un peso fisso */
    const SETUP=cf?5:20;
    const {reg,files}=await esegui('lettura dei dati',()=>elencoFile(),120000,SETUP*.4);
    const daFare=cf?files.filter(f=>!S.fatti.has(f.sec+'/'+f.id)):[];
    const dim=f=>f.st.size||1048576,B=daFare.reduce((t,f)=>t+dim(f),0),K=cf&&B>0;
    const wFile=f=>K?95*.35*dim(f)/B:0,wParte=(q,pb)=>K?95*q*pb/B:({zip:15,cif:25,inv:40})[q===.10?'zip':q===.20?'cif':'inv'];
    const {client,tg,dest}=await esegui('collegamento a Telegram',async()=>{const {client,tg}=await tgClient();return {client,tg,dest:await client.getEntity(DESTINATARIO)}},90000,SETUP*.2);
    log('Destinatario: @'+DESTINATARIO);
    let zip=new J(),bytes=0,inParte=[];
    const leggimi=`BACKUP PROFILE MANAGER — ${t0.toLocaleString('it-IT')}\nCreato da: ${me.name||me.email||''}\nContenuto: ${cf?'dati e file':'solo dati'}\n\ndati/<sezione>.json    registro di ogni sezione: {id elemento: campi}. Le date sono {"$ts": millisecondi dal 1970}.\nfirestore/<raccolta>.json   account, atleti collegati, iscrizioni… (senza chiavi di cifratura né password).\nfile/<sezione>/<id>_<nome>   i file, già decifrati. L'elenco di ogni parte è in indice-parteN.json.\nIl backup è diviso in più parti se i file sono tanti: servono tutte le parti.\nNon contiene le chiavi di cifratura, le password degli account né i bonifici caricati dagli atleti.\n`;
    const chiudi=async ultima=>{
      const n=S.parti+1;
      if(ultima&&S.errori.length)zip.file('errori.txt',S.errori.join('\n'));
      zip.file('indice-parte'+n+'.json',JSON.stringify(inParte,null,1));
      log('Parte '+n+': creazione dello ZIP…');
      const pb=bytes;
      const zb=await esegui('creazione dello ZIP, parte '+n,()=>zip.generateAsync({type:'blob',compression:'STORE'},m=>pc(m.percent)),240000,wParte(.10,pb));
      log('Parte '+n+': cifratura ('+MB(zb.size)+')…');
      const enc=await esegui('cifratura, parte '+n+' ('+MB(zb.size)+')',()=>cifraPassword(zb,p1,undefined,(i,t)=>pc(i/t*100)),300000,wParte(.20,pb));
      const nome=S.nomeBase+'-p'+n+'.pfmb';
      log('Parte '+n+': invio a Telegram…');
      await esegui('invio a Telegram, parte '+n,()=>tgSendFile(tg,client,dest,new File([enc],nome,{type:'application/octet-stream'}),p=>pc(Number(p)*100),'auto','Backup ProFile Manager '+t0.toLocaleDateString('it-IT')+' · parte '+n),120000,wParte(.35,pb));
      S.parti=n;S.tot+=enc.size;for(const x of inParte)S.fatti.add(x.sezione+'/'+x.id);salva(S);
      log('Parte '+n+' inviata.');
      zip=new J();bytes=0;inParte=[]};
    if(!sv){
      const dati={},fire={};
      for(const sec in reg)dati[sec]=reg[sec];
      for(const r of RACCOLTE){try{const sn=await esegui('lettura della raccolta '+r,()=>getDocs(collection(db,r)),60000,SETUP*.4/RACCOLTE.length);fire[r]=sn.docs.map(d=>({id:d.id,...JSON.parse(JSON.stringify(d.data()))}))}catch(e){log('  (raccolta '+r+' non letta: '+(e&&e.code||'errore')+')')}}
      zip.file('LEGGIMI.txt',leggimi);
      for(const s in dati)zip.file('dati/'+s+'.json',JSON.stringify(dati[s],null,1));
      for(const r in fire)zip.file('firestore/'+r+'.json',JSON.stringify(fire[r],null,1))}
    if(cf){
      log('File da includere: '+daFare.length+(sv?' (già fatti: '+(files.length-daFare.length)+')':''));
      for(const f of daFare){
        if(stop)break;
        const nome=f.st.title||f.id;
        if(S.totFile+(f.st.size||0)>TOTALE_MAX){S.fuori++;S.errori.push(f.sec+'/'+f.id+' '+nome+': non incluso, oltre il limite totale di 1,5 GB');log('  – '+nome+': oltre il limite di 1,5 GB, saltato');continue}
        try{
          const blob=await esegui('lettura del file «'+nome+'»',()=>archivio(db,f.sec,me.id).getBlob({...f.st,id:f.id},t=>{const m=/(\d+)\s*%/.exec(String(t));if(m)pc(+m[1])}),90000,wFile(f));
          if(S.totFile+blob.size>TOTALE_MAX){S.fuori++;S.errori.push(f.sec+'/'+f.id+' '+nome+': non incluso, oltre il limite totale di 1,5 GB');log('  – '+nome+': oltre il limite di 1,5 GB, saltato');continue}
          if(bytes>0&&bytes+blob.size>PARTE_MAX)await chiudi(false);
          zip.file('file/'+f.sec+'/'+f.id+'_'+safe(nome),blob);bytes+=blob.size;S.totFile+=blob.size;S.nFile++;
          inParte.push({sezione:f.sec,id:f.id,nome,dimensione:blob.size,percorso:'file/'+f.sec+'/'+f.id+'_'+safe(nome)});
          if(S.nFile%10===0)log('  … '+S.nFile+' file preparati')
        }catch(e){S.errori.push(f.sec+'/'+f.id+' '+nome+': '+tgErrText(e));log('  ✗ '+nome+': '+tgErrText(e))}}}
    await chiudi(true);
    await esegui('messaggio finale',()=>client.sendMessage(dest,{message:'Backup ProFile Manager del '+t0.toLocaleString('it-IT')+' completo: '+S.parti+(S.parti===1?' parte':' parti')+(cf?', '+S.nFile+' file':', solo dati')+(stop?' (INTERROTTO: incompleto)':'')+'. Servono tutte le parti e la password.',silent:true}),60000);
    if(!stop){await setDoc(doc(db,'app','backup'),{at:serverTimestamp(),by:me.name||me.email||'',parti:S.parti,conFile:cf,files:S.nFile,byte:S.tot});scarta()}
    logEvento('backup','','', 'Backup '+(stop?'interrotto':'completato'),S.parti+(S.parti===1?' parte':' parti')+(cf?', '+S.nFile+' file':', solo dati')+(S.errori.length?', '+S.errori.length+' file non inclusi':''));
    const fin=(stop?'Interrotto. ':'Finito. ')+S.parti+(S.parti===1?' parte inviata':' parti inviate')+' ('+MB(S.tot)+')'+(S.errori.length?' · '+S.errori.length+' file non inclusi (elenco in errori.txt)':'')+'.';
    G.fatto=100;log(fin);statoFin=stop?{c:'warn',t:'◼ '+fin+' Puoi riprendere dalla scheda «Backup rimasto a metà».'}:{c:'ok',t:'✓ '+fin};
    $('#p1').value=$('#p2').value=''
  }catch(e){console.error(e);log('Errore: '+(e&&e.message==='PASSWORD'?'password mancante':tgErrText(e)));
    statoFin={c:'bad',t:'✗ Si è fermato per un errore: '+(e&&e.message==='PASSWORD'?'password mancante':tgErrText(e))+(S.parti?'. Le prime '+S.parti+(S.parti===1?' parte è':' parti sono')+' già su Telegram: puoi continuare da dove si era fermato.':'.')};
    er.textContent='Backup non riuscito. Controlla che Telegram sia collegato e che @'+DESTINATARIO+' esista, poi riprova.'}
  running=false;passo=null;$('#go').disabled=false;$('#st').disabled=true;aggiornaStato();mostraRipresa()}

async function apri(){
  const f=$('#bf').files[0],pw=$('#bp').value,er=$('#er2');er.textContent='';
  if(!f){er.textContent='Scegli il file del backup.';return}
  if(!pw){er.textContent='Inserisci la password.';return}
  $('#ap').disabled=true;er.textContent='Decifratura in corso…';
  try{
    if(!await isBackup(f)){er.textContent='Questo file non è un backup di ProFile Manager.';$('#ap').disabled=false;return}
    const blob=await decifraPassword(f,pw,'application/zip');
    saveBlob(blob,f.name.replace(/\.pfmb$/i,'')+'.zip');er.textContent='Fatto: lo ZIP è stato scaricato.'
  }catch(e){er.textContent=e&&e.message==='PASSWORD'?'Password errata o file danneggiato.':'Impossibile aprire il backup.'}
  $('#ap').disabled=false}

if(firebaseConfig.apiKey==='INSERISCI'){app.innerHTML=box('Firebase non ancora collegato','Compila firebase-config.js con i dati del progetto.')}
else{
  auth=getAuth(initializeApp(firebaseConfig));db=getFirestore(auth.app);
  onAuthStateChanged(auth,async u=>{
    if(!u){location.href='index.html';return}
    try{const sn=await getDocSdk(doc(db,'users',u.uid));me=sn.exists()?{id:u.uid,...sn.data()}:null}catch(e){app.innerHTML=box('Errore','Impossibile leggere l’account.');return}
    if(!me||!me.admin){app.innerHTML=box('Solo admin','Il backup è riservato all’amministratore.');return}
    ui()})}
