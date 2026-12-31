"""Opt-in Redfish fencing for a single, dedicated physical source host."""
import base64
import http.client
import json
import os
from pathlib import Path
import re
import ssl
import stat
import subprocess
import time
import uuid


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def canonical(value):
    uid = uuid.UUID(value)
    require(uid.int not in (0, 2**128-1), 'Invalid hardware UUID')
    return str(uid)


def hardware_uuid():
    path = Path('/sys/class/dmi/id/product_uuid')
    try:
        value = path.read_text()
    except PermissionError:
        # Only invoked by explicitly configured bare-metal peers during inspection.
        value = subprocess.check_output(['sudo', '-n', '/usr/bin/cat', str(path)],
                                        text=True, timeout=5)
    return canonical(value.strip())


def unique(fields):
    require(len(fields) == len(dict(fields)), 'Duplicate configuration or Redfish field')
    return dict(fields)


class Redfish:
    def __init__(self, config, confirmation, source):
        require(Path(config).is_absolute(), 'Use an absolute Redfish configuration path')
        fd = os.open(config, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        with os.fdopen(fd) as stream:
            info = os.fstat(fd)
            require(stat.S_ISREG(info.st_mode) and info.st_uid == os.geteuid()
                    and not info.st_mode & 0o077, 'Redfish file must be private and owned by controller')
            cfg = json.load(stream, object_pairs_hook=unique)
        require(set(cfg) == {'source', 'host', 'port', 'system', 'uuid', 'serial', 'ca',
                             'user', 'password'} and cfg['source'] == source,
                'Invalid Redfish configuration or SSH source alias')
        self.uuid = canonical(cfg['uuid'])
        require(self.uuid == canonical(confirmation), 'Explicit power-off UUID does not match inventory')
        self.host, self.port = cfg['host'], cfg['port']
        require(re.fullmatch('[A-Za-z0-9.-]+', self.host) and type(self.port) is int
                and 1 <= self.port <= 65535, 'Invalid BMC host or port')
        require(re.fullmatch('[A-Za-z0-9_-]+', cfg['system']) and cfg['serial']
                and Path(cfg['ca']).is_absolute(), 'Invalid Redfish system, serial or CA path')
        self.path = '/redfish/v1/Systems/' + cfg['system']
        self.action = self.path + '/Actions/ComputerSystem.Reset'
        self.serial = cfg['serial']
        self.context = ssl.create_default_context(cafile=cfg['ca'])
        require(cfg['user'] and ':' not in cfg['user'] and cfg['password'], 'Missing BMC credentials')
        self.auth = 'Basic ' + base64.b64encode(
            (cfg['user'] + ':' + cfg['password']).encode()).decode('ascii')

    def _request(self, reset=False):
        # Each status read is a new verified connection. Never follow controller
        # redirects, use HTTP proxies or send credentials to a discovered URI.
        conn = http.client.HTTPSConnection(self.host, self.port, timeout=5, context=self.context)
        headers = {'Authorization': self.auth, 'Accept': 'application/json', 'Cache-Control': 'no-cache'}
        try:
            if reset:
                headers['Content-Type'] = 'application/json'
                conn.request('POST', self.action, b'{"ResetType":"ForceOff"}', headers)
            else:
                conn.request('GET', self.path, headers=headers)
            response = conn.getresponse()
            if reset:
                require(response.status in (200, 202, 204), 'BMC rejected power-off request')
                return
            require(response.status == 200, 'BMC system read failed')
            body = response.read(1024 * 1024 + 1)
            require(len(body) <= 1024 * 1024, 'Oversized BMC response')
            return json.loads(body, object_pairs_hook=unique)
        finally:
            conn.close()

    def state(self):
        data = self._request()
        require(data['@odata.id'] == self.path and data['SystemType'] == 'Physical'
                and canonical(data['UUID']) == self.uuid and data['SerialNumber'] == self.serial
                and data['PowerRestorePolicy'] == 'AlwaysOff',
                'BMC identity or power restoration policy mismatch')
        action = data['Actions']['#ComputerSystem.Reset']
        values = action.get('ResetType@Redfish.AllowableValues', [])
        require(action['target'] == self.action and isinstance(values, list) and 'ForceOff' in values,
                'BMC does not advertise the expected ForceOff target')
        return data['PowerState']

    def bind(self, source, standby):
        require(canonical(source) == self.uuid and canonical(standby) != self.uuid,
                'Hardware identity does not match the dedicated source')
        require(self.state() == 'On', 'Expected a powered-on source at arming')
        return self.uuid

    def fence(self, pair):
        require(pair['power'] == self.uuid, 'Power target changed since arming')
        current = self.state()
        if current == 'On':
            self._request(reset=True)
        else:
            require(current in ('Off', 'PoweringOff'), 'Unexpected power state')
        # Accepting a reset request cannot establish that the source is dead.
        # Never repeat an ambiguous POST. Require two consecutive fresh reads.
        deadline = time.monotonic() + 45
        previous_off = False
        while time.monotonic() < deadline:
            state = self.state()
            require(state in ('On', 'PoweringOff', 'Off'), 'Unknown BMC power state')
            if previous_off:
                require(state == 'Off' and time.monotonic() < deadline, 'Power-off was not stable')
                return dict(pair=pair, signal='Redfish', sourcePid=pair['primary']['pid'],
                            sourceGone=True, hardware=self.uuid, powerState='Off')
            previous_off = state == 'Off'
            time.sleep(1)
        raise TimeoutError('BMC did not confirm stable power-off')
