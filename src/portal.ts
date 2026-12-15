import {findSeries,portal,retrieve,storeSeries,type Row} from "./pacs.ts";
import {Refusal,type Series} from "./dicom.ts";
export function setupPortal(current:()=>Series,ingest:(files:File[])=>Promise<void>,append:(files:File[])=>Promise<void>){
 const el=(id:string)=>document.getElementById(id)!;
 const inp=(id:string)=>el(id) as HTMLInputElement;
 const get=inp("pacsGet"),rows=el("pacsRows") as HTMLSelectElement,uid=inp("studyUID");
 const dialog=el("pacsDialog") as HTMLDialogElement;
 const msg=(s:string)=>el("pacsStatus").textContent=s;
 const permit=inp("pacsPermit");
 let data:Row[]=[],task:AbortController|undefined,posting=false;
 const reset=()=>{rows.replaceChildren();data=[];get.disabled=true;};
 const clear=()=>{task?.abort();task=undefined;uid.value="";permit.checked=false;reset();el("sendSummary").textContent="";};
 const gate=()=>{
  for(const id of ["pacsSend","pacsFind","pacsGet","studyUID","pacsPermit","pacsRows"])inp(id).disabled=!!task||id==="pacsGet"&&!data.length;
  inp("pacsClose").disabled=posting;
 };
 async function run(post:boolean,fn:(s:AbortSignal)=>Promise<void>){
  if(!portal()||task)return;
  if(!permit.checked){msg("请先核对权限和去标识");return;}
  const ctrl=task=new AbortController();posting=post;gate();msg(post?"正在发送，切勿重复提交…":"正在核验…");
  const timer=setTimeout(()=>ctrl.abort(),120000);
  try{await fn(ctrl.signal);}
  catch(e){if(ctrl===task)msg((post?"写入状态未确认，请先核对院端，不要直接重试。":"")+
    (e instanceof Refusal?e.message:ctrl.signal.aborted?"请求超时":"访问或解析失败，请检查同源网关、登录权限及响应格式"));}
  finally{clearTimeout(timer);if(ctrl===task){task=undefined;posting=false;gate();}}
 }
 let toCenter=false;
 const open=(send:boolean,add=false)=>{
  toCenter=add;
  clear();gate();msg("");
  el("pacsTitle").textContent=send?"传至 PACS":"院端调片";
  el("pacsHost").textContent=portal()?"DICOMweb · "+location.origin+"/dicom-web":"当前为本机离线版。院方须在已授权的 HTTPS 站点部署同一页面，并将同源 /dicom-web 接到去标识测试库。离线页不会上传原片。";
  el("pacsControls").hidden=!portal();el("queryPanel").hidden=send;el("storePanel").hidden=!send;
  if(send&&portal()){
   const s=current(),m=s.items[0];
   el("sendSummary").textContent=m.modality+" · "+s.items.length+" 份原文件\n检查 "+m.study+"\n序列 "+m.series;
  }
  dialog.showModal();
 };
 if(portal())el("netState").textContent="● 院端模式";
 el("deskPacs").hidden=!portal();
 el("deskPacs").onclick=()=>open(false,true);
 el("pacsOpen").onclick=()=>open(false);
 el("pacsStore").onclick=el("sendSource").onclick=()=>open(true);
 el("pacsClose").onclick=()=>dialog.close();
 dialog.oncancel=e=>{if(posting)e.preventDefault();};
 dialog.onclose=clear;
 uid.oninput=()=>{reset();msg("");};
 el("pacsFind").onclick=()=>void run(false,async signal=>{
  reset();const a=await findSeries(uid.value.trim(),signal);signal.throwIfAborted();
  data=a;rows.replaceChildren(...data.map(r=>new Option(r.mod+" · "+r.count+" 张 · …"+r.series.slice(-12))));
  msg("已查到 "+a.length+" 组 CT / MR，请核对序列");
 });
 rows.onchange=()=>{if(data.length)msg("序列 "+data[rows.selectedIndex].series);};
 get.onclick=()=>void run(false,async signal=>{
  const r=data[rows.selectedIndex];
  if (!r||uid.value.trim()!==r.study)throw new Refusal("请重新查询");
  if(!confirm("调取 "+r.mod+" 共 "+r.count+" 张？\n序列 "+r.series)){msg("已取消调片");return;}
  const files=await retrieve(r,signal,s=>{if(!signal.aborted)msg(s);});
  signal.throwIfAborted();dialog.close();
  if(toCenter)await append(files);
  else{inp("consent").checked=true;await ingest(files);}
 });
 el("pacsSend").onclick=()=>{
  if(!permit.checked){msg("请先核对权限和去标识");return;}
  const s=current();
  if(s.issue||s.partial||s.items.some(m=>!m.exportable)){msg("本批有拒读、冲突或未明确去标识的文件，已阻止提交");return;}
  if(!confirm("确认把 "+s.items.length+" 份完整 DICOM 原文件写入 "+location.origin+"/dicom-web ？\n包括全部原始标签。此操作可能无法撤回。"))return;
  void run(true,async signal=>{
   await storeSeries(s,signal);signal.throwIfAborted();permit.checked=false;
   msg("已逐项核对 "+s.items.length+" 份接收回执。长期归档请另在院端确认。");
  });
 };
}
