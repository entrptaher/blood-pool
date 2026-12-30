import json,statistics as s,math,hashlib
def read(f):
    with open(f+'.json') as file:return json.load(file)
assert hashlib.sha256(open('fixture.json','rb').read()).hexdigest()=='0345b049e09e290e12af83782d756568e54759a240df4741348f70005dda3408'
mac,bp,run,idle,death=map(read,['mac','linux','pipeline','idle','death'])
assert read('fixture')['output']==mac['validated']==bp['validated']==run['validated']=='512 257047 1007 131\n'
for x in [mac,bp]:
    assert x['warmBadExit']==23
assert mac['freshBadExit']==bp['coldBadExit']==23 and run['bad']=='adapter exit 23' and int(run['checkpoints'])==30
print('Condition           n    median     p95  jobs/s')
for label,a in [('Mac fresh',mac['freshMs']),('Mac warm',mac['warmMs']),('Linux fresh probe',bp['coldMs']),('Linux reused probe',bp['warmMs']),('Linux queue',run['ms'])]:
    assert len(a)==30
    print(f'{label:<19} {len(a)} {s.median(a):9.2f} {sorted(a)[math.ceil(.95*len(a))-1]:7.2f} {1000/s.mean(a):7.2f}')
print('Median create, destroy ms',*[s.median(mac[k+'Ms']) for k in ('create','destroy')])
print('Linux repeated probe median',s.median(bp['probes']))
for k in ('memory','cancel','death'):
    a=[r for r in mac['lifecycle'] if r['case']==k]
    b=[r for r in bp['lifecycle'] if r['type']==k]
    assert len(a)==len(b)==3 and all(r['inspect']!=0 and r['goneMs'] is not None for r in a)
    print(k,'RSS MiB: Mac', [round(r['peakKiB']/1024,2) for r in a], 'Linux', [round(r['peak']['rssKiB']/1024,2) for r in b])
    if k!='memory':print('Cleanup median ms: Mac',s.median(r['goneMs'] for r in a),'Linux',s.median(r['goneMs'] for r in b))
assert len(idle)==len(death)==3
print('Warm VM three blocks incl. startup + teardown:',30000/(sum(mac['warmMs'])+sum(mac['createMs'])+sum(mac['destroyMs'])),'jobs/s')
for k,a in read('batch').items():
    assert len(a)==30
    print(k,'per sandbox median/p95 ms, transforms per second',s.median(a),sorted(a)[28],(1000 if k=='single' else 10000)/s.mean(a))
print('Mac idle',idle)
print('Linux default launcher death: median ms',s.median(r['goneMs'] for r in death),'empty scopes',sum(r['scopeEmpty'] for r in death),'sockets left', sum(r['socketLeft'] for r in death))
print('degraded',bp['caps']['pid']==False,run['events'])
