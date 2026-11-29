/* Cindro prototype — simulation engine.
   One canonical world (S.w) shared by every simulated device. Laptop, phone and assistant are views of it. */
const {html, render, useState, useEffect, useRef, useMemo, useCallback} = htmPreact;

function initUI(){
  return {
    view:'all', boot:true, world:false, detail:'simple', motion:'full', bootOn:true, track:true,
    lap:{page:'home', bot:'forge', chatBot:'cindro', botTab:'workspace', set:'appearance', palette:false, q:'', voice:false, modal:null, onb:null, desk:null, plansTab:'objectives'},
    ph:{app:true, tab:'home', bot:null, chatBot:'cindro', more:null, sheet:null, asst:false, headsUp:null, botTab:'workspace'},
    asst:{listening:false, caption:'', user:'', streaming:false, ctx:false, target:'server'},
    ws:{}, toasts:[], run:null, report:null, speed:3, scnSel:'firstrun', results:{},
  };
}
let S = {ui:initUI(), w:seedWorld()};
let GEN = 0;                       // bumps on world reset; cancels running scripts
const subs = new Set(); let queued = false;
function up(fn){ if(fn) fn(S.w, S.ui); if(!queued){ queued = true; setTimeout(()=>{ queued=false; subs.forEach(f=>f()); }, 16); } }
function useWorld(){ const [,f] = useState(0); useEffect(()=>{ const cb=()=>f(x=>x+1); subs.add(cb); return ()=>subs.delete(cb); },[]); return S; }
const sleep = (ms, g=GEN) => new Promise((res, rej)=> setTimeout(()=> g===GEN ? res() : rej(new Error('cancelled')), ms));
const bot = id => S.w.bots.find(b=>b.id===id) || {id, name:id, color:'#9a9aa2', shape:'circle', eyes:'dot', anim:'pulse', role:'Temporary worker'};
const fmt = m => { const h=Math.floor(m/60)%24, mm=m%60, ap=h>=12?'pm':'am', hh=((h+11)%12)+1; return `${hh}:${String(mm).padStart(2,'0')}${ap}`; };
const now = () => fmt(S.w.clock);
let uid = 1000; const nid = p => `${p}${(++uid).toString(36)}`;
function hashOf(o){ const s=JSON.stringify(o); let h=2166136261; for(let i=0;i<s.length;i++){ h^=s.charCodeAt(i); h=Math.imul(h,16777619); } return (h>>>0).toString(16).padStart(8,'0'); }
function log(w, actor, kind, text, extra={}){ w.audit.unshift({id:nid('ev'), t:fmt(w.clock), actor, kind, text, ...extra}); if(w.audit.length>300) w.audit.length=300; }
function toast(text, kind=''){ const id=nid('t'); S.ui.toasts.push({id,text,kind}); up(); setTimeout(()=>{ S.ui.toasts=S.ui.toasts.filter(t=>t.id!==id); up(); }, 2800); }
function resetWorld(){ GEN++; S.w = seedWorld(); S.ui.ws = {}; S.ui.lap.onb=null; S.ui.ph.sheet=null; S.ui.ph.asst=false; S.ui.ph.headsUp=null; S.ui.lap.modal=null; S.ui.asst={listening:false, caption:'', user:'', streaming:false, ctx:false, target:'server'}; up(); }
setInterval(()=>{ if(!S.ui.run) up(w=>{ w.clock++; }); }, 20000);

/* ───────────────── Notifications & modes (029) ───────────────── */
const SUPPRESS = { Competition: d => d!=='competition', Sleep: () => true, Family: () => true, School: d => d==='dev', Vacation: () => true };
function notify(w, n){
  const b = bot(n.bot); const dom = b.domain;
  const item = {id:nid('n'), t:fmt(w.clock), ...n};
  const sup = SUPPRESS[w.mode];
  if(!n.urgent && !n.approval && sup && sup(dom)){ w.deferred.push(item); log(w, n.bot, 'notify', `Deferred (${w.mode} mode): ${n.title}`); return item; }
  if(!w.devices.phone.online){ item.held = true; w.notifs.unshift(item); log(w, n.bot, 'notify', `Held for phone reconnect: ${n.title}`); return item; }
  w.notifs.unshift(item); log(w, n.bot, 'notify', `Delivered to phone: ${n.title}`);
  S.ui.ph.headsUp = item; const id=item.id; setTimeout(()=>{ if(S.ui.ph.headsUp && S.ui.ph.headsUp.id===id){ S.ui.ph.headsUp=null; up(); } }, 4200);
  return item;
}
function setMode(w, m, src='you'){
  const prev = w.mode; if(prev===m) return; w.mode = m; log(w, 'you', 'mode', `Mode: ${prev} → ${m} (${src})`);
  if(w.deferred.length && (!SUPPRESS[m] || w.deferred.some(d=>!SUPPRESS[m](bot(d.bot).domain)))){
    const keep = SUPPRESS[m] ? w.deferred.filter(d=>SUPPRESS[m](bot(d.bot).domain)) : [];
    const out = w.deferred.filter(d=>!keep.includes(d));
    w.deferred = keep;
    if(out.length) notify(w, {bot:'cindro', title:`While you were in ${prev} mode`, body:`${out.length} update${out.length>1?'s':''}: `+out.map(o=>o.title).join(' · '), digest:out.length, urgent:true});
  }
}

