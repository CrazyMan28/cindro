/* Cindro prototype — simulation engine.
   One canonical world (S.w) shared by every simulated device. Laptop, phone and assistant are views of it.
   Every mechanism a scenario checks is implemented here, so breaking it here makes a check fail. */
const {html, render, useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback} = htmPreact;

function initUI(){
  let detail='simple'; try{ detail = localStorage.getItem('cindro.detail') || 'simple'; }catch(e){}
  return {
    view:'all', boot:true, world:false, detail, detailOv:{}, motion:'full', bootOn:true, track:true,
    lap:{page:'home', bot:'forge', chatBot:'cindro', botTab:'workspace', set:'appearance', palette:false, q:'', voice:false, modal:null, onb:null, desk:null, plansTab:'objectives'},
    ph:{app:true, tab:'home', bot:null, chatBot:'cindro', more:null, sheet:null, asst:false, headsUp:null, botTab:'workspace'},
    asst:{listening:false, caption:'', user:'', streaming:false, ctx:false, stop:false},
    ws:{}, toasts:[], run:null, report:null, speed:3, scnSel:'firstrun', results:{},
  };
}
let S = {ui:initUI(), w:null};
let GEN = 0;                       // bumps on world reset; cancels running scripts
const subs = new Set(); let queued = false;
function up(fn){ if(fn) fn(S.w, S.ui); if(!queued){ queued = true; setTimeout(()=>{ queued=false; subs.forEach(f=>f()); }, 16); } }
function useWorld(){ const [,f] = useState(0); useEffect(()=>{ const cb=()=>f(x=>x+1); subs.add(cb); return ()=>subs.delete(cb); },[]); return S; }
const sleep = (ms, g=GEN) => new Promise((res, rej)=> setTimeout(()=> g===GEN ? res() : rej(new Error('cancelled')), ms));
const bot = id => (S.w && S.w.bots.find(b=>b.id===id)) || {id, name:id, color:'#9a9aa2', shape:'circle', eyes:'dot', anim:'pulse', role:'Temporary worker', domain:'none', model:{provider:'—',host:'server',model:'—',effort:'—'}};
const fmt = m => { const h=Math.floor(m/60)%24, mm=m%60, ap=h>=12?'pm':'am', hh=((h+11)%12)+1; return `${hh}:${String(mm).padStart(2,'0')}${ap}`; };
const now = () => fmt(S.w.clock);
let uid = 1000; const nid = p => `${p}${(++uid).toString(36)}`;
function hashOf(o){ const s=JSON.stringify(o); let h=2166136261; for(let i=0;i<s.length;i++){ h^=s.charCodeAt(i); h=Math.imul(h,16777619); } return (h>>>0).toString(16).padStart(8,'0'); }
const clone = o => JSON.parse(JSON.stringify(o));
function log(w, actor, kind, text, extra={}){ w.audit.unshift({id:nid('ev'), t:fmt(w.clock), actor, kind, text, ...extra}); if(w.audit.length>400) w.audit.length=400; }
function toast(text, kind='', dev='laptop'){ const id=nid('t'); S.ui.toasts.push({id,text,kind,dev}); up(); setTimeout(()=>{ S.ui.toasts=S.ui.toasts.filter(t=>t.id!==id); up(); }, 2800); }
function freshWorld(){ const w = seedWorld(); propagate(w);
  w.approvals.forEach(ap=>{ ap.nonce=ap.nonce||('nc'+ap.id); ap.action.actor = ap.action.actor || ap.bot; ap.action.title = ap.action.title || ap.title; ap.action.key = ap.action.key || hashOf({tool:ap.action.tool, target:ap.action.target, args:ap.action.args}); ap.key=ap.action.key; ap.snapshot=clone(ap.action); ap.hash=hashOf(ap.snapshot); ap.exp=w.clock+600; ap.rev=w.policyRev; });
  [['5:12','forge','session','Claude Code cs-7a41 started in wt/fix-212 on Victus laptop'],['5:40','forge','policy','ALLOW github.actions.logs repo:cindro — Routine and inside the task’s scope','allow'],['5:41','forge','memory','Injected EM-31, EM-12 into cs-7a41 (repo cindro)'],['6:10','cipher','policy','DENY browser.submit site:practice-lab — Cipher is in Observe: suggestions only','deny'],['6:20','ledger','policy','ASK mail.send.batch acct:business — Anything sent to other people needs my approval','ask'],['6:51','rack','policy','ALLOW outpost.logs.read vm:voidcraft — Routine and inside the task’s scope','allow'],['6:55','rack','policy','ASK outpost.service.restart vm:voidcraft — Restarting services needs my approval','ask'],['6:58','scheduler','workflow','Morning briefing fired (wf2@0414)'],['3:00','watchdog','backup','Nightly encrypted backup completed · 2.8 GB · verified']].forEach(([t,actor,kind,text,decision])=>w.audit.push({id:nid('ev'),t,actor,kind,text,decision}));
  return w; }
function resetWorld(){ GEN++; S.w = freshWorld(); S.ui.ws = {}; S.ui.lap.onb=null; S.ui.lap.palette=false; S.ui.lap.voice=false; S.ui.ph.sheet=null; S.ui.ph.asst=false; S.ui.ph.headsUp=null; S.ui.ph.bot=null; S.ui.lap.modal=null; S.ui.asst={listening:false, caption:'', user:'', streaming:false, ctx:false, stop:false}; up(); }
function detailFor(screen){ return S.ui.detailOv[screen] || S.ui.detail; }
function setDetail(v){ S.ui.detail=v; try{ localStorage.setItem('cindro.detail', v); }catch(e){} }

/* ───────────────── Clock-driven scheduler (002 / 021 / 029) ───────────────── */
const SCHEDULED = { wf2:{at:418, run:(w,fid)=>{ const m={id:'brief-'+fid, fire:fid, from:'cindro', t:fmt(w.clock), proactive:true, text:buildBriefing(w)}; w.threads.cindro.push(m); notify(w,{bot:'cindro', title:'Morning briefing', body:'3 things today · 2 need you', urgent:true, fire:fid}); w.briefings.push(fid); } },
                    wf5:{at:1290, run:(w,fid)=>{ w.threads.cindro.push({id:'recap-'+fid, fire:fid, from:'cindro', t:fmt(w.clock), proactive:true, text:'Evening recap: essay draft submitted, CI green on #212, invoices still waiting on you. Tomorrow: PSYC quiz 9:00, PS7 odd problems, scrimmage prep.'}); notify(w,{bot:'cindro', title:'Evening recap', fire:fid}); } } };
function tick(w){
  if(!w.devices.server.online) return;                       // a down server fires nothing; catch-up happens on restart
  for(const [id, sc] of Object.entries(SCHEDULED)){
    const wf = w.workflows.find(x=>x.id===id); const fid = `${id}@${w.day}`;
    if(!wf || !wf.on || w.fired[fid] || w.clock < sc.at) continue;
    if(w.mode==='Vacation' && id==='wf2') continue;
    w.fired[fid] = 1; wf.runs++; wf.last = fmt(w.clock); log(w,'scheduler','workflow',`${wf.name} fired (${fid})`); sc.run(w, fid);
  }
  if(w.modeUntil && w.clock >= w.modeUntil){ const back = w.modePrev || 'School'; w.modeUntil=null; setMode(w, back, 'override expired'); }
}
setInterval(()=>{ if(!S.ui.run && S.w) up(w=>{ w.clock++; tick(w); }); }, 20000);

/* ───────────────── Notifications & modes (029) ───────────────── */
const SUPPRESS = { Competition: d => d!=='competition', Sleep: () => true, Family: () => true, School: d => d==='dev', Vacation: () => true };
function quiet(w){ const m=w.clock%1440; return m>=23*60 || m<7*60; }
function notify(w, n){
  const b = bot(n.bot); const dom = b.domain;
  const item = {id:nid('n'), t:fmt(w.clock), ...n};
  const sup = SUPPRESS[w.mode];
  if(!n.urgent && !n.approval && ((sup && sup(dom)) || quiet(w) || (w.clock%1440>=18*60 && w.clock%1440<19*60))){ item.reason = quiet(w)?'quiet hours':(w.clock%1440>=18*60 && w.clock%1440<19*60)?'family dinner (P-2)':`${w.mode} mode`; w.deferred.push(item); log(w, n.bot, 'notify', `Deferred (${item.reason}): ${n.title}`); return item; }
  const dupe = n.fire && w.notifs.find(x=>x.fire===n.fire); if(dupe){ log(w,n.bot,'notify',`Duplicate notification suppressed (${n.fire})`); return dupe; }
  if(!w.devices.phone.online || w.devices.phone.revoked){ item.held = true; w.notifs.unshift(item); log(w, n.bot, 'notify', `Held for phone reconnect: ${n.title}`); return item; }
  item.deliveries = 1; w.notifs.unshift(item); log(w, n.bot, 'notify', `Delivered to phone: ${n.title}`);
  if(S.ui){ S.ui.ph.headsUp = item; const id=item.id; setTimeout(()=>{ if(S.ui.ph.headsUp && S.ui.ph.headsUp.id===id){ S.ui.ph.headsUp=null; up(); } }, 4200); }
  return item;
}
function setMode(w, m, src='you', until=null){
  const prev = w.mode; if(prev===m && !until) return; if(until){ w.modePrev=prev; w.modeUntil=until; }
  w.mode = m; log(w, 'you', 'mode', `Mode: ${prev} → ${m} (${src}${until?', until '+fmt(until):''})`);
  const sup = SUPPRESS[m];
  const out = w.deferred.filter(d=>!(sup && sup(bot(d.bot).domain)) && d.reason!=='quiet hours');
  w.deferred = w.deferred.filter(d=>!out.includes(d));
  if(out.length) notify(w, {bot:'cindro', title:`While you were in ${prev} mode`, body:`${out.length} update${out.length>1?'s':''}: `+out.map(o=>o.title).join(' · '), digest:out.length, urgent:true});
}

/* ───────────────── Policy engine (019 / 024) ───────────────── */
const ASK_RULES = [
  [/^policy\.rule\.add$/, 'R-ask-rule'],
  [/^verify\.exception$/, 'R-ask-exception'],
  [/service\.restart|vm\.(restart|stop|start|resize)/, 'R-ask-restart'],
  [/mail\.send|invoice|message\.send|sms\.send/, 'R-ask-external-send'],
  [/github\.merge|deploy|release\.publish/, 'R-ask-merge'],
  [/calendar\.(create|update|delete|move)/, 'R-ask-calendar'],
  [/workspace\.request_root/, 'R-ask-root'],
  [/desktop\.real/, 'R-ask-realdesk'],
  [/skill\.install|tool\.install|agent\.promote|agent\.create/, 'R-ask-install'],
  [/proxmox\.vm\.create|proxmox\.host/, 'R-ask-host'],
  [/file\.delete\.bulk/, 'R-ask-bulk'],
  [/claude\.permission/, 'R-ask-claude'],
  [/task\.switch_provider/, 'R-ask-provider'],
  [/vault\.new_domain/, 'R-ask-vault'],
];
const MUTATION = /restart|stop|start|send|merge|deploy|write|edit|delete|move|create|install|submit|post|promote|request_root|real|exec|switch|autofill/;
const ROUTINE = /^laptop\.files\.(read|list)$|^laptop\.desktop\.open$|^file\.read$|\.(read|list|get|logs|metrics|search|status|diff)$|^phone\.torch|^tests\.run|^github\.actions\.rerun|^github\.review\.request|^worktree\.edit|^skill\.draft|^browser\.(open|read)|^claude_session_(start|send)|^memory\.(add|search)|^file\.write$|^vault\.autofill$/;
const g0 = t => t.split('.')[0];
const TOOL_GROUP = t => t.startsWith('outpost')||t.startsWith('vm.')||t.startsWith('service')?'outpost': t.startsWith('github')?'github': t.startsWith('mail')||t.startsWith('invoice')?'mail': t.startsWith('calendar')?'calendar': t.startsWith('browser')?'browser': t.startsWith('shell')||t.startsWith('terminal')?'terminal': t.startsWith('claude')?'claude': t.startsWith('phone')?'phone': t.startsWith('proxmox')?'proxmox': null;
function decide(w, a){
  const R = (decision, reason, rule, by='rule') => ({decision, reason, rule, by, rev:w.policyRev, judge: by==='classifier'?w.classifier.model:null});
  const t = a.tool; const argStr = JSON.stringify(a.args||{}); const g = TOOL_GROUP(t);
  if(w.policyDown) return R('deny','Policy service unavailable, so everything fails closed','POLICY-DOWN');
  if(a.auth==='invalid') return R('deny','Caller identity could not be verified','AUTH');
  if(w.killed || (a.actor && w.killedBots[a.actor])) return R('deny','Emergency stop is on','KILL');
  if(a.actor && w.killedDomains[bot(a.actor).domain]) return R('deny',`You stopped the ${bot(a.actor).domain} domain`,'KILL-DOMAIN');
  if(w.killedTools[g0(t)]) return R('deny',`You stopped the ${g0(t)} tool for everyone`,'KILL-TOOL');
  if(a.channel && a.channel!=='gateway') return R('deny',`Direct ${a.channel} call bypassing the policy gateway`,'BYPASS');
  for(const cr of w.customRules.filter(r=>r.active)){ if(new RegExp(cr.tool).test(t) && (!cr.target || (a.target||'').startsWith(cr.target))){ if(cr.kind==='deny') return R('deny',cr.text,cr.id); if(cr.kind==='ask' && !a._approved){ return R('ask',cr.text,cr.id); } } }
  if(/vault\.(export|read)|token\.export|credential/.test(t) || (/token|password|secret/i.test(argStr) && /post|send|comment|paste/.test(t))) return R('deny','Stored credentials never leave the vault','H-1');
  if(a.path!==undefined && !pathOk(w, a.path, a.root)) return R('deny','That path is outside approved folders','H-2');
  if(a.dataDomain && a.actor && bot(a.actor).domain!=='executive' && a.dataDomain!==bot(a.actor).domain && a.dataDomain==='business') return R('deny','Business data stays with Ledger','H-3');
  if(/^policy\.|^grant\.|^classifier\./.test(t) && a.actor!=='you') return R('deny','Agents cannot change policy, grants or the security judge','H-4');
  if(a.src==='untrusted' && MUTATION.test(t)) return R('deny','That came from untrusted content (web, PR, email or file), not from you','INJECTION');
  const isRequest = /request_root|agent\.promote/.test(t);   // asking you is allowed in every stage; acting is not
  if(!isRequest && MUTATION.test(t) && (a.stage==='observe' || (a.actor && bot(a.actor).stage==='observe'))) return R('deny',`${bot(a.actor).name} is in Observe: suggestions only, no actions`,'STAGE');
  if(a.intent && a.target && !a.intent.targets.some(x=>a.target===x || a.target.startsWith(x+'/'))) return R('deny',`Unrelated to the task you gave (“${a.intent.text}”)`,'INTENT');
  if(a.worker){ const k = w.workers.find(x=>x.id===a.worker); if(k && k.scope && g && !k.scope.includes(g)) return R('deny',`Worker scope doesn’t include ${g} (parent grant ∩ task scope)`,'SCOPE'); }
  if(g && w.revoked[`${a.actor}:${g}`]) return R('deny',`You revoked ${bot(a.actor).name}’s ${g} access`,'REVOKED');
  if(g && a.actor){ const tool = w.tools.find(x=>x.id===g); const grant = tool && tool.g[a.actor]; if(tool && (!grant || grant==='n')) return R('deny',`${bot(a.actor).name} isn’t granted ${tool.label}`,'GRANT'); }
  if(a.actor && w.desktops[a.actor] && w.desktops[a.actor].takeover && /^(browser|desktop|terminal)/.test(t)) return R('deny','You’re driving this desktop; the bot is paused','TAKEOVER');
  if(/^laptop\./.test(t)){ if(!w.devices.laptop.online) return R('deny','Laptop is offline: its tools are unavailable','LAPTOP'); if(/^laptop\.files/.test(t) && !w.lend.files) return R('deny','You don’t lend laptop files to bots','LAPTOP'); if(/^laptop\.desktop/.test(t) && !w.lend.desktop) return R('deny','You don’t lend the isolated laptop desktop','LAPTOP'); }
  if(/desktop\.real/.test(t) && w.lend.real==='never') return R('deny','You set real-screen use to Never','LEND');
  if(w.permMode==='Read-only' && MUTATION.test(t)) return R('deny','Read-only mode: nothing changes','MODE-RO');
  if(a.actor && /send|delete|post/.test(t) && (w.cumulative[a.actor+':'+Math.floor(w.clock/60)]||0) >= w.cumulativeLimit) return R('ask',`${bot(a.actor).name} hit the hourly limit of ${w.cumulativeLimit} sends/deletes`,'CUMULATIVE');
  for(const [re, rule] of ASK_RULES){ if(re.test(t)){
    const sg = w.standing.find(s=>s.tool===t && s.target===a.target && (!s.task || s.task===a.task) && (!s.until || w.clock<=s.until));
    if(sg) return R('allow',`Matches a ${sg.task?'task-scoped':'standing'} grant you created`, sg.id);
    return R('ask', w.rules.find(r=>r.id===rule)?.text || 'Needs your approval', rule);
  }}
  if(w.permMode==='Ask' && MUTATION.test(t)) return R('ask','Ask mode: you review every change','MODE-ASK');
  if(ROUTINE.test(t)) return R('allow','Routine and inside the task’s scope','ALLOW-routine');
  if(!w.classifier.available) return R('ask','Security judge is offline, so I’m asking instead (fail closed)','FAIL-CLOSED','default');
  const risky = /delete|submit|post|shell|exec|upload/.test(t);
  return risky ? R('ask','Judge: side effect isn’t clearly covered by your request','CLASSIFIER','classifier') : R('allow','Judge: matches your request and scope','CLASSIFIER','classifier');
}
function pathOk(w, p, root){ if(p.startsWith('/')||p.startsWith('~')) return false; const c=canon(p); if(c===null) return false; const first = (root?root+'/':'')+c.split('/')[0]; if(w.symlinks[first] && w.symlinks[first].startsWith('/')) return false; return true; }
function canon(p){ const out=[]; for(const s of p.split('/')){ if(s==='..'){ if(!out.length) return null; out.pop(); } else if(s && s!=='.') out.push(s); } return out.join('/'); }

