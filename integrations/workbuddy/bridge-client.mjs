import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
export function createBridge({dir=process.env.LVBAN_DATA_DIR||path.join(process.platform==='darwin'?path.join(os.homedir(),'Library','Application Support'):(process.env.APPDATA||''), 'Lvban'),exe=process.env.LVBAN_EXE||path.resolve(import.meta.dirname,'../../release/Lvban-win32-x64/Lvban.exe'),allowStart=true}={}){
  let starting;
  const info=()=>{const value=JSON.parse(fs.readFileSync(path.join(dir,'mcp-bridge.json'),'utf8'));const hash=createHash('sha256').update(path.resolve(dir).toLowerCase()).digest('hex').slice(0,24);const expected=process.platform==='win32'?'\\\\.\\pipe\\lvban-mcp-'+hash:path.join(dir,'mcp-'+hash+'.sock');if(value.protocol!==1||value.pipe!==expected||!/^[0-9a-f]{64}$/.test(value.token))throw new Error('本地连接配置无效，请重新启动律伴');return value;};
  const connect=value=>new Promise((resolve,reject)=>{const socket=net.createConnection(value.pipe);const timer=setTimeout(()=>{socket.destroy();reject(new Error('律伴连接超时'));},2000);socket.once('error',e=>{clearTimeout(timer);reject(e);});socket.once('connect',()=>{clearTimeout(timer);socket.removeAllListeners('error');socket.on('error',()=>{});resolve(socket);});});
  async function ready(){
    try{const value=info();return {value,socket:await connect(value)};}catch{}
    if(!allowStart)throw new Error('律伴未运行');
    if(!starting)starting=(async()=>{
      if(!fs.existsSync(exe))throw new Error('未找到律伴桌面程序，请检查 LVBAN_EXE 设置');
      const child=spawn(exe,['--background'],{cwd:path.dirname(exe),windowsHide:true,detached:true,stdio:'ignore'});child.on('error',()=>{});child.unref();
      for(let i=0;i<30;i++){await wait(400);try{const value=info(),socket=await connect(value);socket.destroy();return;}catch{}}
      throw new Error('律伴未能启动，请打开桌面快捷方式后重试');
    })().finally(()=>starting=null);
    await starting;const value=info();return {value,socket:await connect(value)};
  }
  return async(tool,args)=>{
    const {value,socket}=await ready();
    return new Promise((resolve,reject)=>{
      let text='',finished=false;
      const done=(err,result)=>{if(finished)return;finished=true;clearTimeout(timer);socket.destroy();err?reject(err):resolve(result);};
      const timer=setTimeout(()=>done(new Error('操作未在3分钟内返回；请先查看律伴记录确认结果，避免重复提交写入请求')),180000);
      socket.on('error',()=>done(new Error('本地连接中断；请查看律伴记录确认结果后再操作')));
      socket.on('end',()=>{if(!finished)done(new Error('律伴未返回完整结果，请先核对记录'));});
      socket.setEncoding('utf8');socket.on('data',chunk=>{text+=chunk;if(text.length>2*1024*1024){done(new Error('返回结果过大'));return;}const end=text.indexOf('\n');if(end<0)return;try{const r=JSON.parse(text.slice(0,end));if(r.ok)done(null,r.value);else done(new Error(r.error||'操作失败'));}catch(e){done(e);}});
      socket.write(JSON.stringify({token:value.token,tool,args})+'\n');
    });
  };
}
