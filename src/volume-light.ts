import type {Volume} from "./volume.ts";
import type {Bounds} from "./reformat.ts";
import {lighting,framing,type Studio} from "./studio.ts";

// A block stores a conservative upper bound, including neighbouring samples
// at interpolation seams. It can reject empty stretches but never creates HU.
type Bricks={max:Float32Array;wx:number;wy:number};
const brickCache=new WeakMap<Volume["data"],Map<string,Bricks>>();
function bricks(v:Volume){
 const [nx,ny,nz]=v.n,[ix,iy,iz]=v.step,wx=Math.ceil(nx/8),wy=Math.ceil(ny/8),wz=Math.ceil(nz/4);
 const key=[...v.n,...v.step,v.start].join("/");
 let cache=brickCache.get(v.data);
 if(!cache){cache=new Map();brickCache.set(v.data,cache);}
 const old=cache.get(key);if(old)return old;
 const max=new Float32Array(wx*wy*wz).fill(-Infinity);
 for(let z=0;z<nz;z++)for(let y=0;y<ny;y++){
  let i=v.start+z*iz+y*iy;
  const b=wx*((y>>3)+wy*(z>>2));
  for(let x=0;x<nx;x++,i+=ix){
   const val=v.data[i],k=b+(x>>3);if(val>max[k])max[k]=val;
   if((x&7)!==0&&(x&7)!==7&&(y&7)!==0&&(y&7)!==7&&(z&3)!==0&&(z&3)!==3)continue;
   const u=(x&7)===0&&x>0?-1:(x&7)===7&&x<nx-1?1:0;
   const m=(y&7)===0&&y>0?-wx:(y&7)===7&&y<ny-1?wx:0;
   const t=(z&3)===0&&z>0?-wx*wy:(z&3)===3&&z<nz-1?wx*wy:0;
   if(val>max[k+u])max[k+u]=val;if(val>max[k+m])max[k+m]=val;if(val>max[k+t])max[k+t]=val;
   if(val>max[k+u+m])max[k+u+m]=val;if(val>max[k+u+t])max[k+u+t]=val;
   if(val>max[k+m+t])max[k+m+t]=val;if(val>max[k+u+m+t])max[k+u+m+t]=val;
  }
 }
 const result={max,wx,wy};cache.set(key,result);return result;
}
export function transfer(mode:string){
 // Each knot is HU, attenuation per mm, and illustrative material reflectance.
 if(mode==="vrSoft")return [[-210,0,112,70,53],[-95,.018,190,143,116],[20,.038,214,145,119],[100,.067,193,111,86],[270,.12,222,185,146],[710,.4,248,239,216]];
 if(mode==="vrAngio")return [[100,0,127,46,32],[155,.012,174,59,35],[225,.15,214,81,48],[350,.38,242,151,96],[495,.41,229,204,166],[820,.61,249,243,224]];
 return [[155,0,122,82,52],[205,.014,188,133,88],[280,.135,212,171,132],[410,.43,240,212,176],[680,.78,250,235,214],[1050,1.05,255,253,245]];
}
export function volumeCast(canvas:HTMLCanvasElement,g:Volume,yaw:number,pitch:number,mode:string,zoom:number,clip:number,box:Bounds|undefined,density:number,excluded:Uint8Array|undefined,studio:Studio){
 const {cy,sy,cp,sp,origin,extent,span}=framing(g,yaw,pitch,zoom,studio);
 const {lx,ly,lz,contrast}=lighting(studio);
 const w=Math.min(studio.high?1240:864,Math.max(400,Math.round(canvas.clientWidth*(studio.high?1.6:1.08))));
 if(canvas.width!==w||canvas.height!==w){canvas.width=w;canvas.height=w;}
 const ctx=canvas.getContext("2d",{alpha:false})!,img=ctx.createImageData(w,w),rgb=img.data;
 const {n:[nx,ny,nz],mm:[sx,sy0,sz],step:[ix,iy,iz],data,start}=g;
 const step=Math.max(Math.min(sx,sy0,sz)*(studio.high?.33:.5),extent/(studio.high?1700:1100));
 const px=span/w;
 const dx=-sy*cp/sx,dy=cy*cp/sy0,dz=-sp/sz;
 const from=box?box.min.slice():[0,0,0],to=box?box.max.map(a=>a+1):[nx,ny,nz];
 from[1]=Math.max(from[1],Math.ceil(ny*clip/100-.5));
 const [x0,y0,z0]=from,[x1,y1,z1]=to;
 const {max,wx,wy}=bricks(g),lut=new Float32Array(4096*4),knots=transfer(mode),low=knots[0][0]+studio.shift;
 for(let h=0;h<4096;h++){
  const hu=h-1024-studio.shift;
  let id=0;while(id<knots.length-2&&knots[id+1][0]<hu)id++;
  const a=knots[id],b=knots[id+1],f=Math.max(0,Math.min(1,(hu-a[0])/(b[0]-a[0])));
  for(let j=0;j<4;j++)lut[h*4+j]=a[j+1]*(1-f)+f*b[j+1];
  lut[h*4]=1-Math.exp(-lut[h*4]*density*step);
 }
 const linear=(m:number,X:number,Y:number,Z:number)=>{
  const n=m+iz;
  const a=data[m]+(data[m+ix]-data[m])*X,b=data[m+iy]+(data[m+ix+iy]-data[m+iy])*X;
  const c=data[n]+(data[n+ix]-data[n])*X,d=data[n+iy]+(data[n+ix+iy]-data[n+iy])*X;
  return (a+(b-a)*Y)*(1-Z)+(c+(d-c)*Y)*Z;
 };
 const depth=new Float32Array(w*w).fill(Infinity),hits=new Int32Array(w*w).fill(-1);
 const hx=lx/1.846,hy=ly/1.846,hz=(1+lz)/1.846;
 const sxB=dx>0?8:0,syB=dy>0?8:0,szB=dz>0?4:0;
 const skipX=Math.abs(dx)<1e-10,skipY=Math.abs(dy)<1e-10,skipZ=Math.abs(dz)<1e-10;
 for(let row=0,k=0;row<w;row++)for(let col=0;col<w;col++,k++){
  const u=(col+.5-w*(.5+studio.pan[0]))*px,l=(row+.5-w*(.5+studio.pan[1]))*px;
  const a=origin[0]+(u*cy+l*sy*sp)/sx,b=origin[1]+(u*sy-l*cy*sp)/sy0,c=origin[2]-l*cp/sz;
  let near=-extent*2,far=extent*2;
  for(let q=0;q<3;q++){
   const o=q===0?a:q===1?b:c,d=q===0?dx:q===1?dy:dz,end=to[q],st=from[q];
   if(st>=end){far=near;break;}
   if(Math.abs(d)<1e-10){if(o<st||o>=end)far=near;continue;}
   const p=(st-o)/d,r=(end-o)/d;
   near=Math.max(near,Math.min(p,r));far=Math.min(far,Math.max(p,r));
  }
  let remain=1,red=0,green=0,blue=0,mean=0;
  for(let d=near+Math.min(step*.5,(far-near)*.5);d<far;d+=step){
   const x=a+d*dx,y=b+d*dy,z=c+d*dz,xx=x|0,yy=y|0,zz=z|0;
   const bx=xx>>3,by=yy>>3,bz=zz>>2;
   if(max[bx+wx*(by+wy*bz)]<=low){
    const skip=Math.min(skipX?Infinity:((bx<<3)+sxB-x)/dx,skipY?Infinity:((by<<3)+syB-y)/dy,skipZ?Infinity:((bz<<2)+szB-z)/dz);
    d+=Math.max(0,Math.ceil(skip/step)-1)*step;continue;
   }
   const centre=start+xx*ix+yy*iy+zz*iz;
   if(!Number.isFinite(data[centre])||excluded?.[centre])continue;
   // Texel centres, not corners. No interpolation across a crop, omission,
   // or padding. Use the nearest valid sample there, without gradient lighting.
   const p=Math.max(x0,x-.5),q=Math.max(y0,y-.5),r=Math.max(z0,z-.5);
   const i=p|0,j=q|0,h=r|0,fx=p-i,fy=q-j,fz=r-h;
   const m=start+i*ix+j*iy+h*iz,U=i+1<x1?ix:0,V=j+1<y1?iy:0,W=h+1<z1?iz:0;
   const n=m+W;
   let hu=data[centre],gx=0,gy=0,gz=0;
   if(!excluded||!(excluded[m]||excluded[m+U]||excluded[m+V]||excluded[m+U+V]||excluded[n]||excluded[n+U]||excluded[n+V]||excluded[n+U+V])){
    const A=data[m],B=data[m+U],C=data[m+V],D=data[m+U+V],E=data[n],F=data[n+U],G=data[n+V],H=data[n+U+V];
    const ab=A+(B-A)*fx,cd=C+(D-C)*fx,ef=E+(F-E)*fx,gh=G+(H-G)*fx;
    const top=ab+(cd-ab)*fy,bottom=ef+(gh-ef)*fy;
    const val=top+(bottom-top)*fz;
    if(Number.isFinite(val)){
     if(val<=low)continue;
     hu=val;
     gx=-((B-A+(D-C-B+A)*fy)*(1-fz)+(F-E+(H-G-F+E)*fy)*fz)/sx;
     gy=-((cd-ab)*(1-fz)+(gh-ef)*fz)/sy0;gz=-(bottom-top)/sz;
     // Centre differences give continuous illumination across slice boundaries.
     if(!excluded&&i>x0&&j>y0&&h>z0&&i+2<x1&&j+2<y1&&h+2<z1){
      const u=(linear(m-ix,fx,fy,fz)-linear(m+ix,fx,fy,fz))/(2*sx);
      const v=(linear(m-iy,fx,fy,fz)-linear(m+iy,fx,fy,fz))/(2*sy0);
      const w=(linear(m-iz,fx,fy,fz)-linear(m+iz,fx,fy,fz))/(2*sz);
      if(Number.isFinite(u+v+w)){gx=u;gy=v;gz=w;}
     }
    }
   }
   if(hu<=low)continue;
   const off=4*Math.min(4095,Math.max(0,Math.round(hu)+1024)),alpha=lut[off];
   if(!alpha)continue;
   const length=Math.sqrt(gx*gx+gy*gy+gz*gz+240);
   const side=gx*sy-gy*cy,X=(gx*cy+gy*sy)/length,Y=(side*sp-gz*cp)/length,Z=(side*cp+gz*sp)/length;
   const lambert=Math.max(0,lx*X+ly*Y+lz*Z);
   const spec=Math.pow(Math.max(0,X*hx+Y*hy+Z*hz),18);
   const light=Math.max(.28,.86+(.58*lambert+.17*spec-.245)*contrast);
   const weight=remain*alpha,amount=weight*light*Math.min(1.21,Math.max(.5,1.02-d/extent*.88));
   red+=amount*lut[off+1];green+=amount*lut[off+2];blue+=amount*lut[off+3];mean+=weight*d;remain-=weight;
   if(hits[k]===-1&&remain<=.8&&data[centre]>low)hits[k]=xx+nx*(yy+ny*zz);
   if(remain<.012)break;
  }
  if(remain<.76)depth[k]=mean/(1-remain);
  const t=k*4;rgb[t]=red+3*remain;rgb[t+1]=green+7*remain;rgb[t+2]=blue+11*remain;rgb[t+3]=255;
 }

 // Estimate soft contact shadows from the opacity-weighted ray depth.
 const ring=Array.from({length:20},(_,j)=>{
  const r=Math.max(1,(2+16*(j/20)**2)/px);
  return [Math.round(Math.cos(j*2.4)*r),Math.round(Math.sin(j*2.4)*r),r*px];
 });
 for(let k=0;k<depth.length;k++){
  const d=depth[k];if(!Number.isFinite(d))continue;
  let ao=0;
  for(let j=0;j<ring.length;j++){
   const s=ring[j],x=k%w+s[0],i=k+s[0]+w*s[1];
   if(x<0||x>=w||i<0||i>=depth.length)continue;
   const delta=d-depth[i];if(delta>0&&delta<76)ao+=Math.min(1,delta/s[2])*(1-delta/76);
  }
  const scale=Math.max(.46,1-.035*ao*contrast);
  for(let j=k*4;j<k*4+3;j++)rgb[j]*=scale;
 }
 ctx.putImageData(img,0,0);return hits;
}
