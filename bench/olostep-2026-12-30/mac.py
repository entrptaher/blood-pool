import subprocess as sp,os,time,pathlib,signal,json,uuid,ctypes
from pathlib import Path
p=Path.cwd()
env=dict(HOME=str(p/'home'),TMPDIR=str(p/'tmp'),PATH='/usr/bin:/bin:/usr/sbin:/sbin')
cli=str(p/'stage/blood-sandbox')
f=json.load(open('fixture.json'))
clock=time.perf_counter
def call(*args):
    return sp.run([cli,*args],env=env,capture_output=True,timeout=25,text=True)
def name():return 'bpt'+uuid.uuid4().hex[:12]
def start(vm):
    r=call('create','--name',vm,'--languages','none','--ttl','60s')
    assert r.returncode==0,r
def destroy(vm):
    r=call('destroy',vm)
    assert r.returncode==0,r
def timed(args):
    t=clock();r=call(*args,'--','/bin/sh','-c',f['cmd']);elapsed=(clock()-t)*1000
    assert (r.returncode,r.stdout,r.stderr)==(0,f['output'],''),r
    return round(elapsed,4)
def bad(args):
    r=call(*args,'--','/bin/sh','-c',f['bad'])
    assert (r.returncode,r.stdout,r.stderr)==(23,'','invalid\n'),r
    return r.returncode
def procs():
    out={}
    for line in sp.check_output(['ps','-axo','pid=,rss=,comm='],text=True).splitlines():
        fields=line.strip().split(None,2)
        if len(fields)<3:continue
        pid,rss,c=fields
        if c.endswith('/com.apple.Virtualization.VirtualMachine') or c.endswith('/blood-sandbox'):
            out[int(pid)]=[int(rss),c.split('/')[-1]]
    return out
base=set(procs())
def mem():
    values={pid:v for pid,v in procs().items() if pid not in base}
    return [sum(v[0] for v in values.values()),values]
def check_gone(t):
    while clock()-t<5:
        if not mem()[1]:return round((clock()-t)*1000,3)
        time.sleep(.025)
    return None
fresh=['run','--languages','none']
def bench():
    r={'baselineCount':len(base),'freshMs':[],'warmMs':[],'createMs':[],'destroyMs':[]}
    for block in range(3):
        for mode in (['fresh','warm'] if block%2==0 else ['warm','fresh']):
            vm=name()
            if mode=='warm':
                t=clock();start(vm);r['createMs'].append((clock()-t)*1000)
            try:
                args=fresh if mode=='fresh' else ['exec',vm]
                for i in range(f['n']//3):r[mode+'Ms'].append(timed(args))
                r[mode+'BadExit']=bad(args)
            finally:
                if mode=='warm':
                    t=clock();destroy(vm);r['destroyMs'].append((clock()-t)*1000)
    r['validated']=f['output']
    return r
def lifecycle():
    results=[]
    for what in ['memory','cancel','death']*3:
        vm=name()
        start(vm)
        try:
            a=sp.Popen([cli,'exec',vm,'--','/bin/sh','-c',f['cmd']+'\nsleep '+('1' if what=='memory' else '9')],env=env,stdout=sp.PIPE,stderr=sp.PIPE)
            time.sleep(.25)
            peak=mem()
            assert a.poll() is None and len(peak[1])>=2,(a.poll(),peak)
            if what=='memory':
                while a.poll() is None:
                    sample=mem()
                    if sample[0]>peak[0]:peak=sample
                    time.sleep(.04)
            t=clock()
            if what=='cancel':a.terminate()
            if what=='death':a.kill()
            out,err=a.communicate(timeout=5)
            if what=='memory':assert a.returncode==0 and out==f['output'].encode()
            if what=='cancel' or what=='memory': destroy(vm)
            elapsed=check_gone(t)
            result=dict(case=what,clientExit=a.returncode,peakKiB=peak[0],processes=list(peak[1].values()),goneMs=elapsed,inspect=call('inspect',vm).returncode)
            print(result,flush=True);results.append(result)
        finally:destroy(vm)
        assert not mem()[1]
    return results
if __name__=='__main__':
    r=bench();Path('mac.json').write_text(json.dumps(r,indent=2))
    r['lifecycle']=lifecycle();Path('mac.json').write_text(json.dumps(r,indent=2))
