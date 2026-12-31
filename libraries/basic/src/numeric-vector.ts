import {acceptsValue,checkedValue,numericCertificate} from '@projective3d/library';
import type {DisplayVector3 as Vec,ConstructionResult,GeometryValue,NumericCertificate} from '@projective3d/contracts';

export const sub=(a:Vec,b:Vec):Vec=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
export const dot=(a:Vec,b:Vec)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
export const add=(a:Vec,u:Vec,k=1):Vec=>[a[0]+k*u[0],a[1]+k*u[1],a[2]+k*u[2]];
export const cross=(a:Vec,b:Vec):Vec=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
export const norm=(a:Vec)=>Math.hypot(...a);
const displayLimit=1e8;
export const bounded=(p:Vec)=>p.every(x=>Number.isFinite(x)&&Math.abs(x)<=displayLimit);
export const validRadius=(r:number)=>r>0&&r<=displayLimit;
export const scaleOf=(...points:Vec[])=>Math.max(1,...points.map(norm));
// Reject poorly resolved directions and intersections rather than inferring
// coincidence or tangency. These guards are never used for exact decisions.
export const error=(...p:Vec[])=>128*Number.EPSILON*Math.max(...p.map(norm));
export function uncertain():never{throw new Error('当前精度不足以稳定确定构造, 请调整输入位置');}
export function unit(a:Vec,min=0):Vec{
  const l=norm(a);
  if(!(l>min&&Number.isFinite(l)))return uncertain();
  return [a[0]/l,a[1]/l,a[2]/l];
}
export const direction=([a,b]:readonly Vec[])=>unit(sub(b,a),error(a,b));
export const normal=([a,b,c]:readonly Vec[])=>unit(cross(direction([a,b]),direction([a,c])),128*Number.EPSILON);
export const foot=(p:Vec,a:Vec,u:Vec)=>add(a,u,dot(sub(p,a),u));

// For each simplex the smallest altitude is the volume determinant
// divided by the largest opposite face determinant. This accounts for
// every vertex, independently of which one served as the local origin.
export function minAltitude([a,b,c,d]:readonly Vec[]){
  const u=sub(b,a);
  if(!c)return norm(u);
  const v=sub(c,a),n=cross(u,v);
  if(!d)return norm(n)/Math.max(norm(u),norm(v),norm(sub(c,b)));
  const w=sub(d,a);
  return Math.abs(dot(n,w))/Math.max(norm(n),norm(cross(v,w)),norm(cross(w,u)),norm(cross(sub(c,b),sub(d,b))));
}
export const shapeCondition=(basis:readonly Vec[])=>scaleOf(...basis)/minAltitude(basis);

// The document evaluator adds each input bound once. Keep only the
// additional sensitivity here, including independent scalar input slots.
export class NumericCheck{
  residual=0;
  private condition=1;
  private gains:number[];
  private inputs:readonly GeometryValue[];
  private localBound:number;
  constructor(inputs:readonly GeometryValue[],local?:NumericCertificate){
    this.inputs=inputs;
    this.gains=inputs.map(()=>1);
    this.localBound=local?.errorBound??0;
    this.residual=local?.residual??0;
  }
  get resolution(){
    return this.inputs.reduce((s,v)=>s+(v.precision?.errorBound??0),128*Number.EPSILON+this.localBound);
  }
  measure(...defects:number[]){
    this.residual=Math.max(this.residual,...defects.map(Math.abs));
  }
  amplify(condition:number,index?:number){
    this.condition=Math.max(this.condition,condition);
    if(index===undefined){
      for(let i=0;i<this.gains.length;i++)this.gains[i]=Math.max(this.gains[i],condition);
    }else this.gains[index]=Math.max(this.gains[index],condition);
  }
  finish(result:ConstructionResult,allowPreview=false){
    const excess=this.inputs.reduce((s,v,i)=>s+(v.precision?.errorBound??0)*(this.gains[i]-1),0);
    // Parameter evaluation is local to the node. Unlike graph inputs it
    // is not added again by checkedConstruction.
    return checked(result,this.residual,this.condition,excess+this.condition*this.localBound,allowPreview);
  }
}
// The residual and bound here are relative to a unit or larger local
// scale. A Float64 output is never advertised as a double-double result.
export function certified(result:ConstructionResult,residual:number,condition=1,inputBound=0):ConstructionResult{
  return checked(result,residual,condition,Math.max(0,condition-1)*inputBound);
}
function checked(result:ConstructionResult,residual:number,condition:number,excess:number,allowPreview=false):ConstructionResult{
  if(result.status!=='valid'||!result.value.approximate)return result;
  if(result.display?.some(p=>!bounded(p))||result.value.scalar&&!Number.isFinite(result.value.scalar.approximation))
    return uncertain();
  const bound=Math.max(1,condition)*(residual+128*Number.EPSILON)+excess;
  const precision=numericCertificate('f64',residual,bound);
  if(!precision.certified&&allowPreview&&Number.isFinite(bound))return result;
  if(!precision.certified)return uncertain();
  return {...result,value:checkedValue(result.value,precision)};
}
export const trusted=(v:GeometryValue)=>acceptsValue({acceptsNumeric:true},v);
