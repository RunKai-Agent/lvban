const fs=require('node:fs');
const path=require('node:path');
const {spawn}=require('node:child_process');
const root=path.resolve(__dirname,'..');
const output=path.join(root,'qa');fs.mkdirSync(output,{recursive:true});
const stdout=fs.openSync(path.join(output,'desktop-stdout.log'),'a');
const stderr=fs.openSync(path.join(output,'desktop-stderr.log'),'a');
const child=spawn(require('electron'),[path.join(root,'tests','desktop-smoke.cjs'),'--background'],{
  cwd:root,windowsHide:true,stdio:['ignore',stdout,stderr],env:{...process.env,LVBAN_TEST_PARENT_PID:String(process.pid)}
});
fs.closeSync(stdout);fs.closeSync(stderr);
const timeout=setTimeout(()=>{child.kill();process.exitCode=1;},70000);
function cleanup(){clearTimeout(timeout);if(child.exitCode===null)child.kill();}
process.once('exit',cleanup);
child.once('error',error=>{fs.appendFileSync(path.join(output,'desktop-stderr.log'),error.stack+'\n');clearTimeout(timeout);process.exitCode=1;});
child.once('exit',code=>{
  clearTimeout(timeout);process.exitCode=code??1;
  const result=path.join(output,'desktop-results.json');
  if(fs.existsSync(result))process.stdout.write(fs.readFileSync(result,'utf8')+'\n');
});
for(const stream of [process.stdout,process.stderr])stream.on('error',error=>{if(error.code!=='EPIPE')throw error;});
