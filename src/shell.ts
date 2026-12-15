import {demand} from "./dicom.ts";
import {type Grid,world} from "./volume.ts";
import type {Bounds} from "./reformat.ts";

// One vertex for each (lattice corner, structure). Cross-label contacts stay
// separate. Each quad carries its original in-label source voxel for picking.
export type Shell={points:Float32Array;normals:Float32Array;quads:Uint32Array;owners:Uint32Array;ids:Uint8Array;vertices:number;protectedParts:number};
export type ShellInput={table:Uint8Array;excluded?:Uint8Array;box?:Bounds;clip?:number};
export function shell(g:Grid,mask:Uint8Array,opt:ShellInput,limit=2600000):Shell|undefined{
 const [nx,ny,nz]=g.n,[ix,iy,iz]=g.step,[mx,my,mz]=g.mm;
 demand(mask.length===nx*ny*nz,"分割长度和网格不符");
 const {excluded,box,table}=opt;
 const [x0,yMin,z0]=box?.min??[0,0,0],[x1,y1,z1]=box?.max??[nx-1,ny-1,nz-1];
 const y0=Math.max(yMin,Math.ceil(ny*(opt.clip??0)/100-.5));
 // Count first. A noisy mask must never grow the mesh buffers without a bound.
 let n=0;
 const walk=(add?: (x:number,y:number,z:number,d:number,positive:boolean,id:number)=>void)=>{
  n=0;
  const value=(i:number)=>excluded&&excluded[i]?0:table[mask[i]];
  for(let z=z0;z<=z1;z++)for(let y=y0;y<=y1;y++){
   let i=g.start+x0*ix+y*iy+z*iz;
   for(let x=x0;x<=x1;x++,i+=ix){
    const id=value(i);if(!id)continue;
    if(x===x0||value(i-ix)!==id){n++;add?.(x,y,z,0,false,id);}
    if(x===x1||value(i+ix)!==id){n++;add?.(x,y,z,0,true,id);}
    if(y===y0||value(i-iy)!==id){n++;add?.(x,y,z,1,false,id);}
    if(y===y1||value(i+iy)!==id){n++;add?.(x,y,z,1,true,id);}
    if(z===z0||value(i-iz)!==id){n++;add?.(x,y,z,2,false,id);}
    if(z===z1||value(i+iz)!==id){n++;add?.(x,y,z,2,true,id);}
    if(n>limit)return;
   }
  }
 };
 walk();if(n>limit)return;
 // Closed voxel surfaces have at least three quads incident on every vertex.
 const capacity=Math.ceil(n*4/3),q=new Uint32Array(n*4),owners=new Uint32Array(n),ids=new Uint8Array(n);
 const p=new Float32Array(capacity*3),count=new Uint8Array(capacity),guard=new Uint8Array(capacity);
 const pitch=nx+1,stride=pitch*(ny+1),steps=[1,pitch,stride];
 let current=new Map<number,number>(),ahead=new Map<number,number>(),layer=z0,num=0;
 const vertex=(corner:number,id:number)=>{
  const seen=corner>=stride?ahead:current;
  if(corner>=stride)corner-=stride;
  const code=corner*256+id;let k=seen.get(code);
  if(k===undefined){
   k=num++;seen.set(code,k);
   p[3*k]=(corner%pitch-nx/2)*mx;
   p[3*k+1]=(Math.floor(corner/pitch)-ny/2)*my;
   p[3*k+2]=(layer+(seen===ahead?1:0)-nz/2)*mz;
  }
  count[k]++;return k;
 };
 walk((x,y,z,d,positive,id)=>{
  if(z!==layer){current=z===layer+1?ahead:new Map();ahead=new Map();layer=z;}
  const a=x+y*pitch+(positive?steps[d]:0),u=steps[(d+(positive?1:2))%3],v=steps[(d+(positive?2:1))%3];
  const k=4*(n-1);
  q[k]=vertex(a,id);q[k+1]=vertex(a+u,id);q[k+2]=vertex(a+u+v,id);q[k+3]=vertex(a+v,id);
  owners[n-1]=x+nx*(y+ny*z);ids[n-1]=id;
  // A pair of opposite exposed faces means this voxel is only one
  // sample thick along d. Bound thinning explicitly on those vertices.
  const coord=d===0?x:d===1?y:z,first=d===0?x0:d===1?y0:z0;
  if(positive&&(coord===first||excluded?.[g.start+x*ix+y*iy+z*iz-g.step[d]]||table[mask[g.start+x*ix+y*iy+z*iz-g.step[d]]]!==id)){
   for(let j=k-4;j<k+4;j++)guard[q[j]]|=1<<d;
  }
 });
 demand(num<=capacity,"模型顶点超出上限");
 const len=num*3,points=p.subarray(0,len),orig=points.slice(),buf=new Float32Array(len),normals=new Float32Array(len);
 // Bounded face-centroid relaxation. Stay close to the sampled surface in
 // both grid and physical coordinates; preserve a fraction of the source.
 const relax=(src:Float32Array,rate:number,bound:boolean)=>{
  buf.fill(0);
  for(let k=0;k<q.length;k+=4){
   const a=q[k]*3,b=q[k+1]*3,c=q[k+2]*3,d=q[k+3]*3;
   for(let j=0;j<3;j++){
    const sum=src[a+j]+src[b+j]+src[c+j]+src[d+j];
    buf[a+j]+=sum;buf[b+j]+=sum;buf[c+j]+=sum;buf[d+j]+=sum;
   }
  }
  for(let k=0,i=0;k<len;k+=3,i++){
   const f=.25/count[i];
   let x=src[k]+rate*(buf[k]*f-src[k]),y=src[k+1]+rate*(buf[k+1]*f-src[k+1]),z=src[k+2]+rate*(buf[k+2]*f-src[k+2]);
   if(bound){
    const dx=x-orig[k],dy=y-orig[k+1],dz=z-orig[k+2];
    const ratio=Math.max((dx/mx)**2+(dy/my)**2+(dz/mz)**2,(dx*dx+dy*dy+dz*dz)*1.15);
    if(ratio>6.25){const r=2.5/Math.sqrt(ratio);x=orig[k]+dx*r;y=orig[k+1]+dy*r;z=orig[k+2]+dz*r;}
    if(guard[i]&1)x=orig[k]+Math.max(-.09*mx,Math.min(.09*mx,x-orig[k]));
    if(guard[i]&2)y=orig[k+1]+Math.max(-.09*my,Math.min(.09*my,y-orig[k+1]));
    if(guard[i]&4)z=orig[k+2]+Math.max(-.09*mz,Math.min(.09*mz,z-orig[k+2]));
   }
   src[k]=x;src[k+1]=y;src[k+2]=z;
  }
 };
 for(let pass=0;pass<15;pass++)relax(points,.9,true);
 for(let k=0;k<len;k++)points[k]=.955*points[k]+.045*orig[k];
 for(let k=0;k<q.length;k+=4){
  const a=q[k]*3,b=q[k+1]*3,c=q[k+2]*3,d=q[k+3]*3;
  const x=p[c]-p[a],y=p[c+1]-p[a+1],z=p[c+2]-p[a+2],u=p[d]-p[b],v=p[d+1]-p[b+1],w=p[d+2]-p[b+2];
  const i=y*w-z*v,j=z*u-x*w,l=x*v-y*u;
  for(let e=k;e<k+4;e++){const h=3*q[e];normals[h]+=i;normals[h+1]+=j;normals[h+2]+=l;}
 }
 for(let i=0;i<16;i++)relax(normals,.95,false);
 for(let i=0;i<len;i+=3){
  const s=1/Math.max(.00000001,Math.sqrt(normals[i]**2+normals[i+1]**2+normals[i+2]**2));
  normals[i]*=s;normals[i+1]*=s;normals[i+2]*=s;
 }
 const protectedParts=guardShape(p.subarray(0,len),orig,q,normals,guard,g.mm);
 return {points,normals,quads:q,owners,ids,vertices:num,protectedParts};
}

