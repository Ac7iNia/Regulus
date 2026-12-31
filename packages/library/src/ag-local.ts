import type {HomogeneousInput} from '@projective3d/contracts';
import {constant,type Ring} from './ideal.ts';
import type {Polynomial as P,Rational} from './polynomial.ts';
import {divide,zero} from './roots.ts';
import {changeVariables} from './ag-change.ts';
import {affineChart,homogeneousIdeal,projectiveClosure,saturateIdeal} from './ag-closure.ts';
import {localLength,projectiveInvariants} from './ag-invariants.ts';

const total=({powers}:{powers:number[]})=>powers.reduce((s,k)=>s+k,0);
function auxiliary(r:Ring,name:string){
  // Both the deformation parameter and the homogenizing coordinate
  // still require one additional inverse variable for saturation.
  if(r.names.length+2>10)throw new Error('局部计算和饱和所需的辅助变量超出预算');
  while(r.names.includes(name))name+='_';
  return name;
}

function coordinate(r:Ring,source:string):Rational{
  if(!/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:\s*\/\s*[+-]?\d+)?$/.test(source.trim()))
    throw new Error('指定点只支持有理坐标');
  const p=r.parse(source);
  return p.size?r.leading(p).value:zero;
}

export function localAt(r:Ring,forms:P[],point:string[],projective:boolean){
  if(point.length!==r.names.length)throw new Error('指定点坐标数与环境不一致');
  const values=point.map(s=>coordinate(r,s));
  const pivot=projective?values.findLastIndex(q=>!!q[0]):-1;
  if(projective&&pivot<0)throw new Error('射影点坐标不能全零');
  if(projective&&forms.some(f=>new Set([...f.values()].map(total)).size>1))
    throw new Error('射影局部运算需要齐次方程');
  // Check the original generators before choosing a chart or expanding a
  // translation. In particular a nonzero coordinate at infinity is valid.
  if(changeVariables(r,forms,r,values.map(q=>r.scalar(q))).some(f=>f.size))
    throw new Error('指定点不在所给方程组上');
  const chart=projective?affineChart(r,forms,r.variable(pivot)):{ring:r,forms};
  const ring=chart.ring;
  const origin=projective?values.filter((_,i)=>i!==pivot).map(q=>divide(q,values[pivot])):values;
  const translated=origin.some(q=>q[0])?changeVariables(ring,chart.forms,ring,
    origin.map((q,i)=>ring.sum(ring.variable(i),ring.scalar(q)))):chart.forms;
  return {ring,forms:translated,pivot};
}

function lowest(f:P){
  const order=Math.min(...[...f.values()].map(total));
  return new Map([...f].filter(([,term])=>total(term)===order));
}

function initialIdeal(r:Ring,forms:P[]):P[]{
  const rows=forms.filter(f=>f.size);
  if(rows.length<=1)return rows.map(lowest);
  // On a carrier plane one linear equation eliminates its leading axis.
  // Keep the equation as the embedding of the intrinsic cone in this chart.
  const plane=rows.find(f=>[...f.values()].every(t=>total(t)===1));
  if(plane&&rows.length===2){
    const other=rows[0]===plane?rows[1]:rows[0];
    const restriction=r.divide(other,[plane]).r;
    return restriction.size?[plane,lowest(restriction)]:[plane];
  }
  // Scale all chart coordinates by a common parameter. Remove the common
  // parameter power of each row to save degree, then saturate the WHOLE ideal
  // before restricting to parameter zero. Cancellation creates new relations.
  const family=r.fork([...r.names,auxiliary(r,'_scale')]);
  const scaled=rows.map(f=>{
    const order=Math.min(...[...f.values()].map(total));
    const p:P=new Map();
    for(const t of f.values()){
      const k=total(t)-order;
      if(total(t)+k>64)throw new Error('切锥变形次数超出预算');
      family.append(p,[...t.powers,k],t.value);
    }
    return p;
  });
  const flat=saturateIdeal(family,scaled,[family.variable(r.names.length)]);
  return r.basis(flat.map(f=>{
    const p:P=new Map();
    for(const t of f.values())if(!t.powers.at(-1))r.append(p,t.powers.slice(0,-1),t.value);
    return p;
  }));
}