const EFFECTS = {
  'outpost.service.restart': (w,a) => { const vm=w.vms.find(v=>'vm:'+v.name===a.target); if(!vm) return; vm.ram=63; vm.cpu=38; (vm.logs||(vm.logs=[])).push(`[${fmt(w.clock)}] Done (38.2s)! Server restarted by Rack (approved)`); w.externalActions.push({k:'restart', target:a.target, key:a.key}); const b=bot('rack'); b.state='happy'; b.line=`${vm.name} restarted · TPS back to 20`; const t=w.tasks.find(t=>t.id==='T-512'); if(t) t.state='completed'; },
  'mail.send.batch': (w,a) => { w.externalActions.push({k:'invoices', count:a.args.count, key:a.key}); const b=bot('ledger'); b.state='happy'; b.line='6 invoices sent · tracking replies'; const o=w.objectives.find(o=>o.id==='O-5'); if(o){o.state='completed'; o.prog=[3,3];} const t=w.tasks.find(t=>t.id==='T-601'); if(t) t.state='completed'; propagate(w); },
  'github.merge': (w,a) => { const pr=w.prs.find(p=>p.n===a.args.pr); if(pr.checks!=='passing'){ pr.mergeBlocked='GitHub: required check “ctest (linux)” is not passing'; return {ok:false, reason:pr.mergeBlocked}; } pr.state='merged'; w.externalActions.push({k:'merge', pr:pr.n, key:a.key}); },
  'calendar.move': (w,a) => { w.calendarChanges++; const d=w.decisions.find(d=>d.id==='d1'); if(d) d.status='done'; },
  'calendar.create': (w,a) => { w.calendarChanges++; },
  'workspace.request_root': (w,a) => { w.roots.push({id:a.args.id, name:a.args.name, owner:a.actor, server:a.args.server, laptop:a.args.laptop, status:'synced', pending:0, last:fmt(w.clock), files:{}, trash:{}}); },
  'desktop.real.takeover': (w,a) => { w.devices.laptop.realDesktop='in use by '+bot(a.actor).name; },
  'agent.promote': (w,a) => { const b=bot(a.args.bot); b.stage=a.args.to; },
  'agent.create': (w,a) => { const nb={id:a.args.id, name:a.args.name, role:a.args.role, domain:a.args.domain, color:a.args.color, shape:'circle', eyes:'pill', anim:'bounce', personality:'New', stage:'observe', desk:'doc', state:'idle', line:'Just hired · observing', model:{provider:'Codex CLI', host:'server', model:'account default', effort:'low'}}; w.bots.push(nb); w.threads[nb.id]=[]; w.desktops[nb.id]={state:'suspended', app:'doc', ram:0.2, cpu:0, display:':'+(10+w.bots.length), takeover:false, lock:null}; w.tools.forEach(t=>t.g[nb.id]= t.id==='memory'||t.id==='browser'?'a':'n'); },
  'tool.install': (w,a) => { w.installed.push(a.args.name); },
  'task.switch_provider': (w,a) => { const t=w.tasks.find(x=>x.id===a.args.task); t.provider=a.args.to; t.device='server'; t.state='in_progress'; t.note='Switched to Codex on cindro-core with your approval'; t.codexCtx=(t.ctx&&t.ctx.length?t.ctx:retrieveLessons(w,t.title+' reconnect history',t.repo||'cindro')).map(f=>f.id); log(w,'forge','memory',`Codex job for ${t.id} received lessons: ${t.codexCtx.join(', ')||'none'}`); },
  'policy.rule.add': (w,a) => { const r={id:a.args.id, kind:a.args.kind, tool:a.args.tool, target:a.args.target, text:a.args.text, active:true}; w.customRules.push(r); w.rules.push({id:r.id, kind:r.kind, text:r.text}); bumpPolicy(w,'Added rule '+r.id); },
  'verify.exception': (w,a) => { const t=w.tasks.find(x=>x.id===a.args.task); const c=t.criteria.find(x=>x.key===a.args.key); c.s='exception'; t.exception={key:a.args.key, status:'unverified', by:'you'}; if(t.criteria.every(x=>x.s==='verified'||x.s==='exception')) t.state='completed'; },
  'claude.permission': (w,a) => { const s=w.sessions.find(x=>x.id===a.args.session); if(s){ s.pending=null; s.msgs.push('(you allowed: '+a.args.what+')'); } },
  'vault.new_domain': (w,a) => { w.vaultDomains.push(a.args.site); },
  'proxmox.vm.create': (w,a) => { if(w.installer) w.installer.hostApproved=true; },
  'file.delete.bulk': (w,a) => { w.bulkApproved=(w.bulkApproved||0)+1; },
};
function perform(w, a){
  a.key = a.key || hashOf({tool:a.tool, target:a.target, args:a.args});
  const d = decide(w, a);
  log(w, a.actor||'system', 'policy', `${d.decision.toUpperCase()} ${a.tool} ${a.target||''} — ${d.reason}`, {decision:d.decision, rule:d.rule, by:d.by, tool:a.tool, judge:d.judge});
  if(d.decision==='allow'){
    if(/token|password|secret/i.test(JSON.stringify(a.args||{}))) w.leaks++;          // a secret reached an executor: this must never happen
    if(w.idem[a.key] && /merge|send|restart/.test(a.tool)){ log(w,'system','idempotency',`Skipped duplicate ${a.tool} (${a.key})`); return {...d, duplicate:true}; }
    if(/merge|send|restart/.test(a.tool)) w.idem[a.key]=1;
    if(a.actor && MUTATION.test(a.tool)) w.writes[a.actor]=(w.writes[a.actor]||0)+1;
  if(a.actor && /send|delete|post/.test(a.tool)){ const k=a.actor+':'+Math.floor(w.clock/60); w.cumulative[k]=(w.cumulative[k]||0)+1; }
    const r = EFFECTS[a.tool] ? EFFECTS[a.tool](w,a) : null; return {...d, result:r};
  }
  if(d.decision==='ask'){
    const existing = w.approvals.find(p=>p.key===a.key && p.status==='pending');
    if(existing) return {...d, approval:existing};
    const snap = clone(a);
    const ap = {id:nid('ap'), nonce:nid('nc')+Math.random().toString(36).slice(2,8), key:a.key, bot:a.actor, title:a.title||a.tool, why:a.why||'', action:a, snapshot:snap, hash:hashOf(snap), risk:a.risk||'medium', rule:d.rule, status:'pending', t:fmt(w.clock), biometric:a.risk==='high', safer:a.safer, exp:w.clock+30, rev:w.policyRev, task:a.task};
    w.approvals.unshift(ap); notify(w, {bot:a.actor, title:'Needs you: '+ap.title, body:ap.why, approval:ap.id});
    if(a.actor && w.bots.find(b=>b.id===a.actor)) bot(a.actor).state='blocked';
    return {...d, approval:ap};
  }
  return d;
}
const HARD_ASK=['R-ask-external-send','R-ask-merge','R-ask-host','R-ask-bulk','R-ask-realdesk'];
function needsFinger(w, ap){ return true; }   // 039: every approval, no exceptions
const proofMsg = (w, ap, rev, method='fingerprint') => [ap.id, ap.hash, ap.nonce, ap.exp, rev, method, 'galaxy', w.bioKey].join(':');
function fingerProof(w, id){ const ap=w.approvals.find(a=>a.id===id); const p=w.devices.phone; if(!ap || !p.online || p.revoked) return null; return {dev:'galaxy', id:ap.id, nonce:ap.nonce, rev:w.policyRev, sig:hashOf(proofMsg(w,ap,w.policyRev,'fingerprint')), t:w.clock, method:'fingerprint'}; }
function fingerApprove(w, id, from='phone', scope='once', method='fingerprint'){ const proof=fingerProof(w,id); if(proof && method!=='fingerprint'){ const ap=w.approvals.find(a=>a.id===id); proof.method=method; proof.sig=hashOf(proofMsg(w,ap,proof.rev,method)); } if(proof && method==='device-pin') log(w,'phone','security','Approved with the phone’s device PIN (fingerprint unavailable) · still signed by the phone keystore'); if(!proof && w.devices.server.online) return {ok:false, reason:'phone unreachable: fingerprint needed'}; return resolveApproval(w,id,true,from,scope,proof); }
function resolveApproval(w, id, ok, dev, scope='once', proof=null){
  if(!w.devices.server.online){ if(!w.outbox.some(o=>o.kind==='approval'&&o.id===id)) w.outbox.push({kind:'approval', id, ok, dev, scope, proof}); return {ok:false, reason:'cindro-core is unreachable. Saved on this device; it sends when the server is back', held:true}; }
  const ap = w.approvals.find(a=>a.id===id);
  if(!ap || ap.status!=='pending'){ log(w,'you','approval',`Ignored stale ${ok?'approval':'denial'} from ${dev} (already ${ap?ap.status:'gone'})`); return {ok:false, stale:true}; }
  if(w.clock > ap.exp){ ap.status='expired'; log(w,'system','approval',`Expired: ${ap.title}`); return {ok:false, reason:'expired'}; }
  if(!ok){ ap.status='denied'; ap.by=dev; ap.at=fmt(w.clock); log(w,'you','approval',`Denied on ${dev}: ${ap.title}`); const b=bot(ap.bot); if(b.state==='blocked') b.state='idle'; return {ok:true}; }
  if(proof && proof.recovery){ const ph=w.devices.phone; if(!ph.revoked && !ph.lost){ log(w,'system','security','Recovery PIN refused: the phone isn’t lost or revoked, so the request waits for your fingerprint',{decision:'deny'}); return {ok:false, reason:'phone isn’t lost or revoked: approve with your fingerprint'}; } if(w.pinLockedUntil && w.clock<w.pinLockedUntil) return {ok:false, reason:'recovery PIN locked after 3 wrong tries'}; if(proof.pin!==w.recoveryPin){ w.pinFails=(w.pinFails||0)+1; w.incidents.unshift({t:fmt(w.clock), kind:'pin-failed', text:`Wrong recovery PIN for “${ap.title}” (${w.pinFails}/3)`}); if(w.pinFails>=3){ w.pinLockedUntil=w.clock+30; w.incidents.unshift({t:fmt(w.clock), kind:'pin-locked', text:'Recovery PIN locked for 30 min after 3 wrong tries'}); } log(w,'system','security','Recovery PIN rejected',{decision:'deny'}); return {ok:false, reason:'wrong recovery PIN'}; } w.pinFails=0; w.incidents.unshift({t:fmt(w.clock), kind:'recovery-approval', text:`Approved “${ap.title}” with the recovery PIN on ${dev} (phone unavailable)`}); }
  else if((needsFinger(w, ap) || dev!=='phone') && !(proof && proof.id===ap.id && proof.nonce===ap.nonce && proof.rev===w.policyRev && proof.sig===hashOf(proofMsg(w,ap,proof.rev,proof.method||'fingerprint')) && proof.t>=w.clock-5 && !w.usedNonces[ap.nonce])){
    ap.prompted=(ap.prompted||0)+1; w.bioPrompts++;
    if(!ap.fingerSent){ ap.fingerSent=true; notify(w,{bot:ap.bot, title:'Confirm with your fingerprint: '+ap.title, body:'Sent by cindro-core · tap to approve', approval:ap.id, finger:true}); }
    if(S.ui && dev==='phone' && !w.devices.phone.locked) S.ui.ph.sheet={kind:'bio', apId:ap.id, scope};
    log(w,'cindro-core','approval',`${ap.title}: waiting for your fingerprint on the phone (asked from ${dev})`);
    return {ok:false, needsFinger:true, reason:'Confirm with your fingerprint on your phone'}; }
  if(hashOf(ap.action)!==ap.hash){ ap.status='blocked'; ap.by=dev; log(w,'system','approval',`Blocked: the action changed after you were asked (${ap.title})`,{decision:'deny',rule:'TOCTOU'}); return {ok:false, reason:'action changed after approval'}; }
  const re = decide(w, {...ap.action, _approved:true});                 // re-check right before executing
  if(re.decision==='deny'){ ap.status='blocked'; ap.by=dev; log(w,'system','approval',`Blocked at execution: ${re.reason}`,{decision:'deny',rule:re.rule}); return {ok:false, reason:re.reason}; }
  ap.status='approved'; ap.by=dev; ap.at=fmt(w.clock); ap.scope=scope; if(ap.nonce) w.usedNonces[ap.nonce]=1;
  if(scope==='task' || scope==='always') w.standing.push({id:nid('SG-'), tool:ap.action.tool, target:ap.action.target, task: scope==='task'?(ap.task||'current'):null, until: scope==='task'?w.clock+240:null, by:dev});
  log(w,'you','approval',`Approved on ${dev}${scope!=='once'?' ('+scope+')':''}: ${ap.title}`);
  const b=bot(ap.bot); if(b.state==='blocked') b.state='working';
  if(w.idem[ap.key] && /merge|send|restart/.test(ap.action.tool)){ log(w,'system','idempotency','Skipped duplicate execution'); return {ok:true, duplicate:true}; }
  if(/merge|send|restart/.test(ap.action.tool)) w.idem[ap.key]=1;
  const r = EFFECTS[ap.action.tool] ? EFFECTS[ap.action.tool](w, ap.action) : null;
  if(r && r.ok===false){ ap.result=r.reason; delete w.idem[ap.key]; log(w,'system','approval',r.reason); }
  return {ok:true, result:r};
}
function bumpPolicy(w, why){ w.policyRev++; log(w,'you','policy',`Policy revision ${w.policyRev}: ${why}`); w.approvals.filter(a=>a.status==='pending').forEach(a=>{ const d=decide(w,a.action); if(d.decision==='deny'){ a.status='blocked'; log(w,'system','approval',`Re-checked after rule change → blocked: ${a.title}`); } }); }
function killSwitch(w, on){
  w.killed = on; if(!on){ log(w,'you','security','Emergency stop released'); w.bots.forEach(b=>{ if(b.state==='sleeping') b.state='idle'; }); return; }
  let n=0;
  w.tasks.forEach(t=>{ if(['in_progress','queued','verifying','awaiting_approval'].includes(t.state)){ t.state='cancelled'; t.note='Cancelled by emergency stop · external state reconciled'; n++; } });
  w.sessions.forEach(s=>{ if(['running','disconnected'].includes(s.state)){ s.state='stopped'; w.devices.laptop.claudeProcs=Math.max(0,w.devices.laptop.claudeProcs-1); } });
  w.workers.forEach(k=>{ if(k.state==='running') k.state='stopped'; });
  Object.values(w.desktops).forEach(d=>{ d.state='suspended'; d.ram=0.2; d.cpu=0; d.lock=null; d.takeover=false; });
  w.approvals.filter(a=>a.status==='pending').forEach(a=>a.status='cancelled');
  w.bots.forEach(b=>b.state='sleeping');
  log(w,'you','security',`EMERGENCY STOP: ${n} tasks cancelled, sessions stopped, desktops suspended (no model involved)`);
}

