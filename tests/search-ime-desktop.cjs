const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {_electron}=require(process.env.LVBAN_QA_PLAYWRIGHT),{Store}=require('../src/store.cjs');
const root=path.resolve(__dirname,'..'),dir=fs.mkdtempSync(path.join(os.tmpdir(),'lvban-ime-test-')),s=new Store(dir);
s.setSetting('monitor',{enabled:false,hour:9});
const matter=s.saveCase({title:'【虚构测试】上海合同纠纷'});s.saveCase({title:'【虚构测试】北京合同纠纷'});
s.saveEvent({caseId:matter.id,title:'上海沟通',type:'沟通',happenedAt:new Date().toISOString()});
s.saveReminder({caseId:matter.id,title:'上海回访',dueAt:new Date(Date.now()+86400000).toISOString(),leadMinutes:0});
s.addDocument({caseId:matter.id,name:'上海材料.txt',ext:'.txt'},Buffer.from('上海合同材料'),[{page:null,text:'上海合同材料'}]);
const company=s.monitor.save({name:'上海示例科技有限公司'});s.monitor.save({name:'北京示例科技有限公司'});
s.monitor.ingest(company.id,'announcements',{total:1,scanned:1,records:[{sourceKey:'12345678901234',url:'https://rmfygg.court.gov.cn/web/rmfyportal/noticedetail?paramStr=12345678901234',title:'上海示例科技有限公司开庭公告',publishedAt:'2026-10-11',excerpt:'上海示例科技有限公司公开测试材料'}]});s.close();
async function run(){const app=await _electron.launch({executablePath:process.env.LVBAN_PACKAGE_NAME?path.join(root,'release',process.env.LVBAN_PACKAGE_NAME,'Lvban.exe'):require('electron'),args:process.env.LVBAN_PACKAGE_NAME?[]:[root],env:{...process.env,LVBAN_TEST_DATA:dir},timeout:30000}),errors=[],checks=[];try{
  const page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));await page.getByRole('heading',{name:'工作概览',exact:true}).waitFor();const cdp=await page.context().newCDPSession(page);
  for(const [view,id,key,resultSelector] of [['cases','filter-search','query','.case-card'],['timeline','filter-search','query','.timeline-item'],['reminders','filter-search','query','.task-row'],['documents','filter-search','query','.document-table tbody tr'],['monitors','company-search','companyQuery','.watch-company'],['monitors','record-search','recordQuery','.watch-record']]){
    await page.locator(`[data-route="${view}"]`).click();const search=page.locator('#'+id);await search.fill('');await search.focus();await page.evaluate(id=>{window.__imeOriginal=document.getElementById(id);window.__imeEvents=[];},id);
    await page.evaluate(()=>{if(window.__imeListener)return;window.__imeListener=true;for(const type of ['compositionstart','compositionend','input'])document.addEventListener(type,e=>{if(e.target.id.endsWith('search'))window.__imeEvents.push({type,trusted:e.isTrusted,isComposing:e.isComposing});});});
    await cdp.send('Input.imeSetComposition',{text:'shang',selectionStart:5,selectionEnd:5});assert.equal(await page.evaluate(()=>window.__imeOriginal.isConnected&&document.activeElement===window.__imeOriginal),true);
    assert.equal(await page.evaluate(key=>state[key]||'',key),'');
    // A real store change triggers the same refresh IPC as timers and notifications.
    const priorGeneration=await page.evaluate(()=>refreshGeneration);await app.evaluate(({app})=>{const req=process.getBuiltinModule('module').createRequire(app.getAppPath()+'/package.json');req('./src/main.cjs').operations.readNotifications();});
    await page.waitForFunction(gen=>refreshGeneration>gen,priorGeneration);await page.evaluate(()=>refresh());assert.equal(await page.evaluate(()=>window.__imeOriginal.isConnected&&document.activeElement===window.__imeOriginal),true);
    await cdp.send('Input.imeSetComposition',{text:'上海',selectionStart:2,selectionEnd:2});await cdp.send('Input.insertText',{text:'上海'});await page.waitForFunction(({id,key})=>document.getElementById(id).value==='上海'&&state[key]==='上海'&&searchRenderFrame===0,{id,key});
    assert.equal(await search.inputValue(),'上海');assert.equal(await search.evaluate(el=>document.activeElement===el&&el.selectionStart===2&&el.selectionEnd===2),true);assert.equal(await page.locator(resultSelector).count(),1);assert.equal(await page.evaluate(()=>window.__imeEvents.some(e=>e.type==='input'&&e.trusted&&e.isComposing)),true);
    // Begin another composition in the same field, then cancel it.
    await search.evaluate(el=>{window.__imeOriginal=el;el.setSelectionRange(0,2);});await cdp.send('Input.imeSetComposition',{text:'bei',selectionStart:3,selectionEnd:3});assert.equal(await page.evaluate(()=>window.__imeOriginal.isConnected),true);await cdp.send('Input.imeSetComposition',{text:'',selectionStart:0,selectionEnd:0});await page.waitForFunction(()=>searchRenderFrame===0&&!searchComposition);
    await search.fill('上海');assert.equal(await page.locator(resultSelector).count(),1);await search.fill('');assert.equal(await page.evaluate(key=>state[key],key),'');checks.push(view+' / '+id+'：原生组合输入、后台刷新、中文确认、取消、粘贴和清除');
  }
  await page.locator('[data-route="cases"]').click();await page.locator('#filter-search').fill('上海');await page.screenshot({path:path.join(root,'qa/search-chinese.png')});assert.deepEqual(errors,[]);const result={status:'passed',checks,pageErrors:errors};fs.writeFileSync(path.join(root,'qa/search-ime-results.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
}finally{await app.close();}}
run().catch(e=>{console.error(e);process.exitCode=1;});
