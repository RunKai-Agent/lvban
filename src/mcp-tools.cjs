const str=(description,maxLength=300,extra={})=>({type:'string',description,maxLength,...extra});
const id=str('先通过对应列表工具取得的记录 ID',100,{minLength:1});
const limit={type:'integer',minimum:1,maximum:100,description:'返回数量，默认50，最多100'};
const time=str('已与用户核对的完整日期时间，必须包含时区，如2026-10-12T15:00:00+08:00；禁止自动推定法定期限',60,{pattern:'^\\d{4}-\\d{2}-\\d{2}T.*(?:Z|[+-]\\d{2}:\\d{2})$'});
const tools=[];
function define(name,title,description,properties={},required=[],readOnly=true,openWorld=false){tools.push({name,title,description,inputSchema:{type:'object',properties,required,additionalProperties:false},annotations:{readOnlyHint:readOnly,destructiveHint:false,idempotentHint:readOnly,openWorldHint:openWorld}});}
define('lvban_status','律伴运行状态','查看本机律伴的案件数量、待办数量、每日诉讼监控时间、关注公司和各来源状态；不读取API密钥。');
define('lvban_list_cases','查询案件','按案件名称、客户、案号、法院、法官或待解决问题查询本机案件，返回ID。',{query:str('搜索关键词',200),status:{type:'string',enum:['active','archived','all']},limit});
define('lvban_get_case','查看案件及动态','读取选定案件的详情、最近20条事件、待办和材料目录。',{caseId:id},['caseId']);
define('lvban_create_case','建立案件','仅当用户明确要求建立案件时调用，保存后同步到律伴桌面工作台。',{title:str('案件名称',300,{minLength:1}),client:str('委托人'),kind:{type:'string',enum:['民商事','刑事','行政','劳动','仲裁','非诉','法律顾问','其他']},stage:str('办理阶段',100),number:str('案号',150),opponent:str('相对方'),court:str('法院或仲裁机构'),notes:str('案件背景',20000),issues:str('需要解决的问题',10000),judgeName:str('法官姓名',200),judgePhone:str('法官电话及分机',200),courtAddress:str('法院地址',1000),opponentSituation:str('对方情况',10000),preservationScope:str('保全财产及范围',3000),preservationNotes:str('保全现状与时间原文',5000)},['title'],false);
define('lvban_record_event','记录案件事件','仅当用户明确要求记录已发生事件时调用。需先查到案件ID并核对发生时间，不能把计划当作事实。',{caseId:id,title:str('事件标题',300,{minLength:1}),happenedAt:time,type:{type:'string',enum:['沟通','立案','开庭','取证','文书','收款','送达','其他']},details:str('事情经过',20000),nextStep:str('下一步',2000)},['caseId','title','happenedAt'],false);
define('lvban_create_reminder','添加桌面提醒','仅当用户明确要求提醒时调用，时间须包含日期、时刻和时区。由律伴托盘发送系统提醒；不自动计算法定期限。',{caseId:str('可选案件ID；省略则为独立待办',100),title:str('提醒事项',300,{minLength:1}),dueAt:time,leadMinutes:{type:'integer',minimum:0,maximum:43200,description:'提前提醒分钟数，默认60，0为仅到期提醒'},priority:{type:'string',enum:['普通','重要','紧急']},notes:str('时间依据与备注',5000)},['title','dueAt'],false);
define('lvban_list_reminders','查看待办提醒','查看未完成或已完成待办；可按案件和逾期筛选。',{caseId:str('案件ID，省略查询全部待办',100),status:{type:'string',enum:['pending','done','all']},overdueOnly:{type:'boolean'},limit});
define('lvban_complete_reminder','完成待办','仅当用户明确表示事项已完成时调用，按ID标记完成。',{reminderId:id},['reminderId'],false);
define('lvban_search_documents','检索案件材料','在用户指定案件中检索已导入的材料正文，返回文本片段、文档名及页码/片段号。关键词检索不等于全文审查。',{caseId:id,query:str('中文或英文检索关键词',1000,{minLength:1})},['caseId','query']);
define('lvban_list_watch_companies','查看关注公司','查看公司ID、工商全称、每日监控状态和官方来源覆盖范围。');
define('lvban_watch_company','关注或暂停公司','按工商全称添加关注公司，或按已有公司ID编辑备注、暂停/启用。新公司首次检查建立历史基线，不推送旧记录。',{companyId:str('已有公司ID，新增时省略',100),name:str('工商登记全称',200,{minLength:4}),creditCode:str('可选统一社会信用代码，仅供人工核验',18),notes:str('关注原因',2000),enabled:{type:'boolean'}},['name'],false);
define('lvban_check_litigation','检查公开诉讼动态','立即检查法院公告网和破产重整信息网。新增通知由律伴发送。首次发现不等于当天立案；访问失败不能判断为无诉讼；裁判文书与执行信息需人工核验。',{companyId:str('公司ID，省略检查全部启用公司',100)},[],false,true);
define('lvban_list_litigation_records','查询公开记录','查看关注公司的公开记录及可核验来源URL。可筛选公司、新增未读、来源，默认返回最近50条。',{companyId:str('公司ID，省略查询全部',100),unreadOnly:{type:'boolean'},sourceId:{type:'string',enum:['announcements','bankruptcy']},limit});
define('lvban_get_litigation_record','查看公开记录原文','按ID读取一条公开记录的查询文本、已缓存原文和已有DeepSeek摘要，保留官网链接；不改变未读状态。',{recordId:id},['recordId']);
define('lvban_summarize_litigation_record','整理公开记录摘要','对一条公开记录生成带可核验原文摘录的摘要；会读取官方原文并按已配置密钥调用DeepSeek。已有摘要优先返回。AI建议需律师核对，不生成法定期限。',{recordId:id},['recordId'],false,true);
define('lvban_open_workbench','打开律伴工作台','打开律伴桌面窗口，进入案件、事件、待办、材料或诉讼监控页面。',{view:{type:'string',enum:['overview','cases','timeline','reminders','documents','monitors','assistant']}},[],false);
function validate(name,args){
  const t=tools.find(t=>t.name===name);if(!t)throw new Error('不支持的律伴工具');
  if(!args||typeof args!=='object'||Array.isArray(args))throw new Error('工具参数必须为对象');
  for(const field of t.inputSchema.required)if(args[field]===undefined)throw new Error('缺少参数：'+field);
  for(const [k,v] of Object.entries(args)){
    const p=t.inputSchema.properties[k];if(!p)throw new Error('不支持的参数：'+k);
    if(p.type==='integer'?!Number.isInteger(v):typeof v!==p.type)throw new Error('参数类型无效：'+k);
    if(p.type==='string'&&((p.minLength&&v.trim().length<p.minLength)||v.length>p.maxLength||(p.pattern&&!new RegExp(p.pattern).test(v))))throw new Error('参数长度或格式无效：'+k);
    if(p.enum&&!p.enum.includes(v))throw new Error('参数选项无效：'+k);
    if(p.type==='integer'&&(v<p.minimum||v>p.maximum))throw new Error('参数数值越界：'+k);
  }return args;
}
function createHandler({store,operations,version,openWorkbench}){
  const cap=(rows,n)=>rows.slice(0,n||50);
  const handlers={
    lvban_status:()=>{const s=store.snapshot();return {app:'律伴',version,timezone:'Asia/Shanghai',activeCases:s.cases.filter(c=>c.status==='active').length,pendingReminders:s.reminders.filter(r=>r.status==='pending').length,monitorSettings:s.monitor.settings,companies:s.monitor.companies,sources:s.monitor.sources,sourceStates:s.monitor.states,unreadRecords:s.monitor.unread};},
    lvban_list_cases:d=>cap(store.snapshot().cases.filter(c=>(d.status==='all'||c.status===(d.status||'active'))&&(!d.query||[c.title,c.client,c.number,c.opponent,c.court,JSON.stringify(c.details)].join(' ').includes(d.query))).map(({notes,...c})=>c),d.limit),
    lvban_get_case:d=>{store.assertCase(d.caseId);const s=store.snapshot();return {case:store.getCase(d.caseId),events:s.events.filter(e=>e.caseId===d.caseId).slice(0,20),reminders:s.reminders.filter(r=>r.caseId===d.caseId&&r.status==='pending').slice(0,50),documents:s.documents.filter(r=>r.caseId===d.caseId).slice(0,100)};},
    lvban_create_case:d=>operations.saveCase(d),
    lvban_record_event:d=>operations.saveEvent(d),
    lvban_create_reminder:d=>operations.saveReminder(d),
    lvban_list_reminders:d=>cap(store.snapshot().reminders.filter(r=>(!d.caseId||r.caseId===d.caseId)&&(d.status==='all'||r.status===(d.status||'pending'))&&(!d.overdueOnly||(r.status==='pending'&&Date.parse(r.dueAt)<Date.now()))),d.limit),
    lvban_complete_reminder:d=>{if(!store.snapshot().reminders.some(r=>r.id===d.reminderId))throw new Error('提醒不存在');operations.reminderState({id:d.reminderId,action:'done'});return {id:d.reminderId,status:'done'};},
    lvban_search_documents:d=>{store.assertCase(d.caseId);return {caseId:d.caseId,sources:store.retrieve(d.query,d.caseId,8),coverage:'按关键词返回最多8个片段，请核对材料覆盖范围'};},
    lvban_list_watch_companies:()=>{const m=store.monitor.snapshot();return {companies:m.companies,states:m.states,settings:m.settings,sources:m.sources};},
    lvban_watch_company:d=>{const old=d.companyId?store.monitor.company(d.companyId):store.monitor.snapshot().companies.find(c=>c.name===d.name);return operations.saveWatchCompany({...old,...d,id:old?.id,enabled:d.enabled??!!(old?.enabled??1)});},
    lvban_check_litigation:d=>operations.runMonitors(d),
    lvban_list_litigation_records:d=>{if(d.companyId)store.monitor.company(d.companyId);const conditions=[],values=[];if(d.companyId){conditions.push('companyId=?');values.push(d.companyId);}if(d.sourceId){conditions.push('sourceId=?');values.push(d.sourceId);}if(d.unreadOnly)conditions.push('read=0 AND isBaseline=0');values.push(d.limit||50);return store.db.prepare('SELECT id,companyId,sourceId,title,category,court,publishedAt,url,isBaseline,read,analyzedAt FROM watch_records'+(conditions.length?' WHERE '+conditions.join(' AND '):'')+' ORDER BY publishedAt DESC,firstSeenAt DESC LIMIT ?').all(...values);},
    lvban_get_litigation_record:d=>{const r=store.monitor.record(d.recordId);return {...r,company:store.monitor.company(r.companyId).name};},
    lvban_summarize_litigation_record:d=>operations.analyzeWatchRecord({id:d.recordId}),
    lvban_open_workbench:d=>{openWorkbench(d.view||'monitors');return {opened:true,view:d.view||'monitors'};}
  };
  return async(name,args={})=>handlers[name](validate(name,args));
}
module.exports={tools,validate,createHandler};
