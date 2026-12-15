import {group,Refusal,type Meta,type Series} from "./dicom.ts";
import {stackGrid} from "./volume.ts";
import type {Flat} from "./flat.ts";

export const stackID=(m:Meta)=>m.study+"/"+m.series+"/"+m.stackKey;
const frameID=(m:Meta)=>m.sop+"/"+m.frameIndex;
type Inventory={series?:Series;flat?:Flat};
type Revision={previous:Series;next:Series;index:number[]};

// Compare the decoded samples AND their interpretation. Compression and byte offsets
// alone do not define a new instance. Keep the first verified source file.
function signature(m:Meta){
 const {file,decoded,syntaxName,offset,loc,...fields}=m;
 return JSON.stringify(fields);
}
function mark(map:Map<string,string>,key:string,value:string){
 const previous=map.get(key);
 map.set(key,previous===undefined||previous===value?value:"!");
}
function revise(previous:Series,extra:Meta[]):Revision|string{
 const base=previous.items[0];
 if(previous.partial||previous.issue)return "旧批次不完整，请重新导入整组";
 if(!base.subjectKey||!base.frame||extra.some(m=>!m.subjectKey||m.subjectKey!==base.subjectKey||m.frame!==base.frame))
  return "身份或参考系不足，未合并";
 if(extra.some(m=>m.manufacturer!==base.manufacturer||m.original!==base.original||m.primary!==base.primary||
    m.derived!==base.derived||m.enhanced!==base.enhanced||m.nonTorso!==base.nonTorso))
  return "设备、采集或重建属性冲突";
 // group recomputes loc in place. Never mutate the open volume or its source references.
 const [next]=group([...previous.items,...extra].map(m=>({...m}))).flat();
 if(next.issue)return next.issue;
 if(next.items.length<3)return "仅两层不能复核层距，请补齐后一起追加";
 try{stackGrid(next);}catch(e){return e instanceof Refusal?e.message:"追加后网格异常";}
 next.ordinal=previous.ordinal;
 const positions=new Map(next.items.map((m,i)=>[frameID(m),i]));
 return {previous,next,index:previous.items.map(m=>positions.get(frameID(m))!)};
}

// A rejected or unaccounted-for object vetoes updates of existing snapshots in
// this batch. Independent new stacks remain viewable with the partial flag.
export function planAppend(existing:Inventory[],batch:Series[],two:Flat[],bad:number){
 const studies=new Map<string,string>(),series=new Map<string,string>(),stacks=new Map<string,Series>();
 const known=new Map<string,Meta>(),objects=new Set<string>(),flat=new Map<string,Flat>();
 const index=(m:Meta)=>{
  mark(studies,m.study,m.identity);
  mark(series,m.series,JSON.stringify([m.study,m.frame,m.modality]));
 };
 for(const e of existing){
  if(e.series){
   stacks.set(stackID(e.series.items[0]),e.series);
   for(const m of e.series.items){index(m);known.set(frameID(m),m);objects.add(m.sop);}
  }
  if(e.flat)flat.set(e.flat.uid,e.flat);
 }
 const incoming=new Set<string>(),images=new Map<string,string>();
 for(const s of batch)for(const m of s.items){index(m);incoming.add(m.sop);}
 for(const f of two)mark(images,f.uid,f.digest);
 const additions:Series[]=[],updates:Revision[]=[],planes:Flat[]=[],errors=new Set<string>();
 let rejected=bad,repeated=0,added=0;
 function reject(reason:string,n:number){errors.add(reason);rejected+=n;}
 for(const f of two){
  const prior=flat.get(f.uid);
  if(objects.has(f.uid)||incoming.has(f.uid)||images.get(f.uid)==="!"||prior&&prior.digest!==f.digest)
   reject("二维实例标识或内容冲突",1);
  else if(prior)repeated+=f.frames;
  else{flat.set(f.uid,f);planes.push(f);}
 }
 for(const s of batch){
  const first=s.items[0],previous=stacks.get(stackID(first)),extra:Meta[]=[];
  let reason=s.issue;
  if(!reason&&studies.get(first.study)==="!")reason="同一检查身份冲突";
  if(!reason&&series.get(first.series)==="!")reason="序列归属、模态或参考系冲突";
  if(!reason)for(const m of s.items){
   const old=known.get(frameID(m));
   if(flat.has(m.sop)||images.has(m.sop)||!old&&objects.has(m.sop)){reason="实例归属或帧号冲突";break;}
   if(!old){extra.push(m);continue;}
   if(old.pixelHash!==m.pixelHash){reason="同一实例像素冲突";break;}
   if(signature(old)!==signature(m)){reason="同一实例坐标或属性冲突";break;}
  }
  if(reason){reject(reason,s.items.length);continue;}
  repeated+=s.items.length-extra.length;
  if(!extra.length)continue;
  if(!previous){additions.push(s);continue;}
  const change=revise(previous,extra);
  if(typeof change==="string")reject(change,extra.length);
  else{updates.push(change);added+=extra.length;}
 }
 if(rejected&&updates.length){
  reject("本批未读全，已有组未改动",added);updates.length=0;added=0;
 }
 return {newStacks:additions.map(s=>({...s,partial:!!s.partial||!!rejected})),planes,updates,added,repeated,rejected,errors:[...errors]};
}
