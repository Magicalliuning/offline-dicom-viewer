// Localisation experiment for ONE selected axial plane. No study-level inference.
export type Spot={x:number;y:number;f:number[]};
export type Split=number|[number,number,Split,Split];
export type Ranker={version:1;trees:Split[]};
export function score(t:Split,f:number[]):number{
 while(typeof t!=="number")t=t[f[t[0]]<t[1]?2:3];
 return t;
}
export function rank(spots:Spot[],mm:number,model?:Ranker){
 const sorted=spots.map(p=>({...p,rank:model?model.trees.reduce<number>((s,t)=>s+score(t,p.f),0):p.f[2]-p.f[3]})).sort((a,b)=>b.rank-a.rank);
 const out:typeof sorted=[];
 for(const p of sorted){
  if(out.some(q=>Math.hypot(p.x-q.x,p.y-q.y)*mm<20))continue;
  out.push(p);if(out.length===3)break;
 }
 return out;
}
export function candidates(data:Float32Array,mm:number){
 if(data.length!==512*512||!(mm>=.4&&mm<=1.2))return [];
 const air=new Uint8Array(data.length),queue=new Int32Array(data.length);
 let head=0,end=0;
 const flood=(i:number)=>{if(!air[i]&&(!(data[i]>-480))){air[i]=1;queue[end++]=i;}};
 for(let i=0;i<512;i++){flood(i);flood(511*512+i);flood(i*512);flood(i*512+511);}
 while(head<end){const i=queue[head++];if(i%512)flood(i-1);if(i%512!==511)flood(i+1);if(i>511)flood(i-512);if(i+512<data.length)flood(i+512);}
 const rays=Array.from({length:16},(_,j)=>[Math.cos(Math.PI*j/8),Math.sin(Math.PI*j/8)]);
 const steps=[2,4,7,10,14,18,24,30,39,48].map(r=>rays.map(([x,y])=>[Math.round(x*r/mm),Math.round(y*r/mm)]));
 const out:Spot[]=[],stride=Math.max(2,Math.round(3/mm));
 const norm=(v:number)=>Math.min(1,Math.max(0,(v+950)/1200));
 for(let y=28;y<484;y+=stride)for(let x=28;x<484;x+=stride){
  const i=y*512+x,u=data[i];if(!(u>=-280&&u<=280))continue;
  const f=[norm(u),Math.abs(x-256)/256,0,0],runs=rays.map(()=>0);
  let support=0;
  for(const [k,ring] of steps.entries()){
   let lung=0,tissue=0,bone=0,mean=0,sq=0,edge=0;
   for(let j=0;j<ring.length;j++){
    const [dx,dy]=ring[j],p=x+dx,q=y+dy,l=q*512+p,v=p>=0&&q>=0&&p<512&&q<512?data[l]:NaN;
    if(!Number.isFinite(v)||air[l]){edge++;continue;}
    const a=norm(v);mean+=a;sq+=a*a;
    if(v< -480)lung++;if(v>=-200&&v<=230){tissue++;if(runs[j]===k)runs[j]++;}if(v>230)bone++;
   }
   mean/=16;support+=lung;f.push(mean,Math.sqrt(Math.max(0,sq/16-mean*mean)),lung/16,tissue/16,bone/16,edge/16);
   if(k===1)f[2]=mean;if(k===5)f[3]=mean;
  }
  if(support<10)continue;
  const s=runs.reduce((a,b)=>a+b,0)/160;
  f.push(s,Math.min(...runs)/10,Math.max(...runs)/10,Math.sqrt(runs.reduce((a,b)=>a+(b/10-s)**2,0)/16));
  out.push({x,y,f});
 }
 return out;
}
