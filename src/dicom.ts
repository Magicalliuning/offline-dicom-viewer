import {pixelSource,syntax} from "./syntax.ts";
import dp from "dicom-parser";
import type { Modality, SliceInput } from "./model.ts";

export class Refusal extends Error {}
export function demand(ok: unknown, why: string): asserts ok { if (!ok) throw new Refusal(why); }
const uidPattern = /^(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*))+$/;
const tagPattern = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
export const CT = "1.2.840.10008.5.1.4.1.1.2", MR = "1.2.840.10008.5.1.4.1.1.4";

const dot = (a:number[],b:number[])=>a.reduce((s,v,i)=>s+v*b[i],0);
const cross = ([x,y,z]:number[],[a,b,c]:number[])=>[y*c-z*b,z*a-x*c,x*b-y*a];
const near = (a:number[],b:number[],eps:number)=>a.length===b.length && a.every((v,i)=>Math.abs(v-b[i])<=eps);
export const normal = (o:number[])=>cross(o.slice(0,3),o.slice(3));
export function compass(dir:number[],sgn=1) {
  return dir.map((d,i)=>({v:d*sgn, i})).sort((a,b)=>Math.abs(b.v)-Math.abs(a.v))
    .filter(e=>Math.abs(e.v)>0.001).map(e=>(e.v>0?"LPH":"RAF")[e.i]).join("");
}
export async function sha256(bytes:Uint8Array) {
  const digest = await crypto.subtle.digest("SHA-256",bytes.slice().buffer);
  return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");
}
function numeric(text:string) {
  const v=Number(text);
  demand(tagPattern.test(text) && Number.isFinite(v) && Math.abs(v)<=1e9,"数值字段无效");
  return v;
}
export const MAX_FILE=256*1024*1024;
const isEnhanced=(id:string)=>[CT+".1",CT+".2",MR+".1",MR+".4"].includes(id);
function groupItem(ds:dp.DataSet|undefined,seq:string){
 const el=ds?.elements["x"+seq];if(!el)return;
 demand(el.items?.length===1&&el.items[0].dataSet,"功能组项目数量异常");return el.items[0].dataSet;
}
function enrich(ds:dp.DataSet,frame:number){
 const shared=ds.elements.x52009229?.items,one=ds.elements.x52009230?.items?.[frame]?.dataSet;
 demand(one&&(!shared||shared.length<=1),"逐帧数据不完整");
 const common=shared?.[0]?.dataSet;
 const fields:Record<string,dp.DataSet>={};
 for(const [seq,keys] of Object.entries({"00209113":["00200032"],"00209116":["00200037"],"00289110":["00280030","00180050"],"00289145":["00281052","00281053","00281054"],"00289132":["00281050","00281051","00281056","00283010"],"00189114":["00189082"],"00209111":["00209056","00209128","00209057"]})){
  const a=groupItem(one,seq),b=groupItem(common,seq);demand(!a||!b,"共享与逐帧功能组重复");
  const src=a??b;if(!src)continue;
  for(const key of keys)if(src.elements["x"+key])fields[key]=src;
 }
 demand(fields["00200032"]&&fields["00200037"]&&fields["00280030"],"多帧缺少逐层空间坐标，仅可尝试二维调阅");
 return fields;
}
export async function inspect(file:File){
 const all=await inspectFrames(file);
 demand(all.length===1,"多帧对象须从整组入口打开");return all[0];
}
export async function inspectFrames(file:File) {
  demand(file.size<=MAX_FILE,"单文件超过 256 MiB");
  const bytes=new Uint8Array(await file.arrayBuffer());
  demand(bytes.length>140 && String.fromCharCode(...bytes.subarray(128,132))==="DICM","不是 Part 10 DICOM");
  const ts=syntax(dp.readPart10Header(bytes).string("x00020010")??""),le=ts.le;
  const ds=dp.parseDicom(bytes);
  const id=ds.string("x00080016")??"",enh=isEnhanced(id);
  const count=Number(ds.string("x00280008")||1);
  demand(Number.isInteger(count)&&count>0&&count<=4096,"帧数异常");
  demand(enh?ds.elements.x52009230?.items?.length===count&&!!ds.string("x00200052"):count===1&&!ds.elements.x52009230&&!ds.elements.x52009229,"多帧功能组或空间参考系缺失");
  const result=[];
  let source:Awaited<ReturnType<typeof pixelSource>>|undefined;
  for(let i=0;i<count;i++){
   const fields=enh?enrich(ds,i):{};
   const val=(t:string)=>fields[t]??ds;
  const has=(t:string)=>!!val(t).elements["x"+t]?.length;
  const str=(t:string)=> {
    demand((val(t).elements["x"+t]?.length??0)<=4096,"字段过长");
    return val(t).string("x"+t)?.trim()??"";
  };
  const uid=(t:string)=>{
    const v=str(t);
    demand(v.length<=64 && uidPattern.test(v),"缺少或无效的 DICOM 标识");
    return v;
  };
  const word=(t:string)=>{
    demand(ds.elements["x"+t]?.length===2,"像素字段缺失或损坏");
    return ds.uint16("x"+t)!;
  };
  const vec=(t:string,n:number)=>{
    const s=str(t).split("\\");
    demand(s.length===n && s.every(v=>v.trim()!==""),"缺少或无效的空间几何");
    return s.map(v=>numeric(v.trim()));
  };
  const sopClass=uid("00080016");
  const modality=str("00080060");
  demand((modality==="CT"&&(sopClass===CT||enh&&sopClass.startsWith(CT+".")))||(modality==="MR"&&(sopClass===MR||enh&&sopClass.startsWith(MR+"."))),"此对象不属于受支持的 CT / MR 断层");
  const sop=uid("00080018"),study=uid("0020000d"),series=uid("0020000e");
  const frame=has("00200052")?uid("00200052"):"";
  demand((!has("00020002")||str("00020002")===sopClass) && (!has("00020003")||str("00020003")===sop),"文件头与影像标识冲突");
  demand(str("00120062").toUpperCase()!=="NO" && ["","NO"].includes(str("00280301").toUpperCase()) &&
    ["","NO"].includes(str("00280302").toUpperCase()),"隐私风险，拒绝载入");
  demand(!str("00080008").toUpperCase().includes("MOSAIC"),"不支持拼接图像");
  demand(!has("00102210")||str("00102210")==="BIPED","不支持此方向坐标系");
  const photo=str("00280004");
  demand(["MONOCHROME1","MONOCHROME2"].includes(photo) && word("00280002")===1,"仅支持单通道灰度图");
  demand(!has("00283000") && !has("20500010"),"不支持非线性像素查找表");
  const rows=word("00280010"),cols=word("00280011");
  const alloc=word("00280100"),bits=word("00280101"),high=word("00280102"),rep=word("00280103");
  demand(rows>0 && cols>0 && rows*cols<=4194304 && rows<=4096 && cols<=4096,"矩阵过大或异常");
  demand([8,16].includes(alloc)&&bits>0&&bits<=alloc&&high>=bits-1&&high<alloc&&rep<=1,"不支持的像素位深或符号");
  demand(ts.native||high===bits-1,"压缩像素的高位字段异常");
  source??=await pixelSource(ds,{w:cols,h:rows,alloc,bits,signed:!!rep,samples:1,photo,frames:count,planar:0},ts);
  const {decoded,size:length}=source,offset=source.offset+i*length;
  const position=vec("00200032",3),orientation=vec("00200037",6),spacing=vec("00280030",2);
  const u=orientation.slice(0,3),v=orientation.slice(3);
  demand(Math.abs(Math.hypot(...u)-1)<=0.001 && Math.abs(Math.hypot(...v)-1)<=0.001 &&
    Math.abs(dot(u,v))<=0.001 && spacing.every(n=>n>=0.0001 && n<=100),"方向余弦或像素间距无效");
  const thickness=has("00180050")?numeric(str("00180050")):null;
  demand(thickness===null || thickness>=0,"层厚无效");
  demand(has("00281052")===has("00281053") && (modality==="MR" || has("00281052")),"缺少斜率或截距");
  const slope=has("00281053")?numeric(str("00281053")):1;
  const intercept=has("00281052")?numeric(str("00281052")):0;
  demand(slope!==0,"斜率无效");
  const first=(t:string)=>str(t).split("\\")[0].trim();
  const center=has("00281050")?numeric(first("00281050")):null;
  const width=has("00281051")?numeric(first("00281051")):null;
  const voi=str("00281056")||"LINEAR";
  demand(["LINEAR","LINEAR_EXACT","SIGMOID"].includes(voi) && !(has("00283010") && (!width||center===null)),"暂不支持此窗函数或查找表");
  const signed=rep===1;
  const padding=(t:string)=>has(t)?(signed?ds.int16("x"+t)!:word(t)):null;
  const pad=padding("00280120"),padEnd=padding("00280121")??pad;
  const type=str("00080008").toUpperCase().split("\\");
  const unit:SliceInput["unit"]=modality==="MR"?"relative":str("00281054")==="HU" ||
    (!has("00281054")&&type[0]==="ORIGINAL"&&!!type[2]&&type[2]!=="LOCALIZER"&&str("00189361")!=="YES")?"HU":"rescaled";
  const id=str("00100020");
  const identified=!!id && !/^(?:ANON(?:YM(?:OUS|IZED)?)?|NONE|UNKNOWN|PATIENT|TEST|0+|REMOVED|NA|N\/A)$/i.test(id);
  const hashFields=(fields:string[])=>sha256(new TextEncoder().encode(JSON.stringify(fields.map(str))));
  const identity=await hashFields(["00100020","00100021","00100010","00100030","00100040","00080020","00080050"]);
  const manufacturer=has("00080070")?await hashFields(["00080070","00081090"]):"";
  const pixelHash=await sha256(decoded?new Uint8Array(await decoded.slice(offset,offset+length).arrayBuffer()):bytes.subarray(offset,offset+length));
  const centers=str("00281050").split("\\"),widths=str("00281051").split("\\");
  const windows=widths.flatMap((w,k)=>{
   const c=centers[k];return c?.trim()&&w.trim()&&Number.isFinite(+c)&&Number.isFinite(+w)&&+w>=(voi==="LINEAR"?1:.001)?[{width:+w,center:+c}]:[];
  });
  const protocol=["0008103e","00181030","00180024","00080008"].map(str).join(" ").toUpperCase();
  const body=str("00180015").toUpperCase().replace(/[\s_-]+/g,"");
  const bolus=str("00180010").toUpperCase();
  const enhanced=(!!bolus && !/^(NONE|NO|N\/A|0|NIL)$/.test(bolus)) || has("00181042") || has("00180012") ||
    /POST|GADO|T1\s*\+|T1(?:W)?[_ ]?(?:CE|C\+|GD)|(?:^|[^A-Z])(?:CE|C\+|GD)(?:[^A-Z]|$)|ENHANC/.test(protocol);
  const nonT1=/FLAIR|T2|DWI|DIFFUSION|MRA\b|SWI|ANGIO|ADC|PHASE|SCOUT|LOCALIZER|PHANTOM|SURVEY/.test(protocol) ||
    type.includes("P") || ["PHASE","REAL","IMAGINARY"].includes(str("00089208").toUpperCase()) ||
    (!!body && !["HEAD","BRAIN","SKULL","CRANIUM","HEADNECK"].includes(body));
  const derived=type[0]!=="ORIGINAL" || /DERIVED|PROCESSED|CAPTK|REFORMAT/.test(protocol);
  const echo=has("00189082")?val("00189082").double("x00189082")??NaN:has("00180081")?Number(str("00180081")):NaN;
  const phase=has("00209128")?val("00209128").uint32("x00209128"):has("00200100")?numeric(str("00200100")):null;
  const stackKey=JSON.stringify([str("00209056"),phase,isFinite(echo)?echo:null,first("00180086")]);
  const subjectKey=identified?await hashFields(["00100020","00100021"]):"";
  const studyDay=/^\d{8}$/.test(str("00080020"))?Number(str("00080020")):0;
  result.push({file,decoded,subjectKey,studyDay,frameIndex:i,frameCount:count,enhancedFrame:enh,stackKey,phase,windows,syntaxName:ts.name,
    supplemental:has("00281101"),exportable:!enh&&!ts.lossy&&str("00282110")!=="01"&&str("00120062").toUpperCase()==="YES"&&["00100010","00100030","00080090","00080050"].every(t=>!str(t)),lossy:ts.lossy||str("00282110")==="01",modality:modality as Modality,study,series,sop,frame,identity,identified,manufacturer,orientation,
    position,spacing,thickness,rows,cols,alloc,bits,high,signed,slope,intercept,pad,padEnd,center,width,voi,unit,
    enhanced,nonT1,derived,echo,nonTorso:/HEAD|BRAIN|SKULL|CRANIUM|FACE|KNEE|ANKLE|HAND|WRIST|ELBOW|FOOT|EXTREM|ORBIT|SINUS|TEMPORAL/.test(body),
    invert:photo==="MONOCHROME1",offset,length,le,pixelHash,loc:dot(normal(orientation),position),
    original:type[0]==="ORIGINAL",primary:type[1]==="PRIMARY",localizer:type.includes("LOCALIZER")||type.includes("SCOUT"),
    index:/^[+-]?\d{1,9}$/.test(str("00200013"))?Number(str("00200013")):null});
  }
  return result;
}
export type Meta=Awaited<ReturnType<typeof inspect>>;

