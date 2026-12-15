import type {Volume} from "./volume.ts";
import {shell,type Shell,type ShellInput} from "./shell.ts";

export type Studio={light:number;contrast:number;pan:number[];pivot?:number[];smooth:boolean;shift:number;high:boolean};
export const defaults=():Studio=>({light:320,contrast:1,pan:[0,0],smooth:true,shift:0,high:false});
export function framing(v:Volume,yaw:number,pitch:number,zoom:number,opt:Studio){
 const cy=Math.cos(yaw),sy=Math.sin(yaw),cp=Math.cos(pitch),sp=Math.sin(pitch);
 const origin=v.n.map((n,i)=>opt.pivot?opt.pivot[i]+.5:n*.5);
 const extent=Math.max(...v.n.map((n,i)=>n*v.mm[i]))*1.11;
 return {cy,sy,cp,sp,extent,span:extent/zoom,origin};
}
export function lighting(opt:Studio){
 const az=opt.light*Math.PI/180;
 return {lx:Math.sin(az)*.71,ly:-Math.cos(az)*.71,lz:.704,contrast:opt.contrast};
}
type Layers={palette:number[][];visible:Uint8Array;reveal?:{id:number;opacity:number}};
type Cache={mask:Uint8Array;key:string;exclude?:Uint8Array;data?:Shell};
let cache:Cache|undefined;
export function clearShell(){cache=undefined;}
function surfaceGeometry(v:Volume,mask:Uint8Array,opt:ShellInput){
 const key=[v.start,...v.n,...v.step,...v.mm,opt.clip,opt.box?.min,opt.box?.max,...opt.table].join("/");
 if(cache?.mask===mask&&cache.key===key&&cache.exclude===opt.excluded)return cache.data;
 cache=undefined;
 const data=shell(v,mask,opt);
 cache={mask,key,exclude:opt.excluded,data};return data;
}

