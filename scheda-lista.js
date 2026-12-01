/* Motore comune delle schede «a elenco» semplici: Materiale, Cassetta medica, Calendario timeline.
   Ogni scheda passa una configurazione (sec, titolo, campi, riga, filtro, render…) a avvia(C).
   Dati: sections/<sec>/items (kind = C.kind) su Firebase (fb:true, come Corsi). Permessi: Gestione account → <scheda> (Lettura per vedere, Scrittura per modificare).
   Regole Firestore: quelle generiche di sections/{sec}/items. */
import {initializeApp} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {getAuth,onAuthStateChanged,signOut} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {getFirestore,doc,collection,onSnapshot,setDoc,updateDoc,deleteDoc,serverTimestamp,logEvento} from "./fsx.js";
import {tgErrText} from "./telegram.js";
import {firebaseConfig} from "./firebase-config.js";

export const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const oggiISO=()=>new Date().toLocaleDateString('sv-SE');
export const fmtD=d=>{const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(d||'');return m?m[3]+'/'+m[2]+'/'+m[1]:(d||'')};
export const giorniA=d=>d?Math.round((new Date(d+'T00:00:00')-new Date(oggiISO()+'T00:00:00'))/864e5):null;
export const badge=(t,cls='')=>`<span class="bd ${cls}">${esc(t)}</span>`;

const CSS=`.hd{display:flex;gap:6px 12px;align-items:center;margin-bottom:12px;flex-wrap:wrap;min-width:0}
.lgbox{background:#1B2A4A;border-radius:10px;padding:6px 10px;display:inline-flex;flex:none}.lgbox img{height:52px;width:auto;display:block}
.lst{display:flex;flex-direction:column;gap:8px}.rw{display:flex;gap:6px;align-items:stretch;min-width:0}
.cr{display:block;flex:1;text-align:left;min-height:56px;padding:10px 12px;border:1px solid var(--ln);border-radius:10px;background:var(--sf,#fff);color:inherit;font:inherit;cursor:pointer;min-width:0}
.cr:hover{border-color:var(--ac2,var(--ac))}.cr b{display:block;overflow-wrap:anywhere}.cr .mu{display:block;overflow-wrap:anywhere}
.qb{display:flex;flex-direction:column;gap:4px}.qb button{min-width:44px;min-height:26px;flex:1;border:1px solid var(--ln);border-radius:8px;background:var(--sf,#fff);color:inherit;font:inherit;cursor:pointer}
.bd{display:inline-block;margin:4px 6px 0 0;padding:1px 8px;border-radius:999px;font-size:.78rem;border:1px solid var(--ln)}
.bd.w{background:#FFF3CD;color:#7a5b00;border-color:#e8d48a}.bd.r{background:#FDE2E1;color:#8a1f1a;border-color:#efb1ad}.bd.g{background:#E3F4E6;color:#1d5a2a;border-color:#a9d6b2}
.ch{display:flex;gap:6px;flex-wrap:wrap;margin:8px 0}.dl{margin:10px 0 0}.dl dt{font-size:.8rem;color:var(--mu);margin-top:10px}.dl dd{margin:2px 0 0;overflow-wrap:anywhere;white-space:pre-wrap}
.dlg textarea{min-height:90px}.sm2{display:flex;gap:8px;margin:8px 0}.sm2 input{flex:1;min-width:0}
.tl{border-left:2px solid var(--ln);margin:6px 0 6px 8px;padding-left:14px}.tl h3{margin:14px 0 6px;font-size:.95rem;text-transform:capitalize}
.tli{position:relative;display:block;width:100%;text-align:left;padding:8px 10px;margin:6px 0;border:1px solid var(--ln);border-radius:10px;background:var(--sf,#fff);color:inherit;font:inherit;cursor:pointer;min-width:0}
.tli::before{content:"";position:absolute;left:-23px;top:14px;width:12px;height:12px;border-radius:50%;background:var(--ac,#1B2A4A);border:2px solid var(--sf,#fff)}
.tli.pas{opacity:.6}.tli.pas::before{background:var(--mu,#888)}.tli b,.tli .mu{display:block;overflow-wrap:anywhere}
.tod{position:relative;margin:10px 0;padding:2px 0;font-weight:700;color:var(--ac,#1B2A4A)}.tod::before{content:"";position:absolute;left:-23px;top:6px;width:12px;height:12px;border-radius:50%;background:#C0392B;border:2px solid var(--sf,#fff)}
.sr{display:flex;gap:6px;margin:4px 0;align-items:center}.sr .sn{width:76px;flex:none}.sr .sd{flex:1;min-width:0}.sr button{flex:none;min-height:40px}.hint{font-size:.8rem;color:var(--mu);margin:2px 0}`;

