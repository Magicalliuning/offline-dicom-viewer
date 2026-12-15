import {demand,type Series} from "./dicom.ts";
import {type Volume,offset,world,type Grid} from "./volume.ts";
export function verifySubject(a:Series,b:Series){
 const x=a.items[0],y=b.items[0];
 demand(x&&y&&!a.issue&&!b.issue&&!a.partial&&!b.partial,"需要两组无冲突的完整检查");
 demand(x.study!==y.study&&x.series!==y.series&&x.modality===y.modality&&x.unit===y.unit,"仅支持不同检查、同模态同标度的序列");
 demand(x.subjectKey&&x.subjectKey===y.subjectKey,"两次检查的去标识代号或机构不一致，或代号缺失");
 demand(!x.studyDay||!y.studyDay||x.studyDay<=y.studyDay,"当前检查晚于所选检查，请先打开前次检查");
 demand(!b.items.some(m=>m.localizer||m.identified===false||m.subjectKey!==x.subjectKey),"后次序列内容不一致");
 const ids=new Set(a.items.map(m=>m.sop));demand(!b.items.some(m=>ids.has(m.sop)),"两组检查引用相同实例");
}
export type Motion={angle:number[];shift:number[]};
export const zero=():Motion=>({angle:[0,0,0],shift:[0,0,0]});
export type Map3=number[];
// Pull from the moving volume. Rotations are in patient LPS around the fixed centre.
// Translation is relative to the two field centres, independent of arbitrary study origins.
export function mapping(a:Grid,b:Grid,m:Motion):Map3{
 const [x,y,z]=m.angle.map(n=>n*Math.PI/180),cx=Math.cos(x),sx=Math.sin(x),cy=Math.cos(y),sy=Math.sin(y),cz=Math.cos(z),sz=Math.sin(z);
 const rotate=([i,j,k]:number[])=>{
  const p=cx*j-sx*k,q=cx*k+sx*j,u=cy*i+sy*q;
  return [cz*u-sz*p,sz*u+cz*p,cy*q-sy*i];
 };
 const mat=a.dir.map(rotate),out:number[]=[];
 for(let r=0;r<3;r++){
  const dot=(p:number[])=>p.reduce((s,k,j)=>s+k*b.dir[r][j],0)/b.mm[r];
  const row=mat.map((v,j)=>dot(v)*a.mm[j]);
  out.push(...row,(b.n[r]-1)/2+dot(m.shift)-row.reduce((s,k,j)=>s+k*(a.n[j]-1)/2,0));
 }
 return out;
}
export function mapPoint(m:Map3,x:number,y:number,z:number){
 return [0,4,8].map(k=>m[k]*x+m[k+1]*y+m[k+2]*z+m[k+3]);
}
export function reportTransform(a:Grid,b:Grid,m:Motion){
 const matrix=mapping(a,b,m);
 return {direction:"fixed voxel -> moving voxel (centres, display order)",matrix,rotationXYZdegrees:m.angle,centreShiftLPSmm:m.shift,
  geometry:[a,b].map(g=>({n:g.n,originLPSmm:world(g,[0,0,0]),spacing:g.mm,direction:g.dir}))};
}
// Trilinear interpolation used directly on the displayed slices. Never extrapolate padding.
export function sample(g:Volume,m:Map3,i:number,j:number,k:number){
 const x=m[0]*i+m[1]*j+m[2]*k+m[3],y=m[4]*i+m[5]*j+m[6]*k+m[7],z=m[8]*i+m[9]*j+m[10]*k+m[11];
 if(!(x>=0&&y>=0&&z>=0&&x<=g.n[0]-1&&y<=g.n[1]-1&&z<=g.n[2]-1))return NaN;
 const a=Math.min(x|0,g.n[0]-2),b=Math.min(y|0,g.n[1]-2),c=Math.min(z|0,g.n[2]-2);
 const p=offset(g,a,b,c),dx=g.step[0],dy=g.step[1],dz=g.step[2],f=x-a,h=y-b,l=z-c,d=g.data;
 const lin=(u:number,v:number,t:number)=>t===0?u:t===1?v:u+(v-u)*t;
 return lin(lin(lin(d[p],d[p+dx],f),lin(d[p+dy],d[p+dy+dx],f),h),
  lin(lin(d[p+dz],d[p+dz+dx],f),lin(d[p+dz+dy],d[p+dz+dy+dx],f),h),l);
}
function points(a:Volume,step:number,check=false){
 const out:number[]=[],n=a.n;
 const inc=a.mm.map(s=>Math.max(1,Math.round(step/s)));
 for(let k=0;k<3;k++)inc[k]=Math.max(inc[k],Math.ceil(n[k]/60));
 const start=inc.map(s=>Math.floor(s*(check?.72:.26)));
 for(let z=start[2];z<n[2];z+=inc[2])for(let y=start[1];y<n[1];y+=inc[1])for(let x=start[0];x<n[0];x+=inc[0]){
  const val=a.data[offset(a,x,y,z)];
  if(Number.isFinite(val)&&(a.unit!=="HU"||val> -980))out.push(x,y,z,val);
 }
 demand(out.length>=512,"可用体素太少，无法配准");return new Float64Array(out);
}
function objective(b:Volume,mat:Map3,q:Float64Array){
 let n=0,u=0,v=0,s=0,t=0,uv=0;
 const ct=b.unit==="HU";
 for(let i=0;i<q.length;i+=4){
  const y=sample(b,mat,q[i],q[i+1],q[i+2]);
  if(!Number.isFinite(y))continue;
  const x=q[i+3],p=ct?Math.max(-850,Math.min(450,x)):x,r=ct?Math.max(-850,Math.min(450,y)):y;
  u+=p;v+=r;s+=p*p;t+=r*r;uv+=p*r;n++;
 }
 const cov=n*4/q.length,den=Math.sqrt(Math.max(0,n*s-u*u)*Math.max(0,n*t-v*v));
 const corr=den>1e-6?(n*uv-u*v)/den:-1;
 return {corr,cov,cost:cov<.60?-2:corr-.22*(1-cov)};
}
export async function register(a:Volume,b:Volume,update:(msg:string)=>void){
 demand(a!==b&&a.unit===b.unit&&a.n.concat(b.n).every(x=>x>=12),"需要同模态、可比强度的两组三维检查，每轴至少 12 层");
 demand(a.n.every((n,i)=>{const r=n*a.mm[i]/(b.n[i]*b.mm[i]);return r>=.6&&r<=1.67;}),"扫描覆盖范围差别过大，暂不支持刚体配准");
 let best=zero();
 const evaluate=(p:Motion,q:Float64Array)=>objective(b,mapping(a,b,p),q);
 for(const [level,stride,mm,deg] of [[1,11,12,4],[2,7,4,1.5],[3,5,1.5,.6],[4,4,.5,.25]]){
  const q=points(a,stride);let opt=evaluate(best,q).cost;
  for(let round=0;round<7;round++){
   update("六自由度刚体配准 · 第 "+level+" / 4 级 · "+(round+1));await new Promise(r=>setTimeout(r,0));
   let improved=false;
   for(let j=0;j<6;j++){
    const anchor=best;
    for(const mult of level===1&&round===0&&j<3?[-4,-2,-1,1,2,4]:[-1,1]){
     const p={shift:anchor.shift.slice(),angle:anchor.angle.slice()};
     if(j<3)p.shift[j]+=mm*mult;else p.angle[j-3]+=deg*mult;
     if(p.shift.some(v=>Math.abs(v)>65)||p.angle.some(v=>Math.abs(v)>14))continue;
     const val=evaluate(p,q).cost;
     if(val>opt+1e-7){opt=val;best=p;improved=true;}
    }
   }
   if(!improved)break;
  }
 }
 const test=points(a,6,true),before=evaluate(zero(),test),after=evaluate(best,test);
 demand(after.cov>=.68&&after.corr>.40&&after.corr>=before.corr-.015&&best.angle.every(x=>Math.abs(x)<14)&&best.shift.every(x=>Math.abs(x)<65),
 "相似度、覆盖或搜索边界未通过，请独立对照两次检查");
 return {best,before,after};
}
