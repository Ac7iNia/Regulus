import type {Equation,GeometryValue,HomogeneousInput,LibraryImport} from '@projective3d/contracts';
import type {ExtensionTool} from './extension.ts';
import {homogenize} from './homogenize.ts';
import {centralQuadric} from './quadric-chart.ts';
import {coefficient,parseBudgetedTerms,plus,times,type Rational} from './polynomial.ts';
import {difference,divide,encode,negate,zero} from './roots.ts';

const forms=[
  ['Plane','平面','plane',1],['Line','直线','line',2],
  ['Quadric','二次曲面','quadric',1],['Sphere','球','sphere',1],
  ['Conic','圆锥曲线','curve',2],['Circle','圆','circle',2],
  ['TwistedCubic','扭三次曲线','curve',3],
] as const;

// A movable tetrahedron fixes incidence and degree but not the Euclidean
// metric. In that case recognize circles/spheres on the current world form
// without promising that later vertex edits will preserve the metric type.
const descriptors=forms.flatMap(([name,label,kind,scalars])=>
  (kind==='sphere'||kind==='circle'?[false]:[false,true]).map(frame=>({
    id:(frame?'Bary':'')+'Implicit'+name,label:(frame?'重心坐标':'')+label,kind,scalars,frame
  })));
export const inferredEquationNames=descriptors.map(d=>d.id);
export function inferredEquationTools(library:LibraryImport):ExtensionTool[]{
  return descriptors.map(({id,label,kind,scalars,frame})=>({
    library,id,label,kind,scalars,command:id,group:'command',algebra:'implicit',
    inputs:frame?['tetrahedron']:[],fields:['F = 0','G = 0','H = 0'].slice(0,scalars),
    defaultRegion:kind==='plane'?'full':undefined,
    description:'用 '+scalars+' 个齐次或仿射方程确定'+label+'.'
  }));
}

export function planeCoefficients(e:Equation){
  const row:[string,string,string,string]=['0','0','0','0'];
  for(const t of e.terms)row[t.powers.indexOf(1)]=t.coefficient;
  return row;
}

// The exact diagonalizing axes need not be orthonormal. On a sphere or
// circle the restricted form is a nonzero multiple of the Euclidean metric.
export function roundForm(equations:readonly Equation[]){
  try{
    const chart=centralQuadric(equations);
    if(!chart||chart.free.length||!chart.constant[0]||chart.axes.length!==4-equations.length)return;
    const dot=(a:Rational[],b:Rational[])=>a.reduce((s,x,i)=>plus(s,times(x,b[i])),zero);
    const {axes,constant,center}=chart;
    const ratio=divide(axes[0].weight,dot(axes[0].direction,axes[0].direction));
    for(const [i,a] of axes.entries()){
      if(difference(a.weight,times(ratio,dot(a.direction,a.direction)))[0])return;
      for(let j=0;j<i;j++)if(dot(a.direction,axes[j].direction)[0])return;
    }
    const point:HomogeneousInput=[encode(center[0]),encode(center[1]),encode(center[2]),'1'];
    return {center:point,radiusSquared:encode(divide(negate(constant),ratio))};
  }catch{/* An unavailable exact field leaves the general quadric/conic. */}
}

const labels=new WeakMap<GeometryValue,string>();
export function conicEquationLabel(value:GeometryValue){
  const conic=value.conic,section=value.planeSection;
  if(!conic||conic.rank!==3||!section||conic.axes[2]!==3)return;
  if(conic.affineRank===1)return '抛物线';
  if(labels.has(value))return labels.get(value);
  try{
    const chart=centralQuadric([section.plane,section.restriction]);
    if(!chart||chart.axes.length!==2||!chart.constant[0])return;
    const [a,b]=chart.axes.map(axis=>axis.weight[0]);
    const name=a*b<0n?'双曲线':a*chart.constant[0]<0n?'椭圆':'虚椭圆';
    labels.set(value,name);
    return name;
  }catch{/* Keep the verified conic type for unsupported number fields. */}
}

// Input is already tokenized with explicit products. Keep the command bar
// probe small. Larger or dynamic polynomials stay with the Worker, which
// reevaluates their degree after resolving named inputs at every tick.
export function inferredEquation(values:readonly string[],frame:boolean){
  if(values.some(s=>s.length>4096||/[^xyzwXYZW0-9.+*/^()=\-]/.test(s)))return;
  try{
    const equations=values.map(s=>{
      const [lhs,rhs]=s.toLowerCase().split('=');
      const terms=parseBudgetedTerms('('+lhs+')-('+rhs+')',[...'xyzw'],
        {maxTerms:96,maxProducts:4096,maxCoefficientBits:4096});
      return homogenize(terms,frame?'tetrahedron':'world');
    });
    const [a,b]=equations,id=frame?'BaryImplicit':'Implicit';
    if(!b){
      if(a.degree===1)return id+'Plane';
      if(a.degree===2)return id+(!frame&&roundForm(equations)?'Sphere':'Quadric');
    }else if(a.degree===1&&b.degree===1){
      const row=(e:Equation)=>planeCoefficients(e).map(coefficient);
      const u=row(a),v=row(b),i=u.findIndex(c=>c[0]);
      if(u.some((x,j)=>difference(times(x,v[i]),times(v[j],u[i]))[0]))return id+'Line';
    }else if(a.degree+b.degree===3)return id+(!frame&&roundForm(equations)?'Circle':'Conic');
  }catch{/* The authoritative evaluator will handle unsupported inputs. */}
}
