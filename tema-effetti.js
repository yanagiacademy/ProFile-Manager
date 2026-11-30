/* Effetti animati dei temi: neve che cade, luci di Natale, Babbo Natale che atterra su una scheda.
   - Script classico, caricato da tema.js SOLO quando il tema attivo elenca «effetti» (es. "effetti":["neve","luci","babbo-natale"]).
   - SICUREZZA: un tema non porta codice. Può solo scegliere tra gli effetti scritti qui (lista chiusa, validata da tema.js).
   - Rispetta «riduci animazioni» del dispositivo: neve ferma, luci ferme, Babbo Natale non compare.
   - Non intercetta mai tocchi o clic (pointer-events:none) e sparisce in stampa.
   API: PFM_FX.avvia(["neve","luci","babbo-natale"]), PFM_FX.ferma(), PFM_FX.babbo() (fa partire subito una visita). */
(function(){
  if(window.PFM_FX)return;
  var ID_ST='pfm-fx-stile',EFFETTI=['neve','luci','babbo-natale'];
  var RM=false;try{RM=window.matchMedia('(prefers-reduced-motion: reduce)').matches}catch(e){}
  var st={gen:0,att:{},t:null,raf:0,cv:null,ctx:null,fl:[],W:0,H:0,dpr:1,last:0,onRes:null,luci:null,vol:null,anims:[],visita:false,doni:[]};
  var TAU=Math.PI*2;
  function R(a,b){return a+Math.random()*(b-a)}

  /* ---------- disegni (SVG) ---------- */
  var BULBI=['#ff4040','#ffc83a','#3fd873','#4aa8ff'];
  var FILO='data:image/svg+xml;base64,'+btoa("<svg xmlns='http://www.w3.org/2000/svg' width='44' height='28' viewBox='0 0 44 28'><path d='M0 2 Q22 17 44 2' fill='none' stroke='#2f7d4a' stroke-width='1.8'/></svg>");
  var BABBO='<svg viewBox="0 0 220 108" xmlns="http://www.w3.org/2000/svg">'+
    /* renna e slitta */
    '<path d="M6 94 Q8 105 24 105 L98 105 Q110 105 107 90" fill="none" stroke="#E0B040" stroke-width="4" stroke-linecap="round"/>'+
    '<path d="M30 105 V88 M82 105 V88" stroke="#E0B040" stroke-width="3"/>'+
    '<path d="M12 60 Q10 90 34 92 L96 92 Q106 88 102 62 L96 60 Q80 79 52 79 Q30 79 12 60Z" fill="#C62828"/>'+
    '<path d="M12 60 Q30 79 52 79 Q80 79 102 60" fill="none" stroke="#E0B040" stroke-width="3"/>'+
    /* sacco */
    '<ellipse cx="26" cy="56" rx="16" ry="18" fill="#B9894F"/><rect x="20" y="36" width="12" height="6" rx="2" fill="#E0B040"/>'+
    '<path d="M17 50 Q26 56 35 50" stroke="#8d6a3a" stroke-width="1.5" fill="none"/>'+
    /* Babbo Natale */
    '<ellipse cx="62" cy="62" rx="17" ry="18" fill="#D32F2F"/><rect x="46" y="66" width="32" height="5" rx="2" fill="#2b2b2b"/><rect x="58" y="65" width="8" height="7" rx="1" fill="#E0B040"/>'+
    '<circle cx="66" cy="38" r="11" fill="#F3C9A3"/>'+
    '<path d="M55 40 Q56 62 68 60 Q80 62 77 40 Q66 49 55 40Z" fill="#fff"/>'+
    '<path d="M62 43 Q68 46 74 43" stroke="#e8e8e8" stroke-width="3" fill="none" stroke-linecap="round"/>'+
    '<circle cx="71" cy="36" r="1.5" fill="#222"/><circle cx="74" cy="40" r="2.3" fill="#E8A183"/>'+
    '<path d="M54 33 Q55 12 74 10 Q87 12 91 25 L78 30 Q66 27 54 33Z" fill="#D32F2F"/>'+
    '<path d="M52 33 Q66 26 79 32 L78 38 Q66 33 53 39Z" fill="#fff"/><circle cx="92" cy="26" r="5.5" fill="#fff"/>'+
    /* redini */
    '<path d="M98 58 Q125 52 150 62" stroke="#6b4423" stroke-width="1.6" fill="none"/>'+
    /* braccio che saluta */
    '<g class="pfm-br" style="transform-origin:70px 55px"><path d="M70 55 Q84 57 97 52" stroke="#D32F2F" stroke-width="8" stroke-linecap="round" fill="none"/><circle cx="100" cy="51" r="5" fill="#fff"/></g>'+
    /* renna */
    '<g class="pfm-g1" style="transform-origin:143px 76px"><path d="M143 76 V101" stroke="#6D4520" stroke-width="5" stroke-linecap="round"/><circle cx="143" cy="102" r="3" fill="#3b2a1a"/></g>'+
    '<g class="pfm-g2" style="transform-origin:152px 76px"><path d="M152 76 V101" stroke="#7d5228" stroke-width="5" stroke-linecap="round"/><circle cx="152" cy="102" r="3" fill="#3b2a1a"/></g>'+
    '<ellipse cx="162" cy="68" rx="26" ry="13" fill="#8B5A2B"/><circle cx="136" cy="64" r="4.5" fill="#fff"/>'+
    '<g class="pfm-g2" style="transform-origin:174px 76px"><path d="M174 76 V101" stroke="#7d5228" stroke-width="5" stroke-linecap="round"/><circle cx="174" cy="102" r="3" fill="#3b2a1a"/></g>'+
    '<g class="pfm-g1" style="transform-origin:183px 74px"><path d="M183 74 V101" stroke="#6D4520" stroke-width="5" stroke-linecap="round"/><circle cx="183" cy="102" r="3" fill="#3b2a1a"/></g>'+
    '<path d="M178 62 L192 40 L203 46 L192 72Z" fill="#8B5A2B"/>'+
    '<path d="M180 60 L194 66" stroke="#C62828" stroke-width="4" stroke-linecap="round"/><circle cx="188" cy="64" r="3" fill="#E0B040"/>'+
    '<ellipse cx="203" cy="43" rx="10" ry="7.5" fill="#8B5A2B" transform="rotate(18 203 43)"/>'+
    '<circle cx="212" cy="47" r="3.8" fill="#E53935"/><circle cx="203" cy="40" r="1.4" fill="#222"/>'+
    '<ellipse cx="196" cy="35" rx="3" ry="5.5" fill="#6d4520" transform="rotate(-20 196 35)"/>'+
    '<path d="M200 36 L196 22 M196 22 L190 18 M196 22 L199 14 M206 36 L210 21 M210 21 L216 18 M210 21 L209 13" stroke="#E6D3A8" stroke-width="2.2" stroke-linecap="round" fill="none"/>'+
    '</svg>';
  var DONI=[['#d32f2f','#ffd54f'],['#2e7d32','#ffffff'],['#1e88e5','#ffd54f'],['#8e24aa','#ffffff'],['#f9a825','#d32f2f']];
  function dono(c){return '<svg viewBox="0 0 40 40" xmlns="http://www.w3.org/2000/svg"><rect x="5" y="17" width="30" height="21" rx="2" fill="'+c[0]+'"/><rect x="3" y="11" width="34" height="8" rx="2" fill="'+c[0]+'"/><rect x="3" y="11" width="34" height="8" rx="2" fill="rgba(0,0,0,.13)"/><rect x="17.5" y="11" width="5" height="27" fill="'+c[1]+'"/><path d="M20 11 C11 -1 4 6 12 10Z" fill="'+c[1]+'"/><path d="M20 11 C29 -1 36 6 28 10Z" fill="'+c[1]+'"/><circle cx="20" cy="11" r="3" fill="'+c[1]+'"/></svg>'}
  var SALUTI=['Ho ho ho!','Buon Natale!','Buone Feste!','Un regalo per voi!'];

  /* ---------- stile ---------- */
  var CSS=[
    '#pfm-neve{position:fixed;left:0;top:0;width:100%;height:100%;z-index:-1;pointer-events:none}',
    '#pfm-luci{position:fixed;top:0;left:0;right:0;height:28px;z-index:7;pointer-events:none;overflow:hidden;background:url('+FILO+') repeat-x 0 0/44px 28px}',
    '#pfm-luci i{position:absolute;top:10px;width:9px;height:14px;margin-left:-4.5px;border-radius:50% 50% 50% 50%/42% 42% 58% 58%;background:var(--c);box-shadow:0 0 9px 3px var(--c);animation:pfm-tw 1.8s ease-in-out infinite alternate}',
    '#pfm-luci i::before{content:"";position:absolute;left:1.5px;top:-3px;width:6px;height:4px;background:#2b3a2f;border-radius:1px}',
    '@keyframes pfm-tw{0%{opacity:.35;box-shadow:0 0 2px 0 var(--c)}100%{opacity:1;box-shadow:0 0 9px 3px var(--c)}}',
    'html.pfm-luci body{padding-top:28px}html.pfm-luci .top{top:28px}',
    '#pfm-volo{position:absolute;left:0;top:0;width:100%;overflow:hidden;pointer-events:none;z-index:8}',
    '.pfm-babbo{position:absolute;left:0;top:0;will-change:transform;pointer-events:none}',
    '.pfm-fl svg{display:block;width:100%;height:auto;overflow:visible;filter:drop-shadow(0 3px 3px rgba(0,0,0,.25))}',
    '.pfm-bolla{position:absolute;left:50%;bottom:calc(100% + 2px);transform:translateX(-50%) scale(.6);opacity:0;background:#fff;color:#B3202A;font:700 13px/1 system-ui,sans-serif;padding:7px 11px;border-radius:12px;white-space:nowrap;box-shadow:0 2px 8px rgba(0,0,0,.25);transition:opacity .25s,transform .25s}',
    '.pfm-bolla::after{content:"";position:absolute;left:50%;top:100%;margin-left:-5px;border:5px solid transparent;border-top-color:#fff}',
    '.pfm-bolla.on{opacity:1;transform:translateX(-50%) scale(1)}',
    '.pfm-babbo.vola .pfm-g1{animation:pfm-gal .3s ease-in-out infinite alternate}',
    '.pfm-babbo.vola .pfm-g2{animation:pfm-gal .3s ease-in-out infinite alternate-reverse}',
    '@keyframes pfm-gal{from{transform:rotate(-24deg)}to{transform:rotate(24deg)}}',
    '.pfm-babbo.ciao .pfm-br{animation:pfm-ciao .45s ease-in-out infinite alternate}',
    '@keyframes pfm-ciao{from{transform:rotate(-75deg)}to{transform:rotate(-30deg)}}',
    '.pfm-dono{position:absolute;width:34px;height:34px;pointer-events:none;transition:opacity 1s}',
    '.pfm-dono svg{display:block;width:100%;height:100%;overflow:visible;filter:drop-shadow(0 2px 2px rgba(0,0,0,.3))}',
    '.pfm-dono b{position:absolute;color:#ffd54a;font:700 11px/1 system-ui,sans-serif;text-shadow:0 0 4px rgba(255,200,60,.9);animation:pfm-tw .8s ease-in-out infinite alternate}',
    '@media (prefers-reduced-motion:reduce){#pfm-luci i,.pfm-dono b{animation:none;opacity:1}}',
    '@media print{#pfm-neve,#pfm-luci,#pfm-volo{display:none!important}html.pfm-luci body{padding-top:0}}'
  ].join('');
  function stile(){
    if(document.getElementById(ID_ST))return;
    var s=document.createElement('style');s.id=ID_ST;s.textContent=CSS;(document.head||document.documentElement).appendChild(s)}

  /* ---------- neve ---------- */
  function nuovo(casuale){
    var r=.9+Math.pow(Math.random(),2.2)*2.8;
    return {x:R(0,st.W),y:casuale?R(0,st.H):R(-20,-4),r:r,vy:20+r*13,ph:R(0,TAU),am:R(8,26),fr:R(.4,1.2),a:Math.min(.95,.5+r*.15)}}
  function dimensiona(){
    var cv=st.cv;if(!cv)return;
    var dpr=Math.min(2,window.devicePixelRatio||1);
    st.W=window.innerWidth;st.H=window.innerHeight;st.dpr=dpr;
    cv.width=Math.round(st.W*dpr);cv.height=Math.round(st.H*dpr);
    var n=Math.round(Math.min(130,Math.max(40,st.W*st.H/15000)));
    while(st.fl.length<n)st.fl.push(nuovo(true));
    st.fl.length=n;
    if(RM)disegna()}
  function disegna(){
    var c=st.ctx,W=st.W,H=st.H;if(!c)return;
    c.setTransform(st.dpr,0,0,st.dpr,0,0);c.clearRect(0,0,W,H);
    /* neve a terra, dietro i contenuti */
    c.beginPath();c.moveTo(0,H+2);
    for(var x=0;x<=W+8;x+=8)c.lineTo(x,H-8-4*Math.sin(x/37)-3*Math.sin(x/13+1));
    c.lineTo(W,H+2);c.closePath();
    c.fillStyle='rgba(255,255,255,.93)';c.fill();
    c.lineWidth=1.2;c.strokeStyle='rgba(130,165,205,.55)';c.stroke();
    /* fiocchi */
    for(var i=0;i<st.fl.length;i++){var f=st.fl[i];
      c.beginPath();c.arc(f.x,f.y,f.r+1.2,0,TAU);c.fillStyle='rgba(130,165,205,'+(.3*f.a)+')';c.fill();
      c.beginPath();c.arc(f.x,f.y,f.r,0,TAU);c.fillStyle='rgba(255,255,255,'+f.a+')';c.fill()}}
  function passo(t){
    st.raf=requestAnimationFrame(passo);
    var dt=Math.min(.05,(t-(st.last||t))/1000);st.last=t;
    for(var i=0;i<st.fl.length;i++){var f=st.fl[i];
      f.y+=f.vy*dt;f.ph+=f.fr*dt;f.x+=(Math.sin(f.ph)*f.am+6)*dt;
      if(f.y>st.H+6){var n=nuovo(false);f.x=n.x;f.y=n.y}
      if(f.x>st.W+6)f.x=-6;else if(f.x<-6)f.x=st.W+6}
    disegna()}
  function avviaNeve(){
    var cv=document.createElement('canvas');cv.id='pfm-neve';document.body.appendChild(cv);
    st.cv=cv;st.ctx=cv.getContext('2d');st.fl=[];dimensiona();
    st.onRes=function(){dimensiona();if(st.luci)bulbi()};
    window.addEventListener('resize',st.onRes);
    if(!RM){st.last=0;st.raf=requestAnimationFrame(passo)}}

  /* ---------- luci ---------- */
  function bulbi(){
    var box=st.luci;if(!box)return;
    var n=Math.ceil(window.innerWidth/44)+1,h='';
    for(var k=0;k<n;k++)h+='<i style="left:'+(k*44+22)+'px;--c:'+BULBI[k%4]+';animation-duration:'+R(1.1,2.3).toFixed(2)+'s;animation-delay:-'+R(0,2.2).toFixed(2)+'s"></i>';
    box.innerHTML=h}
  function avviaLuci(){
    var b=document.createElement('div');b.id='pfm-luci';document.body.appendChild(b);st.luci=b;
    document.documentElement.classList.add('pfm-luci');bulbi();
    if(!st.onRes){st.onRes=function(){if(st.luci)bulbi()};window.addEventListener('resize',st.onRes)}}

  /* ---------- Babbo Natale ---------- */
  function volo(){
    if(!st.vol||!st.vol.parentNode){var v=document.createElement('div');v.id='pfm-volo';document.body.appendChild(v);st.vol=v}
    st.vol.style.height=Math.max(document.documentElement.scrollHeight,window.innerHeight)+'px';
    return st.vol}
  function pianifica(ms){clearTimeout(st.t);if(!st.att['babbo-natale'])return;st.t=setTimeout(visita,ms)}
  function scegli(h){
    var lim=30,b=document.querySelector('.top');
    if(b){var rb=b.getBoundingClientRect();if(rb.bottom>lim)lim=rb.bottom}
    var els=document.querySelectorAll('.card,.tile,.acc'),ok=[],vw=window.innerWidth,vh=window.innerHeight;
    for(var i=0;i<els.length;i++){var e=els[i];
      if(e.closest('.ov,.dlg,.dlg2'))continue;
      var r=e.getBoundingClientRect();
      if(r.width<110||r.height<36)continue;
      if(r.top-h-34<lim+2||r.top>vh-24)continue;
      if(r.left>vw-60||r.right<60)continue;
      var cs=getComputedStyle(e);if(cs.visibility==='hidden'||cs.display==='none')continue;
      ok.push({e:e,r:r})}
    /* preferisce le schede con spazio libero sopra (così copre meno testo); se non ce ne sono, va bene qualsiasi */
    var liberi=ok.filter(function(o){
      for(var j=0;j<els.length;j++){if(els[j]===o.e)continue;var q=els[j].getBoundingClientRect();
        if(q.bottom>o.r.top-h-30&&q.top<o.r.top&&q.right>o.r.left+10&&q.left<o.r.right-10&&!els[j].contains(o.e)&&!o.e.contains(els[j]))return false}
      return true});
    var da=liberi.length?liberi:ok;
    return da.length?da[Math.floor(Math.random()*da.length)].e:null}
  function perdi(el,ms){var tm=setTimeout(function(){if(el.parentNode){el.style.opacity='0';setTimeout(function(){el.remove()},1100)}},ms);return tm}
  function lasciaDono(gx,gy,hx,hy){
    var d=document.createElement('div'),c=DONI[Math.floor(Math.random()*DONI.length)];
    d.className='pfm-dono';d.style.left=gx+'px';d.style.top=gy+'px';
    d.innerHTML=dono(c)+'<b style="left:-8px;top:2px;animation-delay:-.2s">✦</b><b style="right:-9px;top:-4px;animation-delay:-.5s">✦</b><b style="right:-5px;bottom:2px;animation-delay:-.7s">✦</b>';
    st.vol.appendChild(d);
    st.doni.push(d);while(st.doni.length>3){var o=st.doni.shift();if(o.parentNode)o.remove()}
    var dx=hx-gx,dy=hy-gy;
    var a=d.animate([{transform:'translate('+dx+'px,'+dy+'px) scale(.3) rotate(-30deg)',opacity:0},
      {transform:'translate('+(dx*.5)+'px,'+(dy*.5-34)+'px) scale(.85) rotate(20deg)',opacity:1,offset:.45},
      {transform:'translate(0,0) scale(1) rotate(0deg)',opacity:1}],{duration:750,easing:'cubic-bezier(.3,.7,.4,1.2)',fill:'backwards'});
    st.anims.push(a);
    perdi(d,32000)}
  function visita(){
    st.t=null;
    if(!st.att['babbo-natale']||RM)return;
    if(st.visita)return;
    if(document.hidden||document.querySelector('.ov'))return pianifica(9000);
    var vw=window.innerWidth,larg=Math.round(Math.min(150,Math.max(104,vw*.36))),h=Math.round(larg*108/220);
    var el=scegli(h);if(!el)return pianifica(6000);
    var r=el.getBoundingClientRect(),sx=window.pageXOffset||0,sy=window.pageYOffset||0;
    var cx=Math.min(Math.max(r.left+r.width*R(.22,.78),larg/2+6),vw-larg/2-6)+sx;
    var ty=r.top+sy,dir=Math.random()<.5?1:-1,gen=st.gen;
    var vol=volo(),b=document.createElement('div');
    b.className='pfm-babbo vola';b.style.width=larg+'px';
    b.innerHTML='<div class="pfm-fl" style="transform:scaleX('+dir+')">'+BABBO+'</div><div class="pfm-bolla"></div>';
    vol.appendChild(b);st.visita=true;
    var X=cx-larg/2,Y=ty-h+3;
    function T(x,y,a){return 'translate('+x+'px,'+y+'px) rotate('+(dir*a)+'deg)'}
    var x0=dir>0?sx-larg-30:sx+vw+30,y0=Math.max(sy+36,Y-R(140,260));
    var fine=function(){if(b.parentNode)b.remove();st.visita=false;pianifica(R(40000,80000))};
    var a1=b.animate([{transform:T(x0,y0,7),offset:0},
      {transform:T((x0+X)/2,y0+(Y-y0)*.4,10),offset:.45},
      {transform:T(X-dir*larg*.4,Y-26,-5),offset:.85},
      {transform:T(X,Y,0),offset:1}],{duration:3000,easing:'cubic-bezier(.25,.1,.3,1)',fill:'forwards'});
    st.anims.push(a1);
    a1.onfinish=function(){
      if(gen!==st.gen)return;
      b.classList.remove('vola');b.classList.add('ciao');
      var bo=b.querySelector('.pfm-bolla');bo.textContent=SALUTI[Math.floor(Math.random()*SALUTI.length)];
      setTimeout(function(){bo.classList.add('on')},150);
      setTimeout(function(){
        if(gen!==st.gen)return;
        var gx=Math.min(Math.max(cx-dir*(larg/2+16),sx+8),sx+vw-42);
        lasciaDono(gx,ty-31,X+larg*(dir>0?.55:.45),Y+h*.45)},700);
      setTimeout(function(){
        if(gen!==st.gen)return;
        bo.classList.remove('on');b.classList.remove('ciao');b.classList.add('vola');
        var x1=dir>0?sx+vw+larg+40:sx-larg-40;
        var a2=b.animate([{transform:T(X,Y,0),offset:0},
          {transform:T(X+dir*larg*.35,Y-26,-8),offset:.3},
          {transform:T(x1,Math.max(sy+10,Y-R(170,300)),-13),offset:1}],{duration:2600,easing:'cubic-bezier(.5,0,.8,.7)',fill:'forwards'});
        st.anims.push(a2);a2.onfinish=function(){if(gen===st.gen)fine()}},4600)}}

  /* ---------- API ---------- */
  function ferma(){
    st.gen++;clearTimeout(st.t);st.t=null;
    if(st.raf){cancelAnimationFrame(st.raf);st.raf=0}
    if(st.onRes){window.removeEventListener('resize',st.onRes);st.onRes=null}
    st.anims.forEach(function(a){try{a.cancel()}catch(e){}});st.anims=[];
    ['pfm-neve','pfm-luci','pfm-volo',ID_ST].forEach(function(i){var e=document.getElementById(i);if(e)e.remove()});
    document.documentElement.classList.remove('pfm-luci');
    st.cv=st.ctx=st.luci=st.vol=null;st.fl=[];st.doni=[];st.att={};st.visita=false}
  function avvia(lista){
    ferma();
    var att={};(lista||[]).forEach(function(x){if(EFFETTI.indexOf(x)>=0)att[x]=1});
    if(!Object.keys(att).length)return;
    var gen=st.gen;
    function vai(){
      if(gen!==st.gen)return;
      st.att=att;stile();
      if(att.neve)avviaNeve();
      if(att.luci)avviaLuci();
      if(att['babbo-natale']&&!RM){volo();pianifica(R(6000,10000))}}
    if(document.body)vai();else document.addEventListener('DOMContentLoaded',vai)}
  function babbo(){if(st.att['babbo-natale']&&!st.visita){clearTimeout(st.t);visita()}}

  window.PFM_FX={avvia:avvia,ferma:ferma,babbo:babbo,effetti:EFFETTI.slice()};
})();
