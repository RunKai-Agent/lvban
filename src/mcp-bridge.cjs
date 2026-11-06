const net=require('node:net');
const fs=require('node:fs');
const path=require('node:path');
const {randomBytes,createHash,timingSafeEqual}=require('node:crypto');
function bridgeFile(dir){return path.join(dir,'mcp-bridge.json');}
function listenBridge({dir,execute,version}){
  const hash=createHash('sha256').update(path.resolve(dir).toLowerCase()).digest('hex').slice(0,24);
  const pipe=process.platform==='win32'?'\\\\.\\pipe\\lvban-mcp-'+hash:path.join(dir,'mcp-'+hash+'.sock');
  const token=randomBytes(32).toString('hex');const sockets=new Set();
  const server=net.createServer(socket=>{
    sockets.add(socket);socket.on('close',()=>sockets.delete(socket));socket.on('error',()=>{});
    socket.setTimeout(180000,()=>socket.destroy());let data='',handled=false;
    const reply=value=>{const s=JSON.stringify(value);socket.end(s.length<=2*1024*1024?s+'\n':JSON.stringify({ok:false,error:'结果过大，请缩小查询范围'})+'\n');};
    socket.setEncoding('utf8');socket.on('data',chunk=>{
      if(handled)return;data+=chunk;if(data.length>128*1024){handled=true;reply({ok:false,error:'请求过大'});return;}
      const end=data.indexOf('\n');if(end<0)return;handled=true;
      let r;try{r=JSON.parse(data.slice(0,end));}catch{reply({ok:false,error:'请求格式无效'});return;}
      if(typeof r.token!=='string'||!/^[0-9a-f]{64}$/.test(r.token)||!timingSafeEqual(Buffer.from(r.token,'hex'),Buffer.from(token,'hex'))){reply({ok:false,error:'本地连接验证失败'});return;}
      Promise.resolve().then(()=>execute(r.tool,r.args||{})).then(value=>reply({ok:true,value})).catch(e=>reply({ok:false,error:e.message||'操作失败'}));
    });
  });
  return new Promise((resolve,reject)=>{
    server.once('error',reject);
    server.listen(pipe,()=>{
      try{
        const file=bridgeFile(dir),temp=file+'.tmp';
        fs.writeFileSync(temp,JSON.stringify({protocol:1,pipe,token,pid:process.pid,version}),{mode:0o600});
        try{fs.renameSync(temp,file);}catch(e){
          // Windows redirected profiles can report EXDEV even for sibling files.
          // Readers retry incomplete JSON; the pipe has a new per-launch token.
          if(e.code!=='EXDEV')throw e;
          fs.copyFileSync(temp,file);fs.unlinkSync(temp);
        }
        fs.rmSync(path.join(dir,'mcp-bridge-error.json'),{force:true});
      }
      catch(e){try{fs.writeFileSync(path.join(dir,'mcp-bridge-error.json'),JSON.stringify({code:e.code||'UNKNOWN',message:e.message,at:new Date().toISOString()}));}catch{}server.close();reject(e);return;}
      server.removeListener('error',reject);server.on('error',()=>{});
      resolve({server,close:()=>{for(const socket of sockets)socket.destroy();server.close();if(process.platform!=='win32')try{fs.unlinkSync(pipe);}catch{}}});
    });
  });
}
module.exports={listenBridge,bridgeFile};
