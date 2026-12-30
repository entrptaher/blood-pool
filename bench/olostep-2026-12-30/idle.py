# Simulate a dispatcher dying after a successful exec, between jobs.
import time,sys,subprocess,json
from pathlib import Path
from mac import call,cli,env,name,destroy,mem,clock,f
if len(sys.argv)>1:
    vm=sys.argv[1]
    assert call('create','--name',vm,'--languages','none','--ttl','4s').returncode==0
    r=call('exec',vm,'--','/bin/sh','-c',f['cmd'])
    assert r.returncode==0 and r.stdout==f['output']
    print('ready',flush=True)
    time.sleep(12)
else:
    log=[]
    for i in range(3):
        vm=name()
        child=subprocess.Popen([sys.executable,'idle.py',vm],stdout=subprocess.PIPE,text=True)
        try:
            assert child.stdout.readline().strip()=='ready'
            t=clock();child.kill();child.wait(timeout=3)
            time.sleep(.25)
            alive=call('inspect',vm).returncode==0
            while mem()[1] and clock()-t<7: time.sleep(.06)
            elapsed=clock()-t
            gone=not mem()[1] and call('inspect',vm).returncode!=0
            log.append(dict(aliveAfter250ms=alive,removed=gone,seconds=elapsed))
            assert gone
        finally:
            if child.poll() is None: child.kill();child.wait()
            destroy(vm)
    Path('idle.json').write_text(json.dumps(log,indent=2));print(log)
