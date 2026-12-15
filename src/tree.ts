import {type Volume,offset} from "./volume.ts";
import {trace,type Path} from "./vessel.ts";
import {artery} from "./ct-net.ts";
// Components must share faces. A branch only contacts another label when a measured face exists.
export type Branch={id:number;links:number[];path:Path;indices:number[]};
export function arterialTree(g:Volume,labels:Uint8Array){
 const [w,h,d]=g.n,wh=w*h,all=new Set<number>(),result:Branch[]=[];
 const deltas=[1,-1,w,-w,wh,-wh],data=(k:number)=>offset(g,k%w,Math.floor(k/w)%h,Math.floor(k/wh));
 for(let z=1;z<d-1;z++)for(let y=1;y<h-1;y++){
  for(let x=1,j=offset(g,1,y,z);x<w-1;x++,j+=g.step[0])if(artery(labels[j])&&isFinite(g.data[j])){
   if(all.size>=1200000)throw Error("动脉标签范围异常，请检查标签");
   all.add(x+w*y+wh*z);
  }
 }
 const coord=(k:number)=>[k%w,Math.floor(k/w)%h,Math.floor(k/wh)];
 const rejected:number[]=[];
 while(all.size){
  const start=all.values().next().value!,id=labels[data(start)],links=new Set<number>();
  const ids=[start],lower=coord(start),upper=lower.slice();all.delete(start);
  for(let i=0;i<ids.length;i++){
   const p=ids[i],pos=coord(p);
   for(let j=0;j<3;j++){lower[j]=Math.min(lower[j],pos[j]);upper[j]=Math.max(upper[j],pos[j]);}
   for(const off of deltas){
    const k=p+off,l=labels[data(k)];
    if(l===id){if(all.delete(k))ids.push(k);}
    else if(artery(l))links.add(l);
   }
  }
  if(ids.length<48||Math.max(...upper.map((x,i)=>(x-lower[i])*g.mm[i]))<12)continue;
  const min=lower.map(x=>x-1),n=upper.map((x,i)=>x-min[i]+2);
  // Double sweep on the connected component finds endpoints even around the arch.
  const cells=new Set(ids);
  function far(s:number){
   const queue=[s];cells.delete(s);
   for(let i=0;i<queue.length;i++)for(const k of deltas)if(cells.delete(queue[i]+k))queue.push(queue[i]+k);
   for(const i of queue)cells.add(i);
   const window=queue.slice(-Math.min(500,Math.ceil(ids.length*.03)));
   let best=-1,tip=queue.at(-1)!;
   for(const p of window){
    let r=40;
    for(let i=0;i<6;i++){
     const step=g.mm[i>>1];let j=1;
     while(j*step<r&&cells.has(p+deltas[i]*j))j++;
     r=Math.min(r,j*step);
    }
    if(r>=best){best=r;tip=p;}
   }
   return tip;
  }
  const a=far(start),b=far(a);
  try{
   const path=trace(g,[coord(a),coord(b)],-100000,100000,{min,n,labels,id});
   if(path.length>=12)result.push({id,path,indices:ids.map(data),links:[...links].sort((a,b)=>a-b)});
  }catch{rejected.push(id);}
 }
 result.sort((a,b)=>a.id-b.id||b.path.length-a.path.length);
 return {result,rejected};
}
export function materialize(g:Volume,b:Branch):Path{
 const mask=new Uint8Array(g.data.length);
 for(const i of b.indices)mask[i]=1;
 return {...b.path,mask};
}
