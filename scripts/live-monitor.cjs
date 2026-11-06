const fs=require('node:fs');
const path=require('node:path');
const {Store}=require('../src/store.cjs');
const {MonitorEngine,fetchRecordBody}=require('../src/monitor.cjs');
async function main(){
  const dir=path.resolve(__dirname,'../qa/monitor-live');fs.mkdirSync(dir,{recursive:true});
  const store=new Store(dir);let nativeCount=0;
  try{
    const names=['天邦食品股份有限公司','苏州国发湖滨房地产投资有限公司'];
    for(const name of names)store.monitor.save({name,notes:'由公开记录选取的试跑公司，可在界面移除或替换。'});
    const engine=new MonitorEngine(store,{notify:()=>nativeCount++});
    const first=await engine.run();const second=await engine.run();
    for(const c of store.monitor.snapshot().companies){const r=store.monitor.snapshot().records.find(r=>r.companyId===c.id&&r.category==='招募投资人公告');if(r){const full=store.monitor.record(r.id),body=await fetchRecordBody(full);store.db.prepare('UPDATE watch_records SET body=? WHERE id=?').run(body,r.id);}}
    const report={checkedAt:new Date().toISOString(),companies:store.monitor.snapshot().companies.map(c=>({name:c.name,records:store.monitor.snapshot().records.filter(r=>r.companyId===c.id).length})),first,second,nativeCount,records:store.monitor.snapshot().records};
    fs.writeFileSync(path.join(dir,'report.json'),JSON.stringify(report,null,2));fs.writeFileSync(path.join(dir,'baseline.json'),JSON.stringify(store.backup()));
    console.log(JSON.stringify({companies:report.companies,first:first.map(r=>({source:r.sourceId,status:r.status,matched:r.matched,total:r.total})),secondNew:second.reduce((n,r)=>n+r.newCount,0),nativeCount}));
  }finally{store.close();}
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
