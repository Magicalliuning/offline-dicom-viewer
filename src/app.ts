import {readMedia} from "./media.ts";
import {stackGrid} from "./volume.ts";
import {setupPortal} from "./portal.ts";
import {setupCenter} from "./center.ts";
import {setupStation,closeStation,inStation,canLeave,suspendStation} from "./station.ts";
import {decode,autoWindow,smooth,grey,pairIssue,compass,sha256,Refusal,type Meta,type Series} from "./dicom.ts";
import {infer,motionIssue,type SliceInput,type Result} from "./model.ts";

const el=<T extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id) as T;
const inp=(id:string)=>el<HTMLInputElement>(id), sel=(id:string)=>el<HTMLSelectElement>(id);
const put=(id:string,v:string)=>{el(id).textContent=v;};
const show=(id:string,on:boolean)=>{el(id).hidden=!on;};
const renderNumber=(n:number)=>Number(n.toFixed(4)).toString();
const shaFloat=(a:Float32Array)=>sha256(new Uint8Array(a.buffer,a.byteOffset,a.byteLength));
const stage=el("display");
let studies:Series[][]=[],batch=0,revision=0,request:AbortController|undefined;
let source:SliceInput|undefined,second:SliceInput|undefined,result:Result|undefined,baseline:Float32Array|undefined;
let panX=0,panY=0,blinkTimer=0,flashing=false,manual=false;
let win={width:1,center:0},windowPending=true,noticeTimer=0;
const series=()=>studies[sel("study").selectedIndex];
const current=()=>series()[sel("series").selectedIndex];
const idx=()=>Number(inp("slice").value)-1;
const meta=()=>current().items[idx()];
const modelMode=()=>sel("method").value==="motion";
const chosenB=()=>sel("other").value===""?undefined:series()[Number(sel("other").value)];
function status(s:string,err=false){put("status",s);el("status").classList.toggle("error",err);}
function notify(s:string,auto=false){
  clearTimeout(noticeTimer);put("notice",s);show("notice",!!s);
  if(auto)noticeTimer=window.setTimeout(()=>notify(""),5200);
}
function reason(e:unknown){return e instanceof Refusal?e.message:"文件损坏、缺失或不支持";}
function enableImport(){
  for(const id of ["openFiles","openFolder","openNii"])el<HTMLButtonElement>(id).disabled=!inp("consent").checked;
}
inp("consent").onchange=enableImport;
el("openFiles").onclick=()=>inp("files").click();
el("openFolder").onclick=()=>inp("folder").click();
el("help").onclick=()=>el<HTMLDialogElement>("manual").showModal();
el("closeHelp").onclick=()=>el<HTMLDialogElement>("manual").close();
function stopBlink(){
  clearInterval(blinkTimer);blinkTimer=0;flashing=manual=false;
  el("blink").setAttribute("aria-pressed","false");put("blink","闪烁对照");
}
function clearPixels(){
  revision++;request?.abort();request=undefined;stopBlink();
  source=second=result=baseline=undefined;stage.replaceChildren();panels=[];
  put("probe","悬停查看像素值");put("proof","");el("proof").title="";put("geometry","");status("");
  for(const k of Object.keys(el("proof").dataset))delete el("proof").dataset[k];
  el<HTMLButtonElement>("blink").disabled=true;
}
function reset(){
  center.clear();put("centerOpen","影像清单");el("centerOpen").classList.remove("warn");stage.classList.remove("singleSource");el("soloSource").setAttribute("aria-pressed","false");el("mediaRows").replaceChildren();put("mediaSummary","");show("mediaDetails",false);
  closeStation();
  batch++;clearPixels();studies=[];notify("");put("summary","");put("bNote","");
  for(const id of ["study","series","other"])sel(id).replaceChildren();
  for(const id of ["confirmT1","confirmB","consent"])inp(id).checked=false;
  inp("files").value=inp("folder").value="";sel("method").value="base";sel("diff").value="abs";sel("gain").value="10";
  enableImport();show("case",false);show("welcome",true);show("clear",false);
  put("tip","支持多选和无扩展名文件 · 可将文件拖到此处");
}
el("clear").onclick=el("replace").onclick=()=>{if(canLeave()&&center.canClear())reset();};
window.addEventListener("pagehide",reset);
async function ingest(files:File[]){
  if(!inp("consent").checked){notify("请先确认影像已去标识");return;}
  if(!files.length||!canLeave()||!center.canClear())return;
  reset();const id=batch;
  show("clear",true);put("tip","正在本机检查文件与压缩包…");
  let result:Awaited<ReturnType<typeof readMedia>>;
  try{
   result=await readMedia(files,(i,total)=>{
    if(id!==batch)throw Error("cancel");
    if(i%8===0)put("tip","正在本机核验文件 "+(i+1)+" / "+total);
   });
  }catch(e){if(id===batch){notify(reason(e));put("tip","未载入，请核对所选文件。");}return;}
  if(id!==batch)return;
  studies=result.studies;
  const rows=studies.flat(),usable=rows.filter(s=>!s.issue),count=usable.reduce((n,s)=>n+s.items.length,0)+result.two.reduce((n,f)=>n+f.frames,0);
  const blocked=rows.filter(s=>s.issue);
  if(blocked.length)for(const s of rows)s.partial=true;
  const summary="已读 "+result.seen+" / "+result.count+" 份 · 可显示 "+count+" 帧";
  const detail=[result.summary,...new Set(blocked.map(s=>s.issue))].filter(Boolean).join(" · ");
  if(!count){
    put("tip","未载入任何影像");notify(result.indices&&!result.count?"DICOMDIR 仅为索引，请选择包含原片的整层目录或 ZIP。":detail||"没有可调阅的影像");return;
  }
  center.register(usable,result.two);
  const add=(title:string,body:string)=>{
   const row=document.createElement("section"),name=document.createElement("strong"),desc=document.createElement("div");
   name.textContent=title;desc.textContent=body;row.append(name,desc);el("mediaRows").append(row);
  };
  studies.forEach((sets,i)=>sets.forEach(s=>{
   const m=s.items[0];let grid="仅逐层";
   try{const g=stackGrid(s);grid="可三维 · "+g.mm.map(renderNumber).join(" × ")+" mm";}catch(e){if(s.items.length>1)grid+=" · "+reason(e);}
   add("检查 "+(i+1)+"　"+label(s),[s.issue?"已拦截":grid,[...new Set(s.items.map(t=>t.syntaxName))].join(" / "),m.enhancedFrame?"逐帧坐标":"",s.items.some(t=>t.lossy)?"有损或无损性未核实":"",m.supplemental?"仅灰度，不显示补充伪彩色":"",s.partial?"批次不全，禁用回传":""].filter(Boolean).join(" · "));
  }));
  for(const m of result.two)add(m.mod+"　"+m.frames+" 帧",m.syntaxName+" · 二维参考，在「影像清单」查看"+(m.lossy?" · 有损或待核":""));
  put("mediaSummary",summary+(detail?"\n"+detail:""));show("mediaDetails",true);
  if(!usable.length){
    put("tip","已载入二维影像。可通过右上角影像清单再次打开。");center.showOnly(summary+"\n"+detail);return;
  }
  put("summary",summary+(result.two.length?" · 另有二维影像":"")+(blocked.length||result.bad?" · 存在拒读　"+detail.slice(0,85):""));
  for(const [i,a] of studies.entries()){
    const opt=new Option("检查 "+(i+1)+" · "+a.length+" 组",String(i));
    opt.disabled=a.every(s=>s.issue!=="");sel("study").add(opt);
  }
  sel("study").selectedIndex=studies.findIndex(a=>a.some(s=>!s.issue));
  show("welcome",false);show("case",true);chooseStudy();
}
el("mediaDetails").onclick=()=>el<HTMLDialogElement>("mediaDialog").showModal();
el("closeMedia").onclick=()=>el<HTMLDialogElement>("mediaDialog").close();
for(const id of ["files","folder"])inp(id).onchange=()=>void ingest(Array.from(inp(id).files??[]));
document.ondragover=e=>e.preventDefault();
document.ondrop=e=>{
  e.preventDefault();
  if(document.querySelector("dialog[open]"))return;
  if(inStation()){notify("请先清空当前检查再导入",true);return;}
  if(!el("case").hidden||center.hasEntries()){notify("当前影像已保留。请从影像清单追加，或清空后再导入。",true);return;}
  void ingest(Array.from(e.dataTransfer?.files??[]));
};
function label(s:Series){
  const m=s.items[0];
  return s.ordinal+" · "+m.modality+" · "+s.items.length+" 层"+(Number.isFinite(m.echo)?" · TE "+renderNumber(m.echo)+" ms":"")+
    (m.phase!=null?" · 时相 "+m.phase:"")+(m.enhancedFrame?" · 多帧":"")+(m.derived?" · 派生":"")+(s.issue?" · 拒绝 "+s.issue:"");
}
function chooseStudy(){
  clearPixels();sel("series").replaceChildren();
  for(const [i,s] of series().entries()){
    const option=new Option(label(s),String(i));option.disabled=!!s.issue;sel("series").add(option);
  }
  sel("series").selectedIndex=series().findIndex(s=>!s.issue);chooseSeries();
}
function chooseSeries(){
  clearPixels();const a=current();windowPending=true;
  inp("width").value=inp("center").value="";
  inp("confirmT1").checked=inp("confirmB").checked=false;sel("method").value="base";
  sel("other").replaceChildren(new Option("未提供",""));
  for(const [i,b] of series().entries())if(b!==a){
    const why=pairIssue(a,b),opt=new Option(label(b)+(why?" · 禁配 "+why:""),String(i));
    opt.disabled=!!why;sel("other").add(opt);
  }
  inp("slice").max=String(a.items.length);inp("slice").value=String(1+Math.floor(a.items.length/2));
  inp("zoom").value="100";panX=panY=0;void refresh();
}
sel("study").onchange=chooseStudy;sel("series").onchange=chooseSeries;
sel("other").onchange=()=>{inp("confirmB").checked=false;void refresh();};
sel("method").onchange=()=>{inp("confirmT1").checked=false;void refresh();};
for(const id of ["confirmB","confirmT1"])inp(id).onchange=()=>void refresh();
el("recompute").onclick=()=>void refresh();