// Protect each connected shell separately. A large lobe must not hide the
// disappearance of a small island with the same ID. All coordinates in mm.
function guardShape(p:Float32Array,orig:Float32Array,q:Uint32Array,normals:Float32Array,
 locked:Uint8Array,mm:number[]){
 const size=p.length/3,parent=new Int32Array(size).fill(-1);
 const root=(x:number)=>{
  while(parent[x]>=0){const y=parent[x];if(parent[y]>=0)parent[x]=parent[y];x=y;}
  return x;
 };
 for(let k=0;k<q.length;k+=4){
  let a=root(q[k]);
  for(let j=k+1;j<k+4;j++){
   let b=root(q[j]);if(a===b)continue;
   if(parent[a]>parent[b]){const t=a;a=b;b=t;}
   parent[a]+=parent[b];parent[b]=a;
  }
 }
 const roots=new Int32Array(size);
 let count=0;
 for(let i=0;i<size;i++)if(parent[i]<0)roots[i]=count++;
 for(let i=0;i<size;i++)roots[i]=roots[root(i)];
 // Centre the signed tetrahedra within each component for stable summation.
 const ref=new Int32Array(count),goal=new Float64Array(count),vol=new Float64Array(count),area=new Float64Array(count);
 const fixed=new Uint8Array(count),delta=new Float64Array(count);
 for(let i=0;i<size;i++)ref[roots[i]]=3*i;
 function measure(x:Float32Array,values:Float64Array,withArea:boolean){
  values.fill(0);area.fill(0);
  for(let k=0;k<q.length;k+=4){
   const r=roots[q[k]],a=q[k]*3,m=ref[r];
   const ax=x[a]-x[m],ay=x[a+1]-x[m+1],az=x[a+2]-x[m+2];
   for(let j=k+1;j<k+3;j++){
    const b=q[j]*3,c=q[j+1]*3;
    const u=x[b]-x[a],v=x[b+1]-x[a+1],w=x[b+2]-x[a+2];
    const i=x[c]-x[a],l=x[c+1]-x[a+1],t=x[c+2]-x[a+2];
    const X=v*t-w*l,Y=w*i-u*t,Z=u*l-v*i;
    values[r]+=(ax*X+ay*Y+az*Z)/6;
    if(withArea)area[r]+=.5*Math.sqrt(X*X+Y*Y+Z*Z);
   }
  }
 }
 measure(orig,goal,false);
 const unit=mm[0]*mm[1]*mm[2];
 const restore=(i:number)=>{const k=i*3;p[k]=orig[k];p[k+1]=orig[k+1];p[k+2]=orig[k+2];};
 // The volume derivative for a normal displacement is the surface area.
 // Take small bounded steps. Do not extrapolate a tiny/unstable shell.
 for(let pass=0;pass<=4;pass++){
  measure(p,vol,true);let adjusting=false;
  for(let r=0;r<count;r++){
   const error=goal[r]-vol[r];delta[r]=0;
   if(fixed[r])continue;
   if(Math.abs(goal[r])<128*unit||!(area[r]>0)||!Number.isFinite(error)||
     Math.abs(error)>Math.abs(goal[r])*(pass===4?.009:.42)){
    fixed[r]=1;continue;
   }
   if(pass===4||Math.abs(error)<Math.abs(goal[r])*.001)continue;
   delta[r]=Math.max(-.38,Math.min(.38,error/area[r]));adjusting=true;
  }
  for(let i=0;i<size;i++){
   const r=roots[i];if(fixed[r]){restore(i);continue;}
   const move=delta[r];if(!move)continue;
   const k=3*i;
   let x=p[k]+move*normals[k]-orig[k],y=p[k+1]+move*normals[k+1]-orig[k+1],z=p[k+2]+move*normals[k+2]-orig[k+2];
   if(locked[i]&1)x=Math.max(-.09*mm[0],Math.min(.09*mm[0],x));
   if(locked[i]&2)y=Math.max(-.09*mm[1],Math.min(.09*mm[1],y));
   if(locked[i]&4)z=Math.max(-.09*mm[2],Math.min(.09*mm[2],z));
   const z2=Math.max(1.15*(x*x+y*y+z*z),(x/mm[0])**2+(y/mm[1])**2+(z/mm[2])**2);
   const f=z2>6.25?2.5/Math.sqrt(z2):1;
   p[k]=orig[k]+f*x;p[k+1]=orig[k+1]+f*y;p[k+2]=orig[k+2]+f*z;
  }
  if(!adjusting)break;
 }
 return fixed.reduce((a,b)=>a+b,0);
}

