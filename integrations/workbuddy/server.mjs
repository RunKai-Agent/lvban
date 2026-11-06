import {McpServer} from '@modelcontextprotocol/server';
import {StdioServerTransport} from '@modelcontextprotocol/server/stdio';
import * as z from 'zod/v4';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import fs from 'node:fs';
import path from 'node:path';
import {createBridge} from './bridge-client.mjs';
const require=createRequire(import.meta.url);
const {tools}=require(fs.existsSync(path.join(import.meta.dirname,'mcp-tools.cjs'))?'./mcp-tools.cjs':'../../src/mcp-tools.cjs');
export function buildServer(call=createBridge()){
  const server=new McpServer({name:'lvban-lawyer',version:'1.0.0'},{instructions:'你现在可以通过律伴工具处理中国大陆综合律师业务。先通过列表取得对应ID；写入事件、建立案件、创建提醒或标记完成，仅在用户明确提出该操作时调用，日期时间必须核对并包含时区。诉讼监控只覆盖公开来源，未查到结果不代表无诉讼，新增发现不等于当天立案。保留来源链接；材料关键词检索不是全文审查，AI摘要需律师审核。API密钥由律伴桌面程序加密管理，不要索取、读取或复述密钥。调用工具会按需启动本地律伴，由其托盘处理提醒和每日检查。'});
  for(const t of tools)server.registerTool(t.name,{title:t.title,description:t.description,inputSchema:z.fromJSONSchema(t.inputSchema),annotations:t.annotations},async args=>{
    try{const value=await call(t.name,args);return {content:[{type:'text',text:JSON.stringify(value,null,2)}]};}
    catch(e){return {isError:true,content:[{type:'text',text:e.message||'律伴操作失败'}]};}
  });return server;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  for(const stream of [process.stdout,process.stderr])stream.on('error',()=>process.exit(0));
  const server=buildServer();
  process.stdin.on('end',()=>server.close().finally(()=>process.exit(0)));
  await server.connect(new StdioServerTransport());
}
