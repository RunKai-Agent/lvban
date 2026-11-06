const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {_electron}=require(process.env.LVBAN_QA_PLAYWRIGHT);
const root=path.resolve(__dirname,'..'),userData=path.join(process.env.APPDATA,'Lvban');
const before=JSON.parse(fs.readFileSync(path.join(root,'qa/websites-before-upgrade.json'),'utf8'));
const credential=path.join(userData,'deepseek-credential.bin');
const digest=()=>createHash('sha256').update(fs.readFileSync(credential)).digest('hex');
const originalCipher=digest();
async function run(){
  const env={...process.env};delete env.LVBAN_TEST_DATA;delete env.LVBAN_PACKAGE_NAME;
  const client=await _electron.launch({executablePath:path.join(root,'release/Lvban-win32-x64/Lvban.exe'),env,timeout:30000});
  try{
    const page=await client.firstWindow(),errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.getByRole('heading',{name:'诉讼信息监控',exact:true}).waitFor();
    const snap=await page.evaluate(()=>window.lvban.call('snapshot'));
    assert.equal(snap.version,'1.2.0');assert.equal(snap.monitor.companies.length,before.counts.watch_companies);assert.equal(snap.monitor.records.length,before.counts.watch_records);assert.equal(snap.monitor.records.filter(r=>r.analyzedAt).length,before.counts.summaries);
    assert.equal(snap.cases.length,before.counts.cases);assert.equal(snap.events.length,before.counts.events);assert.equal(snap.reminders.length,before.counts.reminders);assert.deepEqual(snap.monitor.settings,before.monitor);assert.equal(snap.monitor.sources.length,4);
    const protection=await client.evaluate(({app,safeStorage})=>{
      const fs=process.getBuiltinModule('fs'),path=process.getBuiltinModule('path');
      const encrypted=fs.readFileSync(path.join(app.getPath('userData'),'deepseek-credential.bin'));
      const value=safeStorage.decryptString(encrypted);
      return {keyDecrypts:value.startsWith('sk-')&&value.length>20,login:app.getLoginItemSettings({path:process.execPath,args:['--background']}).openAtLogin};
    });assert.equal(protection.keyDecrypts,true);assert.equal(protection.login,true);assert.equal(digest(),originalCipher);
    await page.screenshot({path:path.join(root,'qa/websites-delivery.png')});
    await page.locator('[data-action="website-manage"]').click();await page.getByRole('heading',{name:'网站管理',exact:true}).waitFor();assert.equal(await page.locator('.website-list article').count(),4);await page.screenshot({path:path.join(root,'qa/websites-delivery-manager.png')});
    await page.locator('#modal [data-action="website-add"]').click();await page.getByRole('heading',{name:'添加网站',exact:true}).waitFor();await page.locator('#website-type').selectOption('rss');assert.equal(await page.locator('.website-html-fields').isVisible(),false);assert.equal(await page.locator('.website-json-fields').isVisible(),false);await page.locator('#modal').evaluate(el=>el.scrollTop=0);await page.screenshot({path:path.join(root,'qa/websites-delivery-add.png')});
    await page.locator('#modal .modal-head [data-action="close-modal"]').click();await page.locator('[data-action="watch-edit"]').first().click();assert.equal(await page.locator('#f-name').isEditable(),true);assert.equal(await page.locator('input[name="sourceIds"]').count(),4);await page.screenshot({path:path.join(root,'qa/websites-delivery-company.png')});await page.locator('#modal .modal-head [data-action="close-modal"]').click();assert.deepEqual(errors,[]);
    const result={status:'passed',version:snap.version,companies:snap.monitor.companies.length,records:snap.monitor.records.length,summaries:snap.monitor.records.filter(r=>r.analyzedAt).length,websites:snap.monitor.sources.length,dailyHour:snap.monitor.settings.hour,monitorEnabled:snap.monitor.settings.enabled,...protection,credentialUnchanged:digest()===originalCipher,pageErrors:errors,backup:before.backup};
    fs.writeFileSync(path.join(root,'qa/websites-delivery-results.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
  }finally{await client.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
