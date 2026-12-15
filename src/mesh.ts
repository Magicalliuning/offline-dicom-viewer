import {demand} from "./dicom.ts";
import {dims,offset,world,type Grid} from "./volume.ts";

// Store the display lattice in x-fastest order and convert LPS millimetres to NIfTI RAS.
export function labelFile(g:Grid,mask:Uint8Array,multi=false){
 const len=dims(g.n);
 demand(len===mask.length&&mask.some(Boolean),"缺少有效分割");
 const b=new Uint8Array(len+352),d=new DataView(b.buffer);
 const f=(i:number,x:number)=>d.setFloat32(i,x,true);
 d.setInt32(0,348,true);b.set([110,43,49,0],344);
 for(const [p,x] of [[40,3],[42,g.n[0]],[44,g.n[1]],[46,g.n[2]],[48,1],[50,1],[52,1],[54,1],[68,1002],[70,2],[72,8],[254,1]])d.setInt16(p,x,true);
 f(76,1);f(108,352);f(112,1);b[123]=2;
 for(let i=0;i<3;i++){
  f(80+i*4,g.mm[i]);const sign=i===2?1:-1;
  for(let j=0;j<3;j++)f(280+16*i+4*j,sign*g.dir[j][i]*g.mm[j]);
  f(292+16*i,sign*g.origin[i]);
 }
 let k=352;
 for(let z=0;z<g.n[2];z++)for(let y=0;y<g.n[1];y++){
  let p=offset(g,0,y,z);
  for(let x=0;x<g.n[0];x++,p+=g.step[0])b[k++]=multi?mask[p]:Number(mask[p]!==0);
 }
 return b;
}
// Every exposed voxel face contributes two oriented triangles. No smoothing or decimation.
export function binarySTL(g:Grid,mask:Uint8Array){
 demand(mask.length===dims(g.n),"网格与分割不一致");
 const visit=(face:(p:number[],d:number,sign:number)=>void)=>{
  const [nx,ny,nz]=g.n,p=[0,0,0];
  for(p[2]=0;p[2]<nz;p[2]++)for(p[1]=0;p[1]<ny;p[1]++){
   let h=offset(g,0,p[1],p[2]);
   for(p[0]=0;p[0]<nx;p[0]++,h+=g.step[0])if(mask[h]){
    for(let d=0;d<3;d++){
     if(!p[d]||!mask[h-g.step[d]])face(p,d,-1);
     if(p[d]===g.n[d]-1||!mask[h+g.step[d]])face(p,d,1);
    }
   }
  }
 };
 let triangles=0;
 visit(()=>{triangles+=2;demand(triangles<=2400000,"表面超过 240 万三角形，请导出 NIfTI 后分区处理");});
 demand(triangles,"空分割无法建模");
 const bytes=new Uint8Array(84+50*triangles),out=new DataView(bytes.buffer);
 bytes.set(new TextEncoder().encode("Research only / LPS mm / voxel boundaries / unsmoothed"));
 out.setUint32(80,triangles,true);let k=84;
 const write=(values:number[])=>{for(const n of values){out.setFloat32(k,n,true);k+=4;}};
 const cross=(a:number[],b:number[])=>a.map((_,i)=>a[(i+1)%3]*b[(i+2)%3]-a[(i+2)%3]*b[(i+1)%3]);
 const parity=Math.sign(cross(g.dir[0],g.dir[1]).reduce((s,x,i)=>s+x*g.dir[2][i],0));
 visit((p,d,sign)=>{
  const u=(d+1)%3,v=(d+2)%3,flip=parity*sign;
  const c=p.slice();c[d]+=sign*.5;
  const corner=(a:number,b:number)=>{c[u]=p[u]+a*.5;c[v]=p[v]+b*.5*flip;return world(g,c);};
  const a=corner(-1,-1),b=corner(1,-1),e=corner(1,1),f=corner(-1,1);
  const n=cross(g.dir[u],g.dir[v]),l=Math.hypot(...n),normal=n.map(x=>x*flip/l);
  write(normal);write(a);write(b);write(e);k+=2;
  write(normal);write(a);write(e);write(f);k+=2;
 });
 return bytes;
}
