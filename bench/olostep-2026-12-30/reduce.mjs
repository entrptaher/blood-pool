import {connect,readInvocation} from './sdk/index.js';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
const f=JSON.parse(readFileSync(new URL('./fixture.json',import.meta.url)));
const inv=await readInvocation();
const bp=await connect(inv);
try{
 await bp.stepStart({ordinal:0,name:'reduce'});
 const p=spawnSync('/bin/sh',['-c',inv.payload.bad?f.bad:f.cmd],{encoding:'utf8'});
 if(p.status===0)await bp.stepComplete({ordinal:0,output:{answer:p.stdout}});
 else {process.stderr.write(p.stderr||'error');process.exitCode=p.status??1}
}finally{await bp.close()}
