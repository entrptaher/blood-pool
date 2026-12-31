"""Private, single-use test transport between the network harness and a remote QEMU."""
import os
from pathlib import Path
import select
import socket
import subprocess
import time

from colo import query, wait_for

lab = Path(__file__).resolve().parent.parent
proof = b'primary-exited-SIGKILL\n'
promoted = b'standby-running\n'


def link(stack, directory, role, channel):
    from trial import stop
    process = subprocess.Popen(['node', str(lab/'link.mjs'), role, str(directory/channel)], cwd=channel)
    stack.callback(stop, process)
    if role == 'primary':
        wait_for(lambda: Path(channel, 'colo11.sock').is_socket(), 10)
    return process


def prepare(stack, directory):
    link(stack, directory, 'primary', 'memory')
    return 'unix:../memory/colo11.sock'


def transfer(stack, directory):
    # Called only after wait() confirms the specific child VM's death.
    from trial import receive
    child = link(stack, directory, 'primary', 'network')
    conn = stack.enter_context(socket.socket(socket.AF_UNIX))
    conn.settimeout(45)
    conn.connect('network/colo11.sock')
    conn.sendall(proof)
    if receive(conn, len(promoted)) != promoted:
        raise RuntimeError('Remote promotion not confirmed')
    conn.settimeout(10)
    return child, conn


def standby(stack, directory):
    from trial import launch, takeover, note, receive
    vm, nic = launch(stack, 'secondary')
    query('secondary', 'migrate-incoming', uri='unix:../memory/colo11.sock')
    link(stack, directory, 'secondary', 'memory')
    listener = stack.enter_context(socket.socket(socket.AF_UNIX))
    listener.bind('network/colo11.sock')
    listener.listen(1)
    # The ready file can only wake the relay. It cannot authorize promotion.
    wait_for(lambda: (directory/'network/primary0.ok').exists(), 330)
    link(stack, directory, 'secondary', 'network')
    listener.settimeout(15)
    conn = stack.enter_context(listener.accept()[0])
    conn.settimeout(15)
    if receive(conn, len(proof)) != proof:
        raise RuntimeError('No authenticated source exit confirmation')
    note('receivedFence')
    takeover()
    note('active')
    conn.sendall(promoted)
    end = time.monotonic() + 120
    while time.monotonic() < end:
        for src in select.select([nic, conn], [], [], 1)[0]:
            data = src.recv(65536)
            if not data:
                return
            (conn if src is nic else nic).sendall(data)
    raise TimeoutError('No end of test')
