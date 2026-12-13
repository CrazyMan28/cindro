(function(){
const STEPS=[
 {n:"Wake",ms:3400,say:"Black screen, a point of light breathes, swells into the face, eyes open, particles fly out."},
 {n:"Hello",ms:4200,say:"The face glides into the header, the chat fades in, the first message types itself, chips rise."},
 {n:"Pick a brain",ms:3800,say:"A card rises from the message box (a bottom sheet on Android) with three big tiles."},
 {n:"Sign-in code",ms:4600,say:"The card flips to the code. One button. A ring around the face counts down."},
 {n:"Signed in",ms:3800,say:"The card squishes into a green pill, the face bounces and bursts, the next question comes on its own."},
 {n:"Secure key",ms:4400,say:"A lock card for a key: masked field, goes straight to the vault, Save turns into a check."},
 {n:"You're set",ms:4600,say:"Each item checks off in turn, the face settles, you're in your normal chat."}
];
const face=(cls="",style="")=>`<div class="fr-face ${cls}" style="${style}"><span class="eye l"></span><span class="eye r"></span></div>`;
function ring(n,delay,radius,colour){let s="";for(let i=0;i<n;i++){const a=(360/n)*i+(i%2?8:0);s+=`<i style="--a:${a}deg;--d:${delay+(i%3)*0.04}s;--r:${radius+(i%4)*14}px;--c:${colour}"></i>`}return s}
const prog=(done,now,pop)=>`<div class="fr-prog" title="You · Brain · Phone · Laptop · Connections">${[0,1,2,3,4].map(i=>`<span class="${i<done?"ok":i===now?"now":""}${i===pop?" pop":""}"></span>`).join("")}</div>`;
const head=(act,p,opts={})=>`<div class="fr-head">${face(opts.cls||"",opts.style||"")}<div class="fr-who"><b>Cindro</b><span class="fr-act">${act}</span></div>${opts.prog||""}${opts.burst?`<div class="fr-burst">${ring(14,.3,p==="droid"?52:64,"#7ef0b0")}</div>`:""}</div>`;
const bot=(t,typed)=>`<div class="fr-msg bot">${face()}<div class="t${typed?" fr-typing":""}" ${typed?`data-type="${t.replace(/"/g,"&quot;")}"`:""}>${typed?"":t}</div></div>`;
const me=t=>`<div class="fr-msg me">${t}</div>`;
const chips=(list,hot,base=0)=>`<div class="fr-chips">${list.map((c,i)=>`<span class="${i===hot?"hot":""}" style="animation-delay:${base+i*0.07}s">${c}</span>`).join("")}</div>`;
const compose=`<div class="fr-compose">Message Cindro</div>`;
const HELLO="Hi, I'm Cindro. Let's get you set up. It takes about two minutes.";
function card(p,inner,extra=""){return p==="droid"?`<div class="fr-scrim"></div><div class="fr-card fr-sheet ${extra}">${inner}</div>`:`<div class="fr-card ${extra}">${inner}</div>`}
function tiles(){return `<h5>Which brain should I think with?</h5><div class="fr-tiles">
 <div class="fr-tile pick" style="animation-delay:.15s"><span class="ic" style="background:#16352a;color:#7ef0b0">&#10022;</span>ChatGPT</div>
 <div class="fr-tile" style="animation-delay:.22s"><span class="ic" style="background:#3a2416;color:#ffb27a">&#10038;</span>Claude</div>
 <div class="fr-tile" style="animation-delay:.29s"><span class="ic" style="background:#232742;color:#9fb4ff">&#9919;</span>API key</div></div>`}
