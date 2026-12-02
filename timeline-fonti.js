/* Timeline – lettura degli eventi dai siti esterni (funzioni pure, nessun accesso a Firebase né alla rete: si possono provare da sole).
   Il testo della pagina lo scarica il ponte Apps Script (azione «url-leggi», vedi ponte-mail.gs) perché il browser non può leggere altri siti (CORS).
   Formati riconosciuti, in ordine di affidabilità:
   1) calendario iCal (.ics / webcal): VEVENT con SUMMARY, DTSTART, DTEND, LOCATION, URL;
   2) dati strutturati della pagina (JSON-LD, schema.org «Event»): molti siti di gare e federazioni li pubblicano;
   3) a ripiego, il testo della pagina: ogni blocco (riga di elenco, riga di tabella, articolo, titolo) che contiene una data diventa un evento «da verificare».
   Ogni evento esce così: {titolo, data:'AAAA-MM-GG', dataFine:'AAAA-MM-GG'|'', luogo, link, incerto:bool}. */
export const MESI={january:1,jan:1,february:2,march:3,april:4,may:5,june:6,july:7,august:8,aug:8,september:9,sep:9,october:10,oct:10,november:11,december:12,dec:12,gennaio:1,gen:1,febbraio:2,feb:2,marzo:3,mar:3,aprile:4,apr:4,maggio:5,mag:5,giugno:6,giu:6,luglio:7,lug:7,agosto:8,ago:8,settembre:9,set:9,sett:9,ottobre:10,ott:10,novembre:11,nov:11,dicembre:12,dic:12};
const p2=n=>String(n).padStart(2,'0');
const iso=(y,m,d)=>{y=+y;m=+m;d=+d;if(y<100)y+=2000;if(m<1||m>12||d<1||d>31||y<2000||y>2100)return '';const t=new Date(y,m-1,d);return t.getMonth()===m-1&&t.getDate()===d?y+'-'+p2(m)+'-'+p2(d):''};
export const oggiISO=(adesso=new Date())=>adesso.getFullYear()+'-'+p2(adesso.getMonth()+1)+'-'+p2(adesso.getDate());
const addGiorni=(s,n)=>{const d=new Date(+s.slice(0,4),+s.slice(5,7)-1,+s.slice(8,10)+n);return d.getFullYear()+'-'+p2(d.getMonth()+1)+'-'+p2(d.getDate())};
const decodifica=s=>String(s||'').replace(/&nbsp;/g,' ').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#0?39;|&apos;/g,"'")
  .replace(/&#(\d+);/g,(m,n)=>{try{return String.fromCodePoint(+n)}catch(e){return ''}}).replace(/&#x([0-9a-f]+);/gi,(m,n)=>{try{return String.fromCodePoint(parseInt(n,16))}catch(e){return ''}})
  .replace(/&agrave;/g,'à').replace(/&egrave;/g,'è').replace(/&eacute;/g,'é').replace(/&igrave;/g,'ì').replace(/&ograve;/g,'ò').replace(/&ugrave;/g,'ù');
const pulisci=s=>decodifica(String(s||'').replace(/<[^>]*>/g,' ')).replace(/\s+/g,' ').trim();
const assoluto=(h,base)=>{try{const u=new URL(decodifica(h).trim(),base||undefined);return /^https?:$/.test(u.protocol)?u.href:''}catch(e){return ''}};

/* ---------- 1) iCal ---------- */
function dataIcs(v,params){
  const m=/(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?/.exec(v||'');if(!m)return '';
  if(m[7]){ /* UTC: la data in Italia può essere quella dopo */
    try{const d=new Date(Date.UTC(+m[1],+m[2]-1,+m[3],+m[4],+m[5],+m[6])),f=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(d);if(/^\d{4}-\d{2}-\d{2}$/.test(f))return f}catch(e){}}
  return iso(m[1],m[2],m[3])}
export function leggiIcs(testo,base){
  const righe=String(testo||'').replace(/\r\n?/g,'\n').replace(/\n[ \t]/g,'').split('\n'),out=[];let ev=null;
  const un=s=>String(s||'').replace(/\\n/gi,' ').replace(/\\([,;\\])/g,'$1').trim();
  for(const r of righe){
    if(r.startsWith('BEGIN:VEVENT')){ev={};continue}
    if(r.startsWith('END:VEVENT')){
      if(ev&&ev.titolo&&ev.data){
        let fine=ev.fine;
        if(fine&&ev.tuttoGiorno)fine=addGiorni(fine,-1);   /* in iCal la fine di un evento «tutto il giorno» è il giorno dopo */
        out.push({titolo:ev.titolo,data:ev.data,dataFine:fine&&fine>ev.data?fine:'',luogo:ev.luogo||'',link:ev.link||'',incerto:false})}
      ev=null;continue}
    if(!ev)continue;
    const i=r.indexOf(':');if(i<0)continue;
    const nome=r.slice(0,i),val=r.slice(i+1),n=nome.split(';')[0].toUpperCase();
    if(n==='SUMMARY')ev.titolo=un(val);
    else if(n==='DTSTART'){ev.data=dataIcs(val,nome);ev.tuttoGiorno=/VALUE=DATE(?!-)/i.test(nome)||!/T/.test(val)}
    else if(n==='DTEND')ev.fine=dataIcs(val,nome);
    else if(n==='LOCATION')ev.luogo=un(val);
    else if(n==='URL')ev.link=assoluto(val,base)}
  return out}

/* ---------- 2) JSON-LD (schema.org Event) ---------- */
function visita(o,fn,prof=0){
  if(prof>8||!o)return;
  if(Array.isArray(o)){o.forEach(x=>visita(x,fn,prof+1));return}
  if(typeof o!=='object')return;
  fn(o);for(const k of Object.keys(o))if(typeof o[k]==='object')visita(o[k],fn,prof+1)}
const dataLd=v=>{const m=/^(\d{4})-(\d{2})-(\d{2})/.exec(String(v||''));return m?iso(m[1],m[2],m[3]):''};
function luogoLd(l){
  if(!l)return '';if(typeof l==='string')return pulisci(l);if(Array.isArray(l))return luogoLd(l[0]);
  const a=l.address;let ind='';
  if(typeof a==='string')ind=a;else if(a&&typeof a==='object')ind=[a.streetAddress,a.addressLocality].filter(Boolean).join(', ');
  return pulisci([l.name,ind].filter(Boolean).join(' – '))}
export function leggiJsonLd(html,base){
  const out=[],re=/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;let m;
  while((m=re.exec(html))){
    let j;try{j=JSON.parse(m[1].trim())}catch(e){try{j=JSON.parse(m[1].trim().replace(/,\s*([}\]])/g,'$1'))}catch(e2){continue}}
    visita(j,o=>{
      const t=[].concat(o['@type']||[]).join(' ');
      if(!/Event\b/.test(t)||!o.name)return;
      const data=dataLd(o.startDate);if(!data)return;
      const fine=dataLd(o.endDate);
      out.push({titolo:pulisci(o.name),data,dataFine:fine&&fine>data?fine:'',luogo:luogoLd(o.location),link:assoluto(typeof o.url==='string'?o.url:'',base)||'',incerto:false})})}
  return out}

