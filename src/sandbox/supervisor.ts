import { readdirSync, readFileSync } from 'node:fs';
import { constants } from 'node:os';
import { CGROUP_ROOT } from './cgroup.js';

/**
 * Shell supervisor that lives inside the scope next to bwrap.
 *   fd 3  supervisor -> launcher: "ready", "started <pid>", "exit <rc>"
 *   fd 4  launcher -> supervisor: "go", then EOF to tear the scope down
 *   fd 5  bwrap --json-status-fd
 * It holds the cgroup open after bwrap exits so memory.events can be read, and its watchdog
 * kills the scope if the launcher goes away.
 */
export const SUPERVISOR_SCRIPT = `
IFS= read -r line < /proc/self/cgroup
cg="${CGROUP_ROOT}\${line#0::}"
proxy=$1
shift
cleanup_proxy() {
  if [ -n "$proxy" ]; then
    rm -f -- "$proxy/egress.sock"
    rmdir -- "$proxy" 2>/dev/null || :
  fi
}
echo "ready $$" >&3
IFS= read -r go <&4 || { cleanup_proxy; exit 125; }
[ "$go" = go ] || exit 125
exec 6<&0
( while IFS= read -r _; do :; done <&4; cleanup_proxy; echo 1 > "$cg/cgroup.kill" ) </dev/null >/dev/null 2>&1 3>&- 5>&- 6<&- &
wd=$!
"$@" <&6 3>&- 4>&- 6<&- &
child=$!
exec </dev/null >/dev/null 2>&1 4<&- 5>&- 6<&-
echo "started $child" >&3
wait "$child"
rc=$?
while IFS= read -r p; do
  if [ "$p" != "$$" ] && [ "$p" != "$wd" ]; then kill -9 "$p" 2>/dev/null; fi
done < "$cg/cgroup.procs"
echo "exit $rc" >&3
wait "$wd"
exit 0
`;

export function childrenOf(pid: number): number[] {
  try {
    return readFileSync(`/proc/${pid}/task/${pid}/children`, 'utf8').split(/\s+/).filter(Boolean).map(Number);
  } catch {
    // Kernels without CONFIG_PROC_CHILDREN.
    const out: number[] = [];
    for (const n of readdirSync('/proc')) {
      if (!/^\d+$/.test(n)) continue;
      try {
        const stat = readFileSync(`/proc/${n}/stat`, 'utf8');
        if (Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]) === pid) out.push(Number(n));
      } catch {
        // exited
      }
    }
    return out;
  }
}

export function signalPid(pid: number, signal: NodeJS.Signals): boolean {
  try {
    process.kill(pid, signal);
    return true;
  } catch {
    return false;
  }
}

const SIGNALS = new Map<number, string>();
for (const [name, num] of Object.entries(constants.signals)) if (!SIGNALS.has(num)) SIGNALS.set(num, name);

/** bwrap and sh both report death by signal n as exit status 128+n. */
export function decodeStatus(rc: number): { code: number | null; signal: string | null } {
  const signal = rc > 128 ? SIGNALS.get(rc - 128) : undefined;
  return signal ? { code: null, signal } : { code: rc, signal: null };
}

export function onLines(stream: NodeJS.ReadableStream, fn: (line: string) => void): void {
  let buf = '';
  stream.setEncoding('utf8');
  stream.on('data', (d: string) => {
    buf += d;
    let nl: number;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl);
      buf = buf.slice(nl + 1);
      if (line.trim()) fn(line);
    }
  });
}
