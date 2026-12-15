import dp from "dicom-parser";
import {CT,MR,demand,type Series} from "./dicom.ts";
import {stackGrid} from "./volume.ts";

// Single binary segment, fixed source grid. Explicit VR little-endian, defined lengths.
const SEG="1.2.840.10008.5.1.4.1.1.66.4",TS="1.2.840.10008.1.2.1";
const enc=new TextEncoder();
const uid=()=>"2.25."+BigInt("0x"+crypto.randomUUID().replaceAll("-","")).toString();
function concat(parts:Uint8Array[]){
 const b=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let i=0;
 for(const x of parts){b.set(x,i);i+=x.length;}return b;
}
function uint(x:number,bytes=2){
 const b=new Uint8Array(bytes);for(let i=0;i<bytes;i++)b[i]=x>>>(8*i);return b;
}
const tag=(s:string)=>concat([uint(parseInt(s.slice(0,4),16)),uint(parseInt(s.slice(4),16))]);
type Tags=Record<string,[string,string|number|Uint8Array|Tags[]]>;
function dicom(obj:Tags):Uint8Array{
 return concat(Object.keys(obj).sort().map(k=>{
  const [vr,val]=obj[k],long=["SQ","OB","OW"].includes(vr);
  let raw:Uint8Array;
  if(Array.isArray(val))raw=concat(val.map(item=>{const d=dicom(item);return concat([tag("fffee000"),uint(d.length,4),d]);}));
  else if(typeof val==="string")raw=vr==="AT"?tag(val):enc.encode(val);
  else if(typeof val==="number")raw=uint(val,vr==="UL"?4:2);
  else raw=val;
  if(raw.length%2)raw=concat([raw,uint(vr==="UI"||long?0:32,1)]);
  demand(long||raw.length<=65534,"DICOM 字段过长");
  return concat([tag(k),enc.encode(vr),long?concat([uint(0),uint(raw.length,4)]):uint(raw.length),raw]);
 }));
}
const code=(value:string,meaning:string,scheme="DCM"):Tags=>({"00080100":["SH",value],"00080102":["SH",scheme],"00080104":["LO",meaning]});
const vec=(a:number[])=>a.map(x=>{
 const n=String(x);if(n.length<=16)return n;
 const shortened=x.toPrecision(10);demand(shortened.length<=16&&Math.abs(+shortened-x)<1e-6,"坐标精度不足");return shortened;
}).join("\\");
export async function segObject(s:Series,mask:Uint8Array){
 const g=stackGrid(s),m=s.items[0],n=m.rows*m.cols*s.items.length;
 demand(mask.length===n&&mask.some(Boolean)&&mask.every(x=>x<=1),"需要同序列的非空二值修订层");
 demand(m.frame&&m.thickness&&m.thickness>0&&s.items.every(item=>item.thickness===m.thickness&&
  item.spacing.every((x,i)=>x===m.spacing[i])&&item.orientation.every((x,i)=>x===m.orientation[i])),"SEG 要求明确参考系、层厚及完全一致的层内网格");
 demand(!s.partial&&s.items.every(x=>x.exportable&&!x.lossy),"批次存在拒读、有损或未确认去标识的实例");
 const source=dp.parseDicom(new Uint8Array(await m.file.arrayBuffer()));
 demand(source.string("x00080018")===m.sop&&source.string("x0020000d")===m.study&&source.string("x0020000e")===m.series,"源文件标识发生变化");
 const read=(tag:string)=>source.string("x"+tag)?.trim()??"";
 demand(read("00120062")==="YES"&&read("00100020")&&/^[\x20-\x7e]{1,64}$/.test(read("00100020"))&&
 !["00100010","00100030","00080090","00080050"].some(t=>read(t)),"仅支持标明去标识、带研究代号且姓名、生日、转诊医师和申请号为空的研究序列");
 demand(/^\d{0,8}$/.test(read("00080020"))&&/^[\d.]{0,16}$/.test(read("00080030"))&&["","M","F","O"].includes(read("00100040"))&&read("00282110")!=="01","源标识字段异常或包含有损记录，不导出 SEG");
 const sop=uid(),series=uid(),dim=uid(),date=new Date().toISOString().replace(/[-:]/g,"");
 const ref=(id:string):Tags=>({"00081150":["UI",m.modality==="CT"?CT:MR],"00081155":["UI",id]});
 const pointer=(group:string,id:string):Tags=>({"00209164":["UI",dim],"00209165":["AT",id],"00209167":["AT",group]});
 const frames=s.items.map((f,i):Tags=>({
  "00089124":["SQ",[{"00089215":["SQ",[code("113076","Segmentation")]],"00082112":["SQ",[{
    ...ref(f.sop),"0028135A":["CS","YES"],"0040A170":["SQ",[code("121322","Source Image for Image Processing Operation")]]
  }]]}]],
  "00209111":["SQ",[{"00209157":["UL",concat([uint(1,4),uint(i+1,4)])]}]],
  "00209113":["SQ",[{"00200032":["DS",vec(f.position)]}]],
  "0062000A":["SQ",[{"0062000B":["US",1]}]]
 }));
 const body=new Uint8Array(Math.ceil(n/8));
 for(let i=0;i<n;i++)if(mask[i])body[i>>3]|=1<<(i&7);
 const tags:Tags={
  "00080008":["CS","DERIVED\\PRIMARY"],"00080016":["UI",SEG],"00080018":["UI",sop],
  "00080020":["DA",read("00080020")],"00080023":["DA",date.slice(0,8)],"00080030":["TM",read("00080030")],
  "00080033":["TM",date.slice(9,15)],"00080201":["SH","+0000"],"00080050":["SH",""],
  "00080060":["CS","SEG"],"00080070":["LO","Research Viewer"],"00080090":["PN",""],
  "0008103E":["LO","Research ROI - not for diagnosis"],"00081090":["LO","CT MR Viewer"],
  "00081115":["SQ",[{"0020000E":["UI",m.series],"0008114A":["SQ",s.items.map(f=>ref(f.sop))]}]],
  "00100010":["PN",""],"00100020":["LO",read("00100020")],"00100030":["DA",""],"00100040":["CS",read("00100040")],
  "00120062":["CS","YES"],"00120063":["LO","Whitelist from research dataset"],
  "00181000":["LO","RESEARCH"],"00181020":["LO","1.2.0"],
  "0020000D":["UI",m.study],"0020000E":["UI",series],"00200010":["SH",""],"00200011":["IS","901"],"00200013":["IS","1"],
  "00200052":["UI",m.frame],"00201040":["LO",""],
  "00209221":["SQ",[{"00209164":["UI",dim]}]],"00209222":["SQ",[pointer("0062000A","0062000B"),pointer("00209113","00200032")]],
  "00280002":["US",1],"00280004":["CS","MONOCHROME2"],"00280008":["IS",String(frames.length)],
  "00280010":["US",m.rows],"00280011":["US",m.cols],"00280100":["US",1],"00280101":["US",1],"00280102":["US",0],"00280103":["US",0],
  "00282110":["CS","00"],"00620001":["CS","BINARY"],"00620002":["SQ",[{
   "00620003":["SQ",[code("309825002","Spatial and Relational Concept","SCT")]],"00620004":["US",1],
   "00620005":["LO","Review ROI"],"00620008":["CS","SEMIAUTOMATIC"],"00620009":["LO","Research Viewer ROI Editor"],
   "0062000F":["SQ",[code("C94970","Reference Region","NCIt")]]
  }]],
  "00700080":["CS","REVIEW_ROI"],"00700081":["LO","Research only"],"00700084":["PN",""],
  "52009229":["SQ",[{"00209116":["SQ",[{"00200037":["DS",vec(m.orientation)]}]],
    "00289110":["SQ",[{"00280030":["DS",vec(m.spacing)],"00180050":["DS",vec([m.thickness])],"00180088":["DS",vec([g.mm[g.step.findIndex(x=>Math.abs(x)===m.rows*m.cols)]])]}]]}]],
  "52009230":["SQ",frames],"7FE00010":["OB",body]
 };
 const meta=dicom({"00020001":["OB",new Uint8Array([0,1])],"00020002":["UI",SEG],"00020003":["UI",sop],
  "00020010":["UI",TS],"00020012":["UI","2.25.177142792532922569671215364459777541145"]});
 const bytes=concat([new Uint8Array(128),enc.encode("DICM"),dicom({"00020000":["UL",meta.length]}),meta,dicom(tags)]);
 return {bytes,sop,study:m.study};
}
export function readSeg(s:Series,b:Uint8Array,id?:string){
 demand(!s.items.some(x=>x.enhancedFrame),"多帧源不支持此 SEG 引用方式");
 const ds=dp.parseDicom(b),m=s.items[0],n=m.rows*m.cols*s.items.length;
 const spacing=ds.elements.x52009229?.items?.[0]?.dataSet;
 const same=(str:string|undefined,v:number[])=>{
  const a=str?.split("\\").map(Number);return a&&a.length===v.length&&a.every((x,i)=>Math.abs(x-v[i])<1e-5);
 };
 demand((!id||ds.string("x0020000e")===id)&&ds.string("x00020010")===TS&&ds.string("x00080016")===SEG&&ds.string("x0020000d")===m.study&&m.frame&&ds.string("x00200052")===m.frame&&
  ds.string("x00620001")==="BINARY"&&ds.uint16("x00280002")===1&&ds.string("x00280004")==="MONOCHROME2"&&ds.uint16("x00280101")===1&&ds.uint16("x00280102")===0&&ds.uint16("x00280103")===0&&ds.uint16("x00280100")===1&&ds.uint16("x00280010")===m.rows&&ds.uint16("x00280011")===m.cols&&
  ds.elements.x00620002?.items?.length===1&&ds.elements.x00620002.items[0].dataSet?.uint16("x00620004")===1&&
  same(spacing?.elements.x00209116?.items?.[0]?.dataSet?.string("x00200037"),m.orientation)&&
  same(spacing?.elements.x00289110?.items?.[0]?.dataSet?.string("x00280030"),m.spacing),"SEG 与当前序列不匹配或不在支持范围");
 const items=ds.elements.x52009230?.items,p=ds.elements.x7fe00010;
 demand(items?.length===s.items.length&&ds.intString("x00280008")===items.length&&p&&!p.encapsulatedPixelData&&p.length===Math.ceil(n/16)*2&&p.dataOffset+p.length<=b.length,"SEG 帧或像素不完整");
 items.forEach((f,i)=>{
  const src=f.dataSet?.elements.x00089124?.items?.[0]?.dataSet?.elements.x00082112?.items;
  demand(!f.dataSet?.elements.x00209116&&!f.dataSet?.elements.x00289110&&src?.length===1&&src[0].dataSet?.string("x00081155")===s.items[i].sop&&
   f.dataSet?.elements.x0062000a?.items?.[0]?.dataSet?.uint16("x0062000b")===1&&
   same(f.dataSet?.elements.x00209113?.items?.[0]?.dataSet?.string("x00200032"),s.items[i].position),"SEG 引用或帧位置不一致");
 });
 const out=new Uint8Array(n);
 for(let i=0;i<n;i++)out[i]=(b[p.dataOffset+(i>>3)]>>(i&7))&1;
 return out;
}
