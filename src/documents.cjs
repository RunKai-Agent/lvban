const fs = require('node:fs');
const path = require('node:path');
async function extractDocument(filename) {
  const ext = path.extname(filename).toLowerCase();
  if (!['.txt','.md','.pdf','.docx'].includes(ext)) throw new Error('支持 TXT、Markdown、DOCX 和有文字层的 PDF');
  if (fs.statSync(filename).size>25*1024*1024) throw new Error('单份材料最多 25 MB');
  const bytes=fs.readFileSync(filename);
  let pages;
  if(ext==='.pdf') {
    const {PDFParse}=require('pdf-parse');
    const parser=new PDFParse({data:bytes,isEvalSupported:false,disableFontFace:true});
    try {
      const result=await parser.getText();
      pages=result.pages.map(p=>({page:p.num,text:p.text}));
    } finally { await parser.destroy(); }
  } else if(ext==='.docx') {
    const result=await require('mammoth').extractRawText({buffer:bytes});
    pages=[{page:null,text:result.value}];
  } else {
    let text=new TextDecoder('utf-8').decode(bytes);
    if (text.includes('\uFFFD')) text=new TextDecoder('gb18030').decode(bytes);
    pages=[{page:null,text:text.replace(/^\uFEFF/,'')}];
  }
  return {ext,bytes,pages,name:path.basename(filename)};
}
module.exports={extractDocument};
