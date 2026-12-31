"""Single trusted controller for the disposable COLO challenge.

Use the same absolute work directory and lab directory on two Linux hosts.
Management calls travel over authenticated SSH or Instabox. No network listener,
untrusted promotion request, or promotion without verified fencing.
"""
import argparse
from contextlib import redirect_stdout
import io
import json
import os
from pathlib import Path
import re
import secrets
import select
import shlex
import signal
import subprocess
import sys
import time

PRIMARY, SECONDARY = 'primary', 'secondary'


def require(ok, message):
    if not ok:
        raise RuntimeError(message)


def once(path, value):
    # No retries after a crash midway through a takeover. Recover manually.
    with path.open('x') as output:
        json.dump(value, output)
        output.flush()
        os.fsync(output.fileno())
    fd = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def unit_state(unit):
    fields = 'MainPID,LoadState,Restart,ActiveState,InvocationID,Transient'
    result = subprocess.run(['systemctl', '--user', 'show', unit, '--property=' + fields],
                            capture_output=True, text=True, timeout=5)
    state = dict(line.split('=', 1) for line in result.stdout.splitlines())
    if result.returncode:
        require(result.returncode == 4 and state.get('LoadState') == 'not-found',
                'Cannot establish service state')
    return state


def identity(unit, role):
    state = unit_state(unit + '-' + role)
    pid = int(state['MainPID'])
    require(pid > 1 and state['Restart'] == 'no' and state['Transient'] == 'yes'
            and state['ActiveState'] == 'active' and re.fullmatch('[a-f0-9]{32}', state['InvocationID']),
            'Expected a running non-restarting transient test unit')
    proc = Path('/proc', str(pid))
    require((proc/'cwd').resolve() == Path.cwd()/role and
            (proc/'exe').resolve().name == 'qemu-system-x86_64', 'Unexpected VM process')
    # Linux stat field 22 is process start time in clock ticks.
    start = (proc/'stat').read_text().rsplit(')', 1)[1].split()[19]
    return dict(unit=unit, role=role, pid=pid, start=start, invocation=state['InvocationID'],
                boot=Path('/proc/sys/kernel/random/boot_id').read_text().strip())


def gone(source, settling=False):
    require(Path('/proc/sys/kernel/random/boot_id').read_text().strip() == source['boot'],
            'Unexpected source reboot')
    if Path('/proc', str(source['pid'])).exists():
        return False
    unit = unit_state(source['unit'] + '-primary')
    # PID reaping can precede systemd's stop notification. Only the thread
    # that saw this pidfd become readable may wait for that transition.
    if (settling and unit.get('ActiveState') in ('active', 'deactivating') and
            unit.get('MainPID') in ('0', str(source['pid'])) and
            unit.get('InvocationID') == source['invocation']):
        return False
    require(unit.get('ActiveState') in ('inactive', 'failed') and
            (unit.get('MainPID') == '0' or unit.get('LoadState') == 'not-found'),
            'Source process disappeared but service is not inactive')
    return True


def sample(source):
    if gone(source):
        return dict(status='exited')
    require(identity(source['unit'], PRIMARY) == source, 'Source changed')
    status = Path('/proc', str(source['pid']), 'stat').read_text().rsplit(')', 1)[1].split()[0]
    return dict(status='stopped' if status == 'T' else 'running',
                trace=Path('primary/trace').stat().st_size)


def signal_source(source, sig):
    fd = os.pidfd_open(source['pid'])
    try:
        require(identity(source['unit'], PRIMARY) == source, 'Refusing to signal another process')
        signal.pidfd_send_signal(fd, sig)
        if sig == signal.SIGKILL:
            require(select.select([fd], [], [], 10)[0], 'Source death unconfirmed')
    finally:
        os.close(fd)


class SourceUnreachable(Exception):
    """Only repeated connection failures can trigger the dedicated BMC path."""


