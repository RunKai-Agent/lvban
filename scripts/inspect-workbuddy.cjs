const fs=require('node:fs');
const path=require('node:path');
const root=path.join(process.env.USERPROFILE,'.workbuddy');
const s=JSON.parse(fs.readFileSync(path.join(root,'settings.json'),'utf8'));
console.log(JSON.stringify({clawKeys:Object.keys(s.claw||{})}));
const log=fs.readFileSync(path.join(root,'logs/main.log'),'utf8').split(/\r?\n/).filter(l=>/mcp\.json|\.mcp\.json|mcpServers/.test(l)).slice(-30);
console.log(JSON.stringify({configPaths:[...new Set(log.flatMap(l=>l.match(/[A-Za-z]:[^\s"'<>]*(?:mcp\.json|\.mcp\.json)/g)||[]))]}));
