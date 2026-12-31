"""All Redfish traffic stays on a disposable loopback HTTPS server."""
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
from pathlib import Path
import ssl
import subprocess
import tempfile
import threading
import unittest
from unittest.mock import patch

from power import Redfish
import supervisor as control

SOURCE = '384d0963-2a86-4aee-b279-3bc4c5228ada'
STANDBY = '18740116-86d0-44b7-bd03-20a4e035ba18'
SYSTEM = '/redfish/v1/Systems/1'
RESET = SYSTEM + '/Actions/ComputerSystem.Reset'


class BMC(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def send(self, code, data=None):
        self.send_response(code)
        self.end_headers()
        if data:
            self.wfile.write(json.dumps(data).encode())

    def do_GET(self):
        if self.path != SYSTEM or self.headers.get('Authorization') != 'Basic dGVzdDp0ZXN0':
            return self.send(401)
        state = self.server.states.pop(0)
        data = {'@odata.id': SYSTEM, 'PowerState': state, 'SystemType': 'Physical',
                'PowerRestorePolicy': 'AlwaysOff', 'UUID': SOURCE, 'SerialNumber': 'test-1',
                'Actions': {'#ComputerSystem.Reset': {
                    'target': RESET, 'ResetType@Redfish.AllowableValues': ['ForceOff']}}}
        if not self.server.first:
            data.update(self.server.changes)
        self.server.first = False
        self.send(200, data)

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        self.server.posts.append((self.path, body))
        if self.headers.get('Authorization') != 'Basic dGVzdDp0ZXN0':
            return self.send(401)
        self.send(self.server.reply)


class PowerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        directory = tempfile.TemporaryDirectory()
        cls.addClassCleanup(directory.cleanup)
        root = Path(directory.name)
        ca, key = root/'ca.pem', root/'key.pem'
        subprocess.run(['openssl', 'req', '-x509', '-newkey', 'ec', '-pkeyopt',
                        'ec_paramgen_curve:P-256', '-days', '1', '-nodes',
                        '-subj', '/CN=fixture', '-addext', 'subjectAltName=IP:127.0.0.1',
                        '-addext', 'basicConstraints=critical,CA:TRUE',
                        '-keyout', str(key), '-out', str(ca)], check=True, capture_output=True)
        tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        tls.load_cert_chain(ca, key)
        cls.bmc = HTTPServer(('127.0.0.1', 0), BMC)
        cls.addClassCleanup(cls.bmc.server_close)
        cls.bmc.socket = tls.wrap_socket(cls.bmc.socket, server_side=True)
        thread = threading.Thread(target=cls.bmc.serve_forever, args=(0.01,), daemon=True)
        thread.start()
        cls.addClassCleanup(cls.bmc.shutdown)
        cls.config = root/'power.json'
        cls.config.write_text(json.dumps(dict(source='source', host='127.0.0.1',
            port=cls.bmc.server_port, system='1', uuid=SOURCE, serial='test-1',
            ca=str(ca), user='test', password='test')))
        cls.config.chmod(0o600)

    def setUp(self):
        self.bmc.states = ['On', 'On', 'PoweringOff', 'Off', 'Off']
        self.bmc.first, self.bmc.changes, self.bmc.reply, self.bmc.posts = True, {}, 202, []
        self.ready, self.promoted = True, False
        self.samples = 0
        self.controller = Redfish(self.config, SOURCE, 'source')

    def remote(self, role, action, **args):
        if action == 'inspect':
            return dict(boot=role, pid=123)
        if action == 'hardware':
            return SOURCE if role == 'primary' else STANDBY
        if action == 'sample':
            self.samples += 1
            raise control.SourceUnreachable()
        if action == 'ready':
            return self.ready
        if action == 'promote':
            self.promoted = True
            control.check_proof(args['pair'], args['proof'])
        return True

    def monitor(self):
        with patch('power.time.sleep'):
            control.supervise(self.remote, False, lambda *a, **kw: None, power=self.controller)

    def test_power_ack_requires_two_fresh_off_reads(self):
        self.monitor()
        self.assertEqual(self.samples, 4)
        self.assertEqual(self.bmc.posts, [(RESET, {'ResetType': 'ForceOff'})])
        self.assertEqual(self.bmc.states, [])
        self.assertTrue(self.promoted)

    def test_already_off_never_sends_reset(self):
        self.bmc.states = ['On', 'Off', 'Off', 'Off']
        self.monitor()
        self.assertTrue(self.promoted)
        self.assertFalse(self.bmc.posts)

    def test_target_or_policy_change_aborts_before_reset(self):
        for change in [{'UUID': STANDBY}, {'SerialNumber': 'different'}, {'PowerRestorePolicy': 'AlwaysOn'},
                       {'@odata.id': SYSTEM+'1'}, {'SystemType': 'Virtual'},
                       {'Actions': {'#ComputerSystem.Reset': {'target': 'https://not-the-bmc/',
                                                             'ResetType@Redfish.AllowableValues': ['ForceOff']}}}]:
            with self.subTest(change=change):
                self.bmc.states, self.bmc.first, self.bmc.changes = ['On', 'On'], True, change
                with self.assertRaises(RuntimeError):
                    self.monitor()
                self.assertFalse(self.bmc.posts)
                self.assertFalse(self.promoted)

    def test_no_standby_or_no_bmc_access_never_promotes(self):
        self.ready = False
        with self.assertRaises(RuntimeError):
            self.monitor()
        self.ready = True
        self.controller.auth = 'Basic invalid'
        with self.assertRaises(RuntimeError):
            self.monitor()
        self.assertFalse(self.bmc.posts)
        self.assertFalse(self.promoted)

    def test_unstable_power_and_failed_reset_stop_promotion(self):
        self.bmc.states = ['On', 'On', 'Off', 'On']
        with self.assertRaises(RuntimeError):
            self.monitor()
        self.bmc.reply, self.bmc.states = 503, ['On', 'On']
        with self.assertRaises(RuntimeError):
            self.monitor()
        self.assertFalse(self.promoted)
        self.assertEqual(len(self.bmc.posts), 2)

    def test_credentials_and_explicit_binding(self):
        for target, source in [(STANDBY, 'source'), (SOURCE, 'secondary')]:
            with self.assertRaises(RuntimeError):
                Redfish(self.config, target, source)
        for source, standby in [(STANDBY, SOURCE), (SOURCE, SOURCE)]:
            with self.assertRaises(RuntimeError):
                self.controller.bind(source, standby)
        self.config.chmod(0o644)
        self.addCleanup(self.config.chmod, 0o600)
        with self.assertRaises(RuntimeError):
            Redfish(self.config, SOURCE, 'source')
        self.assertTrue(self.bmc.first)

    def test_ssh_auth_and_remote_errors_do_not_trigger_power_fencing(self):
        def failed(message, code=255):
            return control.ssh_unreachable(subprocess.CalledProcessError(code, 'ssh', stderr=message))
        msg = 'ssh: connect to host primary port 22: No route to host'
        self.assertTrue(failed(msg))
        self.assertFalse(failed(msg, 1))
        self.assertFalse(failed('Host key verification failed.'))
        self.assertFalse(failed('Permission denied (publickey).'))
        with self.assertRaises(control.SourceUnreachable):
            control.supervise(self.remote, False, lambda *a, **kw: None)
        with self.assertRaises(RuntimeError):
            control.supervise(self.remote, True, lambda *a, **kw: None, power=self.controller)
        self.assertTrue(self.bmc.first)

    def test_wrong_power_proof_not_consumed(self):
        pair = dict(primary=dict(pid=123), power=SOURCE)
        for target, state in [(STANDBY, 'Off'), (SOURCE, 'PoweringOff')]:
            with self.assertRaises(RuntimeError):
                control.check_proof(pair, dict(pair=pair, sourceGone=True, signal='Redfish',
                    hardware=target, powerState=state, sourcePid=123))
