import type dp from "dicom-parser";
import {demand,Refusal,sha256} from "./dicom.ts";
export const wasmId="dff1bc9b3872588c231ea90894f05e7eacd7f5074b9db964e64e7f3f29821d30";
export const littleUID="1.2.840.10008.1.2";
const codecs:Record<string,string>={"5":"RLE","4.50":"JPEG 基线","4.51":"JPEG 扩展","4.57":"JPEG 无损","4.70":"JPEG 无损 SV1","4.80":"JPEG-LS 无损","4.81":"JPEG-LS 近无损","4.90":"JPEG 2000 无损","4.91":"JPEG 2000"};
export function syntax(ts:string){
 const code=ts.startsWith(littleUID+".")?ts.slice(littleUID.length+1):"";
 const native=ts===littleUID||code==="1"||code==="2";
 demand(native||Object.hasOwn(codecs,code),"暂不支持此传输语法");
 return {ts,native,code,le:code!=="2",name:native?(code==="2"?"大端":code==="1"?"显式小端":"隐式小端"):codecs[code],lossy:["4.50","4.51","4.81","4.91"].includes(code)};
}
type Api={memory:WebAssembly.Memory}&Record<string,(...params:number[])=>number>;
let active:Promise<Api>|undefined;
export async function codecInit(provided?:Uint8Array){
 if(!active)active=(async()=>{
  const b=provided??Uint8Array.from(atob(document.getElementById("dicomCodec")!.textContent!),s=>s.charCodeAt(0));
  demand(await sha256(b)===wasmId,"解码组件摘要不符");
  const fail=()=>{throw new Refusal("压缩码流损坏或解码器不支持")},noop=()=>0;
  const {instance}=await WebAssembly.instantiate(Uint8Array.from(b),{env:{onCodecsException:fail,onCodecsTrace:noop,onCodecsInfo:noop,emscripten_notify_memory_growth:noop},
   wasi_snapshot_preview1:{proc_exit:fail,clock_time_get:noop,fd_write:noop,fd_close:noop,fd_seek:noop,environ_sizes_get:noop,environ_get:noop}});
  const api=instance.exports as unknown as Api;api._initialize();return api;
 })();
 return active;
}
type Raster={w:number;h:number;alloc:number;bits:number;samples:number;photo:string;signed:boolean;frames:number;planar:number};
function unpackRle(b:Uint8Array,r:Raster){
 const v=new DataView(b.buffer,b.byteOffset,b.length),planes=r.alloc/8*r.samples,n=r.w*r.h;
 demand(b.length>64&&v.getUint32(0,true)===planes&&v.getUint32(4,true)===64,"RLE 分段数量或起始位置错误");
 const out=new Uint8Array(n*planes);
 for(let k=0;k<planes;k++){
  let i=v.getUint32(4+4*k,true),j=0;
  const end=k+1===planes?b.length:v.getUint32(8+4*k,true);
  demand(i>=64&&i<end&&end<=b.length,"RLE 段越界");
  const target=r.samples===1?planes-1-k:k;
  while(i<end&&j<n){
   const code=v.getInt8(i++);if(code===-128)continue;
   const repeat=code<0,len=repeat?1-code:1+code;
   demand(j+len<=n&&i+(repeat?1:len)<=end,"RLE 数据截断或越界");
   for(let q=0;q<len;q++)out[target+(j++)*planes]=b[i+(repeat?0:q)];
   i+=repeat?1:len;
  }
  while(i<end&&b[i]===128)i++;
  demand(j===n&&(i===end||i+1===end&&b[i]===0),"RLE 解码长度不符");
 }
 return out;
}
function verifyHeader(b:Uint8Array,r:Raster,code:string){
 const d=new DataView(b.buffer,b.byteOffset,b.length);
 const short=(i:number)=>d.getUint16(i),long=(i:number)=>d.getUint32(i);
 const end=b.length-(b.at(-1)===0?1:0);
 demand(end>16&&short(end-2)===0xffd9,"压缩帧末尾缺失");
 if(code==="4.90"||code==="4.91"){
  demand(end>44&&short(0)===0xff4f&&short(2)===0xff51&&long(8)-long(16)===r.w&&long(12)-long(20)===r.h&&short(40)===r.samples,"JPEG 2000 头部与图像尺寸冲突");
  for(let i=0;i<r.samples;i++){
   const flag=b[42+i*3];demand((flag&127)+1<=r.alloc&&!!(flag&128)===r.signed,"JPEG 2000 位深或符号冲突");
  }
  return;
 }
 demand(short(0)===0xffd8,"JPEG 起始标记缺失");
 let ok=false;
 for(let p=2;p+4<end;){
  demand(b[p]===255,"JPEG 标记错误");if(b[p+1]===255){p++;continue;}
  const k=b[p+1],len=short(p+2);demand(len>=2&&p+len+2<=end,"JPEG 段截断");
  if(k===0xda){
   demand(ok&&len>=6,"JPEG 帧头缺失");
   if(code==="4.80")demand(b[p+len-1]===0,"JPEG-LS 无损标志与码流冲突");
   if(code==="4.70")demand(b[p+len-1]===1,"JPEG 无损预测器不符");
   return;
  }
  if([0xc0,0xc1,0xc3,0xf7].includes(k)){
   const marker=code==="4.50"?0xc0:code==="4.51"?0xc1:code==="4.57"||code==="4.70"?0xc3:0xf7;
   demand(!ok&&k===marker&&len>=8&&short(p+5)===r.h&&short(p+7)===r.w&&b[p+9]===r.samples&&b[p+4]>=r.bits&&b[p+4]<=r.alloc,"JPEG 帧头与像素参数不符");ok=true;
  }
  p+=2+len;
 }
 throw new Refusal("JPEG 帧不完整");
}
async function decompress(bytes:Uint8Array,r:Raster,code:string){
 if(code==="5")return unpackRle(bytes,r);
 verifyHeader(bytes,r,code);
 const api=await codecInit();
 const ctx=api.CreateCodecsContext(),params=api.CreateDecoderParameters();
 try{
  api.SetColumns(ctx,r.w);api.SetRows(ctx,r.h);api.SetBitsAllocated(ctx,r.alloc);api.SetBitsStored(ctx,r.bits);
  api.SetSamplesPerPixel(ctx,r.samples);api.SetPixelRepresentation(ctx,+r.signed);api.SetPlanarConfiguration(ctx,r.planar);
  api.SetPhotometricInterpretation(ctx,["MONOCHROME1","MONOCHROME2","PALETTE COLOR","RGB","YBR_FULL","YBR_FULL_422"].indexOf(r.photo));
  api.SetConvertColorspaceToRgb(params,+(r.samples===3));
  api.SetEncodedBufferSize(ctx,bytes.length);new Uint8Array(api.memory.buffer,api.GetEncodedBuffer(ctx),bytes.length).set(bytes);
  const kind=code==="4.90"||code==="4.91"?"Jpeg2000":code==="4.80"||code==="4.81"?"JpegLs":"Jpeg";
  api["Decode"+kind](ctx,params);
  const size=api.GetDecodedBufferSize(ctx);
  demand(api.GetColumns(ctx)===r.w&&api.GetRows(ctx)===r.h&&size===r.w*r.h*r.alloc*r.samples/8,"解码后像素矩阵不符");
  return new Uint8Array(api.memory.buffer,api.GetDecodedBuffer(ctx),size).slice();
 }catch{
  active=undefined;throw new Refusal("压缩帧解码失败，未使用残缺像素");
 }finally{if(active){api.ReleaseDecoderParameters(params);api.ReleaseCodecsContext(ctx);}}
}
function fragments(ds:dp.DataSet,frames:number){
 const p=ds.elements.x7fe00010,fr=p.fragments,bot=p.basicOffsetTable??[];
 demand(p.encapsulatedPixelData&&fr&&fr.length>=frames,"压缩语法与封装像素帧不符");
 const buf=ds.byteArray;
 let next=0;
 for(const x of fr){
  demand(x.offset===next&&x.length>0&&x.length%2===0&&x.position+x.length<=buf.length,"像素分片长度或顺序异常");
  next+=8+x.length;
 }
 const last=fr[fr.length-1],end=last.position+last.length;
 demand([254,255,221,224,0,0,0,0].every((x,i)=>buf[end+i]===x),"封装像素缺少序列结束标记");
 demand(!bot.length||!ds.elements.x7fe00001,"基础和扩展偏移表冲突");
 let starts:number[];
 if(bot.length){
  const offsets=new Map(fr.map((x,i)=>[x.offset,i]));
  demand(bot.length===frames&&bot[0]===0&&bot.every((v,i)=>offsets.has(v)&&(!i||v>bot[i-1])),"帧偏移表与分片不符");
  starts=bot.map(x=>offsets.get(x)!);
 }else if(ds.elements.x7fe00001){
  const o=ds.elements.x7fe00001,l=ds.elements.x7fe00002,d=new DataView(buf.buffer,buf.byteOffset,buf.length);
  demand(l&&o.length===8*frames&&l.length===8*frames&&fr.length===frames,"扩展偏移表无效");
  starts=fr.map((f,i)=>{
   demand(d.getBigUint64(o.dataOffset+i*8,true)===BigInt(f.offset)&&d.getBigUint64(l.dataOffset+i*8,true)===BigInt(f.length),"扩展分片记录冲突");
   return i;
  });
 }else{
  demand(frames===1||fr.length===frames,"没有足够的帧边界信息，禁止猜测拆分");
  starts=Array.from({length:frames},(_,i)=>i);
 }
 starts.push(fr.length);
 return (index:number)=>{
  const parts=fr.slice(starts[index],starts[index+1]),out=new Uint8Array(parts.reduce((a,b)=>a+b.length,0));
  let j=0;for(const x of parts){out.set(buf.subarray(x.position,x.position+x.length),j);j+=x.length;}return out;
 };
}
export async function pixelSource(ds:dp.DataSet,r:Raster,ts:ReturnType<typeof syntax>){
 const p=ds.elements.x7fe00010,size=r.w*r.h*r.alloc*r.samples/8,total=size*r.frames;
 demand(p&&Number.isSafeInteger(total)&&total>0&&total<=256*1024*1024,"像素缺失或展开超过 256 MiB");
 if(ts.native){
  demand(!p.encapsulatedPixelData&&p.length===total+(total&1)&&p.dataOffset+p.length<=ds.byteArray.length,"原始像素长度与帧数不符");
  demand(ts.le||r.alloc===16||p.vr==="OB","不支持大端 8 位 OW");
  return {offset:p.dataOffset,size,decoded:undefined as Blob|undefined};
 }
 const read=fragments(ds,r.frames),parts:BlobPart[]=[];
 for(let j=0;j<r.frames;j++){
  const decoded=await decompress(read(j),r,ts.code);demand(decoded.length===size,"解码长度异常");
  parts.push(decoded.buffer as ArrayBuffer);
  if(j%8===7)await new Promise(r=>setTimeout(r,0));
 }
 return {offset:0,size,decoded:new Blob(parts)};
}
