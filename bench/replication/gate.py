"""Version-pinned COLO lab gate. The caller owns the sink, fencing and promotion.

Call observe() *after* the candidate result exists. A successful confirm()
permits publication of that result only. A failed confirmation poisons the
gate; never retry it against another VM. The QMP sockets and append-only
trace must live in a trusted private directory.
"""
import json
import math
import os
from pathlib import Path
import socket
import stat
import time


RUN = b"colo_vm_state_change Change 'stop' => 'run'\n"
STOP = b"colo_vm_state_change Change 'run' => 'stop'\n"


def _remaining(deadline):
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        raise TimeoutError("COLO gate deadline expired; withhold result")
    return remaining


class _QMP:
    """Give all commands, including QMP negotiation and unsolicited events, one deadline."""

    def __init__(self, path, deadline):
        self.path = path
        self.deadline = deadline
        self.sock = socket.socket(socket.AF_UNIX)
        self.buf = bytearray()
        try:
            self.sock.settimeout(_remaining(deadline))
            self.sock.connect(str(path))
            version = self.reply()['QMP']['version']['qemu']
            if tuple(version[k] for k in ('major', 'minor', 'micro')) != (11, 1, 4):
                raise RuntimeError(f"Unverified QEMU trace semantics: {version}")
            self.call('qmp_capabilities')
        except BaseException:
            self.sock.close()
            raise

    def reply(self):
        while True:
            _remaining(self.deadline)
            nl = self.buf.find(b'\n')
            if nl < 0:
                if len(self.buf) > 1024 * 1024:
                    raise RuntimeError('Oversized monitor response')
                self.sock.settimeout(_remaining(self.deadline))
                part = self.sock.recv(65536)
                if not part:
                    raise RuntimeError('QMP disconnected')
                self.buf.extend(part)
                continue
            msg = json.loads(bytes(self.buf[:nl]))
            del self.buf[:nl+1]
            if 'event' not in msg:
                return msg

    def call(self, cmd, **args):
        self.sock.settimeout(_remaining(self.deadline))
        self.sock.sendall((json.dumps(dict(execute=cmd, arguments=args)) + '\n').encode())
        msg = self.reply()
        if 'return' not in msg:
            raise RuntimeError(f'{cmd} failed: {msg}')
        return msg['return']

    def check(self, role):
        state = self.call('query-colo-status')
        if (state.get('mode') != role or state.get('reason') != 'none' or
                self.call('query-migrate').get('status') != 'colo'):
            raise RuntimeError(f'No healthy COLO {role}; withhold result')


class OutputGate:
    """Single caller, one in-flight result. Optional secondary is a local QMP directory."""

    def __init__(self, primary='primary', secondary=None):
        self.primary = Path(primary)
        self.trace = self.primary / 'trace'
        self.monitors = {'primary': self.primary / 'mon'}
        if secondary is not None:
            self.monitors['secondary'] = Path(secondary) / 'mon'
        self.identities = {path: self._identity(path) for path in self.monitors.values()}
        self.fd = os.open(self.trace, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        self.count = 0
        self.pending = None
        self.failed = False
        try:
            self._scan()
            if not self.count:
                raise RuntimeError('No COLO startup trace')
        except BaseException:
            self.close()
            raise

    def close(self):
        if self.fd is not None:
            os.close(self.fd)
            self.fd = None

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()

    @staticmethod
    def _identity(path):
        info = path.lstat()
        if not stat.S_ISSOCK(info.st_mode):
            raise RuntimeError(f'Expected QMP socket at {path}')
        return info.st_dev, info.st_ino

    def _scan(self):
        if self.fd is None:
            raise RuntimeError('Gate closed')
        info = os.fstat(self.fd)
        if not stat.S_ISREG(info.st_mode) or not os.path.samestat(info, self.trace.lstat()):
            raise RuntimeError('COLO trace replaced')
        for path, identity in self.identities.items():
            if self._identity(path) != identity:
                raise RuntimeError('QMP socket replaced')
        # QEMU 11.1.4's dedicated trace has two exact, equal-width records.
        # Validate only new bytes and the last record already consumed. Never
        # count a partial or foreign line, even if it contains "stop" and "run".
        width = len(RUN)
        lines, partial = divmod(info.st_size, width)
        if partial or lines < self.count:
            raise RuntimeError('Partial or truncated COLO trace')
        start = max(0, self.count - 1)
        # A long-running VM can outlive the observer. Bound memory per
        # read without limiting the number of checkpoints since startup.
        while start < lines:
            size = min(lines - start, 4096)
            data = os.pread(self.fd, size * width, start * width)
            cycle = RUN + STOP if start % 2 == 0 else STOP + RUN
            if data != (cycle * ((size + 1) // 2))[:size * width]:
                raise RuntimeError('Unexpected COLO trace sequence')
            start += size
        self.count = lines
        return lines

    def observe(self):
        if self.failed or self.pending is not None:
            raise RuntimeError('Gate failed or already has a pending result')
        self.failed = True
        self.pending = self._scan()
        self.failed = False
        return self.pending

    def confirm(self, observed, timeout=30, request=False):
        if self.failed or self.pending is None or observed != self.pending:
            raise RuntimeError('No matching observation; withhold result')
        self.failed = True
        self.pending = None
        if not math.isfinite(timeout) or timeout <= 0:
            raise ValueError('Invalid confirmation timeout')
        deadline = time.monotonic() + timeout
        # Ignore a checkpoint already frozen before observe(). Its memory
        # image cannot be used to prove this candidate was included.
        freeze = observed + (1 if observed % 2 else 2)
        clients = {}
        try:
            for role, path in self.monitors.items():
                clients[role] = _QMP(path, deadline)
                clients[role].check(role)
            primary = clients['primary']
            if request and self._scan() < freeze:
                # QEMU v11.1.4 migration/options.c:migrate_params_apply ->
                # colo_checkpoint_delay_set() signals the current checkpoint
                # event. The reply alone is never a replication acknowledgement.
                delay = primary.call('query-migrate-parameters')['x-checkpoint-delay']
                if type(delay) is not int or delay <= 0:
                    raise RuntimeError('Invalid checkpoint interval')
                primary.call('migrate-set-parameters', **{'x-checkpoint-delay': delay})
            while self._scan() < freeze + 1:
                time.sleep(min(0.005, _remaining(deadline)))
            for role, client in reversed(list(clients.items())):
                client.check(role)
            self._scan()
            _remaining(deadline)
            self.failed = False
            return freeze
        finally:
            for client in clients.values():
                client.sock.close()
