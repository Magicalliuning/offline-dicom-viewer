import {demand} from "./dicom.ts";
import {type Volume,offset,world} from "./volume.ts";
import {interp} from "./reformat.ts";
export const demoEnds=[[261,266,10],[240,197,80]];
const hypot=(v:number[])=>Math.hypot(v[0],v[1],v[2]);
const sub=(a:number[],b:number[])=>a.map((v,i)=>v-b[i]);
const unit=(a:number[])=>a.map(v=>v/(hypot(a)||1));
const cross=([x,y,z]:number[],[i,j,k]:number[])=>[y*k-z*j,z*i-x*k,x*j-y*i];
type Knot={p:number[];r:number;s:number;normal:number[];side:number[]};
export type Path={knots:Knot[];length:number;mask:Uint8Array;lo:number;hi:number;label?:number};
// A bounded HU graph. The distance field favours points away from the boundary.
// Follow only supported voxels. Missing connectivity must fail, never draw a straight bridge.
export function trace(g:Volume,seeds:number[][],lo:number,hi:number,guide?:{min:number[];n:number[];labels:Uint8Array;id:number}):Path{
 demand(seeds.length>=2&&seeds.length<=8&&lo<hi&&Number.isFinite(lo+hi),"需要 2 至 8 个点和有效的强度范围");
 const val=(p:number[])=>g.data[offset(g,p[0],p[1],p[2])];
 for(const p of seeds){
  demand(p.length===3&&p.every((x,i)=>Number.isInteger(x)&&x>=0&&x<g.n[i])&&val(p)>=lo&&val(p)<=hi,"路径点超出强度范围或图像边界，请重新定位");
 }
 const min=guide?.min??g.n.map((_,i)=>Math.max(0,Math.min(...seeds.map(p=>p[i]))-Math.ceil((i===2?82:46)/g.mm[i])));
 const n=guide?.n??g.n.map((v,i)=>Math.min(v-1,Math.max(...seeds.map(p=>p[i]))+Math.ceil((i===2?82:46)/g.mm[i]))-min[i]+1);
 const [w,h,d]=n,stride=w*h,len=stride*d;
 demand(len<=8e6,"搜索区域过大，请缩短追踪段");
 const inside=(x:number,y:number,z:number)=>x+w*y+stride*z;
 const loc=(i:number)=>[i%w+min[0],Math.floor(i/w)%h+min[1],Math.floor(i/stride)+min[2]];
 const local=(p:number[])=>inside(p[0]-min[0],p[1]-min[1],p[2]-min[2]);
 const dist=new Float32Array(len),steps:{inc:number;mm:number;via:number[]}[]=[];
 for(let z=-1;z<=1;z++)for(let y=-1;y<=1;y++)for(let x=-1;x<=1;x++){
  const inc=inside(x,y,z);if(!inc)continue;
  const via=[x,y*w,z*stride].filter(Boolean);
  steps.push({inc,mm:Math.hypot(x*g.mm[0],y*g.mm[1],z*g.mm[2]),via:via.length===1?[]:via});
 }
 for(let z=1;z<d-1;z++)for(let y=1;y<h-1;y++){
  let k=offset(g,min[0]+1,min[1]+y,min[2]+z);
  for(let x=1,i=inside(1,y,z);x<w-1;x++,k+=g.step[0],i++){
   const a=g.data[k];if(a>=lo&&a<=hi&&(!guide||guide.labels[k]===guide.id))dist[i]=40;
  }
 }
 for(const dir of [1,-1]){
  const list=steps.filter(s=>s.inc*dir<0);
  for(let i=dir===1?0:len-1;i>=0&&i<len;i+=dir){
   if(!dist[i])continue;
   let a=dist[i];for(const step of list)a=Math.min(a,step.mm+dist[i+step.inc]);dist[i]=a;
  }
 }
 const path:number[]=[],parent=new Int32Array(len),cost=new Float64Array(len);
 const heap:number[]=[],idx=new Int32Array(len);
 function put(j:number,i:number){heap[j]=i;idx[i]=j;}
 for(let s=1;s<seeds.length;s++){
  const a=local(seeds[s-1]),b=local(seeds[s]);
  demand(dist[a]&&dist[b]&&a!==b,"请避免重复点或最外层点");
  cost.fill(Infinity);idx.fill(-1);parent.fill(-1);heap.length=0;put(0,a);cost[a]=0;
  while(heap.length){
   const cur=heap[0],last=heap.pop()!;idx[cur]=-2;
   if(cur===b)break;
   if(heap.length){
    let k=0;
    while(2*k+1<heap.length){
     let c=2*k+1;if(c+1<heap.length&&cost[heap[c+1]]<cost[heap[c]])c++;
     if(cost[heap[c]]>=cost[last])break;put(k,heap[c]);k=c;
    }
    put(k,last);
   }
   for(const step of steps){
    const to=cur+step.inc;
    if(!dist[to]||idx[to]===-2||step.via.some(v=>!dist[cur+v]))continue;
    const c=cost[cur]+step.mm*(.1+20/((dist[cur]+dist[to])**1.65));
    if(c>=cost[to])continue;
    cost[to]=c;parent[to]=cur;
    let k=idx[to]<0?heap.length:idx[to];
    while(k>0){const p=(k-1)>>1;if(cost[heap[p]]<=c)break;put(k,heap[p]);k=p;}
    put(k,to);
   }
  }
  demand(idx[b]===-2,"所选范围内路径中断，请检查端点、途经点和强度范围");
  const part:number[]=[];for(let i=b;i!==a;i=parent[i])part.push(i);
  if(s===1)path.push(a);path.push(...part.reverse());
 }
 return pathShape(g,path.map(loc),path.map(i=>dist[i]),min,n,lo,hi,guide?.id);
}
export function pathShape(g:Volume,all:number[][],radii:number[],min:number[],n:number[],lo:number,hi:number,label?:number):Path{
 const mask=new Uint8Array(label?0:g.data.length),knots:Knot[]=[];
 const mm=g.mm,half=Math.min(...mm)/2;
 demand(all.length>=4&&all.length<4000,"路径过短或过长");
 let length=0;
 for(const [k,p] of all.entries()){
  if(k)length+=hypot(sub(p,all[k-1]).map((x,i)=>x*mm[i]));
  // Smooth the orientation of the CPR frame only. The physical path stays on measured voxels.
  const t=[0,0,0];
  for(let j=-6;j<=6;j++){
   const q=Math.min(all.length-1,Math.max(0,k+j));
   const diff=sub(all[Math.min(q+2,all.length-1)],all[Math.max(q-2,0)]);
   for(let i=0;i<3;i++)t[i]+=diff[i]*mm[i]*(7-Math.abs(j));
  }
  const tangent=unit(t);
  const prev=knots.at(-1)?.normal;
  const side=unit(cross(tangent,prev&&hypot(cross(tangent,prev))>.1?prev:Math.abs(tangent[0])<.9?[1,0,0]:[0,1,0]));
  const normal=cross(side,tangent);
  demand(hypot(normal)>.95,"路径折返，请调整路径点");
  demand(label||p.every((x,i)=>(min[i]===0||(x-min[i])*mm[i]>4)&&(min[i]+n[i]===g.n[i]||(min[i]+n[i]-1-x)*mm[i]>4)),"路径靠近搜索框边界，请在转折处增加途经点");
  const r=Math.max(half,Math.min(24,radii[k]-half));
  knots.push({p,r,s:length,normal,side});
  if(label)continue;
  const [a,b,c]=mm.map(v=>Math.floor(r/v));
  for(let z=-c;z<=c;z++)for(let y=-b;y<=b;y++)for(let x=-a;x<=a;x++){
   if((x*mm[0])**2+(y*mm[1])**2+(z*mm[2])**2>r*r)continue;
   const u=p[0]+x,v=p[1]+y,w=p[2]+z;
   if(u<0||v<0||w<0||u>=g.n[0]||v>=g.n[1]||w>=g.n[2])continue;
   const j=offset(g,u,v,w);if(g.data[j]>=lo&&g.data[j]<=hi)mask[j]=1;
  }
 }
 return {knots,length,mask,lo,hi,label};
}
export function csvPath(g:Volume,path:Path){
 return ["distance_mm,L_mm,P_mm,S_mm,source_value",...path.knots.map(({p,s})=>[s,...world(g,p),g.data[offset(g,p[0],p[1],p[2])]].map(x=>x.toFixed(3)).join(","))].join("\n");
}
// Rotation-minimizing moving frames along a 3D polyline. Two orthogonal strips.
export function vesselCPR(c:HTMLCanvasElement,g:Volume,path:Path,tone:(v:number)=>number){
 const w=c.width=c.height=Math.min(670,Math.max(360,c.clientWidth)),ctx=c.getContext("2d")!;
 const img=ctx.createImageData(w,w),d=img.data,knots=path.knots;
 const mm=Math.max(path.length,110)/(w-44);
 const rows=Array.from({length:w},(_,y)=>{
  const s=(y-22)*mm;if(s<0||s>path.length)return;
  let k=1;while(k<knots.length-1&&knots[k].s<s)k++;
  const a=knots[k-1],b=knots[k],t=(s-a.s)/(b.s-a.s);
  return {a,b,t};
 });
 const point=(x:number,y:number)=>{
  const row=rows[Math.floor(y)];if(!row||Math.abs(x-w/2)<2)return;
  const {a,b,t}=row,key=x<w/2?"normal":"side",l=mm*(x-(x<w/2?.25:.75)*w);
  return a.p.map((v,i)=>v+(b.p[i]-v)*t+(a[key][i]*(1-t)+b[key][i]*t)*l/g.mm[i]);
 };
 for(let y=0,i=0;y<w;y++)for(let x=0;x<w;x++,i+=4){
  const p=point(x,y);
  const v=p?interp(g,p[0],p[1],p[2]):NaN;
  d[i]=d[i+1]=d[i+2]=isFinite(v)?tone(v):0;d[i+3]=255;
 }
 ctx.putImageData(img,0,0);ctx.strokeStyle="#ffd166";ctx.font="13px sans-serif";ctx.textAlign="center";ctx.fillStyle="#ffe2a0";
 for(const x of [.25*w,.75*w]){
  ctx.fillText(x<w*.5?"沿线展开 · A":"沿线展开 · B",x,15);
  ctx.setLineDash([3,6]);ctx.beginPath();ctx.moveTo(x,22);ctx.lineTo(x,22+path.length/mm);ctx.stroke();
 }
 return (u:number,v:number)=>{const p=point(u*w,v*w);if(p&&p.every((x,i)=>x>=0&&x<=g.n[i]-1))return p.map(Math.round);};
}