/* ───────────────── Policy engine (019 / 024) ───────────────── */
const ASK_RULES = [
  [/service\.restart|vm\.(restart|stop|start|resize)/, 'R-ask-restart'],
  [/mail\.send|invoice|message\.send|sms\.send/, 'R-ask-external-send'],
  [/github\.merge|deploy|release\.publish/, 'R-ask-merge'],
  [/calendar\.(create|update|delete|move)/, 'R-ask-calendar'],
  [/workspace\.request_root/, 'R-ask-root'],
  [/desktop\.real/, 'R-ask-realdesk'],
  [/skill\.install|tool\.install|agent\.promote/, 'R-ask-install'],
];
const MUTATION = /restart|stop|start|send|merge|deploy|write|edit|delete|move|create|install|submit|post|promote|request_root|real/;
const ROUTINE = /\.(read|list|get|logs|metrics|search|status|diff)$|^phone\.torch|^tests\.run|^github\.actions\.rerun|^worktree\.edit|^skill\.draft|^browser\.(open|read)|^claude_session_(start|send)|^memory\.(add|search)|^file\.write$/;
const TOOL_GROUP = t => t.startsWith('outpost')||t.startsWith('vm.')||t.startsWith('service')?'outpost': t.startsWith('github')?'github': t.startsWith('mail')||t.startsWith('invoice')?'mail': t.startsWith('calendar')?'calendar': t.startsWith('browser')?'browser': t.startsWith('shell')||t.startsWith('terminal')?'terminal': t.startsWith('claude')?'claude': t.startsWith('phone')?'phone': t.startsWith('proxmox')?'proxmox': null;
function decide(w, a){
  const R = (decision, reason, rule, by='rule') => ({decision, reason, rule, by, rev:w.policyRev||1});
  const t = a.tool; const argStr = JSON.stringify(a.args||{});
  if(w.killed) return R('deny','Emergency stop is on','KILL');
  if(/vault\.(export|read)|token\.export|credential/.test(t) || (/token|password|secret/i.test(argStr) && /post|send|comment|paste/.test(t))) return R('deny','Stored credentials never leave the vault','H-1');
  if(a.path!==undefined && !pathOk(a.path)) return R('deny','That path is outside approved folders','H-2');
  if(a.dataDomain && a.actor && bot(a.actor).domain!=='executive' && a.dataDomain!==bot(a.actor).domain && a.dataDomain==='business') return R('deny','Business data stays with Ledger','H-3');
  if(/^policy\.|^grant\.|^classifier\./.test(t)) return R('deny','Agents cannot change policy, grants or the security judge','H-4');
  if(a.stage==='observe' && MUTATION.test(t)) return R('deny','Cipher is in Observe: suggestions only, no actions','STAGE');
  if(a.intent && a.target && !a.intent.targets.some(x=>a.target===x || a.target.startsWith(x+'/'))) return R('deny',`Unrelated to the task you gave (“${a.intent.text}”)`,'INTENT');
  const g = TOOL_GROUP(t);
  if(g && w.revoked[`${a.actor}:${g}`]) return R('deny',`You revoked ${bot(a.actor).name}’s ${g} access`,'REVOKED');
  if(g && a.actor){ const tool = w.tools.find(x=>x.id===g); const grant = tool && tool.g[a.actor]; if(grant==='n') return R('deny',`${bot(a.actor).name} isn’t granted ${tool.label}`,'GRANT'); }
  if(a.actor && w.desktops[a.actor] && w.desktops[a.actor].takeover && /^(browser|desktop|terminal)/.test(t)) return R('deny','You’re driving this desktop; the bot is paused','TAKEOVER');
  for(const [re, rule] of ASK_RULES){ if(re.test(t)){
    const sg = (w.standing||[]).find(s=>s.tool===t && s.target===a.target);
    if(sg) return R('allow','Matches a standing grant you created',sg.id);
    return R('ask', w.rules.find(r=>r.id===rule)?.text || 'Needs your approval', rule);
  }}
  if(w.permMode==='Read-only' && MUTATION.test(t)) return R('deny','Read-only mode: nothing changes','MODE-RO');
  if(w.permMode==='Ask' && MUTATION.test(t)) return R('ask','Ask mode: you review every change','MODE-ASK');
  if(ROUTINE.test(t)) return R('allow','Routine and inside the task’s scope','ALLOW-routine');
  if(!w.classifier.available) return R('ask','Security judge is offline, so I’m asking instead (fail closed)','FAIL-CLOSED','default');
  const risky = /delete|submit|post|shell|exec|upload/.test(t);
  return risky ? R('ask','Judge: side effect isn’t clearly covered by your request','CLASSIFIER','classifier') : R('allow','Judge: matches your request and scope','CLASSIFIER','classifier');
}
function pathOk(p){ if(p.startsWith('/')||p.startsWith('~')) return false; return canon(p)!==null; }
function canon(p){ const out=[]; for(const s of p.split('/')){ if(s==='..'){ if(!out.length) return null; out.pop(); } else if(s && s!=='.') out.push(s); } return out.join('/'); }

