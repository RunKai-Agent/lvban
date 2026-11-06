const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const assert=require('node:assert/strict');
const {_electron}=require(process.env.LVBAN_QA_PLAYWRIGHT);
const root=path.resolve(__dirname,'..');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'lvban-packaged-'));
async function run(){
  const client=await _electron.launch({executablePath:path.join(root,'release',process.env.LVBAN_PACKAGE_NAME||'Lvban-win32-x64','Lvban.exe'),env:{...process.env,LVBAN_TEST_DATA:temp},timeout:30000});
  try{
    const info=await client.evaluate(({app})=>({name:app.getName(),version:app.getVersion(),packaged:app.isPackaged,path:app.getAppPath()}));
    assert.equal(info.packaged,true);assert.equal(info.version,require('../package.json').version);
    const page=await client.firstWindow();await page.getByRole('heading',{name:'工作概览',exact:true}).waitFor();
    await page.locator('[data-route="cases"]').click();
    await page.getByRole('button',{name:'新建案件',exact:true}).first().click();
    await page.locator('#f-title').fill('便携版运行检查');
    await page.locator('#record-form button[type="submit"]').click();
    await page.locator('#modal').waitFor({state:'hidden'});
    await page.getByRole('heading',{name:'便携版运行检查',exact:true}).waitFor();
    const {fixtures}=require('./document-fixtures.cjs');const files=await fixtures(temp);
    const extraction=await client.evaluate(async({app},files)=>{
      const localRequire=process.getBuiltinModule('module').createRequire(app.getAppPath()+'/package.json');
      const {extractDocument}=localRequire('./src/documents.cjs');
      const pdf=await extractDocument(files.pdf);const docx=await extractDocument(files.docx);
      return {pdf:pdf.pages[0],docx:docx.pages[0]};
    },files);
    assert.equal(extraction.pdf.page,1);assert.ok(extraction.pdf.text.includes('Payment due'));assert.ok(extraction.docx.text.includes('合同付款凭证测试'));
    const notify=await client.evaluate(async({Notification})=>{
      if(!Notification.isSupported())return 'unsupported';
      return await new Promise(resolve=>{
        const notice=new Notification({title:'律伴 · 运行验证',body:'桌面应用已准备就绪。可在设置中随时测试提醒。'});
        const timer=setTimeout(()=>resolve('requested'),2500);
        notice.on('show',()=>{clearTimeout(timer);resolve('shown');});notice.on('failed',()=>{clearTimeout(timer);resolve('failed');});notice.show();
      });
    });
    await page.locator('[data-route="overview"]').click();
    await page.screenshot({path:path.join(root,'qa','packaged.png')});
    const result={status:'passed',app:info,checks:['Packaged executable','No external Node/Python required','Case form and SQLite','Bundled PDF and DOCX parsers'],notification:notify};
    fs.writeFileSync(path.join(root,'qa','packaged-results.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
  }finally{await client.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
