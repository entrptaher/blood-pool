"""Inject unique primary-only input and gate its release on a later COLO checkpoint."""
import json
import os
from pathlib import Path
import re
import secrets
import socket
import sys
import time

from colo import fence, query, role_ok, trace, wait_for
from gate import OutputGate

def record(event, **values):
    row = dict(event=event, ms=time.time_ns()//1000000, **values)
    print(json.dumps(row), flush=True)
    with Path('evidence/events.jsonl').open('a') as out:
        print(json.dumps(row), file=out, flush=True)
        os.fsync(out.fileno())

def inject(unit, compare, lose_backup=False, stall=None):
    wait_for(lambda: len(trace()) >= 5, 180)
    if not role_ok('primary'):
        raise RuntimeError('COLO primary required')
    # ABBA order reduces order bias. The last write is always speculative.
    modes = [False, True, True, False] * 3 if compare else [True] * 3
    with OutputGate() as gate, socket.socket(socket.AF_UNIX) as s, Path('evidence/released.log').open('x') as sink:
        s.connect('primary/input')
        for index in range(len(modes) + 1):
            value = secrets.token_hex(16)
            s.sendall((value+'\n').encode())
            record('injected', value=value)
            pattern = re.compile(r'"(APPLIED [a-f0-9-]+ '+value+r')"')
            match = wait_for(lambda: pattern.search(Path('primary/serial').read_text(errors='replace')))
            started = time.monotonic_ns()
            observed = gate.observe()
            record('applied', value=value, traceLines=observed)
            if lose_backup and index == 1:
                pid = fence(unit.removesuffix('primary') + 'secondary', 'secondary')
                record('backupGone', standbyPid=pid, signal='SIGKILL')
                try:
                    gate.confirm(observed, timeout=6, request=True)
                except (TimeoutError, RuntimeError, OSError) as error:
                    record('withheld', value=value, reason=str(error))
                    break
                raise AssertionError('Gate confirmed an input after standby failure')
            if index == len(modes):
                # Deliberately do not release this last, speculative action.
                break
            stop = gate.confirm(observed, timeout=30, request=modes[index])
            print(match.group(1), file=sink, flush=True)
            os.fsync(sink.fileno())
            record('released', value=value, freezeLine=stop, traceLines=gate.count,
                   requested=modes[index], waitUs=(time.monotonic_ns()-started)//1000)
        if stall is not None:
            stall()
        elif not lose_backup:
            pid = fence(unit, 'primary')
            record('fenced', sourcePid=pid, signal='SIGKILL', sourceGone=True)
    Path('evidence/primary.trace').write_bytes(Path('primary/trace').read_bytes())
    serial = Path('primary/serial').read_text(errors='replace')
    Path('evidence/source.log').write_text('\n'.join(re.findall(r'"(APPLIED [^"]+)"',serial))+'\n')

def promote(event):
    if event.get('event')!='fenced' or event.get('sourceGone') is not True or event.get('signal')!='SIGKILL':
        raise ValueError('No fence evidence')
    resume()

def resume():
    try:
        query('secondary','yank',instances=[{'type':'migration'}])
    except RuntimeError as e:
        record('yank',detail=str(e))
    if query('secondary','query-colo-status')['mode']=='secondary':
        query('secondary','x-colo-lost-heartbeat')
    wait_for(lambda: query('secondary','query-colo-status')['mode']=='none')
    state = query('secondary','query-status')
    if not state['running']:
        raise RuntimeError(str(state))
    serial = Path('secondary/serial')
    offset = serial.stat().st_size
    record('promoted',status=state,colo=query('secondary','query-colo-status'))
    def proof():
        return re.findall(r'"(PROOF [^"]+)"',serial.read_bytes()[offset:].decode(errors='replace'))
    wait_for(lambda: len(proof())>=2)
    Path('evidence/standby.log').write_text('\n'.join(proof()[:2])+'\n')
    Path('evidence/secondary.trace').write_bytes(Path('secondary/trace').read_bytes())
    record('observed')

if __name__=='__main__':
    os.umask(0o077)
    if any(Path(role, 'supervised.json').exists() for role in ('primary', 'secondary')):
        raise RuntimeError('This pair is under independent supervision')
    if sys.argv[1] == 'local-promote':
        # Only accept the last event from this controller's fresh, private run.
        rows = Path('evidence/events.jsonl').read_text().splitlines()
        if sys.stdin.readline().strip() != rows[-1]:
            raise ValueError('Wrong run')
        promote(json.loads(rows[-1]))
        sys.exit()
    Path('evidence').mkdir(mode=0o700)
    if sys.argv[1]=='inject':
        inject(sys.argv[2], '--compare' in sys.argv, '--lose-backup' in sys.argv)
    elif sys.argv[1]=='promote':
        promote(json.load(sys.stdin))
