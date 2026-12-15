import {demand} from "./dicom.ts";
import {type Volume,offset} from "./volume.ts";
import type {Map3} from "./follow.ts";
import {warpedPoint,type Field} from "./deform.ts";
export const names291=["背景","脾","右肾","左肾","胆囊","肝","胃","胰腺","右肾上腺","左肾上腺","左肺上叶","左肺下叶","右肺上叶","右肺中叶","右肺下叶","食管","气管","甲状腺","小肠","十二指肠","结肠","膀胱","前列腺","左肾囊肿","右肾囊肿"];
const base=[[245,123,113],[138,173,255],[114,208,211],[149,203,120],[214,126,76],[236,177,114],[255,133,179],[190,187,78],[147,213,88],[63,201,198],[69,144,164],[135,157,253],[164,125,238],[89,114,221],[236,188,96],[249,153,170],[228,120,212],[209,150,122],[254,178,72],[146,196,105],[124,203,180],[198,156,245],[93,149,220],[186,167,234]];
export const palette=Array.from({length:256},(_,i)=>i===0?[0,0,0]:i===255?[255,111,51]:base[(i-1)%base.length]);
export const statsFor=(m:Uint8Array)=>{
 const counts=new Uint32Array(256);
 for(let i=0;i<m.length;i++)counts[m[i]]++;
 return Array.from(counts,(n,id)=>({n,id})).filter(x=>x.id&&x.n);
};
export function replaceLabel(old:Uint8Array,layer:Uint8Array,id:number){
 demand(old.length===layer.length&&id>=1&&id<=255&&Number.isInteger(id),"标签与网格不匹配");
 const out=old.slice();let conflict=0,added=0;
 for(let j=0;j<old.length;j++){
  if(old[j]===id)out[j]=0;
  if(layer[j]){if(!out[j]){out[j]=id;added++;}else conflict++;}
 }
 demand(added>0,"无可写入区域，其他器官的标签受保护");return {out,conflict};
}
// Image-driven, axial 2D removal of exterior air followed by a seeded 3D connectivity test.
// Candidates are aerated regions, not complete anatomic lungs. No inference of diseased tissue.
export function lungAir(g:Volume){
 const [w,h,d]=g.n;
 demand(g.unit==="HU"&&!g.tilted&&d>=30&&w>=96&&h>=96,"自动含气区仅支持轴位胸部 HU CT");
 const plane=w*h,out=new Uint8Array(g.data.length),buf=new Uint8Array(plane),queue=new Int32Array(plane);
 const peaks=[0,0,0],seeds=[0,0,0],area=g.mm[0]*g.mm[1];
 for(let z=0;z<d;z++){
  for(let y=0,i=0;y<h;y++)for(let x=0,j=offset(g,0,y,z);x<w;x++,i++,j+=g.step[0]){
   const u=g.data[j];buf[i]=!isFinite(u)||u< -400?1:0;
  }
  for(let start=0;start<plane;start++){
   if(!buf[start])continue;
   let n=1,edge=false,sum=0;queue[0]=start;buf[start]=0;
   for(let p=0;p<n;p++){
    const j=queue[p],x=j%w;sum+=x;
    if(!x||x===w-1||j<w||j>=plane-w)edge=true;
    if(x&&buf[j-1]){buf[j-1]=0;queue[n++]=j-1;}
    if(x<w-1&&buf[j+1]){buf[j+1]=0;queue[n++]=j+1;}
    if(j>=w&&buf[j-w]){buf[j-w]=0;queue[n++]=j-w;}
    if(j<plane-w&&buf[j+w]){buf[j+w]=0;queue[n++]=j+w;}
   }
   if(edge||n*area<230)continue;
   const mid=sum/n/w,side=mid<.44?2:mid>.56?1:0;
   if(!side&&n*area<4000)continue;
   for(let p=0;p<n;p++){
    const a=queue[p],x=a%w,j=offset(g,x,Math.floor(a/w),z);
    if(g.data[j]>=-1024)out[j]=side||((x>w/2)?1:2);
   }
   if(side&&n>peaks[side]&&out[offset(g,start%w,Math.floor(start/w),z)]){
    peaks[side]=n;seeds[side]=start+plane*z;
   }
  }
 }
 const q=new Int32Array(Math.min(out.length,12000000));
 for(const side of [1,2]){
  demand(peaks[side]*area>1800,"找不到有效的双侧含气区，请核对检查范围");
  const seed=seeds[side];let head=0,tail=0;
  const push=(i:number,j:number)=>{
   if(out[j]===side){demand(tail<q.length,"含气区过大");out[j]+=10;q[tail++]=i;}
  };
  push(seed,offset(g,seed%w,Math.floor(seed/w)%h,Math.floor(seed/plane)));
  while(head<tail){
   const i=q[head++],x=i%w,y=Math.floor(i/w)%h,z=Math.floor(i/plane),j=offset(g,x,y,z);
   if(x)push(i-1,j-g.step[0]);if(x<w-1)push(i+1,j+g.step[0]);
   if(y)push(i-w,j-g.step[1]);if(y<h-1)push(i+w,j+g.step[1]);
   if(z)push(i-plane,j-g.step[2]);if(z<d-1)push(i+plane,j+g.step[2]);
  }
  demand(tail*area*g.mm[2]>120000,"含气区过小，请复核覆盖范围");
 }
 for(let i=0;i<out.length;i++)out[i]=out[i]>10?out[i]-10:0;
 return out;
}
// Categorical nearest-neighbour sampling, using the intensity registration only.
export function compareRegions(a:Volume,b:Volume,ma:Uint8Array,mb:Uint8Array,m:Map3,f?:Field){
 const counts=Array.from({length:256},()=>[0,0,0]);
 for(let z=1;z<a.n[2];z+=2)for(let y=1;y<a.n[1];y+=3)for(let x=1;x<a.n[0];x+=3){
  const p=warpedPoint(m,f,x,y,z).map(Math.round);
  if(p.some((v,i)=>v<0||v>=b.n[i]))continue;
  const i=offset(a,x,y,z),j=offset(b,p[0],p[1],p[2]);
  if(!isFinite(a.data[i])||!isFinite(b.data[j]))continue;
  const u=ma[i],v=mb[j];counts[u][0]++;counts[v][1]++;if(u===v)counts[u][2]++;
 }
 return counts.map(([u,v,k])=>u+v>0?2*k/(u+v):null);
}