// Smooth-shaded orthographic software rasterizer. Keep selection/depth separate
// from colour; a hit is always an original label sample, never a filtered point.
export function drawShell(canvas:HTMLCanvasElement,v:Volume,mask:Uint8Array,yaw:number,pitch:number,zoom:number,
 studio:Studio,options:ShellInput,layers:Layers){
 const data=surfaceGeometry(v,mask,options);if(!data)return;
 const {points,normals,quads:q,owners,ids}=data;
 const {cy,sy,cp,sp,extent,span,origin}=framing(v,yaw,pitch,zoom,studio);
 const {lx,ly,lz,contrast}=lighting(studio);
 const w=Math.min(studio.high?1600:1220,Math.max(544,Math.round(canvas.clientWidth*(studio.high?2.2:1.55))));
 if(canvas.width!==w||canvas.height!==w){canvas.width=w;canvas.height=w;}
 const ctx=canvas.getContext("2d",{alpha:false})!,img=ctx.createImageData(w,w),pixels=img.data;
 const depth=new Float32Array(w*w).fill(Infinity),hits=new Int32Array(w*w).fill(-1),colors=new Uint8Array(w*w);
 const normalX=new Float32Array(w*w),normalY=new Float32Array(w*w),normalZ=new Float32Array(w*w);
 const px=span/w;
 const [ox,oy,oz]=v.mm.map((m,i)=>(origin[i]-v.n[i]*.5)*m);
 const u0=w*(.5+studio.pan[0])-.5,l0=w*(.5+studio.pan[1])-.5;
 const screen=new Float32Array(points.length);
 for(let i=0;i<points.length;i+=3){
  const x=points[i]-ox,y=points[i+1]-oy,z=points[i+2]-oz,d=x*sy-y*cy;
  screen[i]=u0+(x*cy+y*sy)/px;screen[i+1]=l0+(d*sp-z*cp)/px;screen[i+2]=-d*cp-z*sp;
 }
 const {palette,visible,reveal}=layers,focus=reveal?.id??0,opacity=reveal?.opacity??1;
 function triangle(a:number,b:number,c:number,id:number,source:number){
  const ax=screen[a],ay=screen[a+1],bx=screen[b],by=screen[b+1],cx=screen[c],cy=screen[c+1];
  const u=bx-ax,v=by-ay,r=cx-ax,s=cy-ay;
  const det=u*s-r*v;if(det>=-1e-9)return;
  const x0=Math.max(0,Math.ceil(Math.min(ax,bx,cx))),x1=Math.min(w-1,Math.floor(Math.max(ax,bx,cx)));
  if(x0>x1)return;
  const y0=Math.max(0,Math.ceil(Math.min(ay,by,cy))),y1=Math.min(w-1,Math.floor(Math.max(ay,by,cy)));
  const isTarget=id===focus;
  for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){
   const i=x+y*w;
   const f=((x-ax)*s-(y-ay)*r)/det,h=((y-ay)*u-(x-ax)*v)/det,g=1-h-f;
   if(g< -1e-6||f< -1e-6||h< -1e-6)continue;
   const d=screen[a+2]*g+screen[b+2]*f+screen[c+2]*h;
   if(focus&&isTarget!==(colors[i]===focus)?!isTarget:d>=depth[i])continue;
   depth[i]=d;colors[i]=id;hits[i]=source;
   normalX[i]=g*normals[a]+f*normals[b]+h*normals[c];
   normalY[i]=g*normals[a+1]+f*normals[b+1]+h*normals[c+1];
   normalZ[i]=g*normals[a+2]+f*normals[b+2]+h*normals[c+2];
  }
 }
 for(let k=0;k<owners.length;k++){
  const id=ids[k];if(!visible[id]||(!opacity&&id!==focus))continue;
  const i=4*k,a=q[i]*3,b=q[i+1]*3,c=q[i+2]*3,d=q[i+3]*3;
  triangle(a,b,c,id,owners[k]);triangle(a,c,d,id,owners[k]);
 }

 // Local ambient occlusion sampled in millimetres. The highlighted layer
 // never receives shadows from structures it has deliberately displaced.
 const sample=[];
 for(let j=0;j<32;j++){
  const t=j*2.39996323,r=Math.max(1,(1.2+25*(j/32)**2)/px);
  const dx=Math.round(r*Math.cos(t)),dy=Math.round(r*Math.sin(t));
  sample.push({dx,dy,dist:Math.sqrt(dx*dx+dy*dy)*px,weight:1+.42*(dx*lx+dy*ly)/r});
 }
 const hx=lx/1.846,hy=ly/1.846,hz=(1+lz)/1.846;
 for(let y=0,i=0;y<w;y++)for(let x=0;x<w;x++,i++){
  const k=i*4,id=colors[i];
  pixels[k]=3;pixels[k+1]=7;pixels[k+2]=11;pixels[k+3]=255;
  if(!id)continue;
  const d=depth[i],a=normalX[i],b=normalY[i],c=normalZ[i],e=sy*a-cy*b;
  const len=1/Math.sqrt(a*a+b*b+c*c+1e-10);
  const nx=(a*cy+b*sy)*len,ny=(e*sp-c*cp)*len,nz=Math.max(0,(e*cp+c*sp)*len);
  let shade=0;
  for(let j=0;j<sample.length;j++){
   const {dx,dy,dist,weight}=sample[j],xx=x+dx,yy=y+dy;
   if(xx<0||xx>=w||yy<0||yy>=w)continue;
   const l=xx+yy*w,dz=d-depth[l];
   if(!(dz>0&&dz<68)||focus&&id===focus&&colors[l]!==id)continue;
   const above=(nx*dx*px+ny*dy*px+nz*dz)/Math.sqrt(dist*dist+dz*dz);
   if(above>.07)shade+=weight*(above-.07)*(1-dz/68);
  }
  const lambert=Math.max(0,(nx*lx+ny*ly+nz*lz+.14)/1.14);
  const spec=Math.pow(Math.max(0,nx*hx+ny*hy+nz*hz),26);
  const side=(1-nz)**3,sky=.1*(1-ny)+.08*side;
  const ao=Math.max(.26,1-.082*shade*contrast);
  const tone=Math.max(.42,Math.min(1.16,.81-d/extent*.89))*ao;
  const diffuse=(.16+sky+.78*lambert+.145*spec)*tone;
  const rgb=palette[id],mix=id!==focus?opacity:1;
  for(let j=0;j<3;j++){
   const value=rgb[j]*diffuse;
   pixels[k+j]+=mix*(value-pixels[k+j]);
  }
 }
 ctx.putImageData(img,0,0);return hits;
}
