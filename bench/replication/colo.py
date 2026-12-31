"""Offline QEMU 11 COLO lab. Run in a private test directory with two disposable VMs."""
import json
import os
from pathlib import Path
import re
import select
import signal
import subprocess
import sys
import time

from qmp import command

base = Path.cwd()

def query(role, name, **args):
    os.chdir(base / role)
    try:
        return command(name, **args)
    finally:
        os.chdir(base)

def wait_for(read, timeout=30):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        value = read()
        if value:
            return value
        time.sleep(0.02)
    raise TimeoutError('No progress. Do not release output or promote.')

def trace():
    return Path('primary/trace').read_text().splitlines()

def active(role):
    return re.findall(r'"(ACTIVE id=[^"]+)"', Path(role, 'serial').read_text(errors='replace'))

def role_ok(role):
    return query(role,'query-colo-status')['mode'] == role and query(role,'query-migrate')['status']=='colo'

def start():
    wait_for(lambda: Path('primary/serial').exists() and active('primary'), 90)
    for role in ['secondary', 'primary']:
        query(role,'migrate-set-capabilities',capabilities=[
            {'capability': name, 'state': True} for name in ['return-path', 'x-colo']])
    query('secondary','migrate-incoming',uri='unix:../colo11.sock')
    query('primary','migrate-set-parameters',**{
        'x-checkpoint-delay':1000, 'max-bandwidth':536870912, 'downtime-limit':1000})
    query('primary','migrate',uri='unix:../colo11.sock')
    wait_for(lambda: role_ok('primary') and role_ok('secondary'), 90)

def fence(unit, role):
    if not re.fullmatch('bp-zl-[0-9]+-' + role, unit):
        raise ValueError('Only disposable bp-zl test units are allowed')
    output = subprocess.check_output(['systemctl','--user','show',unit,'-p','MainPID','--value'])
    pid = int(output)
    if pid <= 1:
        raise RuntimeError('No live test VM')
    fd = os.pidfd_open(pid)
    proc = Path('/proc',str(pid))
    if (proc/'cwd').resolve() != base/role or (proc/'exe').resolve().name != 'qemu-system-x86_64':
        raise RuntimeError('Unexpected test process')
    signal.pidfd_send_signal(fd, signal.SIGKILL)
    if not select.select([fd], [], [], 10)[0]:
        raise RuntimeError('Source death unconfirmed')
    os.close(fd)
    wait_for(lambda: not proc.exists())
    return pid

def confirm(observed, split, timeout):
    start_line = wait_for(lambda: next((i+1 for i,x in enumerate(trace())
        if i >= observed and "'run' => 'stop'" in x), None), timeout)
    wait_for(lambda: any("'stop' => 'run'" in x for x in trace()[start_line:]), timeout)
    if not role_ok('primary') or (not split and not role_ok('secondary')):
        raise RuntimeError('COLO inactive, withholding output')
    return start_line

def trial(unit, split=False, lose_backup=False):
    evidence = Path('evidence')
    evidence.mkdir(mode=0o700)
    def record(event, **detail):
        data = dict(event=event, ms=time.time_ns()//1000000, **detail)
        print(json.dumps(data), flush=True)
        with (evidence/'events.jsonl').open('a') as f:
            print(json.dumps(data), file=f, flush=True)
            os.fsync(f.fileno())

    # Raw console logs are internal. Only this separate witness may publish.
    count = 0
    with (evidence/'released.log').open('x') as out:
        for _ in range(3):
            wait_for(lambda: len(active('primary')) > count)
            prefix = active('primary')
            observed = len(trace())
            record('candidate', tick=len(prefix), traceLines=observed)
            # Require a *new* freeze after the candidate, followed by QEMU's
            # primary restart after VMSTATE_LOADED from the secondary.
            if lose_backup and count:
                pid = fence(unit.removesuffix('primary') + 'secondary', 'secondary')
                record('backupGone', standbyPid=pid, signal='SIGKILL')
            try:
                start_line = confirm(observed, split, 6 if lose_backup else 30)
            except (TimeoutError, RuntimeError, OSError) as exc:
                if not (lose_backup and count):
                    raise
                record('withheld', tick=len(prefix), lastReleased=count, reason=str(exc))
                (evidence/'primary.trace').write_bytes(Path('primary/trace').read_bytes())
                (evidence/'source.log').write_text(chr(10).join(active('primary'))+chr(10))
                return
            if lose_backup and count:
                raise AssertionError('gate accepted a result after loss of standby')
            for row in prefix[count:]:
                print(row, file=out)
            out.flush()
            os.fsync(out.fileno())
            count = len(prefix)
            record('released', tick=count, freezeLine=start_line, traceLines=len(trace()))

    wait_for(lambda: len(active('primary')) > count)
    pid = fence(unit,'primary')
    record('fenced', sourcePid=pid, signal='SIGKILL', sourceGone=True)
    (evidence/'source.log').write_text(chr(10).join(active('primary'))+chr(10))
    (evidence/'primary.trace').write_bytes(Path('primary/trace').read_bytes())
    if split:
        return
    promote(evidence, record)

def promote(evidence, record):
    try:
        query('secondary','yank',instances=[{'type':'migration'}])
    except RuntimeError as error:
        record('yank', detail=str(error))
    if query('secondary','query-colo-status')['mode']=='secondary':
        query('secondary','x-colo-lost-heartbeat')
    wait_for(lambda: query('secondary','query-colo-status')['mode']=='none')
    state=query('secondary','query-status')
    if not state['running']:
        raise RuntimeError(str(state))
    offset = Path('secondary/serial').stat().st_size
    record('promoted', status=state, colo=query('secondary','query-colo-status'))
    def histories():
        data=Path('secondary/serial').read_bytes()[offset:].decode(errors='replace')
        return re.findall(r'"(HISTORY [0-9]+ [a-f0-9,-]+)"',data)
    wait_for(lambda: len(histories()) >= 2)
    (evidence/'standby.log').write_text('\n'.join(histories()[:2])+'\n')
    record('observed', firstHistory=int(histories()[0].split()[1]))

if __name__=='__main__':
    if any(Path(role, 'supervised.json').exists() for role in ('primary', 'secondary')):
        raise RuntimeError('This pair is under independent supervision')
    if sys.argv[1]=='start':
        start()
    elif sys.argv[1]=='trial':
        trial(sys.argv[2], '--split' in sys.argv, '--lose-backup' in sys.argv)

    elif sys.argv[1]=='promote':
        # The controller supplies the source death record over the private
        # management channel. This is not an automatic failure detector.
        event = json.load(sys.stdin)
        if event.get('event') != 'fenced' or event.get('sourceGone') is not True or event.get('signal') != 'SIGKILL':
            raise ValueError('No fence evidence; do not promote')
        evidence = Path('evidence')
        evidence.mkdir(mode=0o700)
        def note(name, **detail):
            print(json.dumps(dict(event=name, ms=time.time_ns()//1000000, **detail)), flush=True)
        promote(evidence, note)
