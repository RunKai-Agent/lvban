const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const root=path.resolve(__dirname,'..');
const releaseRoot=path.join(root,'release');
const packageName=process.env.LVBAN_PACKAGE_NAME||'Lvban-win32-x64';
if(!/^Lvban-win32-x64(?:-(?:enhancement-)?staging)?$/.test(packageName))throw new Error('Invalid package name');
const target=path.join(releaseRoot,packageName);
if(!target.startsWith(releaseRoot+path.sep))throw new Error('Invalid release target');
fs.rmSync(target,{recursive:true,force:true});
fs.cpSync(path.join(root,'node_modules','electron','dist'),target,{recursive:true});
fs.renameSync(path.join(target,'electron.exe'),path.join(target,'Lvban.exe'));
const appRoot=path.join(target,'resources','app');fs.mkdirSync(appRoot,{recursive:true});
fs.cpSync(path.join(root,'src'),path.join(appRoot,'src'),{recursive:true});
const pkg=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));delete pkg.devDependencies;delete pkg.scripts;
fs.writeFileSync(path.join(appRoot,'package.json'),JSON.stringify(pkg,null,2));
const skipped=new Set(['electron','@electron','@electron-internal','@types','undici-types','env-paths','progress','sumchecker','semver']);
for(const name of fs.readdirSync(path.join(root,'node_modules'))){
  if(name.startsWith('.')||skipped.has(name))continue;
  fs.cpSync(path.join(root,'node_modules',name),path.join(appRoot,'node_modules',name),{recursive:true,dereference:true});
}
for(const f of ['README.md','OPEN_SOURCE.md','VALIDATION.md','LICENSE'])fs.copyFileSync(path.join(root,f),path.join(target,f));
fs.copyFileSync(path.join(root,'src','ui','icon.ico'),path.join(target,'lvban.ico'));
fs.writeFileSync(path.join(target,'启动律伴.cmd'),'@echo off\r\nstart "" "%~dp0Lvban.exe"\r\n');
fs.writeFileSync(path.join(root,'启动律伴.cmd'),'@echo off\r\nstart "" "%~dp0release\\Lvban-win32-x64\\Lvban.exe"\r\n');
const manifest=[];
function walk(dir){for(const entry of fs.readdirSync(dir,{withFileTypes:true})){const filename=path.join(dir,entry.name);if(entry.isDirectory())walk(filename);else manifest.push({path:path.relative(target,filename),size:fs.statSync(filename).size,sha256:createHash('sha256').update(fs.readFileSync(filename)).digest('hex')});}}
walk(target);fs.writeFileSync(path.join(releaseRoot,'manifest.json'),JSON.stringify({version:pkg.version,platform:'win32-x64',files:manifest},null,2));
console.log(JSON.stringify({target,files:manifest.length,totalMB:(manifest.reduce((a,f)=>a+f.size,0)/1048576).toFixed(1)}));