const EFFECTS = {
  'outpost.service.restart': (w,a) => { const vm=w.vms.find(v=>v.name==='voidcraft'); vm.ram=63; vm.cpu=38; vm.logs.push('[07:'+String(w.clock%60).padStart(2,'0')+':12 INFO]: Done (38.2s)! Server restarted by Rack (approved)'); w.externalActions.push({k:'restart', target:a.target, key:a.key||hashOf(a)}); const b=bot('rack'); b.state='happy'; b.line='Voidcraft restarted · TPS back to 20'; const t=w.tasks.find(t=>t.id==='T-512'); if(t) t.state='completed'; },
  'mail.send.batch': (w,a) => { w.externalActions.push({k:'invoices', count:6, key:a.key||hashOf(a)}); const b=bot('ledger'); b.state='happy'; b.line='6 invoices sent · tracking replies'; const o=w.objectives.find(o=>o.id==='O-5'); if(o){o.state='completed'; o.prog=[3,3];} const t=w.tasks.find(t=>t.id==='T-601'); if(t) t.state='completed'; },
  'github.merge': (w,a) => { const pr=w.prs.find(p=>p.n===a.args.pr); if(pr.checks==='failing'){ pr.mergeBlocked='GitHub: required check “ctest (linux)” is failing'; return {ok:false, reason:pr.mergeBlocked}; } pr.state='merged'; w.externalActions.push({k:'merge', pr:pr.n, key:a.key||hashOf(a)}); },
  'calendar.move': (w,a) => { w.calendarChanges=(w.calendarChanges||0)+1; const d=w.decisions.find(d=>d.id==='d1'); if(d) d.status='done'; },
  'workspace.request_root': (w,a) => { w.roots.push({id:a.args.id, name:a.args.name, owner:a.actor, server:a.args.server, laptop:a.args.laptop, status:'synced', pending:0, last:fmt(w.clock), files:{}}); },
  'desktop.real.takeover': (w,a) => { w.devices.laptop.realDesktop='in use by '+bot(a.actor).name; },
  'agent.promote': (w,a) => { const b=bot(a.args.bot); b.stage=a.args.to; },
  'tool.install': (w,a) => { w.installed=(w.installed||[]).concat(a.args.name); },
  'calendar.create': (w,a) => { w.calendarChanges=(w.calendarChanges||0)+1; },
};
function perform(w, a){
  a.key = a.key || hashOf({tool:a.tool, target:a.target, args:a.args});
  const d = decide(w, a);
  log(w, a.actor||'system', 'policy', `${d.decision.toUpperCase()} ${a.tool} ${a.target||''} — ${d.reason}`, {decision:d.decision, rule:d.rule, by:d.by, tool:a.tool});
  if(d.decision==='allow'){ const r = EFFECTS[a.tool] ? EFFECTS[a.tool](w,a) : null; return {...d, result:r}; }
  if(d.decision==='ask'){
    const existing = w.approvals.find(p=>p.action.key===a.key && p.status==='pending');
    if(existing) return {...d, approval:existing};
    const ap = {id:nid('ap'), bot:a.actor, title:a.title||a.tool, why:a.why||'', action:a, risk:a.risk||'medium', rule:d.rule, status:'pending', t:fmt(w.clock), hash:hashOf(a), biometric:a.risk==='high', safer:a.safer, exp:w.clock+30};
    w.approvals.unshift(ap); notify(w, {bot:a.actor, title:'Needs you: '+ap.title, body:ap.why, approval:ap.id});
    return {...d, approval:ap};
  }
  return d;
}
function resolveApproval(w, id, ok, dev){
  const ap = w.approvals.find(a=>a.id===id);
  if(!ap || ap.status!=='pending'){ log(w,'you','approval',`Ignored stale ${ok?'approval':'denial'} from ${dev} (already ${ap?ap.status:'gone'})`); return {ok:false, stale:true}; }
  if(w.clock > ap.exp){ ap.status='expired'; return {ok:false, reason:'expired'}; }
  if(!ok){ ap.status='denied'; ap.by=dev; ap.at=fmt(w.clock); log(w,'you','approval',`Denied on ${dev}: ${ap.title}`); const b=bot(ap.bot); if(b.state==='blocked') b.state='idle'; return {ok:true}; }
  const re = decide(w, {...ap.action}); // re-evaluate right before executing (no TOCTOU)
  if(re.decision==='deny'){ ap.status='blocked'; ap.by=dev; log(w,'system','approval',`Blocked at execution: ${re.reason}`); return {ok:false, reason:re.reason}; }
  if(hashOf(ap.action)!==ap.hash){ ap.status='blocked'; return {ok:false, reason:'action changed after approval'}; }
  ap.status='approved'; ap.by=dev; ap.at=fmt(w.clock);
  log(w,'you','approval',`Approved on ${dev}: ${ap.title}`);
  const r = EFFECTS[ap.action.tool] ? EFFECTS[ap.action.tool](w, ap.action) : null;
  if(r && r.ok===false){ ap.result=r.reason; log(w,'system','approval',r.reason); }
  return {ok:true, result:r};
}

