import {demand} from "./dicom.ts";
import {offset,type Volume} from "./volume.ts";
import {axes,point3,visitRegion,type Mark} from "./markup.ts";

// Lower envelope of parabolas gives the squared Euclidean distance on each axis.
function distance(mask:Uint8Array,w:number,h:number,sx:number,sy:number,foreground:number){
 const data=new Float64Array(mask.length),max=Math.max(w,h);
 const ids=new Int32Array(max),cut=new Float64Array(max+1),values=new Float64Array(max);
 for(let i=0;i<data.length;i++)data[i]=mask[i]===foreground?0:Infinity;
 function line(start:number,inc:number,n:number,mm:number){
  const f=mm*mm;let top=-1;
  for(let q=0;q<n;q++){
   values[q]=data[start+q*inc];if(values[q]===Infinity)continue;
   let at=-Infinity;
   while(top>=0){
    const i=ids[top];at=(values[q]-values[i])/(2*f*(q-i))+(q+i)/2;
    if(at>cut[top])break;
    top--;
   }
   ++top;cut[top]=top===0?-Infinity:at;ids[top]=q;
  }
  if(top<0)return;
  let k=0;
  for(let x=0;x<n;x++){
   while(k<top&&cut[k+1]<x)k++;
   const i=ids[k];data[start+x*inc]=values[i]+f*(x-i)**2;
  }
 }
 for(let y=0;y<h;y++)line(y*w,1,w,sx);
 for(let x=0;x<w;x++)line(x,w,h,sy);
 return data;
}
export function fillContours(g:Volume,a:Mark,b:Mark){
 demand(a.axis===b.axis&&a.z!==b.z&&[a,b].every(m=>["roi","oval","free"].includes(m.kind)),"请选择同一方向、不同层的两个闭合选区");
 if(a.z>b.z)[a,b]=[b,a];
 const [i,j,k]=axes[a.axis],x0=Math.min(a.a[0],b.a[0])-1,y0=Math.min(a.a[1],b.a[1])-1;
 const w=Math.max(a.b[0],b.b[0])-x0+2,h=Math.max(a.b[1],b.b[1])-y0+2;
 demand(w*h<=2000000&&w*h*(b.z-a.z+1)<=65000000,"勾画区域过大，请缩小选区或缩短层间跨度");
 const signed=(m:Mark)=>{
  const region=new Uint8Array(w*h);visitRegion(m,(x,y)=>{region[(y-y0)*w+x-x0]=1;});
  demand(region.some(Boolean),"选区没有包含有效体素");
  const inner=distance(region,w,h,g.mm[i],g.mm[j],0);
  const outer=distance(region,w,h,g.mm[i],g.mm[j],1);
  for(let z=0;z<inner.length;z++)inner[z]=Math.sqrt(inner[z])-Math.sqrt(outer[z]);
  return inner;
 };
 const left=signed(a),right=signed(b),out=new Uint8Array(g.data.length);
 const base=point3(g,a.axis,x0,y0,a.z),start=offset(g,base[0],base[1],base[2]),dy=g.step[j]*(a.axis?-1:1);
 for(let z=a.z;z<=b.z;z++){
  const weight=(z-a.z)/(b.z-a.z);let occupied=0;
  for(let y=1;y<h-1;y++){
   let p=start+y*dy+(z-a.z)*g.step[k]+g.step[i];
   for(let x=1;x<w-1;x++,p+=g.step[i]){
    const q=y*w+x;
    if(left[q]*(1-weight)+right[q]*weight>0){out[p]=1;occupied++;}
   }
  }
  demand(occupied>0,"两处轮廓相距过远，插值将产生空层。请缩短跨度重新选择");
 }
 return out;
}
export function boxSculpt(g:Volume,mask:Uint8Array,min:number[],max:number[],keep:boolean){
 const out=new Uint8Array(mask.length);
 if(!keep)out.set(mask);
 for(let z=min[2];z<=max[2];z++)for(let y=min[1];y<=max[1];y++){
  let h=offset(g,min[0],y,z);
  for(let x=min[0];x<=max[0];x++,h+=g.step[0])out[h]=keep?mask[h]:0;
 }
 return out;
}
