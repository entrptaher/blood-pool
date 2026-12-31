# Out-of-band power fencing

**Disabled by default.** This is an optional controller for the COLO experiment. Its failure path can immediately cut power to an entire physical server. The automated test uses a loopback HTTPS Redfish emulator. No physical server was powered off or qualified.

## Before enabling it

Use two dedicated, independently powered bare-metal systems and one separate trusted controller. Each worker must be reachable over pinned, noninteractive SSH. The controller must have an independent management route to the primary's baseboard management controller (BMC). Reserve the source for this pair until the controller is disarmed. Disable unattended startup, wake timers, power-on schedules and any other controller that could bring the server back. Do not use a shared hypervisor or a host serving other workloads.

The supported [Redfish ComputerSystem profile](https://redfish.dmtf.org/schemas/v1/ComputerSystem.v1_24_0.json) has a physical system resource at `/redfish/v1/Systems/<system>`, a unique hardware UUID matching Linux DMI, a serial number and `PowerRestorePolicy` set to `AlwaysOff`. Its reset action must advertise `ForceOff` inline and target the same resource's `Actions/ComputerSystem.Reset`. Use HTTPS with a verified CA and a dedicated Basic-auth account restricted to reading and controlling the intended system. Redirects, alternate resource paths and unrecognized power states stop takeover.

Install the same replication scripts on both hosts and the controller. Grant the host monitoring account read access to `/sys/class/dmi/id/product_uuid`. If Linux restricts that file the peer tries `sudo -n /usr/bin/cat /sys/class/dmi/id/product_uuid` and stops on failure. The controller compares both host UUIDs with its inventory and the live BMC response before arming. Require unique UUIDs and verify the server labels and BMC mapping through an independent inventory check.

On the controller, keep a private JSON file outside Git, owned by the controller user with mode 0600. Protect the containing directory and CA file. This illustrative configuration names the SSH source alias, the management endpoint and a specific system. Replace all placeholders. Never copy BMC credentials to either peer or into a command line.

```json
{
  "source": "primary-ssh-alias",
  "host": "primary-bmc.example.invalid",
  "port": 443,
  "system": "1",
  "uuid": "<physical source UUID>",
  "serial": "<source serial>",
  "ca": "/etc/blood-pool/management-ca.pem",
  "user": "<dedicated BMC account>",
  "password": "<provision privately>"
}
```

The existing [supervisor command](README.md#automatic-process-fencing) needs **both** `--redfish-config /absolute/path/to/file.json` and `--allow-power-off <physical-source-uuid>` to authorize an automatic power cut. This option cannot be combined with `--trial` or `--bx`. Start only after confirming authorization and the dedicated host assignment.

## Failure behavior

1. Normal VM stalls use process fencing. For hardware fencing, the controller requires three consecutive SSH connection failures on an already armed source. It verifies the standby process, run and COLO role, then probes the source once more. Host-key, authentication, malformed reply and unrecognized errors abort.
2. If the final connection still fails, the controller checks the BMC mapping and power policy again. It sends at most one [ForceOff](https://redfish.dmtf.org/schemas/v1/Resource.json) when the system is on. It never requests a reboot. A management partition can cause a healthy but unreachable primary to be powered off.
3. A reset acknowledgement is insufficient. The controller requires two consecutive fresh `Off` responses one second apart, with the same physical identity, before sending a run-bound proof. The standby checks its identity again and consumes the proof only once. Lost BMC access, inconsistent state, or an ambiguous reset aborts promotion.
4. After any interruption keep the old primary isolated. Inspect both hosts and the workload before rebuilding a fresh pair. Do not restart a prior primary, clear the consumed marker or reuse the old working directories. A promoted guest lacks redundancy until a new standby is synchronized.

Run `python3 -B -m unittest test_power test_supervisor` from this directory for local tests. These tests exercise HTTPS and simulated peer state. A deployment still needs a supervised hardware drill, including loss of the BMC path, independently observed power isolation and protection against restart. The controller trusts the BMC and the SSH control plane. It does not provide controller quorum, storage fencing or a network output barrier.