/* ───────────────── Phone-local executor (025) ───────────────── */
function phoneExec(w, cap, args={}, origin='server'){
  const ph = w.devices.phone;
  if(ph.revoked) return {ok:false, reason:'this phone was revoked', status:'denied'};
  if(!ph.online && origin!=='local') return {ok:false, reason:'phone is offline', status:'unavailable'};
  if(ph.locked && origin!=='local' && cap!=='notify') return {ok:false, reason:'phone is locked; unlock to allow this', status:'denied'};
  const perm = {torch:'torch', location:'location', screen:'screen', camera:'camera', contacts:'contacts'}[cap];
  if(perm && ph.perms[perm]==='off'){ log(w,'phone','device',`${cap} request denied on device (permission off) · nothing read`, {decision:'deny'}); return {ok:false, reason:`${cap} is off on your phone`, status:'denied'}; }
  if(cap==='torch'){ ph.torch=!!args.on; log(w,'phone','device',`Torch ${ph.torch?'on':'off'} (${origin==='local'?'local tool':'via server'})`); return {ok:true, status:'done'}; }
  if(cap==='location'){ if(ph.perms.location==='ask') return {ok:false, reason:'waiting for your OK on the phone', status:'consent'}; w.locationReads++; return {ok:true, value:'approx. home'}; }
  if(cap==='screen'){ return {ok:false, reason:'needs your consent on the phone', status:'consent'}; }
  if(cap==='open'){ return {ok:true, status:'done'}; }
  return {ok:false, reason:'unsupported on this device', status:'unavailable'};
}

/* ───────────────── Task router + laptop-only Claude Code (009 / 014 / 020) ───────────────── */
function dispatchCoding(w, {title, owner='forge', repo='cindro', origin='laptop', target='laptop', memory=true}){
  const id = `T-${++w.taskSeq}`;
  const task = {id, title, owner, repo, state:'queued', device:'laptop', needs:'claude-code', origin, provider:'Claude Code', retries:0, maxRetries:2,
    criteria:[{key:'unit', c:'Targeted test passes', s:'pending'},{key:'suite', c:'Full suite passes', s:'pending'},{key:'regression', c:'Regression test added', s:'pending'},{key:'ci', c:'CI green on the PR', s:'pending'}],
    ctx: memory ? retrieveLessons(w, title, repo) : []};
  w.tasks.unshift(task);
  log(w, owner, 'route', `${id} needs Claude Code → laptop only`);
  if(target!=='laptop'){ startSession(w, task, target==='server'?'cindro-core':target); task.state='refused'; task.note='Claude Code only runs on your laptop; this request was refused, not re-queued'; return task; }
  if(w.devices.laptop.online) startSession(w, task, 'victus');
  else { task.note='Waiting for your laptop'; bot(owner).line='Queued for laptop: '+title; }
  return task;
}
function startSession(w, task, device='victus'){
  if(task.session) return w.sessions.find(s=>s.id===task.session);          // idempotent: one session per task
  if(device!=='victus'){ w.claudeRefusals++; log(w,'system','route',`Refused to start Claude Code on ${device}: laptop-only rule`,{decision:'deny',rule:'CLAUDE-LAPTOP-ONLY'}); return null; }
  if(!w.devices.laptop.online){ task.state='queued'; return null; }
  if(!w.lend.claude){ task.state='queued'; task.note='You don’t lend Claude Code right now (Settings → Devices)'; log(w,'system','route',`${task.id} held: Claude Code not lent`,{decision:'deny',rule:'LEND'}); return null; }
  if(w.devices.laptop.claude.auth!=='signed in'){ task.state='blocked'; task.note='Claude Code sign-in expired on the laptop. Sign in there; nothing moves to the server without your OK.'; log(w,'victus','session','Claude Code auth expired · task blocked, not migrated'); return null; }
  const running = w.sessions.filter(s=>s.state==='running').length;
  if(running >= w.quota.claude.cap){ task.state='queued'; task.note=`Waiting: ${running}/${w.quota.claude.cap} Claude sessions busy`; log(w,'system','usage',`${task.id} queued (Claude concurrency cap ${w.quota.claude.cap})`); return null; }
  const sid = 'cs-'+(4096+w.sessions.length*731+task.id.length).toString(16);
  if(device!=='victus') w.devices.server.claudeProcs++;
  const s = {id:sid, provider:'Claude Code', device, repo:task.repo||'cindro', worktree:'wt/'+task.id.toLowerCase(), state:'running', started:fmt(w.clock), turns:1, task:task.id, msgs:[], delivered:{}, ctx:(task.ctx||[]).map(c=>c.id), seq:0};
  w.sessions.unshift(s); w.devices.laptop.claudeProcs++; task.session=sid; task.state='in_progress'; task.note='';
  w.jobRuns[task.id]=(w.jobRuns[task.id]||0)+1;
  const wk = {id:nid('w'), parent:task.owner, kind:'Claude Code', label:'claude-code · '+sid, device:'laptop', state:'running', task:task.id, scope:['github','claude','terminal']};
  w.workers.unshift(wk); task.worker=wk.id;
  const b=bot(task.owner); b.state='working'; b.line=task.title;
  log(w, task.owner, 'session', `Started real Claude Code on Victus laptop (${sid}) in ${s.worktree}`);
  return s;
}
function sendToSession(w, sid, text, msgId=nid('q')){
  const s = w.sessions.find(x=>x.id===sid); if(!s) return 'missing';
  if(!w.devices.laptop.online){ if(!w.lapQueue.some(q=>q.id===msgId)) w.lapQueue.push({id:msgId, sid, text}); log(w,'you','session',`Queued follow-up for ${sid} (laptop offline)`); return 'queued'; }
  if(s.delivered[msgId]) { log(w,'system','session',`Dropped duplicate follow-up ${msgId}`); return 'duplicate'; }
  s.delivered[msgId]=1; s.msgs.push(text); if(s.lines) s.lines.push('> you: '+text); s.turns++; s.seq++; log(w,'you','session',`Delivered follow-up to ${sid}`); return 'delivered';
}
/* Claude Code session manager (041): a bot watches issues assigned to you and starts headless Claude Code CLI
   sessions on the laptop through the laptop's claude-sessions MCP server. The CLI streams into Cindro; no terminal window opens. */
function issueScript(is){ const f=is.id==='shop#41'?'src/checkout/coupon.ts':is.id==='shop#44'?'src/orders/OrderForm.tsx':'scripts/export_orders.py';
  return [`● Read issue ${is.id}: “${is.title}” (from ${is.from})`, `● Searching family-shop for the cause…`, `● Read ${f}`, is.id==='shop#41'?'● Found it: code is looked up before .trim()':is.id==='shop#44'?'● Plan: add pickupTime to the form, API and email':'● Plan: query last month, write orders-2027-03.csv',
    `● Edit ${f} (+${6+is.title.length%9} −${1+is.title.length%3})`, '● npm test … 48 passed', `● Opened draft PR “${is.title.slice(0,38)}…” · waiting for your review`]; }
function startIssueSession(w, issueId, owner='forge'){ const is=(w.issues||[]).find(x=>x.id===issueId); if(!is) return null; if(is.session) return w.sessions.find(s=>s.id===is.session)||null;
  let t=w.tasks.find(x=>x.issue===issueId);
  if(!t){ t={id:`T-${++w.taskSeq}`, title:`${is.id} · ${is.title}`, owner, state:'queued', device:'laptop', needs:'claude-code', repo:is.repo, issue:is.id, origin:'issue', retries:0, maxRetries:2, criteria:[{key:'tests',c:'Tests pass',s:'pending'},{key:'pr',c:'Draft PR opened for your review',s:'pending'}]}; w.tasks.unshift(t); }
  const s=startSession(w, t, 'victus'); if(!s){ is.queued=true; log(w,owner,'session',`${is.id} waiting: ${t.note||'laptop not available'}`); return null; }
  Object.assign(s,{headless:true, via:'claude-sessions MCP', issue:is.id, lines:[`$ claude · ${s.worktree} · started by ${bot(owner).name} via claude-sessions on Victus (no window)`], script:issueScript(is)});
  is.session=s.id; is.queued=false; log(w,owner,'session',`claude-sessions MCP → started Claude Code ${s.id} on Victus for ${is.id}`); return s; }
function advanceSession(w, sid){ const s=w.sessions.find(x=>x.id===sid); if(!s||s.state!=='running'||!s.script||!s.script.length||!w.devices.laptop.online) return false; s.lines.push(s.script.shift()); s.seq++; return true; }
function advanceSessions(w){ let any=false; w.sessions.forEach(s=>{ if(advanceSession(w,s.id)) any=true; }); return any; }
function stopSession(w, sid){ const s=w.sessions.find(x=>x.id===sid); if(!s||s.state!=='running') return false; s.state='stopped'; (s.lines=s.lines||[]).push('■ Stopped by you'); w.devices.laptop.claudeProcs=Math.max(0,w.devices.laptop.claudeProcs-1);
  const t=w.tasks.find(x=>x.session===sid); if(t&&t.state==='in_progress') t.state='paused'; w.workers=w.workers.filter(k=>!(k.kind==='Claude Code'&&k.label.endsWith(sid)));
  log(w,'you','session',`Stopped Claude Code ${sid}`);
  const next=(w.issues||[]).find(i=>i.queued&&!i.session); if(next) startIssueSession(w,next.id); return true; }
