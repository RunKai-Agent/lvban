const FONT_FAMILIES=['system','yahei','songti','heiti'];
function appearance(data={}){const fontFamily=FONT_FAMILIES.includes(data.fontFamily)?data.fontFamily:'system',fontSize=Number(data.fontSize??14);if(![12,14,16,18].includes(fontSize))throw new Error('请选择12、14、16或18的字号');return {fontFamily,fontSize};}
function deepSeekConfig(model='deepseek-flash'){return {provider:'deepseek',baseUrl:'https://api.deepseek.com/v1',model:String(model).trim().slice(0,200)||'deepseek-flash',cloudConsent:true};}
module.exports={appearance,deepSeekConfig,FONT_FAMILIES};
