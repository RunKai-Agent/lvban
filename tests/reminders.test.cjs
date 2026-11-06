const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {Store}=require('../src/store.cjs');const {dueReminders}=require('../src/reminders.cjs');
function fixture(t){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lvban-reminder-'));const s=new Store(dir);t.after(()=>{s.close();fs.rmSync(dir,{recursive:true,force:true});});return s;}
test('任意再次提醒间隔持久化并保留截止时间，拒绝无效或已完成事项',t=>{
  const s=fixture(t),r=s.saveReminder({title:'可自定义间隔',dueAt:new Date(Date.now()-60000).toISOString(),leadMinutes:0});s.recordNotification(r,'due');
  const start=Date.now(),saved=s.reminderState(r.id,'snooze',{minutes:120});assert.equal(saved.dueAt,r.dueAt);assert.ok(Date.parse(saved.snoozeUntil)>=start+120*60000);assert.equal(dueReminders([saved],Date.now()).length,0);
  const reopen=new Store(s.dir);assert.equal(reopen.snapshot().reminders[0].snoozeUntil,saved.snoozeUntil);reopen.close();
  for(const minutes of [0,-1,1.5,43201,NaN])assert.throws(()=>s.reminderState(r.id,'snooze',{minutes}),/间隔/);
  assert.equal(s.snapshot().notifications[0].read,1);s.reminderState(r.id,'done');assert.throws(()=>s.reminderState(r.id,'snooze',{minutes:5}),/已完成/);assert.equal(dueReminders(s.snapshot().reminders,Date.now()+180*60000).length,0);
});
test('指定再次提醒时间校验未来范围及完整时区，通知后只发一次',t=>{
  const s=fixture(t),r=s.saveReminder({title:'指定再次时间',dueAt:new Date(Date.now()-60000).toISOString(),leadMinutes:0});s.recordNotification(r,'due');
  const future=new Date(Date.now()+3600000).toISOString(),saved=s.reminderState(r.id,'snooze',{until:future});assert.equal(saved.snoozeUntil,future);
  for(const until of ['2026-10-12T12:00','bad',new Date(Date.now()-1000).toISOString(),new Date(Date.now()+31*86400000).toISOString()])assert.throws(()=>s.reminderState(r.id,'snooze',{until}));
  const queue=dueReminders([saved],Date.parse(future));assert.equal(queue[0].phase,'snooze');s.recordNotification(saved,'snooze',new Date(future));assert.equal(dueReminders(s.snapshot().reminders,Date.parse(future)+1000).length,0);
});
test('提前通知再次提醒后仍会在原定截止时间发出到期通知',t=>{
  const s=fixture(t),now=Date.now(),r=s.saveReminder({title:'提前后仍需到期通知',dueAt:new Date(now+3600000).toISOString(),leadMinutes:60});s.recordNotification(r,'advance',new Date(now));
  const until=new Date(now+5*60000).toISOString(),saved=s.reminderState(r.id,'snooze',{until});assert.equal(dueReminders([saved],now+5*60000)[0].phase,'snooze');s.recordNotification(saved,'snooze',new Date(until));
  const after=s.snapshot().reminders[0];assert.equal(after.notified&2,0);assert.equal(dueReminders([after],now+6*60000).length,0);assert.equal(dueReminders([after],now+3600000)[0].phase,'due');s.recordNotification(after,'due',new Date(now+3600000));assert.equal(dueReminders(s.snapshot().reminders,now+3601000).length,0);
});
test('编辑事项保留通知历史和完成状态；只修改时间计划才重置提醒',t=>{
  const s=fixture(t),r=s.saveReminder({title:'编辑前',dueAt:new Date(Date.now()-60000).toISOString(),leadMinutes:0});s.recordNotification(r,'due');
  const updated=s.saveReminder({...r,title:'编辑后'});assert.equal(updated.notified,3);assert.equal(s.snapshot().notifications.length,1);assert.equal(dueReminders([updated]).length,0);
  s.reminderState(r.id,'done');assert.equal(s.saveReminder({...updated,notes:'完成后补充说明'}).status,'done');assert.equal(s.snapshot().notifications.length,1);s.reminderState(r.id,'pending');
  const replan=s.saveReminder({...updated,dueAt:new Date(Date.now()+3600000).toISOString()});assert.equal(replan.notified,0);assert.equal(s.snapshot().notifications.length,1);
});
