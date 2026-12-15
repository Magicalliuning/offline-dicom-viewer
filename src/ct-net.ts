import {demand} from "./dicom.ts";
import {type Volume,offset} from "./volume.ts";
import {interp} from "./reformat.ts";
export const modelHash="67bf79b1b7dff6fd186cd60344db99ad9b026d79a3f087ce13803215ed3ae3aa";
export const runtimeHash="4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d";
export const shape=[128,112,112],N=128*112*112;
export const artery=(l:number)=>l===52||l>=54&&l<=58||l===65||l===66;
export const bone=(l:number)=>l>=25&&l<=50||l>=69&&l<=78||l>=91&&l<=117;
const extra=["心脏","主动脉","肺静脉","头臂干","右锁骨下动脉","左锁骨下动脉","右颈总动脉","左颈总动脉","左头臂静脉","右头臂静脉","左心耳","上腔静脉","下腔静脉","门静脉与脾静脉","左髂动脉","右髂动脉","左髂静脉","右髂静脉","左肱骨","右肱骨","左肩胛骨","右肩胛骨","左锁骨","右锁骨","左股骨","右股骨","左髋骨","右髋骨","脊髓","左臀大肌","右臀大肌","左臀中肌","右臀中肌","左臀小肌","右臀小肌","左背部深肌","右背部深肌","左髂腰肌","右髂腰肌","脑","颅骨"];
export function structureName(id:number){
 if(id===25)return "骶骨";
 if(id===26)return "S1";
 if(id>=27&&id<=50)return id<=31?"L"+(32-id):id<=43?"T"+(44-id):"C"+(51-id);
 if(id>=51&&id<92)return extra[id-51];
 if(id>=92&&id<=115)return (id<104?"左":"右")+"第"+((id-92)%12+1)+"肋";
 return id===116?"胸骨":id===117?"肋软骨":"标签 "+id;
}
export function eligible(g:Volume){
 const size=g.n.map((v,i)=>v*g.mm[i]);
 return !g.noAuto&&!g.nonTorso&&g.unit==="HU"&&!g.tilted&&g.mm.every(m=>m<=5.1)&&size[0]>=175&&size[1]>=145&&size[2]>=80&&size.every(x=>x<=800)&&g.n[2]>=24;
}
// One isotropic patch for a rapid overview or overlapping patches at 3 mm.
// Order of the exported network is C,Z,Y,X with RAS voxel directions.
export function plan(g:Volume,fine:boolean){
 demand(eligible(g),"需常规轴位躯干 CT，HU 明确、覆盖充分且层距不超过 5.1 mm");
 const span=g.n.map((v,i)=>(v-1)*g.mm[i]);
 const mm=fine?3:Math.min(5,Math.max(3,...span.map((x,i)=>x/(shape[i]-1))));
 demand(mm<=5.5,"覆盖超过单块上限，请使用 3 mm 分块");
 const dims=span.map((x,i)=>Math.max(shape[i],Math.ceil(x/mm-1e-6)+1));
 const starts=dims.map((v,i)=>{
  const max=v-shape[i],blocks=Math.ceil(max/(shape[i]*.75));
  return blocks===0?[0]:Array.from({length:blocks+1},(_,k)=>Math.round(k*max/blocks));
 });
 const patches=starts[2].flatMap(z=>starts[1].flatMap(y=>starts[0].map(x=>[x,y,z])));
 demand(patches.length<=24,"体积超出本机分块上限");
 const slope=g.mm.map((s,i)=>(i===2?1:-1)*mm/s);
 const origin=slope.map((v,i)=>(g.n[i]-1-v*(dims[i]-1))/2);
 return {patches,mm,dims,slope,origin};
}
export type Sampling=ReturnType<typeof plan>;
export function prepare(g:Volume,p:Sampling,start:number[]){
 const input=new Float32Array(N);
 for(let z=0,k=0;z<112;z++)for(let y=0;y<112;y++)for(let x=0;x<128;x++,k++){
  const a=p.origin[0]+(x+start[0])*p.slope[0],b=p.origin[1]+(y+start[1])*p.slope[1],c=p.origin[2]+(z+start[2])*p.slope[2];
  if(a<-.001||b<-.001||c<-.001||a>g.n[0]-.999||b>g.n[1]-.999||c>g.n[2]-.999)continue;
  const v=interp(g,Math.min(g.n[0]-1,Math.max(0,a)),Math.min(g.n[1]-1,Math.max(0,b)),Math.min(g.n[2]-1,Math.max(0,c)));
  input[k]=(Math.min(1588,Math.max(-1004,isFinite(v)?v:-1004))+50.38697721419439)/503.39235619144;
 }
 return input;
}
export function classify(logits:Float32Array){
 demand(logits.length===N*118,"网络输出尺寸异常");
 const out=new Uint8Array(N),best=logits.slice(0,N);
 for(let l=1;l<118;l++)for(let i=0,j=N*l;i<N;i++,j++){
  const x=logits[j];if(!Number.isFinite(x)||!Number.isFinite(best[i]))throw Error("nonfinite");
  if(x>best[i]){best[i]=x;out[i]=l;}
 }
 return out;
}
export function place(p:Sampling,patch:number[],classes:Uint8Array,target:Uint8Array,weight:Float32Array){
 const [w,h]=p.dims;
 for(let z=0,k=0;z<112;z++)for(let y=0;y<112;y++)for(let x=0,i=patch[0]+w*(y+patch[1]+h*(z+patch[2]));x<128;x++,k++,i++){
  const score=1-((x-63.5)/128)**2-((y-55.5)/112)**2-((z-55.5)/112)**2;
  if(score>weight[i]){weight[i]=score;target[i]=classes[k];}
 }
}
// Weighted voting at label boundaries avoids treating class numbers as continuous intensities.
export function restore(g:Volume,p:Sampling,labels:Uint8Array){
 const [w,h]=p.dims,plane=w*h,out=new Uint8Array(g.data.length);
 const coords=g.n.map((n,i)=>Float64Array.from({length:n},(_,x)=>Math.max(0,Math.min(p.dims[i]-1.000001,(x-p.origin[i])/p.slope[i]))));
 const bins=new Float32Array(118),inc=[0,1,w,w+1,plane,plane+1,plane+w,plane+w+1];
 for(let z=0;z<g.n[2];z++)for(let y=0;y<g.n[1];y++){
  const b=coords[1][y],c=coords[2][z],v=b%1,t=c%1,base=(b|0)*w+(c|0)*plane;
  for(let x=0,k=offset(g,0,y,z);x<g.n[0];x++,k+=g.step[0]){
   if(!isFinite(g.data[k]))continue;
   const a=coords[0][x],i=base+(a|0),u=a%1,l=labels[i];
   if(l===labels[i+1]&&l===labels[i+w]&&l===labels[i+w+1]&&l===labels[i+plane]&&l===labels[i+plane+1]&&l===labels[i+plane+w]&&l===labels[i+plane+w+1]){out[k]=l;continue;}
   let max=0;
   for(let j=0;j<8;j++){
    const id=labels[i+inc[j]],s=bins[id]+=(j&1?u:1-u)*(j&2?v:1-v)*(j&4?t:1-t);
    if(s>max){out[k]=id;max=s;}
   }
   for(let j=0;j<8;j++)bins[labels[i+inc[j]]]=0;
  }
 }
 demand(out.some(Boolean),"没有可靠的结构输出，请复核检查范围和标度");return out;
}
