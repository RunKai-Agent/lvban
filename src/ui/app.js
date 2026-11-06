const $ = s => document.querySelector(s);
const api = (op, data = {}) => window.lvban.call(op, data);
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const icon = name => `<svg aria-hidden="true"><use href="#i-${name}"/></svg>`;
const date = (value, full = false) => new Date(value).toLocaleString('zh-CN', {timeZone:'Asia/Shanghai',year:full?'numeric':undefined,month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});
const inputDate = value => new Date(new Date(value).getTime() + 8*3600000).toISOString().slice(0,16);
const toISO = value => {
  const d = new Date(value+':00+08:00');
  if(!Number.isFinite(d.getTime()) || inputDate(d)!==value) throw new Error('日期时间无效，请核对');
  return d.toISOString();
};
const state = {data:null,view:'overview',scope:localStorage.getItem('scope')||'',detail:null,caseFilter:'active',reminderFilter:'pending',query:'',messages:[],busy:false,formContext:null,searchResults:null};
const searchStateKeys={'filter-search':'query','company-search':'companyQuery','record-search':'recordQuery'};
let searchComposition=null,searchRenderFrame=0;
const views = [{id:'overview',name:'工作概览',icon:'grid'},{id:'cases',name:'案件管理',icon:'case'},{id:'timeline',name:'事件时间线',icon:'clock'},{id:'reminders',name:'待办与提醒',icon:'bell'},{id:'calendar',name:'工作日历',icon:'clock'},{id:'monitors',name:'诉讼信息监控',icon:'search'},{id:'documents',name:'案件材料',icon:'file'},{id:'assistant',name:'AI 工作伙伴',icon:'spark'}];
let toastTimer, refreshGeneration = 0;
function toast(message, error = false) {
  const el=$('#toast'); el.textContent=message;el.className='toast'+(error?' error':'');el.hidden=false;
  clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.hidden=true,error?6500:4000);
}
function caseName(id){return state.data.cases.find(c=>c.id===id)?.title||'独立待办';}
function scoped(rows){return state.scope?rows.filter(r=>r.caseId===state.scope):rows;}
function badge(text, kind=''){return `<span class="badge ${kind}">${esc(text)}</span>`;}
function btn(label,action,kind='',attrs='',ico=''){return `<button type="button" class="button ${kind}" data-action="${action}" ${attrs}>${ico?icon(ico):''}${label}</button>`;}
function heading(title,subtitle,buttons='',overline='WORKSPACE'){return `<div class="page-heading"><div><span class="eyebrow">${overline}</span><h1>${title}</h1><p class="page-subtitle">${subtitle}</p></div><div class="buttons">${buttons}</div></div>`;}
function empty(title,body,button='',ico='case'){return `<div class="empty"><div class="empty-icon">${icon(ico)}</div><h3>${title}</h3><p>${body}</p>${button}</div>`;}
function panel(title,body,action='',subtitle=''){return `<section class="panel"><div class="panel-head"><div><h3>${title}</h3>${subtitle?`<div class="overline">${subtitle}</div>`:''}</div>${action}</div>${body}</section>`;}
function searchBox(placeholder){return `<div class="search">${icon('search')}<input id="filter-search" placeholder="${placeholder}" value="${esc(state.query)}" aria-label="${placeholder}"></div>`;}
function setScope(id){state.scope=id||'';localStorage.setItem('scope',state.scope);state.searchResults=null;state.query='';$('#scope').value=state.scope;}
function navigate(view){state.view=view;state.query='';state.detail=null;state.searchResults=null;if(view==='reminders'){state.reminderScope='';state.reminderFilter='pending';}render();if(view==='assistant')loadMessages();}
function renderNav(){
  $('#nav').innerHTML=views.map(v=>`<button class="nav-button ${state.view===v.id?'active':''}" data-route="${v.id}">${icon(v.icon)}${v.name}${v.id==='reminders'&&state.data.reminders.filter(r=>r.status==='pending').length?`<span class="nav-count">${state.data.reminders.filter(r=>r.status==='pending').length}</span>`:''}</button>`).join('');
  document.querySelector('.sidebar-bottom .nav-button').classList.toggle('active',state.view==='settings');
  $('#page-title').textContent=views.find(v=>v.id===state.view)?.name||'设置与数据';
  const scope=$('#scope');
  scope.innerHTML=`<option value="">${state.view==='assistant'?'不引用案件资料':'全部案件'}</option>`+state.data.cases.map(c=>`<option value="${c.id}">${esc(c.title)}${c.status==='archived'?'（已归档）':''}</option>`).join('');
  scope.value=state.scope;
  scope.hidden=['monitors','reminders','calendar','settings'].includes(state.view);document.querySelector('.scope-label').hidden=scope.hidden;
  $('#notification-dot').hidden=!state.data.notifications.some(n=>!n.read);
  $('#model-status').textContent=state.data.ai.provider==='off'?'离线规则模式':`${state.data.ai.provider==='ollama'?'Ollama':state.data.ai.provider==='deepseek'?'DeepSeek':'兼容接口'} · ${state.data.ai.model}`;
}
async function refresh(){
  const gen=++refreshGeneration;
  const data=await api('snapshot');if(gen!==refreshGeneration)return;
  if(!state.data&&data.initialRoute==='monitors')state.view='monitors';
  state.data=data;
  if(state.scope&&!data.cases.some(c=>c.id===state.scope))setScope('');
  render();
  if(state.view==='assistant')await loadMessages();
}
async function loadMessages(){
  const scope=state.scope;
  const messages=await api('messages',{caseId:scope});
  if(scope!==state.scope)return;
  state.messages=messages;if(state.view==='assistant')renderContent();
}
function render(){if(!state.data)return;document.body.dataset.font=state.data.settings.fontFamily||'system';renderNav();renderContent();renderTaskInbox();}
function renderContent(){
  // Replacing an input during IME composition cancels the native candidate session.
  // Background refreshes also wait until the committed text has reached the input.
  if((searchComposition?.input.isConnected&&searchComposition.view===state.view)||searchRenderFrame)return;
  const draft=$('#chat-text')?.value||'';
  const renderers={overview:renderOverview,cases:renderCases,timeline:renderTimeline,reminders:renderReminders,monitors:renderMonitors,documents:renderDocuments,assistant:renderAssistant,settings:renderSettings,calendar:renderCalendar};
  $('#content').innerHTML=renderers[state.view]();
  if(state.view==='assistant'){
    $('#chat-text').value=draft;
    const scroll=$('#chat-scroll');scroll.scrollTop=state.messages.length?scroll.scrollHeight:0;
  }
}
function reminderRow(r,compact=false){return taskRow(r,compact);}
function eventItem(e,actions=false){return `<div class="timeline-item"><div class="timeline-date">${date(e.happenedAt,true)} · ${esc(caseName(e.caseId))}</div><div class="timeline-title">${esc(e.title)} ${badge(e.type)}</div>${e.details?`<div class="timeline-detail">${esc(e.details)}</div>`:''}${e.nextStep?`<div class="next-step">下一步 · ${esc(e.nextStep)}</div>`:''}${actions?`<div class="buttons space-top">${btn('编辑事件','edit-event','small',`data-id="${e.id}"`)}${btn('删除','delete-event','small danger',`data-id="${e.id}"`)}</div>`:''}</div>`;}
function renderOverview(){
  const pending=scoped(state.data.reminders).filter(r=>r.status==='pending');
  const overdue=pending.filter(r=>Date.parse(r.dueAt)<Date.now());
  const events=scoped(state.data.events);
  const cases=state.data.cases.filter(c=>c.status==='active'&&(!state.scope||c.id===state.scope));
  const upcoming=pending.slice(0,4);
  const stats=[['在办案件',cases.length,'持续推进每一项委托','case'],['待办事项',pending.length,'清楚知道下一步做什么','bell'],['逾期提醒',overdue.length,overdue.length?'请及时核对并处理':'目前没有逾期待办','clock'],['已记录事件',events.length,'把过程留在时间线上','file']];
  return heading('工作概览','今天，也让法律工作有条不紊。',btn('记录事件','new-event','', '', 'plus')+btn('新增提醒','new-reminder','primary','','bell'),'YOUR DAILY PRACTICE')+
    `<div class="hero"><div><span class="eyebrow">CLEAR FACTS. CLEAR NEXT STEPS.</span><h2>让每个案件，都有清晰的下一步。</h2><p>记录发生的事，找回重要材料，把待办交给提醒。</p>${btn('和 AI 工作伙伴聊一聊','go-assistant','ghost','','arrow')}</div><div class="hero-art">${icon('scale')}</div></div>`+
    `<div class="stats">${stats.map((s,i)=>`<div class="stat"><div class="stat-label">${s[0]}${icon(s[3])}</div><div class="stat-value ${i===2&&s[1]?'red':''}">${s[1]}<span class="stat-note"> ${i===0?'件':'项'}</span></div><div class="stat-note">${s[2]}</div></div>`).join('')}</div>`+
    `<div class="dashboard-columns">${panel('接下来要做的事',upcoming.length?upcoming.map(r=>reminderRow(r,true)).join(''):empty('给重要的事留一个提醒','开庭、回访、材料补充或你已确认的截止时间。',btn('新增提醒','new-reminder','small'),'bell'),btn('全部待办','go-reminders','ghost','','arrow'),'UP NEXT')}${panel('最近的案件动态',events.length?`<div class="panel-body">${events.slice(0,3).map(e=>eventItem(e)).join('')}</div>`:empty('从第一条事件开始','记录客户沟通、庭审要点或一次材料交接。',state.data.cases.length?btn('记录事件','new-event','small'):btn('创建第一个案件','new-case','small'),'clock'),btn('时间线','go-timeline','ghost','','arrow'),'RECENT ACTIVITY')}</div>`+
    (!state.data.cases.length?`<div class="hint">${icon('shield')}<div>欢迎使用律伴。先建立一个案件，或${btn('载入一个演示案件','demo','ghost small')}体验完整流程。案件和材料保存在本机，AI 默认关闭。</div></div>`:'');
}
function renderCases(){
  if(state.detail)return renderCaseDetail();
  const list=state.data.cases.filter(c=>c.status===state.caseFilter&&(!state.scope||c.id===state.scope)&&caseSearchText(c).includes(state.query.toLowerCase()));
  return heading('案件管理','从接洽到结案，把事实、材料与行动放在一起。',btn('新建案件','new-case','primary','','plus'),'MATTER MANAGEMENT')+
  `<div class="filters"><div class="tabs"><button class="tab ${state.caseFilter==='active'?'active':''}" data-action="case-filter" data-filter="active">在办案件</button><button class="tab ${state.caseFilter==='archived'?'active':''}" data-action="case-filter" data-filter="archived">已归档</button></div>${searchBox('搜索案件、案号、法官或待解决问题')}</div>`+
  (list.length?`<div class="case-grid">${list.map(c=>`<article class="case-card"><div class="case-top"><div class="case-icon">${icon('case')}</div>${badge(c.stage,'green')}</div><h3>${esc(c.title)}</h3><p>委托人 · ${esc(c.client)||'待补充'}</p><p>案号 · ${esc(c.number)||'待确认'}</p>${c.details?.issues?`<div class="case-extra" title="${esc(c.details.issues)}">待解决 · ${esc(c.details.issues.split('\n')[0])}</div>`:''}${c.details?.judgeName||c.details?.judgePhone?`<div class="case-extra">法官 · ${esc([c.details.judgeName,c.details.judgePhone].filter(Boolean).join(' · '))}</div>`:''}<div class="case-bottom"><div class="buttons">${badge(c.kind)}<span class="file-sub">${state.data.events.filter(e=>e.caseId===c.id).length} 条事件</span></div>${btn('进入案件','case-detail','ghost',`data-id="${c.id}"`,'arrow')}</div></article>`).join('')}</div>`:panel('案件列表',empty('尚无匹配案件','创建案件后，可为它记录事件、导入材料和设置提醒。',btn('新建案件','new-case','small'))));
}
function renderCaseDetail(){return renderMatterDetail();}
function renderTimeline(){
  const list=scoped(state.data.events).filter(e=>`${e.title} ${e.details} ${e.nextStep}`.includes(state.query));
  return heading('事件时间线','留住沟通、庭审与材料交接的上下文。',btn('导入法院短信','sms-import')+btn('记录事件','new-event','primary','','plus'),'CASE CHRONOLOGY')+
  `<div class="filters"><span class="pill">${state.scope?esc(caseName(state.scope)):'全部案件'} · ${list.length} 条事件</span>${searchBox('搜索事件或关键事实')}</div>`+
  panel('按发生时间排列',list.length?`<div class="panel-body">${list.map(e=>eventItem(e,true)).join('')}</div>`:empty('时间线等待你的第一条记录','选择关联案件，填写经过和下一步。',btn('记录事件','new-event','small'),'clock'));
}
function renderReminders(){
  return renderTasks();
}
function renderDocuments(){
  const list=scoped(state.data.documents).filter(d=>`${d.name} ${caseName(d.caseId)}`.includes(state.query));
  const results=state.searchResults;
  return heading('案件材料','原件留在本机，按案件检索文字与来源。',btn('导入材料','import','primary','','upload'),'DOCUMENT LIBRARY')+
  `<div class="filters"><div class="buttons">${searchBox('搜索文件名或材料内容')}${btn('检索正文','search-documents','small','','search')}${results?btn('返回文件列表','clear-search','small'):''}</div><span class="muted file-sub">${list.length} 份材料</span></div>`+
  (results?panel('正文检索结果',results.length?results.map(s=>`<div class="result-card"><div class="buttons">${badge(s.sourceId,'green')}<strong>${esc(s.name)}</strong><span class="file-sub">${s.page?'第 '+s.page+' 页':'片段 '+s.ordinal}</span>${btn('查看全文文本','document-preview','small',`data-id="${s.documentId}"`)}</div><div class="snippet">${esc(s.text)}</div></div>`).join(''):empty('没有找到匹配片段','试试当事人名称、条款关键词或证据描述。','','search')):
  panel('材料清单',list.length?`<table class="document-table"><thead><tr><th>文件</th><th>所属案件</th><th>可检索文本</th><th>操作</th></tr></thead><tbody>${list.map(d=>`<tr><td><div class="file-cell"><span class="file-badge">${esc(d.ext.slice(1).toUpperCase())}</span><div><div class="file-name">${esc(d.name)}</div><div class="file-sub">${(d.size/1024).toFixed(1)} KB · ${date(d.createdAt)}</div></div></div></td><td>${esc(caseName(d.caseId))}</td><td>${d.characters?badge(d.characters.toLocaleString()+' 字','green'):badge('无文字层','gold')}</td><td><div class="buttons">${btn('查看文本','document-preview','small',`data-id="${d.id}"`)}${btn('原件','open-document','small',`data-id="${d.id}"`)}${btn('删除','delete-document','small danger',`data-id="${d.id}"`)}</div></td></tr>`).join('')}</tbody></table>`:empty('把第一份材料放进案件','支持 TXT、Markdown、DOCX 和有文字层的 PDF，单份不超过 25 MB。',btn('导入材料','import','small'),'file')))+
  `<div class="hint">${icon('shield')}<div>材料不自动上传。接入模型后，仅发送当前选定案件的记录、检索片段和近期对话。扫描 PDF 不执行 OCR；无文字层的原件可保存，但无法检索其内容。</div></div>`;
}
function renderMessage(m){
  const meta=m.meta||{};
  return `<div class="chat-message ${m.role}"><span class="message-avatar">${m.role==='user'?'我':icon('spark')}</span><div class="message-body"><div class="message-label">${m.role==='user'?'你':esc(meta.model||'律伴')} · ${date(m.createdAt)}</div><div class="message-text">${esc(m.content)}</div>${meta.sources?.length?`<div class="sources">${meta.sources.map(s=>`<button class="source-button" data-action="source" data-message="${m.id}" data-source="${s.sourceId}">[${s.sourceId}] ${esc(s.name)} · ${s.page?'第 '+s.page+' 页':'片段 '+s.ordinal}</button>`).join('')}</div>`:''}${meta.coverage?`<div class="coverage">${esc(meta.coverage)}</div>`:''}${(meta.actions||[]).map(a=>`<div class="proposal"><div><h3>${badge(a.type==='event'?'事件草稿':'提醒草稿','green')} ${esc(a.title)}</h3><p>${date(a.dueAt||a.happenedAt,true)} · ${esc(caseName(a.caseId))}</p></div>${a.applied?badge('已保存','green'):btn('核对并保存','proposal','small green',`data-message="${m.id}" data-proposal="${a.proposalId}"`)}</div>`).join('')}</div></div>`;
}
function renderAssistant(){
  const prompts=[['记录：今天与客户核对了补充证据清单','记录沟通与下一步'],['提醒我明天下午3点提交材料','自然语言创建提醒草稿'],['列出今天的待办','直接查询真实工作记录'],['梳理本案材料中的关键事实与证据缺口','接入模型后辅助分析']];
  const welcome=`<div class="chat-welcome"><div class="agent-logo">${icon('spark')}</div><span class="eyebrow">YOUR LEGAL WORK PARTNER</span><h2>从一句话，推进手上的事。</h2><p>记录案件动态、安排提醒、找回材料。<br>接入模型后，还能辅助审查条款和整理文书草稿。</p><div class="prompt-grid">${prompts.map(([p,s])=>`<button class="prompt" data-action="prompt" data-prompt="${esc(p)}">${esc(p)}<small>${s}</small></button>`).join('')}</div></div>`;
  return `<div class="chat-layout">${heading('AI 工作伙伴',state.scope?`当前仅引用：${esc(caseName(state.scope))}`:'在上方选择案件，可引用它的事件与材料。',aiModeButtons()+btn('清空对话','clear-chat','small')+`<span class="pill">${state.data.ai.provider==='off'?'离线规则模式':'模型已配置'}</span>`,'LEGAL AGENT')}<section class="panel chat-panel"><div class="chat-scroll" id="chat-scroll">${state.messages.length?state.messages.map(renderMessage).join(''):welcome}${state.busy?'<div class="loading">正在整理回答，请稍候…</div>':''}</div><div class="chat-input-area"><form id="chat-form" class="chat-form"><textarea id="chat-text" placeholder="例如：提醒我明天上午9点回访客户…" maxlength="6000" aria-label="给 AI 工作伙伴的消息" ${state.busy?'disabled':''}></textarea><button class="button green" type="submit" ${state.busy?'disabled':''}>${icon('send')}发送</button></form><div class="input-note"><span>Enter 发送 · Shift + Enter 换行</span><span>新增操作先出草稿，核对后保存</span></div></div></section></div>`;
}
function renderSettings(){return renderPreferences();}
function options(list,value){return list.map(x=>`<option value="${esc(x)}" ${x===value?'selected':''}>${esc(x)}</option>`).join('');}
function caseOptions(value,optional=false){return `${optional?'<option value="">独立待办 · 不关联案件</option>':'<option value="">请选择案件</option>'}`+state.data.cases.map(c=>`<option value="${c.id}" ${c.id===value?'selected':''}>${esc(c.title)}</option>`).join('');}
function field(label,name,value='',type='text',required=false,extra=''){return `<div class="field"><label for="f-${name}">${label}${required?' *':''}</label><input id="f-${name}" name="${name}" type="${type}" value="${esc(value)}" ${required?'required':''} ${extra}></div>`;}
function textarea(label,name,value=''){return `<div class="field"><label for="f-${name}">${label}</label><textarea id="f-${name}" name="${name}">${esc(value)}</textarea></div>`;}
function modal(title,html,label='NEW RECORD'){$('#modal-title').textContent=title;$('#modal-label').textContent=label;$('#modal-body').innerHTML=html;$('#modal').dataset.kind=label;if(!$('#modal').open)$('#modal').showModal();$('#modal').scrollTop=0;}
function formWrap(html){return `<form id="record-form">${html}<div id="form-error" class="inline-error" role="alert"></div><div class="form-actions">${btn('取消','close-modal')}<button type="submit" class="button primary">保存${state.formContext.proposalId?'草稿':''}</button></div></form>`;}
function showForm(type,value={},proposal={}){
  state.formContext={type,id:value.id,...proposal};
  const caseId=value.caseId||state.scope||'';
  let html='';
  if(type==='case'){
    html=buildCaseFileForm(value);
  }else{
    html=`<div class="field"><label for="f-caseId">关联案件${type==='event'?' *':''}</label><select id="f-caseId" name="caseId" ${type==='event'?'required':''} ${proposal.proposalId?'disabled':''}>${caseOptions(caseId,type==='reminder')}</select></div>`+field(type==='event'?'事件标题':'提醒事项','title',value.title,'text',true,'maxlength="300"');
    if(type==='event')html+=`<div class="form-row">${field('实际发生时间 · 北京时间','happenedAt',inputDate(value.happenedAt||new Date()),'datetime-local',true)}<div class="field"><label for="f-type">事件类型</label><select id="f-type" name="type">${options(['沟通','立案','开庭','取证','文书','收款','送达','其他'],value.typeLabel||value.type||'沟通')}</select></div></div>`+textarea('事情经过 / 沟通要点','details',value.details)+textarea('下一步（如需提醒，请另建提醒）','nextStep',value.nextStep);
    else html+=field('提醒时间 · 北京时间','dueAt',inputDate(value.dueAt||Date.now()+3600000),'datetime-local',true)+`<div class="form-row"><div class="field"><label for="f-leadMinutes">提前提醒</label><select id="f-leadMinutes" name="leadMinutes">${[[0,'仅到期时'],15,30,60,1440,4320,10080].map(x=>{const n=Array.isArray(x)?x[0]:x;return `<option value="${n}" ${n===(value.leadMinutes??60)?'selected':''}>${Array.isArray(x)?x[1]:n>=1440?n/1440+' 天':n+' 分钟'}</option>`;}).join('')}</select></div><div class="field"><label for="f-priority">优先级</label><select id="f-priority" name="priority">${options(['普通','重要','紧急'],value.priority||'普通')}</select></div></div>`+textarea('备注 / 时间依据','notes',value.notes)+`<div class="hint warning">${icon('clock')}<div>请核对日期与时间。本应用不自动计算法定期限。</div></div>`;
  }
  if(proposal.proposalId)state.formContext.caseId=value.caseId||null;
  modal((proposal.proposalId?'核对':'')+(type==='case'?'案件':type==='event'?'事件记录':'待办提醒'),formWrap(html),type==='case'?'CASE FILE':proposal.proposalId?'REVIEW & SAVE':value.id?'EDIT RECORD':'NEW RECORD');
}
async function previewDocument(id){const doc=await api('document',{id});modal(doc.name,doc.chunks.length?doc.chunks.map(c=>`<div class="file-sub">${c.page?'第 '+c.page+' 页':'片段 '+c.ordinal}</div><div class="snippet">${esc(c.text)}</div>`).join(''):empty('材料没有可检索的文本','可能为扫描 PDF；请先使用 OCR 工具提取文字。'),'DOCUMENT TEXT');}
async function submitChat(){
  if(state.busy)return;
  const text=$('#chat-text').value.trim();if(!text)return;
  const caseId=state.scope;
  state.busy=true;$('#chat-text').value='';renderContent();
  try{await api('chat',{text,caseId});await loadMessages();}catch(e){toast(e.message,true);if(state.view==='assistant'&&state.scope===caseId)$('#chat-text').value=text;}finally{state.busy=false;if(state.view==='assistant')renderContent();}
}
const actions={
  'new-case':()=>showForm('case'),
  'new-event':()=>{if(!state.data.cases.length){toast('请先创建一个案件');showForm('case');}else showForm('event');},
  'new-reminder':()=>showForm('reminder'),
  'edit-case':el=>showForm('case',state.data.cases.find(x=>x.id===el.dataset.id)),
  'edit-event':el=>showForm('event',state.data.events.find(x=>x.id===el.dataset.id)),
  'edit-reminder':el=>showForm('reminder',state.data.reminders.find(x=>x.id===el.dataset.id)),
  'close-modal':()=>$('#modal').close(),
  'case-detail':el=>{state.detail=el.dataset.id;setScope(el.dataset.id);render();},
  'back-cases':()=>{state.detail=null;setScope('');render();},
  'case-filter':el=>{state.caseFilter=el.dataset.filter;renderContent();},
  'reminder-filter':el=>{state.reminderFilter=el.dataset.filter;renderContent();},
  'go-assistant':()=>navigate('assistant'),
  'go-reminders':()=>navigate('reminders'),
  'go-timeline':()=>navigate('timeline'),
  'archive-case':async el=>{const c=state.data.cases.find(c=>c.id===el.dataset.id);await api('saveCase',{...c,status:c.status==='active'?'archived':'active'});await refresh();toast(c.status==='active'?'案件已归档；已有提醒继续运行':'案件已重新启用');},
  'delete-case':async el=>{if(await api('deleteCase',{id:el.dataset.id})){state.detail=null;setScope('');await refresh();toast('案件已删除');}},
  'delete-event':async el=>{await api('deleteEvent',{id:el.dataset.id});await refresh();},
  'complete':async el=>{const r=state.data.reminders.find(r=>r.id===el.dataset.id);await api('reminderState',{id:r.id,action:r.status==='done'?'pending':'done'});await refresh();},
  'snooze':async el=>{await api('reminderState',{id:el.dataset.id,action:'snooze'});await refresh();toast('15分钟后再次通知，事项的原定时间保持不变。');},
  'delete-reminder':el=>modal('删除这条提醒？',`<p class="settings-copy">${esc(state.data.reminders.find(r=>r.id===el.dataset.id)?.title)}<br>删除后不会再通知，且无法撤销。</p><div class="form-actions">${btn('取消','close-modal')}${btn('确认删除','confirm-delete-reminder','danger',`data-id="${el.dataset.id}"`)}`,'DELETE REMINDER'),
  'confirm-delete-reminder':async el=>{await api('reminderState',{id:el.dataset.id,action:'delete'});$('#modal').close();await refresh();},
  'import':async()=>{
    if(!state.scope){modal('选择材料所属案件',`<form id="import-form"><div class="field"><label for="import-case">案件 *</label><select id="import-case" name="caseId" required>${caseOptions('',false)}</select></div><div class="form-actions">${btn('取消','close-modal')}<button class="button primary" type="submit">选择材料</button></div></form>`,'IMPORT DOCUMENTS');return;}
    await importFiles(state.scope);
  },
  'document-preview':el=>previewDocument(el.dataset.id),
  'open-document':el=>api('openDocument',{id:el.dataset.id}),
  'delete-document':async el=>{await api('deleteDocument',{id:el.dataset.id});await refresh();},
  'search-documents':async()=>{
    if(!state.scope){toast('请先在上方选择案件，再检索正文');return;}
    if(!state.query.trim()){toast('请输入检索关键词');return;}
    state.searchResults=await api('search',{query:state.query,caseId:state.scope});renderContent();
  },
  'clear-search':()=>{state.searchResults=null;state.query='';renderContent();},
  'prompt':el=>{$('#chat-text').value=el.dataset.prompt;$('#chat-text').focus();},
  'clear-chat':async()=>{if(await api('clearMessages',{caseId:state.scope})){state.messages=[];renderContent();}},
  'proposal':el=>{const m=state.messages.find(m=>m.id===el.dataset.message);const a=m?.meta.actions.find(a=>a.proposalId===el.dataset.proposal);if(a)showForm(a.type,a,{messageId:m.id,proposalId:a.proposalId});},
  'source':el=>{const source=state.messages.find(m=>m.id===el.dataset.message)?.meta.sources.find(s=>s.sourceId===el.dataset.source);if(source)modal(`[${source.sourceId}] ${source.name}`,`<div class="file-sub">${source.page?'第 '+source.page+' 页':'片段 '+source.ordinal} · 本次回答引用的材料片段</div><div class="snippet">${esc(source.text)}</div><div class="form-actions">${btn('查看材料文本','document-preview','',`data-id="${source.documentId}"`)}</div>`,'SOURCE EVIDENCE');},
  'notifications':async()=>{modal('提醒通知',state.data.notifications.length?state.data.notifications.map(n=>`<div class="notification-card"><div class="row-title">${esc(n.message)}</div><div class="file-sub">${date(n.createdAt,true)} · ${n.phase==='monitor'?'诉讼信息新增':n.phase==='due'?'到期提醒':'提前提醒'}</div></div>`).join(''):empty('暂无通知','工作提醒及诉讼信息新增通知会保存在这里。','','bell'),'NOTIFICATIONS');await api('readNotifications');await refresh();},
  'test-model':async el=>{el.disabled=true;try{toast(await api('testModel'));}finally{el.disabled=false;}},
  'test-notification':async()=>toast(await api('testNotification')),
  'export-calendar':async()=>{const f=await api('exportCalendar');if(f)toast('日历已导出，可导入支持 ICS 的日历应用。');},
  'backup':async()=>{if(await api('exportBackup'))toast('备份已导出');},
  'restore':async()=>{if(await api('restoreBackup')){state.detail=null;await refresh();toast('备份已恢复');}},
  'open-data':()=>api('openDataFolder'),
  'external':el=>api('openExternal',{url:el.dataset.url}),
  'demo':async()=>{const id=await api('createDemo');setScope(id);navigate('cases');state.detail=id;await refresh();toast('已载入虚构的演示案件，可在案件详情中删除。');}
};
registerMonitorActions();
registerTaskActions();
registerPreferenceActions();
registerCalendarActions();
registerSMSActions();
registerCaseFileActions();
registerBranchActions();
async function importFiles(caseId){
  toast('请选择材料，导入后自动提取可检索文字');
  const results=await api('importDocuments',{caseId});
  await refresh();
  if(results.length)modal('材料导入结果',`<div class="import-results">${results.map(r=>esc(r.name)+'\n'+(r.error?'失败：'+esc(r.error):r.duplicate?'同一案件中已存在，跳过重复文件':r.characters?'已导入，提取 '+r.characters+' 字':'已保存原件；未提取到文字，扫描 PDF 需要另行 OCR')).join('\n\n')}</div>`,'IMPORT RESULTS');
}
document.addEventListener('click',async event=>{
  const route=event.target.closest('[data-route]');if(route){navigate(route.dataset.route);return;}
  const target=event.target.closest('[data-action]');if(!target)return;
  const action=actions[target.dataset.action];if(action){try{await action(target);}catch(e){toast(e.message,true);}}
});
document.addEventListener('submit',async event=>{
  event.preventDefault();const form=event.target;const submit=form.querySelector('[type="submit"]');if(submit)submit.disabled=true;
  try{
    const d=Object.fromEntries(new FormData(form));
    if(form.id==='appearance-form'){await api('saveSettings',{appearance:{fontFamily:d.fontFamily,fontSize:Number(d.fontSize)}});await refresh();toast('字体与显示已保存');return;}
    if(form.id==='sms-import-form'){await submitSMSImport(form,d);return;}
    if(form.id==='snooze-form'){await submitSnooze(form,d);return;}
    if(form.id==='chat-form'){await submitChat();return;}
    if(['watch-company-form','watch-bulk-form','watch-website-form','monitor-settings-form'].includes(form.id)){await submitMonitorForm(form,d);return;}
    if(form.id==='record-form'){
      const ctx=state.formContext;
      if(ctx.type==='case')d.details={...Object.fromEntries(caseDetailFields.map(key=>[key,d[key]||''])),importantDates:collectCaseDates(form)};
      if(ctx.type==='event')d.happenedAt=toISO(d.happenedAt);
      if(ctx.type==='reminder'){d.dueAt=toISO(d.dueAt);d.leadMinutes=Number(d.leadMinutes);}
      if(ctx.id)d.id=ctx.id;
      if(ctx.type==='case'&&ctx.id)d.status=state.data.cases.find(c=>c.id===ctx.id)?.status;
      if(ctx.proposalId){d.caseId=ctx.caseId;await api('applyProposal',{messageId:ctx.messageId,proposalId:ctx.proposalId,data:d});}
      else if(ctx.type==='branch')await submitBranch(form);
      else await api(ctx.type==='case'?'saveCase':ctx.type==='event'?'saveEvent':'saveReminder',d);
      $('#modal').close();await refresh();toast('已保存');
    }
    if(form.id==='import-form'){$('#modal').close();setScope(d.caseId);await importFiles(d.caseId);}
    if(form.id==='ai-form'){
      if(d.provider==='deepseek'&&!d.clearKey&&!state.data.ai.hasKey&&!d.key){if(!d.cloudConsent)throw new Error('请确认允许在线模型处理问题');await api('configureDeepSeek',{model:d.model});await refresh();toast('DeepSeek 已连接');return;}
      await api('saveSettings',{ai:{provider:d.provider,baseUrl:d.baseUrl,model:d.model,cloudConsent:!!d.cloudConsent},key:d.key,clearKey:!!d.clearKey});await refresh();toast('模型设置已保存');
    }
    if(form.id==='preferences-form'){
      await api('saveSettings',{preferences:{closeToTray:!!d.closeToTray,login:!!d.login,privateNotifications:!!d.privateNotifications}});await refresh();toast('偏好已保存');
    }
  }catch(e){if(form.id==='record-form')$('#form-error').textContent=e.message;else toast(e.message,true);}finally{if(submit)submit.disabled=false;}
});
function syncSearchQuery(input){state[searchStateKeys[input.id]]=input.value;if(input.id==='filter-search')state.searchResults=null;}
function applySearchInput(input){
  const id=input.id,start=input.selectionStart,end=input.selectionEnd,direction=input.selectionDirection;
  syncSearchQuery(input);renderContent();
  const next=$('#'+id);if(next){next.focus({preventScroll:true});next.setSelectionRange(start,end,direction||'none');}
}
document.addEventListener('compositionstart',event=>{
  if(!Object.hasOwn(searchStateKeys,event.target.id))return;
  if(searchRenderFrame){cancelAnimationFrame(searchRenderFrame);searchRenderFrame=0;}
  searchComposition={input:event.target,view:state.view};
});
document.addEventListener('compositionend',event=>{
  const input=event.target;if(!Object.hasOwn(searchStateKeys,input.id))return;
  const view=searchComposition?.view||state.view;searchComposition=null;
  if(!input.isConnected||view!==state.view)return;
  syncSearchQuery(input);
  if(searchRenderFrame)cancelAnimationFrame(searchRenderFrame);
  // Windows and Chromium can send the final input after compositionend.
  searchRenderFrame=requestAnimationFrame(()=>{
    searchRenderFrame=0;if(searchComposition)return;
    if(input.isConnected&&view===state.view)applySearchInput(input);else renderContent();
  });
});
document.addEventListener('input',event=>{
  const input=event.target;if(!Object.hasOwn(searchStateKeys,input.id))return;
  if(event.isComposing&&!searchComposition)searchComposition={input,view:state.view};
  if(event.isComposing||searchComposition?.input===input||searchRenderFrame)return;
  applySearchInput(input);
});
document.addEventListener('change',event=>{
  if(event.target.id==='snooze-mode')syncSnoozeMode();
  if(event.target.id==='reminder-scope'){state.reminderScope=event.target.value;renderContent();}
  if(event.target.id==='website-type')syncWebsiteFields();
  if(event.target.id==='scope'){setScope(event.target.value);state.detail=null;state.messages=[];render();if(state.view==='assistant')loadMessages();}
  if(event.target.id==='fontFamily')$('.font-preview').dataset.font=event.target.value;
  if(event.target.id==='record-source'){state.recordSource=event.target.value;renderContent();}
  if(event.target.id==='provider'){
    $('#baseUrl').readOnly=event.target.value==='deepseek';
    if(event.target.value==='deepseek'){$('#baseUrl').value='https://api.deepseek.com/v1';$('#model').value=state.data.ai.models?.[0]?.id||'deepseek-flash';}
    if(event.target.value==='ollama'){$('#baseUrl').value='http://127.0.0.1:11434';$('#model').value='qwen3:8b';}
    if(event.target.value==='compatible'){$('#baseUrl').value='https://api.example.com/v1';$('#model').value='';}
  }
});
document.addEventListener('keydown',event=>{if(event.target.id==='chat-text'&&event.key==='Enter'&&!event.shiftKey&&!event.isComposing){event.preventDefault();submitChat().catch(e=>toast(e.message,true));}});
window.lvban.onChange(()=>refresh().catch(e=>toast(e.message,true)));
window.lvban.onRoute(route=>navigate(route));
window.lvban.onReminder(id=>openTaskFromNotification(id).catch(e=>toast(e.message,true)));
window.lvban.onNotice(message=>toast(message,true));
refresh().catch(e=>{$('#content').innerHTML=empty('启动遇到问题',esc(e.message));});
