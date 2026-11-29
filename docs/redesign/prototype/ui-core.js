/* Shared UI: icons, bot faces, device frames, live bot desktops, common cards. */
const ICONS = {
  home:'M3 11.5 12 4l9 7.5M5.5 10v9.5h13V10',
  chat:'M4 5h16v11H9l-5 4z',
  team:'M8.5 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM2.5 20c.6-3.4 3-5.5 6-5.5s5.4 2.1 6 5.5M16 4.3a3.5 3.5 0 0 1 0 6.4M18 14.8c2 .8 3.2 2.6 3.5 5.2',
  desk:'M3 4.5h18v12H3zM8.5 20h7M12 16.5V20',
  plans:'M4 6h10M4 12h16M4 18h7M18 4v4M16 6h4',
  inbox:'M3 13.5h5l1.5 2.5h5l1.5-2.5h5M5.5 5h13L21 13.5V19H3v-5.5z',
  search:'M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13ZM15.5 15.5 20 20',
  gear:'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM19.4 13.5l1.6 1.2-2 3.4-1.9-.7a7 7 0 0 1-2 1.2l-.3 2h-4l-.3-2a7 7 0 0 1-2-1.2l-1.9.7-2-3.4 1.6-1.2a7 7 0 0 1 0-3l-1.6-1.2 2-3.4 1.9.7a7 7 0 0 1 2-1.2l.3-2h4l.3 2a7 7 0 0 1 2 1.2l1.9-.7 2 3.4-1.6 1.2a7 7 0 0 1 0 3Z',
  mic:'M12 3.5a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0v-5a3 3 0 0 1 3-3ZM6 11a6 6 0 0 0 12 0M12 17v3.5',
  send:'M12 19V5M6 11l6-6 6 6',
  plus:'M12 5v14M5 12h14', x:'M6 6l12 12M18 6 6 18', check:'M5 12.5l4.5 4.5L19 7.5',
  right:'M9 5l7 7-7 7', left:'M15 5l-7 7 7 7', down:'M5 9l7 7 7-7',
  alert:'M12 4 2.5 20h19zM12 10v4.5M12 17.5v.5', lock:'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3',
  bolt:'M13 3 5 13.5h6L10 21l8-10.5h-6z', phone:'M8 3h8a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM11 18h2',
  laptop:'M5 5h14v10H5zM3 19h18', server:'M4 4h16v6H4zM4 14h16v6H4zM8 7h.01M8 17h.01',
  play:'M7 5v14l12-7z', pause:'M8 5v14M16 5v14', stop:'M6 6h12v12H6z', refresh:'M20 11a8 8 0 1 0-2.3 5.7M20 5v6h-6',
  pr:'M6 3v12M6 15a3 3 0 1 0 0 6 3 3 0 0 0 0-6ZM6 3a3 3 0 1 0 0 0ZM18 9v6M18 15a3 3 0 1 0 0 6 3 3 0 0 0 0-6ZM18 9c0-3-2-4-5-4h-2M13 3l-2 2 2 2',
  file:'M6 3h8l4 4v14H6zM14 3v4h4', folder:'M3 6h6l2 2h10v11H3z',
  shield:'M12 3 4 6v6c0 4.5 3.4 8 8 9 4.6-1 8-4.5 8-9V6z', cpu:'M7 7h10v10H7zM10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4',
  brain:'M9 4a3 3 0 0 0-3 3 3 3 0 0 0-2 5 3 3 0 0 0 2 5 3 3 0 0 0 6 1V5a2 2 0 0 0-3-1ZM15 4a3 3 0 0 1 3 3 3 3 0 0 1 2 5 3 3 0 0 1-2 5 3 3 0 0 1-6 1',
  spark:'M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6',
  eye:'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12ZM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z',
  hand:'M8 12V5.5a1.5 1.5 0 0 1 3 0V11M11 10V4.5a1.5 1.5 0 0 1 3 0V11M14 10.5V6a1.5 1.5 0 0 1 3 0v8a7 7 0 0 1-7 7h-.5a6 6 0 0 1-4.6-2.2L3 16.2a1.5 1.5 0 0 1 2.3-1.9L8 16',
  wifi:'M2.5 9a14 14 0 0 1 19 0M5.5 12.5a9.5 9.5 0 0 1 13 0M8.5 16a5 5 0 0 1 7 0M12 19.5h.01',
  battery:'M3 8h15v8H3zM20 10.5v3', clock:'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 7v5l3 2',
  cal:'M4 5h16v15H4zM4 10h16M8 3v4M16 3v4', book:'M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2zM4 19V5',
  term:'M4 5h16v14H4zM7.5 10l3 2.5-3 2.5M12.5 15H16', key:'M14 10a4 4 0 1 0-1.2 2.8L20 20M17 17l2-2',
  layers:'M12 3 2.5 8 12 13l9.5-5zM2.5 12.5 12 17.5l9.5-5M2.5 16.5 12 21.5l9.5-5',
  link:'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  moon:'M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5Z', power:'M12 3v8M6.3 6.5a8 8 0 1 0 11.4 0',
  grid:'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z', more:'M5 12h.01M12 12h.01M19 12h.01',
  sliders:'M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0M14 4v4M8 10v4M16 16v4',
  flow:'M5 5h5v5H5zM14 14h5v5h-5zM7.5 10v4a2 2 0 0 0 2 2H14', gauge:'M12 21a9 9 0 1 1 9-9M12 12l5-4',
  backup:'M4 7c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3ZM4 7v10c0 1.7 3.6 3 8 3s8-1.3 8-3V7M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3',
  share:'M12 15V4M8 8l4-4 4 4M5 13v7h14v-7', fingerprint:'M7 11a5 5 0 0 1 10 0v2M5 15c0-2 .5-3 .5-4M12 11v4c0 3-1 5-2 6M15 13c0 3-.5 5-1.5 7M9 13v2c0 2-.5 3.5-1.5 5M19 14c0 2-.5 4-1 5',
  keyboard:'M3 6h18v12H3zM7 10h.01M11 10h.01M15 10h.01M7 14h10', stack:'M4 7h16M4 12h16M4 17h16',
  graph:'M5 19l4-8 4 4 6-10', dot3:'M12 5h.01M12 12h.01M12 19h.01', branch:'M6 3v18M18 6a3 3 0 1 0 0 0ZM18 9c0 4-6 4-12 7',
};
function I(name, size=18, sw=1.7){ return html`<svg width=${size} height=${size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width=${sw} stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d=${ICONS[name]||ICONS.dot3}/></svg>`; }