def ssh_unreachable(error):
    # A remote script error, SSH key failure or rejected host key must never
    # be interpreted as permission to power down a running machine.
    return error.returncode == 255 and re.fullmatch(
        r'ssh: connect to host [^\s]+ port [0-9]+: (Connection timed out|No route to host|Network is unreachable|Connection refused)',
        (error.stderr or '').strip()) is not None


def check_proof(pair, proof):
    require(proof['pair'] == pair and proof['sourceGone'] is True and
            proof['sourcePid'] == pair[PRIMARY]['pid'], 'Wrong or incomplete source fence proof')
    if proof['signal'] == 'Redfish':
        require(pair.get('power') and proof['hardware'] == pair['power']
                and proof['powerState'] == 'Off', 'Incomplete hardware fence proof')
    else:
        require(proof['signal'] in ('SIGKILL', 'exited'), 'Unknown fence method')


def peer(request):
    # This is a private, authenticated administrative command, never a service.
    from challenge import inject, record, resume
    from colo import query, role_ok, wait_for
    from gate import RUN
    action, unit, role = (request[key] for key in ('action', 'unit', 'role'))
    require(role in (PRIMARY, SECONDARY) and re.fullmatch(r'bp-zl-[0-9]+', unit),
            'Only disposable bp-zl units may be managed')
    marker = Path(role, 'supervised.json')
    if action == 'hardware':
        from power import hardware_uuid
        return hardware_uuid()
    if action == 'inspect':
        wait_for(lambda: Path(role, 'trace').stat().st_size >= 5 * len(RUN), 230)
        require(role_ok(role), 'COLO is not healthy')
        return identity(unit, role)
    pair = request['pair']
    own = pair[role]
    require(own['role'] == role and own['unit'] == unit, 'Wrong role or unit')
    if action == 'arm':
        require(identity(unit, role) == own and role_ok(role), 'VM changed during arming')
        once(marker, pair)
        return True
    require(json.loads(marker.read_text()) == pair, 'Wrong run')
    if role == SECONDARY:
        require(action in ('promote', 'ready'), 'Invalid standby command')
        require(identity(unit, role) == own and query(role, 'query-colo-status')['mode'] == SECONDARY,
                'Standby is no longer waiting for takeover')
        if action == 'ready':
            return not Path('secondary/consumed.json').exists()
        proof = request['proof']
        check_proof(pair, proof)
        once(Path('secondary/consumed.json'), proof)
        Path('evidence').mkdir(mode=0o700)
        resume()
        return True
    if action == 'trial':
        Path('evidence').mkdir(mode=0o700)
        inject(unit + '-primary', True, stall=lambda: signal_source(own, signal.SIGSTOP))
        return True
    if action == 'sample':
        return sample(own)
    require(action == 'fence' and sample(own) == request['observed'],
            'Source state changed; no automatic takeover')
    method = 'exited'
    if not gone(own):
        signal_source(own, signal.SIGKILL)
        method = 'SIGKILL'
    wait_for(lambda: gone(own, settling=method == 'SIGKILL'), 10)
    proof = dict(pair=pair, sourcePid=own['pid'], sourceGone=True, signal=method)
    once(Path('primary/fenced.json'), proof)
    if request['trial']:
        record('fenced', sourcePid=own['pid'], sourceGone=True, signal=method, run=pair['run'])
    return proof


