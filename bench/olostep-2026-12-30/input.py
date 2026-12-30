import json,hashlib
nums=[((i*137+43)%1009) for i in range(512)]
script="""n=0; total=0; high=0; above=0
for v in "$@"; do
case "$v" in ''|*[!0-9]*) echo invalid >&2; exit 23;; esac
n=$((n+1)); total=$((total+v))
if [ "$v" -gt "$high" ]; then high=$v; fi
if [ "$v" -ge 750 ]; then above=$((above+1)); fi
done
printf '%d %d %d %d\\n' "$n" "$total" "$high" "$above" """
# Embed the same numeric literals on both hosts to fit Olostep's argv limit.
cmd='set -- '+' '.join(map(str,nums))+'\n'+script
data=dict(n=30,cmd=cmd,bad=cmd.replace('43 180 ','43 invalid ',1),output=f'{len(nums)} {sum(nums)} {max(nums)} {sum(n>=750 for n in nums)}\n')
assert data['cmd']!=data['bad']
raw=json.dumps(data,sort_keys=True).encode()
open('fixture.json','wb').write(raw)
print(hashlib.sha256(raw).hexdigest(),data['output'])
