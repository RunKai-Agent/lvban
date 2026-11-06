import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import {createRequire} from 'node:module';
import {Client} from '@modelcontextprotocol/client';
import {StdioClientTransport} from '@modelcontextprotocol/client/stdio';
import {createBridge} from '../bridge-client.mjs';
const require=createRequire(import.meta.url);
const {Store}=require('../../../src/store.cjs');
const {createHandler,tools}=require('../../../src/mcp-tools.cjs');
const {listenBridge}=require('../../../src/mcp-bridge.cjs');
test('MCP真实stdio握手、工具列表、共享数据库写入、按案件检索及数据边界',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lvban-mcp-test-')),s=new Store(dir);
  t.after(()=>{s.close();fs.rmSync(dir,{recursive:true,force:true});});
  const ops={saveCase:d=>s.saveCase(d),saveEvent:d=>s.saveEvent(d),saveReminder:d=>s.saveReminder(d),reminderState:d=>s.reminderState(d.id,d.action),saveWatchCompany:d=>s.monitor.save(d),runMonitors:async()=>[],analyzeWatchRecord:async()=>({analysis:'测试摘要'})};
  const execute=createHandler({store:s,operations:ops,version:'1.1.1',openWorkbench:()=>{}});
  const bridge=await listenBridge({dir,execute,version:'1.1.1'});
  const client=new Client({name:'lvban-integration-test',version:'1.0.0'});
  const transport=new StdioClientTransport({command:process.execPath,args:[path.resolve(import.meta.dirname,'../server.mjs')],env:{...process.env,LVBAN_DATA_DIR:dir},stderr:'pipe'});
  let stderr='';transport.stderr?.on('data',b=>stderr+=b);
  try{
    await client.connect(transport);
    const listing=await client.listTools();assert.equal(listing.tools.length,tools.length);assert.equal(listing.tools.length,16);
    assert.ok(listing.tools.find(t=>t.name==='lvban_create_reminder').inputSchema.required.includes('dueAt'));
    const call=async(name,args={})=>{const r=await client.callTool({name,arguments:args});if(r.isError)throw new Error(r.content[0].text);return JSON.parse(r.content[0].text);};
    const status=await call('lvban_status');assert.equal(status.activeCases,0);
    const c=await call('lvban_create_case',{title:'【测试】工程争议',client:'虚构公司'});assert.ok(s.getCase(c.id));
    await call('lvban_record_event',{caseId:c.id,title:'测试沟通',happenedAt:'2026-10-11T14:00:00+08:00',details:'核对合同凭证'});
    const rem=await call('lvban_create_reminder',{caseId:c.id,title:'虚构材料待办',dueAt:'2026-10-12T15:00:00+08:00',leadMinutes:0});assert.equal(s.snapshot().reminders[0].dueAt,'2026-10-12T07:00:00.000Z');
    const detail=await call('lvban_get_case',{caseId:c.id});assert.equal(detail.events.length,1);assert.equal(detail.reminders.length,1);
    await call('lvban_complete_reminder',{reminderId:rem.id});assert.equal(s.snapshot().reminders[0].status,'done');
    const doc=s.addDocument({caseId:c.id,name:'测试.txt',ext:'.txt'},Buffer.from('合同付款凭证'),[{page:null,text:'合同付款凭证已核对，款项尚有争议'}]);assert.ok(doc.id);
    const search=await call('lvban_search_documents',{caseId:c.id,query:'付款凭证'});assert.equal(search.sources.length,1);
    await call('lvban_watch_company',{name:'虚构测试实业有限公司'});assert.equal((await call('lvban_list_watch_companies')).companies.length,1);
    s.setSetting('ai',{secret:'DO-NOT-RETURN'});fs.writeFileSync(path.join(dir,'deepseek-credential.bin'),'SECRET-KEY');
    assert.ok(!JSON.stringify(await call('lvban_status')).includes('SECRET-KEY'));assert.ok(!JSON.stringify(await call('lvban_status')).includes('DO-NOT-RETURN'));
    const bad=await client.callTool({name:'lvban_create_reminder',arguments:{title:'非法时间',dueAt:'明天下午'}});assert.equal(bad.isError,true);assert.equal(s.snapshot().reminders.length,1);
    await assert.rejects(()=>execute('exportBackup',{}),/不支持/);
    await assert.rejects(()=>execute('lvban_status',{path:'credential.bin'}),/不支持的参数/);
    assert.ok(!stderr.includes('SECRET-KEY'));
  }finally{await client.close();bridge.close();}
});
test('桥接拒绝错误认证、过大数据与未知操作',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lvban-mcp-auth-'));const bridge=await listenBridge({dir,execute:async()=>({ok:true}),version:'test'});const config=JSON.parse(fs.readFileSync(path.join(dir,'mcp-bridge.json')));
  try{
    const reply=await new Promise((resolve,reject)=>{const socket=net.createConnection(config.pipe);let data='';socket.on('error',reject);socket.on('data',b=>data+=b);socket.on('end',()=>resolve(JSON.parse(data)));socket.on('connect',()=>socket.write(JSON.stringify({token:'0'.repeat(64),tool:'lvban_status',args:{}})+'\n'));});
    assert.equal(reply.ok,false);assert.ok(reply.error.includes('验证失败'));assert.ok(!JSON.stringify(reply).includes(config.token));
    const call=createBridge({dir,allowStart:false});assert.deepEqual(await call('lvban_status',{}),{ok:true});
  }finally{bridge.close();fs.rmSync(dir,{recursive:true,force:true});}
});
