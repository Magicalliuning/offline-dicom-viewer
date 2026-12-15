import {basis,obliquePoint,curve,interp,axesLPS} from "./reformat.ts";
import {compass} from "./dicom.ts";
import type {Volume} from "./volume.ts";
export type Track={plane:number;points:number[][]};
export function reformatDisplay(canvas:HTMLCanvasElement,g:Volume,position:number[],az:number,el:number,track:Track|undefined,
 zoom:number,fast:boolean,tone:(v:number)=>number){
 const w=canvas.width=fast?175:Math.min(720,Math.max(300,canvas.clientWidth)),ctx=canvas.getContext("2d")!;
 const c=(w-1)/2;
 canvas.height=w;
 const {u,v}=basis(az,el);
 const img=ctx.createImageData(w,w),rgba=img.data;
 ctx.fillStyle="#020406";ctx.fillRect(0,0,w,w);ctx.font=Math.max(11,w*.035)+"px sans-serif";ctx.textAlign="center";ctx.fillStyle="#c5ddd9";
 if(track&&track.points.length<2){ctx.fillText("请在同一切面加入两个以上路径点",c,c,w*.92);return;}
 const bend=track?curve(g,track.plane,track.points):undefined;
 const height=bend?(g.n[bend.k]-1)*g.mm[bend.k]:0;
 const fov=bend?Math.max(bend.length,height):Math.max(...g.n.map((n,i)=>n*g.mm[i]));
 const scale=fov*1.06/(w-1)/zoom;
 const at=(x:number,y:number)=>{
  const dx=(x-c)*scale,dy=(y-c)*scale;
  if(!bend)return obliquePoint(g,position,u,v,dx,dy);
  if(Math.abs(dx)>bend.length*.5||Math.abs(dy)>height*.5)return undefined;
  return bend.at(dx+bend.length/2,dy+height/2);
 };
 for(let y=0,r=0;y<w;y++)for(let x=0;x<w;x++,r+=4){
  const q=at(x,y),a=q?interp(g,q[0],q[1],q[2]):NaN;
  rgba[r]=rgba[r+1]=rgba[r+2]=isFinite(a)?tone(a):0;rgba[r+3]=255;
 }
 ctx.putImageData(img,0,0);
 ctx.shadowBlur=2;ctx.shadowColor="black";
 const size=w*.05;
 if(bend){
  ctx.fillText("起",size,c);ctx.fillText("止",w-size,c);
  ctx.fillText(compass(g.dir[bend.k]),c,size);ctx.fillText(compass(g.dir[bend.k],-1),c,w-size*.5);
 }else{
  ctx.fillText(compass(axesLPS(g,u),-1),size,c);ctx.fillText(compass(axesLPS(g,u)),w-size,c);
  ctx.fillText(compass(axesLPS(g,v),-1),c,size);ctx.fillText(compass(axesLPS(g,v)),c,w-size*.6);
  ctx.strokeStyle="#6cf1d6";ctx.beginPath();ctx.moveTo(c-9,c);ctx.lineTo(c+9,c);ctx.moveTo(c,c-9);ctx.lineTo(c,c+9);ctx.stroke();
 }
 const rule=[100,50,20,10,5,1].find(l=>l/scale<w*.24);
 if(rule){ctx.fillRect(size,w-size,rule/scale,1.5);ctx.fillText(rule+" mm",size+rule/scale+size,w-size*.8);}
 return (x:number,y:number)=>{
  const p=at(x*w-.5,y*w-.5);
  if(!p||p.some((a,i)=>a<0||a>g.n[i]-1))return;
  return p.map(Math.round);
 };
}
