import fs from 'node:fs';
import path from 'node:path';
import {Client} from '@modelcontextprotocol/client';
import {StdioClientTransport} from '@modelcontextprotocol/client/stdio';
const config=JSON.parse(fs.readFileSync(path.join(process.env.USERPROFILE,'.workbuddy','mcp.json'),'utf8')).mcpServers['lvban-lawyer'];
const client=new Client({name:'lvban-workbuddy-verification',version:'1.0.0'});
const transport=new StdioClientTransport({command:config.command,args:config.args,env:{...process.env,...config.env},stderr:'pipe'});
try{
  await client.connect(transport);
  const tools=await client.listTools();
  const call=async(name,args={})=>{const result=await client.callTool({name,arguments:args});if(result.isError)throw new Error(result.content[0].text);return JSON.parse(result.content[0].text);};
  const status=await call('lvban_status');const records=await call('lvban_list_litigation_records',{limit:100});
  const summaryRecord=records.find(r=>r.analyzedAt);const detail=summaryRecord?await call('lvban_get_litigation_record',{recordId:summaryRecord.id}):null;
  const result={status:'passed',version:status.version,toolCount:tools.tools.length,companies:status.companies.length,publicRecords:records.length,existingSummary:!!detail?.analysis,dailyHour:status.monitorSettings.hour,checkedAt:new Date().toISOString()};
  fs.writeFileSync(path.resolve(import.meta.dirname,'../../qa/workbuddy-mcp-results.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
}finally{await client.close();}
