// Same host, same owner. Each line is produced by a fresh /bin/sh process inside one BP sandbox.
import {createSandbox} from './dist/sandbox/index.js';
import {readFileSync as read,writeFileSync as write,mkdtempSync} from 'node:fs';
import {createServer} from 'node:net';
import {once} from 'node:events';
import assert from 'node:assert/strict';
const f=JSON.parse(read('fixture.json'));
const workDir=mkdtempSync(process.cwd()+'/batch-'),controlSocket=workDir+'.sock';
const server=createServer(c=>c.destroy());server.listen(controlSocket);await once(server,'listening');
const box=createSandbox({allowDegradedIsolation:true});
const caps=await box.probe();
assert.equal(caps.pid,false);
const results={single:[],ten:[]};
for(let i=0;i<30;i++){
  for(const n of (i%2?[10,1]:[1,10])){
    const args=['/bin/sh','-c','i=0; while [ "$i" -lt "$1" ]; do /bin/sh -c "$2" || exit $?; i=$((i+1)); done','runner',String(n),f.cmd];
    const t=performance.now();
    const h=await box.launch({manifest:{name:'single-trust',version:'1',command:args,trust:'untrusted',resources:{timeout_ms:15000,memory_bytes:536870912,pids:64},egress:[],destinations:{},stop:{signal:'SIGTERM',grace_ms:200}},
    invocation:{job_id:'offline',adapter:'single-trust',tenant:'fixture',attempt:1,generation:1,payload:{},steps:[],resume_step:0,control_socket:'/run/bp/control.sock'},workDir,controlSocket});
    const exit=await h.wait(),elapsed=performance.now()-t;
    assert.equal(exit.code,0);
    assert.equal(read(h.stdoutPath,'utf8'),f.output.repeat(n));
    assert.equal(read(h.stderrPath,'utf8'),'');
    results[n===1?'single':'ten'].push(elapsed);
  }
}
server.close();
write('batch.json',JSON.stringify(results,null,2));