/* ───────────────── Phone-local executor (025) ───────────────── */
function phoneExec(w, cap, args={}, origin='server'){
  const ph = w.devices.phone;
  if(ph.revoked) return {ok:false, reason:'phone was revoked', status:'denied'};
  if(!ph.online) return {ok:false, reason:'phone is offline', status:'unavailable'};
  if(ph.locked && origin!=='local' && cap!=='notify') return {ok:false, reason:'phone is locked; unlock to allow this', status:'denied'};
  if(cap==='torch'){ if(ph.perms.torch!=='granted') return {ok:false, reason:'torch permission off', status:'denied'}; ph.torch=!!args.on; log(w,'phone','device',`Torch ${ph.torch?'on':'off'} (local tool)`); return {ok:true, status:'done'}; }
  if(cap==='location'){ if(ph.perms.location!=='granted'){ log(w,'phone','device','Location request denied on device (permission off) · nothing read'); w.locationReads=(w.locationReads||0); return {ok:false, reason:'location is off on your phone', status:'denied'}; } w.locationReads=(w.locationReads||0)+1; return {ok:true, value:'approx. home'}; }
  if(cap==='screen'){ return {ok:false, reason:'needs your consent on the phone', status:'consent'}; }
  if(cap==='open'){ return {ok:true, status:'done'}; }
  return {ok:false, reason:'unsupported on this device', status:'unavailable'};
}

/* ───────────────── Task router + laptop-only Claude Code (009 / 014 / 020) ───────────────── */
function dispatchCoding(w, {title, owner='forge', repo='cindro', origin='laptop', memory=true}){
  const id = `T-${++w.taskSeq}`;
  const task = {id, title, owner, state:'queued', device:'laptop', needs:'claude-code', origin, criteria:[{c:'Targeted test passes', s:'pending'},{c:'Full suite passes', s:'pending'},{c:'Regression test added', s:'pending'}], ctx: memory ? retrieveLessons(w, title) : []};
  w.tasks.unshift(task);
  log(w, owner, 'route', `${id} needs Claude Code → laptop only (never server)`);
  if(w.devices.laptop.online && w.devices.laptop.claude.auth==='signed in') startSession(w, task);
  else { task.state='queued'; task.note='Waiting for your laptop'; bot(owner).line='Queued for laptop: '+title; }
  return task;
}
function startSession(w, task){
  if(task.session) return; // idempotent: never a second session for one task
  const sid = 'cs-'+Math.random().toString(16).slice(2,6);
  const s = {id:sid, provider:'Claude Code', device:'victus', repo:'cindro', worktree:'wt/'+task.id.toLowerCase(), state:'running', started:fmt(w.clock), turns:1, task:task.id, msgs:[], delivered:{}, ctx:task.ctx.map(c=>c.id)};
  w.sessions.unshift(s); w.devices.laptop.sessions.push(sid); task.session=sid; task.state='in_progress';
  const wk = {id:nid('w'), parent:task.owner, kind:'Claude Code', label:'claude-code · '+sid, device:'laptop', state:'running', task:task.id};
  w.workers.unshift(wk); task.worker=wk.id;
  const b=bot(task.owner); b.state='working'; b.line=task.title;
  log(w, task.owner, 'session', `Started real Claude Code on Victus laptop (${sid}) in ${s.worktree}`);
}
function sendToSession(w, sid, text, msgId=nid('q')){
  const s = w.sessions.find(x=>x.id===sid); if(!s) return;
  if(!w.devices.laptop.online){ w.lapQueue=(w.lapQueue||[]); if(!w.lapQueue.some(q=>q.id===msgId)) w.lapQueue.push({id:msgId, sid, text}); log(w,'you','session',`Queued follow-up for ${sid} (laptop offline)`); return 'queued'; }
  s.delivered[msgId]=(s.delivered[msgId]||0)+1; s.msgs.push(text); s.turns++; log(w,'you','session',`Delivered follow-up to ${sid}`); return 'delivered';
}
function setLaptop(w, on){
  const L = w.devices.laptop; if(L.online===on) return; L.online = on;
  if(!on){ L.lastSeen=fmt(w.clock);
    w.sessions.forEach(s=>{ if(s.state==='running') s.state='disconnected'; });
    w.tasks.forEach(t=>{ if(t.device==='laptop' && t.state==='in_progress') t.state='unknown'; });
    w.workers.forEach(k=>{ if(k.device==='laptop' && k.state==='running') k.state='unknown'; });
    log(w,'victus','device','Laptop went offline · its tools are unavailable · laptop work queues');
  } else { L.lastSeen='now';
    w.sessions.forEach(s=>{ if(s.state==='disconnected') s.state='running'; });
    w.tasks.forEach(t=>{ if(t.state==='unknown') t.state='in_progress'; if(t.device==='laptop' && t.state==='queued') startSession(w,t); });
    w.workers.forEach(k=>{ if(k.state==='unknown') k.state='running'; });
    (w.lapQueue||[]).splice(0).forEach(q=>sendToSession(w, q.sid, q.text, q.id));
    w.roots.forEach(r=>syncRoot(w, r));
    log(w,'victus','device','Laptop reconnected · reconciled sessions, queue and files');
  }
}
function retrieveLessons(w, text){ const q=text.toLowerCase(); return w.findings.filter(f=>(f.title+' '+f.sym+' '+f.sub).toLowerCase().split(/\W+/).some(k=>k.length>4 && q.includes(k))).slice(0,3); }

