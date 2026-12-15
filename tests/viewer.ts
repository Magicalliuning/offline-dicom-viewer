import {chromium} from "playwright-core";
import {readFileSync} from "node:fs";
import {pathToFileURL} from "node:url";
import {resolve} from "node:path";
import assert from "node:assert/strict";
import {makeFile} from "./fixture.ts";
import {digest} from "../scripts/part10.ts";
import {MR} from "../src/dicom.ts";
import {codecInit} from "../src/syntax.ts";

const version=JSON.parse(readFileSync("package.json","utf8")).version;
const page=resolve("dist/offline-dicom-viewer-"+version+".html"),url=pathToFileURL(page).href;
const html=readFileSync(page,"utf8"),expected=digest(html);
assert(readFileSync("dist/SHA256SUMS","utf8").startsWith(expected+"  "));
assert(!html.includes("QA_PRIVATE_777"));
const codec=html.match(/id="dicomCodec">([A-Za-z\d+/=]+)<\/script>/)?.[1];
assert(codec);await codecInit(Buffer.from(codec,"base64"));
const width=64;
function slice(z:number,mr=false){
 const values=Array.from({length:width*width},(_,i)=>{
  const d=Math.hypot(i%width-31,Math.floor(i/width)-31,z-6);
  return d<13?850:d<21?120:-500;
 });
 const buffer=makeFile({z,values,change:{"00280010":["US",width],"00280011":["US",width],
  "00281052":["DS","0"],"00281053":["DS","1"],"00280030":["DS","0.75\\0.75"],
  ...(mr?{"00080016":["UI",MR],"00080060":["CS","MR"]}:{})}});
 return {buffer,name:"synthetic-"+z+".dcm",mimeType:"application/dicom"};
}
const browser=await chromium.launch({...(process.env.CHROME?{executablePath:process.env.CHROME}:{channel:"chrome"}),
 args:["--disable-gpu","--disable-background-networking","--disable-dev-shm-usage"]});
const p=await browser.newPage({offline:true,acceptDownloads:true,viewport:{width:1440,height:900}});
const errors:string[]=[];
p.on("request",r=>{if(r.url()!==url&&!r.url().startsWith("blob:"))errors.push("Network request");});
p.on("pageerror",e=>errors.push(e.message));p.on("dialog",d=>void d.accept());
p.setDefaultTimeout(20000);
const click=(id:string)=>p.click("#"+id);
try{
 await p.goto(url);assert((await p.innerText(".brand")).includes(version));
 assert(await p.isHidden("#autoCT"));assert.equal(await p.locator('#method option[value="motion"]').count(),0);
 await p.check("#consent");await p.setInputFiles("#files",[6,5,4,7,8].map(i=>slice(i)));
 await p.waitForSelector("#proof[data-mode]");assert.equal(await p.getAttribute("#slice","max"),"5");
 await click("centerOpen");await p.waitForSelector("#deskMeasure:enabled");await click("deskPin");
 await p.setInputFiles("#deskInput",[1,2,3,4,9,10,11].map(i=>slice(i)));
 await p.waitForSelector('#centerDialog[open]:not([aria-busy])');
 assert.match(await p.innerText("#deskNotice"),/追加 6 帧.*\n重复 1 帧 · 拒读 0/);
 await p.waitForSelector("#deskMeasure:enabled");await click("deskNext");await click("deskJump");
 await p.waitForSelector("#deskMeasure:enabled");assert.match(await p.innerText("#deskIndex"),/6 \/ 11/);
 await click("deskLaunch");await p.waitForSelector("#tile0 canvas");
 assert.match(await p.innerText("#count"),/11/);assert.equal(await p.locator("#tiles canvas").count(),4);
 await p.click('[data-tab="organs"]');
 for(const id of ["netQuick","netFine","spotRun"])assert(await p.isHidden("#"+id));
 assert(await p.isVisible("#loadOrgans"));assert(!/PRIVATE|SECRET|19991231/.test(await p.innerText("body")));
 await click("clear");await p.check("#consent");await p.setInputFiles("#files",[1,2,3].map(i=>slice(i,true)));
 await p.waitForSelector("#proof[data-mode]");await click("volOpen");await p.waitForSelector("#tile0 canvas");
 assert.match(await p.innerText("#sourceTitle"),/MR/);assert.deepEqual(errors,[]);
 console.log("PASS offline CT and MR, compressed decoder ready, append, pin, MPR, privacy and no external requests");
}finally{await browser.close();}
