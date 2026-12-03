#!/usr/bin/env python3
"""Disposable real Core + compiled desktop; deterministic HTTP reviewer only."""
import argparse
import asyncio
import json
import hashlib
from pathlib import Path
import shutil
import subprocess
import time
import sys

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / 'scripts'))
from smoke_lib import Daemon, admin_allow, control, wait_for, RECOVERY_PIN
from judge_eval import serve_fake


def check(reply, label):
    if reply.get('__error__'):
        raise RuntimeError(label + ': ' + str(reply['__error__'].get('code')))
    return reply


async def run(args):
    evidence = REPO / 'docs/security-overhaul/evidence/native-desktop'
    evidence.mkdir(parents=True, exist_ok=True)
    snapshots = REPO / '.superpowers/ui-native/binaries'
    snapshots.mkdir(parents=True, exist_ok=True)
    core = snapshots / 'jarvisd'
    sidebar = snapshots / 'cindro-sidebar'
    shutil.copy2(args.core, core)
    if Path(args.sidebar).resolve() != sidebar.resolve():
        shutil.copy2(args.sidebar, sidebar)
    daemon = Daemon(str(core), 'native-ui-', home_parent=str(REPO / '.superpowers/ui-native'))
    with open(Path(daemon.cfg) / 'config.toml', 'a') as stream:
        stream.write(f'\n[ports]\ncontrol = {daemon.cport}\ndevice = {daemon.dport}\n')
    server, port = serve_fake('strict')
    summary = {'core_sha256':hashlib.sha256(core.read_bytes()).hexdigest(), 'desktop_sha256':hashlib.sha256(sidebar.read_bytes()).hexdigest(), 'source_sha256':{name:hashlib.sha256((REPO/name).read_bytes()).hexdigest() for name in ['desktop/qml/PolicyPage.qml','desktop/qml/JarvisPanel.qml','desktop/qml/SessionsPage.qml','desktop/qml/AppShell.qml','desktop/qml/LockGate.qml','desktop/src/Bridge.cpp']}, 'scope': 'Real compiled desktop and Core; HTTP reviewer and model peers are deterministic fixtures. No production state/devices.', 'captures': []}
    def render(name):
        environment = daemon.env()
        environment.update({'JARVIS_CONFIG_DIR':daemon.cfg, 'CINDRO_SHOT_DELAY_MS':'8000', 'QT_QPA_PLATFORM':'xcb', 'DISPLAY':args.display, 'QT_QUICK_BACKEND':'software', 'TMPDIR':daemon.home + '/tmp'})
        Path(environment['TMPDIR']).mkdir(exist_ok=True)
        target = evidence / (name + '.png')
        with open(evidence / (name + '.log'), 'w') as log:
            process = subprocess.Popen([str(sidebar), '--page','19','--reduced-motion','--shot',str(target)], env=environment, stdout=log, stderr=subprocess.STDOUT)
            try:
                time.sleep(4)
                windows = subprocess.check_output(['xdotool','search','--onlyvisible','--pid',str(process.pid)],env=environment,text=True).splitlines()
                subprocess.run(['xdotool','windowfocus',windows[-1]],env=environment,check=True)
                subprocess.run(['xdotool','type','--clearmodifiers',RECOVERY_PIN],env=environment,check=True)
                subprocess.run(['xdotool','key','--clearmodifiers','Return'],env=environment,check=True)
                code = process.wait(timeout=25)
            finally:
                if process.poll() is None:
                    process.terminate()
                    process.wait(timeout=5)
        if code or not target.exists():
            raise RuntimeError('Native desktop render failed: ' + name)
        summary['captures'].append(target.name)
    admin = None
    try:
        daemon.start()
        await daemon.wait_ready()
        admin = await control(daemon)
        check(await admin.call('recovery_pin.set', {'pin':RECOVERY_PIN}), 'capture-test-pin')
        summary['capture_context'] = 'App lock stays enabled. Each compiled native app is unlocked through its actual PIN UI with a disposable fixture PIN before capture; initial PIN setup is separately tested through actual native UI.'
        initial = check(await admin.call('security.overview'), 'overview')
        summary['initial'] = {'mode':initial.get('global_mode'), 'operational':initial.get('operational')}
        render('native-overview-unconfigured')
        profile = {'provider':'openai_compatible','model':'independent-native-ui-fixture','base_url':f'http://127.0.0.1:{port}/v1'}
        check(await admin.call('judge.profile.set', {'profile':profile}), 'configure')
        check(await admin.call('judge.check'), 'connection')
        check(await admin.call('judge.eval.run'), 'evaluation')
        async def evaluated():
            value = check(await admin.call('judge.status'), 'evaluation-status')
            return value if not value.get('evaluating') else None
        reviewed = await wait_for(evaluated, 40)
        if not reviewed or not reviewed.get('evaluation_passed'):
            raise RuntimeError('Native Core reviewer evaluation did not pass')
        promotion = check(await admin.call('judge.promote'), 'activation-request')
        check(await admin_allow(admin, {'approval_id':promotion['approval_id']}), 'signed-activation')
        active = check(await admin.call('judge.status'), 'active-status')
        if active.get('operational') is not True:
            raise RuntimeError('Core did not report operational reviewer')
        rule = {'id':'native-ui-merges','text':'Ask me before merging pull requests.','category':'ask','enabled':True}
        preview = check(await admin.call('constitution.preview', {'rule':rule}), 'rule-preview')
        if preview.get('rule',{}).get('enforcement') != 'deterministic':
            raise RuntimeError('Rule did not compile deterministically')
        check(await admin.call('constitution.set', {'rule':rule}), 'rule-save')
        check(await admin.call('bots.hire', {'bot':{'name':'UI Verification','stage':'inherit'}}), 'new-bot')
        check(await admin.call('policy.mode.set', {'mode':'Auto'}), 'global-auto')
        modes = check(await admin.call('policy.mode.get'), 'inheritance')
        if not all(row.get('inherits_global') and row.get('effective_mode') == 'Auto' for row in modes.get('bots',[])):
            raise RuntimeError('Fresh inherited bots disagree with global mode')
        linked = check(await admin.call('security.overview'), 'configured-overview')
        if linked.get('operational') is not True:
            raise RuntimeError('Configured Core overview did not report operational reviewer')
        summary['configured'] = {'operational':linked.get('operational'), 'reviewer_state':active.get('state'), 'evaluation_passed':active.get('evaluation_passed'), 'rule_enforcement':preview['rule']['enforcement'], 'bots':modes.get('bots',[])}
        render('native-overview-active')
        check(await admin.call('policy.mode.set', {'mode':'Ask'}), 'global-ask')
        render('native-overview-ask')
        await admin.close()
        admin = None
        daemon.stop()
        daemon.start()
        await daemon.wait_ready()
        admin = await control(daemon)
        modes = check(await admin.call('policy.mode.get'), 'restart-mode')
        rules = check(await admin.call('constitution.list'), 'restart-rules')
        if modes.get('global_mode') != 'Ask' or not any(row.get('id') == rule['id'] for row in rules.get('rules',[])):
            raise RuntimeError('Settings did not survive Core restart')
        check(await admin.call('judge.check'), 'restart-health-check')
        restarted = check(await admin.call('security.overview'), 'restart-overview')
        if restarted.get('operational') is not True:
            raise RuntimeError('Reviewer did not recover operational state after restart')
        summary['after_restart'] = {'mode':modes.get('global_mode'), 'bot_count':len(modes.get('bots',[])), 'rule_count':len(rules.get('rules',[])), 'operational':restarted.get('operational'), 'reviewer_state':(await admin.call('judge.status')).get('state')}
        render('native-overview-after-restart')
        (evidence / 'verification.json').write_text(json.dumps(summary, indent=2))
        print(json.dumps({'result':'passed', 'captures':summary['captures'], 'after_restart':summary['after_restart']}))
    finally:
        if admin:
            await admin.close()
        server.shutdown()
        daemon.stop()

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--core', required=True)
    parser.add_argument('--sidebar', required=True)
    parser.add_argument('--display', default=':97', help='Private Xvfb display; xdotool is required')
    asyncio.run(run(parser.parse_args()))