/* ---------- 3) testo della pagina ---------- */
const RE_MESE='(january|february|march|april|june|july|august|september|october|november|december|jan|may|aug|sep|oct|dec|gennaio|febbraio|marzo|aprile|maggio|giugno|luglio|agosto|settembre|ottobre|novembre|dicembre|gen|feb|mar|apr|mag|giu|lug|ago|set|sett|ott|nov|dic)';
const RE_NUM=/\b(\d{1,2})\s*[\/.\-]\s*(\d{1,2})\s*[\/.\-]\s*(\d{4}|\d{2})\b/;
const RE_ISO=/\b(\d{4})[-.\/](\d{2})[-.\/](\d{2})\b/;
const RE_TXT=new RegExp('\\b(\\d{1,2})\\s*(?:°|º)?\\s*(?:[-–/]\\s*(\\d{1,2})\\s*(?:°|º)?\\s*)?'+RE_MESE+'\\.?\\s*(?:,\\s*)?(\\d{4})?\\b','i');
/* data (e fine) dentro un pezzo di testo; senza anno si prende la prima occorrenza non troppo nel passato */
export function trovaData(t,oggi=oggiISO()){
  let m=RE_ISO.exec(t);if(m){const d=iso(m[1],m[2],m[3]);if(d)return {data:d,fine:'',testo:m[0]}}
  m=RE_NUM.exec(t);if(m){
    const d=iso(m[3],m[2],m[1]);
    if(d){
      const dopo=t.slice(m.index+m[0].length),r2=/^\s*(?:[-–—]|al|a)\s*(\d{1,2})\s*[\/.\-]\s*(\d{1,2})\s*[\/.\-]\s*(\d{4}|\d{2})\b/i.exec(dopo);
      const f=r2?iso(r2[3],r2[2],r2[1]):'';
      return {data:d,fine:f&&f>d?f:'',testo:m[0]+(r2&&f?r2[0]:'')}}}
  m=RE_TXT.exec(t);
  if(m){
    const mese=MESI[m[3].toLowerCase()];let y=m[4]?+m[4]:+oggi.slice(0,4),d=iso(y,mese,m[1]);
    if(!m[4]&&d&&d<addGiorni(oggi,-200)){y++;d=iso(y,mese,m[1])}   /* senza anno: «quest'anno»; solo se è passata da molto (es. «5 gennaio» a dicembre) si passa all'anno dopo */
    if(d){const f=m[2]?iso(y,mese,m[2]):'';return {data:d,fine:f&&f>d?f:'',testo:m[0]}}}
  return null}
