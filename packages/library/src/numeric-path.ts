import type {GeometryValue,Equation,NumericCertificate} from '@projective3d/contracts';
// Worker-local functions for real expressions. Never serialize closures or sample vertices.
export const numericPaths=new WeakMap<GeometryValue,{
  // The defining expression has independent evaluators and no preview inputs.
  analyticInputs?:readonly NumericCertificate[];
  map?:(u:number,v:number)=>number[]; ranges?:number[];
  curveRange?:(u:number,v:number)=>(readonly [number,number])[];
  field?:(p:number[])=>number; equations?:Equation[];
  continuous?:(a:readonly number[],b:readonly number[])=>boolean;
  locate?:(start:number[])=>number[]|undefined;
}>();
