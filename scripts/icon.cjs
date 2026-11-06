const fs=require('node:fs');
const path=require('node:path');
const zlib=require('node:zlib');
const size=256,pixels=Buffer.alloc(size*size*4);
for(let y=0;y<size;y++)for(let x=0;x<size;x++){
  const i=(y*size+x)*4;pixels[i]=20;pixels[i+1]=44;pixels[i+2]=54;pixels[i+3]=255;
  const dx=x<35?35-x:x>220?x-220:0,dy=y<35?35-y:y>220?y-220:0;
  if(dx*dx+dy*dy>35*35)pixels[i+3]=0;
}
function point(x,y,r=4){for(let b=-r;b<=r;b++)for(let a=-r;a<=r;a++){if(a*a+b*b>r*r||x+a<0||y+b<0||x+a>=size||y+b>=size)continue;const i=((y+b)*size+x+a)*4;pixels[i]=230;pixels[i+1]=204;pixels[i+2]=155;pixels[i+3]=255;}}
function line(x1,y1,x2,y2,r=4){const n=Math.max(Math.abs(x2-x1),Math.abs(y2-y1));for(let i=0;i<=n;i++)point(Math.round(x1+(x2-x1)*i/n),Math.round(y1+(y2-y1)*i/n),r);}
line(128,53,128,201);line(88,204,168,204);line(57,87,199,87);point(128,61,8);
for(const cx of [70,186]){line(cx,89,cx-29,147,3);line(cx,89,cx+29,147,3);line(cx-29,147,cx+29,147,3);for(let x=-29;x<29;x++)point(cx+x,Math.round(147+Math.sqrt(29*29-x*x)*.62),3);}
const crcTable=Array.from({length:256},(_,n)=>{let c=n;for(let i=0;i<8;i++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
function crc(b){let c=0xffffffff;for(const x of b)c=crcTable[(c^x)&255]^(c>>>8);return (c^0xffffffff)>>>0;}
function chunk(type,data){const t=Buffer.from(type);const len=Buffer.alloc(4);len.writeUInt32BE(data.length);const sum=Buffer.alloc(4);sum.writeUInt32BE(crc(Buffer.concat([t,data])));return Buffer.concat([len,t,data,sum]);}
const header=Buffer.alloc(13);header.writeUInt32BE(size);header.writeUInt32BE(size,4);header[8]=8;header[9]=6;
const raw=Buffer.alloc(size*(size*4+1));for(let y=0;y<size;y++)pixels.copy(raw,y*(size*4+1)+1,y*size*4,(y+1)*size*4);
const png=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',zlib.deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
const target=path.join(__dirname,'..','src','ui');fs.writeFileSync(path.join(target,'icon.png'),png);
const ico=Buffer.alloc(22);ico.writeUInt16LE(1,2);ico.writeUInt16LE(1,4);ico[8]=0;ico.writeUInt16LE(1,10);ico.writeUInt16LE(32,12);ico.writeUInt32LE(png.length,14);ico.writeUInt32LE(22,18);fs.writeFileSync(path.join(target,'icon.ico'),Buffer.concat([ico,png]));
