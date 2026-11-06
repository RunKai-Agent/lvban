const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {Store}=require('../src/store.cjs');
const {nextDaily,parseNotices,parseBankruptcy,safeSourceURL,MonitorEngine,announcements,analyze}=require('../src/monitor.cjs');
function fixture(t){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lvban-watch-'));const s=new Store(dir);t.after(()=>{s.close();fs.rmSync(dir,{recursive:true,force:true});});return s;}
const companyName='测试工程有限公司';
function record(key='12345678901234'){return {sourceKey:key,url:'https://rmfygg.court.gov.cn/web/rmfyportal/noticedetail?paramStr='+key,title:companyName+' · 开庭传票',category:'开庭传票',court:'示例法院',publishedAt:'2026-10-11',excerpt:companyName+'被列为公告送达对象。'};}
const result=records=>({records,total:records.length,scanned:records.length});
test('每日计划采用北京时间，跨日和离线补查',()=>{
  assert.equal(nextDaily(Date.parse('2026-10-11T00:59:00Z')),'2026-10-11T01:00:00.000Z');
  assert.equal(nextDaily(Date.parse('2026-10-11T01:00:00Z')),'2026-10-12T01:00:00.000Z');
  assert.equal(nextDaily(Date.parse('2026-12-31T22:00:00Z')),'2027-01-01T01:00:00.000Z');
});
test('基线不发通知，新增仅一次；重开后保持去重，原文变化使摘要失效',t=>{
  const s=fixture(t),c=s.monitor.save({name:companyName});
  const first=s.monitor.ingest(c.id,'announcements',result([record()]));
  assert.equal(first.baseline,true);assert.equal(first.newCount,0);assert.equal(s.snapshot().notifications.length,0);
  assert.equal(s.monitor.ingest(c.id,'announcements',result([record()])).newCount,0);
  assert.equal(s.monitor.ingest(c.id,'announcements',result([record(),record('12345678901235')])).newCount,1);
  assert.equal(s.monitor.snapshot().unread,1);assert.equal(s.snapshot().notifications.length,1);
  const reopened=new Store(s.dir);assert.equal(reopened.monitor.ingest(c.id,'announcements',result([record(),record('12345678901235')])).newCount,0);reopened.close();
  const r=s.monitor.snapshot().records[0];s.db.prepare('UPDATE watch_records SET body=?,analysis=?,analyzedAt=? WHERE id=?').run('旧正文','旧摘要','2026-10-11',r.id);
  s.monitor.ingest(c.id,'announcements',result([{...record(s.monitor.record(r.id).sourceKey),excerpt:'修改后的原文'}]));
  assert.equal(s.monitor.record(r.id).analysis,null);assert.equal(s.monitor.record(r.id).body,null);
  s.monitor.read();assert.equal(s.monitor.snapshot().unread,0);
});
test('失败不是零案件；失败首次检查不建立基线，各来源独立建立',t=>{
  const s=fixture(t),c=s.monitor.save({name:companyName});
  s.monitor.failure(c.id,'announcements',new Error('HTTP 403，需要验证码'));
  const bad=s.monitor.snapshot().states.find(x=>x.sourceId==='announcements');assert.equal(bad.baselineAt,null);assert.equal(bad.lastSuccessAt,null);assert.equal(bad.status,'manual');
  assert.equal(s.monitor.ingest(c.id,'announcements',result([record()])).newCount,0);
  assert.equal(s.monitor.ingest(c.id,'bankruptcy',result([{...record(),url:'https://pccz.court.gov.cn/pcajxxw/pcgg/ggxq?id=12345678901234567890123456789012'}])).newCount,0);
  s.monitor.failure(c.id,'announcements',new Error('网络断开'));assert.equal(s.monitor.snapshot().records.length,2);
});
test('公开公告字段校验、全称匹配、HTML脚本清理及受限页面识别',()=>{
  const row={uuid:'12345678901234',noticeContent:'<p>'+companyName+'买卖合同纠纷</p><script>alert(1)</script>',tosendPeople:companyName,publishDate:'2026-10-10',noticeType:'开庭传票',court:'示例法院'};
  const parsed=parseNotices({iTotalDisplayRecords:2,data:[row,{...row,uuid:'12345678901235',noticeContent:'其他公司',tosendPeople:'其他公司'}]},companyName);
  assert.equal(parsed.records.length,1);assert.ok(!parsed.records[0].excerpt.includes('alert'));
  assert.throws(()=>parseNotices({data:'登录后可见'},companyName),/格式变化/);
  assert.throws(()=>parseNotices({iTotalDisplayRecords:1,data:[]},companyName),/未完成/);
  assert.equal(parseNotices({iTotalDisplayRecords:0,data:[]},companyName).total,0);
  assert.throws(()=>parseBankruptcy('<html>请输入验证码</html>',companyName),/访问限制/);
});
test('使用真实网站HTML样本核验破产重整解析，保留准确链接和公开日期',()=>{
  const html=fs.readFileSync(path.join(__dirname,'fixtures','pccz-search.html'),'utf8');
  const r=parseBankruptcy(html,'天邦食品股份有限公司');assert.equal(r.total,7);assert.equal(r.records.length,7);assert.equal(r.records[0].publishedAt,'2026-09-21');
  assert.equal(r.records[0].url,'https://pccz.court.gov.cn/pcajxxw/pcgg/ggxq?id=467df3a82e4d42fdac85fe44a89b61d0');
});
test('公告查询使用网站查询按钮参数，不使用会忽略公司过滤的初始查询模式',async()=>{
  let calls=0;
  const r=await announcements({name:companyName},{fetchImpl:async(url,opt)=>{calls++;assert.ok(url.includes('initNoticeList'));assert.equal(opt.body.get('_noticelist_WAR_rmfynoticeListportlet_flag'),'click');assert.equal(opt.body.get('_noticelist_WAR_rmfynoticeListportlet_searchContent'),companyName);return new Response(JSON.stringify({iTotalDisplayRecords:0,data:[]}));}});
  assert.equal(calls,1);assert.equal(r.total,0);assert.equal(r.partial,false);
});
test('计划暂停、公司暂停、执行互斥及重新启动后的到期补查',async t=>{
  const s=fixture(t),c=s.monitor.save({name:companyName}),calls=[];
  let release;const waiting=new Promise(resolve=>release=resolve);
  const engine=new MonitorEngine(s,{adapters:{announcements:async()=>{calls.push('a');await waiting;return result([record()]);},bankruptcy:async()=>{calls.push('b');return result([]);}}});
  const pending=engine.run({dueOnly:true});await assert.rejects(()=>engine.run(),/正在检查/);release();await pending;
  assert.deepEqual(calls,['a','b']);await engine.run({dueOnly:true});assert.equal(calls.length,2);
  s.db.prepare('UPDATE watch_sources SET nextAt=?').run('2020-01-01T01:00:00.000Z');
  s.setSetting('monitor',{enabled:false,hour:9});await engine.run({dueOnly:true});assert.equal(calls.length,2);
  s.setSetting('monitor',{enabled:true,hour:9});s.monitor.save({...c,enabled:false});await engine.run({dueOnly:true});assert.equal(calls.length,2);
  s.monitor.save({...c,enabled:true});await engine.run({dueOnly:true});assert.equal(calls.length,4);
});
test('关注记录参与备份；密钥及模型设置不导出，兼容旧备份',t=>{
  const s=fixture(t),c=s.monitor.save({name:companyName});s.monitor.ingest(c.id,'announcements',result([record()]));
  s.setSetting('monitor',{model:'secret-setting'});fs.writeFileSync(path.join(s.dir,'deepseek-credential.bin'),'never-export-secret');
  const b=s.backup(),text=JSON.stringify(b);assert.equal(b.version,4);assert.ok(!text.includes('never-export-secret'));assert.ok(!text.includes('secret-setting'));
  s.monitor.remove(c.id);s.restore(b);assert.equal(s.monitor.snapshot().companies.length,1);assert.equal(s.monitor.snapshot().records.length,1);
  const legacy=structuredClone(b);legacy.version=1;for(const k of Object.keys(legacy.data))if(k.startsWith('watch_'))delete legacy.data[k];s.restore(legacy);assert.equal(s.monitor.snapshot().companies.length,0);
});
test('来源跳转只允许官方HTTPS页面，拒绝伪装域名和本机链接',()=>{
  assert.ok(safeSourceURL(record().url));
  for(const url of ['file:///C:/Windows','https://rmfygg.court.gov.cn.evil.example/','https://x@rmfygg.court.gov.cn/web/rmfyportal/noticeinfo','http://zxgk.court.gov.cn/','https://rmfygg.court.gov.cn/admin'])assert.throws(()=>safeSourceURL(url));
});
test('DeepSeek只收到选中公开原文及公司信息，失败时不存假摘要',async()=>{
  const payloads=[];const key='unit-test-key';
  const response=await analyze({...record(),body:'官方原文，含测试公司事实，记录公告送达事项。'}, {name:companyName},key,{fetchImpl:async(url,opt)=>{assert.equal(url,'https://api.deepseek.com/chat/completions');assert.equal(opt.headers.Authorization,'Bearer '+key);payloads.push(JSON.parse(opt.body));return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({facts:[{text:'有一条公告送达事项',quote:'官方原文，含测试公司事实，记录公告送达事项。'},{text:'捏造事实',quote:'这是原文里没有的虚构引文内容'}],checks:['核对官网原文']})}}]}));}});
  assert.ok(response.text.includes('摘录已与本次原文匹配'));assert.ok(!response.text.includes('捏造事实'));assert.ok(payloads[0].messages[1].content.includes('官方原文'));assert.ok(!payloads[0].messages[1].content.includes(key));
  await assert.rejects(()=>analyze(record(),{name:companyName},key,{fetchImpl:async()=>new Response('{}',{status:402})}),/余额不足/);
});
