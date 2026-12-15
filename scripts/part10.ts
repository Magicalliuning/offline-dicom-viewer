import {createHash} from "node:crypto";
import {strict as assert} from "node:assert";

export const digest=(b:Uint8Array|string,alg="sha256")=>createHash(alg).update(b).digest("hex");
export const uid=(s:string)=>"2.25."+BigInt("0x"+digest(s).slice(0,32)).toString();
export const EXPLICIT="1.2.840.10008.1.2.1",IMPLICIT="1.2.840.10008.1.2",BIG="1.2.840.10008.1.2.2";
export type Field=[string,string|number|Buffer];
export type Tags=Record<string,Field>;
export function element(tag:string,[vr,val]:Field,ts:string){
  const little=ts!==BIG,implicit=ts===IMPLICIT;
  const word=(v:number)=>{const b=Buffer.alloc(2);if(little)b.writeUInt16LE(v&65535);else b.writeUInt16BE(v&65535);return b;};
  const long=(v:number)=>{const b=Buffer.alloc(4);if(little)b.writeUInt32LE(v);else b.writeUInt32BE(v);return b;};
  const buf=typeof val==="number"?(vr==="UL"?long(val):word(val)):Buffer.isBuffer(val)?val:Buffer.from(val,"ascii");
  const bytes=buf.length%2?Buffer.concat([buf,Buffer.of(["UI","OB","OW"].includes(vr)?0:32)]):buf;
  const len=implicit?long(bytes.length):Buffer.concat([Buffer.from(vr),...(vr==="OB"||vr==="OW"||vr==="SQ"?[word(0),long(bytes.length)]:[word(bytes.length)])]);
  return Buffer.concat([word(parseInt(tag.slice(0,4),16)),word(parseInt(tag.slice(4),16)),len,bytes]);
}
export function part10(tags:Tags,ts=EXPLICIT){
  const body=Buffer.concat(Object.keys(tags).sort().map(k=>element(k,tags[k],ts)));
  const header:Tags={"00020001":["OB",Buffer.of(0,1)],"00020002":tags["00080016"],"00020003":tags["00080018"],
    "00020010":["UI",ts],"00020012":["UI",uid("offline-study-part10-v1")]};
  const meta=Buffer.concat(Object.keys(header).sort().map(k=>element(k,header[k],EXPLICIT)));
  return Buffer.concat([Buffer.alloc(128),Buffer.from("DICM"),element("00020000",["UL",meta.length],EXPLICIT),meta,body]);
}
export function unhex(s:string){assert.match(s,/^[0-9a-f]+$/);return Buffer.from(s,"hex");}
