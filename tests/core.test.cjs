const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const http=require('node:http');
const {Store}=require('../src/store.cjs');
const {dueReminders,calendar}=require('../src/reminders.cjs');
const {parseChineseTime,offline,validateEndpoint,validateActions,chat}=require('../src/agent.cjs');
function fixture(t){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lvban-test-'));const s=new Store(dir);t.after(()=>{s.close();fs.rmSync(dir,{recursive:true,force:true});});return s;}
function addCase(s,title='案件A'){return s.saveCase({title,client:'甲公司'});}
test('案件、事件、提醒持久化，并拒绝不存在的案件',t=>{
  const s=fixture(t),c=addCase(s);
  s.saveEvent({caseId:c.id,title:'沟通',happenedAt:'2026-10-11T09:00:00+08:00',details:'核对证据'});
  const r=s.saveReminder({caseId:c.id,title:'提交材料',dueAt:'2026-10-12T09:00:00+08:00',leadMinutes:60});
  assert.equal(s.snapshot().events.length,1);assert.equal(s.snapshot().reminders[0].dueAt,'2026-10-12T01:00:00.000Z');
  assert.throws(()=>s.saveEvent({caseId:'none',title:'x',happenedAt:'2026-10-11T09:00:00Z'}),/有效案件/);
  assert.throws(()=>s.saveReminder({title:'x',dueAt:'bad'}),/有效日期/);
  assert.throws(()=>s.saveReminder({title:'x',dueAt:r.dueAt,leadMinutes:-1}),/提前提醒/);
  const reopened=new Store(s.dir);assert.equal(reopened.snapshot().cases[0].id,c.id);reopened.close();
});
test('提前、到期、睡眠错过的提醒均只通知一次，完成后不再通知',t=>{
  const s=fixture(t),now=Date.parse('2026-10-11T10:00:00Z');
  const r=s.saveReminder({title:'节点',dueAt:new Date(now+3600000).toISOString(),leadMinutes:60});
  assert.equal(dueReminders(s.snapshot().reminders,now)[0].phase,'advance');
  s.recordNotification(r,'advance',new Date(now));
  assert.equal(dueReminders(s.snapshot().reminders,now).length,0);
  assert.equal(dueReminders(s.snapshot().reminders,now+3600000)[0].phase,'due');
  s.recordNotification(r,'due',new Date(now+3600000));
  assert.equal(dueReminders(s.snapshot().reminders,now+7200000).length,0);
  assert.equal(s.recordNotification(r,'due'),null);
  const missed=s.saveReminder({title:'休眠错过',dueAt:new Date(now-100000).toISOString(),leadMinutes:60});
  assert.equal(dueReminders([missed],now)[0].phase,'due');
  s.reminderState(missed.id,'done');assert.equal(dueReminders(s.snapshot().reminders,now).length,0);
});
test('延后通知保留原截止时间，15分钟后再次提醒且去重',t=>{
  const s=fixture(t);const r=s.saveReminder({title:'期限',dueAt:new Date(Date.now()-100000).toISOString(),leadMinutes:60});
  s.recordNotification(r,'due');s.reminderState(r.id,'snooze');
  let saved=s.snapshot().reminders[0];assert.equal(saved.dueAt,r.dueAt);
  assert.equal(dueReminders([saved],Date.now()).length,0);
  const later=Date.parse(saved.snoozeUntil);assert.equal(dueReminders([saved],later)[0].phase,'snooze');
  s.recordNotification(saved,'snooze',new Date(later));saved=s.snapshot().reminders[0];
  assert.equal(dueReminders([saved],later+1000).length,0);
  s.reminderState(r.id,'snooze');assert.equal(s.snapshot().reminders[0].notified&4,0);
});
test('中文时间使用北京时间，拒绝歧义、非法日期与缺少时刻',()=>{
  const now=new Date('2026-10-11T16:30:00Z'); // 北京 10 月 12 日
  assert.equal(parseChineseTime('明天下午3点',now),'2026-10-13T07:00:00.000Z');
  assert.equal(parseChineseTime('明天下午3:00',now),'2026-10-13T07:00:00.000Z');
  assert.equal(parseChineseTime('昨天上午9点',now),'2026-10-11T01:00:00.000Z');
  assert.equal(parseChineseTime('后天上午九点半',now),'2026-10-14T01:30:00.000Z');
  assert.equal(parseChineseTime('2026年12月1日 09:45',now),'2026-12-01T01:45:00.000Z');
  assert.equal(parseChineseTime('下周一上午9点',now),'2026-10-19T01:00:00.000Z');
  assert.equal(parseChineseTime('2026年2月30日9点',now),null);
  assert.equal(parseChineseTime('明天25:00',now),null);
  assert.equal(parseChineseTime('明天提交证据',now),null);
});
test('离线自然语言只提出草稿，不修改事实或期限',t=>{
  const s=fixture(t),c=addCase(s),now=new Date('2026-10-11T01:00:00Z');
  const result=offline('提醒我明天下午3点提交材料',c.id,s,now);
  assert.equal(result.actions[0].dueAt,'2026-10-12T07:00:00.000Z');assert.equal(s.snapshot().reminders.length,0);
  assert.equal(offline('记录：与客户沟通',null,s,now).actions.length,0);
  assert.equal(offline('记录：与客户沟通',c.id,s,now).actions[0].caseId,c.id);
});
test('材料关键词检索按案件隔离，重复附件去重，保留页码来源',t=>{
  const s=fixture(t),a=addCase(s),b=addCase(s,'案件B');const bytes=Buffer.from('付款约定');
  s.addDocument({caseId:a.id,name:'合同.pdf',ext:'.pdf'},bytes,[{page:2,text:'工程款付款期限为验收后十日。'}]);
  const r=s.addDocument({caseId:a.id,name:'合同.pdf',ext:'.pdf'},bytes,[{page:2,text:'工程款付款期限为验收后十日。'}]);
  assert.equal(r.duplicate,true);
  s.addDocument({caseId:b.id,name:'B合同.txt',ext:'.txt'},Buffer.from('秘密'),[{page:null,text:'工程款内部秘密'}]);
  const hits=s.retrieve('付款期限',a.id);assert.equal(hits.length,1);assert.equal(hits[0].page,2);
  assert.ok(!hits[0].text.includes('秘密'));assert.equal(s.retrieve('付款',null).length,0);
});
test('备份完整恢复附件与事件；设置和密钥不随备份传递',t=>{
  const s=fixture(t),c=addCase(s);s.setSetting('ai',{provider:'off',secret:'不应导出'});
  s.saveEvent({caseId:c.id,title:'事件',happenedAt:'2026-10-11T09:00:00Z'});
  s.addDocument({caseId:c.id,name:'证据.txt',ext:'.txt'},Buffer.from('付款凭证'),[{page:null,text:'付款凭证'}]);
  const backup=s.backup();assert.ok(!JSON.stringify(backup).includes('不应导出'));
  const before=s.snapshot();addCase(s,'临时案件');s.restore(backup);
  assert.equal(s.snapshot().cases.length,before.cases.length);assert.equal(s.snapshot().events.length,1);
  assert.equal(s.retrieve('付款',c.id)[0].text,'付款凭证');assert.equal(s.snapshot().ai.secret,'不应导出');
  const hostile=structuredClone(backup);hostile.files[0].filename='../escape.txt';
  assert.throws(()=>s.restore(hostile),/文件名异常/);assert.equal(s.snapshot().cases.length,1);
  const corrupt=structuredClone(backup);corrupt.files[0].base64=Buffer.from('变更内容').toString('base64');assert.throws(()=>s.restore(corrupt),/校验/);
});
test('恢复中数据库校验失败时回滚，不损坏现有附件',t=>{
  const s=fixture(t),c=addCase(s);const d=s.addDocument({caseId:c.id,name:'原件.txt',ext:'.txt'},Buffer.from('原件'),[{page:null,text:'原件'}]);
  const backup=s.backup();backup.data.documents[0].caseId='不存在';
  assert.throws(()=>s.restore(backup));assert.equal(s.snapshot().cases[0].id,c.id);
  assert.equal(fs.readFileSync(path.join(s.dir,'files',s.document(d.id).filename),'utf8'),'原件');
});
test('远程连接需要显式发送许可和HTTPS；模型动作限制在当前案件',()=>{
  assert.throws(()=>validateEndpoint({baseUrl:'https://example.com/v1'}),/确认允许/);
  assert.throws(()=>validateEndpoint({baseUrl:'http://example.com/v1',cloudConsent:true}),/HTTPS/);
  assert.equal(validateEndpoint({baseUrl:'http://127.0.0.1:11434'}).hostname,'127.0.0.1');
  assert.throws(()=>validateEndpoint({baseUrl:'https://key:secret@example.com',cloudConsent:true}),/认证信息/);
  const actions=validateActions([{type:'reminder',title:'测试',caseId:'其他案件',dueAt:'2026-10-12T09:00:00+08:00'},{type:'event',title:'x',happenedAt:'不确定'},{type:'delete',title:'删除'}],'当前案件');
  assert.equal(actions.length,1);assert.equal(actions[0].caseId,'当前案件');
});
test('兼容模型接口端到端：检索、合法引用、草稿与对话持久化',async t=>{
  const s=fixture(t),a=addCase(s),b=addCase(s,'其他案件');
  s.addDocument({caseId:a.id,name:'合同.txt',ext:'.txt'},Buffer.from('验收'),[{page:null,text:'付款在验收后十日完成。'}]);
  s.addDocument({caseId:b.id,name:'秘密.txt',ext:'.txt'},Buffer.from('秘密'),[{page:null,text:'付款秘密不可串案。'}]);
  let request;
  const server=http.createServer((req,res)=>{let body='';req.on('data',d=>body+=d);req.on('end',()=>{request={url:req.url,body:JSON.parse(body),auth:req.headers.authorization};res.setHeader('Content-Type','application/json');res.end(JSON.stringify({choices:[{message:{content:JSON.stringify({answer:'验收后十日付款 [D1]',citations:['D1','D99'],actions:[{type:'reminder',title:'核对付款凭证',dueAt:'2026-10-12T09:00:00+08:00'}]})}}]}));});});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>server.close());
  s.setSetting('ai',{provider:'compatible',model:'mock',baseUrl:`http://127.0.0.1:${server.address().port}/v1`,cloudConsent:false});
  const result=await chat(s,{text:'核对付款约定，并提醒我明天9点核对付款凭证',caseId:a.id},'test-secret');
  assert.equal(request.url,'/v1/chat/completions');assert.equal(request.auth,'Bearer test-secret');
  assert.ok(!JSON.stringify(request.body).includes('不可串案'));
  assert.equal(result.message.meta.sources.length,1);assert.equal(result.message.meta.actions.length,1);
  assert.equal(s.snapshot().reminders.length,0);assert.equal(s.messages(a.id).length,2);
  assert.equal(s.messages(b.id).length,0);assert.ok(!JSON.stringify(s.backup()).includes('test-secret'));
});
test('ICS 输出保留 UTC 时间与提前提醒，转义内容并折行',()=>{
  const text=calendar([{id:'x',title:'提交材料,核验;一次\n内容',dueAt:'2026-10-12T09:00:00+08:00',notes:'核对\\原件',leadMinutes:60,status:'pending'},{id:'done',title:'已完成',dueAt:'2026-10-12T09:00:00Z',status:'done'}]);
  assert.ok(text.includes('DTSTART:20261012T010000Z'));assert.ok(text.includes('TRIGGER:-PT60M'));
  assert.ok(text.includes('材料\\,核验\\;一次\\n内容'));assert.ok(!text.includes('UID:done'));
  assert.ok(text.split('\r\n').every(line=>Buffer.byteLength(line)<=75));
});
test('真实PDF与DOCX材料提取，保留PDF页号并读取中文Word文本',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lvban-doc-test-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const {fixtures}=require('./document-fixtures.cjs');const files=await fixtures(dir);
  const {extractDocument}=require('../src/documents.cjs');
  const pdf=await extractDocument(files.pdf);assert.equal(pdf.pages[0].page,1);assert.ok(pdf.pages[0].text.includes('Payment due after acceptance.'));
  const docx=await extractDocument(files.docx);assert.ok(docx.pages[0].text.includes('合同付款凭证测试'));
});
