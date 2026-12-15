import {arterialTree,materialize,type Branch} from "./tree.ts";
import {candidates,rank,type Ranker} from "./focus.ts";
declare const FOCUS_MODEL:Ranker|undefined;
import {eligible,plan,structureName,bone,artery} from "./ct-net.ts";
import {zipSync} from "fflate";
import {demand,inspectFrames,group} from "./dicom.ts";
import {elastic,fieldReport,warp,type Field} from "./deform.ts";
import {mapPoint,sample,register,verifySubject,reportTransform,mapping,zero,type Motion} from "./follow.ts";
import {trace,csvPath,demoEnds,vesselCPR,type Path} from "./vessel.ts";
import {statsFor,names291,palette,replaceLabel,lungAir} from "./structures.ts";
import {boxSculpt,fillContours} from "./contours.ts";
import {basis,bounds,connected,extent,extract,curve,slab,project,describe,type Bounds} from "./reformat.ts";
import {reformatDisplay,type Track} from "./reformat-display.ts";
import {axes,angle,csvField,hms,kinds,normalise,point3,shifted,stamp,visitRegion,type Point,type Kind,type Mark} from "./markup.ts";
import {binarySTL,labelFile} from "./mesh.ts";
import {decodeReview,encode,Reading,type Snapshot} from "./review.ts";
import {portal,findSEG,getSEG,storeObjects} from "./pacs.ts";
import {segObject,readSeg} from "./seg.ts";
import {compass,grey,Refusal,type Series} from "./dicom.ts";
import {stack,nifti,aligned,offset,world,type Volume} from "./volume.ts";
import {ball,tableMask} from "./exclude.ts";
import {refinedSTL} from "./shell.ts";
import {defaults,clearShell} from "./studio.ts";
import {renderRay,worstSlice} from "./ray.ts";

const el=(id:string)=>document.getElementById(id)!;
const inp=(id:string)=>el(id) as HTMLInputElement;
const sel=(id:string)=>el(id) as HTMLSelectElement;
const text=(id:string,s:string)=>{el(id).textContent=s;};
const show=(id:string,on:boolean)=>{el(id).hidden=!on;};
const press=(id:string,on:boolean)=>el(id).setAttribute("aria-pressed",String(on));
const click=(id:string,fn:()=>void)=>{el(id).onclick=fn;};
const clip=(x:number,a:number,b:number)=>Math.max(a,Math.min(b,x));
const fmt=(x:number,p=2)=>isFinite(x)?String(+x.toFixed(p)):"—";
const colors=["#57dccc","#82b7ff","#f6bd68"];
const planeName=["轴位","冠状","矢状"];
type View={tile:HTMLElement;canvas:HTMLCanvasElement;title:HTMLElement;info:HTMLElement;
  axis:number;layer:string;left:number;top:number;dx:number;dy:number};