export type Series={items:Meta[],issue:string,ordinal:number,partial?:boolean};
function sameGrid(a:Meta,b:Meta) {
  return a.rows===b.rows && a.cols===b.cols && a.modality===b.modality && a.unit===b.unit &&
    near(a.spacing,b.spacing,0.0001) && near(a.orientation,b.orientation,0.0001) && a.invert===b.invert;
}
export function group(data: Meta[]) {
  const studies=new Map<string,Map<string,Series>>(),sops=new Set<string>(),duplicates=new Set<string>();
  for(const item of data) {
    const k=item.sop+"/"+item.frameIndex;
    if(sops.has(k))duplicates.add(item.sop);
    sops.add(k);
    if(!studies.has(item.study))studies.set(item.study,new Map());
    const study=studies.get(item.study)!;
    const groupKey=item.series+"/"+item.stackKey;
    if(!study.has(groupKey))study.set(groupKey,{items:[],issue:"",ordinal:study.size+1});
    study.get(groupKey)!.items.push(item);
  }
  return Array.from(studies.values(),source=>Array.from(source.values(),series=>{
    const list=series.items,base=list[0],axis=normal(base.orientation);
    for(const x of list) {
      x.loc=dot(axis,x.position);
      if(x.identity!==base.identity || x.frame!==base.frame) series.issue="序列内身份或参考系冲突";
      else if(!sameGrid(base,x))series.issue="序列内几何或像素类型不一致";
      else if(duplicates.has(x.sop))series.issue="实例标识重复";
    }
    list.sort((a,b)=>a.loc-b.loc);
    if(list.some((x,i)=>i>0 && x.loc-list[i-1].loc<0.01))series.issue="重复层位，请按时相或回波拆分";
    return series;
  }));
}
function point(m:Meta,r:number,c:number){
  return m.position.map((v,i)=>v+m.orientation[i]*m.spacing[1]*c+m.orientation[i+3]*m.spacing[0]*r);
}
export function pairIssue(a:Series,b:Series) {
  if(a.issue || b.issue)return a.issue || b.issue;
  if(a.items.length!==b.items.length)return "层数不等，禁止部分配对";
  for(const [i,x] of a.items.entries()) {
    const y=b.items[i];
    if(x.study!==y.study||!x.identified||!y.identified||x.identity!==y.identity)return "检查或身份不符，或标识不足";
    if(!x.frame||x.frame!==y.frame)return "空间参考系缺失或不符";
    if(x.series===y.series || x.sop===y.sop || x.pixelHash===y.pixelHash)return "不是独立序列或像素重复";
    if(!x.manufacturer || x.manufacturer!==y.manufacturer || y.localizer || x.localizer)return "设备信息不足、不一致或定位像";
    if(!sameGrid(x,y)||!x.thickness||!y.thickness||Math.abs(x.thickness-y.thickness)>0.01)return "矩阵、方向、间距或层厚不符";
    for(const r of [0,x.rows-1])for(const c of [0,x.cols-1]){
      const p=point(x,r,c), q=point(y,r,c);
      if(Math.hypot(...p.map((v,k)=>v-q[k]))>Math.min(0.05,...x.spacing.map(s=>s*0.1)))return "层位或平面位置不符";
    }
  }
  return "";
}
export async function decode(m:Meta,request:number): Promise<SliceInput>{
  const bytes=new Uint8Array(await (m.decoded??m.file).slice(m.offset,m.offset+m.length).arrayBuffer());
  demand(await sha256(bytes)===m.pixelHash,"源像素已改动，请重新导入");
  const n=m.rows*m.cols,pixels=new Float32Array(n),valid=new Uint8Array(n);
  const dv=new DataView(bytes.buffer), shift=m.high+1-m.bits, mask=(1<<m.bits)-1, sign=1<<(m.bits-1);
  for(let i=0;i<n;i++){
    const v=((m.alloc===8?dv.getUint8(i):dv.getUint16(i*2,m.le))>>>shift)&mask;
    const raw=m.signed && (v&sign)?v-(1<<m.bits):v;
    pixels[i]=raw*m.slope+m.intercept;
    valid[i]=m.pad!==null && m.padEnd!==null && raw>=Math.min(m.pad,m.padEnd) && raw<=Math.max(m.pad,m.padEnd)?0:1;
  }
  demand(valid.includes(1),"本层只有填充值");
  const {modality,unit,rows,cols,spacing,orientation,position,thickness}=m;
  return {schema:1,request,modality,unit,rows,cols,spacing,orientation,position,thickness,pixels,valid};
}
export function smooth(s:SliceInput) {
  const {pixels:p,valid,rows,cols}=s,out=p.slice();
  for(let row=0;row<rows;row++)for(let col=0;col<cols;col++){
    const i=row*cols+col;if(!valid[i])continue;
    let total=0,weight=0;
    for(let r=Math.max(0,row-1);r<=Math.min(row+1,rows-1);r++)
      for(let c=Math.max(0,col-1);c<=Math.min(col+1,cols-1);c++){
        const k=r*cols+c;
        if(!valid[k])continue;
        const w=(r===row?2:1)*(c===col?2:1);
        total+=p[k]*w;weight+=w;
      }
    out[i]=total/weight;
  }
  return out;
}
export function autoWindow(s:SliceInput) {
  let lo=Infinity,hi=-Infinity;
  for(let i=0;i<s.pixels.length;i++)if(s.valid[i]){lo=Math.min(lo,s.pixels[i]);hi=Math.max(hi,s.pixels[i]);}
  return {width:Math.max(1,hi-lo+1),center:(lo+hi+1)/2};
}
export function grey(x:number,w:number,c:number,voi:string,invert:boolean) {
  const y=voi==="SIGMOID"?1/(1+Math.exp(-4*(x-c)/w)):voi==="LINEAR_EXACT"?(x-c)/w+0.5:
    w===1?+(x>c-0.5):(x-(c-0.5))/(w-1)+0.5;
  return Math.round(255*Math.max(0,Math.min(1,invert?1-y:y)));
}
