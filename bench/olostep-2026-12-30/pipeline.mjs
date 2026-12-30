import {createPool} from './dist/db/pool.js';
import {migrate} from './dist/db/migrate.js';
import {createRuntime} from './dist/index.js';
import {mkdirSync,readFileSync,writeFileSync,copyFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import assert from 'node:assert/strict';
const url=new URL(process.env.DATABASE_URL);
assert.match(url.pathname,/^\/bp_olo_[a-z0-9]+$/);
const pool=createPool(url.href),f=JSON.parse(readFileSync('fixture.json'));
const adaptersDir=resolve('offline-adapters'),workRoot=resolve('runs'),dir=adaptersDir+'/reduce';
mkdirSync(workRoot);mkdirSync(dir+'/sdk',{recursive:true});
for(const file of ['index.js','client.js','egress.js'])copyFileSync('dist/sdk/'+file,dir+'/sdk/'+file);
writeFileSync(dir+'/package.json','{"type":"module"}');
copyFileSync('fixture.json',dir+'/fixture.json');
copyFileSync('reduce.mjs',dir+'/reduce.mjs');
writeFileSync(dir+'/manifest.json',JSON.stringify({name:'reduce',version:'1',command:['node',dir+'/reduce.mjs'],trust:'untrusted',resources:{timeout_ms:15000,memory_bytes:536870912,pids:64},egress:[],destinations:{},stop:{signal:'SIGTERM',grace_ms:200}}));
const rt=createRuntime({pool,adaptersDir,workRoot,concurrency:1,allowDegradedIsolation:true});
const results={pg:(await pool.query('SHOW server_version')).rows[0].server_version,ms:[]};
assert.equal((await pool.query("select to_regclass('bp_jobs')")).rows[0].to_regclass,null);
await migrate(pool);
const now=()=>performance.now();
try{
  let t=now(); await rt.start();results.startMs=now()-t;
  for (let i=0;i<=f.n;i++){
    const bad=i===f.n; t=now();
    const r=await rt.store.submit({adapter:'reduce',payload:{bad},max_attempts:1,submission_key:'case-'+i});
    assert.equal(r.status,'created');
    for(;;){
      const row=await rt.store.getJob(r.job.job_id);
      if(row.state==='completed'||row.state==='failed'){
        const ms=now()-t;
        if(!bad){assert.equal(row.state,'completed',row.terminal_reason);assert.equal(row.result.answer,f.output);results.ms.push(ms)}
        else {assert.equal(row.state,'failed');results.bad=row.terminal_reason}
        break
      }
      assert.ok(now()-t<10000,'job stalled');await sleep(5)
    }
  }
  results.validated=f.output;
  results.events=(await pool.query('select kind,count(*) as n from bp_events group by kind order by kind')).rows;
  results.checkpoints=(await pool.query("select count(*) as n from bp_steps where state='completed'")).rows[0].n;
  assert.equal(+results.checkpoints,f.n);
  writeFileSync('pipeline.json',JSON.stringify(results,null,2))
}finally{await rt.stop()}