const board=el("tiles");
let v:Volume|undefined,views:View[]=[],generation=0,frame=0,interval=0;
let home:"case"|"welcome"="welcome",comparison=false,axis=0,solo=false,cross=true,hold=false;
let pos=[0,0,0],width=0,center=0,zoom=1,pan:Point=[0,0],mode="point";
let studio=defaults();
let yaw=.28,pitch=.1,zoom3=1,rayKey="",timer=0,rayFast=false;
let mask:Uint8Array|undefined,output:Float32Array|undefined,marks:Mark[]=[],sketch:Mark|undefined;
let stroke:{id:number;view:View;start:Point;pan:Point;w:number;c:number;angle:Point;mode:string}|undefined;
let active=0,bit=1;
let predMask:Uint8Array|undefined,manualMask:Uint8Array|undefined,custom:ReturnType<typeof worstSlice>|undefined;
let postingSeg=false;
let selected=-1,undo:Mark[][]=[],redo:Mark[][]=[],dirty=false,reading=new Reading(),clock=0;
let moving:"a"|"b"|"all"|"corner"="all",pending:Mark|undefined;
let draft:Uint8Array|undefined,paintUndo:Int32Array[]=[],paintRedo:Int32Array[]=[],changes:number[]=[],count=0;
let brushAt:Point|undefined,paintValue=1;
let notify:(s:string)=>void=()=>{};
const disabled=(id:string,on:boolean)=>{inp(id).disabled=on;};
const drawn=(m:Mark)=>["roi","free","oval"].includes(m.kind);
const draftShown=()=>!!draft&&inp("visibleDraft").checked;
const timeBar=()=>{
 text("elapsed",hms(reading.elapsed()));el("clockBar").dataset.state=reading.phase;
 const running=reading.phase==="running",done=reading.phase==="finished";
 text("pauseRead",done?"再阅":running?"暂停":"继续");disabled("finishRead",done);
 text("readingPhase",done?"已完成":running?"计时中":"暂停中");
 text("readingStats","累计 "+hms(reading.elapsed())+" · "+marks.length+" 条标注\n"+reading.log.length+" 项操作 · "+(dirty?"修改待保存":"可保存进度"));
};
function pause(why:string){if(reading.phase==="running"){reading.set("paused",why);timeBar();}}
function changed(event:string){
 dirty=true;
 if(reading.phase==="finished")reading.set("paused","阅毕后修改");
 reading.event(event);timeBar();
}
export function canLeave(){return !postingSeg&&(!(dirty||regionDirty)||confirm("离开会丢失本次阅片及多标签修改，请先分别导出。确定继续？"));}
let corners:number[][]=[],track:Track={plane:0,points:[]},hits:Int32Array|undefined,locate:ReturnType<typeof reformatDisplay>;
let rect:Bounds|undefined,prevLayer:Uint8Array|undefined,layerToggle=false;
const proj=()=>!hold&&!comparison&&!draftShown()?sel("slabMode").value:"single";
type Cut={axis:number;positive:boolean;index:number};
let cut3:Cut|undefined;
const cuts:(Cut|undefined)[]=[];
function rememberCut(next:Cut|undefined){
 cuts.push(cut3);if(cuts.length>24)cuts.shift();
 cut3=next;rayKey="";request();
}
function cutBounds():Bounds|undefined{
 if(!cut3)return rect;
 const min=rect?.min.slice()??[0,0,0],max=rect?.max.slice()??v!.n.map(x=>x-1);
 const {axis:i,index:k,positive}=cut3;
 if(positive)min[i]=Math.max(min[i],k);else max[i]=Math.min(max[i],k);
 return {min,max};
}
function refreshStudio(){
 const g=v!,activeMesh=organOn()||vesselOn()||draftShown()||sel("surface").value==="seg";
 const ray=views.find(o=>o.layer==="ray");
 const visible=!!ray&&(!solo||views[active]===ray)&&!fusion()&&!(strip&&vesselOn())&&(sel("fourth").value==="ray"||draftShown()||comparison);
 show("studioPanel",visible);
 if(!visible)return;
 const volume=!activeMesh&&sel("surface").value.startsWith("vr");
 show("shapeRow",activeMesh);show("volRow",volume);
 if(volume)sel("volumePreset").value=sel("surface").value;
 const lit=volume||activeMesh&&studio.smooth;
 for(const id of ["keyLight","shadeLevel","qualityLine"])show(id,lit);
 show("rawVolume",organOn()&&g.unit==="HU");show("backModel",!organOn()&&!!regions&&inTab("reformat"));
 press("shapeSmooth",studio.smooth);press("shapeGrid",!studio.smooth);
 text("source3",volume?"原始 CT · HU":activeMesh?"分割标签":sel("surface").value==="mip"?"强度投影":"等值面");
 text("huOut",studio.shift+" HU");text("lightOut",studio.light+"°");text("shadeOut",Math.round(100*studio.contrast)+"%");
 disabled("cutBack",!cuts.length);disabled("cutOff",!cut3);show("cutDepth",!!cut3);
 if(cut3){
  inp("cutIndex").max=String(g.n[cut3.axis]);inp("cutIndex").value=String(cut3.index+1);
  text("cutOut",(cut3.index+1)+" / "+g.n[cut3.axis]);
 }
 const msg=activeMesh&&studio.smooth?"微小或偏差过大的部分保留体素边界。平滑会改变轮廓，回原片核对。":volume?"偏移和密度会改变可见范围。":"";
 const ratio=Math.max(...g.mm)/Math.min(...g.mm),s=g.sampling;
 const grid=s?"层距 "+fmt(s.interval,3)+" mm · 标称层厚 "+(s.thickness==="variable"?"不一":s.thickness?fmt(s.thickness,3)+" mm":"未知"):"网格 "+g.mm.map(m=>fmt(m,2)).join(" × ")+" mm";
 text("gridReadout",grid+"\n间距比 "+fmt(ratio,1)+"×"+(g.tilted?" · 斜位":"")+(ratio>=2?" · 各向采样不等":"")+"\n"+msg);
}
function setupStudio(){
 const rerender=()=>{rayKey="";request();};
 const home=()=>{
  studio=defaults();zoom3=1;yaw=.28;pitch=.1;cuts.length=0;cut3=undefined;
  inp("clip").value="0";inp("lightAngle").value="320";inp("shadows").value="100";
  inp("density").value="100";inp("huShift").value="0";inp("fineRay").checked=false;
  rerender();
 };
 click("home3",()=>{if(rect){notify("裁剪框还用于区域提取，已保留。可在重建中恢复全范围。");}
  home();});
 click("zoomTarget",()=>{studio.pivot=pos.slice();studio.pan=[0,0];zoom3=Math.max(1.85,zoom3);rerender();});
 click("shapeGrid",()=>{studio.smooth=false;rerender();});
 click("shapeSmooth",()=>{studio.smooth=true;rerender();});
 click("rawVolume",()=>{
  stop();sel("surface").value="vr";sel("fourth").value="ray";modeTo("point");
  const expanded=solo;panel("reformat");if(expanded){solo=true;setActive(3);}rerender();
 });
 click("backModel",()=>{
  const expanded=solo;panel("organs");openAdvanced("organs");if(expanded){solo=true;setActive(3);}rerender();
 });
 sel("volumePreset").onchange=()=>{sel("surface").value=sel("volumePreset").value;rerender();};
 inp("huShift").oninput=()=>{studio.shift=+inp("huShift").value;fast();};
 inp("lightAngle").oninput=()=>{studio.light=+inp("lightAngle").value;fast();};
 inp("shadows").oninput=()=>{studio.contrast=+inp("shadows").value/100;fast();};
 inp("fineRay").onchange=()=>{studio.high=inp("fineRay").checked;rerender();};
 click("cutHere",()=>{const s=sel("cutAxis").value,i=Number(s[0]);rememberCut({axis:i,positive:s[1]==="+",index:pos[i]});});
 click("cutBack",()=>{if(!cuts.length)return;cut3=cuts.pop();if(cut3)sel("cutAxis").value=cut3.axis+(cut3.positive?"+":"-");rerender();});
 click("cutOff",()=>rememberCut(undefined));
 let start:Cut|undefined;
 inp("cutIndex").oninput=()=>{
  if(!cut3)return;
  start??=cut3;cut3={...cut3,index:+inp("cutIndex").value-1};rayKey="";fast();
 };
 inp("cutIndex").onchange=()=>{if(start){cuts.push(start);if(cuts.length>24)cuts.shift();start=undefined;}};
}
function renderNote(o:View){
 const mode=o.canvas.dataset.engine;
 if(mode==="limit")o.title.textContent+=" · 超限，体素回退";
 if(mode==="mesh")o.title.textContent+=" · 平滑";
 if(mode==="voxel"&&(organOn()||vesselOn()||draftShown()||sel("surface").value==="seg"))o.title.textContent+=" · 体素";
 if(mode==="preview")o.title.textContent+=" · 预览";
 if(cut3)o.title.textContent+=" · 剖切 "+["X","Y","Z"][cut3.axis]+(cut3.positive?"≥":"≤")+(cut3.index+1);
 if(studio.pivot)o.info.textContent+=" · 局部";
}
function clearReformat(){
 clearShell();studio=defaults();cut3=undefined;cuts.length=0;
 inp("lightAngle").value="320";inp("shadows").value="100";inp("huShift").value="0";inp("fineRay").checked=false;sel("cutAxis").value="1+";
 corners=[];rect=undefined;hits=prevLayer=locate=undefined;layerToggle=false;track={plane:0,points:[]};
 sel("slabMode").value="single";sel("fourth").value="ray";
 for(const [id,value] of [["azimuth","0"],["tilt","45"],["density","100"],["slabMm","12"]])inp(id).value=value;
 text("histOut","");show("histPlot",false);text("pathInfo","");text("cropInfo","");
}
function initReformat(){
 clearReformat();
 const g=v!,ct=g.unit==="HU";
 for(const o of sel("surface").options)if(o.value.startsWith("vr"))o.disabled=!ct;
 sel("rayStyle").replaceChildren(...Array.from(sel("surface").options,o=>o.cloneNode(true)));
 inp("growLow").value=ct?"200":fmt(g.c,5);inp("growHigh").value=ct?"2000":fmt(g.c+g.w/2,5);
 text("extractUnit",g.unit);
}
function changeBulk(layer:Uint8Array,why:string){
 const old=draft ?? new Uint8Array(v!.data.length);
 modeTo("point");setDraft(layer);prevLayer=old;layerToggle=true;meshInfo();mprDraft();changed(why);
}
function toggleBulk(){
 if(!prevLayer||!draft)return;
 const old=draft,target=prevLayer,saveRedo=paintRedo;
 const back=layerToggle;setDraft(target);prevLayer=old;layerToggle=!back;paintRedo=saveRedo;
 meshInfo();mprDraft();changed(back?"撤销区域操作":"重做区域操作");
}
function formatReconstruction(){
 const g=v!,kind=sel("fourth").value,ctstyle=sel("surface").value;
 sel("rayStyle").options[2].disabled=!mask;
 sel("rayStyle").value=ctstyle;
 show("angulators",kind==="oblique");show("curveControls",kind==="curve");show("rayControls",kind==="ray");
 refreshStudio();
 text("denOut",inp("density").value+"%");text("azOut",inp("azimuth").value+"°");text("tiltOut",inp("tilt").value+"°");
 const s=proj()!=="single";
 disabled("slabMm",!s);text("slabOut",inp("slabMm").value+" mm");
 text("slabHint",s?"按相邻整数层投影，边缘截短。探针读中心层，标注时回到单层。":"十字线联动。选择投影后仅显示原始强度。");
 const path=track.points;
 text("pathInfo",path.length?planeName[track.plane]+"第 "+(path[0][axes[track.plane][2]]+1)+" 层 · "+path.length+" 点"+(path.length>1?" · "+fmt(curve(g,track.plane,path).length,1)+" mm":""):"在任一切面依次定位，再点加入。按折线弧长展开，沿垂直该面的方向取样。");
 text("cropInfo",rect?"体素范围（从 1 开始）\n"+rect.min.map(x=>x+1).join(" × ")+" → "+rect.max.map(x=>x+1).join(" × "):corners.length?"移动十字线，设置另一个角点":"在切面定位两个对角点。限制三维显示及强度提取。");
 text("seedInfo","种子强度 "+pretty(g.data[get(pos)])+" "+g.unit+" · "+(rect?"裁剪范围":"全范围")+"\n以十字线为种子，按六邻域提取。连通区保留与删除作用于整个修订层。");
 disabled("trimOuter",!count||!rect);disabled("trimInner",!count||!rect);
 disabled("cornerB",!corners.length);disabled("keep",!count);disabled("cut",!count);disabled("histogram",!count);
}
function drawReferences(o:View,pt:(p:Point)=>Point,ctx:CanvasRenderingContext2D){
 if(comparison||hold)return;
 const a=o.axis,k=axes[a][2];
 ctx.save();ctx.lineWidth=1.4;
 if(rect&&pos[k]>=rect.min[k]&&pos[k]<=rect.max[k]){
  const [x,y]=pt(inPlane(a,rect.min)),[u,v]=pt(inPlane(a,rect.max));
  ctx.strokeStyle="#ffb063";ctx.setLineDash([6,4]);ctx.strokeRect(Math.min(x,u)-o.dx/2,Math.min(y,v)-o.dy/2,Math.abs(x-u)+o.dx,Math.abs(y-v)+o.dy);
 }
 if(sel("fourth").value==="curve"&&a===track.plane&&track.points[0]?.[k]===pos[k]){
  ctx.setLineDash([]);ctx.fillStyle=ctx.strokeStyle="#ffce66";ctx.beginPath();
  for(const p of track.points){const [x,y]=pt(inPlane(a,p));ctx.lineTo(x,y);ctx.fillRect(x-2.5,y-2.5,5,5);}ctx.stroke();
 }
 if(sel("fourth").value==="oblique"){
  const [i,j]=axes[a],n=basis(+inp("azimuth").value,+inp("tilt").value).n;
  const [x,y]=pt(inPlane(a)),dx=n[j],dy=-n[i]*(a? -1:1),len=Math.hypot(dx,dy);
  if(len>1e-6){
   const l=Math.hypot(o.canvas.clientWidth,o.canvas.clientHeight)/len;
   ctx.setLineDash([8,4]);ctx.strokeStyle="#ffd581";ctx.beginPath();ctx.moveTo(x-l*dx,y-l*dy);ctx.lineTo(x+l*dx,y+l*dy);ctx.stroke();
  }
 }
 ctx.restore();
}
function setUpReformat(task:(label:string,fn:(update:(s:string)=>void)=>Promise<void>)=>Promise<void>){
 click("reformatOpen",()=>{
  const opened=!el("reformatPanel").hidden;
  if(opened&&!comparison){panel("display");return;}
  stop();modeTo("point");comparison=solo=false;inp("visibleDraft").checked=false;panel("reformat");layout();
 });
 sel("slabMode").onchange=()=>{
  modeTo("point");stop();sel("overlay").value="raw";request();
 };
 inp("slabMm").oninput=()=>request();
 sel("fourth").onchange=()=>{zoom3=1;rayKey="";request();};
 sel("rayStyle").onchange=()=>{sel("surface").value=sel("rayStyle").value;rayKey="";request();};
 for(const id of ["azimuth","tilt","density"])inp(id).oninput=()=>fast();
 for(const b of document.querySelectorAll<HTMLButtonElement>("[data-look]"))b.onclick=()=>{
  yaw=Number(b.dataset.look)*Math.PI/180;pitch=Number(b.dataset.pitch??0)*Math.PI/180;request();
 };
 click("cornerA",()=>{corners=[pos.slice()];rect=undefined;rayKey="";request();});
 click("cornerB",()=>{if(corners[0]){rect=bounds(v!,corners[0],pos);rayKey="";request();}});
 click("cropClear",()=>{corners=[];rect=undefined;rayKey="";request();});
 click("pathAdd",()=>{
  const path=track.points;
  if(!path.length)track.plane=axis;
  if(path.length>=128||path.length&&(track.plane!==axis||pos[zaxis()]!==path[0][zaxis()]||path.at(-1)!.every((x,i)=>x===pos[i]))){
   notify("请在同一切层选不同点，最多 128 点");return;
  }
  path.push(pos.slice());request();
 });
 click("pathUndo",()=>{track.points.pop();request();});
 click("pathReset",()=>{track.points=[];request();});
 for(const id of ["grow","thresholdMask","keep","cut"])click(id,()=>{
  const p=pos.slice(),g=v!,base=draft;
  if(count&&!confirm("当前修订将由本次区域操作更新。可撤销最近一次区域操作，原有笔画历史将清空。继续？"))return;
  void task("正在本机计算三维区域…",async update=>{
   let layer:Uint8Array;
   if(id==="keep"||id==="cut"){
    if(!base)return;
    layer=connected(g,extent(g),p,i=>!!base[i]);
    if(id==="cut")for(let i=0;i<layer.length;i++)layer[i]=base[i]&&!layer[i]?1:0;
   }else layer=extract(g,rect??extent(g),inp("growLow").valueAsNumber,inp("growHigh").valueAsNumber,id==="grow"?p:undefined);
   update("应用修订");changeBulk(layer,el(id).textContent!);
  });
 });
 for(const id of ["trimOuter","trimInner","fillBetween"])click(id,()=>{
  const g=v!,base=draft;
  if(id!=="fillBetween"&&(!base||!rect))return;
  if(count&&!confirm("将更新整个修订层。保留一次整体撤销，原有笔画历史将清空。继续？"))return;
  void task("生成修订区域…",async update=>{
   if(id==="fillBetween"){
    const a=marks[+sel("contourA").value],b=marks[+sel("contourB").value];
    const layer=fillContours(g,a,b);update("载入插值区域");
    moveTo(a);pos[axes[a.axis][2]]=Math.floor((a.z+b.z)/2);
    rect=undefined;corners=[];changeBulk(layer,"距离场轮廓补间");notify("已定位到中间层。请逐层核对插值区域");
   }else{
    const layer=boxSculpt(g,base!,rect!.min,rect!.max,id==="trimOuter");
    update("更新修订");rect=undefined;corners=[];changeBulk(layer,el(id).textContent!);
   }
  });
 });
 click("histogram",()=>{
  if(!draft||!count)return;
  const r=describe(v!,draft);if(!r.n){notify("区域无有效像素");return;}
  const c=el("histPlot") as HTMLCanvasElement,ctx=c.getContext("2d")!;
  ctx.clearRect(0,0,c.width,c.height);ctx.fillStyle="#65dbc9";
  const top=Math.max(...r.hist);
  r.hist.forEach((num,i)=>ctx.fillRect(10*i,72,8,-72*num/top));show("histPlot",true);
  text("histOut",fmt(r.min)+" 至 "+fmt(r.max)+" "+v!.unit+" · 32 组\n均值 "+fmt(r.mean)+" · σ "+fmt(r.sd)+" · n="+r.n);
 });
}
type Pair=Array<{g:Volume;organ:Uint8Array}>;
type RunTask=(label:string,fn:(update:(s:string)=>void)=>Promise<void>)=>Promise<void>;
type Match={field?:Field;other:Volume;fit:Awaited<ReturnType<typeof register>>;initial:number[];map:number[];motion:Motion};
let pairData:Pair|undefined,match:Match|undefined,whichTime=0;
let regions:Uint8Array|undefined,previous:Uint8Array|undefined,sourceKind="",priorKind="",region=1,regionDirty=false;
let seeds:number[][]=[],vessel:Path|undefined,strip=false;
const visible=new Uint8Array(256);
const inTab=(tab:string)=>!el(tab+"Panel").hidden;
const fusion=()=>inTab("follow")&&!!match&&whichTime===0;
const organOn=()=>inTab("organs")&&!!regions;
const vesselOn=()=>inTab("vessel")&&!!vessel&&!hold;
declare const CT_ENGINE:string;
let netJob:Worker|undefined;
function stopNet(){
 netJob?.terminate();netJob=undefined;show("netCancel",false);show("netBanner",false);
 disabled("netQuick",!v||!eligible(v));disabled("netFine",!v||!eligible(v));
}
type Material="neutral"|"reveal"|"colors";
type Presentation={material:Material;selection:number;shown:Uint8Array};
let planeMode:"raw"|"edge"|"wash"="raw",material:Material="neutral",present:number[]=[];
const previousViews:Presentation[]=[];
const neutral=Array.from({length:256},()=>[222,219,213]);
const accent=[255,174,93];
function snapshotView(){
 previousViews.push({material,selection:region,shown:visible.slice()});
 if(previousViews.length>24)previousViews.shift();
}
function syncPresentation(){
 const n=present.filter(i=>visible[i]).length;
 if(material==="reveal"&&!visible[region])material="neutral";
 const focus=material==="reveal",multi=material==="colors";
 for(const b of document.querySelectorAll<HTMLElement>("[data-plane]"))press(b.id,b.dataset.plane===planeMode);
 for(const b of document.querySelectorAll<HTMLElement>("[data-material]"))press(b.id,b.dataset.material===material);
 for(const row of el("organRows").querySelectorAll("label")){
  const id=Number(row.dataset.id);
  row.dataset.current=id===region?"yes":"no";row.querySelector("input")!.checked=!!visible[id];
  row.querySelector("i")!.style.background="rgb("+(multi?palette[id]:focus&&region===id?accent:neutral[id]).join(",")+")";
 }
 inp("mergeId").value=String(region);text("focusName",organName(region));el("focusName").title=organName(region);
 text("shownCount",n+" / "+present.length+" 项");
 text("planeNote",planeMode==="raw"?"灰阶原片":"仅当前项");
 show("contextControl",focus);show("washControl",planeMode==="wash");
 disabled("hideRegion",!visible[region]);disabled("undoVisibility",!previousViews.length);
 text("viewGuide",focus?"选中结构优先显示，遮挡关系已改变。其余结构仅作位置参考。":"Shift 点击三维定位结构。切面与三维独立控制。");
 rayKey="";request();
}
function pickRegion(id:number,only=false){
 if(!present.includes(id))return;
 snapshotView();region=id;
 if(only){visible.fill(0);material="neutral";}
 visible[id]=1;syncPresentation();
}
function filterRegions(){
 const term=inp("organFilter").value.trim().toLowerCase();let count=0;
 for(const row of el("organRows").querySelectorAll("label")){
  row.hidden=!!term&&!(organName(Number(row.dataset.id)).toLowerCase().includes(term)||row.dataset.id===term);
  if(!row.hidden)count++;
 }
 show("noRegion",count===0);
}
function setupPresentation(){
 for(const key of ["planeRaw","planeEdge","planeWash"])click(key,()=>{
  planeMode=el(key).dataset.plane as typeof planeMode;
  if(planeMode==="raw")inp("spotVisible").checked=false;
  syncPresentation();
 });
 for(const key of ["matNeutral","matReveal","matColors"])click(key,()=>{
  snapshotView();material=el(key).dataset.material as Material;
  if(material==="reveal")visible[region]=1;
  syncPresentation();
 });
 inp("organOpacity").oninput=()=>{text("washOut",inp("organOpacity").value+"%");request();};
 inp("contextLevel").oninput=()=>{text("contextOut",inp("contextLevel").value+"%");rayKey="";request();};
 inp("organFilter").oninput=filterRegions;
 click("soloRegion",()=>pickRegion(region,true));
 click("hideRegion",()=>{snapshotView();visible[region]=0;syncPresentation();});
 click("undoVisibility",()=>{
  const view=previousViews.pop();if(!view)return;
  material=view.material;region=view.selection;visible.set(view.shown);syncPresentation();
 });
 click("showBone",()=>onlySet(bone));click("showLungs",()=>onlySet(id=>id>=10&&id<=14));
 click("allOn",()=>onlySet(()=>true));click("allOff",()=>onlySet(()=>false));
 sel("vesselOverlay").onchange=inp("spotVisible").onchange=request;
}
function onlySet(fn:(n:number)=>boolean){
 const ids=present.filter(fn);snapshotView();visible.fill(0);
 for(const id of ids)visible[id]=1;
 if(!visible[region]&&ids.length)region=ids[0];
 material="neutral";syncPresentation();
}
function runNet(fine:boolean){
 if(!v||netJob||!CT_ENGINE)return;
 const g=v,old=regions;
 if(!eligible(g))return notify("请核对躯干 CT 的方向、HU 标度和扫描范围");
 if(old&&!confirm("计算完成后将替换当前多标签显示，请确认已导出需要的修改。"))return;
 const status=(msg:string)=>{text("netBanner",msg);text("netReport",msg);};
 const end=(reason:string)=>{stopNet();text("netReport",reason);if(reason)notify(reason);};
 try{
  const opts=plan(g,fine);
  if(fine&&opts.patches.length>1&&!confirm("以 3 mm 网格运行 "+opts.patches.length+" 个分块，单核可能需要几分钟。可随时取消，继续？"))return;
  const url=URL.createObjectURL(new Blob([CT_ENGINE],{type:"text/javascript"})),job=new Worker(url);
  setTimeout(()=>URL.revokeObjectURL(url),10000);netJob=job;
  status("本机准备模型 · 可继续阅片");show("netBanner",true);show("netCancel",true);
  disabled("netQuick",true);disabled("netFine",true);
  job.onerror=(e)=>{console.warn("CT worker",e.message,e.lineno,e.colno);if(netJob===job)end("本地模型未启动，请核对浏览器和可用内存");};
  job.onmessage=({data})=>{
   if(netJob!==job||v!==g)return;
   if(data.note){status(data.note);return;}
   if(data.failed){console.warn("CT offline",data.reason);end("本机推理未完成，未写入分割");return;}
   if(regions!==old||!(data.out instanceof Uint8Array)||data.out.length!==g.data.length)return end("输入已变化或输出异常，取消应用");
   stopNet();previous=undefined;regionDirty=false;showRegions(data.out,"297 本机");
   text("netReport","已生成 · "+fmt(data.mm,2)+" mm 推理网格 · "+opts.patches.length+" 块。标签已映射回原片，需核对。");
   reading.event("本机 CT 分割完成");
  };
  const decode=(id:string)=>{
   const data=el(id).textContent!,result=new Uint8Array(data.length/4*3-(data.endsWith("==")?2:data.endsWith("=")?1:0));
   for(let i=0;i<data.length;i+=262144){
    const chunk=atob(data.slice(i,i+262144));for(let j=0;j<chunk.length;j++)result[i/4*3+j]=chunk.charCodeAt(j);
   }
   return result;
  };
  const model=decode("netPayload"),wasm=decode("wasmPayload");
  job.postMessage({g:{...g,labels:undefined,alt:undefined},model,wasm,fine},[model.buffer,wasm.buffer]);
 }catch{end("当前网格超出本机模型限制或内存不足，请检查范围");}
}
let paths:Branch[]=[];
function resetPaths(){
 paths=[];show("branches",false);sel("branch").replaceChildren();text("treeNote","");
 if(vessel?.label){vessel=undefined;strip=false;updateVessel();}
}
function findPaths(a:Uint8Array){
 try{
  const tree=arterialTree(v!,a);paths=tree.result;
  for(const [j,b] of paths.entries())sel("branch").add(new Option((j+1)+" · "+structureName(b.id)+"  "+fmt(b.path.length,1)+" mm",String(j)));
  text("treeNote",paths.length+" 个大动脉连续段 · 仅分割内估计，细支可能缺失"+(tree.rejected.length?" · 未追通 "+tree.rejected.length+" 段":""));
 }catch{text("treeNote","血管分析失败，分割仍可核对。");}
 disabled("openTree",!paths.length);show("branches",!!paths.length);
}
function selectPath(){
 const b=paths[+sel("branch").value];if(!b||!v)return;
 seeds=[];strip=false;sel("vesselOverlay").value="raw";vessel=materialize(v,b);
 const k=vessel.knots.length>>1;pos=vessel.knots[k].p.slice();width=720;center=190;syncWindow();zoom3=1.3;
 text("joins","标签接触 · "+(b.links.map(structureName).join("、")||"未见相邻动脉标签")+"。接触不能证明连通，粗分割可偏离管腔。");
 panel("vessel");openAdvanced("vessel");updateVessel();inp("vIndex").value=String(k);
}
type Candidate={p:number[];state:number};
let reviewSpots:Candidate[]=[];
const flags=["待复核","不保留","与医生讨论","优先请医生复核"];
function clearSpots(){
 inp("spotVisible").checked=false;show("spotLayer",false);
 reviewSpots=[];el("spotRows").replaceChildren();text("spotInfo","");show("spotActions",false);
}
function focusPlane(){
 if(!v||!FOCUS_MODEL)return;
 if(reviewSpots.some(p=>p.state>=2)&&!confirm("当前清单尚在本页，替换前请先导出。继续？"))return;
 clearSpots();
 const g=v,z=pos[2],plane=new Float32Array(512*512);
 for(let y=0,k=0;y<512;y++)for(let x=0;x<512;x++)plane[k++]=g.data[offset(g,x,y,z)];
 const spots=rank(candidates(plane,g.mm[0]),g.mm[0],FOCUS_MODEL);
 reviewSpots=spots.map(({x,y})=>({p:[x,y,z],state:0}));
 const locate=(p:number[])=>{inp("spotVisible").checked=true;pos=p.slice();axis=0;width=1500;center=-450;syncWindow();openAdvanced("organs");request();};
 for(const [j,item] of reviewSpots.entries()){
  const row=document.createElement("div"),button=document.createElement("button"),choose=document.createElement("select");
  row.className="toolgrid";button.textContent="定位 "+(j+1)+" · 层 "+(z+1);button.onclick=()=>locate(item.p);
  choose.setAttribute("aria-label","候选 "+(j+1)+" 的人工备注");flags.forEach((t,k)=>choose.add(new Option(t,String(k))));
  choose.onchange=()=>{item.state=+choose.value;request();};row.append(button,choose);el("spotRows").append(row);
 }
 if(reviewSpots.length)locate(reviewSpots[0].p);
 text("spotInfo",reviewSpots.length?"圆圈仅标记位置，序号和大小无医学含义。备注由使用者选择，仅本次有效。":"未生成候选，仍需完整阅片。");
 show("spotLayer",!!reviewSpots.length);show("spotActions",!!reviewSpots.length);request();
}
let excluded:Uint8Array|undefined,lastExclude:Uint8Array|undefined,canUndoHide=false;
function updateExclude(){
 disabled("undoExclude",!canUndoHide);disabled("clearExclude",!excluded);
 text("maskNote",excluded?"三维正隐藏部分数据。可能掩盖真实结构，导出模型不变。":"Shift 点击三维定位。仅影响三维显示，导出模型不变。");rayKey="";request();
}
function clearAdvanced(){
 present=[];previousViews.length=0;show("presentation",false);
 lastExclude=excluded=undefined;canUndoHide=false;
 clearSpots();resetPaths();
 stopNet();text("netReport","");show("netActions",false);
 pairData=match=regions=previous=vessel=undefined;whichTime=0;region=1;sourceKind=priorKind="";seeds=[];strip=regionDirty=false;
 for(const key of ["followFiles","organFile"])inp(key).value="";
 el("organRows").replaceChildren();text("matchStats","");text("pairInfo","");text("traceInfo","");text("anchors","");
}
function organName(id:number){if(sourceKind.startsWith("297"))return names291[id]??structureName(id);return sourceKind.startsWith("291")&&id<names291.length?names291[id]:sourceKind.startsWith("含气")&&id<=2?(id===1?"左侧含气区":"右侧含气区"):"标签 "+id;}
function showRegions(a:Uint8Array,source:string,selected=0){
 stopNet();resetPaths();if(source.startsWith("297"))findPaths(a);show("netActions",source.startsWith("297"));regions=a;sourceKind=source;visible.fill(1);visible[0]=0;
 const list=statsFor(a).sort((a,b)=>b.n-a.n);
 demand(list.length,"未找到分割结构");
 present=list.map(x=>x.id);region=present.includes(selected)?selected:present[0];
 planeMode="raw";material="neutral";previousViews.length=0;
 inp("organFilter").value="";show("noRegion",false);
 inp("organOpacity").value="15";text("washOut","15%");inp("contextLevel").value="22";text("contextOut","22%");
 show("presentation",true);const known=source.startsWith("297");
 show("tissueSets",known);disabled("showLungs",!present.some(i=>i>=10&&i<=14));
 disabled("showBone",!present.some(bone));disabled("showArtery",!present.some(artery));
 disabled("showSoft",!present.some(i=>!bone(i)));
 const rows=el("organRows");rows.replaceChildren();rows.scrollTop=0;
 const select=(id:number,only:boolean)=>{
  pickRegion(id,only);
  // Find an in-label voxel on the largest axial section rather than an empty centroid.
  const g=v!;let peak=0;
  for(let z=0;z<g.n[2];z++){
   let n=0,sx=0,sy=0;
   for(let y=0;y<g.n[1];y++)for(let x=0,i=offset(g,0,y,z);x<g.n[0];x++,i+=g.step[0])if(a[i]===id){n++;sx+=x;sy+=y;}
   if(n<=peak)continue;peak=n;let best=Infinity;
   for(let y=0;y<g.n[1];y++)for(let x=0,i=offset(g,0,y,z);x<g.n[0];x++,i+=g.step[0])if(a[i]===id){
    const ds=(x-sx/n)**2+(y-sy/n)**2;if(ds<best){best=ds;pos=[x,y,z];}
   }
  }
  rayKey="";request();
 };
 for(const {id,n} of list){
  const row=document.createElement("label"),check=document.createElement("input"),dot=document.createElement("i"),name=document.createElement("button"),vol=document.createElement("span"),only=document.createElement("button");
  row.dataset.id=String(id);row.dataset.current=id===region?"yes":"no";
  check.type="checkbox";check.checked=true;check.setAttribute("aria-label","显示"+organName(id));
  check.onchange=()=>{snapshotView();visible[id]=+check.checked;syncPresentation();};
  dot.style.background="rgb("+palette[id].join(",")+")";
  name.textContent=organName(id);name.title="定位并选中标签 "+id;name.onclick=()=>select(id,false);
  vol.textContent=fmt(n*v!.mm.reduce((u,v)=>u*v,1)/1000,1)+" mL";
  only.textContent="单看";only.onclick=()=>select(id,true);row.append(check,dot,name,vol,only);rows.append(row);
 }
 text("structureOrigin",list.length+" 项 · "+source);
 text("organNotice",source.startsWith("297")?"297 本机输出 · 请复核器官、骨骼与血管。":source.startsWith("291")?"TotalSegmentator 291 · 离线预测，需逐层核对。":source.startsWith("含气")?"本机阈值与连通域估计，非完整肺或肺叶。":"合入与编辑在本机进行。请确认标签含义。");
 show("structureActions",true);disabled("undoLabel",!previous);syncPresentation();
}
function updateVessel(){
 text("anchors",seeds.length?"路径点 · 从 1 开始\n"+seeds.map((p,i)=>(i+1)+"　"+p.map(n=>n+1).join(" / ")+"　"+pretty(v!.data[get(p)])+" HU").join("\n"):"尚未选择路径点");
 disabled("vAdd",seeds.length>=8||v?.unit!=="HU");disabled("vBack",!seeds.length);disabled("traceV",seeds.length<2);
 show("vResult",!!vessel);
 text("traceInfo",vessel?.label?structureName(vessel.label)+" · "+vessel.knots.length+" 节点 · 估计连续段。":vessel?"完成 "+vessel.knots.length+" 个节点 · "+vessel.lo+" 至 "+vessel.hi+" HU\n管段轮廓为近似内接区域，可能误入分支。":v?.unit==="HU"?"":"需使用已明确 HU 标度的增强 CT。");
 if(vessel){
  inp("vIndex").max=String(vessel.knots.length-1);text("pathLength","折线 "+fmt(vessel.length,1)+" mm");
 }
 press("showTube",!strip);press("showCPR",strip);rayKey="";request();
}
function initAdvanced(){
 clearSpots();resetPaths();updateExclude();disabled("noTable",v?.unit!=="HU"||v.tilted);
 const focusOK=!!FOCUS_MODEL&&v?.unit==="HU"&&!v.noAuto&&!v.nonTorso&&!v.tilted&&v.n[0]===512&&v.n[1]===512&&Math.abs(v.mm[0]-v.mm[1])<.0001&&v.mm[0]>=.4&&v.mm[0]<=1.2;
 disabled("spotRun",!focusOK);
 if(!focusOK)text("spotInfo","限 512 方阵、0.4–1.2 mm 等距像素的轴位胸部 HU CT。");
 stopNet();text("netReport",eligible(v!)?"本机处理，不上传原片。":"自动模型仅适用符合条件的轴位躯干 CT");
 show("pairedRegions",!!pairData&&!whichTime);
 sel("pairedLabel").replaceChildren(new Option("不叠加预测轮廓","0"));text("pairedHint","");
 if(pairData&&!whichTime){
  const counts=pairData.map(p=>new Map(statsFor(p.organ).map(r=>[r.id,r.n*p.g.mm.reduce((u,s)=>u*s,1)/1000])));
  for(const [i,name] of names291.entries())if(i&&counts[0].has(i)&&counts[1].has(i))sel("pairedLabel").add(new Option("两次轮廓 · "+name,String(i)));
  sel("pairedLabel").onchange=()=>{
   const id=+sel("pairedLabel").value;
   text("pairedHint",id?"前次金 / 后次紫 · 原始预测\n各自扫描内 "+counts.map(c=>fmt(c.get(id)!,1)).join(" / ")+" mL\n受覆盖与模型误差影响，未计入手工修订。":"");request();
  };
 }
 show("followImport",!pairData&&!v?.demo);show("switchScan",!!pairData);show("fusionControls",fusion());
 text("pairInfo","请先打开前次检查，再选择同一人的后次完整 DICOM 单序列或同类型 NIfTI。匹配后请人工核对。");
 text("switchScan",whichTime?"返回前次与融合":"查看后次原生分割");
 show("vesselDemo",!!pairData&&!whichTime);show("resetOrganMap",!!pairData);show("structureActions",false);
 text("structureOrigin","");text("organNotice","导入对应原片的多标签 NIfTI，或从建模层分次合入。双肺含气区限轴位胸部 CT。");
 disabled("autoAir",v!.unit!=="HU");disabled("undoLabel",true);sel("vesselOverlay").value="raw";show("presentation",false);
 inp("mergeId").value="1";inp("vLo").value="200";inp("vHi").value="510";inp("mix").value="50";sel("fusionAxis").selectedIndex=0;sel("fusionMode").value="color";updateVessel();
}
function openAdvanced(tab:string){
 if(!["follow","organs","vessel"].includes(tab))return;
 comparison=solo=false;inp("visibleDraft").checked=false;sel("fourth").value="ray";sel("slabMode").value="single";
 if(tab==="follow"&&match&&!whichTime)axis=sel("fusionAxis").selectedIndex;
 show("fusionControls",fusion());layout();
}
function resetLocal(){
 if(match)match.field=undefined;
 disabled("unwarp",true);disabled("fitLocal",!match||v?.unit!=="HU"||match.other.unit!=="HU"||v.tilted||match.other.tilted);
 text("localStats","局部形变仅供目视对照，可能掩盖真实变化。请同时看原片。");
 request();
}
function adjusted(){
 if(!v||!match)return;
 const x=Array.from(el("tweaks").querySelectorAll("input"),a=>a.valueAsNumber);
 if(x.some((v,i)=>!isFinite(v)||Math.abs(v)>(i<3?90:25))){
  const old=[...match.motion.shift,...match.motion.angle];
  el("tweaks").querySelectorAll("input").forEach((e,i)=>e.value=fmt(old[i],3));
  return notify("位移限 ±90 mm，角度限 ±25°，已恢复上次有效值");
 }
 resetLocal();
 match.motion={shift:x.slice(0,3),angle:x.slice(3)};
 match.map=mapping(v,match.other,match.motion);
 const f=match.fit,isManual=x.some((u,i)=>Math.abs(u-f.best[i<3?"shift":"angle"][i%3])>1e-4);
 text("matchStats",(isManual?"手动调整中 · 以下为自动值":"自动配准 · 请复核")+"\n采样相关 "+fmt(f.before.corr,3)+" → "+fmt(f.after.corr,3)+"\n自动有效覆盖 "+fmt(f.after.cov*100,1)+"%");
 request();
}
function autoMotion(){
 const m=match!.fit.best;
 el("tweaks").querySelectorAll("input").forEach((box,i)=>box.value=fmt([...m.shift,...m.angle][i],3));adjusted();
}
function acceptMatch(other:Volume,fit:Match["fit"]){
 match={other,fit,initial:mapping(v!,other,zero()),map:mapping(v!,other,fit.best),motion:fit.best};
 autoMotion();panel("follow");openAdvanced("follow");
 if(!pairData)text("pairInfo","前次 "+v!.n.join("×")+"\n后次 "+other.n.join("×")+" · 后次重采样到前次");
}
function openAdvancedUI(task:RunTask,series:()=>Series){
 click("noTable",()=>void task("检查与身体分离的床板",async()=>{
  const next=tableMask(v!);demand(next.some(Boolean),"未识别到分离床板，原有显示不变");
  lastExclude=excluded;if(excluded)for(let i=0;i<next.length;i++)next[i]|=excluded[i];
  excluded=next;canUndoHide=true;updateExclude();
 }));
 click("excludeBall",()=>{
  const radius=inp("ballSize").valueAsNumber;
  if(!(radius>=1&&radius<=50))return notify("隐藏半径限 1–50 mm");
  lastExclude=excluded;excluded=excluded?.slice()??new Uint8Array(v!.data.length);
  ball(v!,pos,radius,excluded);canUndoHide=true;updateExclude();
 });
 click("undoExclude",()=>{excluded=lastExclude;lastExclude=undefined;canUndoHide=false;updateExclude();});
 click("clearExclude",()=>{lastExclude=excluded=undefined;canUndoHide=false;updateExclude();});
 click("openTree",selectPath);click("showSelectedPath",selectPath);sel("branch").onchange=selectPath;
 click("wholeTree",()=>{panel("organs");openAdvanced("organs");onlySet(artery);});
 click("spotRun",focusPlane);click("spotHide",()=>{clearSpots();request();});
 click("spotSave",()=>{
  const list=reviewSpots.filter(t=>t.state>=2);if(!list.length)return notify("请先人工选出要咨询的位置。未复核候选不会进入清单。");
  const lines=list.map(({p,state})=>flags[state]+"　轴位第 "+(p[2]+1)+" 层　列 "+(p[0]+1)+"　行 "+(p[1]+1)+"　LPS mm "+world(v!,p).map(x=>fmt(x,1)).join(", "));
  save(new Blob([["影像沟通清单 · 仅供讨论，非诊断报告","以下为使用者自行选中的位置，未经医生确认。标记顺序不表示严重度，未列出的位置仍可能有病变。请结合完整原片与正式报告咨询医生。","本页显示坐标从 1 开始，层序从足至头。原片尺寸 "+v!.n.join("×"),...lines].join("\n")],{type:"text/plain;charset=utf-8"}),"questions.txt");
 });
 click("netCancel",()=>{stopNet();text("netReport","推理已取消，原有图层不变。");});
 click("netQuick",()=>runNet(false));click("netFine",()=>runNet(true));
 click("showSoft",()=>onlySet(id=>!bone(id)));click("showArtery",()=>onlySet(artery));
 for(const [j,caption] of ["L mm","P mm","S mm","绕 L °","绕 P °","绕 S °"].entries()){
  const label=document.createElement("label"),box=document.createElement("input");label.textContent=caption;
  box.type="number";box.step=j<3?"0.5":"0.25";box.min=j<3?"-90":"-25";box.max=j<3?"90":"25";box.onchange=adjusted;
  label.append(box);el("tweaks").append(label);
 }
 click("switchScan",()=>{
  if(!pairData||!match||!canLeave())return;
  const saved=pairData,fit=match.fit,next=1-whichTime;closeStation();
  pairData=saved;whichTime=next;enter(saved[next].g);showRegions(saved[next].organ,"291 预测");
  acceptMatch(saved[1].g,fit);
  if(next){panel("organs");openAdvanced("organs");}
 });
 click("followImport",()=>{
  if(!confirm("请确认同一人的前后两次检查、同模态、相近协议和范围，已去标识且无烧录信息。使用 DICOM 时请选择后次单个序列的全部文件。"))return;
  inp("followFiles").value="";inp("followFiles").click();
 });
 inp("followFiles").onchange=()=>{
  const files=Array.from(inp("followFiles").files??[]);if(!v||!files.length)return;
  const a=v;void task("核验后次检查…",async update=>{
   let b:Volume;
   if(home==="case"){
    demand(files.length<=4096,"请只选择一个完整序列");const list=[];
    for(const file of files){update("后次检查 · 正在核验 "+(list.length+1));list.push(...await inspectFrames(file));}
    const ss=group(list).flat();demand(ss.length===1,"请选择一个后次检查的完整单序列");
    verifySubject(series(),ss[0]);b=await stack(ss[0],i=>update("后次体积 "+(i+1)));
   }else{
    demand(files.length===1&&a.unit==="强度","请导入同类型的单个 NIfTI 文件");
    b=await nifti(files[0]);
   }
   update("检查配准范围");const fit=await register(a,b,update);update("重排显示");acceptMatch(b,fit);
  });
 };
 sel("fusionAxis").onchange=()=>{axis=sel("fusionAxis").selectedIndex;solo=false;layout();};
 sel("fusionMode").onchange=inp("mix").oninput=request;
 click("fitLocal",()=>{
  if(!match||!v)return;
  const a=v,b=match,mat=b.map;
  void task("检查形变网格",async update=>{
   const f=await elastic(a,b.other,mat,update);update("检查形变残差");
   if(v!==a||match!==b||b.map!==mat)return;
   b.field=f;disabled("unwarp",false);
   text("localStats","已应用局部形变 · 最大 "+fmt(f.max,1)+" mm\n采样截断绝对差 "+fmt(f.before,1)+" → "+fmt(f.after,1)+" HU\n仅用于对照。可能掩盖病灶变化。");request();
  });
 });
 click("unwarp",resetLocal);
 click("restoreRigid",autoMotion);click("exportRigid",()=>{if(match)save(new Blob([JSON.stringify({...reportTransform(v!,match.other,match.motion),localFixed:match.field?fieldReport(match.field):undefined},null,2)]),"fixed-to-moving.json");});
 click("fusionLung",()=>{width=1500;center=-550;syncWindow();request();});click("fusionSoft",()=>{width=460;center=85;syncWindow();request();});
 setupPresentation();
 const confirmReplace=()=>!regionDirty||confirm("多标签修改尚未单独保存，确定替换？");
 const use=(a:Uint8Array,kind:string)=>{previous=undefined;regionDirty=false;showRegions(a,kind);};
 click("resetOrganMap",()=>{if(pairData&&confirmReplace())use(pairData[whichTime].organ,"291 预测");});
 click("loadOrgans",()=>{
  if(!confirmReplace()||!confirm("已确认同一病例、同次检查、已去标识且已对齐的 1–255 多标签 NIfTI？"))return;
  inp("organFile").value="";inp("organFile").click();
 });
 inp("organFile").onchange=()=>{
  const f=inp("organFile").files?.[0];if(!f||!v)return;
  const a=v;void task("检查多标签空间网格",async update=>{
   const b=await nifti(f);update("核验多标签");const lab=aligned(a,b,true);demand(lab instanceof Uint8Array&&lab.some(Boolean),"未发现非空标签");use(lab,"外部标签");
  });
 };
 click("autoAir",()=>{
  if(!confirmReplace()||!confirm("请确认是完整轴位胸部 CT。根据阈值与连通性初分左右含气区，替换当前多标签显示。"))return;
  void task("在本机提取左右含气区",async()=>use(lungAir(v!),"含气估算"));
 });
 const selectedMask=()=>{const b=new Uint8Array(regions!.length);for(let j=0;j<b.length;j++)b[j]=+(regions![j]===region);return b;};
 const send=(a:Uint8Array,why:string)=>{
  if(count&&!confirm("这将替换当前二值建模层，确定继续？"))return;
  changeBulk(a,why);panel("model");layout();
 };
 click("toEdit",()=>send(selectedMask(),"修订结构 "+region));
 click("mergeLabel",()=>{
  if(!draft||!count)return notify("请先在建模中创建修订层");
  const id=inp("mergeId").valueAsNumber;
  if(regions?.includes(id)&&!confirm("覆盖此标签，保留其他标签？"))return;
  void task("合入多结构模型…",async()=>{
   const {out,conflict}=replaceLabel(regions??new Uint8Array(v!.data.length),draft!,id);
   previous=regions;priorKind=sourceKind;regionDirty=true;
   showRegions(out,(sourceKind.split(" ")[0]||"本机")+" 修订",id);notify("已写入标签 "+id+"，保留其他标签的 "+conflict+" 个交叠体素");
  });
 });
 click("undoLabel",()=>{if(previous){const old=previous;previous=undefined;showRegions(old,priorKind);regionDirty=true;}});
 click("allLabels",()=>{if(regions)void task("导出所有标签",async()=>save(new Blob([labelFile(v!,regions!,true)]),"all-labels.nii"));});
 click("modelSet",()=>void task("准备分件模型…",async update=>{
  const a=regions!,g=v!,ids=statsFor(a).filter(m=>visible[m.id]);
  demand(ids.length,"请先勾选结构");
  const entries:Record<string,Uint8Array>={},manifest=[];
  let total=0;
  for(const [k,{id,n}] of ids.entries()){
   update("生成模型 "+(k+1)+" / "+ids.length+" · "+organName(id));
   await new Promise(r=>setTimeout(r,12));update("导出结构 "+id);
   const layer=new Uint8Array(a.length);
   for(let j=0;j<a.length;j++)layer[j]=+(a[j]===id);
   const stl=binarySTL(g,layer);total+=stl.length;
   demand(total<=240e6,"合计超过 240 MB，请分批勾选");
   const file="part-"+id+".stl";entries[file]=stl;
   manifest.push({file,id,name:organName(id),rgb:palette[id],voxels:n,triangles:(stl.length-84)/50});
  }
  entries["manifest.json"]=new TextEncoder().encode(JSON.stringify({space:"LPS mm, native lattice. Keep shared origin. Research only.",sourceKind,n:g.n,spacing:g.mm,origin:g.origin,direction:g.dir,parts:manifest},null,2));
  save(new Blob([Uint8Array.from(zipSync(entries,{level:1}))]),"structures-LPS-mm.zip");
 }));
 click("smoothOrgan",()=>void task("导出选中项平滑示意…",async()=>save(new Blob([refinedSTL(v!,selectedMask())]),"structure-"+region+"-smooth-LPS-mm.stl")));
 click("smoothTube",()=>{if(vessel)void task("导出管段平滑示意…",async()=>save(new Blob([refinedSTL(v!,vessel!.mask)]),"tube-smooth-LPS-mm.stl"));});
 click("smoothDraft",()=>{if(draft&&count)void task("导出修订层平滑示意…",async()=>save(new Blob([refinedSTL(v!,draft!)]),"revision-smooth-LPS-mm.stl"));});
 click("stlOrgan",()=>void task("生成选中结构 STL…",async()=>save(new Blob([binarySTL(v!,selectedMask())]),"structure-"+region+".stl")));
 const run=()=>void task("在强度约束内搜索路径…",async()=>{
  const next=trace(v!,seeds,inp("vLo").valueAsNumber,inp("vHi").valueAsNumber);
  vessel=next;strip=false;const k=next.knots.length>>1;pos=next.knots[k].p.slice();
  width=720;center=210;syncWindow();zoom3=1.2;updateVessel();inp("vIndex").value=String(k);
 });
 const invalidate=()=>{vessel=undefined;strip=false;updateVessel();};
 for(const id of ["vLo","vHi"])inp(id).oninput=invalidate;
 click("vAdd",()=>{seeds.push(pos.slice());invalidate();});click("vBack",()=>{seeds.pop();invalidate();});
 click("clearV",()=>{seeds=[];invalidate();});click("traceV",run);
 click("vesselDemo",()=>{
  if(!pairData||whichTime)return;
  seeds=demoEnds.map(p=>p.slice());inp("vLo").value="200";inp("vHi").value="510";invalidate();run();
 });
 inp("vIndex").oninput=()=>{if(vessel){pos=vessel.knots[+inp("vIndex").value].p.slice();request();}};
 click("showTube",()=>{strip=false;updateVessel();});click("showCPR",()=>{strip=true;updateVessel();});
 click("editTube",()=>{if(vessel)send(vessel.mask.slice(),"导入追踪管段");});
 click("vCsv",()=>{if(vessel)save(new Blob([csvPath(v!,vessel)]),"path-LPS.csv");});
 click("vSTL",()=>{if(vessel)void task("生成管段 STL…",async()=>save(new Blob([binarySTL(v!,vessel!.mask)]),"inner-tube.stl"));});
}
function fusionPixel(pixels:Uint8ClampedArray,q:number,x:number,y:number,orig:number,moving:number,mode:string,mix:number,fraction:number){
 if(!isFinite(moving)){
  const l=(x+y)%13<3?44:13;pixels[q]=l;pixels[q+1]=l+4;pixels[q+2]=l+9;return;
 }
 const a=tone(orig),b=tone(moving);
 if(mode==="color"){
  pixels[q]=b*Math.min(1,mix*2);pixels[q+1]=pixels[q+2]=a*Math.min(1,(1-mix)*2);
 }else if(mode==="delta"){
  const diff=(moving-orig)*3/width,alpha=Math.min(1,Math.abs(diff)*mix*2);
  const rgb=diff>=0?[253,144,47]:[55,174,245];
  for(let i=0;i<3;i++)pixels[q+i]=rgb[i]*alpha+a*.42*(1-alpha);
 }else{
  const lum=mode==="moving"?b:mode==="checker"?((x>>5)+(y>>5))%2?b:a:mode==="wipe"?fraction<mix?b:a:a*(1-mix)+b*mix;
  pixels[q]=pixels[q+1]=pixels[q+2]=lum;
 }
}
function renderSpecial(o:View){
 if(!v)return false;
 if(vesselOn()&&strip){
  o.title.textContent="CPR   /   管段双向展开";o.info.textContent="点选反查";
  locate=vesselCPR(o.canvas,v,vessel!,tone);hits=undefined;rayKey="";return true;
 }
 if(!organOn()&&!vesselOn())return false;
 const focus=material==="reveal"&&organOn();
 const isPath=vesselOn();
 o.title.textContent=isPath?"3D   /   管段估计":focus?"3D   /   透视 · "+organName(region):material==="colors"?"3D   /   分类色":"3D   /   素色表面";if(excluded)o.title.textContent+=" · 有隐藏";
 o.info.textContent=isPath?vessel?.label?"分割连续段":"内接区域":focus?"遮挡已改变":present.some(i=>visible[i])?"按勾选显示":"全部已隐藏";
 if(rect||+inp("clip").value)o.title.textContent+=" · 裁剪";
 const key=["multi",inp("clip").value,isPath,material,region,inp("contextLevel").value,yaw,pitch,zoom3,rayFast,o.canvas.clientWidth].join("/");
 locate=undefined;
 if(key!==rayKey){
  const map=focus?neutral.map((rgb,i)=>i===region?accent:rgb):material==="colors"?palette:neutral;
  const reveal=focus?{id:region,opacity:inp("contextLevel").valueAsNumber/100}:undefined;
  hits=renderRay(o.canvas,v,yaw,pitch,"seg",0,zoom3,rayFast,isPath?vessel!.mask:regions,0,+inp("clip").value,cutBounds(),1,isPath?neutral:map,isPath?new Uint8Array([0,1]):visible,excluded,reveal,studio);
  rayKey=key;
 }
 renderNote(o);return true;
}
function drawVessel(o:View,pt:(p:Point)=>Point,ctx:CanvasRenderingContext2D){
 if(hold||!inTab("vessel"))return;
 const k=axes[o.axis][2],z=pos[k];
 if(vessel&&sel("vesselOverlay").value==="raw")return;
 ctx.save();ctx.fillStyle="#ffe16e";
 for(const item of sel("vesselOverlay").value==="raw"?[]:vessel?.knots??[]){
  if(item.p[k]!==z)continue;
  const [x,y]=pt(inPlane(o.axis,item.p));ctx.beginPath();ctx.arc(x,y,2.5,0,2*Math.PI);ctx.fill();
 }
 seeds.forEach((p,i)=>{
  if(p[k]!==z)return;
  const [x,y]=pt(inPlane(o.axis,p));ctx.strokeStyle="#fcd84e";ctx.beginPath();ctx.arc(x,y,6,0,2*Math.PI);ctx.stroke();ctx.fillText(String(i+1),x+9,y-6);
 });
 ctx.restore();
}
function panel(tab:string){
 const leave=["follow","organs","vessel"].some(inTab)&&!["follow","organs","vessel"].includes(tab);
 const inReformat=tab==="reformat";show("reformatPanel",inReformat);press("reformatOpen",inReformat);
 if(!inReformat){if(v)request();sel("slabMode").value="single";sel("fourth").value="ray";rayKey="";}
 for(const b of document.querySelectorAll<HTMLButtonElement>("[data-tab]")){
  const active=b.dataset.tab===tab;
  b.setAttribute("aria-pressed",String(active));show(b.dataset.tab+"Panel",active);
 }
 el("console").scrollTop=0;
 if(leave&&v&&views.length)layout();
}
function commit(next:Mark[],idx:number,reason:string){
 if(next.length>1000){notify("本次最多 1000 条标注");return;}
 undo.push(marks);if(undo.length>80)undo.shift();redo=[];marks=next;selected=idx;changed(reason);records();request();
}
function add(m:Mark){
 normalise(m);m.label=measure(m,true);
 commit([...marks,m],marks.length,"新增"+kinds[m.kind]);panel("annot");
}
function history(back:boolean){
 const from=back?undo:redo,prev=from.pop();if(!prev)return;
 (back?redo:undo).push(marks);marks=prev;selected=marks.length-1;changed(back?"撤销标注":"重做标注");records();request();
}
function clearEditing(){
 clearInterval(clock);reading=new Reading();show("clockBar",false);
 selected=-1;undo=[];redo=[];dirty=false;pending=undefined;
 count=0;draft=undefined;paintUndo=[];paintRedo=[];brushAt=undefined;changes=[];
 inp("visibleDraft").checked=false;inp("visibleMarks").checked=true;
 inp("segFile").value="";sel("segList").replaceChildren();show("segList",false);show("fetchSeg",false);
 for(const id of ["markName","report","reviewFile"])inp(id).value="";
 for(const id of ["contourA","contourB"])el(id).replaceChildren();
 el("seedSelect").replaceChildren();text("meshInfo","");text("readingStats","");
}
function initEditing(){
 panel("display");show("clockBar",true);reading=new Reading();reading.set("running","打开体数据");
 clock=window.setInterval(timeBar,250);timeBar();
 show("segTools",home==="case");show("netSeg",portal());disabled("sendSource",home!=="case"||!portal());seedList();meshInfo();
}
function seedList(){
 const choices=[new Option("空白建模层","blank")];
 if(v?.demo){
  for(const [id,name] of [[1,"左肺"],[2,"右肺"],[4,"食管"]] as const){
   choices.push(new Option("模型 291 · "+name,"pred-"+id),new Option("人工 · "+name,"ref-"+id));
   if(id!==4)choices.push(new Option("分侧法 · "+name,"alt-"+id));
  }
 }else for(const [key,arr] of [["pred",predMask],["ref",manualMask]] as const)if(arr){
  const ids=new Uint8Array(256);for(const x of arr)ids[x]=1;
  ids.forEach((yes,i)=>{if(yes&&i)choices.push(new Option((key==="ref"?"人工":"分割")+" · 标签 "+i,key+"-"+i));});
 }
 sel("seedSelect").replaceChildren(...choices);if(choices.length>1)sel("seedSelect").selectedIndex=1;
}
function meshInfo(){
 if(draft)clearShell();
 const unit=v!.mm.reduce((a,b)=>a*b,1);
 text("diameter",inp("brushSize").value+" mm");text("meshInfo","修订层　"+count.toLocaleString()+" 体素\n"+fmt(count*unit,2)+" mm³ · "+fmt(count*unit/1000,3)+" mL");
 for(const id of ["saveSTL","smoothDraft","saveLabel","goDraft","saveSeg","sendSeg"])disabled(id,!count);
 disabled("undoPaint",!paintUndo.length&&!(layerToggle&&prevLayer));disabled("redoPaint",!paintRedo.length&&!(!layerToggle&&prevLayer));
 text("undoPaint",!paintUndo.length&&prevLayer&&layerToggle?"撤销区域":"撤销笔画");
 text("redoPaint",prevLayer&&!layerToggle?"重做区域":"重做笔画");
 show("histPlot",false);text("histOut","");
 disabled("visibleDraft",!draft);
 rayKey="";request();
}
function setDraft(layer?:Uint8Array){
 prevLayer=undefined;layerToggle=false;draft=layer;changes=[];paintUndo=[];paintRedo=[];count=layer?.reduce((n,x)=>n+x,0)??0;
 inp("visibleDraft").checked=!!layer;meshInfo();
}
function mprDraft(){
 if(comparison||solo){solo=comparison=false;layout();}
 if(!draft)setDraft(new Uint8Array(v!.data.length));
 inp("visibleDraft").checked=true;meshInfo();
}
function paintAt(h:number){
 if(draft![h]!==paintValue){
  changes.push(h);draft![h]=paintValue;count+=paintValue?1:-1;
 }
}
function finishBrush(cancel=false){
 brushAt=undefined;
 if(!changes.length)return;
 if(cancel){for(const h of changes){draft![h]^=1;count+=draft![h]?1:-1;}}
 else{
  if(!layerToggle)prevLayer=undefined;
  paintUndo.push(Int32Array.from(changes));paintRedo=[];
  while(paintUndo.length>1&&(paintUndo.length>50||paintUndo.reduce((s,b)=>s+b.length,0)>8000000)){paintUndo.shift();prevLayer=undefined;}
  changed(paintValue?"填入修订层":"擦除修订层");
 }
 changes=[];meshInfo();
}
function paintHistory(back:boolean){
 if(prevLayer&&((back&&layerToggle&&!paintUndo.length)||(!back&&!layerToggle))){toggleBulk();return;}
 const buf=(back?paintUndo:paintRedo).pop();if(!draft||!buf)return;
 for(const h of buf){draft[h]^=1;count+=draft[h]?1:-1;}
 (back?paintRedo:paintUndo).push(buf);changed(back?"撤销修订":"重做修订");meshInfo();
}
function moveTo(m:Mark){
 stop();pending=undefined;pos=points(m.axis,Math.round((m.a[0]+m.b[0])/2),Math.round((m.a[1]+m.b[1])/2),m.z);
 axis=m.axis;solo=false;pan=[0,0];zoom=1;inp("mag").value="100";layout();
}
function newMark(kind:Kind,a:number,z:number,p:Point):Mark{
 return {kind,axis:a,z,a:p,b:p,path:[],name:"",label:""};
}
function drawMarks(o:View,ctx:CanvasRenderingContext2D,z:number,pt:(p:Point)=>Point){
 if(hold||!inp("visibleMarks").checked)return;
 const cw=o.canvas.clientWidth,ch=o.canvas.clientHeight,labels:number[][]=[];
 for(const [index,m] of [...marks,...(sketch?[sketch]:pending?[pending]:[])].entries()){
  if(m.axis!==o.axis||m.z!==z||sketch&&stroke?.mode==="edit"&&index===selected)continue;
  const [x,y]=pt(m.a),[bx,by]=pt(m.b);
  const highlight=index===selected||index>=marks.length;
  ctx.strokeStyle=ctx.fillStyle=highlight?"#ffdc83":"#b8d6ff";ctx.lineWidth=1.7;
  const line=(p:Point)=>ctx.lineTo(...pt(p));
  ctx.beginPath();
  if(m.kind==="roi")ctx.rect(x-o.dx/2,y-o.dy/2,bx-x+o.dx,by-y+o.dy);
  else if(m.kind==="oval")ctx.ellipse((x+bx)/2,(y+by)/2,(Math.abs(bx-x)+o.dx)/2,(Math.abs(by-y)+o.dy)/2,0,0,Math.PI*2);
  else if(m.kind==="free"){ctx.moveTo(...pt(m.path[0]));m.path.forEach(line);ctx.closePath();}
  else if(m.kind==="text"||m.kind==="key"){ctx.arc(x,y,5,0,Math.PI*2);ctx.moveTo(x-8,y);ctx.lineTo(x+8,y);ctx.moveTo(x,y-8);ctx.lineTo(x,y+8);}
  else{
   ctx.moveTo(x,y);if(m.kind==="angle"&&m.path[0])line(m.path[0]);ctx.lineTo(bx,by);
   if(m.kind==="arrow"){
    const rad=Math.atan2(by-y,bx-x);for(const k of [-.48,.48]){ctx.moveTo(bx,by);ctx.lineTo(bx-12*Math.cos(rad+k),by-12*Math.sin(rad+k));}
   }
  }
  ctx.stroke();
  if(highlight&&mode==="edit"){
   for(const p of [m.a,m.b,...(m.kind==="angle"?m.path:[])]){const [u,t]=pt(p);ctx.fillRect(u-3,t-3,6,6);}
  }
  const value=(m.label||measure(m,false)).split("  μ")[0];
  const tag=(index<marks.length?"#"+(index+1)+" ":"")+(m.name?m.name+(drawn(m)||m.kind==="ruler"||m.kind==="angle"?" · "+value:""):value);
  const tw=Math.min(cw-14,ctx.measureText(tag).width+8),tx=clip(x,5,cw-tw-5);
  let ty=clip(y-12,16,ch-12);
  for(let j=0;j<12&&labels.some(([l,r,t])=>tx+tw>l&&tx<r&&Math.abs(ty-t)<18);j++)
   ty=clip(y+(j%2===0?-1:1)*(Math.floor(j/2)+1)*19-12,16,ch-12);
  labels.push([tx,tx+tw,ty]);
  ctx.save();ctx.fillStyle="#041018cc";ctx.fillRect(tx,ty-12,tw,17);ctx.restore();ctx.fillText(tag,tx+4,ty,tw-8);
 }
}

