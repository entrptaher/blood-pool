// Extra probe: use actual egress service, kill launcher, track only the socket it owned.
import {createSandbox} from './dist/sandbox/index.js';
import {readFileSync as read,writeFileSync as write,mkdtempSync,existsSync,readdirSync,readlinkSync,statSync,unlinkSync,rmdirSync} from 'node:fs';
import {createServer} from 'node:net';
import {once} from 'node:events';
import {setTimeout as wait} from 'node:timers/promises';
import {fork} from 'node:child_process';
import assert from 'node:assert/strict';
const now=()=>performance.now();
function rss(pid){try{return +read('/proc/'+pid+'/status','utf8').match(/VmRSS:\s+(\d+)/)[1]}catch{return 0}}
function sock(){
  const ids=readdirSync('/proc/self/fd').flatMap(f=>{try{return [readlinkSync('/proc/self/fd/'+f)]}catch{return []}});
  const matches=read('/proc/net/unix','utf8').split('\n').map(l=>l.trim().split(/\s+/)).filter(arr=>ids.includes('socket:['+arr[6]+']')&&/^\/tmp\/bp-egress-[a-zA-Z0-9]+\/egress\.sock$/.test(arr[7]));
  assert.equal(matches.length,1);return matches[0][7]
}
if(process.argv[2]==='victim'){
  const f=JSON.parse(read('fixture.json')), workDir=mkdtempSync(process.cwd()+'/vk-'), controlSocket=workDir+'.sock';
  const s=createServer(c=>c.destroy());s.listen(controlSocket);await once(s,'listening');
  const h=await createSandbox({allowDegradedIsolation:true}).launch({manifest:{name:'small',version:'1',command:['/bin/sh','-c',f.cmd+'\nsleep 9'],trust:'untrusted',resources:{timeout_ms:15000,memory_bytes:536870912,pids:64},egress:[],destinations:{},stop:{signal:'SIGTERM',grace_ms:200}},
    invocation:{job_id:'offline',adapter:'small',tenant:'fixture',attempt:1,generation:1,payload:{},steps:[],resume_step:0,control_socket:'/run/bp/control.sock'},workDir,controlSocket});
  await wait(250);assert.equal(read(h.stdoutPath,'utf8'),f.output);
  const cg=h.cgroupPath, pids=[...new Set([process.pid,h.pid,...read(cg+'/cgroup.procs','utf8').trim().split(/\s+/).map(Number)])];
  const socket=sock();
  process.send({cg,socket,ino:statSync(socket).ino,pids,rss:pids.map(rss)});
  await h.wait();s.close()
}else{
  const data=[];
  for(let i=0;i<3;i++){
    const c=fork('death.mjs',['victim']);
    const [{cg,socket,ino,pids,rss}]=await once(c,'message');
    const closed=once(c,'exit');const t=now(); c.kill('SIGKILL');await closed;
    function alive(){try{return read(cg+'/cgroup.procs','utf8').trim()}catch{return ''}}
    while((alive()||pids.some(rssProbe))&&now()-t<5000)await wait(10)
    function rssProbe(pid){try{return /VmRSS:/.test(read('/proc/'+pid+'/status','utf8'))}catch{return false}}
    const goneMs=now()-t;
    await wait(200);
    const left=existsSync(socket);
    const states=pids.map(pid=>{try{return read('/proc/'+pid+'/status','utf8').match(/State:\s+([A-Z])/)[1]}catch{return '-'}});
    data.push({rssKiB:rss,combinedKiB:rss.reduce((s,x)=>s+x),goneMs,states,scopeEmpty:!alive(),socketLeft:left});
    if(left&&statSync(socket).isSocket()&&statSync(socket).ino===ino){unlinkSync(socket);rmdirSync(socket.slice(0,socket.lastIndexOf('/')))}
    write('death.json',JSON.stringify(data,null,2))
  }
  console.log(JSON.stringify(data))
}
