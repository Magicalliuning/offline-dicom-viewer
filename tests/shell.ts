import {strict as assert} from "node:assert";
import {shell,refinedSTL} from "../src/shell.ts";
import {grid,offset,world,type Volume} from "../src/volume.ts";
import {drawShell,defaults,clearShell} from "../src/studio.ts";
import {volumeCast} from "../src/volume-light.ts";
const g=grid([12,15,11],[[0,-1,0],[.75,0,0],[0,0,-3]],[3,14,30]);
const mask=new Uint8Array(12*15*11),table=Uint8Array.from({length:256},(_,i)=>i);
const at=(x:number,y:number,z:number)=>offset(g,x,y,z);
for(let z=2;z<9;z++)mask[at(7,6,z)]=1;
const orig=mask.slice(),s=shell(g,mask,{table})!;
assert.equal(s.owners.length,30);
assert.equal(s.vertices,32);
for(let i=0;i<s.points.length;i+=3){
 assert(Math.abs(s.points[i])>=.4*g.mm[0]);
 assert(Math.abs(s.points[i+1]-.5)>=.4*g.mm[1]);
}
const buf=refinedSTL(g,mask),d=new DataView(buf.buffer);assert.equal(d.getUint32(80,true),60);
assert.deepEqual(mask,orig);assert.throws(()=>refinedSTL(g,new Uint8Array(mask.length)),/无有效/);
const centre=world(g,[7,6,5]),mean=[0,0,0];let volume=0;
for(let p=84;p<buf.length;p+=50){
 const v=(i:number)=>[0,4,8].map(k=>d.getFloat32(p+12*i+k,true));
 const [n,a,b,c]=[0,1,2,3].map(v);
 assert(Math.abs(Math.hypot(...n)-1)<1e-5);assert(n.every(Number.isFinite));
 const dot=n.reduce((total,x,k)=>total+x*(a[k]-centre[k]),0);
 assert(dot>0,"Normals must point outward on a thin straight tube");
 for(let i=0;i<3;i++)mean[i]+=(a[i]+b[i]+c[i])/180;
 volume+=a.reduce((sum,x,i)=>sum+x*(b[(i+1)%3]*c[(i+2)%3]-b[(i+2)%3]*c[(i+1)%3]),0)/6;
}
assert(volume>7*.75*3*.5&&volume<=7*.75*3*1.01);
assert(mean.every((v,i)=>Math.abs(centre[i]-v)<.001));
assert.equal(shell(g,mask,{table},5),undefined);
for(let z=3;z<=7;z++)for(let y=1;y<=3;y++)for(let x=5;x<=9;x++)mask[at(x,y,z)]=2;
const saved=mask.slice(),bytes=new Int16Array(mask.length).fill(-1000);
for(let i=0;i<mask.length;i++)if(mask[i])bytes[i]=850;
const v:Volume={...g,data:bytes,title:"phantom",unit:"HU",w:900,c:300,inverse:false,voi:"LINEAR"};
const fake={clientWidth:325,width:0,height:0,getContext:()=>({createImageData:(w:number,h:number)=>({data:new Uint8ClampedArray(w*h*4)}),putImageData:()=>{}})} as unknown as HTMLCanvasElement;
const palette=[[0,0,0],[215,214,218],[211,220,206]],visible=new Uint8Array([0,1,1]),studio=defaults();
const mid=(hits:Int32Array)=>hits[(fake.width+1)*(fake.width>>1)];
const id=(i:number)=>mask[at(i%15,Math.floor(i/15)%12,Math.floor(i/180))];
const model=(focus:boolean,excluded?:Uint8Array)=>drawShell(fake,v,mask,0,0,1,studio,{table,excluded},{palette,visible,reveal:focus?{id:1,opacity:.25}:undefined})!;
assert.equal(id(mid(model(false))),2);assert.equal(id(mid(model(true))),1);
const hide=mask.map(v=>+(v===2));assert.equal(id(mid(model(false,hide))),1);
visible[1]=0;assert.equal(mid(model(false,hide)),-1);
const raw=(excluded?:Uint8Array)=>volumeCast(fake,v,0,0,"vr",1,0,undefined,1,excluded,studio);
assert.equal(id(mid(raw())),2);assert.equal(id(mid(raw(hide))),1);
assert.equal(mid(raw(mask)),-1);assert.deepEqual(mask,saved);clearShell();
console.log("PASS mesh guard, thin tube, flipped axes, physical LPS normals, bounded fallback, occlusion, hidden CT and pick provenance");