export function leggiHtml(html,base,oggi=oggiISO()){
  let h=String(html||'').replace(/<!--[\s\S]*?-->/g,' ').replace(/<(script|style|noscript|svg|nav|footer|header|form|select)\b[\s\S]*?<\/\1>/gi,' ');
  const semplice=!/<[a-z!\/][^>]*>/i.test(h);
  const blocchi=semplice?h.split(/\n+/):h.split(/<\/(?:li|tr|article|p|h[1-6]|dd|dt|section|figure)>|<br\s*\/?>\s*<br\s*\/?>/i),out=[],visti=new Set();
  for(const b of blocchi){
    if(b.length>4000)continue;                       /* un blocco enorme è una pagina intera, non un evento */
    const testo=pulisci(b);if(testo.length<8||testo.length>400)continue;
    const d=trovaData(testo,oggi);if(!d)continue;
    const a=/<a\b[^>]*href=["']([^"'#][^"']*)["'][^>]*>([\s\S]*?)<\/a>/i.exec(b);
    const linkTxt=a?pulisci(a[2]):'';
    /* riga di tabella (o testo con tabulazioni): data in una cella, titolo e luogo nelle altre */
    const celle=(/<t[dh]\b/i.test(b)?b.split(/<\/t[dh]>/i):(semplice?b.split(/\t+| {3,}/):[b])).map(pulisci).filter(Boolean);
    let titoloC='',luogoC='';
    if(celle.length>=2){
      const altre=celle.filter(c=>!trovaData(c,oggi)&&c.length>=3&&!/^[\d\s.,€:\/-]+$/.test(c));
      titoloC=linkTxt&&altre.includes(linkTxt)?linkTxt:(altre[0]||'');
      luogoC=altre.find(c=>c!==titoloC&&c.length<=80)||''}
    let titolo=(titoloC||(linkTxt.length>=6&&!trovaData(linkTxt,oggi)?linkTxt:testo.replace(d.testo,' '))).replace(/^[\s\-–—:|•·,]+|[\s\-–—:|•·,]+$/g,'').replace(/\s+/g,' ');
    if(titolo.length<4)continue;if(titolo.length>140)titolo=titolo.slice(0,137).trimEnd()+'…';
    const k=titolo.toLowerCase()+'|'+d.data;if(visti.has(k))continue;visti.add(k);
    out.push({titolo,data:d.data,dataFine:d.fine,luogo:luogoC,link:a?assoluto(a[1],base):'',incerto:true})}
  return out}


/* ---------- lettura a righe: schede evento con la data da sola su una riga (es. «2026.12.19») e il titolo nella riga prima ----------
   È la struttura di sportdata.org (set-online): giorno/mese/anno, pulsante «Iscrizione», titolo, data, «Evento». Vale anche per il testo semplice copiato dalla pagina. */
const INLINE=new Set(['b','i','em','strong','u','small','sup','sub','font','mark','abbr','wbr','s']);
function tokenizza(html){
  const h=String(html||'').replace(/<!--[\s\S]*?-->/g,' ').replace(/<(script|style|noscript|svg)\b[\s\S]*?<\/\1>/gi,' ');
  if(!/<[a-z!\/][^>]*>/i.test(h))return h.split(/\n+/).map(t=>({t:pulisci(t),href:''})).filter(x=>x.t);
  const out=[];let cur='',hrefAperto='';
  const flush=()=>{const t=pulisci(cur);if(t)out.push({t,href:hrefAperto});cur=''};
  for(const m of h.matchAll(/<[^>]*>|[^<]+/g)){
    const tk=m[0];
    if(tk[0]!=='<'){cur+=tk;continue}
    const nome=((/^<\/?\s*([a-z0-9]+)/i.exec(tk)||[])[1]||'').toLowerCase();
    if(nome==='a'){flush();if(tk[1]==='/')hrefAperto='';else{const hm=/href\s*=\s*["']([^"']*)["']/i.exec(tk);hrefAperto=hm?hm[1]:''}continue}
    if(INLINE.has(nome))continue;
    flush()}
  flush();return out}