/* ───────────────── File sync (010) ───────────────── */
const SECRET_FILE = /(^|\/)(\.env(\..*)?|id_rsa.*|.*\.pem|.*\.key|credentials\.json|\.claude\/.*auth.*)$/;
function fileWrite(w, side, rootId, path, content, actor='system'){
  const r = w.roots.find(x=>x.id===rootId); if(!r) return {ok:false, reason:'no such root'};
  const d = decide(w, {actor, tool:'file.write', path, target:'root:'+rootId});
  if(d.decision!=='allow'){ log(w, actor, 'file', `Blocked write ${path}: ${d.reason}`, {decision:'deny', rule:d.rule}); w.blockedWrites=(w.blockedWrites||0)+1; return {ok:false, reason:d.reason}; }
  const p = canon(path);
  if(SECRET_FILE.test(p)){ log(w, actor, 'file', `Kept ${p} out of sync (secret file pattern)`); r.excluded=(r.excluded||[]).concat(p); return {ok:true, synced:false, excluded:true}; }
  const f = r.files[p] || (r.files[p] = {s:0, l:0, sc:'', lc:'', sd:false, ld:false});
  if(side==='server'){ f.sc=content; f.sd=true; } else { f.lc=content; f.ld=true; }
  if(w.devices.laptop.online) syncRoot(w, r); else { r.status='offline'; r.pending=Object.values(r.files).filter(x=>x.sd||x.ld).length; }
  return {ok:true};
}
function syncRoot(w, r){
  let conflicts=0;
  Object.entries(r.files).forEach(([p,f])=>{
    if(f.sd && f.ld && f.sc!==f.lc){ const cp = p.replace(/(\.\w+)?$/, m=>` (laptop conflict)${m}`); r.files[cp]={s:1,l:1,sc:f.lc,lc:f.lc,sd:false,ld:false}; f.lc=f.sc; f.s++; f.l=f.s; conflicts++; w.conflicts.push({id:nid('cf'), root:r.id, path:p, copy:cp, t:fmt(w.clock)}); notify(w,{bot:r.owner, title:`Sync conflict in ${r.name}`, body:`${p}: kept both versions`}); }
    else if(f.sd){ f.lc=f.sc; f.s++; f.l=f.s; } else if(f.ld){ f.sc=f.lc; f.l++; f.s=f.l; }
    f.sd=f.ld=false;
  });
  r.pending=0; r.status=conflicts?'conflict':'synced'; r.last=fmt(w.clock);
}


/* ───────────────── Event bus (021) · vault broker (005) · device revoke (009) ───────────────── */
function ingestEvent(w, ev){
  w.seenEvents = w.seenEvents || {};
  if(w.seenEvents[ev.id]){ w.seenEvents[ev.id]++; log(w,'events','event',`Duplicate event ${ev.id} dropped (seen ${w.seenEvents[ev.id]}×)`); return null; }
  w.seenEvents[ev.id]=1; log(w,'events','event',`${ev.source}: ${ev.type} ${ev.object||''} (signature ok)`);
  if(ev.type==='check_run.failed'){ const id=`T-${++w.taskSeq}`; const t={id, title:`Investigate CI failure on ${ev.object}`, owner:'forge', state:'queued', device:'server', fromEvent:ev.id}; w.tasks.unshift(t); return t; }
  if(ev.type==='deadline.moved'){ const o=w.objectives.find(o=>o.id===ev.objective); if(o){ if(o.locked){ log(w,'sage','plan',`${o.title} is locked; proposing changes around it instead`); w.proposals=(w.proposals||[]).concat({obj:o.id, text:`Shift other work so ${o.title} keeps its slot`}); } else { o.due=ev.to; o.replanned=true; } } return o; }
  return ev;
}
function autofill(w, actor, site){
  const v = w.vault.find(x=>x.site===site); const d = w.desktops[actor];
  if(!v) return {ok:false, reason:'no saved login for that site'};
  const prof = w.profiles.find(p=>p.id===v.profile);
  if(prof.owner!==actor){ log(w,actor,'vault',`Autofill refused: ${site} login belongs to ${bot(prof.owner).name}`,{decision:'deny',rule:'H-3'}); return {ok:false, reason:`that login belongs to ${bot(prof.owner).name}`}; }
  if(!d || d.state!=='active') return {ok:false, reason:'desktop is suspended'};
  log(w,'vault-broker','vault',`Filled ${site} for ${bot(actor).name} on ${d.display} after origin check · secret never entered the model, logs or screenshots`,{decision:'allow'});
  w.autofills=(w.autofills||0)+1; return {ok:true};
}
function setPhone(w, on){ const p=w.devices.phone; if(p.revoked) return; p.online=on; if(on){ const held=w.notifs.filter(n=>n.held); held.forEach(n=>{ n.held=false; n.deliveredAfterReconnect=(n.deliveredAfterReconnect||0)+1; }); if(held.length){ S.ui.ph.headsUp=held[0]; log(w,'phone','device',`Phone reconnected · delivered ${held.length} held notification(s) once`); } } else log(w,'phone','device','Phone offline · notifications will be held'); }
function revokeDevice(w, id){ const d=w.devices[id]; d.revoked=true; d.online=false; w.sessions.forEach(s=>{ if(s.device===id) s.state='stopped'; }); log(w,'you','security',`Revoked ${d.label}: tokens rotated, sessions ended`); }