def supervise(call, trial, log, interval=1, stall_seconds=30, power=None):
    require(not (power and trial), 'Power fencing is forbidden in test injection mode')
    pair = dict(run=secrets.token_hex(16))
    for role in (PRIMARY, SECONDARY):
        pair[role] = call(role, 'inspect')
    require(pair[PRIMARY]['boot'] != pair[SECONDARY]['boot'], 'Need independent hosts')
    if power:
        pair['power'] = power.bind(call(PRIMARY, 'hardware'), call(SECONDARY, 'hardware'))
    for role in (SECONDARY, PRIMARY):
        require(call(role, 'arm', pair=pair) is True, 'Failed to arm')
    log('armed', pair=pair)
    if trial:
        require(call(PRIMARY, 'trial', pair=pair) is True, 'Injection failed')
    last = None
    misses = 0
    while True:
        try:
            current = call(PRIMARY, 'sample', pair=pair)
        except SourceUnreachable:
            if not power:
                raise
            misses += 1
            last = None
            if misses >= 3:
                log('suspected', observed={'status': 'unreachable', 'misses': misses})
                require(call(SECONDARY, 'ready', pair=pair) is True, 'Cannot confirm standby readiness')
                # Final validation after the standby probe avoids an unnecessary
                # power cut if the source became reachable during that call.
                try:
                    current = call(PRIMARY, 'sample', pair=pair)
                except SourceUnreachable:
                    proof = power.fence(pair)
                    require(proof['signal'] == 'Redfish', 'Expected a hardware fence proof')
                    break
            else:
                time.sleep(interval)
                continue
        misses = 0
        if current != last:
            last, since = current, time.monotonic()
        elif current['status'] in ('exited', 'stopped') or time.monotonic() - since >= stall_seconds:
            log('suspected', observed=current)
            proof = call(PRIMARY, 'fence', pair=pair, observed=current, trial=trial)
            break
        time.sleep(interval)
    check_proof(pair, proof)
    log('fenced', proof=proof)
    require(call(SECONDARY, 'promote', pair=pair, proof=proof) is True, 'Promotion unconfirmed')
    log('recovered', run=pair['run'])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ('source', 'standby', 'work', 'lab', 'unit'):
        parser.add_argument(name)
    parser.add_argument('--bx', help='Instabox executable instead of SSH')
    parser.add_argument('--trial', action='store_true', help='Inject inputs then suspend the primary VM')
    parser.add_argument('--redfish-config', help='Private absolute path to dedicated host BMC settings')
    parser.add_argument('--allow-power-off', metavar='UUID', help='Permit powering off this dedicated server')
    args = parser.parse_args()
    power = None
    if args.redfish_config is not None or args.allow_power_off is not None:
        if args.bx or args.trial or not (args.redfish_config and args.allow_power_off):
            parser.error('Redfish requires SSH, both explicit options, and no --trial')
        from power import Redfish
        power = Redfish(args.redfish_config, args.allow_power_off, args.source)
    hosts = {PRIMARY: args.source, SECONDARY: args.standby}
    require(all(not host.startswith('-') for host in hosts.values()) and
            Path(args.work).is_absolute() and Path(args.lab).is_absolute(), 'Invalid paths or hosts')

    def call(role, action, **payload):
        timeout = 300 if action in ('inspect', 'trial') else 90
        host = hosts[role]
        script = 'cd ' + shlex.quote(args.work) + ' && exec python3 -B ' + shlex.quote(
            args.lab + '/supervisor.py') + ' --peer'
        cmd = ([args.bx, 'exec', host, '--timeout', str(timeout), '--stdin', '--', script]
               if args.bx else ['ssh', '-T', '-oBatchMode=yes', '-oStrictHostKeyChecking=yes', host, script])
        request = dict(unit=args.unit, role=role, action=action, **payload)
        probe = power is not None and action == 'sample' and role == PRIMARY
        if probe:
            cmd.insert(1, '-oConnectTimeout=5')
        try:
            output = subprocess.run(cmd, input=json.dumps(request) + '\n', text=True, stdout=subprocess.PIPE,
                                    stderr=subprocess.PIPE if probe else None, check=True, timeout=timeout+10)
        except subprocess.CalledProcessError as error:
            if probe and ssh_unreachable(error):
                raise SourceUnreachable() from error
            raise
        return json.loads(output.stdout)

    def log(event, **data):
        print(json.dumps(dict(event=event, ms=time.time_ns()//1_000_000, **data)), flush=True)

    supervise(call, args.trial, log, power=power)


if __name__ == '__main__':
    os.umask(0o077)
    if sys.argv[1:] == ['--peer']:
        with redirect_stdout(io.StringIO()):
            result = peer(json.load(sys.stdin))
        print(json.dumps(result))
    else:
        main()
