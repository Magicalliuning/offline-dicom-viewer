/** Versioned boundary for a bundled offline adapter. Never expose source headers or files. */
export type Modality = "CT" | "MR";
export interface SliceInput {
  schema: 1;
  request: number;
  modality: Modality;
  unit: "HU" | "relative" | "rescaled";
  rows: number;
  cols: number;
  spacing: readonly number[]; // row, column (mm)
  orientation: readonly number[]; // IOP, DICOM LPS
  position: readonly number[]; // IPP, DICOM LPS
  thickness: number | null;
  pixels: Float32Array; // [rows, cols], stored value × slope + intercept
  valid: Uint8Array; // 0 = padding, 1 = usable input
}
import {Refusal,type Meta,type Series} from "./dicom.ts";
export function motionIssue(_series:Series){return "本构建不含运动模型";}
export interface Result {
  request:number;
  input:Float32Array;
  output:Float32Array;
  dose:number;
  low:number;
  high:number;
  model:string;
  orientation:string;
  width:number;
  height:number;
}
export async function infer(_s:SliceInput,_m:Meta,_signal:AbortSignal):Promise<Result>{
  throw new Refusal("本构建不含运动模型");
}