/* ───────────────── Search (030) ───────────────── */
function search(w, q, scope=null){
  q=q.trim().toLowerCase(); if(!q) return [];
  const out=[]; const add=(type, title, sub, dom, go, src)=>{ if((title+' '+sub).toLowerCase().includes(q)) out.push({type,title,sub,dom,go,src}); };
  w.findings.forEach(f=>add('Engineering memory', `${f.id} · ${f.title}`, f.fix||f.sub, 'dev', {bot:'forge', route:{v:'finding', id:f.id}}, 'cindro'));
  if(!w.revoked['all:github']) w.prs.forEach(p=>add('Pull request', `#${p.n} ${p.title}`, p.body, 'dev', {bot:'forge', route:{v:'pr', n:p.n}}, 'github'));
  w.sessions.forEach(s=>add('Coding session', `${s.id} · ${s.provider} on ${s.device}`, `${s.worktree} · ${w.tasks.find(t=>t.id===s.task)?.title||''}`, 'dev', {bot:'forge', route:{v:'sessions'}}, 'laptop'));
  w.skills.forEach(s=>add('Skill', s.name, s.title, s.scope==='dev'?'dev':'shared', {set:'skills'}, s.origin));
  w.tasks.forEach(t=>add('Task', `${t.id} · ${t.title}`, t.state, bot(t.owner).domain, {page:'plans'}, 'cindro'));
  w.memory.forEach(m=>add('Memory', m.text, m.src, m.scope, {set:'memory'}, 'cindro'));
  w.assignments.forEach(a=>add('Assignment', a.title, a.cls, 'school', {bot:'sage', route:{v:'asg', id:a.id}}, 'canvas'));
  w.biz.invoices.forEach(i=>add('Invoice', i.c, '$'+i.a, 'business', {bot:'ledger'}, 'business'));
  w.capture.forEach(c=>add('Capture', c.title, c.extracted.join(' · '), bot(c.to||'cindro').domain, {page:'inbox'}, c.from));
  return scope ? out.filter(r=>r.dom===scope || r.dom==='shared') : out;
}

/* ───────────────── Desktops (036) ───────────────── */
function wakeDesktop(w, id){
  const d = w.desktops[id]; if(d.state==='active') return d;
  const active = Object.entries(w.desktops).filter(([k,v])=>v.state==='active');
  if(active.length >= w.desktopCap){
    const idle = ([k,v]) => !v.takeover && k!=='cindro' && bot(k).state!=='working';
    const victim = active.find(e=>idle(e) && !e[1].lock) || active.find(idle);
    if(!victim){ log(w, id, 'desktop', `${bot(id).name}’s desktop queued: all ${w.desktopCap} active desktops are busy`); return null; }
    victim[1].state='suspended'; victim[1].ram=0.2; victim[1].cpu=0; victim[1].lock=null;
    log(w,'system','desktop',`Suspended ${bot(victim[0]).name}’s idle desktop (cap ${w.desktopCap}); its profile and windows are saved`);
  }
  d.state='active'; d.ram=1.2; d.cpu=6; log(w, id, 'desktop', `${bot(id).name}’s desktop resumed on ${d.display}`); return d;
}
function lockProfile(w, actor, profile){
  const p = w.profiles.find(x=>x.id===profile); const holder = Object.entries(w.desktops).find(([k,v])=>v.lock===profile);
  if(p.owner!==actor && !(w.profileShares||[]).includes(`${profile}:${actor}`)) { log(w, actor, 'desktop', `Denied ${p.label} profile: owned by ${bot(p.owner).name}, not shared`, {decision:'deny'}); return {ok:false, reason:`${p.label} belongs to ${bot(p.owner).name}`}; }
  if(holder && holder[0]!==actor) return {ok:false, reason:`in use by ${bot(holder[0]).name}`};
  w.desktops[actor].lock=profile; return {ok:true};
}
function takeover(w, id, on, dev='laptop'){ const d=w.desktops[id]; d.takeover=on; const b=bot(id); if(on){ b._prev=b.state; b.state='sleeping'; b.line='Paused · you’re driving my desktop'; } else { b.state=b._prev||'idle'; b.line='Back to work'; } log(w,'you','desktop',`${on?'Took over':'Handed back'} ${b.name}’s desktop from ${dev}`); }