function selectClass(){
 if(!v||!manualMask||!predMask)return;
 const id=+sel("classId").value;
 const layer=new Uint8Array(predMask.length);
 for(let i=0;i<layer.length;i++)layer[i]=+(predMask[i]===id)+8*+(manualMask[i]===id);
 mask=layer;bit=1;
 const r=custom=worstSlice(v,layer,1),unit=v.mm[0]*v.mm[1]*v.mm[2]/1000;
 text("customScore","Dice "+fmt(r.dice,4)+"　预测 "+fmt(unit*r.pr,1)+" mL · 人工 "+fmt(unit*r.ref,1)+" mL");
 text("customJump",r.best?"差异最多 · 第 "+(r.pos[2]+1)+" 层 ↗":"两份标注一致");
 text("tagSource","标签 "+id+" · 同网格");
 overlays();comparison=true;solo=false;layout();
}
function setManual(b?:Uint8Array){
 manualMask=b;custom=undefined;mask=predMask;seedList();
 show("customGroup",!!b);show("addManual",!!predMask&&!b);
 show("loadRow",!b);
 if(!b){text("tagSource",output?"外部处理图":"外部标签");return;}
 const seen=new Uint8Array(256);
 for(let i=0;i<b.length;i++){seen[b[i]]=1;seen[predMask![i]]=1;}
 const values=Array.from(seen.keys()).filter(i=>i>0&&seen[i]);
 sel("classId").replaceChildren(...values.map(id=>new Option("比较标签 "+id,String(id))));
 selectClass();
}
function comparingLabels(){return !!(v?.demo||custom);}

