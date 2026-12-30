import base64,json,ast,hashlib,subprocess,re,gzip,os,pathlib,sys
from pathlib import Path
from hashlib import sha256
def digest(data): return sha256(data).hexdigest()
def fetch(src):
    return subprocess.check_output(['/usr/bin/curl','-qfsS','--max-time','40','--retry','1','https://blood-sandbox.olostep.com/'+src])
boot=fetch('cli')
assert digest(boot)=='ada1f526f4da1bb92fd84166de5e8f71c68aac00f72d00d33d0db0c82e36b125'
key=ast.literal_eval(re.search(rb'^KEY = (b.+)$',boot,re.M)[1].decode())
Path('public.pem').write_bytes(key)
env=json.loads(fetch('releases/v0.1.11.json'))
raw=base64.b64decode(env['payload'])
Path('sig').write_bytes(base64.b64decode(env['signature']))
subprocess.run(['/usr/bin/openssl','dgst','-sha256','-verify','public.pem','-signature','sig'],input=raw,check=True)
data=json.loads(raw)
assert data['version']=='v0.1.11' and data['schema']==2
d=Path('stage')
d.mkdir(exist_ok=True)
for name,item in data['platforms']['darwin-arm64'].items():
    assert name in ['blood-sandbox','agent','guest.pyz','manage.py','NOTICES.txt']
    f=d/name
    if f.exists() and digest(f.read_bytes())==item['sha256']: continue
    x=fetch('objects/'+item['blob']+'.gz')
    assert len(x)==item['compressed'] and digest(x)==item['blob']
    y=gzip.decompress(x)
    assert len(y)==item['bytes'] and digest(y)==item['sha256']
    f.write_bytes(y)
    print(name,item['sha256'])
(d/'blood-sandbox').chmod(0o700)
subprocess.run(['/usr/bin/codesign','--verify','--strict',d/'blood-sandbox'],check=True)
(d/'profile').write_text('base\n')
(d/'.in-use').touch()
