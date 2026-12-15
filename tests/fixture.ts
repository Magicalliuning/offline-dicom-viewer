import {strict as assert} from "node:assert";
import {part10,type Tags,uid,EXPLICIT,BIG} from "../scripts/part10.ts";
import {CT} from "../src/dicom.ts";

export function makeFile({z=1,id="A",study="study",change={},syntax=EXPLICIT,values=[-2048,-1,0,1,2,2047],shift=0,
  x=0,y=0,position="",orientation="1\\0\\0\\0\\1\\0",instance=45}:{z?:number,id?:string,study?:string,
    change?:Tags,syntax?:string,values?:number[],shift?:number,x?:number,y?:number,position?:string,
    orientation?:string,instance?:number}={}){
  const b=Buffer.alloc(2*values.length);
  for(const [i,v] of values.entries()){
    const value=((v&4095)<<shift)|(shift===0?0xa000:0);
    if(syntax===BIG)b.writeUInt16BE(value,2*i);else b.writeUInt16LE(value,2*i);
  }
  return part10({
    "00080008":["CS","ORIGINAL\\PRIMARY\\AXIAL"],"00080016":["UI",CT],
    "00080018":["UI",uid(study+id+z+position)],"00080060":["CS","CT"],"00080070":["LO","QA DEVICE"],
    "0008103e":["LO","SECRET_SERIES_300"],"00100010":["PN","PRIVATE^EXAMPLE"],
    "00100020":["LO","QA_PRIVATE_777"],"00100030":["DA","19991231"],"00180050":["DS","1"],
    "0020000d":["UI",uid(study)],"0020000e":["UI",uid(study+id)],"00200013":["IS",String(instance)],
    "00200032":["DS",position||[x,y,z].join("\\")],"00200037":["DS",orientation],
    "00200052":["UI",uid("frame")],"00280002":["US",1],"00280004":["CS","MONOCHROME2"],
    "00280010":["US",2],"00280011":["US",3],"00280030":["DS","0.8\\0.5"],
    "00280100":["US",16],"00280101":["US",12],"00280102":["US",11+shift],"00280103":["US",1],
    "00281050":["DS","-100\\40"],"00281051":["DS","2000\\400"],"00281052":["DS","-100"],
    "00281053":["DS","1.5"],"7fe00010":["OW",b],...change},syntax);
}
export function replaceText(raw:Buffer,tag:string,value:string){
  const g=Buffer.alloc(4);g.writeUInt16LE(parseInt(tag.slice(0,4),16));g.writeUInt16LE(parseInt(tag.slice(4),16),2);
  const start=raw.indexOf(g);assert(start>128);
  const end=start+8+raw.readUInt16LE(start+6);
  const pad=Buffer.from(value.padEnd(value.length+value.length%2," "),"ascii");
  const b=Buffer.concat([raw.subarray(0,start+6),Buffer.of(pad.length,0),pad,raw.subarray(end)]);
  return b;
}