export function avvia(C){
  const SEC=C.sec,$=s=>document.querySelector(s),app=$('#app');
  const st=document.createElement('style');st.textContent=CSS;document.head.append(st);
  const box=(t,m)=>`<div class="wrap"><div class="card login"><h1>ProFile Manager</h1><h2 style="margin-top:12px">${esc(t)}</h2><div class="mu">${esc(m)}</div><p style="margin-top:16px"><a href="index.html" class="mu">← Torna alla suite</a></p></div></div>`;
  const tick=()=>{const d=new Date();$('#clock').textContent=d.toLocaleDateString('it-IT',{weekday:'short',day:'numeric',month:'long',year:'numeric'})+' · '+d.toLocaleTimeString('it-IT',{hour:'2-digit',minute:'2-digit'})};
  tick();setInterval(tick,15000);
  const qtaPrev={},qtaCoda={};
  let auth,db,col,me=null,items=[],unsubs=[],shell=false,letto=false,errLet='',q='',flt='',stato={};
  const puoVedere=()=>!!me&&(me.admin||['r','w'].includes((me.perms||{})[SEC]));
  const puoModif=()=>!!me&&(me.admin||(me.perms||{})[SEC]==='w');
  const msgErr=x=>{const m=String((x&&x.message)||x||''),c=x&&x.code;
    if(c==='permission-denied'||m==='PROTETTO')return 'Operazione non consentita: non hai il permesso di scrittura su questa scheda (o l’admin deve ripubblicare le regole di Firestore).';
    if(c==='not-found'||m==='NOT_FOUND')return 'L’elemento non esiste più (forse è stato eliminato da un altro dispositivo).';
    if(m==='CESTINO'||m==='NOPUB')return 'Cestino non pronto: l’admin deve aprire la Home una volta, poi riprova.';
    const t=tgErrText(x);return 'Operazione non riuscita: '+t};
  const elenco=()=>items.filter(i=>i.kind===C.kind||(!i.kind&&i[C.campi[0].k]));
  /* categorie: quelle fisse + quelle aggiunte scrivendo «Altro → specifica» (le voci già salvate); «Altro» resta sempre in fondo */
  const catOpts=(opts,k,altro)=>{if(!altro)return opts;const cu=[...new Set(elenco().map(i=>String(i[k]||'').trim()).filter(v=>v&&!opts.includes(v)))].sort((a,b)=>a.localeCompare(b,'it'));return [...opts.filter(o=>o!==altro),...cu,altro]};

  function modal(title,body,{ok='Salva',cancel='Annulla',onSave,extra=''}={}){
    const o=document.createElement('div');o.className='ov';o.style.zIndex=30;
    o.innerHTML=`<div class="card dlg big" role="dialog" aria-modal="true" aria-label="${esc(title)}"><h2 style="margin:0 0 4px;overflow-wrap:anywhere">${esc(title)}</h2>${body}<p class="err" role="alert" data-er></p><div class="dact"><button class="btn ghost" data-x>${esc(cancel)}</button>${extra}${onSave?`<button class="btn" data-ok>${esc(ok)}</button>`:''}</div></div>`;
    const er=o.querySelector('[data-er]');
    const k=e=>{if(e.key==='Escape'){e.stopPropagation();close()}};
    const close=()=>{o.remove();window.removeEventListener('keydown',k,true)};
    window.addEventListener('keydown',k,true);o.addEventListener('click',e=>{if(e.target===o)close()});
    o.querySelector('[data-x]').onclick=close;
    if(onSave){const okb=o.querySelector('[data-ok]');let busy=false;okb.onclick=async()=>{if(busy)return;busy=true;okb.disabled=true;okb.textContent='Salvataggio…';er.textContent='';
      try{if(await onSave(o,er)!==false){close();return}}catch(x){console.error(x);er.textContent=msgErr(x)}
      busy=false;okb.disabled=false;okb.textContent=ok}}
    document.body.append(o);o.close=close;return o}

  function dettaglio(it0){
    const it=C.norm?C.norm(it0):it0;
    const mostra=f=>f.t==='scad'?(Array.isArray(it[f.k])?it[f.k].map(r=>r.n+' · '+fmtD(r.d)).join('\n'):''):(f.t==='number'&&f.z&&!Number(it[f.k]))?'':f.t==='date'?fmtD(it[f.k]):String(it[f.k]??'');
    const righe=C.campi.filter(f=>mostra(f).trim()!=='').map(f=>`<dt>${esc(f.label)}</dt><dd>${esc(mostra(f))}</dd>`).join('');
    const o=modal(C.titolo1(it),`<dl class="dl">${righe}</dl>`,{cancel:'Chiudi',extra:puoModif()?'<button class="btn ghost" data-ed>Modifica</button><button class="btn ghost" data-del>Elimina</button>':''});
    if(puoModif()){
      o.querySelector('[data-ed]').onclick=()=>{o.close();form(it)};
      o.querySelector('[data-del]').onclick=()=>{
        if(!confirm('Eliminare «'+C.titolo1(it)+'»? Va nel Cestino.'))return;
        deleteDoc(doc(db,'sections',SEC,'items',it.id)).then(()=>{logEvento('elimina',SEC,it.id,C.nome,'Eliminato «'+C.titolo1(it)+'»');o.close()}).catch(x=>{o.querySelector('[data-er]').textContent=msgErr(x)})}}}

  function form(it){
    const ex=C.norm?C.norm(it||{}):(it||{});
    const sr=(r={})=>`<div class="sr"><input class="sn" type="number" min="1" inputmode="numeric" placeholder="Pezzi" aria-label="Pezzi" value="${esc(r.n??'')}"><input class="sd" type="date" aria-label="Data di scadenza" value="${esc(r.d||'')}"><button type="button" class="btn ghost sm" data-srm aria-label="Togli la riga">✕</button></div>`;
    const body=C.campi.map(f=>{const v=ex[f.k]??(f.def??''),id='f_'+f.k,lab=`<label for="${id}">${esc(f.label)}${f.req?'':' (facoltativo)'}</label>`;
      if(f.t==='scad')return `<label>${esc(f.label)} (facoltativo)</label>${f.hint?`<div class="hint">${esc(f.hint)}</div>`:''}<div id="${id}">${(Array.isArray(v)?v:[]).map(r=>sr(r)).join('')}</div><button type="button" class="btn ghost sm" data-sadd="${id}">+ Aggiungi scadenza</button>`;
      if(f.t==='select'&&f.altro){const op=catOpts(f.opts,f.k,f.altro),mostra=v===f.altro;
        return lab+`<select id="${id}">${op.map(o=>`<option${o===v?' selected':''}>${esc(o)}</option>`).join('')}</select><div id="${id}_altro_w" style="display:${mostra?'block':'none'}"><label for="${id}_altro">Specifica cosa${it&&it[f.k]===f.altro?' (facoltativo)':''}</label><input id="${id}_altro" type="text" maxlength="60" placeholder="${esc(f.altroPh||'Es. Corde, Bilance…')}"><div class="hint">Diventa una nuova categoria, disponibile anche per i prossimi articoli.</div></div>`}
      if(f.t==='select')return lab+`<select id="${id}">${f.opts.map(o=>`<option${o===v?' selected':''}>${esc(o)}</option>`).join('')}</select>`;
      if(f.t==='textarea')return lab+`<textarea id="${id}" maxlength="1500" placeholder="${esc(f.ph||'')}">${esc(v)}</textarea>`;
      return lab+`<input id="${id}" type="${f.t==='number'?'number':f.t==='date'?'date':'text'}"${f.t==='number'?' min="0" inputmode="numeric"':' maxlength="150"'} placeholder="${esc(f.ph||'')}" value="${esc(v)}">`}).join('');
    const nid=Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>(b%36).toString(36)).join('');
    const o=modal(it?'Modifica':C.nuovo,body,{onSave:async(o,er)=>{
      const D={kind:C.kind};
      for(const f of C.campi){
        if(f.t==='scad'){const rs=[];for(const r of o.querySelectorAll('#f_'+f.k+' .sr')){const n=r.querySelector('.sn').value.trim(),d=r.querySelector('.sd').value.trim();if(!n&&!d)continue;if(!d){er.textContent=f.label+': indica la data oppure togli la riga.';return false}rs.push({n:Math.max(1,Math.round(Number(n)||1)),d})}rs.sort((a,b)=>a.d.localeCompare(b.d));D[f.k]=rs;continue}
        let v=o.querySelector('#f_'+f.k).value.trim();if(f.t==='number')v=v===''?'':Math.max(0,Math.round(Number(v)));
        if(f.altro&&v===f.altro){const t=o.querySelector('#f_'+f.k+'_altro').value.trim().replace(/\s+/g,' ');
          if(t){v=catOpts(f.opts,f.k,f.altro).find(x=>x.toLowerCase()===t.toLowerCase())||t}
          else if(!(it&&it[f.k]===f.altro)){er.textContent='Scrivi cosa è, oppure scegli una categoria della lista.';return false}}
        if(f.req&&v===''){er.textContent='Compila: '+f.label+'.';return false}D[f.k]=v}
      const e=C.valida&&C.valida(D);if(e){er.textContent=e;return false}
      D.title=C.titolo1(D);D.note=C.sotto?C.sotto(D):'';D.fb=true;
      if(it)await updateDoc(doc(db,'sections',SEC,'items',it.id),D);else await setDoc(doc(db,'sections',SEC,'items',nid),{...D,by:me.id,at:serverTimestamp()});
      logEvento(it?'modifica':'crea',SEC,it?it.id:'',C.nome,(it?'Modificato «':'Aggiunto «')+D.title+'»')}});
    o.addEventListener('change',e=>{const t=e.target;if(!t.id||!t.id.startsWith('f_'))return;const w=o.querySelector('#'+t.id+'_altro_w');if(w){w.style.display=t.value===(C.campi.find(f=>'f_'+f.k===t.id)||{}).altro?'block':'none';if(w.style.display==='block')o.querySelector('#'+t.id+'_altro').focus()}});
    o.addEventListener('click',e=>{const a=e.target.closest('[data-sadd]');if(a){const c=o.querySelector('#'+a.dataset.sadd);c.insertAdjacentHTML('beforeend',sr());c.lastElementChild.querySelector('.sn').focus();return}const x=e.target.closest('[data-srm]');if(x)x.closest('.sr').remove()});
    const f0=o.querySelector('input,select,textarea');if(f0)f0.focus()}

  const haystack=i=>JSON.stringify(Object.values(i)).toLowerCase();
  function paint(){
    const el=$('#lista');if(!el)return;
    if(errLet){el.innerHTML=`<p class="err" role="alert">${esc(errLet)}</p>`;return}
    if(!letto){el.innerHTML='<div class="mu">Caricamento…</div>';return}
    const tutti=elenco();let l=tutti;
    if(C.filtro){const ch=$('#ch');if(ch){if(flt&&!catOpts(C.filtro.opts,C.filtro.k,C.filtro.altro).includes(flt))flt='';ch.innerHTML=chipsIn()}}
    if(C.filtro&&flt)l=l.filter(i=>i[C.filtro.k]===flt);
    if(q.trim()){const t=q.trim().toLowerCase();l=l.filter(i=>haystack(i).includes(t))}
    const riep=$('#riep');if(riep)riep.innerHTML=C.riepilogo?C.riepilogo(tutti):'';
    const vuoto=`<div class="mu">${tutti.length?'Nessun risultato.':(puoModif()?'Niente da mostrare. Premi «'+esc(C.nuovo)+'» per aggiungere il primo elemento.':'Niente da mostrare per ora.')}</div>`;
    if(C.render){el.innerHTML=l.length?C.render(l,stato,puoModif()):vuoto;return}
    l=[...l].sort(C.ordina);
    el.innerHTML=l.length?`<div class="lst">${l.map(i=>{const r=C.riga(i);return `<div class="rw"><button class="cr" data-id="${esc(i.id)}"><b>${esc(r.t)}</b>${r.s?`<span class="mu">${esc(r.s)}</span>`:''}<span>${(r.b||[]).join('')}</span></button>${C.qty&&puoModif()?`<span class="qb"><button data-q="1" data-id="${esc(i.id)}" aria-label="Aumenta quantità">+</button><button data-q="-1" data-id="${esc(i.id)}" aria-label="Diminuisci quantità">−</button></span>`:''}</div>`}).join('')}</div>`:vuoto}

  const chipsIn=()=>['',...catOpts(C.filtro.opts,C.filtro.k,C.filtro.altro)].map(o=>`<button class="btn sm ${flt===o?'':'ghost'}" data-f="${esc(o)}" aria-pressed="${flt===o}">${esc(o||'Tutte')}</button>`).join('');
  function chips(){return C.filtro?`<div class="ch" id="ch">${chipsIn()}</div>`:''}

  function costruisci(){
    shell=true;
    app.innerHTML=`<div class="top"><a class="btn ghost sm" href="index.html" style="text-decoration:none">← Suite</a><span style="flex:1"></span><span class="who">${esc(me.name||me.email||'')}</span><button class="btn ghost sm" id="out">Esci</button></div>
    <div class="wrap"><div class="hd"><span class="lgbox"><img src="logo-yanagi.png" alt="Yanagi Academy"></span><div><h2 style="margin:0">${esc(C.nome)}</h2>${puoModif()?'':'<span class="badge">Sola lettura</span>'}</div></div>
    <div class="card cd"><div class="mu" style="margin-bottom:8px">${esc(puoModif()?C.introW:C.introR)}</div><div id="riep"></div>
    <div class="sm2"><input id="qs" type="search" autocomplete="off" placeholder="Cerca…" aria-label="Cerca in ${esc(C.nome)}"></div>${chips()}<div id="lista"></div>${puoModif()?`<div class="dact"><button class="btn" id="nc">${esc(C.nuovo)}</button></div>`:''}</div></div>`;
    $('#out').onclick=()=>signOut(auth);
    $('#qs').oninput=e=>{q=e.target.value;paint()};
    const ch=$('#ch');if(ch)ch.onclick=e=>{const b=e.target.closest('[data-f]');if(!b)return;flt=b.dataset.f;ch.innerHTML=chipsIn();paint()};
    $('#lista').addEventListener('click',e=>{
      const qb=e.target.closest('[data-q]');
      if(qb&&puoModif()){const it=items.find(x=>x.id===qb.dataset.id);if(it){
        const base=qtaPrev[it.id]!==undefined?qtaPrev[it.id]:(Number(it.quantita)||0),n=Math.max(0,base+Number(qb.dataset.q));qtaPrev[it.id]=n;
        qtaCoda[it.id]=(qtaCoda[it.id]||Promise.resolve()).then(()=>updateDoc(doc(db,'sections',SEC,'items',it.id),{quantita:n})).catch(x=>alert(msgErr(x))).finally(()=>{if(qtaPrev[it.id]===n){delete qtaPrev[it.id];delete qtaCoda[it.id]}})}return}
      if(e.target.closest('[data-pas]')){stato.passati=!stato.passati;paint();return}
      const b=e.target.closest('[data-id]');if(!b)return;const it=items.find(x=>x.id===b.dataset.id);if(it)dettaglio(it)});
    if($('#nc'))$('#nc').onclick=()=>form();
    paint()}

  if(firebaseConfig.apiKey==='INSERISCI'){app.innerHTML=box('Firebase non ancora collegato','Apri index.html e incolla i dati del progetto Firebase.');return}
  const fa=initializeApp(firebaseConfig);auth=getAuth(fa);db=getFirestore(fa);col=collection(db,'sections',SEC,'items');
  onAuthStateChanged(auth,u=>{
    unsubs.forEach(f=>f());unsubs=[];shell=false;letto=false;errLet='';
    if(!u){location.href='index.html';return}
    unsubs.push(onSnapshot(doc(db,'users',u.uid),sn=>{
      me=sn.exists()?{id:u.uid,...sn.data()}:null;
      if(!puoVedere()){app.innerHTML=box('Nessun accesso','Non hai accesso a questa scheda. Chiedi all’admin di abilitarti.');shell=false;return}
      if(shell)return;
      costruisci();
      unsubs.push(onSnapshot(col,s=>{items=s.docs.map(d=>({id:d.id,...d.data()}));letto=true;errLet='';paint()},e=>{console.error(SEC,e);errLet='Impossibile leggere i dati. Controlla la connessione e riprova.';paint()}))},
    ()=>{app.innerHTML=box('Errore di connessione','Impossibile leggere l’account. Riprova tra poco.')}))})}
