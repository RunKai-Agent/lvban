const { DatabaseSync } = require('node:sqlite');
const { randomUUID, createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { migrate, MonitorRepository } = require('./monitor.cjs');
const {TEXT_FIELDS,normalizeDetails,readDetails,legacyDetails}=require('./case-details.cjs');

const CASE_KINDS = ['民商事', '刑事', '行政', '劳动', '仲裁', '非诉', '法律顾问', '其他'];
const EVENT_TYPES = ['沟通', '立案', '开庭', '取证', '文书', '收款', '送达', '其他'];
const PRIORITIES = ['普通', '重要', '紧急'];
const clean = (v, max = 20000) => String(v ?? '').trim().slice(0, max);
function required(v, label, max = 300) {
  const s = clean(v, max);
  if (!s) throw new Error(`${label}不能为空`);
  return s;
}
function dateISO(v, label) {
  if (typeof v !== 'string' || !/T.*(?:Z|[+-]\d\d:\d\d)$/.test(v) || !Number.isFinite(Date.parse(v))) throw new Error(`${label}需包含有效日期、时间和时区`);
  return new Date(v).toISOString();
}
function tokens(text) {
  const s = String(text).toLowerCase();
  const out = new Set(s.match(/[a-z0-9]{2,}/g) || []);
  for (const word of s.match(/[\u4e00-\u9fff]+/g) || []) {
    if (word.length === 1) out.add(word);
    for (let i = 0; i < word.length - 1; i++) out.add(word.slice(i, i + 2));
  }
  return [...out].slice(0, 120);
}
function splitText(text, page = null) {
  const paras = String(text).replace(/\r\n/g, '\n').split(/\n\s*\n/).filter(x => x.trim());
  const chunks = [];
  for (const para of paras) {
    for (let start = 0; start < para.length; start += 1000) {
      chunks.push({ text: para.slice(start, start + 1200).trim(), page });
    }
  }
  return chunks;
}
class Store {
  constructor(dir) {
    this.dir = dir;
    fs.mkdirSync(dir, { recursive: true });
    this.db = new DatabaseSync(path.join(dir, 'lvban.sqlite'));
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS cases(id TEXT PRIMARY KEY,title TEXT NOT NULL,client TEXT,kind TEXT,stage TEXT,number TEXT,opponent TEXT,court TEXT,notes TEXT,status TEXT NOT NULL,createdAt TEXT,updatedAt TEXT);
      CREATE TABLE IF NOT EXISTS events(id TEXT PRIMARY KEY,caseId TEXT NOT NULL REFERENCES cases(id),title TEXT NOT NULL,happenedAt TEXT,type TEXT,details TEXT,nextStep TEXT,createdAt TEXT);
      CREATE TABLE IF NOT EXISTS reminders(id TEXT PRIMARY KEY,caseId TEXT REFERENCES cases(id),title TEXT NOT NULL,dueAt TEXT NOT NULL,leadMinutes INTEGER,priority TEXT,notes TEXT,status TEXT,notified INTEGER DEFAULT 0,snoozeUntil TEXT,createdAt TEXT);
      CREATE TABLE IF NOT EXISTS documents(id TEXT PRIMARY KEY,caseId TEXT NOT NULL REFERENCES cases(id),name TEXT,ext TEXT,filename TEXT,hash TEXT,size INTEGER,characters INTEGER,createdAt TEXT);
      CREATE TABLE IF NOT EXISTS chunks(id TEXT PRIMARY KEY,documentId TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,ordinal INTEGER,page INTEGER,text TEXT);
      CREATE TABLE IF NOT EXISTS messages(id TEXT PRIMARY KEY,caseId TEXT,role TEXT,content TEXT,meta TEXT,createdAt TEXT);
      CREATE TABLE IF NOT EXISTS notifications(id TEXT PRIMARY KEY,reminderId TEXT REFERENCES reminders(id) ON DELETE CASCADE,phase TEXT,message TEXT,createdAt TEXT,read INTEGER DEFAULT 0);
      CREATE TABLE IF NOT EXISTS audit(id TEXT PRIMARY KEY,action TEXT,entityId TEXT,createdAt TEXT);
      CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT);
      PRAGMA user_version=1;`);
    if (!this.db.prepare('PRAGMA table_info(reminders)').all().some(c => c.name === 'snoozeUntil')) this.db.exec('ALTER TABLE reminders ADD COLUMN snoozeUntil TEXT');
    migrate(this.db);
    this.monitor = new MonitorRepository(this);
    const addedDetails=!this.db.prepare('PRAGMA table_info(cases)').all().some(c=>c.name==='details');
    if(addedDetails){
      this.db.exec("ALTER TABLE cases ADD COLUMN details TEXT NOT NULL DEFAULT '{}'");
      this.enrichLegacyCases();
    }
    this.db.exec('PRAGMA user_version=4');
    fs.mkdirSync(path.join(dir, 'files'), { recursive: true });
  }
  close() { this.db.close(); }
  audit(action, id) { this.db.prepare('INSERT INTO audit VALUES(?,?,?,?)').run(randomUUID(), action, id, new Date().toISOString()); }
  transaction(fn) {
    if(this.db.isTransaction){const name='nested_'+randomUUID().replace(/-/g,'');this.db.exec('SAVEPOINT '+name);try{const r=fn();this.db.exec('RELEASE '+name);return r;}catch(e){this.db.exec('ROLLBACK TO '+name);this.db.exec('RELEASE '+name);throw e;}}
    this.db.exec('BEGIN IMMEDIATE');
    try { const r = fn(); this.db.exec('COMMIT'); return r; } catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }
  getCase(id) { const row=this.db.prepare('SELECT * FROM cases WHERE id=?').get(id);return row?{...row,details:readDetails(row.details)}:undefined; }
  enrichLegacyCases(){
    const reminders=this.db.prepare('SELECT * FROM reminders').all(),events=this.db.prepare('SELECT * FROM events').all();let count=0;
    this.transaction(()=>{for(const c of this.db.prepare("SELECT * FROM cases WHERE details='{}' OR details IS NULL").all()){const result=legacyDetails(c,reminders,events);this.db.prepare('UPDATE cases SET details=?,number=?,court=? WHERE id=?').run(JSON.stringify(result.details),result.number,result.court,c.id);count++;}if(count)this.audit('整理案件档案细节',String(count));});return count;
  }
  assertCase(id, optional = false) {
    if (!id && optional) return null;
    if (!id || !this.getCase(id)) throw new Error('请选择有效案件');
    return id;
  }
  saveCase(data) {
    if(data.details!==undefined&&(!data.details||typeof data.details!=='object'||Array.isArray(data.details)))throw new Error('案件细节格式无效');
    const now = new Date().toISOString();
    const id = data.id || randomUUID();
    const old = data.id ? this.getCase(id) : null;
    if (data.id && !old) throw new Error('案件不存在');
    const input={...old,...data},detailInput={...(data.details||{})};for(const key of Object.keys(TEXT_FIELDS))if(data[key]!==undefined)detailInput[key]=data[key];
    const details=normalizeDetails(detailInput,old?.details||{});
    const value = { id, title: required(input.title, '案件名称'), client: clean(input.client, 300), kind: CASE_KINDS.includes(input.kind) ? input.kind : '民商事', stage: clean(input.stage, 100) || '接洽', number: clean(input.number, 150), opponent: clean(input.opponent, 300), court: clean(input.court, 300), notes: clean(input.notes), status: input.status === 'archived' ? 'archived' : 'active', createdAt: old?.createdAt || now, updatedAt: now };
    return this.transaction(()=>{
      for(const section of Object.values(details.sections))for(const docId of section.documentIds){const doc=this.document(docId);if(!doc||doc.caseId!==id)throw new Error('只能关联本案已导入的材料');}
      const previous=old?.details.importantDates||[],byId=new Map(previous.map(d=>[d.id,d]));for(const d of details.importantDates)d.reminderId=byId.get(d.id)?.reminderId||'';
      this.db.prepare('INSERT INTO cases(id,title,client,kind,stage,number,opponent,court,notes,status,createdAt,updatedAt,details) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,client=excluded.client,kind=excluded.kind,stage=excluded.stage,number=excluded.number,opponent=excluded.opponent,court=excluded.court,notes=excluded.notes,status=excluded.status,updatedAt=excluded.updatedAt,details=excluded.details').run(...Object.values(value),JSON.stringify(details));
      for(const d of details.importantDates){const prior=byId.get(d.id),r=prior?.reminderId?this.db.prepare('SELECT * FROM reminders WHERE id=? AND caseId=?').get(prior.reminderId,id):null;d.reminderId=r?.id||'';
        if(d.remind){const changed=!r||r.dueAt!==(d.reminderAt||d.at)||r.leadMinutes!==d.leadMinutes||value.title!==old?.title||['kind','title','dateText','notes'].some(k=>d[k]!==prior?.[k]);if(changed){const originalNotes=r?.notes?.split('\n\n【档案时间依据】')[0]||'',notes=originalNotes+(originalNotes?'\n\n':'')+'【档案时间依据】\n'+[d.title,d.dateText,d.notes,'案件档案中的已确认时间；未自动计算法定期限。'].filter(Boolean).join('\n');const saved=this.saveReminder({id:r?.id,caseId:id,title:`【${d.kind}】${value.title}`,dueAt:d.reminderAt||d.at,leadMinutes:d.leadMinutes,priority:d.kind==='保全到期'||d.kind==='上诉缴费'?'重要':'普通',notes});d.reminderId=saved.id;}if(r&&!prior.remind&&r.status==='done')this.reminderState(r.id,'pending');}
        else if(r&&r.status==='pending')this.reminderState(r.id,'done');
      }
      for(const d of previous.filter(d=>!details.importantDates.some(n=>n.id===d.id))){const r=d.reminderId?this.db.prepare('SELECT id,status FROM reminders WHERE id=? AND caseId=?').get(d.reminderId,id):null;if(r?.status==='pending')this.reminderState(r.id,'done');}
      this.db.prepare('UPDATE cases SET details=? WHERE id=?').run(JSON.stringify(details),id);this.audit(old?'编辑案件':'创建案件',id);return {...value,details};
    });
  }
  saveEvent(data) {
    const id = data.id || randomUUID();
    if (data.id && !this.db.prepare('SELECT id FROM events WHERE id=?').get(id)) throw new Error('事件不存在');
    const value = { id, caseId: this.assertCase(data.caseId), title: required(data.title, '事件名称'), happenedAt: dateISO(data.happenedAt, '发生时间'), type: EVENT_TYPES.includes(data.type) ? data.type : '其他', details: clean(data.details), nextStep: clean(data.nextStep, 2000), createdAt: new Date().toISOString() };
    this.db.prepare('INSERT OR REPLACE INTO events VALUES(?,?,?,?,?,?,?,?)').run(...Object.values(value));
    this.audit(data.id ? '编辑事件' : '记录事件', id);
    return value;
  }
  saveReminder(data) {
    const id = data.id || randomUUID();
    const old = data.id ? this.db.prepare('SELECT * FROM reminders WHERE id=?').get(id) : null;
    if (data.id && !old) throw new Error('提醒不存在');
    const lead = Number(data.leadMinutes ?? 60);
    if (!Number.isInteger(lead) || lead < 0 || lead > 43200) throw new Error('提前提醒需为 0 至 43200 分钟');
    const dueAt = dateISO(data.dueAt, '提醒时间');
    const scheduleChanged = old && (old.dueAt !== dueAt || old.leadMinutes !== lead);
    const value = { id, caseId: this.assertCase(data.caseId, true), title: required(data.title, '提醒标题'), dueAt, leadMinutes: lead, priority: PRIORITIES.includes(data.priority) ? data.priority : '普通', notes: clean(data.notes, 5000), status: old?.status || 'pending', notified: !scheduleChanged && old ? old.notified : 0, snoozeUntil: !scheduleChanged && old ? old.snoozeUntil : null, createdAt: old?.createdAt || new Date().toISOString() };
    return this.transaction(()=>{
      this.db.prepare('INSERT INTO reminders(id,caseId,title,dueAt,leadMinutes,priority,notes,status,notified,snoozeUntil,createdAt) VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET caseId=excluded.caseId,title=excluded.title,dueAt=excluded.dueAt,leadMinutes=excluded.leadMinutes,priority=excluded.priority,notes=excluded.notes,status=excluded.status,notified=excluded.notified,snoozeUntil=excluded.snoozeUntil').run(...Object.values(value));
      if(old?.caseId){const c=this.getCase(old.caseId);if(c){let changed=false;for(const d of c.details.importantDates)if(d.reminderId===id){if(old.caseId!==value.caseId){d.reminderId='';d.remind=false;}else{d.reminderAt=value.dueAt;d.leadMinutes=value.leadMinutes;if(scheduleChanged)d.reminderRule='manual';}changed=true;}if(changed)this.db.prepare('UPDATE cases SET details=? WHERE id=?').run(JSON.stringify(c.details),c.id);}}
      this.audit(old?'编辑提醒':'创建提醒',id);return value;
    });
  }
  reminderState(id, action, options = {}) {
    const r = this.db.prepare('SELECT * FROM reminders WHERE id=?').get(id);
    if (!r) throw new Error('提醒不存在');
    let until;
    if (action === 'snooze') {
      if(r.status !== 'pending')throw new Error('已完成事项请先重新打开，再安排提醒');
      if(options.until)until=dateISO(options.until,'再次提醒时间');
      else {const minutes=Number(options.minutes ?? 15);if(!Number.isInteger(minutes)||minutes<1||minutes>43200)throw new Error('再次提醒间隔应为1至43200分钟（最多30天）');until=new Date(Date.now()+minutes*60000).toISOString();}
      const delay=Date.parse(until)-Date.now();if(delay<=0||delay>30*86400000)throw new Error('再次提醒时间应在未来30天内');
    }
    this.transaction(()=>{
      if (action === 'done' || action === 'pending') this.db.prepare('UPDATE reminders SET status=?,notified=0,snoozeUntil=NULL WHERE id=?').run(action, id);
      else if (action === 'snooze') this.db.prepare('UPDATE reminders SET snoozeUntil=?,notified=notified&3 WHERE id=?').run(until, id);
      else if (action === 'delete') {this.db.prepare('DELETE FROM reminders WHERE id=?').run(id);const c=r.caseId?this.getCase(r.caseId):null;if(c){for(const d of c.details.importantDates)if(d.reminderId===id){d.reminderId='';d.remind=false;}this.db.prepare('UPDATE cases SET details=? WHERE id=?').run(JSON.stringify(c.details),c.id);}}
      else throw new Error('不支持的提醒操作');
      if(action==='done'||action==='snooze')this.db.prepare('UPDATE notifications SET read=1 WHERE reminderId=?').run(id);
      this.audit(`提醒:${action}`, id);
    });
    return this.db.prepare('SELECT * FROM reminders WHERE id=?').get(id)||null;
  }
  deleteEvent(id) { this.db.prepare('DELETE FROM events WHERE id=?').run(id); this.audit('删除事件', id); }
  setting(key, fallback = null) { const r = this.db.prepare('SELECT value FROM settings WHERE key=?').get(key); return r ? JSON.parse(r.value) : fallback; }
  setSetting(key, value) { this.db.prepare('INSERT OR REPLACE INTO settings VALUES(?,?)').run(key, JSON.stringify(value)); }
  snapshot() {
    return {
      cases: this.db.prepare('SELECT * FROM cases ORDER BY updatedAt DESC').all().map(c=>({...c,details:readDetails(c.details)})),
      events: this.db.prepare('SELECT * FROM events ORDER BY happenedAt DESC').all(),
      reminders: this.db.prepare('SELECT * FROM reminders ORDER BY dueAt').all(),
      documents: this.db.prepare('SELECT * FROM documents ORDER BY createdAt DESC').all().map(({ filename, ...r }) => ({...r,storagePath:path.join(this.dir,'files',filename)})),
      notifications: this.db.prepare('SELECT * FROM notifications ORDER BY createdAt DESC LIMIT 100').all(),
      monitor: this.monitor.snapshot(),
      settings: this.setting('preferences', { closeToTray: true, login: false }),
      ai: this.setting('ai', { provider: 'off', baseUrl: 'http://127.0.0.1:11434', model: 'qwen3:8b', cloudConsent: false })
    };
  }
  addDocument(data, source, pages) {
    this.assertCase(data.caseId);
    const hash = createHash('sha256').update(source).digest('hex');
    const exists = this.db.prepare('SELECT * FROM documents WHERE caseId=? AND hash=?').get(data.caseId, hash);
    if (exists) return { ...exists, duplicate: true };
    const id = randomUUID();
    const ext = data.ext.toLowerCase();
    if (!['.txt', '.md', '.docx', '.pdf'].includes(ext)) throw new Error('不支持的材料格式');
    const filename = id + ext;
    const list = pages.flatMap(p => splitText(p.text, p.page));
    if (list.length > 15000) throw new Error('材料文本过大，请拆分后导入');
    const characters = pages.reduce((sum, p) => sum + p.text.length, 0);
    fs.writeFileSync(path.join(this.dir, 'files', filename), source, { flag: 'wx' });
    try {
      this.transaction(() => {
        this.db.prepare('INSERT INTO documents VALUES(?,?,?,?,?,?,?,?,?)').run(id, data.caseId, required(data.name, '文件名', 500), ext, filename, hash, source.length, characters, new Date().toISOString());
        const stmt = this.db.prepare('INSERT INTO chunks VALUES(?,?,?,?,?)');
        list.forEach((c, i) => stmt.run(randomUUID(), id, i + 1, c.page, c.text));
        this.audit('导入材料', id);
      });
    } catch (e) { fs.unlinkSync(path.join(this.dir, 'files', filename)); throw e; }
    return { id, characters, chunks: list.length };
  }
  document(id) { return this.db.prepare('SELECT * FROM documents WHERE id=?').get(id); }
  documentChunks(id) { return this.db.prepare('SELECT ordinal,page,text FROM chunks WHERE documentId=? ORDER BY ordinal').all(id); }
  deleteDocument(id) {
    const doc = this.document(id);
    if (!doc) return;
    this.transaction(()=>{const c=this.getCase(doc.caseId);if(c){for(const section of Object.values(c.details.sections))section.documentIds=section.documentIds.filter(value=>value!==id);this.db.prepare('UPDATE cases SET details=? WHERE id=?').run(JSON.stringify(c.details),c.id);}this.db.prepare('DELETE FROM documents WHERE id=?').run(id);});
    fs.rmSync(path.join(this.dir, 'files', doc.filename), { force: true });
    this.audit('删除材料', id);
  }
  retrieve(query, caseId, limit = 8) {
    if (!caseId) return [];
    this.assertCase(caseId);
    const terms = tokens(query);
    const rows = this.db.prepare('SELECT c.*,d.name FROM chunks c JOIN documents d ON d.id=c.documentId WHERE d.caseId=? ORDER BY d.createdAt DESC,c.ordinal LIMIT 20000').all(caseId);
    return rows.map(r => {
      const s = (r.name + ' ' + r.text).toLowerCase();
      return { ...r, score: terms.reduce((score, t) => score + (s.includes(t) ? 1 : 0), 0) };
    }).filter(r => r.score > 0).sort((a, b) => b.score - a.score).slice(0, limit).map((r, i) => ({ sourceId: `D${i + 1}`, documentId: r.documentId, name: r.name, page: r.page, ordinal: r.ordinal, text: r.text, score: r.score }));
  }
  messages(caseId) {
    return this.db.prepare('SELECT * FROM messages WHERE caseId IS ? ORDER BY rowid DESC LIMIT 60').all(caseId || null).reverse().map(r => ({ ...r, meta: JSON.parse(r.meta || '{}') }));
  }
  addMessage(caseId, role, content, meta = {}) {
    const r = { id: randomUUID(), caseId: caseId || null, role, content: clean(content, 80000), meta, createdAt: new Date().toISOString() };
    this.db.prepare('INSERT INTO messages VALUES(?,?,?,?,?,?)').run(r.id, r.caseId, r.role, r.content, JSON.stringify(meta), r.createdAt);
    return r;
  }
  clearMessages(caseId) { this.db.prepare('DELETE FROM messages WHERE caseId IS ?').run(caseId || null); }
  recordNotification(r, phase, now = new Date()) {
    if(!['advance','due','snooze'].includes(phase))throw new Error('提醒阶段无效');
    return this.transaction(() => {
      const flag = phase === 'due' ? 2 : phase === 'snooze' ? 4 : 1;
      const current = this.db.prepare('SELECT status,notified FROM reminders WHERE id=?').get(r.id);
      if (!current || current.status !== 'pending' || (current.notified & flag)) return null;
      const id = randomUUID();
      const message = `${phase === 'due' ? '已到期' : phase === 'snooze' ? '再次提醒' : '即将到期'}：${r.title}`;
      this.db.prepare('INSERT INTO notifications VALUES(?,?,?,?,?,0)').run(id, r.id, phase, message, now.toISOString());
      const flagToSave=phase==='due'?3:phase==='snooze'?4|(now.getTime()>=Date.parse(r.dueAt)?3:now.getTime()>=Date.parse(r.dueAt)-r.leadMinutes*60000?1:0):1;
      this.db.prepare('UPDATE reminders SET notified=notified|? WHERE id=?').run(flagToSave, r.id);
      return { id, reminderId: r.id, message, phase };
    });
  }
  readNotifications() { this.db.exec('UPDATE notifications SET read=1'); }
  backup() {
    const tables = ['cases', 'events', 'reminders', 'documents', 'chunks', 'messages', 'notifications', 'audit', 'watch_companies', 'watch_websites', 'watch_sources', 'watch_records', 'watch_runs'];
    const data = {};
    for (const t of tables) data[t] = this.db.prepare(`SELECT * FROM ${t}`).all();
    const files = data.documents.map(d => ({ filename: d.filename, base64: fs.readFileSync(path.join(this.dir, 'files', d.filename)).toString('base64') }));
    return { format: 'lvban-backup', version: 4, createdAt: new Date().toISOString(), data, files };
  }
  restore(backup) {
    if (backup?.format !== 'lvban-backup' || ![1,2,3,4].includes(backup.version) || !backup.data || !Array.isArray(backup.files)) throw new Error('不是有效的律伴备份');
    backup = structuredClone(backup);
    const monitorTables = ['watch_companies', 'watch_websites', 'watch_sources', 'watch_records', 'watch_runs'];
    if (backup.version === 1) for (const t of monitorTables) backup.data[t] = [];
    if (backup.version < 3) {
      backup.data.watch_websites = this.db.prepare('SELECT * FROM watch_websites WHERE builtin=1').all();
      for (const c of backup.data.watch_companies) Object.assign(c,{aliases:'[]',industry:'',address:'',contact:'',website:'',tags:'',updatedAt:c.createdAt});
      for (const s of backup.data.watch_sources) s.enabled=1;
      for (const r of backup.data.watch_records) Object.assign(r,{matchedName:backup.data.watch_companies.find(c=>c.id===r.companyId)?.name||'',sourceOrigin:new URL(r.url).origin});
    }
    const tables = ['cases', 'events', 'reminders', 'documents', 'chunks', 'messages', 'notifications', 'audit', ...monitorTables];
    const maxRows = { cases: 10000, events: 100000, reminders: 100000, documents: 20000, chunks: 300000, messages: 100000, notifications: 100000, audit: 200000, watch_companies:500, watch_websites:200, watch_sources:100000, watch_records:100000, watch_runs:10000 };
    for (const t of tables) if (!Array.isArray(backup.data[t]) || backup.data[t].length > maxRows[t]) throw new Error(`备份中的 ${t} 数据异常`);
    for(const c of backup.data.cases)c.details=backup.version<4&&!c.details?'{}':JSON.stringify(readDetails(c.details||'{}'));
    const blobs = new Map();
    for (const f of backup.files) {
      if (!/^[0-9a-f-]{36}\.(txt|md|docx|pdf)$/.test(f.filename) || typeof f.base64 !== 'string') throw new Error('备份文件名异常');
      const bytes = Buffer.from(f.base64, 'base64');
      if (bytes.length > 25 * 1024 * 1024) throw new Error('备份附件过大');
      blobs.set(f.filename, bytes);
    }
    for (const d of backup.data.documents) {
      const bytes = blobs.get(d.filename);
      if (!bytes || createHash('sha256').update(bytes).digest('hex') !== d.hash) throw new Error('备份材料缺失或校验不通过');
    }
    for(const c of backup.data.cases)for(const section of Object.values(readDetails(c.details).sections))for(const id of section.documentIds)if(!backup.data.documents.some(d=>d.id===id&&d.caseId===c.id))throw new Error('事项关联的材料缺失或属于其他案件');
    for (const e of backup.data.events) dateISO(e.happenedAt, '事件时间');
    for (const r of backup.data.reminders) { dateISO(r.dueAt, '提醒时间'); if (!['pending','done'].includes(r.status)) throw new Error('提醒状态异常'); }
    for(const c of backup.data.cases)for(const d of readDetails(c.details).importantDates)if(d.reminderId&&!backup.data.reminders.some(r=>r.id===d.reminderId&&r.caseId===c.id))throw new Error('案件时间的关联提醒缺失或属于其他案件');
    const {publicURL,normalizeWebsite}=require('./websites.cjs');
    for (const s of backup.data.watch_websites) { const builtin=s.builtin?this.monitor.websites.all(true).find(x=>x.id===s.id&&x.builtin):null; if(s.builtin&&!builtin)throw new Error('备份中的内置网站异常');normalizeWebsite({...s,config:JSON.parse(s.config)},builtin); }
    for (const r of backup.data.watch_records) { publicURL(r.url); if(!backup.data.watch_websites.some(s=>s.id===r.sourceId)||new URL(r.url).origin!==new URL(publicURL(r.sourceOrigin)).origin) throw new Error('备份记录来源异常'); }
    for (const c of backup.data.watch_companies) if (!c.name || c.name.length > 200 || ![0,1].includes(c.enabled)) throw new Error('关注公司数据异常');
    for (const c of backup.data.watch_companies) {const a=JSON.parse(c.aliases||'[]');if(!Array.isArray(a)||a.length>5||a.some(x=>typeof x!=='string'||x.length>200))throw new Error('公司别名数据异常');}
    const staging = path.join(this.dir, 'restore-' + randomUUID());
    const filesDir = path.join(this.dir, 'files');
    const oldDir = path.join(this.dir, 'files-old-' + randomUUID());
    fs.mkdirSync(staging);
    try {
      for (const d of backup.data.documents) fs.writeFileSync(path.join(staging, d.filename), blobs.get(d.filename));
      this.db.exec('BEGIN IMMEDIATE');
      try {
        for (const t of [...tables].reverse()) this.db.exec(`DELETE FROM ${t}`);
        for (const t of tables) {
          const cols = this.db.prepare(`PRAGMA table_info(${t})`).all().map(x => x.name);
          const stmt = this.db.prepare(`INSERT INTO ${t}(${cols.join(',')}) VALUES(${cols.map(() => '?').join(',')})`);
          for (const row of backup.data[t]) stmt.run(...cols.map(c => row[c] ?? null));
        }
        fs.renameSync(filesDir, oldDir);
        try { fs.renameSync(staging, filesDir); } catch (e) { fs.renameSync(oldDir, filesDir); throw e; }
        try { this.db.exec('COMMIT'); } catch (e) { fs.renameSync(filesDir, staging); fs.renameSync(oldDir, filesDir); throw e; }
      } catch (e) { this.db.exec('ROLLBACK'); throw e; }
      fs.rmSync(oldDir, { recursive: true, force: true });
    } finally { fs.rmSync(staging, { recursive: true, force: true }); }
    this.audit('恢复备份', 'all');
    if(backup.version<4)this.enrichLegacyCases();
  }
}
module.exports = { Store, tokens, splitText, dateISO, CASE_KINDS, EVENT_TYPES, PRIORITIES };