/* ── Bot face ── */
function Face({b, state, size=40, track=false, cls=''}){
  if(typeof b==='string') b = bot(b);
  const st = state || b.state || 'idle';
  const c = b.color; const d = ((b.id||'x').charCodeAt(0)%7)*0.37; const gid='g'+(b.id||'x').replace(/\W/g,'')+(c||'').replace('#','');
  const shapePath = b.shape==='circle' ? null : b.shape==='hex' ? 'M50,7 L88,28.5 L88,71.5 L50,93 L12,71.5 L12,28.5 Z' : b.shape==='shield' ? 'M50 7 L87 19 V49 C87 71 71 86 50 93 C29 86 13 71 13 49 V19 Z' : null;
  const head = b.shape==='circle' ? html`<circle class="head" cx="50" cy="50" r="42" fill=${`url(#${gid})`}/>` : shapePath ? html`<path class="head" d=${shapePath} fill=${`url(#${gid})`}/>` : html`<rect class="head" x="9" y="9" width="82" height="82" rx="28" fill=${`url(#${gid})`}/>`;
  const ey = 47; const wide = st==='surprised'||st==='alert';
  const glint = (cx,cy) => html`<circle class="glint" cx=${cx} cy=${cy} r="1.8"/>`;
  let eyes;
  if(st==='happy') eyes = html`<path class="arc" d="M29 51 Q36 40 43 51"/><path class="arc" d="M57 51 Q64 40 71 51"/>`;
  else if(st==='sleeping') eyes = html`<path class="arc" d="M29 48 Q36 53 43 48" style="stroke-width:3.4"/><path class="arc" d="M57 48 Q64 53 71 48" style="stroke-width:3.4"/>`;
  else if(b.eyes==='visor') eyes = html`<rect class="eye" x="24" y=${ey-(wide?9:7)} width="52" height=${wide?18:14} rx="7" style=${`--d:${d}s`}/><rect class="visor-glow" x="28" y=${ey-3} width="12" height="5" rx="2.5"/>`;
  else if(b.eyes==='dot') eyes = html`<circle class="eye" cx="36" cy=${ey} r=${wide?8.5:6.5} style=${`--d:${d}s`}/><circle class="eye" cx="64" cy=${ey} r=${wide?8.5:6.5} style=${`--d:${d}s`}/>${glint(38,ey-2.5)}${glint(66,ey-2.5)}`;
  else if(b.eyes==='ring') eyes = html`<circle class="eye ring" cx="36" cy=${ey} r=${wide?9.5:7.5} style=${`--d:${d}s`}/><circle class="eye ring" cx="64" cy=${ey} r=${wide?9.5:7.5} style=${`--d:${d}s`}/><circle class="pupil" cx="36" cy=${ey} r="2.6"/><circle class="pupil" cx="64" cy=${ey} r="2.6"/>`;
  else eyes = html`<rect class="eye" x=${wide?30:31} y=${ey-(wide?12:10)} width=${wide?12:10} height=${wide?24:20} rx="6" style=${`--d:${d}s`}/><rect class="eye" x=${wide?58:59} y=${ey-(wide?12:10)} width=${wide?12:10} height=${wide?24:20} rx="6" style=${`--d:${d}s`}/>${glint(37.5,ey-5)}${glint(65.5,ey-5)}`;
  const deco = [];
  if(b.anim==='orbit') deco.push(html`<g class="orbit"><circle cx="50" cy="3" r="3.2"/></g>`);
  if(b.anim==='sparks') deco.push(html`<g><circle class="spark" cx="78" cy="22" r="2" style="--sx:6px"/><circle class="spark" cx="22" cy="24" r="1.8" style="--sx:-5px"/><circle class="spark" cx="70" cy="14" r="1.5" style="--sx:3px"/></g>`);
  if(b.anim==='pulse') deco.push(html`<circle class="pulse-ring" cx="50" cy="50" r="44"/>`);
  if(b.anim==='heartbeat') deco.push(html`<circle class="pulse-ring hb" cx="50" cy="50" r="44"/>`);
  if(b.anim==='scan') deco.push(html`<rect class="scanline" x="18" y="49" width="64" height="2.2" rx="1"/>`);
  if(b.anim==='pixel') deco.push(html`<g class="pixels"><rect x="20" y="70" width="4" height="4"/><rect x="26" y="74" width="4" height="4"/><rect x="70" y="72" width="4" height="4"/><rect x="76" y="68" width="4" height="4"/></g>`);
  if(b.anim==='glitch' && b.eyes!=='visor') deco.push(html`<g class="ghost-eye" transform="translate(3 -1)"><circle cx="36" cy=${ey} r="6" fill="#ff5a8a"/><circle cx="64" cy=${ey} r="6" fill="#5ad1ff"/></g>`);
  const acc = b.acc==='antenna' ? html`<g class="acc antenna"><path d="M50 9 V-4" /><circle class="tip" cx="50" cy="-6" r="3.6"/></g>`
    : b.acc==='ears' ? html`<g class="acc ears"><rect x="2" y="40" width="6" height="18" rx="3"/><rect x="92" y="40" width="6" height="18" rx="3"/></g>`
    : b.acc==='halo' ? html`<ellipse class="acc halo" cx="50" cy="-2" rx="22" ry="5"/>` : null;
  return html`<svg class=${`bf st-${st} an-${b.anim} ${track?'track':''} ${cls}`} width=${size} height=${size} viewBox="0 0 100 100" style=${`--c:${c};--gd:${d*1.7}s`} role="img" aria-label=${`${b.name}, ${st}`}>
    <defs><radialGradient id=${gid} cx="38%" cy="28%" r="80%"><stop offset="0%" stop-color=${c} stop-opacity=".16"/><stop offset="45%" stop-color="#121216"/><stop offset="100%" stop-color="#070709"/></radialGradient></defs>
    ${st==='working' ? html`<circle class="work-ring" cx="50" cy="50" r="48"/>` : null}
    ${st==='listening' ? html`<circle class="listen-ring" cx="50" cy="50" r="44"/><circle class="listen-ring b" cx="50" cy="50" r="44"/>` : null}
    ${st==='alert' ? html`<circle class="alert-ring" cx="50" cy="50" r="46"/>` : null}
    <g class="body"><g class="headg">${acc}${head}<path class="spec" d="M24 20 Q38 12 54 14" />${deco}
      <g class="trk"><g class="glance"><g class="eyes">${eyes}</g></g></g>
      ${st==='happy' ? html`<circle class="cheek" cx="27" cy="62" r="5"/><circle class="cheek" cx="73" cy="62" r="5"/>` : null}
      ${st==='talking' ? html`<g class="mouth"><rect x="40" y="68" width="4" height="6" rx="2"/><rect x="48" y="66" width="4" height="9" rx="2"/><rect x="56" y="68" width="4" height="6" rx="2"/></g>` : null}
      ${st==='happy' ? html`<path class="arc" d="M42 67 Q50 73 58 67" style="stroke-width:3"/>` : null}
      ${st==='surprised' ? html`<ellipse class="mouth-o" cx="50" cy="70" rx="4" ry="5"/>` : null}
      ${st==='thinking' ? html`<g class="think-dots"><circle cx="72" cy="20" r="2.4"/><circle cx="80" cy="14" r="2.8"/><circle cx="89" cy="7" r="3.2"/></g>` : null}
      ${st==='blocked' ? html`<circle class="badge" cx="83" cy="17" r="7"/>` : null}
      ${st==='sleeping' ? html`<g class="zz"><text x="72" y="26">z</text><text x="78" y="20">z</text></g>` : null}
    </g></g>
  </svg>`;
}
const STATE_WORD = {surprised:'Surprised', idle:'Idle', listening:'Listening', thinking:'Thinking', talking:'Talking', working:'Working', happy:'Done', blocked:'Needs you', alert:'Urgent', sleeping:'Paused', offline:'Offline'};

/* ── Scaled native-size frame ── */
function Scaled({w, h, maxH, maxW, children}){
  const ref = useRef(); const [s, setS] = useState(0.5);
  useEffect(()=>{ const el=ref.current; const fit=()=>{ const pw = el.parentElement.clientWidth; let sc = Math.min(1, pw / w, (maxW||9999)/w); if(maxH) sc = Math.min(sc, maxH / h); setS(sc); }; fit(); const ro=new ResizeObserver(fit); ro.observe(el.parentElement); window.addEventListener('resize', fit); return ()=>{ ro.disconnect(); window.removeEventListener('resize', fit); }; },[w,h,maxH,maxW]);
  return html`<div ref=${ref} class="scaled" style=${`width:${w*s}px;height:${h*s}px`}><div class="native" style=${`width:${w}px;height:${h}px;transform:scale(${s})`}>${children}</div></div>`;
}
function LaptopFrame({maxH=640, maxW}){
  const W=1280, H=800, pad=28;
  return html`<div style="width:100%;display:flex;flex-direction:column;align-items:center">
    <${Scaled} w=${W+pad} h=${H+pad+30} maxH=${maxH} maxW=${maxW}>
      <div style=${`width:${W+pad}px`}><div class="laptop-frame"><div class="screen" style=${`width:${W}px;height:${H}px`}><${DeskApp}/></div></div><div class="laptop-base"></div></div>
    <//></div>`;
}
function PhoneFrame({maxH=640}){
  const W=390, H=844;
  return html`<${Scaled} w=${W+24} h=${H+24} maxH=${maxH}>
    <div class="phone-frame" style=${`width:${W+24}px;height:${H+24}px`}>
      <div class="vol-key"></div>
      <button class="side-key" title="Hold for Cindro assistant" aria-label="Side key: open assistant" onClick=${()=>up((w,u)=>{ u.ph.asst=!u.ph.asst; })}></button>
      <div class="screen" style=${`width:${W}px;height:${H}px`}><${PhoneApp}/></div>
    </div><//>`;
}

/* ── Live bot desktop (canvas) ── */
function DeskCanvas({id, w=480, h=300}){
  const ref = useRef();
  useEffect(()=>{
    const cv = ref.current; const dpr = Math.min(2, window.devicePixelRatio||1); cv.width = w*dpr; cv.height = h*dpr;
    const ctx = cv.getContext('2d'); ctx.scale(dpr,dpr); let raf, last=0, t0=performance.now()-id.length*900-2000;
    const loop = (ts)=>{ raf=requestAnimationFrame(loop); if(ts-last<33) return; last=ts; try{ drawDesk(ctx, w, h, Math.max(0,(ts-t0)/1000), id); }catch(e){} };
    raf=requestAnimationFrame(loop); return ()=>cancelAnimationFrame(raf);
  },[id,w,h]);
  return html`<canvas ref=${ref} style=${`aspect-ratio:${w}/${h}`} aria-label=${`${bot(id).name}’s desktop, live`}></canvas>`;
}
function drawDesk(c, W, H, t, id){
  const b = bot(id), d = S.w.desktops[id]; const col = b.color; const fs = Math.max(7, W/48);
  c.fillStyle='#040405'; c.fillRect(0,0,W,H);
  const g = c.createRadialGradient(W*.85,H*1.1,10,W*.85,H*1.1,W*.9); g.addColorStop(0, col+'33'); g.addColorStop(1,'transparent'); c.fillStyle=g; c.fillRect(0,0,W,H);
  c.fillStyle='#0b0b0d'; c.fillRect(0,0,W,H*.07); c.fillStyle='#8d8d95'; c.font=`${fs*.9}px Geist Mono, monospace`; c.fillText(`${b.name.toLowerCase()}@cindro-core ${d.display}`, 8, H*.05); c.textAlign='right'; c.fillText(now(), W-8, H*.05); c.textAlign='left';
  if(d.state==='suspended'){ c.fillStyle='rgba(0,0,0,.7)'; c.fillRect(0,0,W,H); c.fillStyle='#8d8d95'; c.font=`${fs*1.2}px Geist, sans-serif`; c.textAlign='center'; c.fillText('Suspended · resumes on demand', W/2, H/2); c.font=`${fs*.9}px Geist Mono, monospace`; c.fillStyle='#56565d'; c.fillText('windows + browser profile saved · 0.2 GB', W/2, H/2+fs*1.6); c.textAlign='left'; return; }
  const x=W*.05, y=H*.12, ww=W*.9, wh=H*.8;
  c.fillStyle='#0d0d10'; rr(c,x,y,ww,wh,8); c.fill(); c.strokeStyle='#26262b'; c.lineWidth=1; c.stroke();
  c.fillStyle='#141417'; rr(c,x,y,ww,fs*2,8); c.fill(); ['#ff5f57','#febc2e','#28c840'].forEach((cc,i)=>{ c.fillStyle=cc+'aa'; c.beginPath(); c.arc(x+12+i*12,y+fs,3,0,7); c.fill(); });
  const titles = {code:'terminal — ctest · wt/fix-212', lms:'Canvas · Problem Set 7', doc:'witness2-cross.md', term:'practice-lab crypto-04', sheet:'spring-invoices.ods', graphs:'voidcraft · JVM', calendar:'Calendar · Wed Apr 14'};
  c.fillStyle='#8d8d95'; c.font=`${fs*.9}px Geist, sans-serif`; c.fillText(titles[d.app]||'', x+52, y+fs*1.32);
  const cx=x+10, cy=y+fs*3, cw=ww-20, ch=wh-fs*3.6; c.save(); c.beginPath(); c.rect(cx,cy,cw,ch); c.clip();
  const mono = `${fs*.95}px Geist Mono, monospace`;
  if(d.app==='code'||d.app==='term'){
    const L = d.app==='code' ? ['$ gh run view 88213 --log-failed   # CI logs (server)','FAIL : SessionStoreTest::windowAfterReconnect()','  expected "4" got "3"  (core/tests:77)','$ cindro memory search "reconnect history"','  EM-31 windowed history off-by-one (verified)','$ cindro claude status cs-7a41   # laptop session','  Victus · running · turn 14 · 2 files changed','  PASS SessionStoreTest::reconnectKeepsLastTurn()','$ gh pr diff 212 | review','  ✓ inclusive cursor · ✓ regression test','$ cindro verify T-212 --wait-ci','  waiting for ctest (linux) on #212…']
      : ['$ lab connect crypto-04','connected · sandboxed practice range','> cipher text: LXFOPVEFRNHR','> key length guess (IoC): 5','> trying key LEMON…','> plaintext: ATTACKATDAWN','✓ flag format matched (practice)','$ notes add "vigenere: IoC→kasiski"','$ lab next forensics-02','> image mounted read-only'];
    const n = Math.floor(t*1.4) % (L.length+6); c.font=mono;
    L.slice(0, Math.min(n, L.length)).slice(-Math.floor(ch/(fs*1.5))).forEach((l,i)=>{ c.fillStyle = /PASS|✓|100%/.test(l)?'#8af0c2': /FAIL/.test(l)?'#ff9a9d': l.startsWith('$')?col:'#bdbdc4'; c.fillText(l, cx+4, cy+fs*1.3+i*fs*1.5); });
  } else if(d.app==='lms'){
    c.fillStyle='#16161a'; rr(c,cx,cy,cw,fs*1.8,6); c.fill(); c.fillStyle='#56565d'; c.font=mono; c.fillText('canvas.college.edu/courses/2414/assignments/7', cx+8, cy+fs*1.2);
    c.fillStyle='#ededef'; c.font=`600 ${fs*1.5}px Geist, sans-serif`; c.fillText('Problem Set 7 — Series convergence', cx+8, cy+fs*4);
    for(let i=0;i<7;i++){ c.fillStyle= i===Math.floor(t)%7 ? col+'55' : '#1c1c20'; rr(c,cx+8,cy+fs*5.5+i*fs*2,cw*.6,fs*1.3,4); c.fill(); c.fillStyle='#8d8d95'; c.font=`${fs}px Geist, sans-serif`; c.fillText(`11.4 #${3+i*4}  ratio test`, cx+14, cy+fs*6.5+i*fs*2); }
    c.fillStyle='#141417'; rr(c,cx+cw*.68,cy+fs*3,cw*.3,ch-fs*4,6); c.fill(); c.fillStyle=col; c.font=`${fs}px Geist, sans-serif`; c.fillText('Due Fri 11:59pm', cx+cw*.7, cy+fs*4.6); c.fillStyle='#8d8d95'; c.fillText('50 pts · not started', cx+cw*.7, cy+fs*6.2);
  } else if(d.app==='doc'){
    c.fillStyle='#ededef'; c.font=`600 ${fs*1.4}px Geist, sans-serif`; c.fillText('Cross-exam — witness 3', cx+8, cy+fs*1.8);
    const lines=['1. You arrived at 9:40, correct?','2. The receipt shows 9:12, doesn’t it?','3. You didn’t mention the receipt to police?','4. Your statement was written two days later?','5. And you spoke with the plaintiff before writing it?'];
    const shown = Math.floor(t*14) % 260; let k=0; c.font=`${fs*1.05}px Geist, sans-serif`;
    lines.forEach((l,i)=>{ const part = l.slice(0, Math.max(0, Math.min(l.length, shown - k))); k+=l.length; c.fillStyle='#c9c9cf'; c.fillText(part, cx+8, cy+fs*4+i*fs*2); if(part.length && part.length<l.length){ c.fillStyle=col; c.fillRect(cx+10+c.measureText(part).width, cy+fs*3+i*fs*2, 2, fs*1.2); } });
  } else if(d.app==='sheet'){
    c.font=mono; const cols=4, rows=8, cwid=cw/cols;
    for(let r=0;r<rows;r++) for(let q=0;q<cols;q++){ c.strokeStyle='#1c1c20'; c.strokeRect(cx+q*cwid, cy+r*fs*1.9, cwid, fs*1.9); }
    const inv=S.w.biz.invoices; ['Customer','Amount','Status','Sent'].forEach((h,q)=>{ c.fillStyle=col; c.fillText(h, cx+q*cwid+5, cy+fs*1.3); });
    inv.forEach((v,r)=>{ c.fillStyle='#bdbdc4'; c.fillText(v.c.slice(0,16), cx+5, cy+(r+1)*fs*1.9+fs*1.3); c.fillText('$'+v.a.toFixed(2), cx+cwid+5, cy+(r+1)*fs*1.9+fs*1.3); c.fillStyle='#ffd28a'; c.fillText(S.w.externalActions.some(a=>a.k==='invoices')?'sent':'draft', cx+2*cwid+5, cy+(r+1)*fs*1.9+fs*1.3); });
  } else if(d.app==='graphs'){
    ['CPU','Heap','GC pause'].forEach((lab,i)=>{ const gy=cy+i*(ch/3); c.fillStyle='#8d8d95'; c.font=`${fs}px Geist, sans-serif`; c.fillText(lab, cx+4, gy+fs*1.2); c.strokeStyle= i===1?col:'#6aa8ff'; c.lineWidth=1.5; c.beginPath();
      for(let k=0;k<60;k++){ const v = i===1 ? (S.w.vms[2].ram/100)*.8+.1*Math.sin(k/3+t) : .4+.25*Math.sin(k/4+t*1.3+i)+.1*Math.sin(k*1.7); const px=cx+k*(cw/59), py=gy+ch/3-6-v*(ch/3-fs*2); k?c.lineTo(px,py):c.moveTo(px,py); } c.stroke(); });
  } else {
    const days=['Mon','Tue','Wed','Thu','Fri']; const cwid=cw/5; c.font=`${fs}px Geist, sans-serif`;
    days.forEach((dd,i)=>{ c.fillStyle= i===2?'#ededef':'#56565d'; c.fillText(dd, cx+i*cwid+4, cy+fs*1.2); });
    [[2,1,2,'#7cc4ff','Calc II'],[2,3.5,1.5,'#7cc4ff','Draft essay'],[2,6,1.5,'#c79bff','Mock trial'],[0,1,2,'#7cc4ff','Calc II'],[4,1,2,'#7cc4ff','Calc II'],[1,4,2,'#ff8a3d','Code'],[3,2,1.5,'#ffd166','Shop'],[2,8,1,'#7cc4ff','Study 7:00']].forEach(([dd,s,l,cc,lab])=>{ c.fillStyle=cc+'33'; rr(c,cx+dd*cwid+3,cy+fs*2+s*fs*1.6,cwid-6,l*fs*1.6,4); c.fill(); c.fillStyle=cc; c.fillText(lab, cx+dd*cwid+7, cy+fs*3.2+s*fs*1.6); });
  }
  c.restore();
  const tg=[[.3,.4],[.7,.3],[.55,.7],[.2,.8],[.8,.65]]; const seg=Math.floor(t/1.6)%tg.length, f=(t/1.6)%1, e=f<.5?2*f*f:1-Math.pow(-2*f+2,2)/2; const A=tg[seg], B=tg[(seg+1)%tg.length];
  const px=x+ww*(A[0]+(B[0]-A[0])*e), py=y+wh*(A[1]+(B[1]-A[1])*e);
  if(f>.92){ c.strokeStyle=col; c.globalAlpha=1-(f-.92)*12; c.beginPath(); c.arc(px,py,(f-.92)*120,0,7); c.stroke(); c.globalAlpha=1; }
  if(!d.takeover){ c.fillStyle=col; c.beginPath(); c.moveTo(px,py); c.lineTo(px+fs*1.1,py+fs*1.3); c.lineTo(px+fs*.45,py+fs*1.3); c.lineTo(px,py+fs*1.8); c.closePath(); c.fill(); c.strokeStyle='#000'; c.stroke(); }
  if(d.takeover){ c.strokeStyle='#f5a524'; c.lineWidth=3; c.strokeRect(1.5,1.5,W-3,H-3); c.fillStyle='#f5a524'; rr(c,W/2-W*.17,H-fs*3,W*.34,fs*2,fs); c.fill(); c.fillStyle='#1a1000'; c.font=`600 ${fs}px Geist, sans-serif`; c.textAlign='center'; c.fillText('You’re driving · bot paused', W/2, H-fs*1.65); c.textAlign='left'; }
}
function rr(c,x,y,w,h,r){ c.beginPath(); c.moveTo(x+r,y); c.arcTo(x+w,y,x+w,y+h,r); c.arcTo(x+w,y+h,x,y+h,r); c.arcTo(x,y+h,x,y,r); c.arcTo(x,y,x+w,y,r); c.closePath(); }

/* ── Common pieces ── */
function Spark({data, color='var(--fg)', h=36}){ const max=Math.max(...data,1), n=data.length; const pts=data.map((v,i)=>`${(i/(n-1))*100},${h-2-(v/max)*(h-6)}`).join(' ');
  return html`<svg class="spark-svg" viewBox=${`0 0 100 ${h}`} preserveAspectRatio="none" style=${`height:${h}px`}><polyline points=${`0,${h} ${pts} 100,${h}`} fill=${color} fill-opacity=".08" stroke="none"/><polyline points=${pts} fill="none" stroke=${color} stroke-width="1.6" vector-effect="non-scaling-stroke"/><circle cx="100" cy=${h-2-(data[n-1]/max)*(h-6)} r="2.2" fill=${color}/></svg>`; }
function Toggle({on, onChange, label}){ return html`<button class="toggle" role="switch" aria-checked=${on?'true':'false'} aria-label=${label} onClick=${()=>onChange(!on)}></button>`; }
function Seg({opts, val, onChange, sm, wrap}){ const ref=useRef(); const [ind,setInd]=useState(null);
  const measure=()=>{ const el=ref.current; if(!el) return; const b=el.querySelector('button[aria-pressed="true"]'); setInd(b?{x:b.offsetLeft,y:b.offsetTop,w:b.offsetWidth,h:b.offsetHeight}:null); };
  useLayoutEffect(measure,[val, opts.length]); useEffect(()=>{ const t=setTimeout(measure,400); return ()=>clearTimeout(t); },[]);
  return html`<div ref=${ref} class=${'seg'+(sm?' sm':'')+(wrap?' wrapseg':'')+(ind?' has-ind':'')} role="group">${ind?html`<i class="seg-ind" style=${`transform:translate(${ind.x}px,${ind.y}px);width:${ind.w}px;height:${ind.h}px`}></i>`:null}${opts.map(o=>{ const [v,l] = Array.isArray(o)?o:[o,o]; return html`<button aria-pressed=${val===v?'true':'false'} onClick=${()=>onChange(v)}>${l}</button>`; })}</div>`; }
const STATE_CHIP = {in_progress:['info','In progress'], awaiting_approval:['warn','Needs you'], completed:['ok','Verified'], verifying:['info','Verifying'], blocked:['bad','Blocked'], queued:['','Queued'], unknown:['warn','Unknown (laptop offline)'], ready:['','Ready'], escalated:['bad','Escalated to you'], running:['info','Running'], done:['ok','Done'], disconnected:['warn','Disconnected'], pending:['warn','Pending'], approved:['ok','Approved'], denied:['bad','Denied'], expired:['','Expired']};
function SChip({s}){ const [k,l]=STATE_CHIP[s]||['',s]; return html`<span class=${'chip '+k}>${l}</span>`; }
function Activity({a, detail}){
  const cls = {run:'run', done:'done', fail:'fail', ask:'ask'}[a.state];
  const pill = html`<span class=${'act '+cls}>${a.state==='run'?html`<i class="spin"></i>`:a.state==='done'?I('check',13,2):a.state==='ask'?I('hand',13):I('x',13,2)}<span class="ell">${a.label}</span></span>`;
  if(!detail) return pill;
  return html`<div class="tool"><div class="tool-h">${pill}<span class="grow"></span><span>${a.tool}</span></div><pre>${'args   '+JSON.stringify(a.args||{})}${a.result?'\nresult '+(typeof a.result==='string'?a.result:JSON.stringify(a.result)):''}</pre></div>`;
}
function ApprovalCard({ap, dev, compact}){
  const b = bot(ap.bot); const [open,setOpen]=useState(false);
  const go = (ok, scope='once') => { if(ok && dev==='phone' && needsFinger(S.w, ap)){ up((w,u)=>{ u.ph.sheet={kind:'bio', apId:ap.id, scope}; }); return; } up(w=>{ const D=dev==='phone'?'phone':'laptop'; const r=resolveApproval(w, ap.id, ok, dev, scope); if(r.needsFinger){ toast('Sent to your phone · confirm with your fingerprint','',D); return; } if(r.stale) toast('Already handled on the other device','',D); else if(r.held) toast('Server unreachable · saved on this device','bad',D); else if(r.ok===false) toast('Not done: '+r.reason,'bad',D); else if(r.result&&r.result.ok===false) toast(r.result.reason,'bad'); else toast(ok?'Approved · done':'Denied','',D); }); };
  if(ap.status!=='pending') return html`<div class="li noline" style="padding:10px 4px"><${Face} b=${b} size=26 state=${ap.status==='approved'?'happy':'idle'}/><div class="grow"><div class="ell">${ap.title}</div><div class="mut" style="font-size:12px">${STATE_CHIP[ap.status]?.[1]||ap.status} on ${ap.by||'—'} · ${ap.at||ap.t}${ap.result?' · '+ap.result:''}</div></div></div>`;
  return html`<div class="need col" style="gap:10px">
    <div class="row" style="align-items:flex-start;gap:12px"><${Face} b=${b} size=34 state="blocked"/>
      <div class="grow"><div class="row sp"><b style="font-weight:600">${ap.title}</b><span class=${'chip '+(ap.risk==='high'?'bad':'warn')}>${ap.risk} risk</span></div>
      <div class="mut" style="font-size:13px;margin-top:2px">${b.name} · ${ap.t}</div>
      ${!compact||open ? html`<div style="font-size:13px;margin-top:6px;color:#cfcfd4">${ap.why}</div>`:null}</div></div>
    ${(open||S.ui.detail==='detailed') ? html`<div class="tool"><div class="tool-h">${I('shield',13)} Exact action · rule ${ap.rule} · hash ${ap.hash||'—'}</div><pre>${'tool    '+ap.action.tool+'\ntarget  '+(ap.action.target||'—')+'\nargs    '}${JSON.stringify(ap.action.args||{})}${ap.safer?'\nsafer option: '+ap.safer:''}</pre></div>`:null}
    ${dev!=='phone' && ap.fingerSent ? html`<div class="row wrap waiting-finger"><span class="row" style="gap:8px;font-size:13px"><span class="pulse-phone">${I('phone',16)}</span>Waiting for your fingerprint on Galaxy…</span><button class="btn sm" onClick=${()=>up(w=>{ ap.fingerSent=false; resolveApproval(w,ap.id,true,dev); toast('Sent again to your phone'); })}>Resend</button><button class="btn sm" onClick=${()=>go(false)}>Deny</button>${(S.w.devices.phone.revoked||S.w.devices.phone.lost)?html`<${PinBox} ap=${ap} dev=${dev}/>`:null}</div>` : html`<div class="row wrap"><button class="btn amber sm" onClick=${()=>go(true)}>${I('fingerprint',14)} ${dev==='phone'?'Approve':'Approve on phone'}</button>${ap.risk!=='high'?html`<button class="btn sm" title="Allow this exact action for the current task (4h)" onClick=${()=>go(true,'task')}>For this task</button><button class="btn sm" title="Create a narrow standing rule for this exact tool and target" onClick=${()=>go(true,'always')}>Always</button>`:null}<button class="btn sm" onClick=${()=>go(false)}>Deny</button>${ap.safer?html`<button class="btn ghost sm" onClick=${()=>{ up(w=>{ ap.status='denied'; ap.by=dev; ap.at=now(); log(w,'you','approval','Chose safer option: '+ap.safer); }); toast('Safer option queued: '+ap.safer); }}>${ap.safer}</button>`:null}<button class="btn ghost sm" onClick=${()=>setOpen(!open)}>${open?'Less':'Why & exact action'}</button></div>`}
  </div>`;
}
function Pending(){ return S.w.approvals.filter(a=>a.status==='pending'); }
function DetailToggle(){ return html`<${Seg} sm opts=${[['simple','Simple'],['detailed','Detailed']]} val=${S.ui.detail} onChange=${v=>up(()=>setDetail(v))}/>`; }
function DevDot({d, label}){ const on = S.w.devices[d].online; return html`<span class="row" style="gap:5px;font-size:12px;color:var(--mut)" title=${`${S.w.devices[d].label} ${on?'online':'offline'} via Tailscale`}><i class=${'dot '+(on?'on':'off')}></i>${label}</span>`; }
function Toasts({dev='laptop'}){ if(dev==='phone' && S.ui.ph.sheet) return null; return html`<div class="toasts">${S.ui.toasts.filter(t=>(t.dev||'laptop')===dev).map(t=>html`<div class="toast" key=${t.id}>${t.kind==='bad'?I('alert',14):I('check',14)}${t.text}</div>`)}</div>`; }

function PinBox({ap, dev}){ const [pin,setPin]=useState(''); return html`<div class="row" style="gap:6px;width:100%;margin-top:6px"><span class="faint" style="font-size:12px">Phone lost or revoked · recovery PIN</span><input class="in" style="max-width:110px;padding:4px 8px" type="password" inputmode="numeric" value=${pin} onInput=${e=>setPin(e.target.value)} aria-label="Recovery PIN" id=${'pin-'+ap.id}/><button class="btn sm" onClick=${()=>up(w=>{ const r=recoveryApprove(w,ap.id,pin,dev); setPin(''); toast(r.ok?'Approved with recovery PIN · incident logged':('Not done: '+r.reason), r.ok?'':'bad', dev==='phone'?'phone':'laptop'); })}>Use PIN</button></div>`; }
