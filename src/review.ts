import {demand,sha256} from "./dicom.ts";
import {validMark,type Mark} from "./markup.ts";
import {type Volume} from "./volume.ts";

export type Phase="running"|"paused"|"finished";
export type Snapshot={ms:number;phase:Phase;log:[number,string][];note:string;marks:Mark[];pos:number[];axis:number;w:number;c:number};
const enc=new TextEncoder();
export class Reading{
 phase:Phase="paused";base=0;since=0;log:[number,string][]=[];
 elapsed(now=performance.now()){return Math.floor(this.base+(this.phase==="running"?now-this.since:0));}
 event(s:string){
  if(this.log.length>=10000)this.log.splice(0,1);
  this.log.push([this.elapsed(),s]);
 }
 set(next:Phase,why:string,now=performance.now()){
  this.base=this.elapsed(now);this.since=now;this.phase=next;this.event(why);
 }
 restore(a:Snapshot){
  this.base=a.ms;this.phase=a.phase==="finished"?"finished":"paused";this.log=a.log;this.event("恢复进度");
 }
}
export async function identity(v:Volume){
 const pixels=await sha256(new Uint8Array(v.data.buffer,v.data.byteOffset,v.data.byteLength));
 return sha256(enc.encode(JSON.stringify([v.n,v.mm,v.dir,v.origin,v.start,v.step,v.unit,v.inverse,v.voi,v.seriesKey,pixels])));
}
// IVR1 contains no input pixels or source tags. Pack one bit per edited voxel, in native storage order.
export async function encode(v:Volume,state:Snapshot,mask?:Uint8Array){
 const len=mask?Math.ceil(v.data.length/8):0;
 demand(!mask||mask.length===v.data.length,"修订层长度异常");
 const json=enc.encode(JSON.stringify({...state,signature:await identity(v),len}));
 demand(json.length<=16*1024*1024,"进度记录超过 16 MiB，请先导出标注和分割");
 const b=new Uint8Array(8+json.length+len);
 b.set(enc.encode("IVR1"));new DataView(b.buffer).setUint32(4,json.length,true);b.set(json,8);
 if(mask)for(let i=0;i<mask.length;i++)if(mask[i])b[8+json.length+(i>>3)]|=1<<(i&7);
 const sum=await crypto.subtle.digest("SHA-256",b);
 return new Blob([b,sum],{type:"application/octet-stream"});
}
export async function decodeReview(v:Volume,file:Blob){
 const bad="进度包损坏或版本不匹配";
 demand(file.size>40&&file.size<32*1024*1024,bad);
 const b=new Uint8Array(await file.arrayBuffer()),end=b.length-32;
 demand(new TextDecoder().decode(b.subarray(0,4))==="IVR1",bad);
 const hash=new Uint8Array(await crypto.subtle.digest("SHA-256",b.subarray(0,end)));
 demand(hash.every((n,i)=>n===b[end+i]),bad);
 const start=8+new DataView(b.buffer).getUint32(4,true);
 demand(start<=end&&start<=8+16*1024*1024,bad);
 const s:Snapshot&{signature:string;len:number}=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(b.subarray(8,start)));
 demand(s&&s.signature===await identity(v),"原片、序列标识或空间不一致，未应用进度");
 const int=(n:number,top:number)=>Number.isInteger(n)&&n>=0&&n<top;
 demand(Number.isSafeInteger(s.ms)&&s.ms>=0&&s.ms<360000000000&&["running","paused","finished"].includes(s.phase)&&
  typeof s.note==="string"&&s.note.length<=2000&&int(s.axis,3)&&Array.isArray(s.pos)&&s.pos.length===3&&s.pos.every((x,i)=>int(x,v.n[i]))&&
  Number.isFinite(s.c)&&Number.isFinite(s.w)&&s.w>=(v.voi==="LINEAR"?1:.0001)&&Array.isArray(s.log)&&s.log.length<=10000&&
  s.log.every((r,i)=>Array.isArray(r)&&r.length===2&&int(r[0],s.ms+1)&&(!i||s.log[i-1][0]<=r[0])&&typeof r[1]==="string"&&r[1].length<=80)&&
  Array.isArray(s.marks)&&s.marks.length<=1000&&(s.len===0||s.len===Math.ceil(v.data.length/8))&&start+s.len===end,bad);
 let cost=0;
 s.marks=s.marks.map(m=>{
  const item=validMark(m,v);
  if(["roi","oval","free"].includes(m.kind))cost+=(item.b[1]-item.a[1]+1)*(item.b[0]-item.a[0]+1+item.path.length);
  return item;
 });
 demand(cost<=120000000,"选区过多，无法安全重算");
 let mask:Uint8Array|undefined;
 if(s.len){
  mask=new Uint8Array(v.data.length);
  for(let i=0;i<mask.length;i++)mask[i]=(b[start+(i>>3)]>>(i&7))&1;
 }
 return {s,mask};
}