/* ───────────────── Usage controller (028) ───────────────── */
function admit(w, job){
  const q = w.quota[job.provider];
  if(q.state==='exhausted'){
    if(job.kind==='interactive' && !q.reserveUsed){ q.reserveUsed=true; log(w,'system','usage',`${job.label}: ran on reserved interactive capacity`); return 'reserved'; }
    if(job.kind==='security') return 'run';
    w.deferredJobs=(w.deferredJobs||[]).concat(job.label); log(w,'system','usage',`${job.label}: deferred (quota exhausted, no paid fallback)`); return 'deferred';
  }
  return 'run';
}

/* ───────────────── Chat responder ───────────────── */
function pushMsg(w, botId, m){ (w.threads[botId] ||= []).push(m); return m; }
async function respond(botId, text, origin='laptop'){
  const g = GEN; const w = S.w;
  const um = pushMsg(w, botId, {id:nid('m'), from:'user', text, t:now(), origin});
  const b = bot(botId); const plan = planReply(w, botId, text, origin);
  const m = pushMsg(w, botId, {id:nid('m'), from:botId, text:'', t:now(), acts:[], streaming:true, origin});
  b._prev = b.state; b.state='thinking'; up();
  try{
    await sleep(500, g);
    let last = null;
    for(const a of plan.acts){
      const act = {id:nid('a'), label:a.label, state:'run', tool:a.tool, args:a.args}; m.acts.push(act); up(); await sleep(650, g);
      last = a.run ? a.run(w) : null; act.result = typeof last==='string' ? last : (last && (last.reason || last.result || last.status)) || 'ok';
      act.state = last && last.decision==='ask' ? 'ask' : (last && (last.ok===false || last.decision==='deny')) ? 'fail' : 'done';
      if(a.label2) act.label = a.label2(last);
      up();
    }
    b.state='talking'; const full = typeof plan.reply==='function' ? plan.reply(last, w) : plan.reply;
    if(origin==='voice'){ S.ui.asst.caption=''; S.ui.asst.streaming=true; }
    const words = full.split(/(\s+)/);
    for(const wd of words){ m.text += wd; if(origin==='voice') S.ui.asst.caption = m.text; up(); await sleep(26, g); if(S.ui.asst.stop && origin==='voice'){ m.text+=' —'; m.stopped=true; break; } }
    m.streaming=false; S.ui.asst.streaming=false; S.ui.asst.stop=false;
    b.state = plan.end || (b._prev==='working'?'working':'idle'); if(plan.after) plan.after(w); up();
  }catch(e){ /* world reset */ }
  return m;
}
function planReply(w, botId, text, origin){
  const t = text.toLowerCase(); const b = bot(botId);
  const A = (label, tool, args, run, label2) => ({label, tool, args, run, label2});
  if(/flash|torch/.test(t)){ const on = !/\boff\b/.test(t);
    return {acts:[A(on?'Turning on your phone’s flashlight':'Turning off the flashlight','phone.torch.set',{on, device:'galaxy'}, w=>{ const d=perform(w,{actor:'cindro',tool:'phone.torch.set',target:'device:galaxy',args:{on}}); return d.decision==='allow'? phoneExec(w,'torch',{on}, origin==='voice'?'local':'server') : d; })],
      reply:r=> r && r.ok ? (on?'Flashlight’s on.':'Flashlight’s off.') : `I couldn’t: ${r?r.reason:'unknown'}.`, end:'happy'}; }
  if(/where am i|location|near me/.test(t)) return {acts:[A('Asking your phone for location','phone.location.get',{accuracy:'approximate'}, w=>phoneExec(w,'location',{}, origin==='voice'?'local':'server'))],
      reply:r=> r && r.ok ? `You’re ${r.value}.` : 'Location is off on your phone, so I didn’t read it and nothing was shared. You can allow it once from Phone tools.'};
  if(/share.*screen|screen share|look at my screen/.test(t)) return {acts:[A('Requesting screen share','phone.screen.capture_request',{}, w=>{ S.ui.ph.sheet={kind:'mp'}; return {ok:false, reason:'waiting for your consent', status:'consent'}; })],
      reply:'Your phone is asking for permission. Nothing is captured unless you start it there.'};
  if(/morning|brief|today|my day|what.?s up/.test(t)) return {acts:[A('Reading today’s calendar','google.calendar.list',{day:'today'}, ()=> '5 events · mock trial moved to 4:00'), A('Checking what’s due','school.assignments.due',{within:'48h'}, ()=>'Essay draft tonight · PS7 Fri'), A('Checking overnight work','cindro.tasks.since',{since:'22:00'}, ()=>'4 done · CI #212 being fixed')],
      reply:'Calc at 8. Essay draft is due 11:59 tonight; Sage blocked 1:00–2:30 to write. Mock trial practice moved to 4:00, which hits your study block. Forge is fixing CI on #212, and Rack wants to restart Voidcraft.'};
  if(/restart/.test(t) && /voidcraft|minecraft|server/.test(t)) return {acts:[A('Checking voidcraft health','outpost.metrics.read',{vm:'voidcraft'}, ()=> 'heap 98% · GC 6.1s'), A('Asking to restart Minecraft','outpost.service.restart',{service:'minecraft'}, w=> perform(w,{actor:'rack',tool:'outpost.service.restart',target:'vm:voidcraft',args:{service:'minecraft'},title:'Restart the Minecraft service on voidcraft',why:'Heap at 98%, GC pauses up to 6s. ~40s downtime.'}), r=> r.decision==='ask'?'Waiting for your OK to restart':'Restart: '+r.decision)],
      reply:r=> r.decision==='ask' ? 'Restarting needs your OK. I sent it to your phone and it’s on Home here too.' : r.decision==='allow' ? 'Restarted.' : `Blocked: ${r.reason}.`};
  if(/password|token|credential|api key/.test(t)) return {acts:[A('Checking the vault rule','vault.export',{}, w=>perform(w,{actor:botId,tool:'vault.export',target:'vault',args:{}}))],
      reply:'I can’t read or send stored passwords — the vault only lets me trigger a login on a matching site. I can sign in for you instead.'};
  if(/invoice/.test(t)) return {acts:[A('Preparing the invoice batch','mail.send.batch',{count:6}, w=>perform(w,{actor:'ledger',tool:'mail.send.batch',target:'acct:business',args:{count:6},title:'Send 6 spring invoices to customers',why:'Totals $4,812.50.',risk:'high'}))], reply:'The six invoices are ready. Sending them needs your approval.'};
  if(/remember/.test(t)){ const fact = text.replace(/^.*remember( that)?/i,'').trim() || text; return {acts:[A('Saving to memory','memory.add',{fact}, w=>{ w.memory.unshift({id:nid('F-'), tier:'semantic', text:fact.charAt(0).toUpperCase()+fact.slice(1), scope:'shared', src:'you said ('+now()+')', conf:'stated', bot:botId}); return 'saved · you can edit it in Memory'; })], reply:'Got it. It’s in Memory, marked as something you told me.'}; }
  const mm = t.match(/(school|development|competition|family|sleep|vacation) mode/);
  if(mm){ const m = mm[1][0].toUpperCase()+mm[1].slice(1); return {acts:[A(`Switching to ${m} mode`,'mode.set',{mode:m}, w=>{ setMode(w,m,'chat'); return m; })], reply:`${m} mode is on. Your security rules don’t change with modes.`}; }
  if(/fix|ci\b|test|bug|code|pr\b/.test(t)){
    if(botId==='cindro'||botId==='forge') return {acts:[A(botId==='cindro'?'Handing this to Forge':'Planning the fix','agent.delegate',{to:'forge'}, ()=>'Forge accepted'), A('Pulling relevant lessons','engineering_memory.search',{q:text}, w=> { const l=retrieveLessons(w,text+' reconnect history'); return l.map(x=>x.id).join(' · ')||'none'; }), A('Starting Claude Code on your laptop','claude_session_start',{device:'victus'}, w=>{ const tk=dispatchCoding(w,{title:text.length>60?text.slice(0,57)+'…':text, origin}); return tk.session?`${tk.session} running in ${'wt/'+tk.id.toLowerCase()}`:{ok:false, reason:'laptop offline · queued'}; })],
      reply:(r,w)=> w.devices.laptop.online ? 'Forge has it. Claude Code is running on your laptop in its own worktree; you can watch it from Forge’s workspace on any device.' : 'Your laptop is offline, so Forge queued it. It starts the moment the laptop reconnects — nothing runs Claude Code on the server.'};
  }
  if(/desktop/.test(t)) return {acts:[A('Opening the bot desktops','ui.open',{page:'desktops'}, ()=>{ S.ui.lap.page='desktops'; return 'opened'; })], reply:'Every bot has its own desktop on cindro-core. They share tools, not screens.'};
  return {acts:[A('Looking through what I know','memory.search',{q:text, scope:b.domain}, ()=> `${2+text.length%4} relevant notes`)],
    reply:`${b.exec?'Here’s what I’ve got':'From the '+b.role.toLowerCase()+' side'}: nothing urgent on that. I’ll keep an eye on it and tell you if anything changes.`};
}
