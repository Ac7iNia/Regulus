import type {ConstructionResult,DisplayVector3 as V,Equation,ExactComplexInput,GeometryValue,HomogeneousInput,
  KernelPort,ToolSpecification} from '@projective3d/contracts';
import {compute,output} from './geometry.ts';
import {planeCoefficients} from './equation-type.ts';
import {worldEquation} from './common-surface.ts';
import {dot,length} from './numeric-projection.ts';

type Components={lines:GeometryValue[];point?:V};
const factors=new WeakMap<GeometryValue,Components|null>();
type Tangent={source:GeometryValue;point:V;directions:()=>readonly {u:V;v?:V}[]};
const tangents=new WeakMap<object,Tangent>();
export function rememberQuadricTangent(plane:GeometryValue,contact:Tangent){
  if(plane.previewBasis)tangents.set(plane.previewBasis,contact);
}

// Only an actual attached tangent of the same evaluated carrier can use
// this path. Numerical proximity to a tangent plane is not a witness.
export function tangentPreview([source,plane]:readonly GeometryValue[],kernel:KernelPort,radius=4){
  const contact=plane.previewBasis&&tangents.get(plane.previewBasis);
  if(!contact||contact.source!==source)return;
  const dirs=contact.directions(),p=contact.point;
  if(!dirs.length)return {status:'unsupported' as const,reason:'切点附近无法可靠区分母线'};
  const lines:GeometryValue[]=dirs.flatMap(({u,v},i)=>v?[]:[{kind:'line',points:[],extent:'line',
    approximate:true,previewBasis:[p,[p[0]+u[0],p[1]+u[1],p[2]+u[2]]],
    branch:{index:i+1,rule:'oriented-tangent'},multiplicity:dirs.length===1?2:1}]);
  const curve:GeometryValue={kind:'curve',points:[],approximate:true};
  factors.set(curve,{lines,point:lines.length?undefined:p});
  return componentLines(curve,kernel,radius);
}
const zero=(z:ExactComplexInput)=>z==='0'||typeof z!=='string'&&z[0]==='0'&&z[1]==='0';
export function quadricCoefficients(equation:Equation){
  // Cross terms are polynomial coefficients, not half-matrix entries.
  const entries=new Map(equation.terms.map(t=>[t.powers.join(''),t.coefficient]));
  return ['2000','0200','0020','0002','1100','1010','1001','0110','0101','0011'].map(k=>entries.get(k)??'0');
}

// Order *already proven* factors like previewGenerators. In its oriented
// principal frame, u=(a,b), v=(a,-b) with a,b>0, so n.(u cross v)<0
// and u^T H v>0. Their product is invariant under either line's choice
// of sign and under rescaling the quadric. An unresolved orientation
// leaves the exact quadratic-formula order (e.g. a cone vertex).
function oriented(lines:GeometryValue[],equation:Equation,vertex:GeometryValue,kernel:KernelPort){
  const r=output(kernel,vertex);
  if(r.status!=='valid'||!r.display?.length)return lines;
  const q=kernel.evaluate({protocolVersion:1,op:'display-quadric',coefficients:quadricCoefficients(worldEquation(equation))});
  if(q.status!=='approximate')return lines;
  const [a,b,c,,d,e,f,g,h,i]=(q.value as {coefficients:number[]}).coefficients;
  const H=[[2*a,d,e],[d,2*b,g],[e,g,2*c]],p=[...r.display[0]];
  const n=H.map((row,k)=>dot(row,p)+[f,h,i][k]);
  const [u,v]=lines.map(l=>{
    const t=output(kernel,l);
    if(t.status!=='valid'||t.display?.length!==2)return;
    const [a,b]=t.display;
    return b.map((x,j)=>x-a[j]);
  });
  if(!u||!v)return lines;
  const area=dot(n,[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]]);
  const polar=dot(u,H.map(row=>dot(row,v))),size=length(H.flat());
  const resolution=length(u)*length(v)*Math.sqrt(Number.EPSILON);
  if(!(Math.abs(area)>resolution*(length(p)*size+Math.hypot(f,h,i))&&Math.abs(polar)>resolution*size))return lines;
  return (Math.sign(area)===Math.sign(polar)?[lines[1],lines[0]]:lines)
    .map((l,j)=>({...l,branch:{index:j+1,rule:'oriented-tangent' as const}}));
}