const stats=new Map<number,ReturnType<typeof worstSlice>>();
const get=(p:number[])=>offset(v!,p[0],p[1],p[2]);
const zaxis=()=>axes[axis][2];
const points=(a:number,x:number,y:number,z:number)=>point3(v!,a,x,y,z);
const inPlane=(a:number,p=pos):Point=>[p[axes[a][0]],a===0?p[1]:v!.n[2]-1-p[2]];
const pretty=(n:number)=>fmt(n,3);
const tone=(x:number)=>Number.isFinite(x)?grey(x,width,center,v!.voi,v!.inverse):0;
const scale=(k:number)=>v!.mm[k];
function gaussian(i:number){
 const g=v!,s=g.step;
 // Smoothing stays in each original acquisition plane, independent of current MPR view.
 const cols=g.n[Math.abs(s[0])===1?0:Math.abs(s[1])===1?1:2],rows=g.n[Math.abs(s[0])===cols?0:Math.abs(s[1])===cols?1:2];
 const x=i%cols,y=Math.floor(i/cols)%rows;
 let sum=0,weights=0;
 for(let b=Math.max(-1,-y);b<=1&&y+b<rows;b++)for(let a=Math.max(-1,-x);a<=1&&x+a<cols;a++){
  const x=g.data[i+a+b*cols];if(!isFinite(x))continue;
  const w=(b?1:2)*(a?1:2);sum+=x*w;weights+=w;
 }
 return weights?sum/weights:NaN;
}
function value(i:number){return output?output[i]:gaussian(i);}
function stop(){clearInterval(interval);interval=0;text("cine","▶ 播放");press("cine",false);}
export function closeStation(){
 generation++;stop();clearAdvanced();clearEditing();clearReformat();clearTimeout(timer);cancelAnimationFrame(frame);frame=0;
 manualMask=predMask=custom=undefined;stroke=sketch=mask=output=v=undefined;marks=[];stats.clear();views=[];board.replaceChildren();
 for(const id of ["station","wait"])show(id,false);
 for(const id of ["nii","analysis"])inp(id).value="";
 for(const id of ["record","scores","coords","sample","importNote","colors"])text(id,"");
}
export function suspendStation(){if(v){stop();pause("进入影像清单");modeTo("point");}}
export function inStation(){return !!v||!el("wait").hidden;}
function modeTo(next:string){
 finishBrush(true);mode=next;pending=sketch=stroke=undefined;
 if(next==="brush"||next==="erase"){stop();panel("model");mprDraft();}
 if(Object.hasOwn(kinds,next)||next==="edit"){
  panel("annot");inp("visibleMarks").checked=true;
  const help:Record<string,string>={angle:"依次单击端点、顶点、端点",text:"点选位置，在下方输入说明并回车",edit:"先在列表选中。拖端点改形，拖别处平移。",free:"按住勾画，松开自动闭合。",arrow:"从说明位置拖向目标部位"};
  text("guideMark",help[next]||"在任一切面拖动，松开后保存。");
 }else text("guideMark","选择工具后在图上操作。点击记录回到原层。");
 request();
 for(const b of document.querySelectorAll<HTMLButtonElement>("[data-mode]"))b.setAttribute("aria-pressed",String(next===b.dataset.mode));
}
function request(){if(!frame)frame=requestAnimationFrame(()=>{frame=0;if(v)paint();});}
function fast(){rayFast=true;clearTimeout(timer);timer=window.setTimeout(()=>{rayFast=false;request();},140);request();}
function resetPosition(){
 if(!v)return;
 studio.pan=[0,0];studio.pivot=undefined;cut3=undefined;cuts.length=0;rayKey="";
 zoom=zoom3=1;pan=[0,0];yaw=.28;pitch=.1;hold=false;cross=true;
 width=v.w;center=v.c;pos=v.n.map(n=>n>>1);
 inp("mag").value="100";inp("clip").value="0";inp("alpha").value="52";
 press("toggleX",true);modeTo("point");syncWindow();request();
}
function syncWindow(){
 inp("ww").value=fmt(width,5);inp("wc").value=fmt(center,5);
}
function overlays(){
 const list:[string,string][]=[["raw","原片"]];
 if(comparingLabels())list.push(["pred","模型轮廓"],["ref","人工轮廓"],["both","模型与人工叠加"],["err","多画 / 漏画"]);
 else{
  if(mask)list.push(["mask","分割标签叠加"]);
  list.push(["result",output?"导入处理图":"高斯平滑 · 非 AI"],["diff","有符号差异 × 5"]);
 }
 sel("overlay").replaceChildren(...list.map(([key,n])=>new Option(n,key)));
 sel("overlay").value=output&&!mask?"result":"raw";
 (sel("surface").options[2]).disabled=!mask;
}
function changeMode(){return !!v?.demo&&bit!==4&&sel("algorithm").value==="change";}
function score(){
 if(!v?.demo||!mask)return;
 sel("algorithm").disabled=bit===4;
 if(bit===4)sel("algorithm").value="291";
 const split=sel("algorithm").value==="split";
 const method=split?"分侧法":"模型";
 mask=split?v.alt!:v.labels!;
 if(!stats.has(bit))stats.set(bit,worstSlice(v,v.labels!,bit));
 if(bit!==4&&!stats.has(bit+8))stats.set(bit+8,worstSlice(v,v.alt!,bit));
 const r=stats.get(split?bit+8:bit)!,unit=v.mm[0]*v.mm[1]*v.mm[2]/1000;
 text("tagSource",changeMode()?"同例对比 · 开发集":split?"分侧法 · 回放":"291 · 回放");
 el("scores").innerHTML=changeMode()?
   "全体积 Dice　模型 → 分侧法<br><b>"+r.dice.toFixed(3)+" → "+stats.get(bit+8)!.dice.toFixed(3)+"</b><br>仅限本例 · 未做独立验证":
   "全体积 Dice &nbsp;<b>"+r.dice.toFixed(3)+"</b><br>"+method+" "+fmt(unit*r.pr,1)+" · 人工 "+fmt(unit*r.ref,1)+" mL";
 text("jump",(changeMode()?"模型差异最多 · 第 ":"差异最多 · 轴位第 ")+(r.pos[2]+1)+" 层 ↗");
}
function enter(g:Volume){
 v=g;mask=g.labels;show("customGroup",false);show("addManual",false);comparison=false;axis=0;solo=false;active=0;rayKey="";rayFast=false;bit=1;
 sel("organ").value="1";sel("algorithm").value="291";inp("single").checked=false;show("case",false);show("welcome",false);show("station",true);show("clear",true);
 show("back2d",home==="case");show("organGroup",!!g.demo);show("loadRow",!g.demo);
 text("sourceTitle",g.title);text("dimensions",g.n.join(" × ")+"　体素");
 text("scaleInfo",g.mm.map(pretty).join(" × ")+" mm");
 text("oblique",g.tilted?"斜位采集 · 沿原网格正交重排":"");
 text("unit",g.unit);text("tagSource",g.demo?"291 · 既有结果":"相同空间网格");
 for(const b of document.querySelectorAll<HTMLButtonElement>("[data-preset]"))b.hidden=g.unit!=="HU";
 const slider=inp("threshold"),ct=g.unit==="HU";
 slider.min=String(ct?-950:g.c-g.w/2);slider.max=String(ct?1500:g.c+g.w/2);
 slider.step=String(ct?5:g.w/400);slider.value=String(ct?300:g.c);
 sel("surface").value=g.demo?"seg":ct?"vr":"mip";
 overlays();initReformat();initAdvanced();resetPosition();score();initEditing();records();layout();
}
function layout(){
 if(!v)return;stop();finishBrush(true);hits=locate=undefined;pending=stroke=sketch=undefined;hold=false;rayKey="";
 if(comparison){inp("visibleDraft").checked=false;if(mode==="brush"||mode==="erase")modeTo("point");}
 press("mpr",!comparison&&!fusion());press("compare",comparison);
 const demo=comparingLabels();
 const keys=fusion()?["fixed","moving","initial","fused"]:comparison?(demo?changeMode()?["pred","alt","ref","change"]:["raw","pred","ref","err"]:mask&&!output?["raw","mask","outline","ray"]:["raw","result","diff","ray"]):["overlay","overlay","overlay","ray"];
 show("renderGroup",keys.includes("ray"));show("overlay",!comparison&&!changeMode());
 board.replaceChildren();views=keys.map((layer,k)=>{
  const tile=document.createElement("div");tile.className="tile";tile.id="tile"+k;
  tile.innerHTML='<div class="tileTop"><b></b><span></span><i aria-hidden="true"></i></div><div class="tileBody"><canvas></canvas></div>';
  const c=tile.querySelector("canvas")!,title=tile.querySelector("b")!,info=tile.querySelector("span")!;
  if(layer==="ray")c.parentElement!.classList.add("ray");
  const view:View={tile,canvas:c,title,info,axis:comparison||fusion()?axis:k,layer,left:0,top:0,dx:1,dy:1};
  c.setAttribute("aria-label",layer==="ray"?"三维观察":planeName[view.axis]+" "+layer);
  board.append(tile);bind(view,k);
  return view;
 });
 active=comparison?0:axis;setActive(active);request();
}
function setActive(k:number){
 active=k;
 if(views[k].layer!=="ray")axis=views[k].axis;
 board.classList.toggle("solo",solo);
 views.forEach((view,i)=>view.tile.classList.toggle("active",i===k));
 request();
}
function jumpTo(z:number){
 if(!v||stroke)return;pending=undefined;const k=zaxis();pos[k]=clip(Math.round(z),0,v.n[k]-1);request();
}
function render3d(o:View){
 if(renderSpecial(o))return;
 const tool=sel("fourth").value;
 if(tool!=="ray"&&!comparison&&!draftShown()){
  const az=+inp("azimuth").value,t=+inp("tilt").value;
  o.title.textContent=tool==="curve"?"CPR   /   折线展开":"MPR   /   双斜位";
  o.info.textContent=tool==="curve"?track.points.length+" 点":az+"° · "+t+"°";
  locate=reformatDisplay(o.canvas,v!,pos,az,t,tool==="curve"?track:undefined,zoom3,rayFast,tone);
  rayKey="";hits=undefined;return;
 }
 locate=undefined;
 const editing=draftShown(),kind=editing?"seg":sel("surface").value,threshold=+inp("threshold").value,cut=+inp("clip").value;
 const title=editing?"修订层":kind==="vr"?"容积再现 · 骨":kind==="vrAngio"?"增强血管与骨":kind==="vrSoft"?"容积再现 · 软组织":kind==="mip"?"最大强度投影":kind==="seg"?"分割表面":"等值面";
 o.title.textContent="3D   /   "+title+(rect||cut?" · 裁剪":"")+(excluded?" · 有隐藏":"");o.info.textContent=fmt(yaw*180/Math.PI,0)+"° · "+fmt(pitch*180/Math.PI,0)+"°";
 const key=[ inp("density").value,editing,kind,threshold,yaw,pitch,cut,zoom3,rayFast,width,center,bit,o.canvas.clientWidth].join("/");
 if(key!==rayKey){hits=renderRay(o.canvas,{...v!,w:width,c:center},yaw,pitch,kind,threshold,zoom3,rayFast,editing?draft:mask,editing?1:custom?1:v!.demo&&inp("single").checked?bit:0,cut,cutBounds(),+inp("density").value/100,undefined,undefined,excluded,undefined,studio);rayKey=key;}
 renderNote(o);
}
function drawPlane(o:View){
 const g=v!,a=o.axis,[i,j,k]=axes[a],w=g.n[i],h=g.n[j],z=pos[k];
 const editing=draftShown()&&!hold;
 const method=proj(),range=slab(g,a,z,+inp("slabMm").value),thick=method!=="single";
 const which=hold||editing||thick?"raw":organOn()&&planeMode!=="raw"?"regions":inTab("vessel")||inTab("organs")||inTab("follow")&&!fusion()?"raw":o.layer==="overlay"?changeMode()?"change":sel("overlay").value:o.layer;
 const captions:Record<string,string>={regions:organName(region)+(planeMode==="wash"?" · 淡填充":" · 轮廓"),fixed:"前次原片",moving:"后次 · 已重采样",initial:"配准前 · 中心对齐",fused:"配准后 · 融合",raw:"原片",outline:"标签轮廓",pred:custom?"导入分割":sel("algorithm").value==="split"?"分侧连通法":"模型 291",alt:"分侧连通法",change:"分侧法得失",ref:"人工轮廓",err:"多画 / 漏画",both:"双轮廓",mask:"标签叠加",result:output?"处理结果":"高斯平滑",diff:"有符号差异 × 5"};
 o.title.textContent=planeName[a]+"   /   "+(editing?"原片 + 修订":captions[which]);
 o.info.textContent=(z+1)+" / "+g.n[k];o.canvas.dataset.layer=which;
 if(thick){
  o.title.textContent=planeName[a]+" / "+({max:"MIP",min:"MinIP",mean:"AIP"} as Record<string,string>)[method]+" · "+range.count+" 层";
  o.info.textContent=(z+1)+"/"+g.n[k]+" · "+fmt(range.thickness,1)+" mm";
  o.canvas.dataset.layer=method;
 }
 const c=o.canvas,dpr=Math.min(2,devicePixelRatio||1),cw=c.clientWidth,ch=c.clientHeight;
 if(!cw||!ch)return;
 const ratio=Math.min((cw-28)/(w*scale(i)),(ch-24)/(h*scale(j)))*zoom;
 o.dx=ratio*scale(i);o.dy=ratio*scale(j);
 o.left=(cw-w*o.dx)/2+pan[0];o.top=(ch-h*o.dy)/2+pan[1];
 const raw=document.createElement("canvas");raw.width=w;raw.height=h;
 const r=raw.getContext("2d")!,img=r.createImageData(w,h),pixels=img.data;
 const origin=get(points(a,0,0,z)),ax=g.step[i],ay=g.step[j]*(a===0?1:-1);
 const opacity=+inp("alpha").value/100;
 const showFuse=fusion()&&!hold&&which!=="fixed",fMode=which==="moving"?"moving":sel("fusionMode").value,mix=+inp("mix").value/100;
 const matrix=which==="initial"?match?.initial:match?.map,al=+inp("organOpacity").value/100,showTube=vesselOn()&&sel("vesselOverlay").value==="edge";
 const edgeOf=(data:Uint8Array,idx:number,x:number,y:number,id:number)=>!x||!y||x===w-1||y===h-1||data[idx-ax]!==id||data[idx+ax]!==id||data[idx-ay]!==id||data[idx+ay]!==id;
 if(!hold&&vesselOn()&&sel("vesselOverlay").value!=="raw")o.title.textContent=planeName[a]+"   /   "+(showTube?"路径与轮廓":"路径点");
 if(!hold&&inTab("organs")&&inp("spotVisible").checked&&reviewSpots.length)o.title.textContent+=" · 候选点";
 const current=[0,0,0],compareId=pairData&&fusion()?+sel("pairedLabel").value:0;current[k]=z;
 for(let y=0,q=0;y<h;y++)for(let x=0,idx=origin+y*ay;x<w;x++,q+=4,idx+=ax){
  const orig=thick?project(g.data,idx+(range.first-z)*range.d,range.d,range.count,method):g.data[idx];pixels[q+3]=255;if(!Number.isFinite(orig))continue;
  let lum=tone(orig),rgb:number[]|undefined,alpha=opacity;
  if(showFuse){
   current[i]=x;current[j]=a===0?y:h-1-y;
   const field=which==="initial"?undefined:match!.field;
   const r=field?warp(field,current[0],current[1],current[2]):current;
   const m=sample(match!.other,matrix!,r[0],r[1],r[2]);
   fusionPixel(pixels,q,x,y,orig,m,fMode,mix,x/w);
   if(compareId&&pairData&&isFinite(m)){
    const x1=pairData[0].organ,x2=pairData[1].organ,g2=match!.other;
    const p=mapPoint(matrix!,r[0],r[1],r[2]).map(Math.round);
    const j2=offset(g2,p[0],p[1],p[2]);
    const boundary=(arr:Uint8Array,k:number,dx:number,dy:number)=>arr[k]===compareId&&(arr[k-dx]!==compareId||arr[k+dx]!==compareId||arr[k-dy]!==compareId||arr[k+dy]!==compareId);
    const prev=which!=="moving"&&boundary(x1,idx,ax,ay),next=boundary(x2,j2,g2.step[i],g2.step[j]);
    if(prev||next){pixels[q]=255;pixels[q+1]=prev?222:61;pixels[q+2]=next?255:30;}
   }
   continue;
  }else if(which==="fixed"&&compareId&&pairData){
   const a=pairData[0].organ;if(a[idx]===compareId&&(a[idx-ax]!==compareId||a[idx+ax]!==compareId||a[idx-ay]!==compareId||a[idx+ay]!==compareId)){rgb=[255,222,30];alpha=1;}
  }else if(which==="regions"){
   if(regions![idx]===region){
    const edge=edgeOf(regions!,idx,x,y,region);
    if(edge||planeMode==="wash"){rgb=accent;alpha=edge?.93:al;}
   }
  }else if(showTube&&vessel!.mask[idx]&&edgeOf(vessel!.mask,idx,x,y,vessel!.mask[idx])){rgb=accent;alpha=.9;}
  else if(which==="result")lum=tone(value(idx));
  else if(which==="diff"){
   const d=(value(idx)-orig)*5/width;
   rgb=d<0?[41,150,255]:[255,125,36];alpha=Math.min(1,Math.abs(d));lum=0;
  }else if(mask&&which!=="raw"){
   const m=mask[idx],p=!!(m&bit),t=!!(m&(bit<<3));
   if(which==="alt"&&(g.alt![idx]&bit))rgb=[84,190,255];
   if(which==="change"){
    const alt=!!(g.alt![idx]&bit);
    if(alt!==t||p!==t)rgb=alt===t?[22,230,180]:p===t?[251,119,59]:[180,110,220];
    alpha=Math.min(1,opacity*1.6);
   }
   const edge=(b:number)=>!x||!y||x===w-1||y===h-1||!(mask![idx+ax]&b)||!(mask![idx-ax]&b)||!(mask![idx+ay]&b)||!(mask![idx-ay]&b);
   if(which==="outline"&&m&&(!x||!y||x===w-1||y===h-1||mask[idx-ax]!==m||mask[idx+ax]!==m||mask[idx-ay]!==m||mask[idx+ay]!==m))rgb=[51,242,206];
   if(which==="mask"&&m)rgb=[(m*83+9)%196+55,(m*43+135)%196+55,(m*121+20)%196+55];
   if(which==="err"&&p!==t){rgb=p?[255,117,52]:[65,162,255];alpha=Math.min(1,opacity*1.5);}
   if((which==="pred"&&p||which==="ref"&&t)&&edge(which==="pred"?bit:bit<<3)){
    rgb=which==="pred"?[49,218,192]:[251,193,74];alpha=Math.min(1,opacity*2);
   }
   if(which==="both"){
    const pp=p&&edge(bit),rr=t&&edge(bit<<3);
    if(pp||rr){rgb=pp&&rr?[246,250,253]:pp?[48,235,201]:[255,193,59];alpha=Math.min(1,opacity*1.9);}
   }
  }
  if(editing&&draft![idx]){rgb=[240,112,204];alpha=.55;}
  if(rgb)for(let ch=0;ch<3;ch++)pixels[q+ch]=lum*(1-alpha)+rgb[ch]*alpha;
  else pixels[q]=pixels[q+1]=pixels[q+2]=lum;
 }
 r.putImageData(img,0,0);
 c.width=Math.round(cw*dpr);c.height=Math.round(ch*dpr);const ctx=c.getContext("2d",{alpha:false})!;
 ctx.scale(dpr,dpr);ctx.fillStyle="#020507";ctx.fillRect(0,0,cw,ch);
 ctx.drawImage(raw,o.left,o.top,w*o.dx,h*o.dy);
 const pt=([x,y]:Point):Point=>[o.left+(x+.5)*o.dx,o.top+(y+.5)*o.dy];
 const [xx,yy]=pt(inPlane(a));
 if(cross&&!hold){
  ctx.globalAlpha=.68;ctx.lineWidth=.85;ctx.strokeStyle=colors[2-i];ctx.beginPath();
  ctx.moveTo(xx,0);ctx.lineTo(xx,yy-6);ctx.moveTo(xx,yy+6);ctx.lineTo(xx,ch);ctx.stroke();
  ctx.strokeStyle=colors[2-j];ctx.beginPath();ctx.moveTo(0,yy);ctx.lineTo(xx-6,yy);ctx.moveTo(xx+6,yy);ctx.lineTo(cw,yy);ctx.stroke();ctx.globalAlpha=1;
 }
 ctx.font="12px ui-monospace, monospace";ctx.shadowColor="#000";ctx.shadowBlur=3;ctx.textAlign="center";ctx.fillStyle="#d5e3ee";
 const sign=a===0?1:-1;
 ctx.fillText(compass(g.dir[i],-1),15,ch/2);ctx.fillText(compass(g.dir[i]),cw-15,ch/2);
 ctx.fillText(compass(g.dir[j],-sign),cw/2,15);ctx.fillText(compass(g.dir[j],sign),cw/2,ch-9);
 const length=[100,50,20,10,5,1].find(l=>l*ratio<cw*.24)??1;
 ctx.strokeStyle="#bbcbd5";ctx.beginPath();ctx.moveTo(12,ch-21);ctx.lineTo(12,ch-16);ctx.lineTo(12+length*ratio,ch-16);ctx.lineTo(12+length*ratio,ch-21);ctx.stroke();
 ctx.textAlign="left";ctx.fillText(length+" mm",14+length*ratio+6,ch-12);
 drawReferences(o,pt,ctx);drawVessel(o,pt,ctx);
 if(!hold&&inTab("organs")&&inp("spotVisible").checked&&reviewSpots.length){
  ctx.save();ctx.font="bold 14px sans-serif";ctx.lineWidth=2;
  reviewSpots.forEach(({p,state},j)=>{
   if(p[k]!==z||state===1)return;
   const [x,y]=pt(inPlane(a,p));ctx.strokeStyle=ctx.fillStyle=state>=2?"#6ffff5":"#ffdf62";
   ctx.beginPath();ctx.arc(x,y,14,0,Math.PI*2);ctx.stroke();ctx.fillText(String(j+1),x+14,y-10);
  });ctx.restore();
 }
 if(!thick)drawMarks(o,ctx,z,pt);
}