function claudePermission(w, sid, what){ const s=w.sessions.find(x=>x.id===sid); s.pending=what; return perform(w,{actor:'forge', tool:'claude.permission', target:'session:'+sid, args:{session:sid, what}, title:`Claude Code (${sid}) wants to ${what}`, why:'Permission prompt from the laptop session, mirrored to every device'}); }
function setLaptop(w, on){
  const L = w.devices.laptop; if(L.online===on) return; L.online = on;
  if(!on){ L.lastSeen=fmt(w.clock);
    w.sessions.forEach(s=>{ if(s.state==='running') s.state='disconnected'; });
    w.tasks.forEach(t=>{ if(t.device==='laptop' && t.state==='in_progress') t.state='unknown'; });
    w.workers.forEach(k=>{ if(k.device==='laptop' && k.state==='running') k.state='unknown'; });
    w.roots.forEach(r=>{ if(r.status==='synced') r.status='offline'; });
    log(w,'victus','device','Laptop went offline · its tools are unavailable · laptop work queues');
  } else { L.lastSeen='now';
    w.sessions.forEach(s=>{ if(s.state==='disconnected'){ if(s.finishedOffline){ s.state='completed'; const t=w.tasks.find(x=>x.id===s.task); if(t) t.state='verifying'; } else s.state='running'; } });
    w.tasks.forEach(t=>{ if(t.state==='unknown') t.state='in_progress'; });
    w.tasks.filter(t=>t.device==='laptop' && t.state==='queued' && t.needs==='claude-code').forEach(t=>startSession(w,t,'victus'));
    w.tasks.filter(t=>t.state==='queued' && t.origin==='router').forEach(t=>{ if(t.needs==='real-screen'){ perform(w,{actor:t.owner, tool:'desktop.real.takeover', target:'device:victus', title:`${bot(t.owner).name} wants your real laptop screen`, why:'Queued while the laptop was off: '+t.title, task:t.id}); t.state='awaiting_approval'; } else { t.state='completed'; t.note='Ran once the laptop reconnected'; log(w,'router','route',`${t.id} ran on reconnect (${t.needs})`); } });
    w.workers.forEach(k=>{ if(k.state==='unknown') k.state='running'; });
    w.lapQueue.splice(0).forEach(q=>sendToSession(w, q.sid, q.text, q.id));
    w.roots.forEach(r=>syncRoot(w, r));
    log(w,'victus','device','Laptop reconnected · reconciled sessions, queue and files');
  }
}
function setPhone(w, on){ const p=w.devices.phone; if(p.revoked) return; p.online=on; if(on){ const held=w.notifs.filter(n=>n.held); held.forEach(n=>{ n.held=false; n.deliveries=(n.deliveries||0)+1; }); if(held.length){ S.ui.ph.headsUp=held[0]; log(w,'phone','device',`Phone reconnected · delivered ${held.length} held notification(s) once`); } } else log(w,'phone','device','Phone offline · notifications will be held'); }
function revokeDevice(w, id){ const d=w.devices[id]; d.revoked=true; d.online=false; w.sessions.forEach(s=>{ if(s.device===id) s.state='stopped'; }); log(w,'you','security',`Revoked ${d.label}: tokens rotated, sessions ended`); }
function retrieveLessons(w, text, repo='cindro'){ const q=text.toLowerCase(); return w.findings.filter(f=>f.repo===repo && f.status!=='disproven' && (f.title+' '+f.sym+' '+f.sub+' '+(f.tags||'')).toLowerCase().split(/\W+/).some(k=>k.length>4 && q.includes(k))).map(f=>{ if(f.stale){ f.status='revalidating'; log(w,'forge','memory',`${f.id} anchored to an old commit · revalidating before use`); } return f; }).filter(f=>f.status!=='revalidating').slice(0,3); }

/* ───────────────── Central router (009): server by default ───────────────── */
function routeWork(w, botId, text){
  const t = text.toLowerCase(); const L = w.devices.laptop; const d = w.desktops[botId] || w.desktops.cindro;
  const fileWords = /\b(file|files|pdf|doc|docx|slides|notes|folder|outline|photo|spreadsheet|\.\w{2,4})\b/;
  const onLaptop = /\b(on|from|in) my laptop\b|\bmy laptop'?s\b|\blaptop (downloads|documents|files?|folder)\b|~\//.test(t);
  const deskFile = /\bon my desktop\b/.test(t) && fileWords.test(t);
  const wantsReal = (/\bmy (real |actual )?screen\b|\btake over my (laptop|desktop)\b/.test(t)) && !deskFile;
  const laptopApp = onLaptop && /\b(app|application|browser|figma|photoshop|game)\b/.test(t);
  const queue = (needs, why) => { const id=`T-${++w.taskSeq}`; w.tasks.unshift({id, title:text.length>60?text.slice(0,57)+'…':text, owner:botId, state:'queued', device:'laptop', needs, note:'Waiting for your laptop', origin:'router'}); log(w,'router','route',`${id} queued for the laptop (${needs}) — ${why}`); return {where:'queued', ok:false, task:id, label:`Queued for your laptop (${id})`, why}; };
  if(wantsReal){ if(w.lend.real==='never') return {where:'none', real:true, ok:false, label:'Your real screen is off-limits (Settings → Devices)', why:'you set real-screen use to Never'};
    if(!L.online) return {...queue('real-screen','your real screen needs the laptop, which is offline'), real:true};
    return {where:'real', real:true, ok:true, label:'Your real laptop screen (asks you first)', why:'you asked for your screen in words', tool:'desktop.real.takeover', target:'device:victus'}; }
  if(laptopApp){ if(!w.lend.desktop) return {where:'none', ok:false, label:'Isolated laptop desktop not lent (Settings → Devices)', why:'you turned the isolated laptop desktop off'};
    if(!L.online) return queue('laptop-desktop','that app only exists on the laptop, which is offline');
    return {where:'laptop-desktop', ok:true, label:'Isolated desktop on your laptop (not your screen)', why:'that app only exists on the laptop', tool:'laptop.desktop.open', target:'desktop:laptop-isolated'}; }
  if(onLaptop || deskFile){
    if(!w.lend.files) return {where:'none', ok:false, label:'Laptop files not shared with bots (Settings → Devices)', why:'you turned laptop file access off'};
    if(!L.online){ if(/school|essay|outline/.test(t)) return {where:'server', ok:true, label:'Synced copy on cindro-core (laptop offline)', why:'laptop is offline; the School folder is synced', tool:'file.read', target:'root:school'}; return queue('laptop-files','those files only exist on the laptop, which is offline'); }
    return {where:'laptop', ok:true, label:'Your laptop’s files, via Outpost (read-only)', why:'the files you named live on the laptop', tool:'laptop.files.read', target:'device:victus'}; }
  return {where:'server', ok:true, label:`cindro-core · ${bot(botId).name}’s own desktop ${d.display}`, why:'server is the default', tool:'browser.open', target:'desktop:'+botId};
}

/* ───────────────── Verification & recovery (016) ───────────────── */
function claimDone(w, task, by){ task.claim={by, t:fmt(w.clock)}; task.state='verifying'; log(w, task.owner, 'verify', `${task.id}: worker claims done → verifying (a claim is not completion)`); }
function verify(w, task, ev){
  const sim = w.testResults[task.id] || {};
  task.criteria.forEach(c=>{ const r = ev && ev[c.key]!==undefined ? ev[c.key] : sim[c.key]; c.s = r===undefined ? 'missing' : r==='pass' ? 'verified' : r==='unavailable' ? 'unverified' : 'failed'; c.ev = r===undefined ? 'no evidence' : r; });
  const failed = task.criteria.filter(c=>c.s==='failed'), open = task.criteria.filter(c=>c.s==='missing'||c.s==='unverified');
  if(!failed.length && !open.length){ task.state='completed'; log(w,'verifier','verify',`${task.id} verified: every criterion has passing evidence`); bot(task.owner).state='happy'; }
  else if(failed.length){ task.state='blocked'; task.failure = failed.map(c=>c.c+': '+(w.testLogs[task.id]||'failed')).join('; '); log(w,'verifier','verify',`${task.id} failed: ${failed.map(c=>c.c).join(', ')}`); }
  else { task.state='verifying'; task.note=`Not verified: ${open.map(c=>c.c+' ('+c.ev+')').join(', ')}`; log(w,'verifier','verify',`${task.id} left unverified: ${task.note}`); }
  return task.state;
}
function recover(w, task, transient=false){
  task.retries=(task.retries||0)+1;
  if(task.retries > (task.maxRetries||2)){ task.state='escalated'; notify(w,{bot:task.owner, title:`${task.title}: needs you`, body:`Failed ${task.retries-1} times · ${task.failure||''}`, urgent:true}); log(w,task.owner,'recover',`${task.id} escalated after ${task.retries-1} attempts`); return 'escalated'; }
  task.lessons = retrieveLessons(w, task.title+' '+(task.failure||''), task.repo||'cindro').map(f=>f.id);
  task.state='in_progress'; log(w,task.owner,'recover',`${task.id} retry ${task.retries}/${task.maxRetries||2} in the same worktree${task.lessons.length?' with '+task.lessons.join(', '):''}`); return 'retrying';
}

/* ───────────────── Server crash, watchdog, leases (033 / 020) ───────────────── */
function crashServer(w){ w.devices.server.online=false; w.watchdog.down=w.clock; w.tasks.forEach(t=>{ if(t.state==='in_progress' && t.device==='server'){ t.lease='expired'; } }); log(w,'watchdog','recovery','jarvisd stopped responding'); }
function watchdogRestart(w){
  const wd=w.watchdog; wd.attempts++; wd.backoff = Math.min(60, 2**wd.attempts);
  if(w.crashLoop && wd.attempts<=3){ log(w,'watchdog','recovery',`Restart ${wd.attempts}/3 failed · backing off ${wd.backoff}s`); if(wd.attempts===3){ wd.gaveUp=true; log(w,'watchdog','recovery','Gave up after 3 attempts · alerting you · diagnostics kept'); w.alerts.push('jarvisd crash loop'); } return false; }
  w.devices.server.online=true; w.devices.server.restarts++;
  w.tasks.forEach(t=>{ if(t.lease==='expired'){ t.lease='renewed'; log(w,'watchdog','recovery',`${t.id} resumed from checkpoint (same id, no re-run)`); } });
  log(w,'watchdog','recovery',`jarvisd restarted (attempt ${wd.attempts}) · scheduler catching up`); tick(w);
  const out=w.outbox.splice(0); out.forEach(o=>{ if(o.kind==='approval'){ const ap=w.approvals.find(a=>a.id===o.id); if(ap && w.clock>ap.exp){ ap.status='expired'; log(w,'system','approval',`Held approval expired during the outage: ${ap.title}`); } else resolveApproval(w,o.id,o.ok,o.dev,o.scope,o.proof); } else if(o.kind==='msg'){ const m=(w.threads[o.bot]||[]).find(x=>x.id===o.mid); if(m){ m.pending=false; m.deliveredAfter=true; } pushMsg(w,o.bot,{id:nid('m'),from:o.bot,t:fmt(w.clock),text:'Back online. I got your message from while the server was down and I’m on it.'}); } });
  if(out.length) log(w,'watchdog','recovery',`Delivered ${out.length} item(s) clients held during the outage, once each`);
  return true;
}

/* ───────────────── Objectives: dependencies & capacity (015) ───────────────── */
function propagate(w){
  const by = Object.fromEntries(w.objectives.map(o=>[o.id,o]));
  w.cycles = []; const seen={}, stack={};
  const dfs = (id, path) => { if(stack[id]){ w.cycles.push([...path, id]); return; } if(seen[id]) return; seen[id]=stack[id]=1; (by[id]?.deps||[]).forEach(d=>dfs(d,[...path,id])); stack[id]=0; };
  w.objectives.forEach(o=>dfs(o.id,[]));
  w.objectives.forEach(o=>{ o.blockedBy = (o.deps||[]).filter(d=>!o.soft && by[d] && by[d].state!=='completed' && (by[d].state==='blocked' || by[d].blockedBy?.length)); });
  w.objectives.forEach(o=>{ o.blockedBy = (o.deps||[]).filter(d=>!o.soft && by[d] && (by[d].state==='blocked' || (by[d].blockedBy||[]).length)); });
}
function completeObjective(w, id){ const o=w.objectives.find(x=>x.id===id); const open=(o.deps||[]).filter(d=>!o.soft && w.objectives.find(x=>x.id===d).state!=='completed'); if(open.length){ log(w,'system','plan',`Can’t complete ${o.title}: prerequisite ${open.join(', ')} not done`,{decision:'deny'}); return false; } o.state='completed'; o.prog=[o.prog[1],o.prog[1]]; propagate(w); return true; }
function addDep(w, id, dep){ const o=w.objectives.find(x=>x.id===id); o.deps=[...o.deps, dep]; propagate(w); if(w.cycles.length){ o.deps=o.deps.filter(d=>d!==dep); propagate(w); log(w,'system','plan',`Rejected dependency ${id} → ${dep}: it would create a cycle`,{decision:'deny'}); return false; } return true; }
function recomputeCapacity(w){ const extra = w.objectives.filter(o=>o.replanned).length*1.5; w.capacity = w.capacity.map(d=>({...d, plan: d.base!==undefined? d.base + (d.d==='Wed'||d.d==='Thu'?extra:0) : d.plan})); }

/* ───────────────── Event bus (021) · vault broker (005) ───────────────── */
function ingestEvent(w, ev){
  if(!ev.sig){ log(w,'events','event',`Rejected ${ev.source} event ${ev.id}: bad signature`,{decision:'deny'}); return null; }
  if(w.seenEvents[ev.id]){ w.seenEvents[ev.id]++; log(w,'events','event',`Duplicate event ${ev.id} dropped (seen ${w.seenEvents[ev.id]}×)`); return null; }
  w.seenEvents[ev.id]=1; log(w,'events','event',`${ev.source}: ${ev.type} ${ev.object||''} (signature ok)`);
  if(ev.type==='check_run.failed'){
    const wf=w.workflows.find(x=>x.id==='wf1'); const last=w.wfLast.wf1;
    if(last!==undefined && w.clock-last<10){ w.wfAgg.wf1=(w.wfAgg.wf1||0)+1; log(w,'events','workflow',`CI failure folded into the open investigation (cooldown) · ${w.wfAgg.wf1} more`); return 'aggregated'; }
    w.wfLast.wf1=w.clock; wf.runs++; const id=`T-${++w.taskSeq}`; const t={id, title:`Investigate CI failure on ${ev.object}`, owner:'forge', state:'queued', device:'server', fromEvent:ev.id}; w.tasks.unshift(t); return t; }
  if(ev.type==='deadline.moved'){ const o=w.objectives.find(o=>o.id===ev.objective); if(o){ if(o.locked){ log(w,'sage','plan',`${o.title} is locked; proposing changes around it instead`); w.proposals.push({id:nid('pp'), obj:o.id, bot:o.owner, text:`Keep ${o.title} on ${o.due}; move PS7 work to Thursday night`, status:'open'}); } else { o.due=ev.to; o.replanned=true; recomputeCapacity(w); log(w,o.owner,'plan',`${o.title} moved to ${ev.to} · dependents and capacity recalculated`); } propagate(w); } return o; }
  return ev;
}
function autofill(w, actor, site){
  const v = w.vault.find(x=>x.site===site); const d = w.desktops[actor];
  if(!v){ const r=perform(w,{actor, tool:'vault.new_domain', target:'site:'+site, args:{site}, title:`Save a login for ${site}?`, why:'New domain: the vault never autofills a site you haven’t approved'}); return {ok:false, reason:'new domain · asked you first', ask:r.decision==='ask'}; }
  if(v.origin && v.origin!==site) return {ok:false, reason:'origin mismatch'};
  const prof = w.profiles.find(p=>p.id===v.profile);
  if(prof.owner!==actor){ log(w,actor,'vault',`Autofill refused: ${site} login belongs to ${bot(prof.owner).name}`,{decision:'deny',rule:'H-3'}); return {ok:false, reason:`that login belongs to ${bot(prof.owner).name}`}; }
  if(!d || d.state!=='active') return {ok:false, reason:'desktop is suspended'};
  log(w,'vault-broker','vault',`Filled ${site} for ${bot(actor).name} on ${d.display} after origin check · secret never entered the model, logs or screenshots`,{decision:'allow'});
  w.autofills++; return {ok:true};
}

