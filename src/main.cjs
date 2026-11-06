const {app,BrowserWindow,ipcMain,dialog,Tray,Menu,Notification,nativeImage,safeStorage,shell,powerMonitor}=require('electron');
const fs=require('node:fs');
const path=require('node:path');
const {fileURLToPath}=require('node:url');
const {Store}=require('./store.cjs');
const {dueReminders,calendar}=require('./reminders.cjs');
const {chat,validateEndpoint}=require('./agent.cjs');
const {extractDocument}=require('./documents.cjs');
const {MonitorEngine,safeSourceURL,fetchRecordBody,analyze,nextDaily}=require('./monitor.cjs');
const {normalizeWebsite,customWebsite,expandURL,publicURL}=require('./websites.cjs');
const {listenBridge}=require('./mcp-bridge.cjs');
const {createHandler}=require('./mcp-tools.cjs');
const {appearance,deepSeekConfig}=require('./preferences.cjs');
const {parseSMS,importSMS}=require('./sms.cjs');
const {BRANCHES,locationLines}=require('./branches.cjs');
app.setName('律伴');
app.setAppUserModelId('cn.lvban.desktop');
app.setPath('userData',process.env.LVBAN_TEST_DATA||path.join(app.getPath('appData'),'Lvban'));
let win,tray,store,timer,monitorTimer,monitorEngine,mcpBridge,quitting=false,chatBusy=false,monitorAiBusy=false;
const notifications=new Set();
const notificationReminders=new Map();
const uiFile=path.join(__dirname,'ui','index.html');
const keyPath=()=>path.join(app.getPath('userData'),'credential.bin');
const monitorKeyPath=()=>path.join(app.getPath('userData'),'deepseek-credential.bin');
function monitorKey(){if(!fs.existsSync(monitorKeyPath()))return '';if(!safeStorage.isEncryptionAvailable())throw new Error('系统密钥保护不可用');return safeStorage.decryptString(fs.readFileSync(monitorKeyPath()));}
function getKey() {
  if(!fs.existsSync(keyPath()))return '';
  if(!safeStorage.isEncryptionAvailable())throw new Error('系统密钥保护不可用，请检查当前系统用户会话');
  return safeStorage.decryptString(fs.readFileSync(keyPath()));
}
function showWindow(){if(win&&!win.isDestroyed()){win.show();win.focus();}}
function refresh(){if(win&&!win.isDestroyed())win.webContents.send('lvban:changed');}
function createWindow() {
  win=new BrowserWindow({width:1360,height:900,minWidth:1000,minHeight:700,backgroundColor:'#f7f8fa',title:'律伴 · 律师工作台',icon:path.join(__dirname,'ui','icon.png'),autoHideMenuBar:true,show:false,webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
  win.loadFile(uiFile);
  win.webContents.on('did-finish-load',()=>win.webContents.setZoomFactor(appearance(store.setting('preferences',{})).fontSize/14));
  win.once('ready-to-show',()=>{if(!process.argv.includes('--background'))win.show();});
  win.on('close',e=>{if(!quitting && store.setting('preferences',{closeToTray:true}).closeToTray && tray){e.preventDefault();win.hide();}});
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  win.webContents.on('will-navigate',(e,url)=>{if(url!==win.webContents.getURL())e.preventDefault();});
  win.webContents.session.setPermissionRequestHandler((_wc,_permission,callback)=>callback(false));
}
function sendNotification(title,body,onClick=showWindow,reminderId=null) {
  if(!Notification.isSupported())return false;
  const n=new Notification({title,body,icon:path.join(__dirname,'ui','icon.png'),timeoutType:'never'});
  notifications.add(n);
  if(reminderId)notificationReminders.set(n,reminderId);
  n.on('click',onClick);
  n.on('close',()=>{notifications.delete(n);notificationReminders.delete(n);});
  n.on('failed',()=>{notifications.delete(n);notificationReminders.delete(n);if(win&&!win.isDestroyed())win.webContents.send('lvban:notice','系统通知未能显示，请检查系统通知设置；提醒仍保留在工作台中。');});
  n.show();return true;
}
function dismissReminderNotifications(id){for(const [notice,reminderId] of notificationReminders)if(reminderId===id){notice.close();notifications.delete(notice);notificationReminders.delete(notice);}}
function openReminder(id){showWindow();if(win&&!win.isDestroyed())win.webContents.send('lvban:reminder',id);}
function tick(now=Date.now()) {
  const queue=dueReminders(store.snapshot().reminders,now).slice(0,5);
  for(const {reminder:r,phase} of queue){
    const record=store.recordNotification(r,phase,new Date(now));
    if(!record)continue;
    const prefs=store.setting('preferences',{});
    sendNotification(prefs.privateNotifications?'律伴 · 待办提醒':record.message,prefs.privateNotifications?'你有一条工作提醒，点击选择再次提醒时间或标记完成。':`${new Date(r.dueAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})}（北京时间）\n点击选择多久后再次提醒，或标记已完成。`,()=>openReminder(r.id),r.id);
  }
  if(queue.length)refresh();
  return queue.length;
}
function deleteCase(id) {
  store.assertCase(id);
  const docs=store.snapshot().documents.filter(d=>d.caseId===id);
  store.transaction(()=>{
    store.db.prepare('DELETE FROM notifications WHERE reminderId IN (SELECT id FROM reminders WHERE caseId=?)').run(id);
    for(const t of ['events','reminders','documents','messages'])store.db.prepare(`DELETE FROM ${t} WHERE caseId=?`).run(id);
    store.db.prepare('DELETE FROM cases WHERE id=?').run(id);
    store.audit('删除案件',id);
  });
  for(const d of docs)fs.rmSync(path.join(store.dir,'files',store.document(d.id)?.filename||d.id+d.ext),{force:true});
}
const operations={
  pickCaseFileLocation:async d=>{const c=store.getCase(d.id);if(!c||!Object.hasOwn(BRANCHES,d.branch))throw new Error('请选择有效案件事项');const pick=await dialog.showOpenDialog(win,{title:'记录本事项的文件位置',properties:d.folder?['openDirectory']:['openFile','multiSelections']});if(pick.canceled)return false;const section=c.details.sections[d.branch];store.saveCase({id:c.id,details:{sections:{[d.branch]:{fileLocations:[...new Set([...locationLines(section.fileLocations),...pick.filePaths])].join('\n')}}}});refresh();return true;},
  openCaseFileLocation:async d=>{const c=store.getCase(d.id);if(!c||!Object.hasOwn(BRANCHES,d.branch))throw new Error('请选择有效案件事项');const section=c.details.sections[d.branch],filename=d.source?section.sourcePath:locationLines(section.fileLocations)[d.index];if(!filename||!path.isAbsolute(filename))throw new Error('请填写文件或文件夹的完整路径');let stat;try{stat=await fs.promises.stat(filename);}catch{throw new Error('该位置不存在或无法访问，请核对路径或连接相应磁盘');}if(stat.isDirectory()){const error=await shell.openPath(filename);if(error)throw new Error(error);}else shell.showItemInFolder(filename);return true;},
  snapshot:()=>{const s=store.snapshot();return {...s,initialRoute:store.setting('initialRoute','overview'),ai:{...s.ai,hasKey:fs.existsSync(keyPath()),online:store.setting('ai_online',null),models:store.setting('deepseek_models',[])},monitor:{...s.monitor,busy:!!monitorEngine?.busy,progress:monitorEngine?.progress,aiBusy:monitorAiBusy,hasKey:fs.existsSync(monitorKeyPath())},dataPath:store.dir,version:app.getVersion()};},
  previewSMS:d=>parseSMS(d.text),
  importSMS:d=>{const result=importSMS(store,d);refresh();return result;},
  readSMSDocument:async()=>{const selected=await dialog.showOpenDialog(win,{title:'读取法院短信文档',properties:['openFile'],filters:[{name:'Word文档',extensions:['docx']}]});if(selected.canceled)return null;const parsed=await extractDocument(selected.filePaths[0]);return {name:parsed.name,text:parsed.pages.map(p=>p.text).join('\n').slice(0,50000)};},
  switchAIMode:d=>{
    if(chatBusy)throw new Error('请等待当前回答完成再切换模式');
    const current=store.snapshot().ai;
    if(d.mode==='off'){if(current.provider!=='off')store.setSetting('ai_online',current);store.setSetting('ai',{...current,provider:'off'});}
    else if(d.mode==='online'){const config=current.provider!=='off'?current:store.setting('ai_online',null);if(!config)throw new Error('请先在设置中配置 DeepSeek 或其他在线模型');validateEndpoint(config);if(config.provider==='deepseek'&&!fs.existsSync(keyPath()))throw new Error('请先配置 DeepSeek 密钥');store.setSetting('ai',config);}
    else throw new Error('请选择在线或离线模式');refresh();return store.snapshot().ai;
  },
  configureDeepSeek:async d=>{
    if(chatBusy)throw new Error('请等待当前回答完成再配置');
    let key=d.key?.trim()||monitorKey()||getKey();if(!key)throw new Error('请填写 DeepSeek API密钥');if(!safeStorage.isEncryptionAvailable())throw new Error('系统密钥保护不可用');
    const response=await fetch('https://api.deepseek.com/models',{headers:{Authorization:'Bearer '+key},signal:AbortSignal.timeout(20000),redirect:'error'});if(!response.ok)throw new Error('DeepSeek模型查询失败（HTTP '+response.status+'）');
    const data=await response.json(),models=(data.data||[]).filter(m=>typeof m.id==='string').map(m=>({id:m.id,name:m.name||m.id}));if(!models.length)throw new Error('DeepSeek未返回可用模型');
    const model=d.model&&models.some(m=>m.id===d.model)?d.model:models.find(m=>m.id==='deepseek-flash')?.id||models[0].id;
    fs.writeFileSync(keyPath(),safeStorage.encryptString(key));store.setSetting('deepseek_models',models);const config=deepSeekConfig(model);store.setSetting('ai',config);store.setSetting('ai_online',config);refresh();return {model,models};
  },
  saveWatchCompany:d=>{if(monitorEngine.busy)throw new Error('请停止本轮检查后再编辑公司');const c=store.monitor.save(d);refresh();return c;},
  bulkWatchCompanies:d=>{
    if(monitorEngine.busy)throw new Error('请停止本轮检查后再批量添加');
    const lines=String(d.text||'').split(/\r?\n/).map(s=>s.trim()).filter(Boolean);if(!lines.length||lines.length>100)throw new Error('一次可粘贴1至100家公司，每行一家');
    const results=[];
    for(const [i,line] of lines.entries()){const [name,creditCode='',aliases='']=line.split('|').map(s=>s.trim());const exists=store.db.prepare('SELECT id FROM watch_companies WHERE name=?').get(name);if(exists){results.push({line:i+1,name,status:'已有公司，已跳过'});continue;}try{const c=store.monitor.save({name,creditCode,aliases});results.push({line:i+1,name:c.name,status:'已添加'});}catch(e){results.push({line:i+1,name,error:e.message});}}
    refresh();return results;
  },
  saveWatchWebsite:d=>{if(monitorEngine.busy)throw new Error('请停止本轮检查后再编辑网站');const s=store.monitor.websites.save(d);refresh();return s;},
  deleteWatchWebsite:async d=>{
    const s=store.monitor.websites.get(d.id);if(s.builtin)throw new Error('内置网站可在编辑中暂停');
    const confirm=await dialog.showMessageBox(win,{type:'question',message:`移除网站“${s.name}”？`,detail:'该网站将停止检查，已采集的历史记录保留。',buttons:['取消','移除网站'],defaultId:0,cancelId:0});
    if(confirm.response!==1)return false;if(monitorEngine.busy)throw new Error('请停止本轮检查后再移除网站');store.monitor.websites.remove(s.id);refresh();return true;
  },
  testWatchWebsite:async d=>{
    const prior=d.id?store.monitor.websites.get(d.id):null,site=normalizeWebsite(d,prior);
    const company={name:String(d.testCompany||'').trim(),creditCode:String(d.testCreditCode||''),aliases:[]};if(company.name.length<2)throw new Error('请先填写用于测试的公司名称');
    if(!site.automatic)return {manual:true,url:expandURL(site.config.queryUrl||site.url,company),records:[],message:'已识别为人工查询入口，不自动抓取。'};
    const data=site.builtin?await monitorEngine.adapters[site.id](company):await customWebsite(company,site);
    return {...data,url:expandURL(site.config.queryUrl||site.url,company),records:data.records.slice(0,5),message:data.message||`读取 ${data.scanned} 条，匹配 ${data.records.length} 条；仅预览，未保存。`};
  },
  deleteWatchCompany:async d=>{
    const c=store.monitor.company(d.id);
    const choice=await dialog.showMessageBox(win,{type:'question',message:`移除关注公司“${c.name}”？`,detail:'该公司的监控记录和检查历史将删除。',buttons:['取消','移除'],defaultId:0,cancelId:0});
    if(choice.response!==1)return false;if(monitorEngine.busy||monitorAiBusy)throw new Error('请等检查或摘要生成完成再移除公司');store.monitor.remove(d.id);refresh();return true;
  },
  runMonitors:d=>monitorEngine.run({companyId:d.companyId}),
  cancelMonitors:()=>{monitorEngine.cancel();return true;},
  watchRecord:async d=>{const r=store.monitor.record(d.id);store.monitor.read(d.id);refresh();return {...r,company:r.matchedName||store.monitor.company(r.companyId).name};},
  readWatchRecords:()=>{store.monitor.read();refresh();return true;},
  openWatchSource:async d=>{
    let url;
    if(d.recordId){const r=store.monitor.record(d.recordId);url=publicURL(r.url);if(new URL(url).origin!==r.sourceOrigin)throw new Error('记录来源不一致');}
    else if(d.sourceId){const s=store.monitor.websites.get(d.sourceId);url=safeSourceURL(d.url||s.url,s);}
    else url=safeSourceURL(d.url);
    await shell.openExternal(url);return true;
  },
  analyzeWatchRecord:async d=>{
    if(monitorAiBusy)throw new Error('已有一个公开记录摘要正在生成');
    const config=store.monitor.snapshot().settings;if(!config.aiEnabled)throw new Error('请在诉讼监控设置中启用 DeepSeek 摘要');
    const r=store.monitor.record(d.id);if(r.analysis&&!d.force)return r;
    monitorAiBusy=true;refresh();
    try{
      let body=r.body||await fetchRecordBody(r);
      if(!body?.trim())throw new Error('原文暂无可用文本，请到官网核验');
      const company=store.monitor.company(r.companyId);
      const result=await analyze({...r,body,sourceName:store.monitor.websites.get(r.sourceId).name},{...company,name:r.matchedName||company.name},monitorKey(),{model:config.model});
      const text=`${result.text}\n\n基于公开原文整理 · ${result.model} · ${new Date().toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})}。请核对原文，未自动创建任何期限提醒。`;
      if(quitting)throw new Error('程序正在退出');
      const saved=store.db.prepare('UPDATE watch_records SET body=?,analysis=?,analyzedAt=? WHERE id=? AND fingerprint=?').run(body,text,new Date().toISOString(),r.id,r.fingerprint);
      if(!saved.changes)throw new Error('生成期间公开记录已更新，请重新查看并生成摘要');
      return store.monitor.record(r.id);
    }finally{monitorAiBusy=false;refresh();}
  },
  saveMonitorSettings:d=>{
    if(monitorEngine.busy)throw new Error('请等本轮检查完成再修改计划');
    const prior=store.monitor.snapshot().settings;
    const hour=Number(d.hour??prior.hour);if(!Number.isInteger(hour)||hour<0||hour>23)throw new Error('每日检查时间应为0至23点');
    if(d.key?.trim()){if(!safeStorage.isEncryptionAvailable())throw new Error('系统密钥保护不可用，无法保存');fs.writeFileSync(monitorKeyPath(),safeStorage.encryptString(d.key.trim()));}
    if(d.clearKey)fs.rmSync(monitorKeyPath(),{force:true});
    const model=String(d.model||prior.model||'deepseek-flash').trim().slice(0,100);if(!model)throw new Error('请填写 DeepSeek 模型名称');
    store.setSetting('monitor',{enabled:!!d.enabled,hour,aiEnabled:!!d.aiEnabled,model});
    if(hour!==prior.hour)store.db.prepare('UPDATE watch_sources SET nextAt=? WHERE nextAt IS NOT NULL').run(nextDaily(Date.now(),hour));
    refresh();return true;
  },
  saveCase:d=>{const before=store.snapshot().reminders.filter(r=>r.caseId===d.id),r=store.saveCase(d);const after=new Map(store.snapshot().reminders.map(r=>[r.id,r]));for(const old of before){const current=after.get(old.id);if(!current||current.status!=='pending'||current.dueAt!==old.dueAt||current.leadMinutes!==old.leadMinutes)dismissReminderNotifications(old.id);}refresh();tick();return r;},
  saveEvent:d=>{const r=store.saveEvent(d);refresh();return r;},
  saveReminder:d=>{const r=store.saveReminder(d);refresh();tick();return r;},
  reminderState:d=>{const r=store.reminderState(d.id,d.action,{minutes:d.minutes,until:d.until});dismissReminderNotifications(d.id);refresh();return r;},
  deleteEvent:async d=>{
    const choice=await dialog.showMessageBox(win,{type:'question',message:'删除这条事件记录？',detail:'该操作无法撤销。',buttons:['取消','删除'],defaultId:0,cancelId:0});
    if(choice.response!==1)return false;store.deleteEvent(d.id);refresh();return true;
  },
  deleteCase:async d=>{
    const c=store.getCase(d.id);if(!c)throw new Error('案件不存在');
    const choice=await dialog.showMessageBox(win,{type:'warning',message:`删除案件“${c.title}”？`,detail:'案件的事件、提醒、材料和对话都会删除。建议先导出备份。',buttons:['取消','删除案件及全部记录'],defaultId:0,cancelId:0});
    if(choice.response!==1)return false;deleteCase(d.id);refresh();return true;
  },
  importDocuments:async d=>{
    store.assertCase(d.caseId);
    const pick=await dialog.showOpenDialog(win,{title:'选择案件材料',properties:['openFile','multiSelections'],filters:[{name:'案件材料',extensions:['txt','md','docx','pdf']}]});
    if(pick.canceled)return [];
    const results=[];
    for(const filename of pick.filePaths){
      try{const p=await extractDocument(filename);const r=store.addDocument({...p,caseId:d.caseId},p.bytes,p.pages);results.push({name:p.name,...r});}
      catch(e){results.push({name:path.basename(filename),error:e.message});}
    }
    refresh();return results;
  },
  document:d=>{
    const r=store.document(d.id);if(!r)throw new Error('材料不存在');
    return {name:r.name,chunks:store.documentChunks(d.id)};
  },
  openDocument:async d=>{const r=store.document(d.id);if(!r)throw new Error('材料不存在');const error=await shell.openPath(path.join(store.dir,'files',r.filename));if(error)throw new Error(error);return true;},
  deleteDocument:async d=>{
    const choice=await dialog.showMessageBox(win,{type:'question',message:'删除这份材料及其检索文本？',buttons:['取消','删除'],defaultId:0,cancelId:0});
    if(choice.response!==1)return false;store.deleteDocument(d.id);refresh();return true;
  },
  search:d=>store.retrieve(String(d.query||''),d.caseId,20),
  messages:d=>store.messages(d.caseId),
  chat:async d=>{
    if(chatBusy)throw new Error('已有一个 AI 请求在处理中，请稍候');
    chatBusy=true;try{const r=await chat(store,d,getKey());refresh();return r;}finally{chatBusy=false;}
  },
  clearMessages:async d=>{
    const choice=await dialog.showMessageBox(win,{type:'question',message:'清空当前范围的对话？',buttons:['取消','清空'],defaultId:0,cancelId:0});
    if(choice.response!==1)return false;store.clearMessages(d.caseId);refresh();return true;
  },
  applyProposal:d=>{
    const m=store.db.prepare('SELECT * FROM messages WHERE id=?').get(d.messageId);
    if(!m)throw new Error('草稿已不存在');
    const meta=JSON.parse(m.meta);const a=meta.actions?.find(x=>x.proposalId===d.proposalId);
    if(!a||a.applied)throw new Error('草稿已保存或不存在');
    if(m.caseId!== (d.data.caseId||null))throw new Error('草稿需保存到原关联案件');
    if(d.data.id)throw new Error('草稿只能新增记录');
    const r=store.transaction(()=>{
      const value=a.type==='event'?store.saveEvent(d.data):a.type==='reminder'?store.saveReminder(d.data):null;
      if(!value)throw new Error('不支持的草稿类型');
      a.applied=true;a.entityId=value.id;
      store.db.prepare('UPDATE messages SET meta=? WHERE id=?').run(JSON.stringify(meta),m.id);return value;
    });refresh();tick();return r;
  },
  saveSettings:d=>{
    if(d.ai){
      const provider=['off','ollama','compatible','deepseek'].includes(d.ai.provider)?d.ai.provider:'off';
      const config={provider,model:String(d.ai.model||'').trim().slice(0,200),baseUrl:String(d.ai.baseUrl||'').trim().replace(/\/$/,''),cloudConsent:!!d.ai.cloudConsent};
      if(provider==='deepseek')config.baseUrl='https://api.deepseek.com/v1';
      if(provider!=='off'){if(!config.model)throw new Error('请填写模型名称');validateEndpoint(config);}
      if(d.key?.trim()){
        if(!safeStorage.isEncryptionAvailable())throw new Error('系统密钥保护不可用，无法安全保存 API Key');
        fs.writeFileSync(keyPath(),safeStorage.encryptString(d.key.trim()));
      }else if(d.clearKey)fs.rmSync(keyPath(),{force:true});
      store.setSetting('ai',config);if(provider!=='off')store.setSetting('ai_online',config);
    }
    if(d.preferences){
      const p={...store.setting('preferences',{}),closeToTray:!!d.preferences.closeToTray,login:!!d.preferences.login,privateNotifications:!!d.preferences.privateNotifications};
      if(p.login&&!app.isPackaged)throw new Error('登录启动需要使用打包后的桌面应用');
      app.setLoginItemSettings(process.platform==='darwin'?{openAtLogin:p.login,openAsHidden:true}:{openAtLogin:p.login,path:process.execPath,args:['--background']});
      store.setSetting('preferences',p);
    }
    if(d.appearance){const p={...store.setting('preferences',{closeToTray:true,login:false}),...appearance(d.appearance)};store.setSetting('preferences',p);win.webContents.setZoomFactor(p.fontSize/14);}
    refresh();return true;
  },
  testModel:async d=>{
    const {requestModel}=require('./agent.cjs');
    const c=store.snapshot().ai;if(c.provider==='off')throw new Error('请先选择模型提供方式并保存设置');
    await requestModel(c,getKey(),[{role:'user',content:'仅回复 JSON：{"answer":"连接成功"}'}],{signal:AbortSignal.timeout(20000)});return '连接成功';
  },
  testNotification:()=>{sendNotification('律伴 · 测试提醒','这是一条测试通知。请同时确认系统已允许律伴发送通知。');return '已发出测试通知，请确认系统通知是否显示。';},
  readNotifications:()=>{store.readNotifications();refresh();return true;},
  exportCalendar:async()=>{
    const pick=await dialog.showSaveDialog(win,{defaultPath:'律伴待办.ics',filters:[{name:'日历文件',extensions:['ics']}]});
    if(pick.canceled)return false;fs.writeFileSync(pick.filePath,calendar(store.snapshot().reminders));return pick.filePath;
  },
  exportBackup:async()=>{
    const pick=await dialog.showSaveDialog(win,{defaultPath:`律伴备份-${new Date().toISOString().slice(0,10)}.json`,filters:[{name:'律伴备份',extensions:['json']}]});
    if(pick.canceled)return false;fs.writeFileSync(pick.filePath,JSON.stringify(store.backup()));return pick.filePath;
  },
  restoreBackup:async()=>{
    const pick=await dialog.showOpenDialog(win,{properties:['openFile'],filters:[{name:'律伴备份',extensions:['json']}]});if(pick.canceled)return false;
    if(fs.statSync(pick.filePaths[0]).size>300*1024*1024)throw new Error('备份超过 300 MB，请检查文件');
    const data=JSON.parse(fs.readFileSync(pick.filePaths[0],'utf8'));
    const confirm=await dialog.showMessageBox(win,{type:'warning',message:'用备份替换当前全部案件数据？',detail:'程序会先在数据目录创建恢复前备份。AI 密钥及设置不会从备份导入。',buttons:['取消','备份当前数据并恢复'],defaultId:0,cancelId:0});
    if(confirm.response!==1)return false;
    if(monitorEngine.busy||monitorAiBusy||chatBusy)throw new Error('请等检查或 AI 请求完成后再恢复备份');
    fs.writeFileSync(path.join(store.dir,`恢复前备份-${Date.now()}.json`),JSON.stringify(store.backup()));store.restore(data);refresh();tick();return true;
  },
  openDataFolder:async()=>{const error=await shell.openPath(store.dir);if(error)throw new Error(error);return true;},
  openExternal:async d=>{
    const allowed=['https://github.com/haal-lab/Lawyer-Assistant','https://github.com/ollama/ollama','https://github.com/electron/electron','https://github.com/mehmet-kozan/pdf-parse','https://github.com/mwilliamson/mammoth.js','https://ollama.com/download/windows','https://flk.npc.gov.cn/'];
    if(!allowed.includes(d.url))throw new Error('该链接不在允许的来源列表');await shell.openExternal(d.url);return true;
  },
  createDemo:()=>{
    const existing=store.setting('demoId');if(existing&&store.getCase(existing))return existing;
    const c=store.saveCase({title:'示例 · 建设工程合同争议',client:'示例客户 · 华远建设',kind:'民商事',stage:'证据准备',opponent:'示例相对方',court:'待确认',notes:'这是虚构的演示案件，非真实法律材料。可在案件详情中删除。'});
    store.saveEvent({caseId:c.id,title:'与客户核对工程款结算材料',happenedAt:new Date(Date.now()-3600000).toISOString(),type:'沟通',details:'核对合同、结算单与付款记录，发现部分往来邮件待补充。',nextStep:'整理材料目录，向客户发送补充清单。'});
    store.saveReminder({caseId:c.id,title:'示例 · 跟进客户补充材料',dueAt:new Date(Date.now()+86400000).toISOString(),leadMinutes:60,priority:'重要',notes:'演示提醒，非任何法定截止日。'});
    const text='【演示材料】工程款核对纪要\n\n双方尚未确认最终结算金额。客户拟补充付款流水、签收单与往来邮件。以上内容仅用于功能展示。';
    store.addDocument({caseId:c.id,name:'演示材料.txt',ext:'.txt'},Buffer.from(text),[{page:null,text}]);
    store.setSetting('demoId',c.id);refresh();return c.id;
  }
};
function registerIPC(){ipcMain.handle('lvban:call',async(event,op,data={})=>{
  try{
    if(event.sender!==win.webContents || fileURLToPath(event.senderFrame.url)!==uiFile)throw new Error('来源不受信任');
    if(!Object.hasOwn(operations,op))throw new Error('未知操作');
    return {ok:true,value:await operations[op](data)};
  }catch(e){return {ok:false,error:e.message||'操作失败'};}
});}
function registerWindowsShortcut(){
  if(process.platform!=='win32'||!app.isPackaged||process.env.LVBAN_TEST_DATA)return;
  const startMenu=path.join(app.getPath('appData'),'Microsoft','Windows','Start Menu','Programs');
  fs.mkdirSync(startMenu,{recursive:true});
  const shortcutPath=path.join(startMenu,'律伴.lnk');
  try {
    if(fs.existsSync(shortcutPath)&&shell.readShortcutLink(shortcutPath).appUserModelId!=='cn.lvban.desktop')return;
    shell.writeShortcutLink(shortcutPath,fs.existsSync(shortcutPath)?'update':'create',{target:process.execPath,cwd:path.dirname(process.execPath),description:'律伴 · 律师工作台',icon:path.join(path.dirname(process.execPath),'lvban.ico'),iconIndex:0,appUserModelId:'cn.lvban.desktop'});
  } catch { /* The workbench remains usable when Start Menu registration is unavailable. */ }
}
if(!app.requestSingleInstanceLock()){app.quit();}else{
  app.on('second-instance',showWindow);
  app.whenReady().then(()=>{
    store=new Store(app.getPath('userData'));
    registerWindowsShortcut();
    if(app.isPackaged&&!process.env.LVBAN_TEST_DATA&&store.setting('preferences',{}).login)app.setLoginItemSettings(process.platform==='darwin'?{openAtLogin:true,openAsHidden:true}:{openAtLogin:true,path:process.execPath,args:['--background']});
    createWindow();registerIPC();
    tray=new Tray(nativeImage.createFromPath(path.join(__dirname,'ui','icon.png')));
    tray.setToolTip('律伴 · 案件、提醒与诉讼监控');
    tray.setContextMenu(Menu.buildFromTemplate([{label:'打开律伴',click:showWindow},{label:'查看提醒',click:()=>{showWindow();win.webContents.send('lvban:route','reminders');}},{label:'诉讼信息监控',click:()=>{showWindow();win.webContents.send('lvban:route','monitors');}},{type:'separator'},{label:'退出（停止后台提醒和监控）',click:()=>{quitting=true;app.quit();}}]));
    tray.on('double-click',showWindow);
    timer=setInterval(()=>tick(),15000);setTimeout(()=>tick(),2000);
    monitorEngine=new MonitorEngine(store,{changed:refresh,notify:(company,count)=>{
      const privateNotice=store.setting('preferences',{}).privateNotifications;
      sendNotification('律伴 · 新增公开记录',privateNotice?'关注公司出现新的公开记录，请打开律伴查看。':`${company.name}\n发现 ${count} 条新增公开记录，点击查看来源。`,()=>{showWindow();win.webContents.send('lvban:route','monitors');});
    }});
    const monitorTick=()=>{if(!monitorEngine.busy&&!quitting)monitorEngine.run({dueOnly:true}).catch(()=>{});};
    monitorTimer=setInterval(monitorTick,60000);setTimeout(monitorTick,5000);
    const execute=createHandler({store,operations,version:app.getVersion(),openWorkbench:view=>{showWindow();win.webContents.send('lvban:route',view);}});
    listenBridge({dir:store.dir,execute,version:app.getVersion()}).then(bridge=>{if(quitting)bridge.close();else mcpBridge=bridge;}).catch(()=>{if(win&&!win.isDestroyed())win.webContents.send('lvban:notice','WorkBuddy 本地连接未启动。桌面工作台仍可使用，请重启律伴后重试连接。');});
    powerMonitor.on('resume',()=>{tick();monitorTick();});
  }).catch(e=>{dialog.showErrorBox('律伴启动失败',e.message);app.quit();});
  app.on('before-quit',()=>{quitting=true;clearInterval(timer);clearInterval(monitorTimer);monitorEngine?.stop();mcpBridge?.close();for(const notice of notifications)notice.close();notifications.clear();notificationReminders.clear();tray?.destroy();});
  app.on('will-quit',()=>{store?.close();});
  app.on('activate',showWindow);
  app.on('window-all-closed',()=>{if(!store?.setting('preferences',{closeToTray:true}).closeToTray)app.quit();});
}
module.exports={operations,getStore:()=>store,getWindow:()=>win,getMonitorEngine:()=>monitorEngine,tick};