function code(){const c="KD4R-9QX2";return `<h5>Sign in to ChatGPT</h5><div class="fr-codewrap"><div class="fr-timer"><svg viewBox="0 0 52 52"><circle class="bg" cx="26" cy="26" r="24"/><circle class="fg" cx="26" cy="26" r="24"/></svg>${face()}</div>
<div><div class="fr-code">${[...c].map((ch,i)=>`<i style="animation-delay:${.35+i*.07}s">${ch}</i>`).join("")}</div><div class="fr-wait">Waiting for you in ChatGPT</div></div></div><span class="fr-btn">&#10697; Copy and open</span>`}
function key(){const dots=14;return `<h5>Phone calls need a Mistral key</h5><div class="fr-field"><span class="lock">&#128274;</span>${Array.from({length:dots},(_,i)=>`<b style="animation-delay:${.5+i*.08}s">&bull;</b>`).join("")}</div>
<div class="fr-note">Goes straight to Cindro's vault. I never see it.</div><div class="fr-save"><span class="a">Save</span><span class="b">&#10003; Saved</span></div>`}
function done(){const rows=[["Brain","ChatGPT · gpt-5.5"],["Phone calls","Mistral"],["Laptop","Skipped"],["GitHub","Connected"],["Morning brief","8:00"]];return `<h5>You're set</h5><div class="fr-list">${rows.map((r,i)=>`<div style="animation-delay:${.3+i*.22}s"><u>${r[1]==="Skipped"?"&ndash;":"&#10003;"}</u>${r[0]}<s>${r[1]}</s></div>`).join("")}</div>`}
function screen(p,s){
 const dx=p==="droid"?"90px":"230px",dy=p==="droid"?"220px":"190px";
 if(s===0)return `<div class="fr-wake"><div class="fr-glow"></div><div class="fr-spark"></div><div class="fr-ring">${ring(18,1.55,p==="droid"?110:150,"#8fb0ff")}</div>${face()}<div class="fr-name">Cindro</div><div class="fr-skip">Tap to skip</div></div>`;
 if(s===1)return head("Setting things up",p,{cls:"fr-dock",style:`--dx:${dx};--dy:${dy}`})+`<div class="fr-body fr-fadein">${bot(HELLO,true)}${chips(["Let's go","Later"],-1,2.6)}</div>`+`<div class="fr-fadein">${compose}</div>`;
 const H=(act,o)=>head(act,p,o);
 if(s===2)return H("Setting things up · brain",{prog:prog(1,1)})+`<div class="fr-body">${bot(HELLO)}${me("Let's go")}${p==="desk"?card(p,tiles()):""}</div>${compose}${p==="droid"?card(p,tiles()):""}`;
 if(s===3)return H("Waiting for ChatGPT",{prog:prog(1,1)})+`<div class="fr-body">${bot(HELLO)}${me("Let's go")}${p==="desk"?card(p,code(),"fr-flip"):""}</div>${compose}${p==="droid"?card(p,code(),"fr-flip"):""}`;
 if(s===4)return H("Signed in",{cls:"fr-bounce",prog:prog(2,2,1),burst:true})+`<div class="fr-body">${me("Let's go")}<div class="fr-pill">&#10003; Signed in · ChatGPT</div>${bot("I'm in. Want me to answer phone calls for you too?",true)}${chips(["Set up my phone","Not now"],0,2.1)}</div>${compose}`;
 if(s===5)return H("Setting up your phone",{prog:prog(2,2)})+`<div class="fr-body"><div class="fr-pill" style="animation:none">&#10003; Signed in · ChatGPT</div>${me("Set up my phone")}${p==="desk"?card(p,key()):""}</div>${compose}${p==="droid"?card(p,key()):""}`;
 return H("Ready",{prog:prog(5,-1,4)})+`<div class="fr-body">${me("Skip the laptop for now")}${p==="desk"?`<div class="fr-card">${done()}</div>`:`<div class="fr-card">${done()}</div>`}${chips(["Show me around","Start a task"],-1,1.6)}</div>${compose}`;
}
const desk=document.getElementById("frDesk"),droid=document.getElementById("frDroid"),bar=document.getElementById("frSteps"),now=document.getElementById("frNow"),playBtn=document.getElementById("frPlay");
if(!desk)return;
let step=0,timer=null,playing=true,typers=[];
bar.innerHTML=STEPS.map((s,i)=>`<button type="button" data-i="${i}">${i+1}. ${s.n}</button>`).join("");
bar.addEventListener("click",e=>{const b=e.target.closest("button");if(!b)return;go(+b.dataset.i)});
playBtn.addEventListener("click",()=>{playing=!playing;playBtn.textContent=playing?"Pause":"Play";if(playing)schedule();else clearTimeout(timer)});
const reduce=matchMedia("(prefers-reduced-motion: reduce)").matches;
function type(root){root.querySelectorAll("[data-type]").forEach(el=>{const t=el.dataset.type;if(reduce){el.textContent=t;el.classList.remove("fr-typing");return}let i=0;const d=step===1?700:250;const h=setTimeout(function tick(){el.textContent=t.slice(0,++i);if(i<t.length)typers.push(setTimeout(tick,22));else el.classList.remove("fr-typing")},d);typers.push(h)})}
function go(i){step=i;typers.forEach(clearTimeout);typers=[];desk.innerHTML=screen("desk",i);droid.innerHTML=screen("droid",i);type(desk);type(droid);
 [...bar.children].forEach((b,j)=>b.toggleAttribute("aria-current",false)||(j===i&&b.setAttribute("aria-current","step")));
 now.textContent=STEPS[i].say;clearTimeout(timer);if(playing)schedule()}
function schedule(){clearTimeout(timer);timer=setTimeout(()=>go((step+1)%STEPS.length),STEPS[step].ms)}
const io=new IntersectionObserver(es=>es.forEach(e=>{if(e.isIntersecting&&playing&&!timer)go(0)}),{threshold:.2});
go(0);clearTimeout(timer);timer=null;io.observe(desk);
})();
