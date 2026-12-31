import type {ConstructionResult,GeometryValue} from '@projective3d/contracts';
import {numeric} from '@projective3d/library';
import type {Sample} from './lineSpaceMath.ts';

type Chart=NonNullable<GeometryValue['congruence']>;
const pairs=[[0,1],[0,2],[0,3],[1,2],[1,3],[2,3]];
function read(x:string){
  try{return numeric(x);}catch{return NaN;}
}

export function congruenceOf(result?:ConstructionResult){
  if(result?.status==='valid'&&result.value.kind==='lineFamily')return result.value.congruence;
}

export function parameterMarker(result?:ConstructionResult){
  if(result?.status!=='valid'||result.value.kind!=='line')return;
  const uv=result.value.congruence?.member;
  if(!uv)return;
  const [x,y]=uv.map(read);
  if(Number.isFinite(x)&&Number.isFinite(y))return {x,y,z:0};
}

// Draw the authored parameter chart directly. A sample's world Plücker
// coordinates are only for the cursor guide. Construction uses the two
// exact rational ticks and the retained source id in the document worker.
export function parameterLines(c:Chart){
  const compile=(x:Chart['a'])=>x.map(row=>row.map(({powers:[i,j],coefficient:q})=>({
    i,j,k:c.display?.[q]??read(q)
  })));
  const a=compile(c.a),b=compile(c.b);
  return (x:number,y:number,parameters:string[]):Sample[]=>{
    const s=c.secant?x+y:x,t=c.secant?x*y:y;
    const value=(p:typeof a)=>p.map(row=>{
      let r=0;
      for(const {i,j,k} of row)r+=k*s**i*t**j;
      return r;
    });
    const u=value(a),v=value(b);
    if(c.normal&&!u[3])return [];
    const p=pairs.map(([i,j])=>u[i]*v[j]-u[j]*v[i]);
    if(!p.every(Number.isFinite)||!p.some(Boolean))return [];
    return [{x,y,z:0,branch:1,p,parameters}];
  };
}
