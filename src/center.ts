import {readMedia,why} from "./media.ts";
import {flatPixels,flatFrame,type Flat} from "./flat.ts";
import {decode,grey,autoWindow,demand,compass,type Meta,type Series} from "./dicom.ts";
import {stackGrid} from "./volume.ts";
import {planAppend,stackID} from "./append.ts";
import {hms} from "./markup.ts";

type XY=[number,number];
type Rule={a:XY;b:XY};
type Entry={edited?:boolean;rulers?:Map<number,Rule[]>;mod:string;study:string;id:string;series?:Series;flat?:Flat;file?:File;size:number;status:string;pin?:number;ms:number;thumb?:HTMLCanvasElement};
type Frame={raster:HTMLCanvasElement;aspect:number;flat?:Awaited<ReturnType<typeof flatFrame>>;ct?:Awaited<ReturnType<typeof decode>>;meta?:Meta};
type Slot={matrix?:DOMMatrix;anchor?:XY;entry?:Entry;i:number;zoom:number;x:number;y:number;rotation:number;flip:boolean;up:boolean;inv:boolean;frame?:Frame;ticket:number;wc:number;ww:number;pending:boolean};
function lengthLabel(e:Entry,i:number,{a,b}:Rule){
 const spacing=e.series?.items[i].spacing??(e.flat&&["DX","CR","MG"].includes(e.mod)?e.flat.spacing:undefined);
 const d=Math.hypot((b[0]-a[0])*(spacing?.[1]??1),(b[1]-a[1])*(spacing?.[0]??1));
 return d.toFixed(2)+(spacing?e.flat?" mm 投影":" mm":" px");
}
const blank=():Slot=>({i:0,zoom:1,x:0,y:0,rotation:0,flip:false,up:false,inv:false,ticket:0,wc:0,ww:0,pending:false});
const el=(id:string)=>document.getElementById(id)!;
const input=(id:string)=>el(id) as HTMLInputElement;
const select=(id:string)=>el(id) as HTMLSelectElement;
const text=(id:string,s:string)=>{el(id).textContent=s;};
const disabled=(id:string,d:boolean)=>{input(id).disabled=d;};
const dialog=el("centerDialog") as HTMLDialogElement,grid=el("deskGrid");
const clamp=(x:number,a:number,b:number)=>Math.min(b,Math.max(a,x));
const press=(id:string,d: boolean)=>el(id).setAttribute("aria-pressed",String(d));
function ctPixels(f:Frame,w:number,c:number){
 const source=f.ct!,m=f.meta!,ctx=f.raster.getContext("2d")!;
 const image=ctx.createImageData(m.cols,m.rows),b=image.data;
 for(let k=0,i=0;i<source.pixels.length;i++,k+=4){
  const x=source.valid[i]?grey(source.pixels[i],w,c,m.voi,m.invert):0;
  b[k]=b[k+1]=b[k+2]=x;b[k+3]=255;
 }
 ctx.putImageData(image,0,0);
}
async function frame(entry:Entry,i:number){
 const raster=document.createElement("canvas"),ctx=raster.getContext("2d")!;
 const f:Frame={raster,aspect:1};
 if(entry.series){
  const m=f.meta=entry.series.items[i];f.ct=await decode(m,i);
  raster.width=m.cols;raster.height=m.rows;f.aspect=m.spacing[0]/m.spacing[1];
 }else if(entry.flat){
  const m=entry.flat,b=await flatFrame(m,i);
  f.flat=b;f.aspect=m.aspect;raster.width=m.w;raster.height=m.h;ctx.putImageData(new ImageData(b.rgba,m.w,m.h),0,0);
 }else{
  const img=await createImageBitmap(entry.file!);
  try{demand(img.width*img.height<=16777216,"参考图过大");
   raster.width=img.width;raster.height=img.height;ctx.drawImage(img,0,0);
  }finally{img.close();}
 }
 return f;
}
export function syncOK(a:Series,b:Series){
 const x=a.items[0],y=b.items[0];
 return !!x.frame&&x.frame===y.frame&&x.identity===y.identity&&x.study===y.study&&x.modality===y.modality&&x.unit===y.unit&&
  !a.issue&&!b.issue&&!a.partial&&!b.partial&&a.items.length===b.items.length&&a.items.every((m,i)=>{
   const t=b.items[i];
   return !m.localizer&&!t.localizer&&m.rows===t.rows&&m.cols===t.cols&&
   m.spacing.every((v,k)=>Math.abs(t.spacing[k]-v)<1e-6)&&m.orientation.every((v,k)=>Math.abs(t.orientation[k]-v)<1e-6)&&
   Math.hypot(...m.position.map((v,k)=>t.position[k]-v))<Math.min(.05,...m.spacing.map(v=>.1*v));
  });
}
export function setupCenter(opts:{onRevision:(prior:Series)=>void;pause:()=>void;canLeave:()=>boolean;launch:(series:Series)=>void}){
 let entries:Entry[]=[],studies:string[]=[],slots=[blank(),blank(),blank(),blank()],active=0,n=2,linked=false;
 let measuring=false,version=0,cine=0,clock=0,since=0,busy=false,thumbVersion=0;
 const log:string[]=[];
 let sequence=0;
 function receipt(value:string){
  log.unshift("第 "+(++sequence)+" 批 · "+value);
  if(log.length>16)log.pop();
  text("deskReceipts",log.join("\n\n"));el("deskHistory").hidden=false;el("deskReceipts").scrollTop=0;
 }
 const current=()=>slots[active];
 const number=(e:Entry)=>entries.indexOf(e)+1;
 const title=(e:Entry)=>"检查 "+(studies.indexOf(e.study)+1)+" · "+e.mod+" #"+number(e)+(e.series?.items.some(x=>x.lossy)||e.flat?.lossy?" · 有损或待核":"")+(e.series?.partial?" · 批次有拒读":"");
 const notice=(s:string)=>{text("deskNotice",s);el("deskNotice").scrollTop=0;};
 function accrue(){
  const now=performance.now(),s=current();
  if (since&&s.entry&&s.frame)s.entry.ms+=now-since;
  since=dialog.open&&!document.hidden&&s.frame?now:0;
 }
 function stop(){clearInterval(cine);cine=0;text("deskCine","▶ 播放");}
 function unlink(){linked=false;press("deskSync",false);}
 function controls(){
  const s=current(),e=s.entry;
  for(const id of ["deskPin","deskStatus","deskInverse","deskReset","deskFlip","deskUp","deskRotate"])disabled(id,!e);
  for(const id of ["deskCine","deskSlice","deskPrev","deskNext"])disabled(id,!e||e.size<2);
  disabled("deskMeasure",!e||!s.frame);disabled("deskErase",!s.anchor&&!e?.rulers?.get(s.i)?.length);disabled("deskLengths",!entries.some(e=>e.rulers?.size));
  disabled("deskJump",e?.pin===undefined); disabled("deskExport",!entries.length);
  disabled("deskLaunch",!e?.series||e.size<2||busy);disabled("deskPrint",!slots.slice(0,n).some(s=>s.frame));
  disabled("deskSync",n===1);disabled("deskPacs",busy);disabled("deskFiles",busy);disabled("deskFolder",busy);
  select("deskStatus").value=e?.status??"待阅";
  input("deskSlice").max=String(e?.size||1);input("deskSlice").value=String(s.i+1);
  text("deskIndex",e?(s.i+1)+" / "+e.size+"　"+hms(e.ms):"—");
  text("deskTotal",studies.length+" 检查 · "+entries.length+" 组");
  const flat=e?.flat;
  text("deskHint",measuring?"在图内依次点两次。测距随图像翻转、旋转和缩放。投影距离受放大率影响，未校准时只给像素。切换前请导出。":flat?flat.syntaxName+" · "+flat.w+" × "+flat.h+(flat.frames>1?(flat.interval?" · 按标称帧时预览":" · 非原速预览"):"")+(flat.rgb?"":" · 右拖调窗")+" · 仅二维参考，不推算三维位置。":linked?"同位联动 · 当前组已按检查、参考系与逐层坐标核对。组织仍可能因运动错位。":
   "各窗独立 · 先选窗，再点左侧序列。并排不代表同一患者或已配准。滚轮翻片，Shift + 滚轮缩放，拖动平移，灰度图右拖调窗。");
 }
 function render(k:number){
  if(k>=n||!dialog.open)return;
  const box=grid.children[k] as HTMLElement;if(!box)return;
  const c=box.querySelector("canvas")!,s=slots[k],e=s.entry,f=s.frame;
  const w=c.clientWidth,h=c.clientHeight;if(!w||!h)return;
  const d=Math.min(2,devicePixelRatio||1);c.width=Math.round(w*d);c.height=Math.round(h*d);
  const ctx=c.getContext("2d")!;ctx.scale(d,d);
  box.classList.toggle("active",k===active);
  box.querySelector(".deskTitle")!.textContent=String.fromCharCode(65+k)+"   /   "+(e?title(e)+"　"+(s.i+1)+" / "+e.size+
   (s.flip?" · 左右翻转":"")+(s.up?" · 上下翻转":"")+(s.rotation?" · 顺转 "+s.rotation*90+"°":"")+(s.inv?" · 反色":"")+
   (s.ww?" · W "+Math.round(s.ww)+" L "+Math.round(s.wc):"")+(e.series?"":" · 二维参考"):"空窗");
  ctx.font="13px system-ui";ctx.textAlign="center";ctx.fillStyle="#94b1c5";
  if(!f){ctx.fillText(e?s.pending?"调阅中…":"解码失败，停止显示":"选中此窗后点左侧序列",w/2,h/2);return;}
  const W=f.raster.width,H=f.raster.height*f.aspect,rot=s.rotation%2;
  const scale=Math.min((w-14)/(rot?H:W),(h-14)/(rot?W:H))*s.zoom;
  ctx.save();ctx.translate(w/2+s.x,h/2+s.y);ctx.scale(s.flip?-1:1,s.up?-1:1);
  ctx.rotate(s.rotation*Math.PI/2);
  if(s.inv)ctx.filter="invert(100%)";
  ctx.drawImage(f.raster,-W*scale/2,-H*scale/2,W*scale,H*scale);
  const matrix=s.matrix=ctx.getTransform().translate(-W*scale/2,-H*scale/2).scale(scale,scale*f.aspect);
  ctx.restore();
  const screen=(p:XY):XY=>{const q=matrix.transformPoint({x:p[0]+.5,y:p[1]+.5});return [q.x/d,q.y/d];};
  ctx.save();ctx.lineWidth=1.6;ctx.fillStyle=ctx.strokeStyle="#ffe795";ctx.shadowColor="black";ctx.shadowBlur=4;
  for(const r of e?.rulers?.get(s.i)??[]){
   const a=screen(r.a),b=screen(r.b);ctx.beginPath();ctx.moveTo(...a);ctx.lineTo(...b);ctx.stroke();
   for(const [x,y] of [a,b])ctx.fillRect(x-2,y-2,4,4);
   ctx.fillText(lengthLabel(e!,s.i,r),clamp((a[0]+b[0])/2,54,w-54),clamp((a[1]+b[1])/2-8,17,h-8));
  }
  if(s.anchor){const [x,y]=screen(s.anchor);ctx.beginPath();ctx.arc(x,y,4,0,Math.PI*2);ctx.fill();}
  ctx.restore();
  box.querySelector(".deskTitle")!.textContent+=e?.rulers?.get(s.i)?.length?" · "+lengthLabel(e,s.i,e.rulers.get(s.i)!.at(-1)!):"";
  if(f.meta){
   const dir=f.meta.orientation,labels=[compass(dir.slice(0,3)),compass(dir.slice(3)),compass(dir.slice(0,3),-1),compass(dir.slice(3),-1)];
   const points=[[w-18,h/2],[w/2,h-12],[18,h/2],[w/2,17]];
   ctx.shadowBlur=4;ctx.shadowColor="black";ctx.fillStyle="#e7f1fa";
   labels.forEach((l,i)=>{let t=(i+s.rotation)%4;if(s.flip&&t%2===0)t=2-t;if(s.up&&t%2===1)t=4-t;
    const [x,y]=points[t];ctx.fillText(l,x,y);});
  }
 }
 async function load(k:number,index:number){
  const s=slots[k],e=s.entry;if(!e)return;
  if(e.status==="待阅"){e.status="阅中";list();}
  if(k===active)accrue();
  s.anchor=undefined;s.matrix=undefined;const id=++s.ticket;s.i=clamp(index,0,e.size-1);s.frame=undefined;s.pending=true;render(k);controls();
  try{
   const f=await frame(e,s.i);
   if (!dialog.open||slots[k]!==s||s.ticket!==id)return;
   if(f.ct){
    if(!s.ww){
     const m=f.meta!,win=m.width&&m.width>=1&&m.center!==null?{width:m.width,center:m.center}:autoWindow(f.ct);
     s.ww=win.width;s.wc=win.center;
    }
    ctPixels(f,s.ww,s.wc);
   }
   if(e.flat&&f.flat?.data){
    if(!s.ww){s.ww=f.flat.w!;s.wc=f.flat.c!;}
    f.raster.getContext("2d")!.putImageData(new ImageData(flatPixels(e.flat,f.flat.data,s.ww,s.wc),e.flat.w,e.flat.h),0,0);
   }
   s.frame=f;if(k===active){since=0;accrue();}
  }catch{if(slots[k]===s&&s.ticket===id){stop();unlink();notice("解码失败，当前帧已清空");}}
  finally{if(s.ticket===id&&slots[k]===s&&dialog.open){s.pending=false;render(k);controls();}}
 }
 function step(i:number){if(linked){for(let k=0;k<n;k++)void load(k,i);}else void load(active,i);}
 function choose(k:number){
  if(active===k)return;
  stop();accrue();slots[active].anchor=undefined;const old=active;active=k;since=0;accrue();render(old);render(k);controls();list();
 }
 function mount(e:Entry){
  stop();unlink();accrue();since=0;slots[active]={...blank(),entry:e};
  if(e.status==="待阅")e.status="阅中";void load(active,e.pin??Math.floor(e.size/2));list();
 }
 function list(){
  const root=el("deskItems");root.replaceChildren();const mod=select("deskMod").value;
  const values=new Set(entries.map(x=>x.mod));
  select("deskMod").replaceChildren(new Option("全部模态",""),...[...values].map(m=>new Option(m,m)));
  if(values.has(mod))select("deskMod").value=mod;
  const state=select("deskFilter").value;
  for(const e of entries){
   if((state&&e.status!==state)||(mod&&e.mod!==mod))continue;
   const b=document.createElement("button");b.setAttribute("aria-pressed",String(e===current().entry));
   b.onclick=()=>mount(e);
   if(!e.thumb){e.thumb=document.createElement("canvas");e.thumb.width=e.thumb.height=96;}
   b.append(e.thumb,document.createTextNode(title(e)+"\n"+e.size+" 帧 · "+e.status+(e.pin!==undefined?" ★":"")+
   (e.series&&isFinite(e.series.items[0].echo)?"\nTE "+e.series.items[0].echo:"")));
   root.append(b);
  }
 }
 async function thumbnails(){
  const id=++thumbVersion;
  for(const e of entries){
   if(id!==thumbVersion||!dialog.open)return;
   if(!e.thumb||e.thumb.dataset.ok||!e.thumb.isConnected)continue;
   try{
    const f=await frame(e,Math.floor(e.size/2));if(id!==thumbVersion||!dialog.open)return;
    if(f.ct){const a=autoWindow(f.ct);ctPixels(f,a.width,a.center);}
    const ctx=e.thumb.getContext("2d")!,w=f.raster.width,h=f.raster.height*f.aspect,r=96/Math.max(w,h);
    ctx.drawImage(f.raster,(96-w*r)/2,(96-h*r)/2,w*r,h*r);e.thumb.dataset.ok="1";
   }catch{if(id!==thumbVersion)return;}
  }
 }
 function layout(count:number){
  stop();unlink();accrue();since=0;n=count;active=Math.min(n-1,active);grid.dataset.n=String(n);grid.replaceChildren();
  for(const b of document.querySelectorAll<HTMLButtonElement>("[data-hang]"))b.setAttribute("aria-pressed",String(Number(b.dataset.hang)===n));
  for(let k=0;k<n;k++){
   const box=document.createElement("div");box.className="deskPane";
   const header=document.createElement("div");header.className="deskTitle";
   const c=document.createElement("canvas");box.append(header,c);grid.append(box);
   box.onclick=()=>choose(k);c.oncontextmenu=e=>e.preventDefault();
   c.onwheel=e=>{
    e.preventDefault();stop();choose(k);
    if(e.shiftKey||e.ctrlKey||e.metaKey)apply(k,s=>{s.zoom=clamp(s.zoom*Math.exp(-Math.sign(e.deltaY)*.12),.3,10);});
    else step(current().i+Math.sign(e.deltaY));
   };
   let drag:{x:number;y:number;window:boolean}|undefined;
   c.onpointerdown=e=>{choose(k);stop();
    if(measuring&&e.button===0){
     const s=slots[k],f=s.frame,entry=s.entry;
     if(!s.matrix||!f||!entry||s.pending)return;
     const rect=c.getBoundingClientRect(),q=s.matrix.inverse().transformPoint({x:(e.clientX-rect.left)*c.width/rect.width,y:(e.clientY-rect.top)*c.height/rect.height});
     if(!(q.x>=0&&q.y>=0&&q.x<f.raster.width&&q.y<f.raster.height))return;
     // Pixel centers are integer image coordinates. Preserve fractions through display transforms.
     const p:XY=[clamp(q.x-.5,0,f.raster.width-1),clamp(q.y-.5,0,f.raster.height-1)];
     if(s.anchor){
      entry.rulers??=new Map();const lines=entry.rulers.get(s.i)??[];
      if(lines.length<100){lines.push({a:s.anchor,b:p});entry.rulers.set(s.i,lines);}else notice("此帧已达 100 条，请先导出");
      s.anchor=undefined;
     }else s.anchor=p;
     render(k);controls();return;
    }
    c.setPointerCapture(e.pointerId);drag={x:e.clientX,y:e.clientY,window:e.button===2};};
   c.onpointermove=e=>{
    if(!drag)return;const dx=e.clientX-drag.x,dy=e.clientY-drag.y,win=drag.window;drag.x=e.clientX;drag.y=e.clientY;
    apply(k,s=>{if(win&&(s.frame?.ct||s.frame?.flat?.data)){s.ww=clamp(s.ww*Math.exp(dx*.006),1,1e9);s.wc+=dy*s.ww*.004;if(s.frame.ct)ctPixels(s.frame,s.ww,s.wc);
      else{const m=s.entry!.flat!;s.frame.raster.getContext("2d")!.putImageData(new ImageData(flatPixels(m,s.frame.flat!.data!,s.ww,s.wc),m.w,m.h),0,0);}}
     else if(!win){s.x+=dx;s.y+=dy;}});
   };
   c.onlostpointercapture=c.onpointercancel=()=>{drag=undefined;};
   c.ondblclick=()=>{choose(k);el("deskReset").click();};
   render(k);const s=slots[k];if(s.entry&&!s.frame)void load(k,s.i);
  }
  list();controls();accrue();void thumbnails();
 }
 function apply(k:number,fn:(s:Slot)=>void){
  for(let j=0;j<n;j++)if(linked||j===k){fn(slots[j]);render(j);}
 }
 const add=(e:Entry)=>{
  if(entries.some(x=>x.id===e.id))return false;
  if(!studies.includes(e.study))studies.push(e.study);entries.push(e);return true;
 };
 function seriesRow(s:Series){
  const m=s.items[0];return add({mod:m.modality,id:stackID(m),study:m.study,series:s,size:s.items.length,status:"待阅",ms:0});
 }
 function dirty(){return entries.some(e=>e.edited||e.pin!==undefined||e.rulers?.size);}
 function canClear(){
  return !dirty()||confirm("清空会丢失影像清单的测距、关键帧和阅片状态。需要保留时请先导出测距和清单。确定清空？");
 }
 function open(){
  if(dialog.open||!el("wait").hidden)return;opts.pause();dialog.showModal(); layout(n);
  clock=window.setInterval(()=>{accrue();controls();},500);
  notice(log[0]||"仅本次内存 · 已去标识资料\nDICOM 或 JPEG / PNG 参考图。关闭清单保留，清空工作台全部移除。");
 }
 function release(){
  if(busy)receipt("已取消，清单未改动");
  stop();accrue();measuring=false;press("deskMeasure",false);since=0;clearInterval(clock);clock=0;version++;thumbVersion++;busy=false;dialog.removeAttribute("aria-busy");
  for(const s of slots){s.ticket++;s.frame=undefined;}
  grid.replaceChildren();input("deskInput").value=input("deskDir").value="";
 }
 function close(){
  release();if(dialog.open)dialog.close();
 }
 function clear(){
  close();log.length=sequence=0;text("deskReceipts","");el("deskHistory").hidden=true;
  (el("deskHistory") as HTMLDetailsElement).open=false;entries=[];studies=[];slots=[blank(),blank(),blank(),blank()];active=0;n=2;
  select("deskMod").value=select("deskFilter").value="";list();notice("");
 }
 dialog.oncancel=e=>{e.preventDefault();close();};
 dialog.onclose=()=>{if(!dialog.open&&clock)release();};
 el("deskClose").onclick=close;el("centerOpen").onclick=open;
 document.addEventListener("visibilitychange",()=>{if(dialog.open){accrue();if(document.hidden)stop();}});
 new ResizeObserver(()=>{if(dialog.open)for(let k=0;k<n;k++)render(k);}).observe(grid);
 for(const btn of document.querySelectorAll<HTMLButtonElement>("[data-hang]"))btn.onclick=()=>layout(+btn.dataset.hang!);
 select("deskMod").onchange=select("deskFilter").onchange=()=>{list();void thumbnails();};
 select("deskStatus").onchange=()=>{const e=current().entry;if(e){e.edited=true;e.status=select("deskStatus").value;list();}};
 el("deskSync").onclick=()=>{
  stop();if(linked){unlink();controls();return;}
  const a=current().entry?.series;
  if(!a||slots.slice(0,n).some(s=>!s.entry?.series||!syncOK(a,s.entry.series))){notice("禁止联动。所有窗须为同一检查且各层网格一致的 CT 或 MR。");return;}
  if(!confirm("已核对同一病例、解剖位置和运动差异，开启同位翻片与同步操作？"))return;
  linked=true;press("deskSync",true);notice("同步翻片、平移、缩放与显示操作");step(current().i);
 };
 for(const [id,field] of [["deskFlip","flip"],["deskUp","up"],["deskInverse","inv"]] as const)el(id).onclick=()=>apply(active,s=>{s[field]=!s[field];});
 el("deskRotate").onclick=()=>apply(active,s=>{s.rotation=(s.rotation+1)%4;});
 el("deskReset").onclick=()=>apply(active,s=>{
  const k=slots.indexOf(s);slots[k]={...blank(),entry:s.entry};void load(k,s.i);
 });
 el("deskNext").onclick=()=>{stop();step(current().i+1);};el("deskPrev").onclick=()=>{stop();step(current().i-1);};
 input("deskSlice").oninput=()=>{stop();step(+input("deskSlice").value-1);};
 el("deskCine").onclick=()=>{
  if(cine){stop();return;}
  text("deskCine","Ⅱ 停止");cine=window.setInterval(()=>{
   if(!slots.slice(0,n).some(s=>s.pending)&&current().entry)step((current().i+1)%current().entry!.size);
  },current().entry?.flat?.interval||160);
 };
 el("deskMeasure").onclick=()=>{stop();measuring=!measuring;press("deskMeasure",measuring);for(const s of slots)s.anchor=undefined;controls();for(let k=0;k<n;k++)render(k);};
 el("deskErase").onclick=()=>{stop();const s=current(),count=s.entry?.rulers?.get(s.i)?.length;
  if(count&&!confirm("清除第 "+(s.i+1)+" 帧的 "+count+" 条测距？此操作无法撤销。"))return;
  s.anchor=undefined;s.entry?.rulers?.delete(s.i);controls();for(let k=0;k<n;k++)render(k);};
 el("deskLengths").onclick=()=>{
  const rows=["检查序号,清单序号,帧号,起列,起行,终列,终行,读数"];
  for(const e of entries)for(const [i,list] of e.rulers??[])for(const line of list)rows.push([studies.indexOf(e.study)+1,number(e),i+1,...line.a.map(t=>(t+1).toFixed(6)),...line.b.map(t=>(t+1).toFixed(6)),lengthLabel(e,i,line)].join(","));
  const a=document.createElement("a"),url=URL.createObjectURL(new Blob(["\ufeff"+rows.join("\n")],{type:"text/csv"}));
  a.href=url;a.download="image-measurements.csv";a.click();setTimeout(()=>URL.revokeObjectURL(url),4000);
 };
 el("deskPin").onclick=()=>{stop();const e=current().entry;if(e&&current().frame){e.pin=current().i;controls();list();}};
 el("deskJump").onclick=()=>{stop();const i=current().entry?.pin;if(i!==undefined)step(i);};
 el("deskLaunch").onclick=()=>{
  const s=current().entry?.series;if(!s||busy)return;stop();
  try{stackGrid(s);}catch{notice("不能组成立体网格，保留二维调阅");return;}
  if(!opts.canLeave())return;
  close();opts.launch(s);
 };
 el("deskPrint").onclick=()=>{stop();if(confirm("确认视图和标记不含个人信息，打开系统打印预览？"))window.print();};
 el("deskExport").onclick=()=>{
  accrue();const a=document.createElement("a");
  const data=entries.map(e=>[number(e),studies.indexOf(e.study)+1,e.mod,e.size,e.status,e.pin===undefined?"":e.pin+1,Math.floor(e.ms)].join(","));
  const href=URL.createObjectURL(new Blob(["\uFEFF序号,检查,模态,帧数,本次状态,关键帧,活动窗累计毫秒\n"+data.join("\n")],{type:"text/csv"}));
  a.href=href;a.download="reading-list.csv";a.click();setTimeout(()=>URL.revokeObjectURL(href),4000);
 };
 for(const [id,field] of [["deskFiles","deskInput"],["deskFolder","deskDir"]]){
  el(id).onclick=()=>{
   if(busy||!confirm("请确认所有影像为已授权的去标识资料，已核查烧录信息。二维图片仅作为参考。"))return;
   input(field).value="";input(field).click();
  };
  input(field).onchange=()=>void append(Array.from(input(field).files??[]));
 }
 const flatEntry=(flat:Flat):Entry=>({id:flat.uid,study:flat.study,flat,size:flat.frames,mod:flat.mod,ms:0,status:"待阅"});
 async function append(files:File[]){
  if(busy||!files.length||!dialog.open)return;
  const id=++version;stop();busy=true;dialog.setAttribute("aria-busy","true");controls();
  try{
   const result=await readMedia(files,(i,n)=>{
    if(id!==version||!dialog.open)throw Error("cancel");
    if(i%8===0)notice("本机核对 "+(i+1)+" / "+n);
   },true);
   if(id!==version||!dialog.open)return;
   const before=entries.length,changes:string[]=[];
   const plan=planAppend(entries,result.studies.flat(),result.two,result.bad);
   if(plan.updates.length){
    stop();accrue();unlink();thumbVersion++;
    for(const {previous,next,index} of plan.updates){
     const e=entries.find(row=>row.series===previous)!;
     changes.push("清单 #"+number(e)+"  "+e.size+" → "+next.items.length+" 帧"+(e.pin===undefined?"":" · ★ "+(e.pin+1)+" → "+(index[e.pin]+1)));
     if(e.pin!==undefined)e.pin=index[e.pin];
     if(e.rulers)e.rulers=new Map([...e.rulers].map(([i,lines])=>[index[i],lines]));
     e.series=next;e.size=next.items.length;e.thumb=undefined;
     if(e.status==="已阅")e.status="待复核";
     for(const [k,s] of slots.entries())if(s.entry===e){
      s.ticket++;s.anchor=s.frame=s.matrix=undefined;s.pending=false;s.i=index[s.i];
      if(k<n)void load(k,s.i);
     }
     opts.onRevision(previous);
    }
   }
   for(const s of plan.newStacks)seriesRow(s);
   for(const f of plan.planes)add(flatEntry(f));
   for(const f of result.pictures){
    const key=crypto.randomUUID();
    add({id:key,study:key,file:f,size:1,mod:/\.png$/i.test(f.name)?"PNG":"JPEG",ms:0,status:"待阅"});
   }
   const summary=["新增 "+(entries.length-before)+" 组 · 追加 "+plan.added+" 帧","重复 "+plan.repeated+" 帧 · 拒读 "+plan.rejected+" 项",
    ...plan.errors,plan.rejected?"请核对完整性，本批未更新已有组":"",
    plan.added?"测距和关键帧随原帧移动。点「打开三平面」切换主窗。":"",result.summary].filter(Boolean).join("\n");
   notice(summary);receipt([summary,...changes].join("\n"));
   select("deskMod").value=select("deskFilter").value="";list();void thumbnails();
   if(!current().entry&&entries[before])mount(entries[before]);el("clear").hidden=!entries.length&&el("case").hidden&&el("station").hidden;
  }catch(e){if(id===version){notice(why(e));receipt(why(e));}}
  finally{if(id===version){busy=false;dialog.removeAttribute("aria-busy");controls();}}
 }
 return {clear,canClear,dirty,hasEntries:()=>!!entries.length,append,register:(rows:Series[],flat:Flat[]=[])=>{
  for(const x of rows)if(!x.issue)seriesRow(x);
  for(const x of flat)add(flatEntry(x));
  if(!current().entry&&entries.length){slots[0].entry=entries[0];slots[0].i=Math.floor(entries[0].size/2);}
 },showOnly:(info:string)=>{n=1;open();notice(info);}};
}
