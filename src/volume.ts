import {decode,demand,normal,sha256,Refusal,type Series} from "./dicom.ts";

export type Voxels=Int16Array|Float32Array;
export type Grid={
 n:number[]; mm:number[]; start:number; step:number[]; dir:number[][]; origin:number[]; tilted:boolean
};
export type Volume=Grid & {
 data:Voxels; title:string; unit:string; w:number; c:number; inverse:boolean; voi:string;
 sampling?:{interval:number;thickness:number|null|"variable";frames:number};
 noAuto?:boolean;nonTorso?:boolean;seriesKey?:string; labels?:Uint8Array; alt?:Uint8Array; demo?:boolean
};
export const limit=103_000_000;
export function dims(n:number[]){
 const count=n[0]*n[1]*n[2];
 demand(n.length===3&&n.every(d=>Number.isInteger(d)&&d>=2&&d<=4096)&&count<=limit,"需要至少两层，单轴不超过 4096，整组不超过 1.03 亿体素");
 return count;
}
const dot=(a:number[],b:number[])=>a.reduce((s,v,k)=>s+v*b[k],0);
const dist=(a:number[],b:number[])=>Math.hypot(...a.map((v,i)=>v-b[i]));
// Display order always increases toward L, P, H (or nearest acquired axes for oblique stacks).
// Voxel centres stay on the source lattice. Never assume storage axis 0 means left.
export function grid(size:number[],vectors:number[][],pos:number[]):Grid {
 dims(size);
 const scale=vectors.map(v=>Math.hypot(...v));
 demand(scale.every(x=>x>.001&&x<500)&&pos.every(Number.isFinite),"无效空间坐标或间距");
 const u=vectors.map((v,i)=>v.map(x=>x/scale[i]));
 demand(Math.max(Math.abs(dot(u[0],u[1])),Math.abs(dot(u[2],u[1])),Math.abs(dot(u[0],u[2])))<.0005,"非正交网格，请先按空间坐标校正");
 const perm=[[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]];
 const score=(p:number[])=>p.reduce((s,i,k)=>s+Math.abs(u[i][k]),0);
 const order=perm.sort((a,b)=>score(b)-score(a))[0];
 const origin=pos.slice(),n:number[]=[],mm:number[]=[],step:number[]=[],dir:number[][]=[];
 let start=0;
 for(const [k,i] of order.entries()){
  const sign=u[i][k]<0?-1:1,inc=[1,size[0],size[0]*size[1]][i];
  n.push(size[i]);mm.push(scale[i]);step.push(sign*inc);dir.push(u[i].map(x=>x*sign));
  if(sign<0){start+=(size[i]-1)*inc;for(let j=0;j<3;j++)origin[j]+=vectors[i][j]*(size[i]-1);}
 }
 return {n,mm,step,dir,start,origin,tilted:dir.some((v,i)=>v[i]<.999999)};
}
export const offset=(g:Grid,x:number,y:number,z:number)=>g.start+x*g.step[0]+y*g.step[1]+z*g.step[2];
export const world=(g:Grid,p:number[])=>g.origin.map((a,i)=>a+p.reduce((s,x,j)=>s+x*g.mm[j]*g.dir[j][i],0));
export function assertMatch(a:Grid,b:Grid){
 demand(a.n.every((v,i)=>b.n[i]===v),"尺寸不符，禁止直接叠加");
 for(let k=0;k<8;k++){
  const p=a.n.map((v,i)=>k&(1<<i)?v-1:0);
  demand(dist(world(a,p),world(b,p))<Math.min(.05,...a.mm.map(x=>x*.1)),"空间位置、方向或间距不符，请先配准");
 }
}
export function stackGrid(s:Series){
 const a=s.items[0],last=s.items.at(-1)!;
 demand(!s.issue&&!s.items.some(x=>x.localizer),"定位像或冲突序列不能组成体积");
 dims([a.cols,a.rows,s.items.length]);
 const axis=normal(a.orientation),dz=(last.loc-a.loc)/(s.items.length-1);
 demand(dz>=.01&&Number.isFinite(dz),"层距无效");
 s.items.forEach((m,i)=>{
  const expected=a.position.map((v,j)=>v+i*dz*axis[j]);
  demand(dist(m.position,expected)<Math.min(.1,.08*dz),"存在缺层、层距不齐或层间偏移，请用逐层模式复核");
 });
 return grid([a.cols,a.rows,s.items.length],[a.orientation.slice(0,3).map(x=>x*a.spacing[1]),
  a.orientation.slice(3).map(x=>x*a.spacing[0]),axis.map(x=>x*dz)],a.position);
}
export function samplingInfo(s:Series){
 const a=s.items[0],b=s.items.at(-1)!;
 const thickness=s.items.every(m=>m.thickness===a.thickness)?a.thickness||null:"variable" as const;
 return {interval:(b.loc-a.loc)/(s.items.length-1),thickness,frames:s.items.length};
}
export async function stack(s:Series,progress:(i:number)=>void):Promise<Volume>{
 const g=stackGrid(s),a=s.items[0],data=new Float32Array(dims(g.n));
 let lo=Infinity,hi=-Infinity;
 for(const [i,m] of s.items.entries()){
  progress(i);const d=await decode(m,i);progress(i);
  for(let j=0;j<d.pixels.length;j++){
   const v=d.valid[j]?d.pixels[j]:NaN;
   data[i*d.pixels.length+j]=v;
   if(v<lo)lo=v;if(v>hi)hi=v;
  }
 }
 const preset=a.width!==null&&a.width>=1&&a.center!==null;
 return {...g,data,sampling:samplingInfo(s),noAuto:!!s.partial||s.items.some(m=>m.lossy||m.supplemental||m.localizer||m.derived),nonTorso:s.items.some(m=>m.nonTorso),seriesKey:await sha256(new TextEncoder().encode(JSON.stringify([a.study,a.series,a.frame,s.items.map(m=>m.enhancedFrame?m.sop+"#"+m.frameIndex:m.sop)]))),title:a.modality+"  /  序列 "+s.ordinal,unit:a.unit==="HU"?"HU":a.unit==="relative"?"相对值":"重标度",
  inverse:a.invert,voi:a.voi,w:preset?a.width!:Math.max(1,hi-lo+1),c:preset?a.center!:(hi+lo+1)/2};
}
async function binary(file:File){
 demand(file.size<480*1024*1024,"文件过大");
 if(!/\.gz$/i.test(file.name))return new Uint8Array(await file.arrayBuffer());
 const stream=file.stream().pipeThrough(new DecompressionStream("gzip")).getReader();
 const parts:Uint8Array[]=[];let total=0;
 for(;;){const {value,done}=await stream.read();if(done)break;
  total+=value.length;if(total>440*1024*1024){void stream.cancel();throw new Refusal("解压超过上限");}parts.push(value);}
 const bytes=new Uint8Array(total);let k=0;for(const p of parts){bytes.set(p,k);k+=p.length;}return bytes;
}
// Only trust explicit millimetre geometry in single-file, scalar, three-dimensional NIfTI-1.
export async function nifti(f:File):Promise<Volume>{
 const b=await binary(f),dv=new DataView(b.buffer,b.byteOffset,b.length);
 const i=(n:number)=>dv.getInt16(n,true),v=(n:number)=>dv.getFloat32(n,true);
 demand(b.length>=352&&dv.getInt32(0,true)===348&&String.fromCharCode(...b.slice(344,348))==="n+1\0","仅支持小端单文件 NIfTI-1");
 demand(i(40)===3&&(b[123]&7)===2&&i(254)>0,"要求单一三维、毫米单位且有 sform 的 NIfTI-1");
 const n=[i(42),i(44),i(46)],len=dims(n),type=i(70),start=v(108);
 const stride=type===2?1:type===4||type===512?2:type===16||type===8?4:0;
 demand(stride&&i(72)===stride*8&&Number.isInteger(start)&&start>=352&&start+stride*len<=b.length,"像素类型暂不支持或数据截断");
 const vectors=[0,1,2,3].map(k=>[-v(280+4*k),-v(296+4*k),v(312+4*k)]);
 const g=grid(n,vectors.slice(0,3),vectors[3]),data=new Float32Array(len);
 const slope=v(112)||1,add=v(112)?v(116):0;
 let lo=Infinity,hi=-Infinity;
 for(let j=0,p=start;j<len;j++,p+=stride){
  const x=type===2?b[p]:type===4?i(p):type===512?dv.getUint16(p,true):type===8?dv.getInt32(p,true):v(p);
  const y=data[j]=x*slope+add;demand(Number.isFinite(y),"含无效像素");
  if(y<lo)lo=y;if(y>hi)hi=y;
 }
 return {...g,data,title:"NIfTI  /  研究体积",unit:"强度",w:Math.max(.0001,hi-lo),c:(hi+lo)/2,inverse:false,voi:"LINEAR_EXACT"};
}
export function aligned(a:Volume,b:Volume,mask:boolean){
 assertMatch(a,b);
 const out=mask?new Uint8Array(a.data.length):new Float32Array(a.data.length);
 for(let z=0;z<a.n[2];z++)for(let y=0;y<a.n[1];y++){
  let src=offset(b,0,y,z),dst=offset(a,0,y,z);
  for(let x=0;x<a.n[0];x++,src+=b.step[0],dst+=a.step[0]){
   const v=b.data[src];
   if(mask&&!(Number.isInteger(v)&&v>=0&&v<=255))throw new Refusal("掩膜必须是 0 到 255 的整数标签");
   out[dst]=v;
  }
 }
 return out;
}
