import dp from "dicom-parser";
import {demand,grey,sha256} from "./dicom.ts";
import {syntax,pixelSource} from "./syntax.ts";

// Display-only objects. Missing patient coordinates are never fabricated.
const classes:Record<string,string>={"1":"CR","1.1":"DX","1.2":"MG","6.1":"US","3.1":"US","12.1":"XA","12.2":"RF","20":"NM","128":"PT",
 "2.1":"CT","2.2":"CT","4.1":"MR","4.4":"MR","7":"SC","7.2":"SC","7.3":"SC","7.4":"SC"};
export async function readFlat(file:File){
 demand(file.size>140&&file.size<=256*1024*1024,"二维文件尺寸异常");
 const bytes=new Uint8Array(await file.arrayBuffer()),ts=syntax(dp.readPart10Header(bytes).string("x00020010")??"");
 const d=dp.parseDicom(bytes),s=(t:string)=>d.string("x"+t)?.trim()??"",u=(t:string)=>d.uint16("x"+t);
 const prefix="1.2.840.10008.5.1.4.1.1.",sop=s("00080016"),id=sop.slice(prefix.length),mod=classes[id];
 const uid=s("00080018"),study=s("0020000d"),series=s("0020000e");
 demand(sop.startsWith(prefix)&&Object.hasOwn(classes,id)&&(mod==="SC"||mod===s("00080060"))&&[uid,study,series].every(x=>x.length<=64&&/^\d+(\.\d+)+$/.test(x)),"不支持该二维对象");
 demand(s("00020002")===sop&&s("00020003")===uid,"二维标识冲突");
 demand(s("00120062")==="YES"&&s("00280301")==="NO"&&["","NO"].includes(s("00280302")),"二维资料须明确去标识和无烧录文字");
 const w=u("00280011")!,h=u("00280010")!,b=u("00280100")!,bits=u("00280101")!,sign=u("00280103");
 const photo=s("00280004"),rgb=["RGB","YBR_FULL","YBR_FULL_422"].includes(photo),frames=Number(s("00280008")||1);
 const planar=u("00280006")??0;
 demand(Number.isInteger(frames)&&frames>=1&&frames<=4096&&(frames===1||!["1","1.1","1.2","6.1","7","128"].includes(id))&&w>0&&h>0&&w*h<=16777216&&
  (rgb?["US","SC","XA","RF"].includes(mod)&&u("00280002")===3&&(planar===0||planar===1)&&b===8&&bits===8&&sign===0&&
    (photo==="RGB"||ts.code==="4.50"&&planar===0):
  u("00280002")===1&&["MONOCHROME1","MONOCHROME2"].includes(photo))&&[8,16].includes(b)&&bits>0&&bits<=b&&u("00280102")===bits-1&&
  (sign===0||sign===1),"二维像素或帧格式不受支持");
 const center=Number(s("00281050").split("\\")[0]),width=Number(s("00281051").split("\\")[0]),slope=Number(s("00281053")||1),add=Number(s("00281052")||0);
 const voi=s("00281056")||"LINEAR",lut=s("20500020");
 demand(slope!==0&&[center,width,slope,add].every(Number.isFinite)&&!!s("00281050")===!!s("00281051")&&["LINEAR","LINEAR_EXACT","SIGMOID"].includes(voi)
  &&!["00283000","00283010","20500010","52009229","52009230"].some(t=>d.elements["x"+t])
  &&(!lut||lut===(photo==="MONOCHROME1"?"INVERSE":"IDENTITY")),"二维窗函数不支持或存在未核对的多帧几何");
 const {decoded,size,offset:start}=await pixelSource(d,{w,h,alloc:b,bits,signed:sign===1,samples:rgb?3:1,photo,frames,planar},ts);
 const ratio=(tag:string)=>{const a=s(tag).split("\\").map(Number);return a.length===2&&a.every(t=>Number.isFinite(t)&&t>0&&t<10000)?a:undefined;};
 const spacing=ratio("00280030"),aspectPair=spacing??ratio("00181164")??ratio("00280034")??[1,1],aspect=aspectPair[0]/aspectPair[1];
 demand(aspect>.01&&aspect<100,"二维像素长宽比异常");
 const duration=Number(s("00181063")),fps=Number(s("00180040"));
 const interval=duration>=10&&duration<=5000?duration:fps>=1&&fps<=100?1000/fps:0;
 const pad=(key:string)=>d.elements["x"+key]?(sign?d.int16("x"+key):u(key)):undefined;
 return {file,digest:await sha256(bytes),decoded,mod,study,series,uid,w,h,b,bits,signed:sign===1,frames,size,start,rgb,invert:photo==="MONOCHROME1",le:ts.le,
  planar:ts.native?planar:0,syntaxName:ts.name,lossy:ts.lossy||s("00282110")==="01",aspect,spacing,interval,center,width,slope,add,voi,pad:pad("00280120"),padEnd:pad("00280121")};
}
export type Flat=Awaited<ReturnType<typeof readFlat>>;
export function flatPixels(m:Flat,data:Float32Array,w:number,c:number){
 const rgba=new Uint8ClampedArray(data.length*4);
 for(let i=0;i<data.length;i++){rgba[4*i]=rgba[4*i+1]=rgba[4*i+2]=Number.isFinite(data[i])?grey(data[i],w,c,m.voi,m.invert):0;rgba[4*i+3]=255;}
 return rgba;
}
export async function flatFrame(m:Flat,frame:number){
 demand(Number.isInteger(frame)&&frame>=0&&frame<m.frames,"不在帧范围");
 const start=m.start+frame*m.size;
 const b=new Uint8Array(await (m.decoded??m.file).slice(start,start+m.size).arrayBuffer());
 demand(b.length===m.size,"源文件不可读");
 const n=m.w*m.h;
 if(m.rgb){
  const rgba=new Uint8ClampedArray(n*4);
  for(let i=0;i<n;i++){for(let k=0;k<3;k++)rgba[4*i+k]=b[m.planar?i+k*n:3*i+k];rgba[i*4+3]=255;}
  return {rgba};
 }
 const mask=(1<<m.bits)-1,sign=1<<(m.bits-1),data=new Float32Array(n),d=new DataView(b.buffer);
 let lo=Infinity,hi=-Infinity;
 for(let i=0;i<n;i++){
  const a=(m.b===8?b[i]:d.getUint16(i*2,m.le))&mask,raw=(m.signed&&a&sign)?a-(1<<m.bits):a;
  if(m.pad!==undefined&&raw>=Math.min(m.pad,m.padEnd??m.pad)&&raw<=Math.max(m.pad,m.padEnd??m.pad)){data[i]=NaN;continue;}
  const x=data[i]=raw*m.slope+m.add;lo=Math.min(lo,x);hi=Math.max(hi,x);
 }
 demand(isFinite(hi),"此帧全部为填充值");
 const w=m.width>=1?m.width:hi-lo+1,c=m.width>=1?m.center:(hi+lo+1)/2;
 return {rgba:flatPixels(m,data,w,c),data,w,c};
}