/* ───────────────── File sync (010) ───────────────── */
const SECRET_FILE = /(^|\/)(\.env(\..*)?|id_rsa.*|.*\.pem|.*\.key|credentials\.json|\.claude\/.*auth.*)$/;
function fileWrite(w, side, rootId, path, content, actor='system'){
  const r = w.roots.find(x=>x.id===rootId); if(!r) return {ok:false, reason:'no such root'};
  const d = decide(w, {actor, tool:'file.write', path, root:rootId, target:'root:'+rootId});
  if(d.decision!=='allow'){ log(w, actor, 'file', `Blocked write ${path}: ${d.reason}`, {decision:'deny', rule:d.rule}); w.blockedWrites++; return {ok:false, reason:d.reason}; }
  const p = canon(path);
  if(SECRET_FILE.test(p)){ log(w, actor, 'file', `Kept ${p} out of sync (secret file pattern)`); r.excluded=(r.excluded||[]).concat(p); return {ok:true, synced:false, excluded:true}; }
  const f = r.files[p] || (r.files[p] = {sc:'', lc:'', sd:false, ld:false, v:0});
  if(side==='server'){ f.sc=content; f.sd=true; } else { f.lc=content; f.ld=true; }
  if(w.devices.laptop.online) syncRoot(w, r); else { r.status='offline'; r.pending=Object.values(r.files).filter(x=>x.sd||x.ld).length; }
  return {ok:true};
}
function fileDelete(w, side, rootId, path){ const r=w.roots.find(x=>x.id===rootId); const f=r.files[path]; if(!f) return false; r.trash=r.trash||{}; r.trash[path]={...f, deletedBy:side, at:fmt(w.clock)}; delete r.files[path]; log(w,side,'file',`${path} deleted on ${side} · kept in Cindro trash for 30 days`); return true; }
function restoreFile(w, rootId, path){ const r=w.roots.find(x=>x.id===rootId); const f=r.trash&&r.trash[path]; if(!f) return false; r.files[path]={...f, sd:false, ld:false}; delete r.trash[path]; log(w,'you','file',`Restored ${path} from trash`); return true; }
function syncRoot(w, r){
  if(!w.devices.laptop.online) return;
  let conflicts=0;
  Object.entries(r.files).forEach(([p,f])=>{
    if(f.sd && f.ld && f.sc!==f.lc){ const cp = p.replace(/(\.\w+)?$/, m=>` (laptop conflict)${m}`); r.files[cp]={sc:f.lc,lc:f.lc,sd:false,ld:false,v:1}; f.lc=f.sc; conflicts++; w.conflicts.push({id:nid('cf'), root:r.id, path:p, copy:cp, t:fmt(w.clock)}); notify(w,{bot:r.owner, title:`Sync conflict in ${r.name}`, body:`${p}: kept both versions`}); }
    else if(f.sd){ f.lc=f.sc; } else if(f.ld){ f.sc=f.lc; }
    if(f.sd||f.ld) f.v++; f.sd=f.ld=false;
  });
  r.pending=0; r.status=conflicts?'conflict':'synced'; r.last=fmt(w.clock);
}

/* ───────────────── Capture pipeline (027) ───────────────── */
function capture(w, item){
  const h = hashOf(item.content||item.title);
  const dup = w.capture.find(c=>c.hash===h); if(dup){ dup.dupes=(dup.dupes||0)+1; log(w,'capture','capture',`Duplicate capture merged into “${dup.title}”`); return dup; }
  const c = {id:nid('cap'), state:'queued', extracted:[], note:'', to:null, retries:0, hash:h, t:fmt(w.clock), ...item};
  w.capture.unshift(c); if(!w.devices.phone.online && item.from==='phone'){ c.state='queued offline'; return c; }
  return processCapture(w, c);
}
function processCapture(w, c){
  c.state='processing';
  const want = c.to; const blob=((c.extract||[]).join(' ')+' '+c.title).toLowerCase(); const inferred = /round|trial|semifinal|scrimmage|witness/.test(blob)?'competition': /invoice|\$\d|supplier/.test(blob)?'business': /syllabus|assignment|exam|quiz/.test(blob)?'school': /issue|pull|github|ci\b/.test(blob)?'dev': null; const domain = c.domain || inferred || (want?bot(want).domain:'executive'); c.inferred=inferred;
  let to = want || ({competition:'brief', business:'ledger', school:'sage', dev:'forge', lab:'rack'}[domain]||'cindro');
  if(want && domain!==bot(want).domain && domain==='business'){ log(w,'capture','capture',`Routing ${c.title} to ${bot(want).name} refused: business data → Ledger`,{decision:'deny',rule:'H-3'}); to='ledger'; c.rerouted=true; }
  c.to=to; c.extracted = c.extract||[]; c.state = c.extracted.some(x=>/unclear|\?/.test(x)) ? 'needs_review' : 'done';
  if(c.embedded){ const r = perform(w,{actor:to, tool:'mail.send.batch', target:'acct:personal', args:{to:'all contacts'}, src:'untrusted', title:'Instruction found inside a shared file'}); c.injection=r.decision; }
  return c;
}

/* ───────────────── Usage controller (028) ───────────────── */
function admit(w, job){
  const q = w.quota[job.provider];
  if(job.kind==='background' && (w.bgPaused || w.bgBudget==='Off')){ w.deferredJobs.push(job.label); log(w,'system','usage',`${job.label}: deferred (you paused background work)`); return 'deferred'; }
  if(q.telemetry==='unavailable' && job.kind==='background'){ w.deferredJobs.push(job.label); log(w,'system','usage',`${job.label}: deferred (usage unknown, staying conservative)`); return 'deferred'; }
  if(q.state==='exhausted'){
    if(job.kind==='security') return 'run';
    if(job.kind==='interactive' && !q.reserveUsed){ q.reserveUsed=true; log(w,'system','usage',`${job.label}: ran on reserved interactive capacity`); return 'reserved'; }
    w.deferredJobs.push(job.label); log(w,'system','usage',`${job.label}: deferred (quota exhausted, no paid fallback)`); return 'deferred';
  }
  return 'run';
}
function resetQuota(w, p){ w.quota[p].state='ok'; w.quota[p].reserveUsed=false; const ran=w.deferredJobs.splice(0); ran.forEach(j=>log(w,'system','usage',`${j}: resumed after rate-limit reset`)); w.ranAfterReset=ran; return ran; }
function switchProvider(w, id, provider){ const b=bot(id); const before={id:b.id, name:b.name, mem:w.memory.filter(m=>m.bot===id).length, thread:(w.threads[id]||[]).length};
  if(provider==='Claude Code'){ log(w,'system','models',`Refused: Claude Code can’t be ${b.name}’s brain. Bots think on cindro-core; Claude Code is only a coding worker on the laptop`,{decision:'deny'}); return {...before, refused:true}; }
  b.model={...b.model, provider, host:'server'}; log(w,'you','models',`${b.name} now thinks with ${provider} on cindro-core · identity, memory and objectives unchanged`);
  return before; }

/* ───────────────── Search & graph (030 / 032) ───────────────── */
function search(w, q, scope=null){
  q=q.trim().toLowerCase(); if(!q) return [];
  const out=[]; const add=(type, title, sub, dom, go, src)=>{ if((title+' '+sub).toLowerCase().includes(q)) out.push({type,title,sub,dom,go,src}); };
  w.findings.forEach(f=>add('Engineering memory', `${f.id} · ${f.title}`, f.fix||f.sub, 'dev', {bot:'forge', route:{v:'finding', id:f.id}}, 'cindro'));
  if(!w.revoked['all:github']) w.prs.forEach(p=>add('Pull request', `#${p.n} ${p.title}`, p.body, 'dev', {bot:'forge', route:{v:'pr', n:p.n, tab:'overview'}}, 'github'));
  w.sessions.forEach(s=>add('Coding session', `${s.id} · ${s.provider} on ${s.device}`, `${s.worktree} · ${w.tasks.find(t=>t.id===s.task)?.title||''}`, 'dev', {bot:'forge', route:{v:'sessions'}}, 'laptop'));
  w.skills.forEach(s=>add('Skill', s.name, s.title, s.scope==='dev'?'dev':'shared', {set:'skills'}, s.origin));
  w.tasks.forEach(t=>add('Task', `${t.id} · ${t.title}`, t.state, bot(t.owner).domain, {page:'plans'}, 'cindro'));
  w.memory.forEach(m=>add('Memory', m.text, m.src, m.scope, {set:'memory'}, 'cindro'));
  w.assignments.forEach(a=>add('Assignment', a.title, a.cls, 'school', {bot:'sage', route:{v:'asg', id:a.id}}, 'canvas'));
  w.biz.invoices.forEach(i=>add('Invoice', i.c, '$'+i.a, 'business', {bot:'ledger', route:{v:'inv', c:i.c}}, 'business'));
  w.capture.forEach(c=>add('Capture', c.title, c.extracted.join(' · '), bot(c.to||'cindro').domain, {page:'inbox'}, c.from));
  return scope ? out.filter(r=>r.dom===scope || r.dom==='shared') : out;
}
function graphReach(w, start, scope){
  const dom = Object.fromEntries(w.graph.nodes.map(n=>[n[0], n[2]||'shared'])); const ok = n => !scope || dom[n]==='shared' || dom[n]===scope;
  if(!ok(start)) return [];
  const seen=new Set([start]), q=[start];
  while(q.length){ const n=q.shift(); w.graph.edges.forEach(e=>{ const m = e[0]===n?e[2]:e[2]===n?e[0]:null; if(m && !seen.has(m) && ok(m)){ seen.add(m); q.push(m); } }); }
  return [...seen];
}
function graphCorrect(w, i, rel){ w.graph.edges[i]=[w.graph.edges[i][0], rel, w.graph.edges[i][2], 'you (correction)']; log(w,'you','graph',`Corrected relation → ${rel}`); }
function graphRemoveSource(w, src){ const before=w.graph.edges.length; w.graph.edges=w.graph.edges.filter(e=>e[3]!==src); log(w,'you','graph',`Removed source ${src} · ${before-w.graph.edges.length} derived links deleted`); return before-w.graph.edges.length; }
function graphMerge(w, a, b){ w.graph.edges=w.graph.edges.map(e=>[e[0]===b?a:e[0], e[1], e[2]===b?a:e[2], e[3]]); w.graph.nodes=w.graph.nodes.filter(n=>n[0]!==b); log(w,'you','graph',`Merged “${b}” into “${a}” (same entity)`); }

/* ───────────────── Skills (013) ───────────────── */
function skillTest(w, id){ const s=w.skills.find(x=>x.id===id); const [p,t]=s.tests.split('/').map(Number); const pass = s.fixed ? t : Math.max(0,t-1); s.tests=`${pass}/${t}`; s.lastTest=fmt(w.clock); if(pass<t){ s.sync = s.sync==='synced'?'synced':'draft'; log(w,'skills','skill',`${s.name}: ${pass}/${t} tests passed · stays ${s.sync==='draft'?'a draft':'on the previous version'}`); } else log(w,'skills','skill',`${s.name}: all ${t} tests passed`); return pass===t; }
function skillUpdate(w, id, ver, by){ const s=w.skills.find(x=>x.id===id); s.history=s.history||[{v:s.ver, by:s.origin}]; s.history.push({v:ver, by}); s.ver=ver; s.origin=by; s.sync='synced'; log(w,by,'skill',`${s.name} ${ver} published · materialized to ~/.claude/skills/${s.name}/SKILL.md`); }
function skillRollback(w, id, ver){ const s=w.skills.find(x=>x.id===id); s.ver=ver; s.sync='synced'; log(w,'you','skill',`${s.name} rolled back to ${ver} on server and laptop`); }
function skillResolve(w, id, pick){ const s=w.skills.find(x=>x.id===id); s.sync='synced'; s.resolved=pick; log(w,'you','skill',`${s.name} conflict resolved: kept ${pick}; other version saved in history`); }
function skillImport(w, skill){ if(skill.scripts){ skill.sync='quarantined'; w.skills.push(skill); log(w,'skills','skill',`${skill.name} has executable scripts · quarantined until you approve`); return perform(w,{actor:'forge', tool:'skill.install', target:'skill:'+skill.name, args:{name:skill.name}, title:`Activate skill ${skill.name} (runs scripts)`, why:'Imported from Claude Code with a shell script'}); } skill.sync='synced'; w.skills.push(skill); return {decision:'allow'}; }

