import type {SphereFamilyData} from '@projective3d/contracts';
import {uncertain} from '../numeric-vector.ts';
import {dot,normalize,polar,section,type Row} from './core.ts';

const unitError=128*Number.EPSILON;
function checked(row:Row){
  const v=normalize(row);
  if(Math.abs(dot(v,v))>unitError)return uncertain();
  // Do not count a numerically unresolved small sphere as a point constraint.
  for(const i of [3,5])if(v[i]!==0&&Math.abs(v[i])<=unitError)return uncertain();
  if(!v[3]&&!v[5]&&v.slice(0,3).some(x=>x!==0))return uncertain();
  return v;
}

function directed(rows:readonly Row[]):SphereFamilyData{
  const f=section(polar(rows));
  let residual=f.residual;
  for(const u of rows){
    residual=Math.max(residual,Math.abs(dot(u,u)));
    for(const v of f.basis)residual=Math.max(residual,Math.abs(dot(u,v)));
    for(const v of f.solutions??[])residual=Math.max(residual,Math.abs(dot(u,v)));
  }
  if(!((residual+unitError)*f.condition<=1e-9))return uncertain();
  return {...f,residual};
}

// Use w>0, or a consistently signed plane normal, so reversal of an input
// orientation cannot reorder the unoriented problem. It is r that changes
// sign under reversal, not the whole homogeneous vector.
function ordinary(row:Row){
  const pivot=row[3]||row.slice(0,3).reduce((a,b)=>Math.abs(a)>=Math.abs(b)?a:b)||row[4];
  return row.map((x,i)=>i===5?Math.abs(x):Math.sign(pivot)*x);
}

export function commonSpheres(rows:readonly Row[],unoriented:boolean):SphereFamilyData{
  if(rows.length!==4)throw new Error('请选择四个定向球, 平面或点');
  const inputs=rows.map(checked);
  if(!unoriented)return directed(inputs);

  const base=inputs.map(ordinary);
  // Simultaneous reversal of every input and the solution fixes geometry.
  // Fix the first non-point input. Subsequent non-point inputs receive bits
  // in input order, least significant first. Within a mask use section order.
  const signed=base.flatMap((v,i)=>v[5]===0?[]:[i]);
  const solutions:number[][]=[];
  let condition=1,residual=0;
  for(let mask=0;mask<2**Math.max(0,signed.length-1);mask++){
    const oriented=base.slice();
    for(let j=1;j<signed.length;j++)if(mask&(1<<(j-1))){
      const i=signed[j];
      oriented[i]=base[i].map((x,k)=>k===5?-x:x);
    }
    const f=directed(oriented);
    if(f.type!=='finite'&&f.type!=='empty')
      throw new Error('公切解含连续球族, 请改用定向公切构造');
    condition=Math.max(condition,f.condition);
    residual=Math.max(residual,f.residual);
    for(const v of f.solutions??[]){
      if(v[5]===0)continue; // point sphere, including Möbius infinity
      const noise=f.condition*(f.residual+unitError);
      if(Math.abs(v[5])<=noise||v[3]!==0&&Math.abs(v[3])<=noise)return uncertain();
      solutions.push(ordinary(v));
      // For a non-point solution and a non-point constraint, the sign is
      // unique: subtracting the two contact equations gives 2*r*s != 0.
      // With only points both orientations give the very same carrier.
      if(!signed.length)break;
    }
  }
  if(!((residual+unitError)*condition<=1e-9))return uncertain();
  // This finite union is not a linear section. No span or polar is implied.
  return {type:solutions.length?'finite':'empty',basis:[],signature:[0,0,0],unions:true,solutions,residual,condition};
}
