"""Inject unique primary-only input and gate its release on a later COLO checkpoint."""
import json
import os
from pathlib import Path
import re
import secrets
import socket
import sys
import time

from colo import confirm, fence, query, role_ok, trace, wait_for

def record(event, **values):
    row = dict(event=event, ms=time.time_ns()//1000000, **values)
    print(json.dumps(row), flush=True)
    with Path('evidence/events.jsonl').open('a') as out:
        print(json.dumps(row), file=out, flush=True)
        os.fsync(out.fileno())

def inject(unit):
    wait_for(lambda: len(trace()) >= 5, 180)
    assert role_ok('primary')
    with socket.socket(socket.AF_UNIX) as s, Path('evidence/released.log').open('x') as sink:
        s.connect('primary/input')
        for index in range(4):
            value = secrets.token_hex(16)
            s.sendall((value+'\n').encode())
            record('injected', value=value)
            pattern = re.compile(r'"(APPLIED [a-f0-9-]+ '+value+r')"')
            match = wait_for(lambda: pattern.search(Path('primary/serial').read_text(errors='replace')))
            observed = len(trace())
            record('applied', value=value, traceLines=observed)
            if index == 3:
                # Deliberately do not release this last, speculative action.
                break
            stop = confirm(observed, split=True, timeout=30)
            print(match.group(1), file=sink, flush=True)
            os.fsync(sink.fileno())
            record('released', value=value, freezeLine=stop, traceLines=len(trace()))
        pid = fence(unit, 'primary')
        record('fenced', sourcePid=pid, signal='SIGKILL', sourceGone=True)
    Path('evidence/primary.trace').write_bytes(Path('primary/trace').read_bytes())
    serial = Path('primary/serial').read_text(errors='replace')
    Path('evidence/source.log').write_text('\n'.join(re.findall(r'"(APPLIED [^"]+)"',serial))+'\n')

def promote():
    event = json.load(sys.stdin)
    if event.get('event')!='fenced' or event.get('sourceGone') is not True or event.get('signal')!='SIGKILL':
        raise ValueError('No fence evidence')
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
    Path('evidence').mkdir()
    if sys.argv[1]=='inject':
        inject(sys.argv[2])
    elif sys.argv[1]=='promote':
        promote()