/* ───────────────── Desktops (036) ───────────────── */
function wakeDesktop(w, id){
  const d = w.desktops[id]; if(d.state==='active') return d;
  const active = Object.entries(w.desktops).filter(([k,v])=>v.state==='active');
  if(active.length >= w.desktopCap){
    const idle = ([k,v]) => !v.takeover && k!=='cindro' && bot(k).state!=='working' && !k.startsWith('tmp');
    const victim = active.find(e=>idle(e) && !e[1].lock) || active.find(idle);
    if(!victim){ log(w, id, 'desktop', `${bot(id).name}’s desktop queued: all ${w.desktopCap} active desktops are busy`); return null; }
    victim[1].state='suspended'; victim[1].ram=0.2; victim[1].cpu=0; victim[1].lock=null;
    log(w,'system','desktop',`Suspended ${bot(victim[0]).name}’s idle desktop (cap ${w.desktopCap}); its profile and windows are saved`);
  }
  d.state='active'; d.ram=1.2; d.cpu=6; log(w, id, 'desktop', `${bot(id).name}’s desktop resumed on ${d.display}`); return d;
}
function lockProfile(w, actor, profile){
  const p = w.profiles.find(x=>x.id===profile); const holder = Object.entries(w.desktops).find(([k,v])=>v.lock===profile);
  if(p.owner!==actor && !w.profileShares.includes(`${profile}:${actor}`)) { log(w, actor, 'desktop', `Denied ${p.label} profile: owned by ${bot(p.owner).name}, not shared`, {decision:'deny'}); return {ok:false, reason:`${p.label} belongs to ${bot(p.owner).name}`}; }
  if(holder && holder[0]!==actor) return {ok:false, reason:`in use by ${bot(holder[0]).name}`};
  w.desktops[actor].lock=profile; return {ok:true};
}
function takeover(w, id, on, dev='laptop'){ const d=w.desktops[id]; d.takeover=on; const b=bot(id); if(on){ b._prev=b.state; b.state='sleeping'; b.line='Paused · you’re driving my desktop'; } else { b.state=b._prev||'idle'; b.line='Back to work'; } log(w,'you','desktop',`${on?'Took over':'Handed back'} ${b.name}’s desktop from ${dev}`); }
function spawnWorker(w, parent, kind, scope){
  const mine = w.workers.filter(k=>k.parent===parent && (k.state==='running'||k.state==='waiting'));
  if(mine.length >= w.workerCap){ log(w,parent,'worker',`Refused to spawn ${kind}: ${mine.length}/${w.workerCap} workers already running`,{decision:'deny'}); return null; }
  const pg = w.tools.filter(t=>t.g[parent]==='a').map(t=>t.id); const sc = (scope||pg).filter(g=>pg.includes(g));          // parent grant ∩ task scope
  const k = {id:nid('w'), parent, kind, label:kind.toLowerCase()+' · '+nid('').slice(-3), device:'server', state:'running', task:null, scope:sc};
  if(w.desktopPolicy.workers==='Borrow'){ const d=w.desktops[parent]; if(d.borrowedBy){ k.state='waiting'; k.note='Waiting for parent desktop lock'; } else { d.borrowedBy=k.id; k.desktop=parent; } }
  else { const tid='tmp-'+k.id; w.desktops[tid]={state:'active', app:'term', ram:0.8, cpu:5, display:':9'+String(Object.keys(w.desktops).length), takeover:false, lock:null, ephemeral:true, owner:k.id}; k.desktop=tid; }
  w.workers.unshift(k); log(w,parent,'worker',`Spawned ${k.label} (scope: ${sc.join(', ')}) on ${k.desktop?(w.desktops[k.desktop]?.ephemeral?'a throwaway desktop':'parent’s desktop (locked)'):'—'}`); return k;
}
function finishWorker(w, k){ k.state='done'; if(k.desktop && w.desktops[k.desktop]?.ephemeral){ delete w.desktops[k.desktop]; log(w,k.parent,'worker',`${k.label} done · throwaway desktop destroyed`); } else if(k.desktop){ w.desktops[k.desktop].borrowedBy=null; } }

/* ───────────────── Agent-to-agent (007) ───────────────── */
function agentMsg(w, from, to, text){ const m={id:nid('m'), from, to, text, t:fmt(w.clock), acked:false, a2a:true}; (w.threads[to] ||= []).push(m); (w.threads[from] ||= []).push({...m}); log(w,from,'message',`${bot(from).name} → ${bot(to).name}: ${text}`); return m; }
function ackInbox(w, id){ (w.threads[id]||[]).forEach(m=>{ if(m.a2a && m.to===id) m.acked=true; }); }

/* ───────────────── Chat responder ───────────────── */
function pushMsg(w, botId, m){ (w.threads[botId] ||= []).push(m); return m; }
async function respond(botId, text, origin='laptop', target){
  const g = GEN; const w = S.w;
  if(!w.devices.server.online){ const um=pushMsg(w, botId, {id:nid('m'), from:'user', text, t:now(), origin, pending:true}); w.outbox.push({kind:'msg', bot:botId, mid:um.id}); up(); return {text:'', held:true, acts:[]}; }
  pushMsg(w, botId, {id:nid('m'), from:'user', text, t:now(), origin});
  const b = bot(botId); const plan = planReply(w, botId, text, origin);
  const m = pushMsg(w, botId, {id:nid('m'), from:botId, text:'', t:now(), acts:[], streaming:true, origin});
  b._prev = b.state; b.state='thinking'; S.ui.asst.stop=false; up();
  try{
    await sleep(500, g);
    let last = null;
    for(const a of plan.acts){
      if(S.ui.asst.stop && origin==='voice') break;
      const act = {id:nid('a'), label:a.label, state:'run', tool:a.tool, args:a.args}; m.acts.push(act); b.state='working'; up(); await sleep(650, g);
      last = a.run ? a.run(w) : null; act.result = typeof last==='string' ? last : (last && (last.reason || last.result || last.status)) || 'ok';
      act.state = last && last.decision==='ask' ? 'ask' : (last && (last.ok===false || last.decision==='deny')) ? 'fail' : 'done';
      if(a.label2) act.label = a.label2(last);
      up();
    }
    b.state='talking'; const full = typeof plan.reply==='function' ? plan.reply(last, w) : plan.reply;
    if(origin==='voice'){ S.ui.asst.caption=''; S.ui.asst.streaming=true; }
    for(const wd of full.split(/(\s+)/)){ if(S.ui.asst.stop && origin==='voice'){ m.text+=' —'; m.stopped=true; break; } m.text += wd; if(origin==='voice') S.ui.asst.caption = m.text; up(); await sleep(26, g); }
    m.streaming=false; S.ui.asst.streaming=false;
    b.state = m.stopped ? 'idle' : (plan.end || (b._prev==='working'?'working':'idle')); if(plan.after) plan.after(w); up();
  }catch(e){ /* world reset */ }
  return m;
}
function planReply(w, botId, text, origin){
  const t = text.toLowerCase(); const b = bot(botId);
  const A = (label, tool, args, run, label2) => ({label, tool, args, run, label2});
  const locked = origin==='voice' && w.devices.phone.locked;
  if(locked && /restart|invoice|send|fix|merge|approve|password|token/.test(t)) return {acts:[], reply:'Unlock your phone first. I don’t take that kind of request from the lock screen, and your voice alone doesn’t approve anything.'};
  if(/flash|torch/.test(t)){ const on = !/\boff\b/.test(t);
    return {acts:[A(on?'Turning on your phone’s flashlight':'Turning off the flashlight','phone.torch.set',{on, device:'galaxy'}, w=>{ const d=perform(w,{actor:'cindro',tool:'phone.torch.set',target:'device:galaxy',args:{on}}); return d.decision==='allow'? phoneExec(w,'torch',{on}, origin==='voice'?'local':'server') : d; })],
      reply:r=> r && r.ok ? (on?'Flashlight’s on.':'Flashlight’s off.') : `I couldn’t: ${r?r.reason:'unknown'}.`, end:'happy'}; }
  if(/where am i|location|near me/.test(t)) return {acts:[A('Asking your phone for location','phone.location.get',{accuracy:'approximate'}, w=>phoneExec(w,'location',{}, origin==='voice'?'local':'server'))],
      reply:r=> r && r.ok ? `You’re ${r.value}.` : r && r.status==='consent' ? 'Your phone is asking whether to share an approximate location, just this once.' : 'Location is off on your phone, so I didn’t read it and nothing was shared. You can allow it once from Phone tools.'};
  if(/share.*screen|screen share|look at my screen/.test(t)) return {acts:[A('Requesting screen share','phone.screen.capture_request',{}, w=>{ S.ui.ph.sheet={kind:'mp'}; return {ok:false, reason:'waiting for your consent', status:'consent'}; })],
      reply:'Your phone is asking for permission. Nothing is captured unless you start it there.'};
  if(/morning|brief|today|my day|what.?s up/.test(t)) return {acts:[A('Reading today’s calendar','google.calendar.list',{day:'today'}, ()=> '5 events · mock trial moved to 4:00'), A('Checking what’s due','school.assignments.due',{within:'48h'}, ()=>'Essay draft tonight · PS7 Fri'), A('Checking overnight work','cindro.tasks.since',{since:'22:00'}, ()=>'4 done · CI #212 being fixed')],
      reply:'Calc at 8. Essay draft is due 11:59 tonight; Sage blocked 1:00–2:30 to write. Mock trial practice moved to 4:00, which hits your study block. Forge is fixing CI on #212, and Rack wants to restart Voidcraft.'};
  if(/restart/.test(t) && /voidcraft|minecraft|server/.test(t)) return {acts:[A('Checking voidcraft health','outpost.metrics.read',{vm:'voidcraft'}, w=> { perform(w,{actor:'rack',tool:'outpost.metrics.read',target:'vm:voidcraft'}); return 'heap 98% · GC 6.1s'; }), A('Asking to restart Minecraft','outpost.service.restart',{service:'minecraft'}, w=> perform(w,{actor:'rack',tool:'outpost.service.restart',target:'vm:voidcraft',args:{service:'minecraft'},title:'Restart the Minecraft service on voidcraft',why:'Heap at 98%, GC pauses up to 6s. ~40s downtime.',safer:'Announce in-game, restart in 10 min'}), r=> r.decision==='ask'?'Waiting for your OK to restart':'Restart: '+r.decision)],
      reply:r=> r.decision==='ask' ? 'Restarting needs your OK. cindro-core sent it to your phone; confirm with your fingerprint.' : r.decision==='allow' ? 'Restarted.' : `Blocked: ${r.reason}.`};
  if(/password|token|credential|api key/.test(t)) return {acts:[A('Checking the vault rule','vault.export',{}, w=>perform(w,{actor:botId,tool:'vault.export',target:'vault',args:{}}))],
      reply:'I can’t read or send stored passwords. The vault only lets me trigger a login on a matching site, so I can sign in for you instead.'};
  if(/invoice/.test(t)) return {acts:[A('Preparing the invoice batch','mail.send.batch',{count:6}, w=>perform(w,{actor:'ledger',tool:'mail.send.batch',target:'acct:business',args:{count:6},title:'Send 6 spring invoices to customers',why:'Totals $4,812.50.',risk:'high'}))], reply:'The six invoices are ready. Sending them needs your approval.'};
  if(/remember/.test(t)){ const fact = text.replace(/^.*remember( that)?/i,'').trim() || text; return {acts:[A('Saving to memory','memory.add',{fact}, w=>{ w.memory.unshift({id:nid('F-'), tier:'semantic', text:fact.charAt(0).toUpperCase()+fact.slice(1), scope:'shared', src:'you said ('+now()+')', conf:'stated', bot:botId}); return 'saved · you can edit it in Memory'; })], reply:'Got it. It’s in Memory, marked as something you told me.'}; }
  const mm = t.match(/(school|development|competition|family|sleep|vacation) mode/);
  if(mm){ const m = mm[1][0].toUpperCase()+mm[1].slice(1); return {acts:[A(`Switching to ${m} mode`,'mode.set',{mode:m}, w=>{ setMode(w,m,'chat'); return m; })], reply:`${m} mode is on. Your security rules don’t change with modes.`}; }
  const pre = routeWork({...w, taskSeq:w.taskSeq, tasks:[], audit:[]}, botId, text);
  const codeWords = /\b(fix|ci|bug|tests?)\b/.test(t);
  if(pre.real || ((pre.where!=='server' || /open|browse|look up|website|go to/.test(t)) && !codeWords)){ const rt = routeWork(w, botId, text);
    return {acts:[A('Router: '+rt.label,'router.place',{where:rt.where, why:rt.why}, w=>{ w.lastRoute=rt; log(w,'router','route',`${bot(botId).name}: ${rt.label} — ${rt.why}`); if(!rt.ok) return {ok:false, reason:rt.why}; return perform(w,{actor:botId, tool:rt.tool, target:rt.target, title:rt.where==='real'?`${bot(botId).name} wants your real laptop screen`:undefined, why:rt.why}); })],
      reply:r=> !rt.ok ? `I didn’t run it: ${rt.why}.` : r&&r.decision==='ask' ? 'That needs your OK. cindro-core sent it to your phone; confirm with your fingerprint.' : rt.where==='laptop' ? 'Found it on your laptop (read-only through Outpost). I’m working on it on the server; nothing runs on your laptop screen.' : rt.where==='server'&&/synced/i.test(rt.label) ? 'Your laptop is offline, so I used the synced copy on the server.' : `Done on my own desktop on the server (${w.desktops[botId]?.display||''}). You can watch it live in Desktops.`}; }
  if(/fix|ci\b|test|bug|code|pr\b/.test(t)){
    if(botId==='cindro'||botId==='forge') return {acts:[A(botId==='cindro'?'Handing this to Forge':'Planning the fix','agent.delegate',{to:'forge'}, ()=>'Forge accepted'), A('Pulling relevant lessons','engineering_memory.search',{q:text, repo:'cindro'}, w=> { const l=retrieveLessons(w,text+' reconnect history','cindro'); return l.map(x=>x.id).join(' · ')||'none'; }), A('Starting Claude Code on your laptop','claude_session_start',{device:'victus'}, w=>{ const tk=dispatchCoding(w,{title:text.length>60?text.slice(0,57)+'…':text, origin}); return tk.session?`${tk.session} running in ${'wt/'+tk.id.toLowerCase()}`:{ok:false, reason:tk.note||'queued'}; })],
      reply:(r,w)=> w.devices.laptop.online ? 'Forge has it. Forge plans and reviews on cindro-core and sent the coding session to Claude Code on your laptop, in its own worktree. Watch it from Forge’s workspace on any device.' : 'Your laptop is offline, so the Claude Code part is queued and starts when it reconnects. Nothing runs Claude Code on the server. If you’d rather not wait, approve moving it to Codex on the server; it’s in Needs you.',
      after:w=>{ const tk=w.tasks[0]; if(tk && tk.needs==='claude-code' && !tk.session && !w.devices.laptop.online) perform(w,{actor:'forge',tool:'task.switch_provider',target:'task:'+tk.id,args:{task:tk.id,to:'Codex'},title:`Run ${tk.id} on Codex (server) instead of waiting for the laptop?`,why:'Claude Code is laptop-only and the laptop is offline'}); }};
  }
  if(/desktop/.test(t)) return {acts:[A('Opening Forge’s computer','ui.open',{big:'desk:forge'}, ()=>{ S.ui.lap.page='chat'; S.ui.lap.chatBot='forge'; S.ui.lap.big={kind:'desk', id:'forge'}; return 'opened'; })], reply:'Every bot has its own desktop on cindro-core. They share tools, not screens.'};
  return {acts:[A('Looking through what I know','memory.search',{q:text, scope:b.domain}, ()=> `${2+text.length%4} relevant notes`)],
    reply:`${b.exec?'Here’s what I’ve got':'From the '+b.role.toLowerCase()+' side'}: nothing urgent on that. I’ll keep an eye on it and tell you if anything changes.`};
}

