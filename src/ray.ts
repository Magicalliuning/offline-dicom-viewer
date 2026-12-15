import {volumeCast,transfer} from "./volume-light.ts";
import {defaults,drawShell,framing,type Studio} from "./studio.ts";
import type {Bounds} from "./reformat.ts";
import {offset,type Volume} from "./volume.ts";

function softDepth(depth:Float32Array,labels:Uint8Array,w:number,px:number){
 const tmp=new Float32Array(depth.length),out=new Float32Array(depth.length);
 const limit=Math.max(5.5,px*5);
 const blur=(src:Float32Array,dst:Float32Array,step:number)=>{
  for(let k=0;k<src.length;k++){
   const mid=src[k];if(!Number.isFinite(mid)){dst[k]=mid;continue;}
   const p=step===1?k%w:Math.floor(k/w);
   let sum=mid*6,weights=6;
   for(let i=-2;i<=2;i++){
    if(i===0||p+i<0||p+i>=w)continue;
    const j=k+i*step,change=Math.abs(src[j]-mid);
    if(labels[j]!==labels[k]||!(change<limit))continue;
    const weight=(Math.abs(i)===1?4:1)*(1-change/limit);
    sum+=weight*src[j];weights+=weight;
   }
   dst[k]=sum/weights;
  }
 };
 blur(depth,tmp,1);blur(tmp,out,w);blur(out,tmp,1);blur(tmp,out,w);return out;
}
// Orthographic CPU ray casting in physical millimetres. Lower resolution while dragging.
// Camera at anterior at yaw zero, screen right toward patient left and superior up.
export function renderRay(canvas:HTMLCanvasElement,v:Volume,yaw:number,pitch:number,mode:string,
 t:number,zoom:number,interactive:boolean,mask?:Uint8Array,bit=0,clip=0,box?:Bounds,density=1,palette?:number[][],visible?:Uint8Array,excluded?:Uint8Array,reveal?:{id:number;opacity:number},studio:Studio=defaults()){
 canvas.dataset.engine=interactive?"preview":"voxel";
 if(mode.startsWith("vr")&&!interactive&&v.unit==="HU"){
  canvas.dataset.engine="volume";
  return volumeCast(canvas,v,yaw,pitch,mode,zoom,clip,box,density,excluded,studio);
 }
 if(mode==="seg"&&mask&&!interactive&&studio.smooth){
  const table=Uint8Array.from({length:256},(_,val)=>palette?val:bit?(val&bit)?1:0:v.demo?val&7:val?1:0);
  const pixels=drawShell(canvas,v,mask,yaw,pitch,zoom,studio,{table,box,clip,excluded},
   {palette:palette??Array.from({length:256},()=>[220,217,211]),visible:visible??new Uint8Array(256).fill(1),reveal});
  if(pixels){canvas.dataset.engine="mesh";return pixels;}
  canvas.dataset.engine="limit";
 }
 const w=interactive?130:Math.min(560,Math.max(320,Math.round(canvas.getBoundingClientRect().width)));
 if(canvas.width!==w||canvas.height!==w){canvas.width=w;canvas.height=w;}
 const ctx=canvas.getContext("2d",{alpha:false})!,img=ctx.createImageData(w,w),pixels=img.data;
 const [nx,ny,nz]=v.n,[sx,sy,sz]=v.mm,[ix,iy,iz]=v.step;
 const {extent,origin}=framing(v,yaw,pitch,zoom,studio),px=extent/w/zoom;
 const cy=Math.cos(yaw),syaw=Math.sin(yaw),cp=Math.cos(pitch),sp=Math.sin(pitch);
 const dx=-syaw*cp/sx,dy=cy*cp/sy,dz=-sp/sz;
 const jump=interactive?extent/165:Math.max(Math.min(sx,sy,sz)*.7,extent/500);
 const vrt=mode.startsWith("vr"),mx=mode==="mip",organ=mode==="seg"&&!!mask;
 const src=organ?mask!:v.data,loY=ny*clip/100;
 const hues=[[210,216,219],[210,216,219],[210,216,219],[212,218,221]];
 const bg=(i:number)=>{pixels[i]=3;pixels[i+1]=7;pixels[i+2]=11;pixels[i+3]=255;};
 const depth=new Float32Array(w*w).fill(NaN),color=new Uint8Array(w*w);
 const wl=Math.max(.0001,v.w);
 const from=box?.min.slice()??[0,0,0],to=box?box.max.map(x=>x+1):[nx,ny,nz];from[1]=Math.max(from[1],loY);
 // Colour and opacity transfer function in HU, opacity corrected for ray step length.
 const lut=new Float32Array(4096*4),keys=transfer(mode);
 if(vrt)for(let k=0;k<4096;k++){
  const hu=k-1024-studio.shift;
  let i=0;while(i<keys.length-2&&keys[i+1][0]<hu)i++;
  const a=keys[i],b=keys[i+1],f=Math.min(1,Math.max(0,(hu-a[0])/(b[0]-a[0])));
  for(let j=0;j<4;j++)lut[k*4+j]=a[j+1]*(1-f)+b[j+1]*f;
  lut[k*4]=1-Math.exp(-lut[k*4]*density*jump);
 }
 const hits=new Int32Array(w*w).fill(-1);
 for(let y=0,j=0;y<w;y++)for(let x=0;x<w;x++,j++){
  const u=(x+.5-w*(.5+studio.pan[0]))*px,l=(y+.5-w*(.5+studio.pan[1]))*px;
  const a=origin[0]+(u*cy+l*syaw*sp)/sx,b=origin[1]+(u*syaw-l*cy*sp)/sy,c=origin[2]-l*cp/sz;
  let near=-extent*2,far=extent*2;
  for(let q=0;q<3;q++){
   const o=q===0?a:q===1?b:c,d=q===0?dx:q===1?dy:dz,end=to[q],st=from[q];
   if(st>=end){far=-2*extent;break;}
   if(Math.abs(d)<1e-8){if(o<st||o>=end)far=-2*extent;continue;}
   const p=(st-o)/d,r=(end-o)/d;
   near=Math.max(near,Math.min(p,r));far=Math.min(far,Math.max(p,r));
  }
  const i=4*j;bg(i);
  if(near>=far)continue;
  let peak=-Infinity,remain=1,red=0,green=0,blue=0;
  for(let d=near+.0001;d<far;d+=jump){
   const xx=Math.floor(a+d*dx),yy=Math.floor(b+d*dy),zz=Math.floor(c+d*dz);
   if(xx<0||xx>=nx||yy<0||yy>=ny||zz<0||zz>=nz)continue;
   const voxel=v.start+xx*ix+yy*iy+zz*iz;if(excluded?.[voxel])continue;
   const val=src[voxel];
   if(mx){if(val>peak){peak=val;hits[j]=xx+nx*(yy+ny*zz);}continue;}
   if(vrt){
    if(!Number.isFinite(val)||val< -1024)continue;
    const start=4*Math.min(4095,Math.round(val)+1024),a=lut[start];
    if(a===0)continue;
    const opacity=remain*a;
    const amount=opacity*Math.max(.38,Math.min(1.22,.97-d/extent));
    red+=amount*lut[start+1];green+=amount*lut[start+2];blue+=amount*lut[start+3];remain-=opacity;
    if(hits[j]===-1&&remain<.8)hits[j]=xx+nx*(yy+ny*zz);
    if(remain<.012)break;
    continue;
   }
   if(organ){
    const m=palette?visible?.[val]?val:0:bit?val&bit:v.demo?val&7:val;
    if(!m)continue;
    // In focus view prefer the selected label anywhere along this ray.
    // Other visible structures provide context only and do not occlude the target.
    if(reveal&&m!==reveal.id){
     if(hits[j]===-1&&reveal.opacity>0){color[j]=m;hits[j]=xx+nx*(yy+ny*zz);depth[j]=d;}
     continue;
    }
    color[j]=palette?m:m&1?0:m&2?1:2;
   }else{if(!(val>=t))continue;color[j]=3;}
   hits[j]=xx+nx*(yy+ny*zz);depth[j]=d;break;
  }
  if(vrt){pixels[i]=red+3*remain;pixels[i+1]=green+7*remain;pixels[i+2]=blue+11*remain;}
  if(mx&&peak> -Infinity){
   pixels[i]=pixels[i+1]=pixels[i+2]=255*((peak-v.c)/wl+.5);
  }
 }
 // Smooth only lighting normals within the same label and shallow depth range.
 // Coverage, picking, slice samples and exported meshes still use the original voxels.
 if(!mx&&!vrt){
  const normals=organ&&!interactive?softDepth(depth,color,w,px):depth;
  for(let k=0;k<w*w;k++){
   const d=depth[k];if(!Number.isFinite(d))continue;
   const x=k%w,y=Math.floor(k/w),d0=normals[k];
   let light=0,shade=0;
   for(const r of [1,2,4]){
    const grad=(step:number,pos:number)=>{
     const left=pos>=r?k-step:-1,right=pos<w-r?k+step:-1;
     const lim=Math.max(10,4*r*px);
     const sample=(q:number)=>{
      if(q<0)return d0;
      const z=normals[q];
      if(z<d0-1.5)shade+=Math.min(1,(d0-z)/10);
      return color[q]===color[k]&&Math.abs(z-d0)<lim?z:d0;
     };
     return (sample(right)-sample(left))/(2*r*px);
    };
    const gx=grad(r,x),gy=grad(w*r,y);
    const diffuse=Math.max(0,(.81-.37*gx-.43*gy)/Math.hypot(gx,gy,1));
    light+=.24+.70*diffuse+.12*diffuse**18;
   }
   // Short-range ambient shadow under nearer surfaces, ignoring hidden context in focus mode.
   let cavity=0;
   if(organ&&!interactive&&(!reveal||color[k]!==reveal.id)){
    const radius=Math.max(3,Math.round(9/px));
    for(const r of [radius,2*radius])for(const j of [k-r,k+r,k-w*r,k+w*r]){
     if(j<0||j>=depth.length||Math.abs(j%w-x)>r)continue;
     const dz=d-depth[j];
     if(dz>0&&dz<65)cavity+=Math.min(1,dz/(px*r))*(1-dz/65);
    }
   }
   const intensity=light/3*Math.max(.38,Math.min(1.09,.86-1.1*d/extent))*(1-.045*shade)*(1-.062*cavity);
   const rgb=(palette??hues)[color[k]];
   for(let i=0;i<3;i++){
    const channel=rgb[i]*intensity;
    pixels[k*4+i]=reveal&&color[k]!==reveal.id?pixels[k*4+i]+reveal.opacity*(channel-pixels[k*4+i]):channel;
   }
  }
 }
 ctx.putImageData(img,0,0);return hits;
}
export function worstSlice(v:Volume,labels:Uint8Array,bit:number){
 const [nx,ny,nz]=v.n;let best=-1,first=0,bx=0,by=0,pr=0,ref=0,match=0;
 for(let z=0;z<nz;z++){
  let errors=0,xsum=0,ysum=0;
  for(let y=0;y<ny;y++){
   let i=offset(v,0,y,z);
   for(let x=0;x<nx;x++,i+=v.step[0]){
    const m=labels[i],a=!!(m&bit),b=!!(m&(bit<<3));if(a)pr++;if(b)ref++;if(a&&b)match++;
    if(a!==b){errors++;xsum+=x;ysum+=y;}
   }
  }
  if(errors>best){best=errors;first=z;bx=xsum;by=ysum;}
 }
 // Pick the actual discrepant voxel nearest the centre of discrepancies.
 let pos=[nx>>1,ny>>1,first],dist=Infinity;
 if(best>0)for(let y=0;y<ny;y++)for(let x=0;x<nx;x++){
  const m=labels[offset(v,x,y,first)];if(!!(m&bit)===!!(m&(bit<<3)))continue;
  const d=(x-bx/best)**2+(y-by/best)**2;if(d<dist){dist=d;pos=[x,y,first];}
 }
 return {pos,best,pr,ref,match,dice:pr+ref?2*match/(pr+ref):NaN};
}
