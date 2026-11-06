const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {Store}=require('../src/store.cjs');
const {MonitorEngine}=require('../src/monitor.cjs');
const {normalizeWebsite,expandURL,parseCustom,customWebsite,publicURL,sourceURL}=require('../src/websites.cjs');
function fixture(t){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lvban-sites-'));const store=new Store(dir);t.after(()=>{store.close();fs.rmSync(dir,{recursive:true,force:true});});return store;}
const company={name:'示例科技有限公司',aliases:['示例科技'],creditCode:'91310000MA1FL00000'};
const website=type=>normalizeWebsite({name:'测试公开来源',url:'https://law.example.com/',type,config:{}});
const rss=`<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>公开信息</title><item><guid>case-123</guid><title>示例科技有限公司开庭公告</title><link>https://law.example.com/case/123</link><pubDate>Sun, 11 Oct 2026 02:00:00 GMT</pubDate><description><![CDATA[<p>示例科技有限公司公开记录</p><script>不应执行或展示</script>]]></description></item><item><guid>other</guid><title>其他企业公告</title><link>https://law.example.com/other</link></item></channel></rss>`;
test('RSS和Atom订阅解析、匹配公司别名、清理脚本并保留稳定来源',()=>{
  const site=website('rss'),r=parseCustom(rss,site,company);assert.equal(r.total,2);assert.equal(r.records.length,1);assert.equal(r.records[0].publishedAt,'2026-10-11');assert.ok(!r.records[0].excerpt.includes('不应执行'));
  const atom='<feed xmlns="http://www.w3.org/2005/Atom"><entry><id>record-9</id><title>示例科技执行公告</title><link rel="alternate" href="https://law.example.com/atom/9"/><updated>2026-10-10T12:00:00Z</updated><summary>含别名的公开记录</summary></entry></feed>';
  assert.equal(parseCustom(atom,site,company).records[0].url,'https://law.example.com/atom/9');
});
test('自定义HTML规则、相对链接与日期，登录页面和错误规则不得作为零案件',()=>{
  const site=normalizeWebsite({name:'自定义法院列表',url:'https://law.example.com/list/',type:'html',config:{itemSelector:'.notice',titleSelector:'.headline',linkSelector:'a',dateSelector:'.pub-date'}});
  const html='<div class="notice"><a class="headline" href="../case/12">示例科技有限公司：公告</a><span class="pub-date">2026年10月11日</span><p>核对官网原文</p></div>';
  const r=parseCustom(html,site,company);assert.equal(r.records.length,1);assert.equal(r.records[0].url,'https://law.example.com/case/12');assert.equal(r.records[0].publishedAt,'2026-10-11');
  assert.throws(()=>parseCustom('<form>请先登录<input type="password"></form>',site,company),/登录/);
  assert.throws(()=>parseCustom('<h1>动态脚本加载</h1>',site,company),/未找到/);
  assert.throws(()=>normalizeWebsite({name:'x',url:site.url,config:{itemSelector:'div['}}),/格式不正确/);
});
test('嵌套JSON字段与自动识别，只匹配目标企业且同一链接改标题不新增',()=>{
  const site=normalizeWebsite({name:'JSON数据',url:'https://law.example.com/',type:'json',config:{itemsPath:'payload.rows',titleField:'notice.title',urlField:'notice.link',bodyField:'notice.body',dateField:'notice.date',idField:'notice.key'}});
  const raw=JSON.stringify({payload:{rows:[{notice:{title:'示例科技有限公司案件信息',link:'/case/55',body:'公开记录',date:'2026-10-10'}},{notice:{title:'其他企业信息',link:'/case/56'}}]}});
  const r=parseCustom(raw,site,company);assert.equal(r.records.length,1);assert.equal(r.records[0].publishedAt,'2026-10-10');
  assert.equal(parseCustom(raw.replace('案件信息','更正案件信息'),site,company).records[0].sourceKey,r.records[0].sourceKey);
  assert.equal(parseCustom(rss,website('auto'),company).records.length,1);
  assert.throws(()=>parseCustom('{"error":"not logged in"}',website('json'),company),/没有找到/);
});
test('网址模板正确编码，不允许本机链接、可执行协议及越过配置的来源域名',()=>{
  const query=expandURL('https://law.example.com/?name={company}&code={creditCode}&q={keyword}',company,'示例科技&法院');const u=new URL(query);assert.equal(u.searchParams.get('q'),'示例科技&法院');assert.equal(u.searchParams.get('name'),company.name);
  for(const url of ['file:///C:/Windows','javascript:alert(1)','http://127.0.0.1:1234','http://localhost./','http://2130706433/','http://[::1]/','https://user:pass@law.example.com/'])assert.throws(()=>publicURL(url));
  assert.throws(()=>expandURL('https://{company}.example.com/',company),/只能用于/);
  assert.throws(()=>sourceURL('https://other.example.com/a',website('rss')),/不属于/);
  const allowed=normalizeWebsite({name:'来源',url:'https://law.example.com/',config:{allowedOrigins:['https://other.example.com/']}});assert.equal(sourceURL('https://other.example.com/a',allowed),'https://other.example.com/a');
});
test('别名查询多次后去重，首次预览仅返回数据而不保存',async t=>{
  const s=fixture(t),site=normalizeWebsite({name:'订阅',url:'https://law.example.com/',type:'rss',config:{queryUrl:'https://law.example.com/?q={keyword}'}}),queries=[];
  const r=await customWebsite(company,site,{fetchImpl:async(url,options)=>{queries.push(url);assert.equal(options.credentials,'omit');return new Response(rss,{headers:{'Content-Type':'application/rss+xml;charset=utf-8'}});}});
  assert.equal(queries.length,2);assert.equal(r.records.length,1);assert.equal(s.monitor.snapshot().records.length,0);assert.equal(s.monitor.websites.all().length,4);
});
test('网站和公司关联持久化，人工来源可改为自动；修改配置重新建基线',t=>{
  const s=fixture(t),c=s.monitor.save({...company,industry:'互联网',address:'测试地址',contact:'测试联系人',tags:'客户，重点',sourceIds:[]});
  const site=s.monitor.websites.save({name:'我的来源',url:'https://law.example.com/',type:'manual',companyIds:[c.id]});assert.equal(site.automatic,false);
  const auto=s.monitor.websites.save({...site,type:'rss'});assert.equal(auto.automatic,true);
  const parsed=parseCustom(rss,auto,company);s.monitor.ingest(c.id,site.id,parsed);assert.equal(s.monitor.snapshot().records.length,1);
  s.monitor.websites.save({...auto,config:{...auto.config,queryUrl:'https://law.example.com/new.xml'}});assert.equal(s.monitor.snapshot().states.find(x=>x.sourceId===site.id).baselineAt,null);
  const reopened=new Store(s.dir);try{const saved=reopened.monitor.company(c.id);assert.deepEqual(saved.sourceIds,[site.id]);assert.equal(saved.contact,'测试联系人');assert.deepEqual(saved.aliases,['示例科技']);}finally{reopened.close();}
});
test('公司改名可保存，原有记录保留当时名称；重建基线不对历史记录提醒',t=>{
  const s=fixture(t),c=s.monitor.save(company),site=s.monitor.websites.save({name:'来源',url:'https://law.example.com/',type:'rss'});
  const result=parseCustom(rss,site,company);s.monitor.ingest(c.id,site.id,result);
  const renamed=s.monitor.save({...c,name:'示例信息技术有限公司',aliases:['示例科技有限公司']});assert.equal(renamed.name,'示例信息技术有限公司');assert.equal(s.monitor.snapshot().records[0].matchedName,company.name);assert.equal(s.monitor.ingest(c.id,site.id,result).newCount,0);
});
test('移除网站停止检查而保留历史和来源名称，恢复备份包含网站配置',t=>{
  const s=fixture(t),c=s.monitor.save(company),site=s.monitor.websites.save({name:'订阅来源',url:'https://law.example.com/',type:'rss'});s.monitor.ingest(c.id,site.id,parseCustom(rss,site,company));
  const b=s.backup();s.monitor.websites.remove(site.id);assert.equal(s.monitor.websites.all().length,4);assert.equal(s.monitor.snapshot().records[0].sourceName,'订阅来源');assert.equal(s.monitor.company(c.id).sourceIds.includes(site.id),false);
  s.restore(b);assert.equal(s.monitor.websites.get(site.id).deleted,false);assert.equal(s.monitor.snapshot().records.length,1);assert.equal(s.monitor.websites.get(site.id).config.queryUrl,site.url);
  assert.throws(()=>s.monitor.websites.remove('announcements'),/内置网站/);
});
test('取消当前检查及时释放执行锁，不记录查询失败；可继续下一轮',async t=>{
  const s=fixture(t);s.monitor.save(company);let entered;const started=new Promise(r=>entered=r);
  const engine=new MonitorEngine(s,{adapters:{announcements:async(_c,{signal})=>{entered();await new Promise((_resolve,reject)=>signal.addEventListener('abort',()=>reject(new Error('aborted')),{once:true}));},bankruptcy:async()=>({total:0,scanned:0,records:[]})}});
  const running=engine.run();await started;engine.cancel();await running;assert.equal(engine.busy,false);assert.equal(s.monitor.snapshot().runs.length,0);
  engine.adapters.announcements=async()=>({total:0,scanned:0,records:[]});assert.equal((await engine.run()).length,2);
});
test('1.1版旧备份转换后保留公司与记录并补齐网站与关联状态',t=>{
  const s=fixture(t),c=s.monitor.save(company);s.monitor.ingest(c.id,'announcements',{total:1,scanned:1,records:[{sourceKey:'123456789012',url:'https://rmfygg.court.gov.cn/web/rmfyportal/noticedetail?paramStr=123456789012',title:company.name,excerpt:'公告文本',publishedAt:'2026-10-11'}]});
  const b=s.backup();b.version=2;delete b.data.watch_websites;for(const row of b.data.watch_companies)for(const col of ['aliases','industry','address','contact','website','tags','updatedAt'])delete row[col];for(const row of b.data.watch_sources)delete row.enabled;for(const row of b.data.watch_records){delete row.matchedName;delete row.sourceOrigin;}
  s.restore(b);assert.equal(s.monitor.websites.all().length,4);assert.equal(s.monitor.company(c.id).sourceIds.length,4);assert.equal(s.monitor.snapshot().records[0].matchedName,company.name);
});