function paint(){
 if(!v)return;
 formatReconstruction();text("mixOut",inp("mix").value+"%");
 const k=zaxis();inp("plane").max=String(v.n[k]);inp("plane").value=String(pos[k]+1);
 text("count",planeName[axis]+" "+(pos[k]+1)+" / "+v.n[k]);
 text("alphaOut",inp("alpha").value+"%");text("magOut",Math.round(zoom*100)+"%");text("thOut",fmt(+inp("threshold").value,1));
 show("thRow",sel("surface").value==="iso");show("singleRow",!!v.demo&&sel("surface").value==="seg");
 const ov=sel("overlay").value;
 show("alphaRow",!!mask&&(comparison||["mask","pred","ref","both","err"].includes(ov)));
 text("colors",comparingLabels()?changeMode()?"青色纠正 · 橙色新增差异\n紫色两法均有差异":"青色预测 · 金色人工 · 白色重合\n橙色多画 · 蓝色漏画":mask&&!output&&comparison?"填充与轮廓来自同一分割":(comparison||ov==="diff")?"Δ = 处理 − 原片　橙增 / 蓝减\n差异仅表示变化":"");
 for(const [i,o] of views.entries())if(!solo||active===i){
  if(o.layer==="ray")render3d(o);else drawPlane(o);
 }
 probe(pos);
}
function probe(p:number[]){
 const g=v!,i=get(p),x=g.data[i],m=mask?.[i]??0;
 const warped=match?.field?warp(match.field,p[0],p[1],p[2]):p;
 const msg=fusion()?("后次 "+pretty(sample(match!.other,match!.map,warped[0],warped[1],warped[2]))+" "+g.unit+" · 配准采样"):organOn()?"本次 "+organName(regions![i]):inTab("vessel")?"十字线或指针 · 原始强度":custom?"预测标签 "+predMask![i]+"    人工标签 "+manualMask![i]:g.demo?("291 "+Number(!!(g.labels![i]&bit))+(bit!==4?"   分侧 "+Number(!!(g.alt![i]&bit)):"")+"   人工 "+Number(!!(m&(bit<<3)))):
  (mask?"标签 "+m+"   ":"")+(isFinite(x)?"处理 "+pretty(value(i))+"   Δ "+pretty(value(i)-x):"填充区");
 text("sample",(proj()!=="single"?"中心原片 ":"原片 ")+pretty(x)+" "+g.unit+"     "+msg);
 text("coords","LPS   "+world(g,p).map(pretty).join("  ·  ")+" mm");
}
function measure(m:Mark,full:boolean){
 const [i,j]=axes[m.axis],dx=m.b[0]-m.a[0],dy=m.b[1]-m.a[1];
 if(m.kind==="ruler")return fmt(Math.hypot(dx*scale(i),dy*scale(j)))+" mm";
 if(m.kind==="angle")return fmt(angle(m,v!),1)+"°";
 if(!drawn(m))return kinds[m.kind];
 if(!full)return kinds[m.kind];
 let mean=0,sq=0,n=0,after=0,size=0;
 visitRegion(m,(x,y)=>{
  size++;
  const h=get(points(m.axis,x,y,m.z)),s=v!.data[h];if(!isFinite(s))return;
  n++;const d=s-mean;mean+=d/n;sq+=d*(s-mean);
  if(!v!.demo)after+=value(h);
 });
 const area=fmt(size*scale(i)*scale(j))+" mm²";
 return area+(n?"  μ "+fmt(mean)+"  σ "+fmt(Math.sqrt(sq/n))+" "+v!.unit+(!v!.demo?"  Δμ "+fmt(after/n-mean):""):" 无有效像素");
}
function records(){
 const choices=marks.map((m,i)=>({m,i})).filter(({m})=>drawn(m));
 for(const id of ["contourA","contourB"]){
  const field=sel(id);
  field.replaceChildren(...choices.map(({m,i})=>new Option("#"+(i+1)+" · "+planeName[m.axis]+" "+(m.z+1)+" 层 "+m.name,String(i))));
  if(!choices.length)field.add(new Option("先在两层画框或勾画",""));
  if(id==="contourB"&&choices.length)field.selectedIndex=choices.length-1;
 }
 disabled("fillBetween",choices.length<2);
 const root=el("record");root.replaceChildren();show("saveData",marks.length>0);
 const item=marks[selected];text("numMarks",String(marks.length));text("editTitle",item?"#"+(selected+1)+"  "+kinds[item.kind]:"当前标注");
 inp("markName").value=item?.name??"";disabled("markName",!item);
 for(const id of ["deleteMark","renameMark"])disabled(id,!item);
 disabled("makeShape",!item||!drawn(item));disabled("undo",!undo.length);disabled("redo",!redo.length);
 if(!marks.length)root.textContent="在任一切面标注，或按 K 记录关键图。";
 for(const [i,m] of marks.entries()){
  const b=document.createElement("button");b.textContent=(i+1)+". "+planeName[m.axis]+" "+(m.z+1)+" · "+(m.name?m.name+" · ":"")+m.label;
  b.setAttribute("aria-pressed",String(selected===i));
  b.onclick=()=>{selected=i;moveTo(m);modeTo("edit");records();};
  root.append(b);
 }
}
function pointerStart(o:View,tool:string,p:Point,z:number){
 if(tool==="brush"||tool==="erase"){
  if(!draftShown()||comparison){stroke=undefined;notify("请在建模页重新选择画笔或擦除");return;}
  brushAt=p;paintValue=+(tool==="brush");stamp(v!,o.axis,z,p,p,+inp("brushSize").value/2,paintAt);return;
 }
 if(tool==="edit"){
  const m=marks[selected];
  if(!m||m.axis!==o.axis||m.z!==z){stroke=undefined;notify("先在标注列表选一项，再拖动对应切面");return;}
  const near=(q:Point)=>Math.hypot((q[0]-p[0])*o.dx,(q[1]-p[1])*o.dy)<10;
  moving=m.kind==="text"||m.kind==="key"||m.kind==="free"?"all":near(m.a)?"a":near(m.b)?"b":m.kind==="angle"&&near(m.path[0])?"corner":"all";
  sketch={...m};return;
 }
 if(!Object.hasOwn(kinds,tool))return;
 const m=newMark(tool as Kind,o.axis,z,p);inp("visibleMarks").checked=true;
 if(tool==="text"){add(m);stroke=undefined;inp("markName").focus();return;}
 if(tool==="angle"){
  stroke=undefined;
  if(!pending||pending.axis!==o.axis||pending.z!==z){pending=m;text("guideMark","第二点 · 单击角的顶点");}
  else if(!pending.path.length){pending.path=[p];pending.b=p;text("guideMark","第三点 · 单击另一条边的端点");}
  else{
   pending.b=p;if(Number.isFinite(angle(pending,v!)))add(pending);else notify("角度端点不能与顶点重合");
   pending=undefined;text("guideMark","依次单击端点、顶点、端点");
  }
  return;
 }
 if(tool==="free")m.path=[p];sketch=m;
}
function pointerMove(o:View,p:Point,start:Point,tool:string){
 if(brushAt){
  stamp(v!,o.axis,pos[axes[o.axis][2]],brushAt,p,+inp("brushSize").value/2,paintAt);
  brushAt=p;return;
 }
 if(!sketch)return;
 if(tool==="edit"){
  const m=marks[selected];if(!m)return;
  sketch=moving==="all"?shifted(m,v!,start,p):moving==="corner"?{...m,path:[p],label:""}:{...m,[moving]:p,label:""};
  normalise(sketch);return;
 }
 sketch.a=start;sketch.b=p;
 if(sketch.kind==="free"){
  const last=sketch.path.at(-1)!;if(sketch.path.length<4096&&(p[0]!==last[0]||p[1]!==last[1]))sketch.path.push(p);
 }else normalise(sketch);
}
function finishSketch(){
 if(brushAt)finishBrush();
 if(sketch){
  const m=normalise(sketch);
  if(stroke?.mode==="edit"){
   if(m.kind==="angle"&&!Number.isFinite(angle(m,v!)))notify("不能把端点移到角的顶点");
   else{m.label=measure(m,true);commit(marks.map((x,i)=>i===selected?m:x),selected,"调整标注");}
  }else if(m.kind==="free"?m.path.length>=3:m.a.some((x,i)=>x!==m.b[i]))add(m);
 }
 stroke=sketch=undefined;request();
}
function bind(o:View,k:number){
 const c=o.canvas,ray=o.layer==="ray";
 const cursor=(e:PointerEvent):Point=>{const r=c.getBoundingClientRect();return [e.clientX-r.left,e.clientY-r.top];};
 const map=([x,y]:Point):Point=>{
  const [i,j]=axes[o.axis];return [clip(Math.floor((x-o.left)/o.dx),0,v!.n[i]-1),clip(Math.floor((y-o.top)/o.dy),0,v!.n[j]-1)];
 };
 const toggle=()=>{stop();solo=!solo;setActive(k);};
 o.title.parentElement!.onclick=toggle;c.ondblclick=toggle;c.oncontextmenu=e=>e.preventDefault();
 c.onwheel=e=>{
  e.preventDefault();if(stroke)return;stop();setActive(k);
  const s=Math.sign(e.deltaY);
  if(ray&&strip&&vesselOn())return;
  if(ray){zoom3=clip(zoom3*Math.exp(-.11*s),.4,4);fast();}
  else if(e.ctrlKey||e.shiftKey||e.metaKey){zoom=clip(zoom-.1*s,.6,7);inp("mag").value=String(zoom*100);request();}
  else jumpTo(pos[zaxis()]+s);
 };
 c.onpointerdown=e=>{
  if(stroke||!v||hold)return;
  e.preventDefault();stop();setActive(k);c.setPointerCapture(e.pointerId);
  const start=cursor(e);
  if(ray&&strip&&vesselOn()&&!locate)return;
  if(ray&&rayFast&&e.shiftKey&&!locate){notify("请待精细画面完成后定位");return;}
  if(ray&&(e.shiftKey||locate&&(sel("fourth").value==="curve"||vesselOn()&&strip))){
   const x=start[0]/c.clientWidth,y=start[1]/c.clientHeight;
   if(locate){
    const q=locate(x,y);
    if(q){pos=q;request();}else notify("点位不在重建覆盖内");
   }else if(hits){
    const pick=hits[Math.floor(y*c.height)*c.width+Math.floor(x*c.width)];
    if(pick>=0){
     pos=[pick%v.n[0],Math.floor(pick/v.n[0])%v.n[1],Math.floor(pick/(v.n[0]*v.n[1]))];
     if(organOn()&&regions)pickRegion(regions[get(pos)]);
     request();
    }
    else notify("此处无可定位的采样点");
   }
   return;
  }
  const tool=ray?e.button!==0&&!locate?"pan3":"ray":e.button===2?"window":e.button===1?"pan":mode;
  stroke={id:e.pointerId,view:o,start,pan:tool==="pan3"?[studio.pan[0],studio.pan[1]]:[...pan],w:width,c:center,angle:ray&&locate?[+inp("azimuth").value,+inp("tilt").value]:[yaw,pitch],mode:tool};
  if(ray)return;
  if(start[0]<o.left||start[1]<o.top||start[0]>=o.left+o.dx*v.n[axes[o.axis][0]]||start[1]>=o.top+o.dy*v.n[axes[o.axis][1]]){if(tool!=="pan"&&tool!=="window")stroke=undefined;return;}
  const p=map(start),z=pos[zaxis()];
  if(tool==="point")pos=points(o.axis,...p,z);
  else pointerStart(o,tool,p,z);
  request();
 };
 c.onpointermove=e=>{
  if(!v)return;
  const now=cursor(e);
  if(!stroke){if(!ray&&now[0]>=o.left&&now[1]>=o.top&&now[0]<o.left+o.dx*v.n[axes[o.axis][0]]&&now[1]<o.top+o.dy*v.n[axes[o.axis][1]])probe(points(o.axis,...map(now),pos[axes[o.axis][2]]));return;}
  const s=stroke;if(s.view!==o||e.pointerId!==s.id)return;
  const x=now[0]-s.start[0],y=now[1]-s.start[1];
  if(ray&&locate){inp("azimuth").value=String(s.angle[0]+x*.5);inp("tilt").value=String(s.angle[1]+y*.5);fast();return;}
  if(ray&&s.mode==="pan3"){studio.pan=[clip(s.pan[0]+x/c.clientWidth,-2,2),clip(s.pan[1]+y/c.clientHeight,-2,2)];fast();return;}
  if(ray){yaw=s.angle[0]+x*.012;pitch=clip(s.angle[1]+y*.012,-1.55,1.55);fast();return;}
  const p=map(now);
  if(s.mode==="pan")pan=[s.pan[0]+x,s.pan[1]+y];
  if(s.mode==="window"){width=Math.max(v.voi==="LINEAR"?1:.0001,s.w*Math.exp(x*.006));center=s.c+y*s.w*.004;syncWindow();}
  if(s.mode==="point")pos=points(o.axis,...p,pos[zaxis()]);
  pointerMove(o,p,map(s.start),s.mode);
  request();
 };
 c.onpointerup=e=>{
  if(stroke?.id!==e.pointerId)return;
  if(ray&&locate&&Math.hypot(cursor(e)[0]-stroke.start[0],cursor(e)[1]-stroke.start[1])<3){
   const q=locate(stroke.start[0]/c.clientWidth,stroke.start[1]/c.clientHeight);if(q)pos=q;
  }
  if(!ray)pointerMove(o,map(cursor(e)),map(stroke.start),stroke.mode);
  finishSketch();
 };
 c.onlostpointercapture=c.onpointercancel=e=>{if(e.pointerId!==stroke?.id)return;finishBrush(true);stroke=sketch=undefined;request();};
 c.onpointerleave=()=>{if(v&&!stroke)probe(pos);};
}
function save(blob:Blob,name:string){
 const url=URL.createObjectURL(blob),a=document.createElement("a");
 a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),4000);
}
function setupEditing(task:(label:string,fn:(update:(s:string)=>void)=>Promise<void>)=>Promise<void>){
 for(const b of document.querySelectorAll<HTMLButtonElement>("[data-tab]"))b.onclick=()=>{
  if(b.dataset.tab==="display"&&draftShown()){inp("visibleDraft").checked=false;meshInfo();}
  panel(b.dataset.tab!);modeTo("point");openAdvanced(b.dataset.tab!);
 };
 click("pauseRead",()=>{
  if(reading.phase==="running")pause("手动暂停");
  else{reading.set("running","继续阅片");timeBar();}
 });
 click("finishRead",()=>{stop();modeTo("point");reading.set("finished","完成阅片");dirty=true;panel("share");timeBar();});
 document.addEventListener("visibilitychange",()=>{if(v&&document.hidden){stop();pause("页面不可见，自动暂停");}});
 window.addEventListener("beforeunload",e=>{if(dirty||postingSeg||regionDirty){e.preventDefault();e.returnValue=true;}});
 click("undo",()=>history(true));click("redo",()=>history(false));
 click("addKey",()=>{stop();modeTo("point");const m=newMark("key",axis,pos[zaxis()],inPlane(axis));add(m);});
 click("renameMark",()=>{
  const name=inp("markName").value.trim().replace(/[\x00-\x1f\x7f]/g,"");
  if(marks[selected])commit(marks.map((m,i)=>i===selected?{...m,name}:m),selected,"编辑说明");
 });
 inp("markName").onkeydown=e=>{if(!e.isComposing&&e.key==="Enter")el("renameMark").click();};
 click("deleteMark",()=>{if(marks[selected])commit(marks.filter((_,i)=>i!==selected),-1,"删除标注");});
 inp("visibleMarks").onchange=()=>{modeTo("point");request();};
 inp("report").oninput=()=>{if(!dirty||reading.phase==="finished")changed("编辑备注");};
 click("takeMask",()=>{
  if(count&&!confirm("替换整个修订层并清空笔画历史？原始标签不变。"))return;
  const [key,id]=sel("seedSelect").value.split("-"),g=v!,b=new Uint8Array(g.data.length);
  const source=g.demo?(key==="alt"?g.alt:g.labels):key==="ref"?manualMask:predMask;
  if(key!=="blank"&&source){
   const selector=key==="ref"?+id*8:+id;
   for(let i=0;i<b.length;i++)b[i]=+(g.demo?!!(source[i]&selector):source[i]===+id);
  }
  modeTo("point");setDraft(b);mprDraft();changed("建模来源 "+sel("seedSelect").value);
 });
 click("makeShape",()=>{
  const m=marks[selected];if (!m||!drawn(m))return;
  modeTo("point");moveTo(m);mprDraft();paintValue=1;
  visitRegion(m,(x,y)=>paintAt(get(points(m.axis,x,y,m.z))));
  finishBrush();panel("model");
 });
 click("undoPaint",()=>paintHistory(true));click("redoPaint",()=>paintHistory(false));
 inp("visibleDraft").onchange=()=>{modeTo("point");if(draftShown())mprDraft();meshInfo();};
 inp("brushSize").oninput=()=>text("diameter",inp("brushSize").value+" mm");
 click("goDraft",()=>{
  if(!draft||!count)return;
  const g=v!,lo=g.n.slice(),hi=[0,0,0];
  for(let z=0;z<g.n[2];z++)for(let y=0;y<g.n[1];y++){
   let p=offset(g,0,y,z);
   for(let x=0;x<g.n[0];x++,p+=g.step[0])if(draft[p]){
    lo[0]=Math.min(lo[0],x);lo[1]=Math.min(lo[1],y);lo[2]=Math.min(lo[2],z);
    hi[0]=Math.max(hi[0],x);hi[1]=Math.max(hi[1],y);hi[2]=Math.max(hi[2],z);
   }
  }
  pos=lo.map((x,i)=>(x+hi[i])>>1);pan=[0,0];zoom=1;inp("mag").value="100";zoom3=1;inp("clip").value="0";mprDraft();
 });
 for(const id of ["saveSTL","saveLabel"])click(id,()=>{
  if(!count||!draft)return;
  void task("按当前修订层生成文件…",async update=>{
   const stl=id==="saveSTL",data=stl?binarySTL(v!,draft!):labelFile(v!,draft!);
   update("准备导出");save(new Blob([data]),stl?"revision-LPS-mm.stl":"revision.nii");
   reading.event(stl?"导出 STL":"导出 NIfTI");
  });
 });
 click("logRead",()=>{
  const lines=reading.log.concat([[reading.elapsed(),"导出日志"]]).map(([ms,s])=>[ms,hms(ms),csvField(s)].join(","));
  save(new Blob(["\uFEFF累计毫秒,累计用时,事件\n"+lines.join("\n")],{type:"text/csv"}),"reading.csv");
 });
 click("saveReview",()=>{
  pause("保存时暂停");
  void task("核对原片并封装进度…",async update=>{
   reading.event("保存进度");
   const state:Snapshot={ms:reading.elapsed(),phase:reading.phase,log:reading.log,marks,pos,axis,note:inp("report").value,w:width,c:center};
   const file=await encode(v!,state,draft);update("已生成");
   save(file,"review.ivr");dirty=false;timeBar();notify("已发起进度包下载，请核实保存成功后再清空");
  });
 });
 click("restoreReview",()=>{
  if(!canLeave())return;inp("reviewFile").value="";inp("reviewFile").click();
 });
 inp("reviewFile").onchange=()=>{
  const file=inp("reviewFile").files?.[0];if(!file||!v)return;
  void task("核对原片、空间与进度包…",async update=>{
   const {s,mask:layer}=await decodeReview(v!,file);update("恢复标注");
   for(const m of s.marks)m.label=measure(m,true);
   clearReformat();resetPosition();pos=s.pos;axis=s.axis;width=s.w;center=s.c;syncWindow();
   marks=s.marks;undo=[];redo=[];selected=marks.length-1;reading.restore(s);inp("report").value=s.note;
   inp("visibleMarks").checked=true;setDraft(layer);dirty=false;records();timeBar();comparison=solo=false;layout();panel("annot");
  });
 };
}
export function setupStation(opts:{series:()=>Series;reset:()=>void;notify:(s:string,auto?:boolean)=>void}){
 async function task(label:string,fn:(update:(s:string)=>void)=>Promise<void>){
  const ticket=++generation;stop();opts.notify("");show("wait",true);text("waitText",label);
  const update=(s:string)=>{if(ticket!==generation)throw new Refusal("已取消");text("waitText",s);};
  try{await new Promise(r=>setTimeout(r,45));update(label);await fn(update);}
  catch(e){if(generation===ticket)opts.notify(e instanceof Refusal?e.message:"未能载入文件，请检查格式和空间信息");}
  finally{if(ticket===generation)show("wait",false);}
 }
 notify=s=>opts.notify(s,true);setupEditing(task);setupStudio();setUpReformat(task);openAdvancedUI(task,opts.series);
 let transfer:AbortController|undefined;
 click("cancelWork",()=>{if(postingSeg)return;transfer?.abort();generation++;show("wait",false);});
 function importSegment(b:Uint8Array,id?:string){
  const layer=readSeg(opts.series(),b,id);
  modeTo("point");setDraft(layer);mprDraft();changed("读取 SEG");notify("已逐帧核对来源及位置");
 }
 click("openSeg",()=>{
  if(!confirm("已确认所选 SEG 已去标识，且同意用其替换当前建模层和笔画历史？"))return;
  inp("segFile").value="";inp("segFile").click();
 });
 inp("segFile").onchange=()=>{
  const f=inp("segFile").files?.[0];if(!f||!v||home!=="case")return;
  void task("逐帧核对 SEG…",async update=>{
   if(f.size>40*1024*1024)throw new Refusal("SEG 超过 40 MiB");
   const b=new Uint8Array(await f.arrayBuffer());update("核对完成");importSegment(b);
  });
 };
 for(const id of ["saveSeg","sendSeg","listSeg","fetchSeg"])click(id,()=>{
  if(home!=="case"||!v||!el("wait").hidden)return;
  const local=id==="saveSeg",send=id==="sendSeg",series=opts.series(),source=series.items[0];
  if(!local&&!portal())return;
  const action=local?"导出去标识 SEG，含研究代号与来源 UID":send?"向院端写入新的研究 SEG，含研究代号与来源 UID，可能无法撤回":id==="listSeg"?"查询本检查的 SEG 序列":"调取 SEG，替换当前建模层和笔画历史";
  if(!confirm(action+"？\n请确认去标识、权限与目标。"+(local?"":"\n"+location.origin+"/dicom-web")+"\n检查 "+source.study+"\n来源 "+source.series+(id==="fetchSeg"?"\nSEG "+sel("segList").value:"")))return;
  const ctrl=transfer=new AbortController();
  void task("正在处理 DICOM SEG…",async update=>{
   const timer=setTimeout(()=>ctrl.abort(),120000);
   try{
    if(id==="listSeg"){
     sel("segList").replaceChildren();show("fetchSeg",false);show("segList",false);
     const ids=await findSEG(series,ctrl.signal);update("序列核对");
     sel("segList").replaceChildren(...ids.map(x=>new Option("SEG · …"+x.slice(-18),x)));
     show("fetchSeg",true);show("segList",true);
    }else if(id==="fetchSeg"){
     const key=sel("segList").value,b=await getSEG(series,key,ctrl.signal);update("逐帧核对来源");importSegment(b,key);
    }else{
     const obj=await segObject(series,draft!);update("校验 SEG");
     const round=readSeg(series,obj.bytes);
     if(!draft!.every((x,i)=>round[i]===x))throw new Refusal("分割像素核对失败");
     const blob=new Blob([obj.bytes],{type:"application/dicom"});
     if(local){save(blob,"research-SEG.dcm");reading.event("导出 SEG");return;}
     postingSeg=true;show("cancelWork",false);
     try{await storeObjects(obj.study,[blob],[obj.sop],ctrl.signal);}
     catch{throw new Refusal("SEG 写入未确认，请先在院端核对，勿重复发送");}
     reading.event("SEG 收到回执");notify("SEG 接收回执已核对，长期归档需另行确认");
    }
   }finally{clearTimeout(timer);if(transfer===ctrl){postingSeg=false;show("cancelWork",true);}}
  });
 });
 click("volOpen",()=>{
  const series=opts.series();home="case";
  void task("正在核对空间网格…",async update=>{
   const g=await stack(series,i=>update("组装体数据　"+(i+1)+" / "+series.items.length));
   update("准备显示");enter(g);
   if(inp("autoCT").checked&&eligible(g)&&!series.partial&&series.items.every(x=>x.original&&!x.lossy)){
    panel("organs");openAdvanced("organs");runNet(false);
   }
  });
 });
 {
  const id="nii";
  click("openNii",()=>{inp(id).value="";inp(id).click();});
  inp(id).onchange=()=>{
   const f=inp(id).files?.[0];if(!f)return;
   if(!inp("consent").checked){opts.notify("请先确认已去标识");return;}
   home="welcome";void task("正在校验并打开三维数据…",async update=>{
    const g=await nifti(f);update("准备显示");enter(g);
   });
  };
 }
 click("back2d",()=>{if(!canLeave())return;closeStation();show("case",true);opts.notify("");});
 click("clearManual",()=>{setManual();overlays();comparison=false;layout();});
 sel("classId").onchange=selectClass;
 click("customJump",()=>{if(!custom?.best)return;pos=custom.pos.slice();axis=0;comparison=true;solo=false;pan=[0,0];layout();});
 let isMask=false,manual=false;
 for(const id of ["addResult","addMask","addManual"])click(id,()=>{
  if(!confirm("请确认所选 NIfTI 已去标识、与当前病例相同、已配准，且强度图数值标度一致。仅凭坐标不能识别病例。"))return;
  manual=id==="addManual";isMask=manual||id==="addMask";inp("analysis").value="";inp("analysis").click();
 });
 inp("analysis").onchange=()=>{
  const f=inp("analysis").files?.[0];if(!f||!v)return;
  const g=v;void task("核对八角点空间坐标…",async update=>{
   const b=await nifti(f);update("载入结果");const a=aligned(g,b,isMask);
   if(a instanceof Uint8Array){
    if(!a.some(x=>x!==0)&&(!manual||!predMask?.some(x=>x!==0)))throw new Refusal("空标签无可显示的结构");
    if(manual){setManual(a);return;}
    predMask=a;setManual();sel("surface").value="seg";
   }
   else{output=a;for(const items of [marks,...undo,...redo])for(const m of items)m.label=measure(m,true);records();}
   text("tagSource",output?"外部处理图":"外部标签");text("importNote","已核对网格 · 病例及配准由导入者确认");
   overlays();if(!isMask)sel("overlay").value="result";comparison=!isMask;solo=false;layout();
  });
 };
 click("mpr",()=>{if(!el("reformatPanel").hidden||["follow","organs","vessel"].some(inTab))panel("display");comparison=false;solo=false;layout();});
 click("compare",()=>{if(!el("reformatPanel").hidden||["follow","organs","vessel"].some(inTab))panel("display");comparison=true;solo=false;layout();});
 click("resetView",()=>{stop();rect=undefined;corners=[];sel("slabMode").value="single";inp("density").value="100";inp("azimuth").value="0";inp("tilt").value="45";resetPosition();solo=false;layout();});

 click("toggleX",()=>{cross=!cross;press("toggleX",cross);request();});
 click("saveImage",()=>{stop();const obj=views[active];obj.canvas.toBlob(b=>{if(b&&views.includes(obj))save(b,"research-view.png");});});
 click("saveData",()=>{
  const data=marks.map((m,k)=>[k+1,planeName[m.axis],m.z+1,kinds[m.kind],...world(v!,points(m.axis,...m.a,m.z)),...world(v!,points(m.axis,...m.b,m.z)),csvField(m.label),csvField(m.name),csvField(JSON.stringify(m.path.map(p=>world(v!,points(m.axis,...p,m.z)))))].join(","));
  save(new Blob(["\uFEFF序号,切面,层号,LPS测量,x1,y1,z1,x2,y2,z2,数值,说明,其他点LPS\n"+data.join("\n")],{type:"text/csv"}),"measurements.csv");
 });
 for(const b of document.querySelectorAll<HTMLButtonElement>("[data-mode]"))b.onclick=()=>modeTo(b.dataset.mode!);
 click("original",()=>{width=v!.w;center=v!.c;syncWindow();request();});
 for(const b of document.querySelectorAll<HTMLButtonElement>("[data-preset]"))b.onclick=()=>{[width,center]=b.dataset.preset!.split(",").map(Number);syncWindow();request();};
 for(const id of ["ww","wc"])inp(id).onchange=()=>{
  const w=inp("ww").valueAsNumber,c=inp("wc").valueAsNumber;
  if(w>=(v!.voi==="LINEAR"?1:.0001)&&isFinite(w)&&isFinite(c)){width=w;center=c;request();}syncWindow();
 };
 sel("organ").onchange=()=>{bit=+sel("organ").value;score();layout();};
 sel("algorithm").onchange=()=>{score();comparison=true;solo=false;layout();};
 inp("single").onchange=()=>{rayKey="";request();};
 click("jump",()=>{const r=stats.get(sel("algorithm").value==="split"?bit+8:bit)!;if(!r.best)return;pos=r.pos.slice();axis=0;comparison=true;solo=false;pan=[0,0];layout();});
 inp("plane").oninput=()=>{stop();jumpTo(+inp("plane").value-1);};
 inp("mag").oninput=()=>{zoom=+inp("mag").value/100;request();};
 sel("overlay").onchange=sel("surface").onchange=()=>request();
 inp("alpha").oninput=()=>request();inp("threshold").oninput=inp("clip").oninput=()=>fast();
 click("sliceBack",()=>{stop();jumpTo(pos[zaxis()]-1);});click("sliceNext",()=>{stop();jumpTo(pos[zaxis()]+1);});
 click("cine",()=>{
  if(interval){stop();return;}
  interval=window.setInterval(()=>{if(v)jumpTo((pos[zaxis()]+1)%v.n[zaxis()]);},1000/+sel("speed").value);
  text("cine","Ⅱ 暂停");press("cine",true);
 });
 sel("speed").onchange=()=>{if(interval){stop();el("cine").click();}};
 const release=()=>{hold=false;press("hold",false);request();};
 el("hold").onpointerdown=e=>{hold=true;el("hold").setPointerCapture(e.pointerId);press("hold",true);request();};
 el("hold").onlostpointercapture=release;
 document.addEventListener("keydown",e=>{
  if (!v||document.querySelector("dialog[open]")||!el("wait").hidden||e.altKey||e.isComposing)return;
  if(e.target instanceof HTMLTextAreaElement||e.target instanceof HTMLInputElement&&e.target.type==="text")return;
  if(stroke){if(e.key==="Escape"){finishBrush(true);stroke=sketch=undefined;request();}return;}
  if(e.metaKey||e.ctrlKey){
   if(e.key.toLowerCase()==="z"){e.preventDefault();if(!el("modelPanel").hidden)paintHistory(!e.shiftKey);else history(!e.shiftKey);}
   return;
  }
  if(e.target instanceof HTMLInputElement&&e.target.type==="number"||e.target instanceof HTMLSelectElement)return;
  const m:Record<string,string>={q:"point",p:"pan",w:"window",d:"ruler",r:"roi"};
  if(m[e.key])modeTo(m[e.key]);if(e.key==="k"&&!e.repeat)el("addKey").click();
  if(e.code==="Space"){e.preventDefault();hold=true;press("hold",true);request();}
  if(e.key.startsWith("Arrow")){e.preventDefault();stop();jumpTo(pos[zaxis()]+(["ArrowRight","ArrowDown"].includes(e.key)?1:-1));}
  if(e.key==="Escape"){stop();modeTo("point");solo=false;setActive(active);}
 });
 document.addEventListener("keyup",e=>{if(v&&e.code==="Space")release();});
 window.addEventListener("blur",()=>{if(v){stop();release();}});
 new ResizeObserver(request).observe(board);
}
