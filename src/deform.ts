import {type Volume,offset} from "./volume.ts";
import {sample,mapPoint,type Map3} from "./follow.ts";
import {demand} from "./dicom.ts";
export type Field={dims:number[];pitch:number[];spacing:number[];mm:Float32Array;max:number;bound:number;before:number;after:number;count:number};
export function warp(f:Field,x:number,y:number,z:number){
 const [w,h,d]=f.dims,wh=w*h;
 const u=Math.min(w-1,x/f.pitch[0]),v=Math.min(h-1,y/f.pitch[1]),t=Math.min(d-1,z/f.pitch[2]);
 const a=Math.min(w-2,u|0),b=Math.min(h-2,v|0),c=Math.min(d-2,t|0),base=a+b*w+c*wh;
 const p=u-a,q=v-b,r=t-c;
 const out=[x,y,z];
 for(let k=0;k<8;k++){
  const weight=(k&1?p:1-p)*(k&2?q:1-q)*(k&4?r:1-r),j=3*(base+(k&1)+(k&2?w:0)+(k&4?wh:0));
  for(let i=0;i<3;i++)out[i]+=weight*f.mm[j+i]/f.spacing[i];
 }
 return out;
}
export function fieldReport(f:Field){
 const {mm,...info}=f;
 return {...info,units:"mm",order:"XYZ, x-fastest, origins at voxel 0",apply:"Trilinearly interpolate offsets along fixed display axes. Divide by fixed spacing and add BEFORE fixed-to-moving matrix.",vectors:Array.from(mm)};
}
const clamp=(x:number)=>Math.max(-850,Math.min(400,x));
export async function elastic(a:Volume,b:Volume,m:Map3,update:(s:string)=>void){
 demand(a.unit==="HU"&&b.unit==="HU"&&!a.tilted&&!b.tilted,"局部形变限同人、同部位、轴位 HU CT");
 const spacing=a.mm,dims=a.n.map((n,i)=>Math.max(2,Math.ceil((n-1)*spacing[i]/28)+1)),pitch=dims.map((n,i)=>(a.n[i]-1)/(n-1));
 const [w,h,d]=dims,wh=w*h,len=wh*d;
 demand(len<=18000&&pitch.every((v,i)=>v*spacing[i]>12),"局部形变范围不适用");
 const raw=new Float32Array(len*3),inc=spacing.map(s=>Math.max(1,Math.round(7/s)));
 for(let z=0;z<d;z++){
  update("局部形变配准 · "+(z+1)+" / "+d);await new Promise(r=>setTimeout(r,0));
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
   const pts:number[]=[],base=[x,y,z].map((v,i)=>Math.round(v*pitch[i]));
   let low=Infinity,high=-Infinity;
   for(let k=-2;k<=2;k++)for(let j=-2;j<=2;j++)for(let i=-2;i<=2;i++){
    const u=base[0]+inc[0]*i,v=base[1]+inc[1]*j,t=base[2]+inc[2]*k;
    if(u<0||v<0||t<0||u>=a.n[0]||v>=a.n[1]||t>=a.n[2])continue;
    const p=a.data[offset(a,u,v,t)];if(!isFinite(p)||p< -980||!isFinite(sample(b,m,u,v,t)))continue;
    pts.push(u,v,t,clamp(p));low=Math.min(low,p);high=Math.max(high,p);
   }
   if(pts.length<100||high-low<120)continue;
   const cost=(s:number[])=>{
    let l=0;
    for(let r=0;r<pts.length;r+=4){
     const q=sample(b,m,pts[r]+s[0]/spacing[0],pts[r+1]+s[1]/spacing[1],pts[r+2]+s[2]/spacing[2]);
     l+=isFinite(q)?Math.min(350,Math.abs(pts[r+3]-clamp(q))):400;
    }
    return l*4/pts.length+.22*(s[0]**2+s[1]**2+s[2]**2);
   };
   let best=[0,0,0],l=cost(best);
   for(const jump of [4,2,1])for(let i=0;i<3;i++){
    const seed=best;
    for(const sign of [-1,1]){
     const s=seed.slice();s[i]+=jump*sign;if(Math.hypot(...s)>8)continue;
     const c=cost(s);if(c<l){best=s;l=c;}
    }
   }
   raw.set(best,3*(x+y*w+z*wh));
  }
 }
 // Bound each derivative column throughout each trilinear cell by its largest edge.
 // Their joint Frobenius bound <1 prevents a local fold in the additive fixed grid.
 const mm=new Float32Array(raw.length),delta=[1,w,wh],bounds=[0,0,0];let max=0;
 for(let j=0;j<len;j++){
  const idx=[j%w,Math.floor(j/w)%h,Math.floor(j/wh)];
  for(let t=0;t<3;t++){
   let n=3,s=3*raw[3*j+t];
   for(let k=0;k<3;k++)for(const dir of [-1,1])if(idx[k]+dir>=0&&idx[k]+dir<dims[k]){n++;s+=raw[3*(j+dir*delta[k])+t];}
   mm[3*j+t]=s/n;
  }
  max=Math.max(max,Math.hypot(mm[3*j],mm[3*j+1],mm[3*j+2]));
  for(let k=0;k<3;k++)if(idx[k]){
   let q=0;for(let t=0;t<3;t++)q+=(mm[3*j+t]-mm[3*(j-delta[k])+t])**2;
   bounds[k]=Math.max(bounds[k],Math.sqrt(q)/(spacing[k]*pitch[k]));
  }
 }
 const bound=Math.hypot(...bounds);
 demand(bound<.95&&max<=8.001,"局部位移或梯度异常，保留刚体配准");
 const f:Field={dims,pitch,spacing,mm,max,bound,before:0,after:0,count:0};
 let overlap=0;
 const step=a.n.map(v=>Math.max(2,Math.ceil(v/56)));
 for(let z=2;z<a.n[2];z+=step[2])for(let y=3;y<a.n[1];y+=step[1])for(let x=3;x<a.n[0];x+=step[0]){
  const t=a.data[offset(a,x,y,z)],p=sample(b,m,x,y,z);
  if(!isFinite(t)||t< -980||!isFinite(p))continue;
  overlap++;
  const [u,v,k]=warp(f,x,y,z),q=sample(b,m,u,v,k);
  if(!isFinite(q))continue;
  f.before+=Math.abs(clamp(p)-clamp(t));f.after+=Math.abs(clamp(q)-clamp(t));f.count++;
 }
 f.before/=f.count;f.after/=f.count;
 demand(f.count>500&&f.count>=overlap*.99&&f.after<f.before-.05,"局部校正未改善采样差值或损失覆盖，保留刚体配准");
 return f;
}
export function warpedPoint(m:Map3,f:Field|undefined,x:number,y:number,z:number){
 const p=f?warp(f,x,y,z):[x,y,z];return mapPoint(m,p[0],p[1],p[2]);
}