// The plane restriction has been lifted to four coordinates with one
// variable eliminated. Its ambient radical therefore has one extra column.
// Work with this original form, never its square-free display support.
function split(value:GeometryValue,kernel:KernelPort):Components|undefined{
  const section=value.planeSection;
  if(!section||section.restriction.degree!==2||value.split?.status!=='coprime'||
    !value.equations?.some(e=>e.degree===1))return;
  const plane=planeCoefficients(section.plane),coefficients=quadricCoefficients(section.restriction);
  const singular=compute(kernel,{protocolVersion:1,op:'construct',tool:'SingularSpace',coefficients}) as GeometryValue;
  const rows=singular.matrix!.entries;
  const column=(j:number):HomogeneousInput=>[rows[0][j],rows[1][j],rows[2][j],rows[3][j]];
  if(rows[0].length===3){
    // The square of a linear form vanishes on its whole radical plane.
    const other=compute(kernel,{protocolVersion:1,op:'plane-through',points:[column(0),column(1),column(2)]}) as GeometryValue;
    const l=compute(kernel,{protocolVersion:1,op:'construct',tool:'IntersectPlanes',planes:[plane,other.coordinates!]}) as GeometryValue;
    return {lines:[{...l,extent:'line',multiplicity:2}]};
  }
  if(rows[0].length!==2)return;
  const vertex=compute(kernel,{protocolVersion:1,op:'construct',tool:'IntersectLinePlane',
    planes:[plane],lines:[[column(0),column(1)]]}) as GeometryValue;
  const p=vertex.coordinates!;
  // Cut by w=0 for an ordinary vertex. For parallel factors instead
  // choose a coordinate hyperplane missing their common ideal point.
  const k=zero(p[3])?p.findIndex(t=>!zero(t)):3;
  const cut: [string,string,string,string]=['0','0','0','0'];
  cut[k]='1';
  const lines:GeometryValue[]=[];
  for(const index of [1,2] as const){
    const point=compute(kernel,{protocolVersion:1,op:'construct',tool:'IntersectConicPlane',
      planes:[plane,cut],coefficients,scalars:[String(index)]}) as GeometryValue;
    const q=point.coordinates!;
    const line:GeometryValue={kind:'line',extent:'line',points:[p,q],multiplicity:1,branch:{index,rule:'quadratic-formula'}};
    const branch=output(kernel,line);
    if(branch.status==='valid'&&branch.displayReason==='non-real'){
      // Conjugate factors of a real restriction have just the real vertex.
      const result=output(kernel,vertex);
      return {lines:[],point:result.status==='valid'?result.display?.[0]:undefined};
    }
    lines.push(line);
  }
  const surface=value.equations.find(e=>e.degree===2);
  return {lines:surface?oriented(lines,surface,vertex,kernel):lines};
}

function components(value:GeometryValue,kernel:KernelPort){
  if(factors.has(value))return factors.get(value);
  if(value.approximate)return;
  let result:Components|undefined;
  try{result=split(value,kernel);}catch{/* The original implicit equations remain available. */}
  factors.set(value,result??null);
  return result;
}

export const conicLine:ToolSpecification['evaluate']=(d,[curve],kernel)=>{
  const args=d.parameters.scalars??[],index=Number(args[0]);
  if(args.length!==1||!['1','2'].includes(args[0]))return {status:'invalid',reason:'请选择直线分支 1 或 2'};
  const line=components(curve,kernel)?.lines[index-1];
  if(!line)return {status:'unsupported',reason:'截线没有可提取的该实直线分支'};
  return output(kernel,line);
};

// Clip each analytic line independently. The display buffer and picking
// basis both come from the same factors used by ConicLine.
export function componentLines(value:GeometryValue,kernel:KernelPort,radius:number):ConstructionResult|undefined{
  const data=components(value,kernel);
  if(!data)return;
  const {point,lines}=data;
  if(point?.every(x=>Math.abs(x)<=radius)){
    if(value.approximate)return {status:'valid',value,display:[],
      sampledMap:{vertices:[],indices:[],normals:[],isolated:[point]}};
    return {status:'valid',value,display:[point]};
  }
  const vertices:number[]=[],indices:number[]=[],parts:{start:number;count:number}[]=[];
  const conicLines:{index:1|2;basis:readonly [V,V]}[]=[];
  for(const index of [1,2] as const){
    const line=lines[index-1];
    if(!line)continue;
    const r=output(kernel,line);
    if(r.status!=='valid'||!r.display||r.display.length!==2)continue;
    const [a,b]=r.display,d=b.map((x,i)=>x-a[i]);
    let lo=-Infinity,hi=Infinity;
    for(let i=0;i<3;i++){
      if(!d[i]){
        if(Math.abs(a[i])>radius)hi=-Infinity;
        continue;
      }
      const s=(-radius-a[i])/d[i],t=(radius-a[i])/d[i];
      lo=Math.max(lo,Math.min(s,t));
      hi=Math.min(hi,Math.max(s,t));
    }
    if(!(lo<hi&&Number.isFinite(lo)&&Number.isFinite(hi)))continue;
    conicLines.push({index,basis:[a,b]});
    const base=vertices.length/3,start=indices.length;
    for(let i=0;i<=4;i++){
      const t=lo+(hi-lo)*i/4;
      vertices.push(...a.map((x,j)=>x+t*d[j]));
      if(i)indices.push(base+i-1,base+i);
    }
    parts.push({start,count:indices.length-start});
  }
  return indices.length?{status:'valid',value,display:[],conicLines,sampledMap:{vertices,indices,parts,normals:[]}}:
    {status:'valid',value,display:null,displayReason:'显示范围内没有可见的实截线'};
}
