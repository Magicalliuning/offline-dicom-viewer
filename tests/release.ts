import assert from "node:assert/strict";
import {existsSync,readFileSync,lstatSync,readdirSync} from "node:fs";
import {execFileSync} from "node:child_process";
const read=(file:string)=>readFileSync(file,"utf8");
const pkg=JSON.parse(read("package.json")),lock=JSON.parse(read("package-lock.json"));
assert.equal(pkg.license,"MIT");
assert.equal(pkg.version,lock.version);assert.equal(pkg.version,lock.packages[""].version);
assert(read("src/page.html").includes("DICOM　"+pkg.version));
assert(read("README.md").includes("releases/download/v"+pkg.version+"/offline-dicom-viewer-"+pkg.version+".html"));
for(const [id,dependency] of Object.entries(lock.packages)){
 if(!id)continue;
 const item=dependency as {resolved:string;integrity:string};
 assert(item.resolved.startsWith("https://registry.npmjs.org/")&&item.integrity.startsWith("sha512-"),id);
}
const paths=[".gitignore","LICENSE","README.md","THIRD_PARTY_NOTICES.md","package.json","package-lock.json","tsconfig.json"];
for(const dir of ["src","scripts","tests","vendor/dicom15"]){
 for(const file of readdirSync(dir)){
  assert.equal(lstatSync(dir+"/"+file).isFile(),true,file);
  assert(dir==="vendor/dicom15"?/^[a-z0-9-]+\.txt$/.test(file):dir==="src"?/^[a-z0-9-]+\.ts$|^(?:station|page)\.html$|^page\.css$/.test(file):/^[a-z0-9-]+\.ts$|^verify\.sh$/.test(file),file);
  paths.push(dir+"/"+file);
 }
}
if(existsSync(".git")){
 const tracked=execFileSync("git",["ls-files","-z"],{encoding:"utf8"}).split("\0").filter(Boolean);
 assert.deepEqual(tracked.sort(),paths.slice().sort(),"Review the release file list");
}
const forbidden=[/-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----/,/(?:gh[pousr]_|github_pat_)[a-zA-Z0-9_]{20,}/,/(?:^|[^0-9])(?:10|192\.168|172\.(?:1[6-9]|2[0-9]|3[01]))\.(?:\d{1,3}\.){1,2}\d{1,3}\b/,/\/(?:Users|home|nas)\/[a-zA-Z0-9_-]+\/|[A-Za-z]:\\Users\\/,/[a-z0-9+/=]{1500,}/i];
for(const path of paths){
 const text=read(path);
 assert(!text.includes("\0")&&!text.includes("\uFFFD"),path);
 assert(text.length<350000,path);
 for(const pattern of forbidden)assert(!pattern.test(text),path+" failed text-only release checks");
}
console.log("PASS public source and license checks",paths.length,"files");
