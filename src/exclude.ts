import {offset,type Volume} from "./volume.ts";
// Only suppress broad, thin, disconnected posterior objects below a large body section.
export function tableMask(g:Volume){
 const [w,h,d]=g.n,out=new Uint8Array(g.data.length);
 const seen=new Uint8Array(w*h),q=new Int32Array(w*h);
 for(let z=0;z<d;z++){
  let lo=h,area=0;
  for(let y=0,j=0;y<h;y++)for(let x=0,i=offset(g,0,y,z);x<w;x++,j++,i+=g.step[0])seen[j]=+(g.data[i]>-450);
  const slabs:{y:number;points:Int32Array}[]=[];
  for(let j=0;j<w*h;j++){
   if(!seen[j])continue;
   let end=1,x1=w,y1=h,x2=0,y2=0;seen[j]=0;q[0]=j;
   const visit=(k:number)=>{if(seen[k]){q[end++]=k;seen[k]=0;}};
   for(let k=0;k<end;k++){
    const i=q[k],x=i%w,y=(i/w)|0;
    if(x<x1)x1=x;if(x>x2)x2=x;if(y<y1)y1=y;if(y>y2)y2=y;
    if(x)visit(i-1);if(x+1<w)visit(i+1);if(y)visit(i-w);if(y+1<h)visit(i+w);
   }
   if(end>area){area=end;lo=y2;}
   if(y1>h*.58&&(x2-x1)*g.mm[0]>90&&(y2-y1)*g.mm[1]<35&&(x2-x1)*g.mm[0]>(y2-y1)*g.mm[1]*4)slabs.push({y:y1,points:q.slice(0,end)});
  }
  if(area*g.mm[0]*g.mm[1]<4000)continue;
  for(const s of slabs)if(s.y>lo)for(const p of s.points)out[offset(g,p%w,(p/w)|0,z)]=1;
 }
 return out;
}
export function ball(g:Volume,p:number[],radius:number,out:Uint8Array){
 const r=g.mm.map(v=>Math.floor(radius/v));
 for(let z=-r[2];z<=r[2];z++)for(let y=-r[1];y<=r[1];y++)for(let x=-r[0];x<=r[0];x++){
  if((x*g.mm[0])**2+(y*g.mm[1])**2+(z*g.mm[2])**2>radius**2)continue;
  const i=x+p[0],j=y+p[1],k=z+p[2];
  if(i>=0&&j>=0&&k>=0&&i<g.n[0]&&j<g.n[1]&&k<g.n[2])out[offset(g,i,j,k)]=1;
 }
}
