import {demand} from "./dicom.ts";
import {offset,type Volume} from "./volume.ts";
import {axes} from "./markup.ts";

export function slab(g:Volume,axis:number,z:number,mm:number){
 const k=axes[axis][2],radius=Math.min(63,Math.floor(mm/(2*g.mm[k])+1e-7));
 const first=Math.max(0,z-radius),last=Math.min(g.n[k]-1,z+radius);
 return {d:g.step[k],first,last,count:last-first+1,thickness:(last-first+1)*g.mm[k]};
}
export function project(data:Volume["data"],start:number,delta:number,n:number,mode:string){
 let value=mode==="max"?-Infinity:mode==="min"?Infinity:0,count=0;
 for(let i=0;i<n;i++,start+=delta){
  const x=data[start];if(!Number.isFinite(x))continue;
  count++;
  if(mode==="max"){if(x>value)value=x;}
  else if(mode==="min"){if(x<value)value=x;}
  else value+=x;
 }
 return count?(mode==="mean"?value/count:value):NaN;
}
// Don't blend a padding voxel into anatomy. Coordinates identify voxel centres.
export function interp(g:Volume,x:number,y:number,z:number){
 if(x<0||x>g.n[0]-1||y<0||y>g.n[1]-1||z<0||z>g.n[2]-1)return NaN;
 const i=Math.floor(x),j=Math.floor(y),k=Math.floor(z),base=offset(g,i,j,k);
 const [u,v,w]=g.step;let val=0;
 for(let a=0;a<2;a++)for(let b=0;b<2;b++)for(let c=0;c<2;c++){
  const weight=(a?x-i:1-x+i)*(b?y-j:1-y+j)*(c?z-k:1-z+k);
  if(weight>0)val+=weight*g.data[base+u*a+v*b+w*c];
 }
 return val;
}
export function basis(az:number,elev:number){
 const a=az*Math.PI/180,b=elev*Math.PI/180;
 return {u:[Math.cos(a),Math.sin(a),0],v:[-Math.sin(a)*Math.cos(b),Math.cos(a)*Math.cos(b),-Math.sin(b)],
  n:[-Math.sin(a)*Math.sin(b),Math.cos(a)*Math.sin(b),Math.cos(b)]};
}
export function axesLPS(g:Volume,u:number[]){
 return [0,1,2].map(i=>g.dir.reduce((s,d,k)=>s+d[i]*u[k],0));
}
export function obliquePoint(g:Volume,p:number[],u:number[],v:number[],x:number,y:number){
 return p.map((n,i)=>n+(x*u[i]+y*v[i])/g.mm[i]);
}
// A planar polyline plus its perpendicular acquisition axis define a ruled CPR.
export function curve(g:Volume,plane:number,path:number[][]){
 const [i,j,k]=axes[plane];demand(path.length>=2&&path.length<=128,"请选择至少两个路径点");
 const arc=[0];
 for(let l=1;l<path.length;l++){
  const d=Math.hypot((path[l][i]-path[l-1][i])*g.mm[i],(path[l][j]-path[l-1][j])*g.mm[j]);
  demand(d>0&&path[l][k]===path[0][k],"路径点必须在同一切面且不能连续重复");arc.push(arc[l-1]+d);
 }
 const length=arc.at(-1)!;
 return {length,k,at:(s:number,t:number)=>{
  s=Math.min(length,Math.max(0,s));let a=1;
  while(arc[a]<s&&a<arc.length-1)a++;
  const f=(s-arc[a-1])/(arc[a]-arc[a-1]);
  const p=path[a-1].map((v,n)=>v+(path[a][n]-v)*f);
  p[k]=g.n[k]-1-t/g.mm[k];return p;
 }};
}
export type Bounds={min:number[];max:number[]};
export const extent=(g:Volume):Bounds=>({min:[0,0,0],max:g.n.map(x=>x-1)});
export function bounds(g:Volume,p:number[],q:number[]):Bounds{
 const min=p.map((x,i)=>Math.min(x,q[i])),max=p.map((x,i)=>Math.max(x,q[i]));
 demand(min.length===3&&min.every((x,i)=>Number.isInteger(x)&&Number.isInteger(max[i])&&x>=0&&max[i]<g.n[i]),"裁剪范围异常");
 return {min,max};
}
export function connected(g:Volume,box:Bounds,seed:number[],accept:(h:number)=>boolean){
 const {min,max}=box,lo=offset(g,...min as [number,number,number]);
 const w=max[0]-min[0]+1,h=max[1]-min[1]+1,s=w*h,total=s*(max[2]-min[2]+1);
 demand(seed.every((x,k)=>x>=min[k]&&x<=max[k]),"种子点位于裁剪框外");
 const out=new Uint8Array(g.data.length),[dx,dy,dz]=g.step;
 // Local row-major queue indices, destination mask in original acquisition order.
 const q=new Int32Array(Math.min(total,12000000));let head=0,tail=0;
 function push(a:number,idx:number){
  if(!out[idx]&&accept(idx)){
   demand(tail<q.length,"连通体超过 1200 万体素，请先缩小裁剪框或强度范围");
   out[idx]=1;q[tail++]=a;
  }
 }
 push(seed[0]-min[0]+w*(seed[1]-min[1])+s*(seed[2]-min[2]),offset(g,seed[0],seed[1],seed[2]));
 demand(tail,"十字线不在目标区域内，请换一个种子点");
 while(head<tail){
  const a=q[head++],x=a%w,y=Math.floor(a/w)%h,z=Math.floor(a/s),idx=lo+x*dx+y*dy+z*dz;
  if(x>0)push(a-1,idx-dx);if(x<w-1)push(a+1,idx+dx);
  if(y>0)push(a-w,idx-dy);if(y<h-1)push(a+w,idx+dy);
  if(a>=s)push(a-s,idx-dz);if(a+s<total)push(a+s,idx+dz);
 }
 return out;
}
export function extract(g:Volume,b:Bounds,low:number,high:number,seed?:number[]){
 demand(Number.isFinite(low)&&Number.isFinite(high)&&low<=high,"请核对上下限");
 const accepts=(i:number)=>g.data[i]>=low&&g.data[i]<=high;
 if(seed)return connected(g,b,seed,accepts);
 const out=new Uint8Array(g.data.length);
 for(let z=b.min[2];z<=b.max[2];z++)for(let y=b.min[1];y<=b.max[1];y++){
  let h=offset(g,b.min[0],y,z);
  for(let x=b.min[0];x<=b.max[0];x++,h+=g.step[0])out[h]=+accepts(h);
 }
 demand(out.some(Boolean),"范围内无匹配体素");return out;
}
export function describe(g:Volume,mask:Uint8Array){
 let min=Infinity,max=-Infinity,n=0,mean=0,sum=0;
 const hist=new Uint32Array(32);
 for(let i=0;i<mask.length;i++)if(mask[i]&&Number.isFinite(g.data[i])){
  const x=g.data[i];n++;min=Math.min(min,x);max=Math.max(max,x);
  const d=x-mean;mean+=d/n;sum+=d*(x-mean);
 }
 if(n)for(let i=0;i<mask.length;i++)if(mask[i]&&Number.isFinite(g.data[i]))
  hist[min===max?0:Math.min(31,Math.floor((g.data[i]-min)*32/(max-min)))]++;
 return {n,min,max,mean,sd:Math.sqrt(sum/n),hist};
}