type PanelKey="a"|"b"|"x"|"c"|"d";
type Panel={key:PanelKey;canvas:HTMLCanvasElement;title:HTMLElement;sub:HTMLElement;msg:HTMLElement;view:HTMLElement};
let panels:Panel[]=[];
function makePanel(key:PanelKey,letter:string,name:string,caption:string,o:readonly number[]){
  const wrap=document.createElement("article");wrap.className="panel";wrap.id="panel-"+key;
  const h=document.createElement("div");h.className="panelTitle";
  const badge=document.createElement("b");badge.textContent=letter;
  const title=document.createElement("span"),sub=document.createElement("span");
  title.textContent=name;sub.textContent=caption;h.append(badge,title,sub);
  const view=document.createElement("div");view.className="viewport";
  const canvas=document.createElement("canvas");canvas.id="img-"+key;canvas.setAttribute("aria-label",name);view.append(canvas);
  const msg=document.createElement("span");msg.className="msg";view.append(msg);
  const dirs=[o.slice(0,3),o.slice(3)];
  for(const [i,k] of ["w","n","e","s"].entries()){
    const hint=document.createElement("i");hint.className=k;hint.textContent=compass(dirs[i%2],i<2?-1:1);view.append(hint);
  }
  wrap.append(h,view);stage.append(wrap);panels.push({key,canvas,title,sub,msg,view});
  stage.dataset.count=String(panels.length);
}
function layout(m:Meta,b:Meta|undefined){
  const mode=modelMode(),o=mode?[1,0,0,0,1,0]:m.orientation;
  makePanel("a","A","导入原片 · 原方向",m.derived?"派生 · 仅重算验证":m.original?"原始序列":"来源待核",m.orientation);
  if(b)makePanel("b","B","同次厂商序列",Number.isFinite(b.echo)?"TE "+renderNumber(b.echo)+" ms":"已人工核实",b.orientation);
  if(mode)makePanel("x","A′","模型实际输入","128² · 放射学显示",o);
  makePanel("c","C",mode?"运动模型":"高斯平滑",mode?"模型 · 128²":"3×3 · 非 AI",o);
  makePanel("d","D","差异",mode?"C − A′":"C − A",o);
}
function isNorm(k:PanelKey){return modelMode() && k!=="a" && k!=="b";}
function fit(){
  put("percent",inp("zoom").value+"%");
  for(const {view,canvas,key} of panels){
    if(!source)continue;
    const [dy,dx]=isNorm(key)?[1,1]:source.spacing;
    const w=canvas.width*dx,h=canvas.height*dy;
    const ratio=Math.min((view.clientWidth-28)/w,(view.clientHeight-28)/h)*Number(inp("zoom").value)/100;
    canvas.style.width=w*ratio+"px";canvas.style.height=h*ratio+"px";
    canvas.style.transform="translate(-50%,-50%) translate("+panX+"px,"+panY+"px)";
  }
}
new ResizeObserver(fit).observe(stage);
function base(){return modelMode()?result?.input:source?.pixels;}
function processed(){return modelMode()?result?.output:baseline;}
function pixelsFor(k:PanelKey) {
  if(k==="a")return source?.pixels;
  if(k==="b")return second?.pixels;
  if(k==="x")return result?.input;
  if(k==="c"&&(manual||flashing)&&processed())return base();
  return processed();
}
// Native model arrays increase towards R and A. Rotate for display only.
// The same involution maps a displayed pixel back to the model's RAS grid.
function rotatedIndex(i:number,n:number,model:boolean){return model?n-1-i:i;}
function draw(only?:PanelKey){
  if(!source)return;
  const m=meta();
  for(const {key,canvas,title,sub,msg} of panels){
    if(only&&key!==only)continue;
    const p=pixelsFor(key),norm=isNorm(key),src=key==="b"?second:source;
    const w=norm?128:source.cols,h=norm?128:source.rows;
    canvas.width=w;canvas.height=h;
    if(key==="c")title.textContent=manual||flashing?(norm?"处理前 · A′":"原片 · A"):(norm?"运动模型":"高斯平滑");
    if(key==="d")sub.textContent=(sel("diff").value==="abs"?"绝对值":"暖增 / 蓝减")+" ×"+sel("gain").value;
    if(!p||!src){msg.textContent="暂无结果";continue;}
    msg.textContent="";
    const ctx=canvas.getContext("2d",{alpha:false})!,img=ctx.createImageData(w,h),rgba=img.data;
    const ref=base(),gain=Number(sel("gain").value)/(norm?1:win.width),signed=sel("diff").value==="signed";
    for(let i=0;i<p.length;i++){
      const k=rotatedIndex(i,p.length,norm)*4;rgba[k+3]=255;
      if(!norm&&!src.valid[i])continue;
      if(key==="d"){
        const delta=(p[i]-ref![i])*gain,lum=Math.min(1,Math.abs(delta))*255;
        rgba[k]=signed&&delta<0?lum*0.19:lum;rgba[k+1]=signed?lum*0.58:lum;rgba[k+2]=signed&&delta>0?lum*0.22:lum;
      }else{
        const lum=norm?Math.round(255*p[i]):grey(p[i],win.width,win.center,m.voi,m.invert);
        rgba[k]=rgba[k+1]=rgba[k+2]=lum;
      }
    }
    ctx.putImageData(img,0,0);
  }
  fit();
}
function setWindow(w:number,c:number){
  if(!Number.isFinite(w)||!Number.isFinite(c)||w<(meta().voi==="LINEAR"?1:0.001))return;
  win={width:w,center:c};inp("width").value=String(w);inp("center").value=String(c);draw();
}
function originalWindow(){
  if(!source)return;const m=meta();
  if(m.width && m.center!==null && m.width>=(m.voi==="LINEAR"?1:0.001))setWindow(m.width,m.center);
  else {const a=autoWindow(source);setWindow(a.width,a.center);}
}
el("soloSource").onclick=()=>{
 const on=stage.classList.toggle("singleSource");el("soloSource").setAttribute("aria-pressed",String(on));fit();
};
sel("windowSet").onchange=()=>{
 const q=meta().windows[sel("windowSet").selectedIndex];if(source&&q)setWindow(q.width,q.center);
};
el("sourceWindow").onclick=()=>{sel("windowSet").selectedIndex=0;originalWindow();};
el("autoWindow").onclick=()=>{if(source){const w=autoWindow(source);setWindow(w.width,w.center);}};
for(const id of ["width","center"])inp(id).onchange=()=>{
  if(!source)return;setWindow(inp("width").valueAsNumber,inp("center").valueAsNumber);
  inp("width").value=String(win.width);inp("center").value=String(win.center);
};
for(const id of ["gain","diff"])sel(id).onchange=()=>draw("d");

