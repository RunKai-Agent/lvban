const {randomUUID,createHash}=require('node:crypto');
const {isIP}=require('node:net');
const {load}=require('cheerio/slim');
const TYPES=['builtin','auto','html','rss','json','manual'];
const clean=(v,n=20000)=>String(v??'').trim().slice(0,n);
const textHTML=value=>{const $=load(String(value??''));$('script,style,noscript').remove();$('br').replaceWith('\n');$('p,div,tr').append('\n');return $.root().text().replace(/[ \t\r]+/g,' ').replace(/\n\s*\n/g,'\n').trim();};
function publicURL(value){
  let u;try{u=new URL(value);}catch{throw new Error('请输入完整网址，例如 https://www.example.com/');}
  if(!['https:','http:'].includes(u.protocol)||u.username||u.password)throw new Error('网址需使用 HTTP 或 HTTPS，且不能含账号密码');
  const host=u.hostname.toLowerCase().replace(/^\[|\]$/g,'').replace(/\.$/,'');
  const ipv4=host.split('.').map(Number);
  if(host==='localhost'||/\.(?:localhost|local|internal)$/.test(host)||host==='::1'||host==='::'||/^(?:f[cd]|fe[89ab]|::ffff:)/i.test(host)||(isIP(host)===4&&(ipv4[0]===0||ipv4[0]===10||ipv4[0]===127||ipv4[0]>=224||(ipv4[0]===169&&ipv4[1]===254)||(ipv4[0]===172&&ipv4[1]>=16&&ipv4[1]<=31)||(ipv4[0]===192&&ipv4[1]===168))))throw new Error('自动监控请使用公开网站地址');
  u.hash='';return u.href;
}
function names(company){let aliases=company.aliases||[];if(typeof aliases==='string'){try{aliases=JSON.parse(aliases);}catch{aliases=[];}}return [...new Set([company.name,...aliases].map(x=>clean(x,200)).filter(Boolean))].slice(0,6);}
function matches(text,company){const normalized=String(text).replace(/\s/g,'').toLowerCase();return names(company).some(n=>normalized.includes(n.replace(/\s/g,'').toLowerCase()));}
function expandURL(template,company,keyword=company.name){
  if(/^[a-z]+:\/\/[^/?#]*\{/i.test(template))throw new Error('公司占位符只能用于网址路径或查询参数');
  const substitutions={company:company.name,keyword,creditCode:company.creditCode||''};
  const value=String(template).replace(/\{([^{}]+)\}/g,(_s,key)=>{if(!Object.hasOwn(substitutions,key))throw new Error('支持的占位符为 {company}、{keyword}、{creditCode}');return encodeURIComponent(substitutions[key]);});
  return publicURL(value);
}
function origins(website){const c=website.config||{};return new Set([new URL(publicURL(website.url)).origin,new URL(expandURL(c.queryUrl||website.url,{name:'公司',creditCode:''})).origin,...(c.allowedOrigins||[]).map(v=>new URL(publicURL(v)).origin)]);}
function sourceURL(value,website,base=website.url){const url=publicURL(new URL(String(value),base).href);if(!origins(website).has(new URL(url).origin))throw new Error('记录链接不属于已配置的网站，请补充允许的原文来源网址');return url;}
function validateSelector(value,label){const selector=clean(value,400);if(selector)try{load('<div></div>')(selector);}catch{throw new Error(label+'格式不正确');}return selector;}
function validatePath(value,label){const v=clean(value,200);if(v&&!/^[a-zA-Z0-9_$-]+(?:\.[a-zA-Z0-9_$-]+)*$/.test(v))throw new Error(label+'请使用以点分隔的字段名');if(v.split('.').some(p=>['__proto__','prototype','constructor'].includes(p)))throw new Error(label+'含不支持的字段');return v;}
function normalizeWebsite(data,prior){
  const name=clean(data.name,120);if(!name)throw new Error('请输入网站名称');
  const type=prior?.builtin?prior.type:clean(data.type||'auto',20);if(!TYPES.includes(type)||(!prior?.builtin&&type==='builtin'))throw new Error('网站读取方式无效');
  const url=publicURL(data.url||'');
  if(prior?.builtin&&url!==prior.url)throw new Error('内置网站的地址由专用查询适配器维护；可另行添加自定义网站');
  const raw=data.config||{};
  let config={};
  if(!prior?.builtin){
    const queryUrl=clean(raw.queryUrl||url,2000);expandURL(queryUrl,{name:'测试公司',creditCode:'000000000000000000'});
    const allowedOrigins=(Array.isArray(raw.allowedOrigins)?raw.allowedOrigins:String(raw.allowedOrigins||'').split(/[\n,，]/)).map(x=>x.trim()).filter(Boolean).slice(0,10).map(x=>new URL(publicURL(x)).origin);
    config={queryUrl,allowedOrigins:[...new Set(allowedOrigins)],itemSelector:validateSelector(raw.itemSelector||'article, .list-item, .news-item, li','记录区域'),titleSelector:validateSelector(raw.titleSelector||'a[href]','标题位置'),linkSelector:validateSelector(raw.linkSelector||'a[href]','链接位置'),dateSelector:validateSelector(raw.dateSelector||'time, .date, .time','日期位置'),bodySelector:validateSelector(raw.bodySelector||'','正文位置'),itemsPath:validatePath(raw.itemsPath||'','列表字段'),titleField:validatePath(raw.titleField||'title','标题字段'),urlField:validatePath(raw.urlField||'url','链接字段'),dateField:validatePath(raw.dateField||'publishedAt','日期字段'),bodyField:validatePath(raw.bodyField||'content','内容字段'),idField:validatePath(raw.idField||'id','标识字段')};
  }
  return {id:prior?.id||randomUUID(),name,url,type,automatic:prior?.builtin?!!prior.automatic:type!=='manual',builtin:prior?.builtin||false,enabled:data.enabled===false||data.enabled===0?false:true,scope:clean(data.scope,1000)||'按公司全称或已配置别名匹配公开记录。',config,deleted:false};
}
function migrateWebsites(db,builtins){
  const fresh=!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='watch_websites'").get();
  db.exec(`CREATE TABLE IF NOT EXISTS watch_websites(id TEXT PRIMARY KEY,name TEXT NOT NULL,url TEXT NOT NULL,type TEXT NOT NULL,automatic INTEGER NOT NULL,builtin INTEGER NOT NULL,enabled INTEGER NOT NULL,scope TEXT,config TEXT NOT NULL,deleted INTEGER NOT NULL DEFAULT 0,createdAt TEXT,updatedAt TEXT);
    CREATE INDEX IF NOT EXISTS watch_source_enabled ON watch_sources(companyId,enabled);`);
  for(const s of builtins)db.prepare('INSERT OR IGNORE INTO watch_websites VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(s.id,s.name,s.url,s.automatic?'builtin':'manual',s.automatic?1:0,1,1,s.scope,'{}',0,new Date().toISOString(),new Date().toISOString());
  // Older databases had two automatic source assignments. Add only built-in manual entries.
  if(fresh)for(const c of db.prepare('SELECT id FROM watch_companies').all())for(const s of builtins.filter(s=>!s.automatic))db.prepare('INSERT OR IGNORE INTO watch_sources(companyId,sourceId,status,message,enabled) VALUES(?,?,?,?,1)').run(c.id,s.id,'manual',s.scope);
}
class WebsiteRepository{
  constructor(store){this.store=store;this.db=store.db;}
  all(includeDeleted=false){return this.db.prepare('SELECT * FROM watch_websites '+(includeDeleted?'':'WHERE deleted=0 ')+'ORDER BY builtin DESC,createdAt').all().map(r=>({...r,config:JSON.parse(r.config),automatic:!!r.automatic,builtin:!!r.builtin,enabled:!!r.enabled,deleted:!!r.deleted,companyIds:this.db.prepare('SELECT companyId FROM watch_sources WHERE sourceId=? AND enabled=1').all(r.id).map(x=>x.companyId)}));}
  get(id){const r=this.all(true).find(s=>s.id===id);if(!r)throw new Error('网站不存在');return r;}
  save(data){
    const old=data.id?this.get(data.id):null;if(old?.deleted)throw new Error('该网站已移除，请重新添加');
    if(!old&&this.all().length>=100)throw new Error('最多可配置100个网站');
    const value=normalizeWebsite(data,old);
    const companyIds=data.companyIds??old?.companyIds??this.db.prepare('SELECT id FROM watch_companies').all().map(c=>c.id);
    if(!Array.isArray(companyIds)||companyIds.length>500)throw new Error('关联公司名单无效');
    const valid=new Set(this.db.prepare('SELECT id FROM watch_companies').all().map(c=>c.id));for(const id of companyIds)if(!valid.has(id))throw new Error('关联公司不存在');
    const changed=old&&(old.url!==value.url||old.type!==value.type||JSON.stringify(old.config)!==JSON.stringify(value.config));
    this.store.transaction(()=>{
      this.db.prepare('INSERT INTO watch_websites VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,url=excluded.url,type=excluded.type,automatic=excluded.automatic,enabled=excluded.enabled,scope=excluded.scope,config=excluded.config,updatedAt=excluded.updatedAt').run(value.id,value.name,value.url,value.type,value.automatic?1:0,value.builtin?1:0,value.enabled?1:0,value.scope,JSON.stringify(value.config),0,old?.createdAt||new Date().toISOString(),new Date().toISOString());
      this.db.prepare('UPDATE watch_sources SET enabled=0 WHERE sourceId=?').run(value.id);
      for(const companyId of new Set(companyIds))this.db.prepare('INSERT INTO watch_sources(companyId,sourceId,status,message,enabled) VALUES(?,?,?,?,1) ON CONFLICT(companyId,sourceId) DO UPDATE SET enabled=1').run(companyId,value.id,value.automatic?'pending':'manual',value.automatic?'等待首次检查':value.scope);
      if(changed)this.db.prepare('UPDATE watch_sources SET baselineAt=NULL,nextAt=NULL,status=?,message=? WHERE sourceId=?').run(value.automatic?'pending':'manual',value.automatic?'网站查询规则已调整，将重新建立基线':value.scope,value.id);
      this.store.audit(old?'编辑监控网站':'添加监控网站',value.id);
    });return this.get(value.id);
  }
  remove(id){const s=this.get(id);if(s.builtin)throw new Error('内置网站可暂停使用，请在网站编辑中取消启用');this.store.transaction(()=>{this.db.prepare('UPDATE watch_websites SET deleted=1,enabled=0 WHERE id=?').run(id);this.db.prepare('UPDATE watch_sources SET enabled=0 WHERE sourceId=?').run(id);this.store.audit('移除监控网站',id);});}
}
async function download(url,website,{fetchImpl=fetch,signal}={}){
  let current=sourceURL(url,website);const requestSignal=signal?AbortSignal.any([signal,AbortSignal.timeout(25000)]):AbortSignal.timeout(25000);
  for(let i=0;i<4;i++){
    const r=await fetchImpl(current,{headers:{Accept:'text/html,application/json,application/rss+xml,application/atom+xml,application/xml'},signal:requestSignal,redirect:'manual',credentials:'omit'});
    if([301,302,303,307,308].includes(r.status)){const dest=r.headers.get('location');await r.body?.cancel();if(!dest)throw new Error('网站跳转缺少目标地址');current=sourceURL(new URL(dest,current).href,website);continue;}
    if(!r.ok)throw new Error(`网站返回 HTTP ${r.status}，请核验地址或访问权限`);
    if(Number(r.headers.get('content-length'))>5*1024*1024){await r.body?.cancel();throw new Error('网站响应超过5MB，请改用记录列表或订阅地址');}
    const chunks=[];let size=0;const reader=r.body.getReader();
    try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>5*1024*1024){await reader.cancel();throw new Error('网站响应超过5MB');}chunks.push(Buffer.from(value));}}finally{reader.releaseLock();}
    const bytes=Buffer.concat(chunks),contentType=r.headers.get('content-type')||'';
    const charset=contentType.match(/charset\s*=\s*["']?([a-z0-9_-]+)/i)?.[1]||bytes.subarray(0,1500).toString('latin1').match(/(?:charset|encoding)\s*=\s*["']?([a-z0-9_-]+)/i)?.[1]||'utf-8';
    let raw;try{raw=new TextDecoder(charset).decode(bytes);}catch{raw=bytes.toString('utf8');}
    return {raw,contentType,url:current};
  }throw new Error('网站跳转次数过多，请使用最终公开查询地址');
}
const getField=(value,p)=>{if(!p)return value;for(const part of p.split('.'))value=value!=null&&Object.hasOwn(Object(value),part)?value[part]:undefined;return value;};
function isoDate(value){const s=clean(value,150),match=s.match(/(20\d{2})[年./-](\d{1,2})[月./-](\d{1,2})/);if(match){const d=`${match[1]}-${match[2].padStart(2,'0')}-${match[3].padStart(2,'0')}`,parsed=new Date(d+'T00:00:00Z');return Number.isFinite(parsed.getTime())&&parsed.toISOString().slice(0,10)===d?d:'';}if(s&&Number.isFinite(Date.parse(s)))return new Date(s).toISOString().slice(0,10);return '';}
function makeRecord(value,website,base){
  const title=clean(textHTML(value.title),600),excerpt=clean(textHTML(value.excerpt),12000);if(!title)throw new Error('部分记录没有标题，请检查标题读取规则');
  const url=sourceURL(value.url||base,website,base);
  return {sourceKey:createHash('sha256').update(String(value.id||(url!==publicURL(base)?url:title+'|'+isoDate(value.date)))).digest('hex'),title,url,category:'网站公开记录',publishedAt:isoDate(value.date),excerpt:excerpt||title,court:''};
}
function parseCustom(raw,website,company,base=website.url,contentType=''){
  const c=website.config||{};let type=website.type;
  if(type==='auto')type=/json/i.test(contentType)||/^\s*[\[{]/.test(raw)?'json':/<(?:rss|feed)(?:\s|>)/i.test(raw)?'rss':'html';
  const all=[];let total=0,unsupported=0;
  const add=value=>{total++;if(!matches(textHTML(value.title)+' '+textHTML(value.excerpt),company))return;try{all.push(makeRecord(value,website,base));}catch(e){if(/不属于已配置/.test(e.message)){unsupported++;return;}throw e;}};
  if(type==='rss'){
    const $=load(raw,{xmlMode:true});if(!$('rss,feed').length)throw new Error('没有识别到RSS或Atom订阅，请核对订阅地址');
    $('item,entry').slice(0,501).each((_i,el)=>{const item=$(el),link=item.find('link[href]').filter((_i,l)=>!$(l).attr('rel')||$(l).attr('rel')==='alternate').first();add({id:item.find('guid,id').first().text(),title:item.find('title').first().text(),url:link.attr('href')||item.find('link').first().text()||base,date:item.find('pubDate,published,updated').first().text(),excerpt:item.find('content\\:encoded,description,content,summary').first().text()});});
  }else if(type==='json'){
    let data;try{data=JSON.parse(raw);}catch{throw new Error('网站未返回有效JSON，可能需要登录或使用其他读取方式');}
    let items=c.itemsPath?getField(data,c.itemsPath):Array.isArray(data)?data:[data?.items,data?.data?.items,data?.data?.list,data?.list,data?.data,data?.results].find(Array.isArray);
    if(!Array.isArray(items))throw new Error('没有找到JSON记录列表，请填写正确的列表字段');
    for(const row of items.slice(0,501))add({id:getField(row,c.idField||'id'),title:getField(row,c.titleField||'title'),url:getField(row,c.urlField||'url')||row.link||base,date:getField(row,c.dateField||'publishedAt')||row.date,excerpt:getField(row,c.bodyField||'content')||row.description||''});
    total=items.length;
  }else if(type==='html'){
    const $=load(raw);$('script,style,noscript').remove();
    const documentBase=$('base[href]').first().attr('href');if(documentBase)base=sourceURL(documentBase,website,base);
    const pageText=$.root().text().trim();
    if(pageText.length<1200&&(/请输入验证码|请先登录|访问被拒绝|Access denied|Enable JavaScript/i.test(pageText)||$('input[name="captcha"],input[name="verifyCode"],input[type="password"]').length))throw new Error('页面需要登录或验证码，请改为人工查询入口');
    const items=$(c.itemSelector||'article, .list-item, .news-item, li');if(!items.length)throw new Error('未找到可读取的记录区域；页面可能需要脚本加载，请测试或调整读取规则');
    total=items.length;
    items.slice(0,500).each((_i,el)=>{const row=$(el),title=row.find(c.titleSelector||'a[href]').first(),link=row.find(c.linkSelector||'a[href]').first();if(!title.text().trim())return;const value={id:row.attr('data-id'),title:title.text(),url:link.attr('href')||base,date:row.find(c.dateSelector||'time, .date, .time').first().attr('datetime')||row.find(c.dateSelector||'time, .date, .time').first().text(),excerpt:c.bodySelector?row.find(c.bodySelector).text():row.text()};const prior=total;add(value);total=prior;});
  }else throw new Error('该网站为人工查询入口');
  const records=[...new Map(all.map(r=>[r.sourceKey,r])).values()].slice(0,500),partial=total>500||unsupported>0;
  return {records,total,scanned:Math.min(total,500),partial,message:partial?`已读取前 ${Math.min(total,500)} 条，匹配 ${records.length} 条${unsupported?'；'+unsupported+'条原文链接需补充允许的来源网址':''}`:`已读取 ${total} 条，按全称或别名匹配 ${records.length} 条`,type};
}
async function customWebsite(company,website,options={}){
  const query=website.config?.queryUrl||website.url;
  const keywords=query.includes('{keyword}')?names(company):[company.name];
  const urls=[...new Set(keywords.map(k=>expandURL(query,company,k)))];const results=[];
  for(const url of urls){const body=await download(url,website,options);results.push(parseCustom(body.raw,website,company,body.url,body.contentType));}
  const records=[...new Map(results.flatMap(r=>r.records).map(r=>[r.sourceKey,r])).values()];
  return {records,total:results.reduce((n,r)=>n+r.total,0),scanned:results.reduce((n,r)=>n+r.scanned,0),partial:results.some(r=>r.partial),message:results.length>1?`按 ${results.length} 个关键词查询，匹配 ${records.length} 条去重记录`:results[0].message};
}
module.exports={TYPES,WebsiteRepository,migrateWebsites,normalizeWebsite,publicURL,sourceURL,expandURL,names,matches,parseCustom,customWebsite,textHTML};
