import assert from "node:assert/strict";
import {makeFile} from "./fixture.ts";
import {uid} from "../scripts/part10.ts";
import {readMedia} from "../src/media.ts";
import {planAppend} from "../src/append.ts";
import {group,inspect,type Series,type Meta} from "../src/dicom.ts";

const file=(b:Buffer)=>new File([Uint8Array.from(b)],"x.dcm");
const m=async(z:number,extra:Parameters<typeof makeFile>[0]={})=>inspect(file(makeFile({z,...extra})));
const original=group(await Promise.all([2,3,4].map(z=>m(z))))[0][0];
const plan=(arr:Meta[],s:Series=original,bad=0)=>planAppend([{series:s}],group(arr).flat(),[],bad);
const left=await m(1),right=await m(5);
const good=plan([right,await m(2),left]);
assert.equal(good.added,2);assert.equal(good.repeated,1);
assert.deepEqual(good.updates[0].index,[1,2,3]);
assert.deepEqual(good.updates[0].next.items.map(it=>it.loc),[1,2,3,4,5]);
assert.deepEqual(original.items.map(it=>it.loc),[2,3,4]);assert.notEqual(good.updates[0].next.items[1],original.items[0]);
assert.equal(plan([await m(3)]).repeated,1);
const veto=async(arr:Meta[],pattern:RegExp,source=original,bad=0)=>{
 const result=plan(arr,source,bad);
 assert.match(result.errors.join(" "),pattern);
 assert(!result.added&&!result.newStacks.length&&!result.updates.length&&result.rejected);
 assert(!/PRIVATE|SECRET|OTHER|1999|\d{12}/.test(result.errors.join(" ")));
};
await veto([left,await m(2,{values:[0,0,0,1,2,3]})],/像素/);
await veto([await m(2,{x:1})],/坐标/);
await veto([await m(2,{change:{"00281052":["DS","100"]}})],/属性/);
await veto([await m(2,{change:{"00281050":["DS","10"]}})],/属性/);
await veto([await m(5,{change:{"00100020":["LO","OTHER"]}})],/身份/);
await veto([await m(5,{change:{"00100021":["LO","OTHER"]}})],/身份/);
await veto([await m(5,{change:{"00200052":["UI",uid("new")]}})],/参考系/);
await veto([await m(5,{change:{"00080070":["LO","OTHER"]}})],/设备/);
await veto([await m(5,{change:{"0020000d":["UI",uid("new")]}})],/归属/);
await veto([await m(3,{id:"B",change:{"00080018":["UI",original.items[1].sop]}})],/属性/);
await veto([await m(6)],/缺层/);await veto([await m(5,{x:.2})],/偏移/);
await veto([await m(4,{change:{"00080018":["UI",uid("different")]}})],/层位/);
await veto([left,left],/重复/);await veto([right],/未读全/,original,1);
await veto([right],/旧批次/,{...original,partial:true});
await veto([right],/仅两层/,{...original,items:original.items.slice(2)});
for(const k of ["subjectKey","frame"] as const){
 await veto([{...right,[k]:""}],/身份或参考系不足/,{...original,items:original.items.map(x=>({...x,[k]:""}))});
}
assert.equal(plan([await m(5,{change:{"00200100":["IS","2"]}})]).newStacks.length,1);
const repair=plan([await m(3)],{...original,items:[original.items[0],original.items[2]]});
assert.deepEqual(repair.updates[0].index,[0,2]);
const sampleFrame={...original.items[0],frameCount:2};
const multi={...original,items:[sampleFrame,{...original.items[1],sop:sampleFrame.sop,frameCount:2,frameIndex:1}]};
assert.deepEqual(plan([left],multi).updates[0].index,[1,2]);
await veto([{...multi.items[1],frameIndex:2}],/帧号/,multi);
const independent=plan([right,await m(6,{id:"B"})],original,1);
assert.equal(independent.added,0);assert(independent.newStacks[0].partial);
const flat=(x:number,id=uid("dx"))=>file(makeFile({change:{"00080018":["UI",id],"00080016":["UI","1.2.840.10008.5.1.4.1.1.1.1"],
 "00080060":["CS","DX"],"00120062":["CS","YES"],"00280301":["CS","NO"],"00281053":["DS","1"],"00281052":["DS","0"],
 "00280010":["US",32],"00280011":["US",32],"00280100":["US",8],"00280101":["US",8],"00280102":["US",7],"00280103":["US",0],
 "7fe00010":["OB",Buffer.alloc(1024,x)]}}));
const planes=async(...files:File[])=>readMedia(files,()=>{});
const dx=(await planes(flat(1))).two[0];assert(dx);
assert.equal(planAppend([{flat:dx}],[],(await planes(flat(1))).two,0).repeated,1);
assert.equal(planAppend([{flat:dx}],[],(await planes(flat(2))).two,0).rejected,1);
assert.equal((await planes(flat(1),flat(2))).bad,2);
const mixed=await planes(flat(1,original.items[0].sop),original.items[0].file);
assert.equal(mixed.bad,1);assert.match(mixed.studies[0][0].issue,/冲突/);
const wrong=await planes(original.items[0].file,(await m(4,{change:{"0020000d":["UI",uid("new")]}})).file);
assert(wrong.studies.flat().every(s=>/归属/.test(s.issue)));
console.log("PASS append identity, issuer, metadata, duplicate location, missing slice, overlap, altered pixels, frame address, mixed failure veto and flat collisions");
