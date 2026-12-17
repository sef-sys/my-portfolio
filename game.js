/* "Play a game": a tiny air-hockey table. Every goal Yousef scores on you shows something about him. */
(function(){
const FACTS=[
 {img:'b-sim',t:'My AI trades on paper',d:'Claude runs a 5,000 SAR paper fund on the Saudi market by itself. +5.38% in 29 trading days.',to:'#ai'},
 {img:'opti-payday',t:'Card spending jumps 25% in payday week',d:'My own analysis of four and a half years of SAMA card data.',to:'#research'},
 {img:'wahm-installation',t:'WAHM',d:'An eyewear brand I invented. The store is a gallery, and that stone camel holds the sunglasses.',to:'work/wahm/'},
 {img:'albaik-post2',t:'ALBAIK 1, Hunger 0',d:'My Halftime Box concept for a real brand: order at kickoff, eat at halftime. Not affiliated.',to:'work/albaik/'},
 {img:'wns-home',t:'A water store, found on Google',d:'I built the website from zero and ran its Google profile: views up 123%, calls up 112%.',to:'#web'},
 {img:'moss-snap',t:'MOSS',d:'A cookie and matcha bar I made up, down to the box, the cups and the loyalty card.',to:'work/moss/'},
 {img:'opti-top-poster',t:'51K+ views, zero ads',d:'Opti, my research page for Saudi small businesses, all organic since October 2026.',to:'#ai'},
 {img:'sadu-post1',t:'Sadu House',d:'Scent does not show on a screen, so every Sadu weave pattern became a person on your gift list.',to:'work/sadu/'},
 {img:'b-rank',t:'253 Saudi stocks, ranked',d:'A tool I built that scores every TASI stock from 0 to 100.',to:'#ai'},
 {img:'dfy-plan',t:'I priced a startup',d:'Detailing For You: full details from $200 and a monthly plan from $80 that turns one visit into repeat revenue.',to:'#biz'},
 {img:'ucf-peko',t:'Peko Peko',d:'A UCF survey for a croffle pop-up: 150 responses, interest 8.56 out of 10.',to:'#ucf'},
 {img:'wrapped',t:'One joke did 82% of my year',d:'A joke post got 35,061 of my 42,661 LinkedIn impressions this year. The serious ones never stood a chance.',to:'#ai'},
 {img:null,t:'Two native languages',d:'Arabic and English. Nothing I write reads like a translation.',to:'#cv'},
 {img:null,t:'Be delusional',d:'My motto. Delusional enough to start, serious enough to finish.',to:'#hi'}];
const WIN=5,W=360,H=600,GOAL=150,PR=26,PK=14;
const css=`.gbtn{position:fixed;top:9px;right:max(5vw,16px);z-index:42;background:#FFF1B8;color:#0d0d12;border:3px solid #0d0d12;border-radius:99px;padding:6px 16px 7px;font:900 16px/1 Archivo,system-ui,sans-serif;font-variation-settings:"wdth" 80;letter-spacing:.02em;cursor:pointer;box-shadow:3px 3px 0 #0d0d12;transition:transform .15s}
.gbtn:hover{transform:translate(-1px,-1px) rotate(-2deg);box-shadow:5px 5px 0 #0d0d12}
nav.top>span{margin-right:170px}
@media(max-width:700px){.gbtn{top:auto;bottom:66px;right:12px;font-size:14px;padding:6px 12px}nav.top>span{margin-right:0}}
.gm{position:fixed;inset:0;z-index:100000;background:rgba(13,13,18,.82);display:grid;place-items:center;padding:10px}
@media(min-width:1000px){.gm{zoom:1.25}}
.gm .tbl{position:relative;height:min(86vh,720px);aspect-ratio:3/5;max-width:96vw}
.gm canvas{width:100%;height:100%;display:block;border-radius:22px;touch-action:none;cursor:none;box-shadow:0 30px 80px rgba(0,0,0,.5)}
.gm .sc{position:absolute;left:50%;top:-34px;transform:translateX(-50%);white-space:nowrap;font:900 18px/1.2 Archivo,system-ui,sans-serif;color:#FFF1B8;text-align:center;pointer-events:none;opacity:.9}
.gm .x{cursor:pointer!important;position:absolute;top:-6px;right:-6px;width:44px;height:44px;border-radius:50%;border:3px solid #0d0d12;background:#FFF1B8;font:900 18px system-ui;cursor:pointer;z-index:3}
.gm .card{position:absolute;inset:14px;border-radius:18px;background:#FFF1B8;color:#0d0d12;display:none;flex-direction:column;padding:18px;gap:10px;font-family:Archivo,system-ui,sans-serif;z-index:2;overflow:auto}
.gm .card.on{display:flex}
.gm .card small{font-weight:900;letter-spacing:.06em;color:#d81b6a}
.gm .card h3{margin:0;font-size:28px;line-height:1;font-weight:900;font-variation-settings:"wdth" 75}
.gm .card img{width:100%;max-height:44%;object-fit:cover;border-radius:12px;border:3px solid #0d0d12}
.gm .card p{margin:0;font-size:17px;line-height:1.35}
.gm .card .row2{display:flex;gap:8px;flex-wrap:wrap;margin-top:auto}
.gm .card button,.gm .card a{min-height:46px;padding:10px 18px;border-radius:99px;border:3px solid #0d0d12;font:900 16px Archivo,system-ui,sans-serif;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center}
.gm .card .go{background:#1f3bff;color:#fff;border-color:#1f3bff}.gm .card a{background:none;color:#0d0d12}`;
let st;function addCSS(){if(st)return;st=document.createElement('style');st.textContent=css;document.head.append(st)}
let ov,cv,cx,card,scoreEl,raf=0,running=false,order=[],fi=0;
let me,ai,pk,score;
const S=n=>window.SFX&&SFX[n]&&SFX[n]();
function reset(toward){pk={x:W/2,y:H/2,vx:(Math.random()-.5)*2,vy:toward*2.2};}
function newGame(){me={x:W/2,y:H-70,tx:W/2,ty:H-70,vx:0,vy:0};ai={x:W/2,y:70,vx:0,vy:0};score={me:0,ai:0};reset(1);upd()}
function upd(){scoreEl.innerHTML=`YOU ${score.me} · ${score.ai} YOUSEF`}
function open(){addCSS();if(!ov){build()}document.body.append(ov);newGame();order=[...FACTS].sort(()=>Math.random()-.5);fi=0;card.classList.remove('on');running=true;S('pop');loop();ov.querySelector('.x').focus();addEventListener('keydown',key)}
function close(){running=false;cancelAnimationFrame(raf);ov.remove();removeEventListener('keydown',key);S('close')}
function key(e){if(e.key==='Escape')close()}
function build(){ov=document.createElement('div');ov.className='gm';ov.setAttribute('role','dialog');ov.setAttribute('aria-modal','true');ov.setAttribute('aria-label','Air hockey game');
 ov.innerHTML=`<div class="tbl"><canvas width="${W*2}" height="${H*2}" aria-label="Air hockey table. Move your paddle with the mouse or your finger."></canvas><div class="sc"></div><div class="card" aria-live="polite"></div><button class="x" aria-label="Close the game">✕</button></div>`;
 cv=ov.querySelector('canvas');cx=cv.getContext('2d');cx.scale(2,2);card=ov.querySelector('.card');scoreEl=ov.querySelector('.sc');
 ov.querySelector('.x').onclick=close;
 const mv=e=>{const r=cv.getBoundingClientRect();me.tx=(e.clientX-r.left)/r.width*W;me.ty=(e.clientY-r.top)/r.height*H};
 ov.addEventListener('pointermove',mv);cv.addEventListener('pointerdown',e=>{cv.setPointerCapture(e.pointerId);mv(e)});
 card.addEventListener('click',e=>{const b=e.target.closest('[data-a]');if(!b)return;const a=b.dataset.a;
  if(a==='go'){card.classList.remove('on');if(score.ai>=WIN||score.me>=WIN)newGame();running=true;loop()}
  if(a==='see'){close()}})}
function showFact(){const f=order[fi++%order.length];running=false;S('chime');
 card.innerHTML=`<small>GOAL FOR YOUSEF · ${score.ai} / ${WIN}</small><h3>${f.t}</h3>${f.img?`<img src="a/${f.img}.jpg" alt="">`:''}<p>${f.d}</p><div class="row2"><button class="go" data-a="go">Keep playing</button><a href="${f.to}" data-a="see">See it</a></div>`;card.classList.add('on');card.querySelector('.go').focus()}
function showEnd(won){running=false;S(won?'coin':'thud');
 card.innerHTML=won?`<small>FINAL · YOU ${score.me}, YOUSEF ${score.ai}</small><h3>You beat me.</h3><p>Fair. Come say hi anyway, I want a rematch.</p><div class="row2"><button class="go" data-a="go">Rematch</button><a href="mailto:yalhamori@gmail.com" data-a="see">Say hi</a></div>`
 :`<small>FINAL · YOUSEF ${score.ai}, YOU ${score.me}</small><h3>Yousef wins.</h3><p>Delusional enough to start, serious enough to finish. Now you know a bit more about him. Say hi?</p><div class="row2"><button class="go" data-a="go">Rematch</button><a href="mailto:yalhamori@gmail.com" data-a="see">Say hi</a></div>`;card.classList.add('on');card.querySelector('.go').focus()}
function hit(p,ex=0){const dx=pk.x-p.x,dy=pk.y-p.y,d=Math.hypot(dx,dy),m=PR+PK+ex;if(d<m&&d>0){const nx=dx/d,ny=dy/d;pk.x=p.x+nx*m;pk.y=p.y+ny*m;
 const rv=(pk.vx-p.vx)*nx+(pk.vy-p.vy)*ny;if(rv<0){pk.vx-=1.9*rv*nx;pk.vy-=1.9*rv*ny}pk.vx+=p.vx*.35;pk.vy+=p.vy*.35;
 const sp=Math.hypot(pk.vx,pk.vy),mx=p===ai?17:14;if(sp>mx){pk.vx*=mx/sp;pk.vy*=mx/sp}S('tap')}}
function step(){
 // me
 let tx=Math.max(PR,Math.min(W-PR,me.tx)),ty=Math.max(H/2+PR,Math.min(H-PR,me.ty));
 let dx=tx-me.x,dy=ty-me.y,dd=Math.hypot(dx,dy),ms=16;if(dd>ms){dx*=ms/dd;dy*=ms/dd}me.vx=dx;me.vy=dy;me.x+=dx;me.y+=dy;
 // ai: chase the puck in its half, otherwise go home
 let gx,gy;
 if(pk.y<H/2+30&&!(pk.vy>3&&pk.y>ai.y)){ // attack: get behind the puck on the line to the player's goal and drive through it
  const tx2=W/2-pk.x,ty2=H-pk.y,tl=Math.hypot(tx2,ty2)||1,ux=tx2/tl,uy=ty2/tl;
  const rx=ai.x-pk.x,ry=ai.y-pk.y,along=rx*ux+ry*uy,side=Math.abs(rx*uy-ry*ux);
  if(along<-(PR*.6)&&side<PR*.7){gx=pk.x+ux*40;gy=pk.y+uy*40} // lined up: drive through the puck
  else{gx=pk.x-ux*(PR+PK+4);gy=pk.y-uy*(PR+PK+4)}
 }else{ // defend: sit in front of the goal, on the puck's predicted line
  let px=pk.x;if(pk.vy<-.2){const t=(pk.y-60)/-pk.vy;px=pk.x+pk.vx*t;while(px<0||px>W){px=px<0?-px:2*W-px}}
  gx=Math.max(W/2-GOAL/2-6,Math.min(W/2+GOAL/2+6,px));gy=56}
 gy=Math.max(PR,Math.min(H/2-PR,gy));
 let ax=gx-ai.x,ay=gy-ai.y,ad=Math.hypot(ax,ay),as=Math.min(11,7.2+score.me*.7);if(ad>as){ax*=as/ad;ay*=as/ad}ai.vx=ax;ai.vy=ay;ai.x+=ax;ai.y+=ay;
 // puck
 pk.x+=pk.vx;pk.y+=pk.vy;pk.vx*=.992;pk.vy*=.992;
 if(pk.x<PK){pk.x=PK;pk.vx=-pk.vx}if(pk.x>W-PK){pk.x=W-PK;pk.vx=-pk.vx}
 const inGoal=Math.abs(pk.x-W/2)<GOAL/2;
 if(pk.y<PK&&!inGoal){pk.y=PK;pk.vy=-pk.vy}if(pk.y>H-PK&&!inGoal){pk.y=H-PK;pk.vy=-pk.vy}
 hit(me);hit(ai,5);
 if(Math.hypot(pk.vx,pk.vy)<.25&&Math.abs(pk.y-H/2)<4)pk.vy+=.3;
 if(pk.y<-PK){score.me++;upd();S('coin');if(score.me>=WIN)return showEnd(true);reset(-1)}
 if(pk.y>H+PK){score.ai++;upd();reset(1);if(score.ai>=WIN)return showEnd(false);showFact()}}
function star(x,y,r,a){cx.save();cx.translate(x,y);cx.rotate(a);cx.beginPath();for(let i=0;i<16;i++){const rr=i%2?r*.45:r,t=i*Math.PI/8;cx.lineTo(Math.cos(t)*rr,Math.sin(t)*rr)}cx.closePath();cx.fillStyle='#FFF1B8';cx.fill();cx.lineWidth=2.5;cx.strokeStyle='#0d0d12';cx.stroke();cx.restore()}
let spin=0;function draw(){cx.fillStyle='#1f3bff';cx.fillRect(0,0,W,H);cx.strokeStyle='rgba(255,255,255,.55)';cx.lineWidth=3;
 cx.beginPath();cx.moveTo(0,H/2);cx.lineTo(W,H/2);cx.stroke();cx.beginPath();cx.arc(W/2,H/2,56,0,7);cx.stroke();
 cx.fillStyle='#d81b6a';cx.fillRect(W/2-GOAL/2,0,GOAL,6);cx.fillRect(W/2-GOAL/2,H-6,GOAL,6);
 cx.font='900 13px Archivo,system-ui';cx.fillStyle='rgba(255,255,255,.7)';cx.textAlign='center';cx.fillText('YOUSEF',W/2,24);cx.fillText('YOU',W/2,H-14);
 const pad=(p,c)=>{cx.beginPath();cx.arc(p.x,p.y,PR,0,7);cx.fillStyle=c;cx.fill();cx.lineWidth=3;cx.strokeStyle='#0d0d12';cx.stroke();cx.beginPath();cx.arc(p.x,p.y,PR*.45,0,7);cx.fillStyle='rgba(255,255,255,.35)';cx.fill()};
 pad(ai,'#9d174d');pad(me,'#d81b6a');spin+=(Math.abs(pk.vx)+Math.abs(pk.vy))*.02;star(pk.x,pk.y,PK+4,spin)}
function loop(){if(!running){draw();return}step();draw();raf=requestAnimationFrame(loop)}
function init(){addCSS();const b=document.createElement('button');b.className='gbtn';b.type='button';b.textContent='▶ PLAY A GAME';b.onclick=open;document.body.append(b)}
document.readyState==='loading'?document.addEventListener('DOMContentLoaded',init):init();
window.YGame={open,close};
})();