async function refresh() {
  clearPixels();
  const r=revision,ctrl=request=new AbortController();
  if(!studies.length)return;
  const a=current(),m=meta(),b=chosenB(),mode=modelMode(),why=mode?motionIssue(a):"";
  const mismatch=b?pairIssue(a,b):"";
  const paired=b && !mismatch && inp("confirmB").checked?b.items[idx()]:undefined;
  show("attestB",!!b&&!mismatch);show("attestT1",mode&&!why);
  put("bNote",mismatch?"B 拒绝 · "+mismatch:paired?"B 已核对整组网格":b?"B 待核实来源":"B 未提供");
  put("layer",(idx()+1)+" / "+a.items.length);
  el<HTMLButtonElement>("prev").disabled=idx()===0;el<HTMLButtonElement>("next").disabled=idx()===a.items.length-1;
  const presets=sel("windowSet"),selected=presets.selectedIndex;
  presets.replaceChildren(...m.windows.map(({width,center},i)=>new Option("原窗 "+(i+1)+"　"+width+" / "+center,String(i))));
  if(!windowPending&&selected>=0&&selected<m.windows.length)presets.selectedIndex=selected;
  show("windowSet",m.windows.length>1);
  put("geometry",m.modality+" · "+m.syntaxName+(m.enhancedFrame?" · 源帧 "+(m.frameIndex+1):"")+(m.lossy?" · 有损或待核":"")+(m.supplemental?" · 仅灰度":"")+" · "+m.cols+" × "+m.rows+" · "+m.bits+" 位"+(m.signed?"有符号":"无符号")+
    " · ×"+renderNumber(m.slope)+(m.intercept<0?" − ":" + ")+renderNumber(Math.abs(m.intercept))+
    " "+(m.unit==="HU"?"HU":m.unit==="relative"?"相对值":"重标度值")+" · 间距 "+m.spacing.map(renderNumber).join(" × ")+
    " mm · 法向 "+renderNumber(m.loc)+" mm"+(m.index===null?"":"（实例 "+m.index+"）"));
  status("正在解码当前层…");layout(m,paired);
  try{
    const frame=await decode(m,r);
    if(r!==revision)return;
    source=frame;
    // A newer layer may have superseded the first read before its window was initialized.
    if(windowPending){originalWindow();windowPending=false;}else draw();
    if(paired){
      try{const other=await decode(paired,r);if(r!==revision)return;second=other;draw("b");}
      catch(e){if(r!==revision)return;put("bNote","B 未显示 · "+reason(e));}
    }
    if(mode){
      if(why){status(why,true);return;}
      if(!inp("confirmT1").checked){status("请核实本序列为正轴位、非增强脑 T1 幅度像后勾选。未运行推理。",true);return;}
      status("正在用当前层像素推理 · 本机 CPU…");
      await new Promise<void>(resolve=>setTimeout(resolve,100));
      if(r!==revision)return;
      const output=await infer(frame,m,ctrl.signal);
      if(r!==revision)return;result=output;
    }else baseline=smooth(frame);
    const orig=base()!,out=processed()!;
    const [inputHash,outputHash]=await Promise.all([shaFloat(orig),shaFloat(out)]);
    if(r!==revision)return;
    draw("x");draw("c");draw("d");el<HTMLButtonElement>("blink").disabled=false;
    const proof=el("proof");
    Object.assign(proof.dataset,{mode:mode?"motion":"base",inputSha256:inputHash,outputSha256:outputHash,
      sourceSha256:m.pixelHash,request:String(r),rows:String(mode?128:m.rows),cols:String(mode?128:m.cols)});
    const prefix=m.derived?"派生图仅作重算验证 · ":"";
    if(result){
      proof.dataset.dose=String(result.dose);proof.dataset.model=result.model;
      status(prefix+"模型 · A′ / C / D 屏左 R、屏上 A · 平均绝对变化 "+result.dose.toFixed(6)+"（归一化）");
    }else status(prefix+"本层已重算 · 滚轮翻层，Shift + 滚轮缩放，空格看原片");
    proof.textContent="SHA-256　"+inputHash.slice(0,12)+" → "+outputHash.slice(0,12);
    proof.title="输入 "+inputHash+"\n输出 "+outputHash;
  }catch(e){
    if(r!==revision)return;
    baseline=result=undefined;draw();status(reason(e),true);
  }
}
function step(by:number){
  if(!studies.length)return;
  const i=Math.max(0,Math.min(current().items.length-1,idx()+by));
  if(i===idx())return;inp("slice").value=String(i+1);void refresh();
}
el("prev").onclick=()=>step(-1);el("next").onclick=()=>step(1);
inp("slice").oninput=()=>void refresh();inp("zoom").oninput=fit;
el("fit").onclick=stage.ondblclick=()=>{panX=panY=0;inp("zoom").value="100";fit();};
stage.addEventListener("wheel",e=>{
  if(!e.deltaY)return;e.preventDefault();
  if(e.shiftKey||e.ctrlKey||e.metaKey){inp("zoom").value=String(+inp("zoom").value-Math.sign(e.deltaY)*10);fit();}
  else step(Math.sign(e.deltaY));
},{passive:false});
let drag:{x:number,y:number,id:number}|undefined;
stage.onpointerdown=e=>{
  if(e.button!==0)return;
  drag={x:e.clientX-panX,y:e.clientY-panY,id:e.pointerId};stage.setPointerCapture(e.pointerId);
};
stage.onlostpointercapture=()=>{drag=undefined;};
stage.onpointermove=e=>{
  if(drag&&drag.id===e.pointerId){panX=e.clientX-drag.x;panY=e.clientY-drag.y;fit();return;}
  if(!source)return;
  const panel=panels.find(p=>p.canvas===e.target);
  if(!panel)return;
  const {canvas,key}=panel,rect=canvas.getBoundingClientRect();
  const x=Math.floor((e.clientX-rect.left)*canvas.width/rect.width),y=Math.floor((e.clientY-rect.top)*canvas.height/rect.height);
  if(x<0||y<0||x>=canvas.width||y>=canvas.height)return;
  const n=isNorm(key),i=rotatedIndex(y*canvas.width+x,canvas.width*canvas.height,n);
  let text=(x+1)+", "+(y+1)+"　";
  if(!n)text+=source.valid[i]?"A "+renderNumber(source.pixels[i])+(second?.valid[i]?"　B "+renderNumber(second.pixels[i]):""):"填充区";
  if(processed() && (n||(!modelMode()&&source.valid[i]))){
    if(n)text+="A′ "+renderNumber(base()![i]);
    text+="　C "+renderNumber(processed()![i])+"　Δ "+renderNumber(processed()![i]-base()![i]);
  }
  put("probe",text);
};
stage.onpointerleave=()=>put("probe","悬停查看像素值");
el("blink").onclick=()=>{
  if(!processed())return;
  if(blinkTimer){stopBlink();draw("c");return;}
  el("blink").setAttribute("aria-pressed","true");put("blink","停止闪烁");
  flashing=true;draw("c");blinkTimer=window.setInterval(()=>{flashing=!flashing;draw("c");},800);
};
document.onkeydown=e=>{
  if(inStation()||!studies.length||document.querySelector("dialog[open]")||e.altKey||e.metaKey||e.ctrlKey||
    (e.target instanceof HTMLInputElement && e.target.type==="number")||e.target instanceof HTMLSelectElement)return;
  if(["ArrowUp","ArrowLeft","ArrowRight","ArrowDown"].includes(e.key)){
    if(e.target===inp("zoom")||e.target===inp("slice"))return;
    e.preventDefault();step(["ArrowUp","ArrowLeft"].includes(e.key)?-1:1);
  }
  if(e.code==="Space"&&processed()&&!(e.target instanceof HTMLInputElement && e.target.type==="checkbox")){
    e.preventDefault();if(!manual){manual=true;draw("c");}
  }
};
function release(){manual=false;draw("c");}
document.onkeyup=e=>{if(!inStation()&&e.code==="Space")release();};
window.onblur=()=>{stopBlink();draw("c");};
const center=setupCenter({onRevision:previous=>{
  if(studies.some(rows=>rows.includes(previous))){
   put("centerOpen","影像清单 · 主窗仍为旧版");el("centerOpen").classList.add("warn");
  }
 },pause:()=>{stopBlink();suspendStation();},canLeave,launch:s=>{
  closeStation();batch++;clearPixels();notify("");studies=[[s]];
  put("centerOpen","影像清单");el("centerOpen").classList.remove("warn");
  el("mediaRows").replaceChildren();put("mediaSummary","");show("mediaDetails",false);sel("study").replaceChildren(new Option("当前检查 · 1 组","0"));
  put("summary","清单调入 "+s.items.length+" 张"+(s.partial?" · 该批有拒读":""));
  show("clear",true);show("welcome",false);show("case",true);chooseStudy();el("volOpen").click();
}});
reset();
window.addEventListener("beforeunload",event=>{
  if(center.dirty()){event.preventDefault();event.returnValue=true;}
});
setupPortal(current,ingest,center.append);
setupStation({series:()=>{stopBlink();return current();},reset,notify});
