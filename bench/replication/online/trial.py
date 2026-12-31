"""Run only inside a fresh user/network namespace with a synthetic guest."""
import contextlib
import fcntl
import json
import os
from pathlib import Path
import select
import socket
import struct
import subprocess
import sys
import time

here = Path(__file__).resolve().parent
sys.path.insert(0, str(here.parent))
from colo import query, role_ok, wait_for
from gate import OutputGate, RUN


def note(event, **fields):
    print(json.dumps(dict(event=event, ms=time.time_ns()//1000000, **fields)), flush=True)


def ip(*args):
    subprocess.run(['ip', *args], check=True)


def stop(process):
    if process.poll() is None:
        process.kill()
    process.wait(timeout=10)


def launch(stack, role):
    work = Path(role)
    work.mkdir(mode=0o700)
    for path in ('kernel', 'initrd'):
        (work/path).symlink_to(Path(path).resolve(strict=True))
    switch, nic = socket.socketpair()
    stack.callback(switch.close)
    with nic, (work/'stderr').open('xb') as log:
        vm = subprocess.Popen([
            'bash', str(here.parent/'launch.sh'), '-trace', 'enable=colo_vm_state_change,file=trace',
            '-netdev', f'socket,id=wire,fd={nic.fileno()}',
            '-device', 'virtio-net-pci,netdev=wire,mac=52:54:00:12:34:56,romfile=',
            *(['-incoming', 'defer'] if role == 'secondary' else [])
        ], cwd=work, pass_fds=[nic.fileno()], stderr=log)
        stack.callback(stop, vm)
    switch.settimeout(2)
    wait_for(lambda: (work/'mon').is_socket() or vm.poll() is not None, 10)
    if vm.poll() is not None:
        raise RuntimeError((work/'stderr').read_text()[-500:])
    query(role, 'migrate-set-capabilities', capabilities=[
        dict(capability=name, state=True) for name in ('return-path', 'x-colo')])
    return vm, switch


def receive(sock, size):
    data = bytearray()
    while len(data) < size:
        chunk = sock.recv(size - len(data))
        if not chunk:
            raise EOFError('Truncated network frame')
        data.extend(chunk)
    return data


def frame(wire):
    size, = struct.unpack('!I', receive(wire, 4))
    if not 14 <= size <= 65535:
        raise ValueError('Invalid guest frame length')
    return receive(wire, size)


def pump(vm, wire, tap, site, until, timeout=35, gate=None, cut=False):
    # The active VM has the sole path to the external TCP endpoint. The
    # secondary has an independent socket which is never forwarded while passive.
    deadline = time.monotonic() + timeout
    while not until():
        if time.monotonic() >= deadline or vm.poll() is not None or site.poll() is not None:
            raise RuntimeError('No network progress or process exited')
        ready, _, _ = select.select([tap, wire], [], [], .02)
        if tap in ready:
            # Deliver already queued inbound traffic before freezing again.
            # Otherwise TCP retransmissions can starve new challenges.
            for _ in range(128):
                packet = os.read(tap, 65536)
                wire.sendall(struct.pack('!I', len(packet)) + packet)
                if not select.select([tap], [], [], 0)[0]:
                    break
        if wire in ready:
            packet = frame(wire)
            if cut:
                # Blackhole all guest egress for this request. Wait until an
                # encrypted TCP payload (not just an ACK) would reach the site.
                if packet[12:14] == b'\x08\x00' and packet[23] == 6:
                    tcp = 14 + 4 * (packet[14] & 15)
                    size = len(packet) - tcp - 4 * (packet[tcp+12] >> 4)
                    if packet[tcp+2:tcp+4] == struct.pack('!H', 8181) and size > 100:
                        sent = json.loads(Path('site.jsonl').read_text().splitlines()[-1])
                        serial = Path('primary/serial').read_bytes()
                        if sent['event'] == 'sent' and ('APPLIED ' + sent['nonce']).encode() in serial:
                            note('withheld', payloadBytes=size, nonce=sent['nonce'])
                            return
                continue
            packets = [packet]
            if gate:
                # A high RTT can queue retransmits while a checkpoint is in
                # progress. Batch only frames collected BEFORE observe().
                until_batch = time.monotonic() + .015
                while len(packets) < 128:
                    left = until_batch - time.monotonic()
                    if left <= 0 or not select.select([wire], [], [], left)[0]:
                        break
                    packets.append(frame(wire))
                observed = gate.observe()
                freeze = gate.confirm(observed, timeout=20, request=True)
                note('confirmed', observed=observed, freeze=freeze, lines=gate.count, frames=len(packets))
            for packet in packets:
                if os.write(tap, packet) != len(packet):
                    raise IOError('Incomplete TAP write')


def trial(stack, remote=None, cut=False):
    if [name for _, name in socket.if_nameindex()] != ['lo'] or Path('ready').exists():
        raise RuntimeError('Use a fresh unshare -Urn namespace and empty trial directory')
    ip('link', 'set', 'lo', 'up')
    tap = stack.enter_context(open('/dev/net/tun', 'r+b', buffering=0))
    fcntl.ioctl(tap, 0x400454ca, struct.pack('16sH22x', b'fixture', 0x1002))
    ip('addr', 'add', '192.0.2.1/24', 'dev', 'fixture')
    ip('link', 'set', 'fixture', 'up')
    log = stack.enter_context(open('site.jsonl', 'xb'))
    site = subprocess.Popen(['node', str(here/'site.mjs')], stdout=log)
    stack.callback(stop, site)
    wait_for(lambda: Path('ready').exists(), 5)
    if remote:
        import split
        uri = split.prepare(stack, remote)
    else:
        standby, second = launch(stack, 'secondary')
        uri = 'unix:../replica.sock'
        query('secondary', 'migrate-incoming', uri=uri)
    primary, first = launch(stack, 'primary')
    pump(primary, first, tap.fileno(), site, Path('connected').exists, 90)
    note('established')
    query('primary', 'migrate-set-parameters', **{'x-checkpoint-delay': 1500, 'max-bandwidth':536870912})
    query('primary', 'migrate', uri=uri)
    pump(primary, first, tap.fileno(), site, lambda: Path('primary/trace').stat().st_size >= 5 * len(RUN), 180)
    if not role_ok('primary') or (not remote and not role_ok('secondary')):
        raise RuntimeError('Unhealthy replication')
    with OutputGate(secondary=None if remote else 'secondary') as gate:
        for i in (0, 1):
            Path(f'send-{i}').touch(exist_ok=False)
            pump(primary, first, tap.fileno(), site, Path(f'ack-{i}').exists, timeout=100 if remote else 35, gate=gate)
    if cut:
        Path('send-2').touch(exist_ok=False)
        pump(primary, first, tap.fileno(), site, lambda: False, cut=True)
        if Path('ack-2').exists():
            raise RuntimeError('Unconfirmed output escaped')
    primary.kill()
    if primary.wait(timeout=10) != -9:
        raise RuntimeError('Source death unconfirmed')
    note('fenced', signal='SIGKILL')
    if not cut:
        Path('send-2').touch(exist_ok=False)
    time.sleep(3 if cut else .25)
    if remote:
        standby, second = split.transfer(stack, remote)
    else:
        takeover()
    note('promoted')
    for i in (2, 3):
        if i == 3:
            Path('send-3').touch(exist_ok=False)
        pump(standby, second, tap.fileno(), site, Path(f'ack-{i}').exists)
    if site.poll() is not None:
        raise RuntimeError('Origin failed')
    note('verified')
    if remote:
        second.shutdown(socket.SHUT_WR)
        standby.wait(timeout=12)


def takeover():
    try:
        query('secondary','yank',instances=[{'type':'migration'}])
    except RuntimeError:
        pass
    if query('secondary','query-colo-status')['mode'] == 'secondary':
        query('secondary','x-colo-lost-heartbeat')
    wait_for(lambda: query('secondary','query-colo-status')['mode'] == 'none')
    if not query('secondary','query-status')['running']:
        raise RuntimeError('Failed promotion')


if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--cut-in-flight', action='store_true')
    choice = parser.add_mutually_exclusive_group()
    choice.add_argument('--primary', type=Path)
    choice.add_argument('--standby', type=Path)
    args = parser.parse_args()
    os.umask(0o077)
    with contextlib.ExitStack() as stack:
        if args.standby:
            import split
            split.standby(stack, args.standby.resolve(strict=True))
        else:
            trial(stack, args.primary.resolve(strict=True) if args.primary else None, args.cut_in_flight)
