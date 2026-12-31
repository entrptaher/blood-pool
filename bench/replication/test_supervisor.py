import json
from pathlib import Path
import signal
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

import supervisor as control


class Controller(unittest.TestCase):
    def setUp(self):
        self.calls = []
        self.log = []
        self.state = {'status': 'stopped', 'trace': 700}
        self.edit = lambda proof: None
        self.boot = {'primary': 'boot1', 'secondary': 'boot2'}

    def remote(self, role, action, **params):
        self.calls.append((role, action))
        if action == 'inspect':
            return dict(pid=101, boot=self.boot[role], unit='bp-zl-1', role=role)
        if action == 'sample':
            return self.state.copy()
        if action == 'fence':
            proof = dict(pair=dict(params['pair']), sourceGone=True, signal='SIGKILL', sourcePid=101)
            self.edit(proof)
            return proof
        return True

    def run_controller(self, trial=False):
        control.supervise(self.remote, trial, lambda event, **data: self.log.append(event), interval=0)

    def test_stalled_vm_requires_independent_death_proof(self):
        self.run_controller(True)
        self.assertEqual(self.log, ['armed', 'suspected', 'fenced', 'recovered'])
        self.assertEqual(self.calls[-5:], [
            ('primary', 'trial'), ('primary', 'sample'), ('primary', 'sample'),
            ('primary', 'fence'), ('secondary', 'promote')])

    def test_controller_tracks_checkpoint_progress(self):
        self.state = dict(status='running', trace=100)
        with patch('supervisor.time.monotonic', side_effect=[0, 4, 20, 31]):
            self.run_controller()
        self.assertEqual(self.calls.count(('primary', 'sample')), 4)

    def test_control_partition_and_wrong_evidence_never_promote(self):
        def partition(_):
            raise TimeoutError('source unreachable')

        for edit in (partition, lambda proof: proof.update(sourceGone=False),
                     lambda proof: proof.update(sourcePid=202),
                     lambda proof: proof['pair'].update(run='previous')):
            self.edit = edit
            with self.assertRaises((TimeoutError, RuntimeError)):
                self.run_controller()
            self.assertNotIn(('secondary', 'promote'), self.calls)

    def test_no_two_peers_on_one_host(self):
        self.boot['secondary'] = 'boot1'
        with self.assertRaises(RuntimeError):
            self.run_controller()
        self.assertEqual(len(self.calls), 2)

    def test_manual_commands_cannot_promote_supervised_pair(self):
        with tempfile.TemporaryDirectory() as root:
            secondary = Path(root, 'secondary')
            secondary.mkdir()
            (secondary/'supervised.json').write_text('{}')
            for entry in ('challenge.py', 'colo.py'):
                result = subprocess.run([sys.executable, '-B', str(Path(__file__).with_name(entry)), 'promote'],
                                        cwd=root, input='{}', text=True, capture_output=True, timeout=5)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn('under independent supervision', result.stderr)

    def test_durable_exclusive_promotion_record(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp, 'consumed.json')
            control.once(path, {'run': '1'})
            with self.assertRaises(FileExistsError):
                control.once(path, {'run': '2'})
            self.assertEqual(json.loads(path.read_text()), {'run': '1'})

    def test_changed_process_cannot_be_signalled(self):
        with patch('supervisor.os.pidfd_open', create=True, return_value=123), \
             patch('supervisor.os.close'), patch('supervisor.identity', return_value={'pid': 456}), \
             patch('supervisor.signal.pidfd_send_signal', create=True) as send:
            with self.assertRaises(RuntimeError):
                control.signal_source(dict(unit='bp-zl-1', pid=101), signal.SIGKILL)
            send.assert_not_called()

    def test_timeout_waiting_for_death(self):
        source = dict(unit='bp-zl-1', pid=101)
        with patch('supervisor.os.pidfd_open', create=True, return_value=123), \
             patch('supervisor.os.close'), patch('supervisor.identity', return_value=source), \
             patch('supervisor.signal.pidfd_send_signal', create=True), \
             patch('supervisor.select.select', return_value=([], [], [])):
            with self.assertRaisesRegex(RuntimeError, 'unconfirmed'):
                control.signal_source(source, signal.SIGKILL)

    def test_collected_service_and_reap_race(self):
        source = dict(unit='bp-zl-1', pid=101, boot='boot', invocation='one')
        unloaded = 'MainPID=0\nLoadState=not-found\nActiveState=inactive\nTransient=no\nInvocationID=\n'
        with patch('supervisor.Path.read_text', return_value='boot'), \
             patch('supervisor.Path.exists', return_value=False), \
             patch('supervisor.subprocess.run') as run:
            run.return_value.stdout = unloaded
            for status in (0, 4):
                run.return_value.returncode = status
                self.assertTrue(control.gone(source))
            run.return_value.returncode = 1
            with self.assertRaises(RuntimeError):
                control.gone(source)
            run.return_value.returncode = 0
            run.return_value.stdout = 'MainPID=0\nActiveState=deactivating\nInvocationID=one\n'
            self.assertFalse(control.gone(source, settling=True))
            with self.assertRaises(RuntimeError):
                control.gone(source)
            run.return_value.stdout = 'MainPID=203\nActiveState=active\nInvocationID=two\n'
            with self.assertRaises(RuntimeError):
                control.gone(source, settling=True)
