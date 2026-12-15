import dp from "dicom-parser";
import {inspectFrames,group,demand,Refusal,type Meta,MAX_FILE} from "./dicom.ts";
import {readFlat,type Flat} from "./flat.ts";
const maxExpanded=768*1024*1024;
const table=Uint32Array.from({length:256},(_,i)=>{let v=i;for(let t=0;t<8;t++)v=(v&1)?0xedb88320^(v>>>1):v>>>1;return v;});
function crc32(b:Uint8Array){let v=-1;for(const x of b)v=table[(v^x)&255]^(v>>>8);return (~v)>>>0;}
// Relative member names are only keys for checking DICOMDIR references.
const discPath=new WeakMap<File,{archive:File;path:string}>();
function locationKey(f:File){
 const zipped=discPath.get(f);return zipped??{archive:undefined,path:f.webkitRelativePath||""};
}
// Only read the in-memory entries. Never use their names as paths.
async function fromZip(file:File,remaining:number,limit:number){
 demand(file.size<=512*1024*1024,"单个 ZIP 上限 512 MiB");
 const bytes=new Uint8Array(await file.arrayBuffer()),d=new DataView(bytes.buffer);
 const u=(i:number)=>d.getUint16(i,true),v=(i:number)=>d.getUint32(i,true);
 let e=bytes.length-22;
 for(;e>=Math.max(0,bytes.length-65557);e--)if(v(e)===0x06054b50&&e+22+u(e+20)===bytes.length)break;
 demand(e>=0&&v(e)===0x06054b50&&!v(e+4)&&u(e+8)===u(e+10)&&u(e+10)<=12000&&v(e+16)+v(e+12)===e,"ZIP 目录错误或分卷格式不支持");
 const list:File[]=[];
 let p=v(e+16),total=0;
 for(let i=0;i<u(e+10);i++){
  demand(p+46<=e&&v(p)===0x02014b50,"ZIP 目录损坏");
  const flags=u(p+8),alg=u(p+10),crc=v(p+16),size=v(p+20),raw=v(p+24),nl=u(p+28),loc=v(p+42);
  demand(!(flags&1)&&(alg===0||alg===8)&&!u(p+34)&&loc+30<=v(e+16)&&v(loc)===0x04034b50&&u(loc+6)===flags&&u(loc+8)===alg&&nl===u(loc+26),"ZIP 加密、编码或记录不支持");
  const start=loc+30+nl+u(loc+28),name=bytes.subarray(p+46,p+46+nl);
  demand(start+size<=v(e+16)&&name.length===nl&&name.every((x,k)=>bytes[loc+30+k]===x),"ZIP 成员边界错误");
  p+=46+nl+u(p+30)+u(p+32);
  if(name.at(-1)===47&&!size&&!raw)continue;
  if(name.at(-1)===47&&raw===0)continue;
  total+=raw;
  demand(raw<=MAX_FILE&&total<=remaining&&list.length<limit,"ZIP 解包超限，建议先解压并按检查选择");
  const data=new Uint8Array(raw);
  if(!alg){demand(size===raw,"ZIP 长度错误");data.set(bytes.subarray(start,start+size));}
  else{
   const stream=new Blob([bytes.subarray(start,start+size)]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
   let k=0;
   for(;;){
    const {done,value}=await stream.read();if(done)break;
    if(k+value.length>raw){void stream.cancel();throw new Refusal("ZIP 展开长度异常");}
    data.set(value,k);k+=value.length;
   }
   demand(k===raw,"ZIP 展开长度不符");
  }
  demand(crc32(data)===crc,"ZIP 数据校验失败");
  const path=new TextDecoder().decode(name).replaceAll("\\","/");
  const entry=new File([data],path.split("/").at(-1)??"image");
  discPath.set(entry,{archive:file,path});list.push(entry);
 }
 demand(p===e&&list.length>0,"ZIP 为空或不完整");return {list,total};
}
export async function mediaFiles(input:File[]){
 demand(input.length>0&&input.length<=6000&&input.reduce((a,b)=>a+b.size,0)<=2**31,"每批限 6000 个文件、2 GiB");
 const list:File[]=[];let budget=maxExpanded;
 for(const file of input){
  const h=new DataView(await file.slice(0,4).arrayBuffer());
  if(h.byteLength===4&&h.getUint32(0,true)===0x04034b50){
   const r=await fromZip(file,budget,6000-list.length);budget-=r.total;list.push(...r.list);
  }else list.push(file);
  demand(list.length<=6000,"展开后文件过多");
 }
 return list;
}
export const why=(e:unknown)=>e instanceof Refusal?e.message:"文件损坏或格式无法识别";
export async function readMedia(input:File[],progress:(i:number,n:number)=>void,images=false){
 const files=await mediaFiles(input),good:Meta[]=[],two:Flat[]=[],pictures:File[]=[],errors=new Map<string,number>();
 let indices=0,side=0,seen=0,total=0;
 const references:{uid:string;path:string;archive?:File;klass:string;syntax:string}[]=[];
 const instances=new Map<string,{path:string;archive?:File;klass:string;syntax:string}[]>();
 for(const [i,f] of files.entries()){
  progress(i,files.length);
  try{
   const b=new Uint8Array(await f.slice(0,140).arrayBuffer());
   if(String.fromCharCode(...b.subarray(128,132))!=="DICM"){
    if(/^(?:\.DS_Store|Thumbs\.db|desktop\.ini|autorun\.inf|\._.*|.*\.(?:exe|dll|ini|txt|html|css|js|pdf))$/i.test(f.name)){side++;continue;}
    if(images&&/\.(?:png|jpe?g)$/i.test(f.name)){
     demand(f.size<=24*1024*1024&&([137,80,78,71,13,10,26,10].every((x,k)=>b[k]===x)||b[0]===255&&b[1]===216),"不支持的参考图");
     const img=await createImageBitmap(f);const n=img.width*img.height;img.close();demand(n<=16777216,"参考图过大");
     pictures.push(f);seen++;continue;
    }
    throw new Refusal("缺少 DICOM Part 10 标识");
   }
   const header=dp.readPart10Header(new Uint8Array(await f.slice(0,65536).arrayBuffer())),sop=header.string("x00020002")??"";
   if(sop==="1.2.840.10008.1.3.10"){
    demand(f.size<=64*1024*1024,"目录索引超过上限");
    const dir=dp.parseDicom(new Uint8Array(await f.arrayBuffer()));
    const items=dir.elements.x00041220?.items;
    demand(items&&items.length<25000,"目录缺项或超过索引上限");
    for(const {dataSet:record} of items){
     if(record?.string("x00041430")!=="IMAGE"||record.uint16("x00041410")===0)continue;
     const uid=record.string("x00041511");
     demand(uid&&uid.length<=64&&/^\d+(\.\d+)+$/.test(uid),"索引中的影像标识缺失");
     const base=locationKey(f),rel=(record.string("x00041500")??"").replaceAll("\\","/");
     demand(!rel||rel.split("/").every(x=>x&&x!=="."&&x!==".."),"索引中的文件名异常");
     references.push({uid,archive:base.archive,path:base.path&&rel?base.path.slice(0,base.path.lastIndexOf("/")+1)+rel:"",
      klass:record.string("x00041510")??"",syntax:record.string("x00041512")??""});
    }
    indices++;continue;
   }
   if(/^1\.2\.840\.10008\.5\.1\.4\.1\.1\.(?:2|4)(?:\.|$)/.test(sop)||!sop){
    try{
     const frames=await inspectFrames(f),m=frames[0];
     total+=m.decoded?.size??0;demand(total<=maxExpanded,"解码缓存超过 768 MiB");
     good.push(...frames);
    }catch(e){
     if(!/^1\.2\.840\.10008\.5\.1\.4\.1\.1\.(?:2|4)\.(?:1|2|4)$/.test(sop)||!(e instanceof Refusal&&/多帧功能组|多帧缺少/.test(e.message)))throw e;
     const flat=await readFlat(f);total+=flat.decoded?.size??0;demand(total<=maxExpanded,"解码缓存超过 768 MiB");two.push(flat);
    }
   }else{
    const flat=await readFlat(f);total+=flat.decoded?.size??0;demand(total<=maxExpanded,"解码缓存超过 768 MiB");two.push(flat);
   }
   const uid=header.string("x00020003");
   if(uid){
    const all=instances.get(uid)??[];all.push({...locationKey(f),klass:sop,syntax:header.string("x00020010")??""});instances.set(uid,all);
   }
   seen++;
  }catch(e){const msg=why(e);errors.set(msg,1+(errors.get(msg)??0));}
 }
 const absent=references.filter(ref=>{
  const all=instances.get(ref.uid);
  if(all?.length!==1)return true;
  const q=all[0];
  return q.archive!==ref.archive||!!ref.path&&ref.path!==q.path||!!ref.klass&&ref.klass!==q.klass||!!ref.syntax&&ref.syntax!==q.syntax;
 }).length;
 // Two different objects cannot claim the same SOP, even across display paths.
 const counts=new Map<string,number>(),sliceUIDs=new Set(good.map(m=>m.sop));
 for(const f of two)counts.set(f.uid,(counts.get(f.uid)??0)+1);
 const conflicts=two.filter(f=>sliceUIDs.has(f.uid)||counts.get(f.uid)!>1);
 if(conflicts.length){
  const ids=new Set(conflicts.map(f=>f.uid));
  for(let i=two.length-1;i>=0;i--)if(ids.has(two[i].uid))two.splice(i,1);
  seen-=conflicts.length;errors.set("二维实例标识重复或冲突",conflicts.length);
 }
 const studies=group(good),bad=files.length-seen-indices-side+absent;
 const parent=new Map<string,string>(),clash=new Set<string>();
 for(const m of good){
  if(parent.has(m.series)&&parent.get(m.series)!==m.study)clash.add(m.series);
  parent.set(m.series,m.study);
 }
 for(const s of studies.flat()){
  if(clash.has(s.items[0].series))s.issue="序列归属多项检查";
  if(s.items.some(m=>counts.has(m.sop)))s.issue="断层与二维实例标识冲突";
 }
 for(const s of studies.flat())s.partial=bad>0;
 const notes=[indices?"索引 "+indices+" 份，影像引用 "+references.length+" 项，未匹配 "+absent+" 项":"",side?"其他附件 "+side:"",two.length?"二维 "+two.length+" 组，请看影像清单":"",...Array.from(errors,([msg,n])=>msg+" × "+n)].filter(Boolean);
 return {studies,two,pictures,absent,bad,seen,count:files.length-indices-side,indices,summary:notes.join(" · ")};
}