const RE_DATA_SOLA='\\d{4}[-.\\/]\\d{2}[-.\\/]\\d{2}|\\d{1,2}[-.\\/]\\d{1,2}[-.\\/]\\d{4}';
const RE_SOLO_DATA=new RegExp('^('+RE_DATA_SOLA+')(?:\\s*[-–—]\\s*('+RE_DATA_SOLA+'))?$');
const RUMORE=/^(iscrizion|evento|prossim|termine|registrazion|info\b|dettagli|risultat|archivio|ricerca|menu|iscriviti|apri|scarica|more|details|entry|registration|event\b|results|next|show)/i;
export function leggiRighe(html,base,oggi=oggiISO()){
  const L=tokenizza(html),out=[],visti=new Set();
  for(let i=0;i<L.length;i++){
    const m=RE_SOLO_DATA.exec(L[i].t);if(!m)continue;
    const d=trovaData(m[1],oggi);if(!d)continue;
    let fine='';if(m[2]){const d2=trovaData(m[2],oggi);if(d2&&d2.data>d.data)fine=d2.data}
    let titolo='',ti=-1;
    for(let j=i-1;j>=Math.max(0,i-4);j--){
      const t=L[j].t;
      if(t.length<4||RUMORE.test(t)||/^[\d\s.:\/,-]+$/.test(t)||(t.length<=16&&trovaData(t,oggi))||/^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\w*$/i.test(t))continue;
      titolo=t;ti=j;break}
    if(!titolo)continue;
    const hs=[];for(let j=Math.max(0,ti-3);j<=Math.min(L.length-1,i+2);j++)if(L[j].href&&!/^(#|javascript:|mailto:)/i.test(L[j].href))hs.push(L[j].href);
    const h=hs.find(x=>/veranstaltung_info/i.test(x))||hs.find(x=>/vernr=/i.test(x))||L[ti].href||'';
    if(titolo.length>140)titolo=titolo.slice(0,137).trimEnd()+'…';
    const k=titolo.toLowerCase()+'|'+d.data;if(visti.has(k))continue;visti.add(k);
    out.push({titolo,data:d.data,dataFine:fine,luogo:'',link:h?assoluto(h,base):'',incerto:true})}
  return out}

/* ---------- ingresso unico ---------- */
export function leggiEventi(testo,{url='',ctype='',oggi=oggiISO(),giorni=400}={}){
  const t=String(testo||'');let formato='',ev=[];
  if(/BEGIN:VCALENDAR/i.test(t)){formato='ics';ev=leggiIcs(t,url)}
  else{
    ev=leggiJsonLd(t,url);if(ev.length)formato='json-ld';
    else{
      /* tabelle (celle o tabulazioni): una riga = un evento; altrimenti schede con la data su una riga a sé (Sportdata) */
      const tabella=/<t[dh]\b/i.test(t)||/\t/.test(t),ordine=tabella?[leggiHtml,leggiRighe]:[leggiRighe,leggiHtml];
      for(const fn of ordine){ev=fn(t,url,oggi);if(ev.length){formato='testo';break}}}}
  const lim=addGiorni(oggi,giorni),visti=new Set(),out=[];
  for(const e of ev){
    const fine=e.dataFine&&e.dataFine>e.data?e.dataFine:e.data;
    if(fine<oggi||e.data>lim)continue;
    const k=e.titolo.toLowerCase()+'|'+e.data;if(visti.has(k))continue;visti.add(k);
    out.push({...e,titolo:e.titolo.slice(0,200),luogo:(e.luogo||'').slice(0,200)})}
  out.sort((a,b)=>a.data.localeCompare(b.data)||a.titolo.localeCompare(b.titolo,'it'));
  return {formato,eventi:out.slice(0,200)}}
/* chiave stabile di un evento esterno (serve a riconoscerlo agli aggiornamenti successivi) */
export const chiaveEvento=e=>(e.titolo||'').toLowerCase().replace(/[^a-z0-9àèéìòù]+/g,'-').slice(0,60)+'@'+e.data;

/* pagine «Verifica di essere umano» / anti-robot: il testo scaricato non è la pagina vera */
export const paginaBloccata=(t,status=200)=>{
  const x=String(t||'');
  return status===403||status===429||(x.length<6000&&/verify(ing)?\s+you\s+are\s+(not\s+a\s+robot|human)|are you a robot|just a moment|captcha|cf-chl|access denied|attention required/i.test(x))};
