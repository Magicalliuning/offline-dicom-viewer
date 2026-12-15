import {demand} from "./dicom.ts";
import {offset,type Grid} from "./volume.ts";
export type Point=[number,number];
export const axes=[[0,1,2],[0,2,1],[1,2,0]];
export const kinds={ruler:"测距",roi:"矩形",oval:"椭圆",arrow:"箭头",text:"文字",free:"勾画",key:"关键图",angle:"角度"};
export type Kind=keyof typeof kinds;
export type Mark={axis:number;z:number;kind:Kind;a:Point;b:Point;path:Point[];name:string;label:string};
export const point3=(g:Grid,a:number,x:number,y:number,z:number)=>{
 const [i,j,k]=axes[a],p=[0,0,0];p[i]=x;p[j]=a===0?y:g.n[j]-1-y;p[k]=z;return p;
};
export function normalise(m:Mark){
 if(m.kind==="roi"||m.kind==="oval"||m.kind==="free"){
  const path=m.path.length?m.path:[m.a,m.b];
  m.a=[Infinity,Infinity];m.b=[-1,-1];
  for(const p of path)for(const t of [0,1]){m.a[t]=Math.min(m.a[t],p[t]);m.b[t]=Math.max(m.b[t],p[t]);}
 }
 return m;
}
export function validMark(m:Mark,g:Grid){
 const bad="标注类型、坐标或长度无效";
 demand(m&&Number.isInteger(m.axis)&&axes[m.axis]&&typeof m.kind==="string"&&Object.hasOwn(kinds,m.kind),bad);
 const [i,j,k]=axes[m.axis],valid=(x:number,n:number)=>Number.isInteger(x)&&x>=0&&x<n;
 const check=(p:Point)=>Array.isArray(p)&&p.length===2&&valid(p[0],g.n[i])&&valid(p[1],g.n[j]);
 demand(valid(m.z,g.n[k])&&check(m.a)&&check(m.b)&&Array.isArray(m.path)&&m.path.length<=4096&&m.path.every(check)
 &&(m.kind==="free"?m.path.length>=3:m.kind==="angle"?m.path.length===1:!m.path.length)
 &&typeof m.name==="string"&&m.name.length<=60&&!/[\x00-\x1f\x7f]/.test(m.name),bad);
 return normalise({a:m.a,b:m.b,axis:m.axis,z:m.z,kind:m.kind,name:m.name,path:m.path,label:""});
}
// Scan-convert freehand polygons at integer voxel centres. Half-open edges avoid counting a vertex twice.
export function visitRegion(m:Mark,fn:(x:number,y:number)=>void){
 const [x0,y0]=m.a,[x1,y1]=m.b,rx=(x1-x0+1)/2,ry=(y1-y0+1)/2;
 for(let y=y0;y<=y1;y++){
  if(m.kind==="free"){
   const cuts:number[]=[];
   m.path.forEach(([x2,y2],i)=>{
    const [x3,y3]=m.path[(i+1)%m.path.length];
    if((y2>y)!==(y3>y))cuts.push(x2+(y-y2)*(x3-x2)/(y3-y2));
   });
   cuts.sort((a,b)=>a-b);
   for(let i=1;i<cuts.length;i+=2)for(let x=Math.ceil(cuts[i-1]);x<cuts[i];x++)fn(x,y);
  }else for(let x=x0;x<=x1;x++){
   if(m.kind==="oval"&&((x-(x0+x1)/2)/rx)**2+((y-(y0+y1)/2)/ry)**2>1)continue;
   fn(x,y);
  }
 }
}
export function angle(m:Mark,g:Grid){
 const [i,j]=axes[m.axis],c=m.path[0];
 if(!c)return NaN;
 const d=(p:Point)=>[(p[0]-c[0])*g.mm[i],(p[1]-c[1])*g.mm[j]];
 const [x,y]=d(m.a),[u,v]=d(m.b);
 if(!(x||y)||!(u||v))return NaN;
 return Math.atan2(Math.abs(x*v-y*u),x*u+y*v)*180/Math.PI;
}
export function shifted(m:Mark,g:Grid,start:Point,end:Point):Mark{
 const path=[m.a,m.b,...m.path];
 const delta=axes[m.axis].slice(0,2).map((d,k)=>{
  const coords=path.map(p=>p[k]);return Math.max(-Math.min(...coords),Math.min(end[k]-start[k],g.n[d]-1-Math.max(...coords)));
 });
 const shift=(p:Point):Point=>[p[0]+delta[0],p[1]+delta[1]];
 return {...m,a:shift(m.a),b:shift(m.b),path:m.path.map(shift),label:""};
}
export function stamp(g:Grid,plane:number,z:number,a:Point,b:Point,radius:number,apply:(n:number)=>void){
 const [i,j,k]=axes[plane],s=g.mm[i],t=g.mm[j],w=g.n[i],h=g.n[j];
 const dx=(b[0]-a[0])*s,dy=(b[1]-a[1])*t,dd=dx*dx+dy*dy;
 const left=Math.max(0,Math.floor(Math.min(a[0],b[0])-radius/s)),right=Math.min(w-1,Math.ceil(Math.max(a[0],b[0])+radius/s));
 const top=Math.max(0,Math.floor(Math.min(a[1],b[1])-radius/t)),bottom=Math.min(h-1,Math.ceil(Math.max(a[1],b[1])+radius/t));
 const start=offset(g,0,0,0)+z*g.step[k];
 for(let y=top;y<=bottom;y++)for(let x=left;x<=right;x++){
  const u=(x-a[0])*s,v=(y-a[1])*t,f=dd?Math.max(0,Math.min(1,(u*dx+v*dy)/dd)):0;
  if((u-dx*f)**2+(v-dy*f)**2<=radius*radius)apply(start+x*g.step[i]+(plane?h-y-1:y)*g.step[j]);
 }
}
export function csvField(s:string){
 return '"'+(/^[\s]*[=+@-]/.test(s)?"'":"")+s.replace(/"/g,'""')+'"';
}
export function hms(ms:number){
 return [3600,60,1].map((v,i)=>String(Math.floor(ms/1000/v)%(i?60:100000)).padStart(2,"0")).join(":");
}