export function tangentCone(r:Ring,forms:P[],point:string[],projective:boolean){
  const chart=localAt(r,forms,point,projective);
  const cone=initialIdeal(chart.ring,chart.forms);
  if(cone.length===1&&chart.ring.names.length>1){
    const multiplicity=total(chart.ring.leading(cone[0]));
    return {ring:chart.ring,forms:cone,multiplicity,pivot:chart.pivot};
  }
  // An empty projectivized cone here means the support is just the origin.
  // Its degree in Proj is zero, so use the local Artin length instead.
  const {dimension,degree}=projectiveInvariants(chart.ring,cone);
  const multiplicity=dimension<0?localLength(chart.ring,chart.forms):degree;
  return {ring:chart.ring,forms:cone,multiplicity,pivot:chart.pivot};
}

function* subsets(n:number,k:number,start=0):Generator<number[]>{
  if(!k){yield [];return;}
  for(let i=start;i<=n-k;i++)for(const rest of subsets(n,k-1,i+1))yield [i,...rest];
}

function jacobianLocus(r:Ring,rows:P[],codimension:number){
  const jacobian=rows.map(f=>r.names.map((_,j)=>r.derivative(f,j)));
  function minor(indices:number[],cols:number[]):P{
    r.spend(1);
    const row=jacobian[indices[0]];
    if(cols.length===1)return row[cols[0]];
    let det:P=new Map();
    for(const [i,col] of cols.entries()){
      if(!row[col].size)continue;
      const part=r.mul(row[col],minor(indices.slice(1),cols.filter(j=>j!==col)));
      det=i%2?r.sub(det,part):r.sum(det,part);
    }
    return det;
  }
  const equations=rows.slice();
  for(const indices of subsets(rows.length,codimension)){
    for(const cols of subsets(r.names.length,codimension)){
      const p=minor(indices,cols);
      if(!p.size)continue;
      if(constant(p))return [r.scalar()];
      equations.push(p);
    }
  }
  return r.basis(equations);
}

function invariants(r:Ring,forms:P[],projective:boolean,frame?:readonly HomogeneousInput[]){
  if(projective)return projectiveInvariants(r,forms,frame);
  const closure=projectiveClosure(r,forms,[...r.names,auxiliary(r,'_h')],false);
  return projectiveInvariants(closure.ring,closure.forms);
}

export function singularIdeal(r:Ring,forms:P[],projective:boolean,frame?:readonly HomogeneousInput[]){
  const source=invariants(r,forms,projective,frame);
  const codimension=r.names.length-Number(projective)-source.dimension;
  if(source.dimension<0||!codimension)
    return {forms:[r.scalar()],dimension:-1,detail:source.dimension<0?'空集, 无奇点':'全空间, 无奇点'};
  const input=forms.filter(f=>f.size);
  const basis=r.basis(input);
  const rows=basis.length<input.length?basis:input;
  // A complete intersection in a regular ambient space is unmixed. In
  // characteristic zero its generic Jacobian rank also detects reducedness.
  const complete=rows.length===codimension;
  if(!complete&&source.dimension>0&&!source.pure)throw new Error('未能认证纯维, 无法确定雅可比子式阶数');
  const locus=jacobianLocus(r,rows,codimension);
  const {dimension}=invariants(r,locus,projective);
  const singular=dimension<0?[r.scalar()]:projective?homogeneousIdeal(r,locus):locus;
  const status=dimension<0?'无奇点':dimension===0?'有限奇异集, 未枚举坐标':'正维奇异集';
  const reduced=dimension===source.dimension?'非约化, 保留原定义的重数结构':
    complete||source.reduced||dimension<0?'已认证约化':'约化性未能认证';
  return {forms:singular,dimension,detail:status+', '+reduced+', 雅可比 '+codimension+' 阶子式'};
}
