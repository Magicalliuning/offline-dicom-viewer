import {demand,group,inspect,inspectFrames,Refusal,MAX_FILE,type Series} from "./dicom.ts";

// Only the institutional HTTPS gateway hosting this page can serve studies.
// Callers cannot supply hosts, tokens or redirects. File mode stays local.
const root="/dicom-web";
export const portal=()=>location.protocol==="https:"&&window.isSecureContext;
const valid=(s:string)=>typeof s==="string"&&s.length<=64&&/^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*))+$/.test(s);
type Item=Record<string,{Value?:unknown[]}>;
const field=(o:Item,k:string)=>String(o[k]?.Value?.[0]??"");
export type Row={study:string;series:string;mod:string;count:number};
const path=(r:Row)=>"/studies/"+r.study+"/series/"+r.series;
const jsonType="application/dicom+json";
const limit=512*1024*1024;
async function fetchBytes(s:string,signal:AbortSignal,accept:string,body?:Blob){
 demand(portal(),"离线模式不连接医院。需由院方在同源 HTTPS 网关部署本页。");
 const res=await fetch(root+s,{method:body?"POST":"GET",headers:{Accept:accept},body,
  signal,mode:"same-origin",credentials:"same-origin",cache:"no-store",referrerPolicy:"no-referrer",redirect:"error"});
 demand(res.status===200&&!res.headers.get("Warning"),"院端响应不完整、有警告或被拒绝，HTTP "+res.status);
 const type=res.headers.get("Content-Type")??"",reader=res.body?.getReader();
 const max=accept===jsonType?8*1024*1024:limit;
 demand(reader&&Number(res.headers.get("Content-Length")??0)<=max,"院端响应为空或过大");
 const chunks:Uint8Array[]=[];let size=0;
 for(;;){
  const {done,value}=await reader.read();if(done)break;
  if((size+=value.length)>max){void reader.cancel();throw new Refusal("数据超过本机容量限制");}
  chunks.push(value);
 }
 const data=new Uint8Array(size);let k=0;for(const b of chunks){data.set(b,k);k+=b.length;}
 if(accept===jsonType)demand(type.split(";")[0].trim().toLowerCase()===jsonType,"网关未返回 DICOM JSON");
 return {type,data};
}
const parse=(data:Uint8Array)=>JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(data));
async function query(s:string,signal:AbortSignal){
 const a:Item[]=parse((await fetchBytes(s,signal,jsonType)).data);
 demand(Array.isArray(a)&&a.length>0&&a.length<=6000,"未找到匹配对象或返回过多");return a;
}
export async function findSeries(study:string,signal:AbortSignal){
 demand(valid(study),"请提供完整的 Study Instance UID");
 const entries=await query("/studies/"+study+"/series?includefield=00201209",signal);
 const rows=entries.map(o=>({study,series:field(o,"0020000E"),mod:field(o,"00080060"),count:Number(field(o,"00201209"))}));
 demand(entries.every((o,i)=>(!field(o,"0020000D")||field(o,"0020000D")===study)&&valid(rows[i].series))&&
 new Set(rows.map(r=>r.series)).size===rows.length,"查询返回的检查或序列标识异常");
 const result=rows.filter(r=>["CT","MR"].includes(r.mod)&&Number.isInteger(r.count)&&r.count>0&&r.count<=6000);
 demand(result.length,"无带实例数的 CT / MR 序列");return result;
}
export function parts(b:Uint8Array,type:string){
 const token=type.match(/;\s*boundary\s*=\s*(?:"([^"]+)"|([^;\s]+))/i);
 const boundary=token?.[1]||token?.[2]||"";
 demand(/^multipart\/related\s*;/i.test(type)&&/^[\w'()+,./:=?-]{1,70}$/.test(boundary),"缺少合法的 DICOM 分隔符");
 const marker=new TextEncoder().encode("--"+boundary);
 const match=(i:number)=>marker.every((c,j)=>b[i+j]===c);
 const newline=(i:number)=>b[i]===13&&b[i+1]===10;
 let i=newline(0)?2:0;
 const files:File[]=[];
 while(match(i)){
  i+=marker.length;
  if(b[i]===45&&b[i+1]===45){
   demand((i+2===b.length||i+4===b.length&&newline(i+2))&&files.length,"回包尾部无效");return files;
  }
  demand(newline(i)&&files.length<6000,"回包边界异常");
  const header=i+=2;
  while(i+3<b.length&&i-header<16384&&!(newline(i)&&newline(i+2)))i++;
  const fields=new TextDecoder().decode(b.subarray(header,i));
  demand(newline(i)&&newline(i+2)&&/^Content-Type:\s*application\/dicom\s*(;|$)/im.test(fields),"仅接受完整 DICOM 实例");
  const start=i+=4;
  for(;;){
   i=b.indexOf(13,i);
   demand(i>=start&&i-start<=MAX_FILE,"实例过大或传输中断");
   if(newline(i)&&match(i+2)&&(newline(i+2+marker.length)||b[i+2+marker.length]===45&&b[i+3+marker.length]===45))break;
   i++;
  }
  demand(i>start,"空实例");files.push(new File([b.slice(start,i)],"instance",{type:"application/dicom"}));i+=2;
 }
 throw new Refusal("未找到结束分隔符");
}
export async function retrieve(r:Row,signal:AbortSignal,progress:(s:string)=>void){
 const list=await query(path(r)+"/instances",signal);
 const expected=new Set(list.map(o=>field(o,"00080018")));
 demand(list.length===r.count&&expected.size===r.count&&[...expected].every(valid),"实例目录重复或数量不一致");
 progress("正在调取 "+r.count+" 个实例…");
 const {type,data}=await fetchBytes(path(r),signal,'multipart/related; type="application/dicom"; transfer-syntax=1.2.840.10008.1.2.1');
 const files=parts(data,type);demand(files.length===r.count,"调片不完整，已拒绝整组");
 const all=[];
 for(const [i,f] of files.entries()){
  signal.throwIfAborted();if(i%8===0)progress("核对实例 "+(i+1)+" / "+r.count);
  const frames=await inspectFrames(f),m=frames[0];
  demand(m.study===r.study&&m.series===r.series&&m.modality===r.mod&&expected.delete(m.sop),"实例与目标序列不符或重复");all.push(...frames);
 }
 const grouped=group(all);
 demand(!expected.size&&grouped.length===1&&grouped[0].length>=1&&grouped[0].every(s=>!s.issue),"调片未通过整组核对");
 return files;
}
export function verifyReceipt(o:Item,uids:string[]){
 const items=(o["00081199"]?.Value??[]) as Item[],expected=new Set(uids);
 demand(!(o["00081198"]?.Value?.length||o["00081196"]?.Value?.length)&&items.length===uids.length&&
 items.every(x=>!x["00081196"]&&!x["00081197"]&&expected.delete(field(x,"00081155")))&&!expected.size,
 "回执有警告、缺项或失败记录，请在院端逐项核对");
}
export async function storeObjects(study:string,files:Blob[],uids:string[],signal:AbortSignal){
 demand(valid(study)&&files.length>0&&files.length===uids.length&&uids.every(valid),"无效提交");
 const boundary="study-"+crypto.randomUUID(),chunks:BlobPart[]=[];
 for(const file of files)chunks.push("--"+boundary+"\r\nContent-Type: application/dicom\r\n\r\n",file,"\r\n");
 chunks.push("--"+boundary+"--\r\n");
 const payload=new Blob(chunks,{type:'multipart/related; type="application/dicom"; boundary='+boundary});
 const response=await fetchBytes("/studies/"+study,signal,jsonType,payload);
 verifyReceipt(parse(response.data),uids);
}
export async function findSEG(s:Series,signal:AbortSignal){
 const study=s.items[0].study;demand(valid(study),"检查标识无效");
 const a=await query("/studies/"+study+"/series?Modality=SEG",signal);
 const ids=a.filter(r=>field(r,"00080060")==="SEG").map(r=>field(r,"0020000E"));
 demand(ids.length&&ids.every(valid),"没有找到可用 SEG 序列");return ids;
}
export async function getSEG(s:Series,id:string,signal:AbortSignal){
 const study=s.items[0].study;demand(valid(study)&&valid(id),"无效 SEG 标识");
 const r=await fetchBytes("/studies/"+study+"/series/"+id,signal,'multipart/related; type="application/dicom"; transfer-syntax=1.2.840.10008.1.2.1');
 const docs=parts(r.data,r.type);demand(docs.length===1,"每组仅支持一个 SEG 对象");return new Uint8Array(await docs[0].arrayBuffer());
}
export async function storeSeries(s:Series,signal:AbortSignal){
 demand(!s.partial&&s.items.every(m=>m.exportable),"存在拒读文件或未明确去标识，禁止传送");
 demand(!s.issue&&s.items.length>0&&s.items.reduce((a,m)=>a+m.file.size,0)<=limit,"序列异常或大于 512 MiB");
 const first=s.items[0];
 for(const m of s.items){
  signal.throwIfAborted();
  const fresh=await inspect(m.file);
  demand(fresh.exportable&&fresh.study===first.study&&fresh.series===first.series&&fresh.sop===m.sop&&fresh.pixelHash===m.pixelHash&&fresh.identity===m.identity,"原文件发生变化");
 }
 await storeObjects(first.study,s.items.map(m=>m.file),s.items.map(m=>m.sop),signal);
}