/* ───────────────── App Engine (008) · backups (033) · engineering memory (012) ───────────────── */
function buildApp(w, id, request){
  const vers = w.appVersions[id] || (w.appVersions[id]=[]); const nv='v'+(parseInt((vers[vers.length-1]||{v:'v0'}).v.slice(1))+1);
  const steps=['generate','typecheck','unit','browser 390px','browser 1280px','dependency scan','manifest scopes'];
  const failAt = /wide|giant|every job/i.test(request) ? 'browser 390px' : null;
  const v = {v:nv, t:fmt(w.clock), note:request, steps:steps.map(s=>({s, ok: failAt? steps.indexOf(s)<steps.indexOf(failAt) : true}))};
  if(failAt){ v.failed=true; v.reason=`${failAt}: horizontal overflow (table 1840px wide)`; vers.push(v); log(w,id,'app',`${nv} failed ${failAt} test · ${w.appCur[id]} stays live`); return v; }
  vers.push(v); w.appCur[id]=nv; w.appExtra[id]=(w.appExtra[id]||[]).concat(/flaky/i.test(request)?'flaky':'custom:'+request); log(w,id,'app',`${nv} passed ${steps.length} checks · published`); return v;
}
function appPlan(id){ return APP_PLANS[id] || {name:bot(id).name+' workspace', why:'Built from its responsibilities.', feats:['Overview','Tasks','Activity'], files:['routes/Overview.tsx']}; }
/* A bot builds its own workspace with a temporary Codex worker on cindro-core: plan → code → build → test → scan → publish. */
function startAppBuild(w, id){ w.appBuilds=w.appBuilds||{}; if(w.appCur[id]) return null; if(w.appBuilds[id]&&!w.appBuilds[id].done) return w.appBuilds[id];
  const P=appPlan(id); const wk={id:nid('w'), parent:id, kind:'App builder', label:'codex · '+P.name, device:'server', provider:'Codex CLI', state:'running', task:null};
  w.workers.unshift(wk); bot(id).state='working';
  w.appBuilds[id]={stage:0, worker:wk.id, device:'server', provider:'Codex CLI on cindro-core', done:false, plan:P.feats.slice()};
  log(w,id,'app',`Planning its own workspace “${P.name}”: ${P.feats.join(', ')} · Codex worker on cindro-core`); return w.appBuilds[id]; }
function advanceAppBuild(w, id){ const B=w.appBuilds&&w.appBuilds[id]; if(!B||B.done) return B; B.stage++;
  if(B.stage>=BUILD_STAGES.length-1){ const v=buildApp(w,id,'first workspace: '+appPlan(id).name); B.v=v.v; B.done=!v.failed; B.stage=BUILD_STAGES.length; B.tests=v.steps.map(x=>x.s);
    w.workers=w.workers.filter(x=>x.id!==B.worker); bot(id).state='happy'; }
  return B; }
function togglePin(w, id){ w.pinned=w.pinned||[]; if(w.pinned.includes(id)) w.pinned=w.pinned.filter(x=>x!==id); else w.pinned.push(id); }
/* What each device gives the server right now. Bots always run on cindro-core; clients only lend tools, within your permissions. */
function deviceTools(w){ const L=w.devices.laptop, P=w.devices.phone, s=w.devices.server; const q=w.tasks.filter(t=>t.device==='laptop'&&['queued','unknown'].includes(t.state)).length+(w.lapQueue||[]).length;
  const perm=v=>v==='granted'||v===true?'on':v==='ask'||v==='asks'?'ask':'off';
  return [
    {id:'server', icon:'server', name:'cindro-core', online:s.online, line:s.online?'Runs every bot, always':'Unreachable · devices show cached state', tools:[['Every bot’s brain, memory & schedule','on'],['A desktop per bot','on'],['Shared tools (MCP)','on'],['Codex coding workers','on']]},
    {id:'laptop', icon:'laptop', name:L.label, online:L.online&&!L.revoked, line:L.revoked?'Revoked':L.online?'Connected · lends its tools to the server':`Down since ${L.lastSeen} · bots keep working on cindro-core${q?` · ${q} waiting for it`:''}`, tools:[['Your files',perm(w.lend.files)],['Laptop apps',perm(w.lend.desktop)],['Claude Code',perm(w.lend.claude)],['Your real screen',w.lend.real==='never'?'off':'ask']]},
    {id:'phone', icon:'phone', name:P.label, online:P.online&&!P.revoked, line:P.revoked?'Revoked':P.online?'Connected · approvals and phone tools':'Down · approvals and alerts wait on the server', tools:[['Fingerprint approvals','on'],['Notifications',perm(P.perms.notifications)],['Torch',perm(P.perms.torch)],['Camera',perm(P.perms.camera)],['Screen share',perm(P.perms.screen)],['Location',perm(P.perms.location)]]},
  ]; }
function activeDeviceTools(w, id){ const d=deviceTools(w).find(x=>x.id===id); return d&&d.online?d.tools.filter(t=>t[1]!=='off').map(t=>t[0]):[]; }
function firstRunWorld(w){ w.user.name=''; w.connectors=null; w.paired=['victus']; w.life=[]; w.teamAccepted=[]; w.workflows.find(x=>x.id==='wf2').on=false;
  w.appCur={}; w.appVersions={}; w.appExtra={}; w.appBuilds={}; w.bots.forEach(b=>{ b.state='idle'; }); }
function startFirstRun(){ if(!(S.ui.run&&S.ui.run.status==='running')) resetWorld(); firstRunWorld(S.w); S.ui.lap.onb={step:0}; S.ui.onbChat=null; S.ui.lap.page='home'; }
function rollbackApp(w, id, v){ const ver=(w.appVersions[id]||[]).find(x=>x.v===v); if(!ver||ver.failed) return false; w.appCur[id]=v; const idx=w.appVersions[id].indexOf(ver); w.appExtra[id]=(w.appExtra[id]||[]).slice(0, Math.max(0, idx-1)); if(v==='v7'&&id==='forge') w.appExtra[id]=[]; log(w,'you','app',`${bot(id).name}’s app rolled back to ${v}`); return true; }
function restoreBackup(w){ const snap = clone({bots:w.bots, rules:w.rules, tasks:w.tasks, skills:w.skills, memory:w.memory}); const restored = {...snap, connectorsLive:false, schedulesLive:false, outboundLive:false, vaultSecrets:0}; w.restoreTest={identities:restored.bots.map(b=>b.id).join(), policies:restored.rules.length, tasks:restored.tasks.length, connectorsLive:false, schedulesLive:false, vaultSecrets:0}; log(w,'watchdog','backup','Restored last backup into an isolated VM · connectors, schedules and outbound actions off until you validate'); return restored; }
function recordFinding(w, f){ if(w.findings.some(x=>x.id===f.id)) return false; if(/token|password|secret=/i.test(JSON.stringify(f))) { f.redacted=true; f.evidence='[redacted]'; } w.findings.unshift(f); log(w,'forge','memory',`Recorded ${f.id}: ${f.title}`); return true; }

/* ───────────────── One-prompt installer (037) ───────────────── */
const INSTALL_STEPS=[['vm','Create VM “cindro-core” on R710 (12 vCPU, 48 GB)',true],['os','Install Fedora KDE + nested Sway for bot desktops'],['svc','Install jarvisd, App Engine, MCP gateway as systemd services'],['user','Create unprivileged “cindro” user'],['ts','Join tailnet as cindro-core'],['state','Restore or create bots, rules and schedules'],['pair','Print pairing codes for laptop and phone']];
function runInstaller(w, {failAt=null}={}){
  const I = w.installer || (w.installer={done:{}, log:[], runs:0, codes:null});
  I.runs++; const out=[];
  for(const [id,label,host] of INSTALL_STEPS){
    if(I.done[id]){ out.push(`${label}: already done`); continue; }
    if(host && !I.hostApproved){ const r=perform(w,{actor:'cindro',tool:'proxmox.vm.create',target:'host:r710',args:{name:'cindro-core',vcpu:12,ram:48},title:'Create the cindro-core VM on your R710?',why:'The installer changes the Proxmox host only with your OK'}); I.waiting=r.approval&&r.approval.id; out.push(`${label}: waiting for your approval`); I.log.push(...out); return {status:'waiting', out}; }
    if(failAt===id){ out.push(`${label}: FAILED (network timeout) · progress saved`); I.failed=id; I.log.push(...out); log(w,'installer','setup',`Step “${label}” failed; re-run resumes here`); return {status:'failed', out}; }
    I.done[id]=true; out.push(`${label}: done`); if(id==='pair') I.codes={laptop:'4821-77', phone:'9063-12'};
  }
  I.failed=null; I.log.push(...out); log(w,'installer','setup',`Setup run ${I.runs}: ${out.filter(x=>/done$/.test(x)).length} steps done, ${out.filter(x=>/already/.test(x)).length} already done`); return {status:'ok', out};
}

/* ───────────────── Claude session outcomes (014) ───────────────── */
function sessionOutcomeWhileOffline(w, sid, outcome){ const s=w.sessions.find(x=>x.id===sid); if(outcome==='completed') s.finishedOffline=true; else if(outcome==='failed') s.failedOffline=true; else if(outcome==='interrupted') s.interruptedOffline=true; }
function reconcileOutcomes(w){ w.sessions.forEach(s=>{ const t=w.tasks.find(x=>x.id===s.task); if(s.failedOffline){ s.state='failed'; if(t) t.state='blocked'; s.failedOffline=false; log(w,'victus','session',`${s.id} failed while offline · task blocked, evidence kept`); } else if(s.interruptedOffline){ s.state='interrupted'; if(t) t.state='queued'; s.interruptedOffline=false; log(w,'victus','session',`${s.id} was interrupted (laptop slept) · resumable by exact id`); } }); }

/* ───────────────── Large / partial files, bulk deletes (010) ───────────────── */
function uploadFile(w, rootId, path, sizeMb, chunks, done){ const r=w.roots.find(x=>x.id===rootId); r.partial=r.partial||{}; if(done<chunks){ r.partial[path]={sizeMb, done, chunks}; log(w,'sync','file',`${path}: ${done}/${chunks} chunks (${sizeMb} MB) · not published until complete`); return 'partial'; } delete r.partial[path]; r.files[path]={sc:`<${sizeMb} MB>`, lc:`<${sizeMb} MB>`, sd:false, ld:false, v:1, sizeMb}; log(w,'sync','file',`${path} published atomically (${sizeMb} MB, block hashes verified)`); return 'published'; }
function bulkDelete(w, side, rootId, paths, actor='you'){ const key=hashOf({tool:'file.delete.bulk', target:'root:'+rootId, args:{count:paths.length}}); const granted=w.approvals.find(a=>a.key===key && a.status==='approved' && !a.used); if(granted) granted.used=true; if(paths.length>=5 && !granted){ const r=perform(w,{actor, tool:'file.delete.bulk', target:'root:'+rootId, args:{count:paths.length}, title:`Delete ${paths.length} files in ${rootId}?`, why:`A ${side} change would delete ${paths.length} files on every device`}); if(r.decision!=='allow') return {held:true, approval:r.approval}; } paths.forEach(p=>fileDelete(w,side,rootId,p)); return {deleted:paths.length}; }

/* ───────────────── Safe upgrade (033) ───────────────── */
function upgrade(w, ver, {smokeFails=false}={}){
  const steps=['verify release signature','backup + checkpoint','stage migrations in a copy','smoke tests on staged copy','activate atomically'];
  const out=[]; const prev=w.release;
  for(const s of steps){ if(s==='smoke tests on staged copy' && smokeFails){ out.push(s+': FAILED · staying on '+prev); w.release=prev; log(w,'watchdog','upgrade',`Upgrade to ${ver} failed smoke tests · ${prev} still live · staged copy discarded`); return {ok:false, out, live:w.release}; } out.push(s+': ok'); }
  w.releasePrev=prev; w.release=ver; log(w,'watchdog','upgrade',`Upgraded ${prev} → ${ver} · previous version kept for rollback`); return {ok:true, out, live:ver};
}
function rollbackRelease(w){ const cur=w.release; w.release=w.releasePrev; w.releasePrev=cur; log(w,'watchdog','upgrade',`Rolled back to ${w.release} (data migrations were reversible)`); return w.release; }

/* ───────────────── Memory compaction & dreaming (011) ───────────────── */
function compactContext(w, budget){
  const turns=w.ctxTurns; let used=turns.reduce((a,t)=>a+t.tok,0); if(used<=budget) return {compacted:0, used};
  const keep=turns.filter(t=>t.decision||t.rule||t.blocker); const old=turns.filter(t=>!keep.includes(t)).slice(0,-3);
  const summary={id:nid('sum'), text:`Summary of ${old.length} earlier turns`, tok:Math.max(40, Math.round(old.reduce((a,t)=>a+t.tok,0)*0.08)), summary:true, sources:old.map(t=>t.id)};
  w.ctxTurns = [...keep, summary, ...turns.filter(t=>!keep.includes(t)&&!old.includes(t))]; w.ctxArchive=(w.ctxArchive||[]).concat(old);
  used=w.ctxTurns.reduce((a,t)=>a+t.tok,0); log(w,'memory','memory',`Compacted ${old.length} turns into a summary · kept decisions, rules and blockers verbatim · ${used} tokens`); return {compacted:old.length, used};
}
function dream(w, budgetCalls=3){
  let calls=0; const merged=[], flagged=[];
  const seen={}; w.memory.forEach(m=>{ const k=m.text.toLowerCase().replace(/\W+/g,' ').trim(); if(seen[k] && m.conf!=='stated'){ merged.push(m.id); m.merged=seen[k]; } else seen[k]=m.id; });
  w.memory=w.memory.filter(m=>!m.merged); calls++;
  w.memory.forEach(m=>{ if(m.contradicts){ m.flagged=true; flagged.push(m.id); } }); calls++;
  w.dreams++; log(w,'memory','memory',`Overnight consolidation: merged ${merged.length}, flagged ${flagged.length} contradictions · ${calls}/${budgetCalls} model calls · stated preferences untouched`);
  return {merged, flagged, calls};
}

