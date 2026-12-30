"""Two-host offline trial. The controller's fsynced released.log is the only output sink."""
import argparse
import json
import os
from pathlib import Path
import re
import shlex
import subprocess
import time

def now():
    return time.time_ns() // 1_000_000

def main():
    p = argparse.ArgumentParser()
    p.add_argument('source')
    p.add_argument('standby')
    p.add_argument('root', help='absolute private work directory on both hosts')
    p.add_argument('shared', help='fresh authenticated staging directory mounted on both hosts')
    p.add_argument('out', type=Path)
    p.add_argument('--bx', help='Instabox CLI instead of ssh')
    args = p.parse_args()
    unit = 'bp-' + Path(args.root).name
    if args.source == args.standby or not re.fullmatch(r'bp-zl-[0-9]+', unit):
        raise ValueError('Need two different test hosts and a zl-<number> directory')
    args.out.mkdir(mode=0o700, parents=True)
    at = {}
    run = {'at': at}

    def record(event):
        at[event] = now()
        print(event, at[event], flush=True)
        (args.out/'run.json').write_text(json.dumps(run, indent=2)+'\n')

    def remote(host, script):
        cmd = ([args.bx,'exec',host,'--timeout','300','--stdin','--','bash','-se'] if args.bx
               else ['ssh','-T',host,'bash','-se'])
        body = 'umask 077\ncd '+shlex.quote(args.root+'/vm')+'\n'+script
        return subprocess.run(cmd, input=body, text=True, stdout=subprocess.PIPE,
                              check=True, timeout=320).stdout.strip()

    def boot(role, incoming=''):
        return f'''
vm=$PWD
mkdir {role}
cd {role}
ln -s ../initrd ../kernel .
systemd-run --user --collect --unit={unit}-{role} --working-directory="$PWD" --setenv=QEMU="$vm/qemu" \\
  bash "$vm/../bench/replication/launch.sh" {incoming}
export PYTHONPATH="$vm/../bench/replication"
'''

    source, dest = args.source, args.standby
    run['source'] = remote(source, 'hostname')
    run['standby'] = remote(dest, 'hostname')
    if run['source'] == run['standby']:
        raise ValueError('identical hostnames')
    stage = shlex.quote(args.shared+'/replica')
    result = remote(source, boot('source') + """
python3 - <<'GUEST'
from colo import active, command, wait_for
import json, time, pathlib
wait_for(lambda: pathlib.Path('serial').exists() and len(active('.'))>=6, 90)
time.sleep(.05)
command('stop')
assert command('query-status')['status']=='paused'
rows = active('.')
assert len(rows) >= 6
pathlib.Path('candidate').write_text(chr(10).join(rows)+chr(10))
command('migrate', uri='exec:gzip -1 > replica.gz')
wait_for(lambda: command('query-migrate')['status']=='completed', 120)
command('cont')
assert command('query-status')['running']
print(len(rows))
GUEST
gzip -t replica.gz
sha256sum replica.gz
""")
    run['checkpointTick'] = int(result.splitlines()[0])
    run['sourceSha256'] = result.splitlines()[1].split()[0]
    record('checkpoint')
    remote(source, f'node ../bench/replication/transfer.mjs send source/replica.gz {stage}')
    digest = remote(dest, f'node ../bench/replication/transfer.mjs receive replica.gz {stage}\nsha256sum replica.gz')
    run['standbySha256'] = digest.split()[0]
    if run['sourceSha256'] != run['standbySha256']:
        raise ValueError('Standby image mismatch. Release blocked.')
    result = remote(dest,boot('standby', '-S -incoming "exec:gzip -dc ../replica.gz"')+"""
python3 - <<'GUEST'
from colo import wait_for, command
import os
wait_for(lambda: os.path.exists('mon'))
wait_for(lambda: command('query-migrate')['status']=='completed', 120)
print(command('query-status')['status'])
GUEST
""")
    if result != 'paused':
        raise ValueError('Unconfirmed replica. Release blocked.')
    run.update(before=result,migration='completed')
    record('replicated')
    rows = remote(source,'cat source/candidate')
    if len(rows.splitlines()) != run['checkpointTick']:
        raise ValueError('Truncated candidate')
    with (args.out/'released.log').open('x') as witness:
        witness.write(rows+'\n')
        witness.flush()
        os.fsync(witness.fileno())
    record('released')
    # The primary is running speculatively. Do not attempt a final checkpoint.
    record('killed')
    result = remote(source,f"""export PYTHONPATH="$PWD/../bench/replication"
python3 - <<'GUEST'
from colo import fence, active
assert len(active('source')) > {run['checkpointTick']}
print(fence('{unit}-source','source'))
print(chr(10).join(active('source')))
GUEST
""")
    pid, raw = result.split('\n',1)
    run.update(sourcePid=int(pid), sourceGone=True, signal='SIGKILL')
    record('fenced')
    (args.out/'source.log').write_text(raw+'\n')
    result = remote(dest,"""export PYTHONPATH="$PWD/../bench/replication"
cd standby
python3 - <<'GUEST'
from colo import command, wait_for
from pathlib import Path
import re
assert command('query-status')['status']=='paused'
command('cont')
print(command('query-status')['status'])
def records():
    return re.findall(r'"((?:ACTIVE id=|HISTORY )[^"]+)"', Path('serial').read_text(errors='replace'))
wait_for(lambda: len(records())>=4)
print(chr(10).join(records()[:4]))
GUEST
""")
    status, raw = result.split('\n',1)
    run['after'] = status
    (args.out/'standby.log').write_text(raw+'\n')
    record('resumed')

if __name__ == '__main__':
    main()