export function refinedSTL(g:Grid,mask:Uint8Array){
 const data=shell(g,mask,{table:new Uint8Array(256).fill(1,1)},1200000);
 demand(data&&data.quads.length,"无有效表面或超过 240 万三角形，请分区处理");
 const {points,quads:q}=data,bytes=new Uint8Array(84+q.length*25),dv=new DataView(bytes.buffer);
 bytes.set(new TextEncoder().encode("Display only | smooth | LPS mm | not for planning or printing"));
 dv.setUint32(80,q.length/2,true);
 const [a,b,c]=g.dir;
 const flip=(a[1]*b[2]-a[2]*b[1])*c[0]+(a[2]*b[0]-a[0]*b[2])*c[1]+(a[0]*b[1]-a[1]*b[0])*c[2]<0;
 const origin=world(g,g.n.map(x=>(x-1)/2));
 for(let i=0;i<points.length;i+=3){
  const x=points[i],y=points[i+1],z=points[i+2];
  for(let j=0;j<3;j++)points[i+j]=origin[j]+x*a[j]+y*b[j]+z*c[j];
 }
 let offset=84;
 const write=(x:number)=>{dv.setFloat32(offset,x,true);offset+=4;};
 function triangle(h:number,u:number,v:number){
  const i=h*3,j=(flip?v:u)*3,k=(flip?u:v)*3;
  const p=points,x=p[j]-p[i],y=p[j+1]-p[i+1],z=p[j+2]-p[i+2],s=p[k]-p[i],t=p[k+1]-p[i+1],w=p[k+2]-p[i+2];
  const nx=y*w-z*t,ny=z*s-x*w,nz=x*t-y*s,r=Math.sqrt(nx*nx+ny*ny+nz*nz);
  demand(r>0&&Number.isFinite(r),"存在退化面，请核查标签并改用原始导出");
  write(nx/r);write(ny/r);write(nz/r);
  for(const h of [i,j,k]){write(p[h]);write(p[h+1]);write(p[h+2]);}
  offset+=2;
 }
 for(let i=0;i<q.length;i+=4){triangle(q[i],q[i+1],q[i+2]);triangle(q[i],q[i+2],q[i+3]);}
 return bytes;
}
