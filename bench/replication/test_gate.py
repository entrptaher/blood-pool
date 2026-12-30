import json
import os
from pathlib import Path
import socket
import tempfile
import threading
import time
import unittest
from contextlib import contextmanager

from gate import OutputGate, RUN, STOP


@contextmanager
def monitor(role='primary'):
    with tempfile.TemporaryDirectory(dir='/tmp') as tmp, socket.socket(socket.AF_UNIX) as listener:
        root = Path(tmp)
        trace = root / 'trace'
        trace.write_bytes(RUN)
        listener.bind(str(root/'mon'))
        listener.listen()
        done = threading.Event()
        state = dict(role=role, reason='none', status='colo', stall=False,
                     interval=3000, requests=[], version=4, reply=STOP+RUN)

        def serve():
            while not done.is_set():
                try:
                    client, _ = listener.accept()
                except OSError:
                    return
                with client:
                    if done.is_set():
                        return

                    def send(msg):
                        client.sendall((json.dumps(msg)+'\r\n').encode())

                    try:
                        if state['stall']:
                            done.wait(1)
                            continue
                        send({'event': 'RESUME'})
                        send({'QMP': {'version': {'qemu': {'major': 11, 'minor': 1, 'micro': state['version']}}}})
                        with client.makefile('r') as f:
                            for line in f:
                                request = json.loads(line)
                                name = request['execute']
                                result = {}
                                if name == 'query-colo-status':
                                    result = dict(mode=state['role'], reason=state['reason'])
                                elif name == 'query-migrate':
                                    result = dict(status=state['status'])
                                elif name == 'query-migrate-parameters':
                                    result = {'x-checkpoint-delay': state['interval']}
                                elif name == 'migrate-set-parameters':
                                    state['requests'].append(request['arguments'])
                                    with trace.open('ab') as file:
                                        file.write(state['reply'])
                                    state['reason'] = state.get('after', 'none')
                                else:
                                    assert name == 'qmp_capabilities'
                                send({'return': result})
                    except OSError:
                        pass

        thread = threading.Thread(target=serve, daemon=True)
        thread.start()
        try:
            yield root, trace, state
        finally:
            done.set()
            with socket.socket(socket.AF_UNIX) as wake:
                wake.connect(str(root/'mon'))
            thread.join(2)


class TestGate(unittest.TestCase):
    def test_reset_uses_current_interval_and_requires_new_cycle(self):
        with monitor() as (root, _, state), OutputGate(root) as gate:
            for start in (1, 3):
                seen = gate.observe()
                self.assertEqual(seen, start)
                self.assertEqual(gate.confirm(seen, 1, request=True), start+1)
            self.assertEqual(state['requests'], [{'x-checkpoint-delay': 3000}]*2)
            with self.assertRaises(RuntimeError):
                gate.confirm(seen)

    def test_does_not_reuse_in_progress_cycle_or_old_complete_pairs(self):
        with monitor() as (root, trace, state), OutputGate(root) as gate:
            with trace.open('ab') as f:
                f.write(STOP+RUN+STOP)
            seen = gate.observe()
            state['reply'] = RUN
            with self.assertRaises(TimeoutError):
                gate.confirm(seen, 0.05, request=True)
            with self.assertRaises(RuntimeError):
                gate.observe()

    def test_restart_after_many_checkpoints(self):
        with monitor() as (root, trace, state):
            trace.write_bytes(RUN + (STOP + RUN) * 40000)
            with OutputGate(root) as gate:
                self.assertEqual(gate.observe(), 80001)
                self.assertEqual(gate.confirm(80001, 1, request=True), 80002)
            with trace.open('r+b') as out:
                out.seek(4100 * len(RUN))
                out.write(STOP)
            with self.assertRaises(RuntimeError):
                OutputGate(root)

    def test_periodic_mode(self):
        with monitor() as (root, trace, state), OutputGate(root) as gate:
            seen = gate.observe()
            with trace.open('ab') as f:
                f.write(STOP+RUN)
            self.assertEqual(gate.confirm(seen, 1), 2)
            self.assertEqual(state['requests'], [])

    def test_reset_reply_without_checkpoint_is_not_an_ack(self):
        with monitor() as (root, _, state), OutputGate(root) as gate:
            state['reply'] = b''
            with self.assertRaises(TimeoutError):
                gate.confirm(gate.observe(), 0.05, request=True)

    def test_trace_replaced_truncated_partial_or_corrupted(self):
        for op in ('replace', 'truncate', 'partial', 'out-of-order', 'rewrite'):
            with self.subTest(op=op), monitor() as (root, trace, _), OutputGate(root) as gate:
                seen = gate.observe()
                if op == 'replace':
                    new = root/'new'
                    new.write_bytes(RUN+STOP+RUN)
                    os.replace(new, trace)
                elif op == 'truncate':
                    trace.write_bytes(b'')
                elif op == 'partial':
                    trace.write_bytes(RUN+STOP+RUN[:-1])
                elif op == 'rewrite':
                    trace.write_bytes(STOP+STOP+RUN)
                else:
                    trace.write_bytes(RUN+RUN+STOP+RUN)
                with self.assertRaises(RuntimeError):
                    gate.confirm(seen, 1)

    def test_wrong_role_degraded_version_and_exit_after_trigger(self):
        for change in [dict(role='secondary'), dict(reason='processing'),
                       dict(status='failed'), dict(version=3), dict(after='error')]:
            with self.subTest(change=change), monitor() as (root, _, state), OutputGate(root) as gate:
                state.update(change)
                with self.assertRaises(RuntimeError):
                    gate.confirm(gate.observe(), 1, request=True)

    def test_standby_failure(self):
        with monitor() as (root, _, _), monitor('secondary') as (peer, _, state), OutputGate(root, peer) as gate:
            self.assertEqual(gate.confirm(gate.observe(), 1, request=True), 2)
            state['status'] = 'cancelled'
            with self.assertRaises(RuntimeError):
                gate.confirm(gate.observe(), 1, request=True)

    def test_unresponsive_monitor(self):
        with monitor() as (root, _, state), OutputGate(root) as gate:
            state['stall'] = True
            start = time.monotonic()
            with self.assertRaises(TimeoutError):
                gate.confirm(gate.observe(), 0.05, request=True)
            self.assertLess(time.monotonic()-start, 0.5)


if __name__ == '__main__':
    unittest.main()
