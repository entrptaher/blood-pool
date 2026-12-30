import {createSandbox} from './dist/sandbox/index.js';
import {readFileSync as read,writeFileSync as write,mkdtempSync,existsSync} from 'node:fs';
import {createServer} from 'node:net';
import {once} from 'node:events';
import {setTimeout as wait} from 'node:timers/promises';
import {fork} from 'node:child_process';
import assert from 'node:assert/strict';
const f=JSON.parse(read('fixture.json')),now=()=>performance.now();
const workDir=mkdtempSync(process.cwd()+'/try-'),controlSocket=workDir+'.sock';
const server=createServer(c=>c.destroy());server.listen(controlSocket);await once(server,'listening');
const sb=()=>createSandbox({allowDegradedIsolation:true});
function launch(box,cmd,dead=false){
  return box.launch({manifest:{name:'small',version:'1',command:['/bin/sh','-c',cmd],trust:'untrusted',
    resources:{timeout_ms:15000,memory_bytes:536870912,pids:64},egress:[],destinations:{},stop:{signal:'SIGTERM',grace_ms:200}},
    invocation:{job_id:'offline',adapter:'small',tenant:'fixture',attempt:1,generation:1,payload:{},steps:[],resume_step:0,control_socket:'/run/bp/control.sock'},
    workDir,controlSocket,...(dead?{egressSocket:controlSocket}:{})});
}
const number=file=>{try{return Number(read(file,'utf8').trim())}catch{return 0}};
function mem(cg){
  const pids=[...new Set([process.pid,...read(cg+'/cgroup.procs','utf8').trim().split(/\s+/).map(Number)])];
  const rss=pids.map(p=>{try{return +read('/proc/'+p+'/status','utf8').match(/VmRSS:\s+(\d+)/)[1]}catch{return 0}});
  return {rssKiB:rss.reduce((a,b)=>a+b,0),controllerKiB:rss[0],scopePeakBytes:number(cg+'/memory.peak'),pidCount:pids.length}
}
async function gone(cg,t){
  while(now()-t<5000 && existsSync(cg+'/cgroup.procs') && read(cg+'/cgroup.procs','utf8').trim())await wait(10);
  assert.ok(now()-t<5000);return now()-t
}
const warm=sb();
if(process.argv[2]==='victim'){
  const h=await launch(warm,f.cmd+'\nsleep 9',true);await wait(250);
  assert.equal(read(h.stdoutPath,'utf8'),f.output);
  process.send({cg:h.cgroupPath,mem:mem(h.cgroupPath)});await h.wait();server.close()
}else{
  const r={node:process.version,coldMs:[],warmMs:[],probes:[],lifecycle:[]};
  const t=now();r.caps=await warm.probe();r.initialProbeMs=now()-t;
  for(let b=0;b<3;b++){
    for(const mode of b%2===0?['cold','warm']:['warm','cold']){
      for(let i=0;i<f.n/3;i++){
        const t=now(),box=mode==='warm'?warm:sb();
        if(mode==='cold'){const c=await box.probe(); r.probes.push(now()-t);assert.equal(c.pid,r.caps.pid)}
        const h=await launch(box,f.cmd),exit=await h.wait(),ms=now()-t;
        assert.equal(exit.code,0);assert.equal(read(h.stdoutPath,'utf8'),f.output);assert.equal(read(h.stderrPath,'utf8'),'');
        r[mode+'Ms'].push(ms)
      }
      const h=await launch(mode==='warm'?warm:sb(),f.bad),exit=await h.wait();
      assert.equal(exit.code,23);assert.equal(read(h.stderrPath,'utf8'),'invalid\n');assert.equal(read(h.stdoutPath,'utf8'),'');r[mode+'BadExit']=exit.code
    }
  }
  r.validated=f.output;write('linux.json',JSON.stringify(r,null,2));
  for(let i=0;i<3;i++){
    for(const type of ['memory','cancel','death']){
      let cg,t,peak,exit;
      if(type==='death'){
        const child=fork('linux.mjs',['victim']);
        const [m]=await once(child,'message');cg=m.cg;peak=m.mem;
        const stopped=once(child,'exit');t=now();child.kill('SIGKILL');exit=await stopped
      }else{
        const h=await launch(warm,f.cmd+'\nsleep '+(type==='memory'?'1':'9'));cg=h.cgroupPath;await wait(250);
        assert.equal(read(h.stdoutPath,'utf8'),f.output);peak=mem(cg);
        if(type==='memory')for(let j=0;j<12;j++){await wait(40);const v=mem(cg);if(v.rssKiB>=peak.rssKiB)peak=v}
        t=now();if(type==='cancel')h.kill('SIGTERM');exit=await h.wait();
        if(type==='memory')assert.equal(exit.code,0)
      }
      const goneMs=await gone(cg,t);r.lifecycle.push({type,peak,exit,goneMs});write('linux.json',JSON.stringify(r,null,2))
    }
  }
  server.close()
}
