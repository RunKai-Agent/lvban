// The credential arrives over a local pipe, never in arguments or a plaintext file.
const {app,safeStorage}=require('electron');
const fs=require('node:fs');
const path=require('node:path');
const net=require('node:net');
const {randomUUID}=require('node:crypto');
const {DatabaseSync,backup}=require('node:sqlite');
const {Store}=require('../src/store.cjs');
app.setName('律伴监控配置');
const dir=process.env.LVBAN_CONFIG_DATA||app.commandLine.getSwitchValue('data-dir')||path.join(app.getPath('appData'),'Lvban');
// safeStorage's Windows encryption state belongs to this exact Electron profile.
app.setPath('userData',dir);
app.disableHardwareAcceleration();
let input='';
async function configure(){
  let store;
  try{
    const data=JSON.parse(input);input='';
    if(!safeStorage.isEncryptionAvailable())throw new Error('Windows 密钥保护不可用');
    fs.mkdirSync(dir,{recursive:true});
    const dbPath=path.join(dir,'lvban.sqlite');
    if(fs.existsSync(dbPath)){
      const before=new DatabaseSync(dbPath);
      try{await backup(before,path.join(dir,'升级前数据库-'+Date.now()+'.sqlite'));}finally{before.close();}
    }
    store=new Store(dir);
    if(fs.existsSync(path.join(dir,'files')))fs.writeFileSync(path.join(dir,'升级前备份-'+Date.now()+'.json'),JSON.stringify(store.backup()));
    const baseline=JSON.parse(fs.readFileSync(path.resolve(__dirname,'../qa/monitor-live/baseline.json'),'utf8'));
      for(const company of baseline.data.watch_companies){
        const existing=store.db.prepare('SELECT * FROM watch_companies WHERE name=?').get(company.name);
        if(existing)continue;
        const saved=store.monitor.save({...company,id:undefined});
        store.transaction(()=>{
        for(const table of ['watch_sources','watch_records','watch_runs']){
          const cols=store.db.prepare(`PRAGMA table_info(${table})`).all().map(c=>c.name);
          const insert=store.db.prepare(`INSERT OR REPLACE INTO ${table}(${cols.join(',')}) VALUES(${cols.map(()=>'?').join(',')})`);
          for(const row of baseline.data[table].filter(r=>r.companyId===company.id)){
            const mapped={...row,companyId:saved.id};if(table!=='watch_sources')mapped.id=randomUUID();
            insert.run(...cols.map(c=>mapped[c]??null));
          }
        }
        });
      }
    store.transaction(()=>{
      store.setSetting('monitor',{enabled:true,hour:9,aiEnabled:true,model:'deepseek-flash'});
      store.setSetting('initialRoute','monitors');
    });
    if(typeof data.key!=='string'||!data.key.trim())throw new Error('缺少监控密钥');
    fs.writeFileSync(path.join(dir,'deepseek-credential.bin'),safeStorage.encryptString(data.key.trim()));
    data.key='';
    const settings=store.setting('preferences',{closeToTray:true,login:false});
    store.setSetting('preferences',{...settings,closeToTray:true,login:true});
    store.close();store=null;
    // Results contain counts only; streams may have disappeared if the owner exited.
    try{process.stdout.write(JSON.stringify({configured:true,companies:2,encrypted:true})+'\n');}catch{}
    app.exit(0);
  }catch(e){try{process.stderr.write('监控配置失败：'+e.message+'\n');}catch{}store?.close();app.exit(1);}
}
for(const stream of [process.stdout,process.stderr])stream.on('error',()=>{});
function receive(stream){stream.setEncoding('utf8');stream.on('data',chunk=>{input+=chunk;if(input.length>100000)app.exit(1);});stream.on('error',()=>app.exit(1));stream.once('end',()=>app.whenReady().then(configure));}
const credentialPipe=app.commandLine.getSwitchValue('credential-pipe');
if(credentialPipe){if(!/^\\\\\.\\pipe\\lvban-config-[0-9a-f-]{36}$/.test(credentialPipe))app.exit(1);else app.whenReady().then(()=>receive(net.createConnection(credentialPipe)));}
else receive(process.stdin);
setTimeout(()=>app.exit(1),60000).unref();
