/* Registro dei pagamenti degli atleti (collezione Firestore «pagamentiAtleti», un documento per ogni file di pagamento caricato: bonifico bancario o postale).
   Serve a TUTTE le fonti (Preparatore atletico, mensilità, mental coach…): ognuna scrive qui un documento con i campi comuni; il file resta dove l'ha caricato la fonte e il documento ne indica la posizione.
   pagamentiAtleti/<id> = {fonte, fonteId, by (uid di chi ha pagato), atleta (id scheda atleta o ''), nome, cognome, importo (euro), causale, at (ms), stato, ricNum, file:{nome,size,mime,chunks,coll,pre}}
   stato: 'da-verificare' | 'verificato' | 'rifiutato'; ricNum = numero della ricevuta ASD emessa (vuoto se non ancora emessa).
   Chi lo vede: l'atleta (i suoi) → «Le mie ricevute» → «I miei pagamenti»; Commercialista (lettura/scrittura) → scheda «Pagamenti»; l'admin.
   Il file sta in <coll>/<fonteId>/chunks/<pre><k> (k = 0…chunks-1), a blocchi come negli altri moduli. */
export const COLL_PAG='pagamentiAtleti';
export const FONTI={'preparatore-atletico':'Preparatore atletico',mensilita:'Mensilità','mental-coach':'Mental coach',altro:'Altro'};
export const STATI={'da-verificare':['Da verificare','warn'],verificato:['Verificato','ok'],rifiutato:['Rifiutato','bad']};
export const STATO_DA_RICHIESTA={attesa:'da-verificare',accettata:'verificato',rifiutata:'rifiutato'};
export const nomePag=p=>((p.cognome||'')+' '+(p.nome||'')).trim()||'Atleta';
/* legge il file del pagamento: getDoc e doc sono quelli dell'SDK usato dalla pagina; ritorna un Blob */
export async function leggiFilePag(getDoc,doc,db,p){
  const f=p.file||{},parti=[];
  if(!f.coll||!f.chunks)throw new Error('Il file non è disponibile.');
  for(let k=0;k<f.chunks;k++){
    const s=await getDoc(doc(db,f.coll,p.fonteId||p.id,'chunks',(f.pre||'r')+k));
    if(!s.exists())throw new Error('Il file non è completo.');
    parti.push(s.data().data.toUint8Array())}
  return new Blob(parti,{type:f.mime||'application/octet-stream'})}
export function salvaBlob(blob,nome){
  const u=URL.createObjectURL(blob),a=document.createElement('a');a.href=u;a.download=nome||'pagamento';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),4000)}
