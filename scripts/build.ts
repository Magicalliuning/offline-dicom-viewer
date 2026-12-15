import {build} from "esbuild";
import {createHash} from "node:crypto";
import {readFileSync,writeFileSync,mkdirSync} from "node:fs";
import assert from "node:assert/strict";
import {wasmId} from "../src/syntax.ts";

const read=(path:string)=>readFileSync(path,"utf8");
const digest=(data:string|Uint8Array)=>createHash("sha256").update(data);
const escape=(s:string)=>s.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");
const {version}=JSON.parse(read("package.json"));
const codec=readFileSync("node_modules/dcmjs-codecs/build/dcmjs-native-codecs.wasm");
assert.equal(digest(codec).digest("hex"),wasmId,"Unexpected DICOM codec");
const names=["better-enums","brotli","charls","dcmjs-codecs","highway","ijg","jxl","openjpeg","openjph","skcms"];
const notices=names.map(n=>n+"\n"+read("vendor/dicom15/"+n+".txt")).join("\n\n");
const built=await build({entryPoints:["src/app.ts"],write:false,bundle:true,platform:"browser",format:"iife",
 target:"es2020",charset:"utf8",minify:true,legalComments:"inline",metafile:true,
 define:{CT_ENGINE:'""',FOCUS_MODEL:"undefined"}});
for(const file of Object.keys(built.metafile.inputs)){
 assert(file==="(disabled):zlib"||/^(src\/|node_modules\/(fflate|dicom-parser)\/)/.test(file),"Unexpected bundled file "+file);
}
const script=built.outputFiles[0].text;
assert(!/<\/script/i.test(script));
const values:Record<string,string>={
 STATION:read("src/station.html"),STYLE:read("src/page.css"),SCRIPT:script,HASH:digest(script).digest("base64"),
 CODEC:codec.toString("base64"),CODEC_NOTICES:escape(notices),NOTICE:escape(read("node_modules/dicom-parser/LICENSE")),
 FFLATE:escape(read("node_modules/fflate/LICENSE")),LICENSE:escape(read("LICENSE"))
};
const html=read("src/page.html").replace(/__([A-Z_]+)__/g,(_full,k:string)=>{
 assert(Object.hasOwn(values,k),"Unknown placeholder "+k);return values[k];
});
assert(html.includes("DICOM　"+version));
assert(html.includes("This software is based in part on the work of the Independent JPEG Group."));
assert(html.includes("Copyright (c) 2026 Magicalliuning"));
assert(!/<script[^>]*\bsrc=|<link[^>]*\bhref=|__[A-Z_]{3,}__|\.onnx\b|\.safetensors\b/i.test(html));
const name="offline-dicom-viewer-"+version+".html";
const hash=digest(html).digest("hex");
mkdirSync("dist",{recursive:true});
writeFileSync("dist/"+name,html);
writeFileSync("dist/SHA256SUMS",hash+"  "+name+"\n");
console.log(name,Buffer.byteLength(html),hash);
