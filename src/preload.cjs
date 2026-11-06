const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('lvban',{
  call:async(op,data)=>{const r=await ipcRenderer.invoke('lvban:call',op,data);if(!r.ok)throw new Error(r.error);return r.value;},
  onChange:fn=>ipcRenderer.on('lvban:changed',()=>fn()),
  onRoute:fn=>ipcRenderer.on('lvban:route',(_e,r)=>fn(r)),
  onReminder:fn=>ipcRenderer.on('lvban:reminder',(_e,id)=>fn(id)),
  onNotice:fn=>ipcRenderer.on('lvban:notice',(_e,s)=>fn(s))
});
