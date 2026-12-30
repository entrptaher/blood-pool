"""Run JSON commands on this experiment's private QMP socket."""
import json
import socket
import sys

def command(name, **args):
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as conn:
        conn.settimeout(30)
        conn.connect("mon")
        with conn.makefile("r") as stream:
            # A VM state event can race the greeting during promotion.
            greeting = json.loads(stream.readline())
            while 'event' in greeting:
                greeting = json.loads(stream.readline())
            if 'QMP' not in greeting:
                raise RuntimeError(f'Unexpected QMP greeting: {greeting}')
            for msg in [{"execute": "qmp_capabilities"}, {"execute": name, "arguments": args}]:
                conn.sendall((json.dumps(msg) + "\n").encode())
                while True:
                    reply = json.loads(stream.readline())
                    if "event" not in reply:
                        break
                if "error" in reply:
                    raise RuntimeError(reply["error"])
            return reply["return"]

if __name__ == "__main__":
    for arg in sys.argv[1:]:
        req = json.loads(arg)
        print(json.dumps(command(req["execute"], **req.get("arguments", {}))))
