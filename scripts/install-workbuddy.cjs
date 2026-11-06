const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {createHash}=require('node:crypto');
const root=path.resolve(__dirname,'..');
const target=path.join(root,'release','Lvban-WorkBuddy-MCP');
const source=path.join(root,'integrations','workbuddy');
const exe=process.platform==='darwin'?path.join(root,'release',`Lvban-darwin-${process.arch}`,'律伴.app','Contents','MacOS','Electron'):path.join(root,'release','Lvban-win32-x64','Lvban.exe');
if(!fs.existsSync(exe))throw new Error('请先准备律伴桌面应用');
fs.mkdirSync(target,{recursive:true});
for(const file of ['server.mjs','bridge-client.mjs','package.json','README.md'])fs.copyFileSync(path.join(source,file),path.join(target,file));
fs.copyFileSync(path.join(root,'src','mcp-tools.cjs'),path.join(target,'mcp-tools.cjs'));
fs.cpSync(path.join(source,'node_modules'),path.join(target,'node_modules'),{recursive:true,dereference:true,filter:filename=>!path.relative(path.join(source,'node_modules'),filename).split(path.sep).some(p=>p.startsWith('.'))});
fs.mkdirSync(path.join(target,'runtime'),{recursive:true});
const runtime=path.join(target,'runtime',process.platform==='win32'?'node.exe':'node');
const hashFile=filename=>createHash('sha256').update(fs.readFileSync(filename)).digest('hex');
if(!fs.existsSync(runtime)||hashFile(runtime)!==hashFile(process.execPath))fs.copyFileSync(process.execPath,runtime);
const entry={type:'stdio',command:runtime,args:[path.join(target,'server.mjs')],env:{LVBAN_EXE:exe,LVBAN_DATA_DIR:path.join(process.platform==='darwin'?path.join(os.homedir(),'Library','Application Support'):process.env.APPDATA,'Lvban')}};
const wbRoot=path.join(os.homedir(),'.workbuddy');fs.mkdirSync(wbRoot,{recursive:true});
const configPath=path.join(wbRoot,'mcp.json');
let config={mcpServers:{}};
if(fs.existsSync(configPath)){
  const bytes=fs.readFileSync(configPath);config=JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/,''));
  fs.writeFileSync(configPath+'.lvban-backup-'+Date.now()+'.json',bytes);
}
if(!config||typeof config!=='object'||Array.isArray(config)||config.mcpServers&&(typeof config.mcpServers!=='object'||Array.isArray(config.mcpServers)))throw new Error('已有WorkBuddy配置结构异常，请通过界面添加');
config.mcpServers??={};
if(config.mcpServers['lvban-lawyer']&&JSON.stringify(config.mcpServers['lvban-lawyer'])!==JSON.stringify(entry))throw new Error('已有同名MCP服务，请在界面核对后再更新');
config.mcpServers['lvban-lawyer']=entry;
const temporary=configPath+'.lvban-tmp';fs.writeFileSync(temporary,JSON.stringify(config,null,2));
try{fs.renameSync(temporary,configPath);}catch(e){if(e.code!=='EXDEV')throw e;fs.copyFileSync(temporary,configPath);fs.unlinkSync(temporary);}
fs.writeFileSync(path.join(target,'workbuddy-mcp.json'),JSON.stringify({mcpServers:{'lvban-lawyer':entry}},null,2));
fs.writeFileSync(path.join(target,'NODE_VERSION.txt'),process.version+'\n');
const readme='律伴 WorkBuddy MCP\n\n已添加用户级配置：'+configPath+'\n服务器名称：lvban-lawyer\n\n在WorkBuddy的MCP服务管理中确认启用，连接后支持16个工具。\n调用示例：\n1. 用律伴查看关注公司和每日检查状态。\n2. 用律伴检查天邦食品股份有限公司的公开诉讼信息，列出来源。\n3. 用律伴提醒我明天下午3点回访客户，提前30分钟提醒。\n4. 用律伴建立一个案件，并记录今天上午10点的客户沟通。\n\n调用工具会按需启动律伴托盘进程，与桌面应用共用数据库。仅用户明确指令才写入；日期时间需核对。API密钥留在律伴中，配置文件不含密钥。\n迁移到其他电脑需先安装律伴，并重新运行安装脚本更新绝对路径。\n';
fs.writeFileSync(path.join(target,'使用说明.txt'),readme);
console.log(JSON.stringify({configPath,server:'lvban-lawyer',runtimeVersion:process.version,entry,configSha256:createHash('sha256').update(fs.readFileSync(configPath)).digest('hex')},null,2));
