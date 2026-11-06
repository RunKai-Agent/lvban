const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const assert=require('node:assert/strict');
const {_electron}=require(process.env.LVBAN_QA_PLAYWRIGHT);
const root=path.resolve(__dirname,'..');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'lvban-watch-desktop-'));
const {Store}=require('../src/store.cjs');
const seed=new Store(temp);seed.restore(JSON.parse(fs.readFileSync(path.join(root,'qa/monitor-live/baseline.json'),'utf8')));seed.setSetting('monitor',{enabled:true,hour:9,aiEnabled:true,model:'deepseek-flash'});seed.close();
async function main(){
  const client=await _electron.launch({executablePath:path.join(root,'node_modules/electron/dist/electron.exe'),args:[root],env:{...process.env,LVBAN_TEST_DATA:temp},timeout:30000});
  const errors=[];
  try{
    const page=await client.firstWindow();page.on('pageerror',e=>errors.push(e.message));
    await page.getByRole('heading',{name:'工作概览',exact:true}).waitFor();
    await page.locator('[data-route="monitors"]').click();
    await page.getByRole('heading',{name:'诉讼信息监控',exact:true}).waitFor();
    assert.equal(await page.locator('.watch-company').count(),2);
    assert.equal(await page.locator('.watch-record').count(),11);
    assert.equal(await page.locator('.source-row').count(),4);
    await page.locator('[data-action="watch-add"]').click();await page.locator('#f-name').fill('测试演示工程有限公司');await page.locator('#f-notes').fill('自动化测试虚构公司，不会发送网络请求');await page.locator('#watch-company-form button[type=submit]').click();
    await page.locator('#modal').waitFor({state:'hidden'});assert.equal(await page.locator('.watch-company').count(),3);
    await client.evaluate(({app})=>{
      const rq=process.getBuiltinModule('module').createRequire(app.getAppPath()+'/package.json'),main=rq('./src/main.cjs'),engine=main.getMonitorEngine(),company=main.getStore().monitor.snapshot().companies.find(c=>c.name==='测试演示工程有限公司');
      globalThis.__watchTest={companyId:company.id,phase:0,notifications:0};
      engine.notify=()=>globalThis.__watchTest.notifications++;
      engine.adapters={announcements:async c=>({total:0,scanned:0,records:[]}),bankruptcy:async c=>{
        if(c.id!==company.id)return {total:0,scanned:0,records:[]};
        const record={sourceKey:'test:00000000000000000000000000000000',url:'https://pccz.court.gov.cn/pcajxxw/pcgg/ggxq?id=00000000000000000000000000000000',title:'【虚构测试】新增公告',category:'案件公告',publishedAt:'2026-10-11',excerpt:'仅用于独立测试数据目录'};
        const records=globalThis.__watchTest.phase?[record]:[];return {total:records.length,scanned:records.length,records};
      }};
    });
    await page.locator('[data-action="watch-run"]').click();await page.getByText('检查完成：发现 0 条新增记录',{exact:true}).waitFor();
    await client.evaluate(()=>globalThis.__watchTest.phase=1);
    await page.locator('[data-action="watch-run"]').click();await page.getByText('检查完成：发现 1 条新增记录',{exact:true}).waitFor();
    assert.equal(await page.locator('.unread-mark').count(),1);
    await page.locator('[data-action="watch-run"]').click();await page.getByText('检查完成：发现 0 条新增记录',{exact:true}).waitFor();
    assert.equal(await client.evaluate(()=>globalThis.__watchTest.notifications),1);
    await page.locator('[data-action="watch-unread"][data-value="unread"]').click();assert.equal(await page.locator('.watch-record').count(),1);
    await page.locator('[data-action="watch-record"]').first().click();await page.getByRole('heading',{name:'【虚构测试】新增公告',exact:true}).waitFor();await page.locator('[data-action="close-modal"]').click();assert.equal(await page.locator('.unread-mark').count(),0);
    await page.locator('[data-action="watch-unread"][data-value="all"]').click();
    const realRecord=page.locator('.watch-record').filter({hasText:'天邦食品股份有限公司关于公开招募重整投资人的公告'});
    await realRecord.locator('[data-action="watch-record"]').first().click();await page.getByRole('heading',{name:'DeepSeek 摘要',exact:true}).waitFor();assert.ok((await page.locator('.watch-analysis').textContent()).includes('原文摘录'));await page.screenshot({path:path.join(root,'qa/monitor-summary.png')});await page.locator('[data-action="close-modal"]').click();
    await page.locator('[data-action="monitor-settings"]').click();await page.locator('#monitor-hour').selectOption('10');await page.locator('#monitor-settings-form button[type=submit]').click();await page.locator('#modal').waitFor({state:'hidden'});assert.ok((await page.locator('.monitor-banner').textContent()).includes('每日 10:00'));
    await page.screenshot({path:path.join(root,'qa/monitors.png')});assert.deepEqual(errors,[]);
    const result={status:'passed',checks:['Company form','Two official-source states and two manual sources','Daily schedule','Baseline silence','One new record alert','Repeat check deduplication','Unread filters and record detail','Verified-source AI summary'],pageErrors:errors};
    fs.writeFileSync(path.join(root,'qa/monitor-desktop-results.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
  }finally{await client.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
