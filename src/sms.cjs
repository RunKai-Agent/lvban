const {createHash}=require('node:crypto');
const clean=(value,max=2000)=>String(value||'').trim().slice(0,max);
function parseSMS(value){
  const text=clean(value,50000);if(!text)throw new Error('请粘贴法院短信');
  const blocks=text.split(/(?=【[^】]{2,80}(?:法院|法庭)[^】]*】)/).map(s=>s.trim()).filter(Boolean);if(blocks.length>100)throw new Error('一次最多导入100条短信');
  return blocks.map(raw=>{
    const court=raw.match(/^【([^】]+)】/)?.[1]||'',caseNumber=raw.match(/[（(]\d{4}[）)][^\s，。；;：:]{2,60}号/)?.[0]||'';
    const recipient=raw.match(/你好[，,]\s*([^，,。]+)/)?.[1]||'',defendant=raw.match(/你申请(?:执行|保全)(.+?)(?:财产保全|[，,]本院|一案)/)?.[1]||'';
    const judge=raw.match(/承办法官(?:已确定为|为)([^，。；;、]+)/)?.[1]||'',address=raw.match(/办公地址([^，。、]+)/)?.[1]||'',phone=raw.match(/联系电话\s*([\d\-\s]{5,25})/)?.[1]?.trim()||'';
    const filing=raw.match(/已于(\d{4})年(\d{1,2})月(\d{1,2})日立案/)?.slice(1).map((s,i)=>i?s.padStart(2,'0'):s).join('-')||'';
    const title=judge?'收到承办法官确定通知':filing?'收到执行保全立案通知':'收到法院短信';
    return {raw,court,caseNumber,recipient,defendant,judge,address,phone,filingDate:filing,title,fingerprint:createHash('sha256').update(raw.replace(/\s/g,'')).digest('hex'),warning:!court||!caseNumber?'法院或案号未识别，请补充核对':''};
  });
}
function importSMS(store,data){
  if(!Array.isArray(data.items)||!data.items.length||data.items.length>100)throw new Error('请选择1至100条短信');
  const receivedAt=String(data.receivedAt||'');if(!/T.*(?:Z|[+-]\d\d:\d\d)$/.test(receivedAt)||!Number.isFinite(Date.parse(receivedAt)))throw new Error('请填写短信接收时间及完整时区');
  const results=[];return store.transaction(()=>{
    for(const item of data.items){
      const parsed=parseSMS(item.raw);if(parsed.length!==1)throw new Error('每条导入记录应包含一条法院短信');const sms=parsed[0];
      if(store.db.prepare("SELECT id FROM audit WHERE action='导入法院短信' AND entityId=?").get(sms.fingerprint)){results.push({status:'duplicate',caseNumber:sms.caseNumber});continue;}
      let caseId=item.caseId;
      if(caseId)store.assertCase(caseId);else{
        if(!item.createCase)throw new Error('请为每条短信选择案件，或允许按案号创建案件');
        const number=clean(item.caseNumber||sms.caseNumber,150),court=clean(item.court||sms.court,300),client=clean(item.recipient||sms.recipient,300);
        if(!number||!court)throw new Error('新建案件需要核对法院与案号');
        const normalize=n=>String(n).replace(/\s/g,'').replace(/\(/g,'（').replace(/\)/g,'）');
        const existing=store.snapshot().cases.find(c=>normalize(c.number)===normalize(number));
        caseId=existing?.id||store.saveCase({title:(client||'法院短信')+' · '+number,client,number,court,opponent:clean(item.defendant||sms.defendant,300),kind:'民商事',stage:'保全 / 执行跟进',notes:'从用户核对的法院短信导入，请核对当事人角色和案件信息。'}).id;
      }
      const c=store.getCase(caseId),details={...c.details},contacts={judgeName:clean(item.judgeName??sms.judge,200),judgePhone:clean(item.judgePhone??sms.phone,200),courtAddress:clean(item.courtAddress??sms.address,1000)};let updated=false;for(const [key,value] of Object.entries(contacts))if(value&&!details[key]){details[key]=value;updated=true;}if(updated)store.saveCase({...c,details});
      const event=store.saveEvent({caseId,title:clean(item.title||sms.title,300),happenedAt:receivedAt,type:'沟通',details:sms.raw,nextStep:sms.judge?'按已确认事项联系承办法官':'核对案件进程与承办法官'});
      let reminder=null;if(item.addReminder)reminder=store.saveReminder({caseId,title:'跟进：'+clean(item.title||sms.title,260),dueAt:data.followUpAt,leadMinutes:0,notes:'来自用户确认的短信跟进安排。\n'+sms.raw.slice(0,3500)});
      store.audit('导入法院短信',sms.fingerprint);results.push({status:'imported',caseId,eventId:event.id,reminderId:reminder?.id||null,caseNumber:sms.caseNumber});
    }return results;
  });
}
module.exports={parseSMS,importSMS};