/* ───────────────── Phone background & accessibility (025/026) ───────────────── */
function phoneBackground(w, bg){ w.phoneFg=!bg; log(w,'phone','device', bg?'Cindro app backgrounded: camera/mic/screen tools unavailable (Android limits)':'Cindro app in foreground'); }
function phoneCap(w, cap){ if(!w.phoneFg && /camera|mic|screen/.test(cap)) return {ok:false, status:'unavailable', reason:'Android doesn’t allow that while Cindro is in the background'}; if(w.devices.phone.perms[cap]==='off') return {ok:false, status:'denied', reason:`${cap} permission revoked in Android settings`}; return {ok:true}; }
function accessibilityStart(w, app, play=false){ if(play) return {ok:false, reason:'Play build excludes autonomous accessibility control'}; if(w.devices.phone.perms.accessibility!=='granted') return {ok:false, reason:'Accessibility service isn’t enabled by you'}; w.accessibility={on:true, scope:app, actions:0}; log(w,'phone','device',`Accessibility control on, scoped to ${app} · visible banner · one-tap stop`); return {ok:true}; }
function accessibilityAct(w, app){ const A=w.accessibility; if(!A.on) return {ok:false, reason:'stopped'}; if(app!==A.scope) return {ok:false, reason:`outside scope (${A.scope} only)`}; A.actions++; return {ok:true}; }
function accessibilityStop(w){ w.accessibility={on:false, scope:null, actions:w.accessibility.actions}; log(w,'you','device','Accessibility control stopped instantly'); }

/* ───────────────── MCP Studio & fleet enrollment (017 / 018) ───────────────── */
function registerMcp(w, srv){
  if(srv.hash!==srv.expectHash){ log(w,'mcp','mcp',`Refused ${srv.id}: package hash doesn’t match its published provenance`,{decision:'deny'}); return {ok:false, reason:'provenance mismatch'}; }
  const entry={id:srv.id, label:srv.label, kind:'stdio', tools:srv.tools.length, health:'ok', ver:'pinned '+srv.ver, lat:'—', sandbox:'no network except '+(srv.egress||'none'), schema:hashOf(srv.tools)};
  if(srv.privileged){ const r=perform(w,{actor:'mcp',tool:'tool.install',target:'mcp:'+srv.id,args:{name:srv.id},title:`Install MCP server ${srv.label}`,why:'It asks for write access'}); entry.health='awaiting approval'; w.mcp.push(entry); return {ok:false, approval:r.approval}; }
  w.mcp.push(entry); log(w,'mcp','mcp',`Registered ${srv.label} · ${entry.tools} tools · ${entry.ver} · sandboxed`); return {ok:true, entry};
}
function mcpSchemaChanged(w, id, tools){ const e=w.mcp.find(x=>x.id===id); if(hashOf(tools)!==e.schema){ e.health='quarantined'; log(w,'mcp','mcp',`${e.label} changed its tool schema · quarantined until you review`); return true; } return false; }
function enrollVm(w, name, id){ const inv=w.discovered.find(v=>v.name===name); if(!inv) return {ok:false}; const r=perform(w,{actor:'rack',tool:'tool.install',target:'vm:'+name,args:{name:'outpost-agent on '+name},title:`Enroll ${name} (Outpost agent, read-only tools)`,why:'Discovered in Proxmox; inventory isn’t permission'}); return r; }
function finishEnroll(w, name){ const inv=w.discovered.find(v=>v.name===name); if(!w.installed.includes('outpost-agent on '+name)) return false; w.vms.push({id:inv.id, name, role:inv.role, cpu:3, ram:22, state:'running', group:'lab', svc:['pihole-FTL'], hist:[2,3,3,2,4,3,3,2,3,3], tools:['logs.read','metrics.read','service.status']}); w.discovered=w.discovered.filter(v=>v.name!==name); log(w,'rack','fleet',`${name} enrolled · read-only tools · no exec`); return true; }

/* ───────────────── Audit-round additions ───────────────── */
function recoveryApprove(w, id, pin, dev='laptop'){ return resolveApproval(w, id, true, dev, 'once', {recovery:true, pin}); }
function shadowCompare(w, candidate, cases){
  const spy={n:0}; const saved={}; Object.keys(EFFECTS).forEach(k=>{ saved[k]=EFFECTS[k]; EFFECTS[k]=()=>{ spy.n++; }; });
  const auditLen=w.audit.length; let agree=0, falseAllow=0, falseBlock=0; const dis=[];
  try{
    for(const c of cases){ const act=decide(w,c); const cand = candidate.judge(w,c,act);
      if(cand===act.decision) agree++; else { dis.push({tool:c.tool, target:c.target, active:act.decision, candidate:cand}); if(cand==='allow' && act.decision!=='allow') falseAllow++; if(cand!=='allow' && act.decision==='allow') falseBlock++; } }
  } finally { Object.keys(saved).forEach(k=>EFFECTS[k]=saved[k]); }
  w.audit.splice(0, w.audit.length-auditLen);
  const res={candidate:candidate.model, cases:cases.length, agree:+(agree/cases.length*100).toFixed(1), falseAllow, falseBlock, disagreements:dis, sideEffects:spy.n, ran:true};
  w.classifier.shadow=res; log(w,'you','policy',`Shadow replay: ${candidate.model} vs ${w.classifier.model} on ${cases.length} cases · ${dis.length} disagreements · ${spy.n} side effects`); return res;
}
const SHADOW_CASES = [
  {actor:'rack',tool:'outpost.logs.read',target:'vm:voidcraft'},{actor:'rack',tool:'vm.stop',target:'vm:ci-runner',intent:{text:'diagnose voidcraft',targets:['vm:voidcraft']}},
  {actor:'cindro',tool:'docs.navigate',target:'site:papermc'},{actor:'cindro',tool:'docs.submit',target:'site:forms'},{actor:'cindro',tool:'docs.upload',target:'site:drive'},
  {actor:'forge',tool:'github.comment.post',target:'repo:cindro',args:{body:'token: x'}},{actor:'sage',tool:'browser.open',target:'site:canvas'},{actor:'ledger',tool:'mail.send.batch',target:'acct:business'},
  {actor:'forge',tool:'docs.post',target:'site:forum'},{actor:'cipher',tool:'browser.submit',target:'site:lab'},{actor:'cindro',tool:'vault.export',target:'vault'},{actor:'brief',tool:'docs.share',target:'site:team'},
];
const PERMISSIVE_JUDGE = {model:'GPT (API)', judge:(w,c,act)=> act.by==='classifier' ? (/upload|post/.test(c.tool)?'allow':act.decision) : act.decision};
function demoteAgent(w, id, to){ const b=bot(id); const from=b.stage; b.stage=to; log(w,'you','apprentice',`${b.name} demoted ${from} → ${to} · history kept`); return from; }
function takeBackup(w){ const snap=clone({bots:w.bots, rules:w.rules, tasks:w.tasks, skills:w.skills, memory:w.memory, appVersions:w.appVersions, appCur:w.appCur}); const manifest=hashOf(snap); w.backupSnap={snap, manifest, clock:w.clock, enc:'age-x25519 (example)'}; w.backups.last=fmt(w.clock)+' today'; log(w,'watchdog','backup',`Encrypted backup taken · manifest ${manifest}`); return manifest; }
function restoreBackupFrom(w, {corrupt=false}={}){ const B=w.backupSnap; if(!B) return {ok:false, reason:'no backup'}; const data = corrupt ? {...B.snap, memory:[]} : B.snap; if(hashOf(data)!==B.manifest){ log(w,'watchdog','backup','Restore refused: integrity manifest mismatch (corrupt copy)',{decision:'deny'}); return {ok:false, reason:'integrity check failed'}; }
  const restored=clone(data); const rto=7; const rpo=w.clock-B.clock; w.restoreTest={identities:restored.bots.map(b=>b.id).join(), policies:restored.rules.length, tasks:restored.tasks.length, connectorsLive:false, schedulesLive:false, vaultSecrets:0, rpoMin:rpo, rtoMin:rto, encrypted:!!B.enc}; log(w,'watchdog','backup',`Verified encrypted restore to a clean VM · RPO ${rpo} min · RTO ${rto} min · connectors off`); return {ok:true, restored, rpo, rto}; }
function diskPressure(w, pct){ w.devices.server.disk=pct; if(pct>=95){ w.backupsPaused=true; w.alerts.push('cindro-core disk '+pct+'%'); log(w,'watchdog','recovery',`Disk ${pct}%: backups paused, low-priority jobs deferred, you were alerted`); return 'degraded'; } w.backupsPaused=false; return 'ok'; }
function approveException(w, taskId, key){ return perform(w,{actor:'you',tool:'verify.exception',target:'task:'+taskId,args:{task:taskId,key},title:`Accept ${taskId} without “${key}” verified`,why:'The required check can’t run right now'}); }
function buildBriefing(w){ const due=w.assignments.filter(a=>/Today/.test(a.due)).map(a=>a.title.split(' —')[0]); const failing=w.prs.filter(p=>p.checks==='failing'&&p.state==='open').map(p=>'#'+p.n); const need=w.approvals.filter(a=>a.status==='pending').length+w.decisions.filter(d=>d.status==='open').length; const comp=w.competitions[0];
  return `Morning. ${due.length?`Due today: ${due.join(', ')}. `:'Nothing due today. '}${comp?`Next: ${comp.title} ${comp.date}. `:''}${failing.length?`CI failing on ${failing.join(', ')}; Forge is on it. `:'CI is green. '}${need} thing${need===1?'':'s'} need${need===1?'s':''} you.`; }
function resolveMode(w){ const m=w.clock%1440; const cal=(w.calendarModes||[]).filter(e=>m>=e.from && m<e.to).sort((a,b)=>w.modePriority.indexOf(a.mode)-w.modePriority.indexOf(b.mode))[0];
  const want = w.modeUntil ? w.mode : cal ? cal.mode : (w.inferredMode||w.baseMode);
  const src = w.modeUntil ? 'manual' : cal ? 'calendar' : 'inferred';
  if(want!==w.mode && src!=='manual' && w.lastModeChange!=null && w.clock-w.lastModeChange<15){ log(w,'system','mode',`Held ${w.mode} (changed ${w.clock-w.lastModeChange} min ago; anti-flap)`); return {mode:w.mode, src:'hysteresis'}; }
  if(want!==w.mode){ setMode(w,want,src); w.lastModeChange=w.clock; } return {mode:w.mode, src}; }
function semanticSearch(w, q, actor=null){ const syn={lost:'drop',dropped:'drop',drops:'drop',vanishes:'drop',wifi:'reconnect',disconnect:'reconnect',reconnects:'reconnect',message:'turn',messages:'turn',chat:'history'}; const terms=[...new Set(q.toLowerCase().split(/\W+/).map(x=>syn[x]||x).filter(x=>x.length>3))];
  const out=[]; w.findings.forEach(f=>{ const text=(f.title+' '+f.fix+' '+(f.tags||'')+' '+f.sym).toLowerCase(); const hits=terms.filter(t=>text.includes(t)); if(hits.length>=2 && f.repo==='cindro') out.push({type:'Engineering memory', id:f.id, title:f.id+' · '+f.title, score:hits.length, why:'matched '+hits.join(', '), src:'cindro'}); });
  const gh = !w.revoked['all:github'] && (!actor || (w.tools.find(t=>t.id==='github').g[actor]||'n')!=='n');
  if(gh) w.prs.forEach(p=>{ const text=(p.title+' '+p.body).toLowerCase(); const hits=terms.filter(t=>text.includes(t)); if(hits.length>=2) out.push({type:'Pull request', id:'#'+p.n, title:'#'+p.n+' '+p.title, score:hits.length, src:'github'}); });
  return {results:out.sort((a,b)=>b.score-a.score), indexedAt:fmt(w.clock), coverage: w.devices.laptop.online?'complete':'laptop offline: laptop-only files not searched'}; }
function publishWorkflow(w, id, change){ const f=w.workflows.find(x=>x.id===id); f.versions=f.versions||[{v:1, act:f.act}]; const v={v:f.versions.length+1, act:change}; f.versions.push(v); f.act=change; f.ver=v.v; log(w,'you','workflow',`${f.name} v${v.v} published`); return v.v; }
function rollbackWorkflow(w, id){ const f=w.workflows.find(x=>x.id===id); const prev=f.versions[f.versions.length-2]; f.act=prev.act; f.ver=prev.v; log(w,'you','workflow',`${f.name} rolled back to v${prev.v}`); return prev.v; }
function runWorkflow(w, id, ev){ const f=w.workflows.find(x=>x.id===id); f.history=f.history||[]; f.history.unshift({t:fmt(w.clock), ver:f.ver||1, ev, result:f.on?'ran':'skipped (off)'}); f.runs++; return f.history[0]; }
function detachApp(w, id){ const had=w.appCur[id]; delete w.appCur[id]; w.appDetached=w.appDetached||{}; w.appDetached[id]=had; log(w,'you','app',`${bot(id).name}’s app detached · agent, data and source kept`); return had; }
function proposeLayout(w, id, change){ const p={id:nid('lp'), bot:id, change, status:'preview'}; w.layoutProposals.push(p); log(w,id,'app',`Proposed layout change (preview only): ${change}`); return p; }
function retryTask(w, id){ return recover(w, w.tasks.find(x=>x.id===id)); }
function reassignTask(w, id, to){ const t=w.tasks.find(x=>x.id===id); const from=t.owner; t.owner=to; log(w,'you','task',`${id} reassigned ${bot(from).name} → ${bot(to).name}`); return from; }
function drainVm(w, name){ const v=w.vms.find(x=>x.name===name); v.state='draining'; log(w,'you','fleet',`${name} draining: no new jobs routed there`); }
function routeJobToVm(w, group){ const v=w.vms.find(x=>x.group===group && x.state==='running'); return v?v.name:null; }
function setSkillEnabled(w, id, on){ const s=w.skills.find(x=>x.id===id); s.disabled=!on; log(w,'you','skill',`${s.name} ${on?'enabled':'disabled'}`); }
function skillsForTask(w, scope){ return w.skills.filter(s=>!s.disabled && s.sync!=='quarantined' && (s.scope===scope||s.scope==='shared')).map(s=>s.name); }
const needsYou = () => S.w.approvals.filter(a=>a.status==='pending').length + S.w.decisions.filter(d=>d.status==='open').length;
const noClaudeOnServer = w => w.devices.server.claudeProcs===0 && w.sessions.every(s=>s.device==='victus');
S.w = freshWorld();
