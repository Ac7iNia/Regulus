import {matrixLatex} from './algebraMatrix.ts';

// Presentation only. Drawing commands may occur in a manuscript without
// creating an algebra object. Never derive components from printed values.
type Rank=readonly [number,number];
type Format=(parts:string[],rank?:Rank)=>string|undefined;
const group=(...args:string[])=>'\\left('+args.join(',')+'\\right)';
const at=(symbol:string,min:number,max:number):Format=>parts=>{
  if(parts.length<min||parts.length>max)return;
  const [source,...point]=parts;
  return symbol+'_{'+source+'}'+(point.length?group(...point):'');
};
const principal=(symbol:string):Format=>parts=>{
  if(parts.length<2||parts.length>4)return;
  const [source,...point]=parts.slice(0,-1);
  return symbol+'_{'+parts.at(-1)+'}^{'+source+'}'+(point.length?group(...point):'');
};
const curve=(symbol:string)=>at(symbol,1,2);
const surface=(symbol:string)=>at(symbol,1,3);
const curvature=(symbol:string)=>at(symbol,2,2);
const source:Format=parts=>parts.length===1?parts[0]:undefined;
const musical=(symbol:string):Format=>parts=>{
  if(parts.length!==3)return;
  const [t,a,b]=parts;
  const [metric,slot]=/^\d+$/.test(a)?[b,a]:[a,b];
  return '{'+t+'}^{'+symbol+'_{'+metric+','+slot+'}}';
};
const measured=(symbol:string):Format=>parts=>{
  const n=symbol==='norm'?1:2;
  if(parts.length!==n+1&&parts.length!==n+2)return;
  const metric=parts[0]+(parts.length===n+2?group(parts[1]):'');
  return symbol==='norm'?'\\left\\lVert '+parts.at(-1)+'\\right\\rVert_{'+metric+'}':
    symbol+'_{'+metric+'}'+group(...parts.slice(-2));
};

function component([t,...indices]:string[],rank?:Rank){
  if(!t)return;
  if(!rank)return indices.length?t+'\\left['+indices.join(',')+'\\right]':t;
  const [p,q]=rank;
  if(p+q!==indices.length)return;
  const upper=p?'^{'+indices.slice(0,p).join(',')+'}':'';
  const lower=q?'_{'+indices.slice(p).join(',')+'}':'';
  return '{'+t+'}'+upper+lower;
}
// All indices on the project's Riemann tensor are lowered. Christoffel
// symbols, although not tensors, have one upper and two lower indices.
const ranks=new Map<string,Rank>([
  ['MetricTensor',[0,2]],['RicciTensor',[0,2]],['RiemannTensor',[0,4]],['Christoffel',[1,2]]
]);
export function componentRank(id:string,args:string[]):Rank|undefined{
  if(id==='Tensor'&&args.length>=5)return [Number(args[2]),Number(args[3])];
  return ranks.get(id);
}

function domain(bounds:string[]){
  const ranges:string[]=[];
  for(let i=0;i<bounds.length;i+=2)ranges.push('['+bounds[i]+','+bounds[i+1]+']');
  return ranges.length?'\\big|_{'+ranges.join('\\times ')+'}':'';
}
function metric(parts:string[]){
  const count=parts.length;
  if(![3,4,6,7,8,12].includes(count))return;
  const carrier=count===4||count===8;
  const n=count===6||count===12?3:2;
  const [a,b,c,d,e,f]=parts.slice(+carrier);
  const rows=n===2?[[a,b],[b,c]]:[[a,b,c],[b,d,e],[c,e,f]];
  return matrixLatex(rows.map(row=>row.join('&')).join('\\\\'),n)+(carrier?'_{'+parts[0]+'}':'')+
    domain(parts.slice(+carrier+(n===2?3:6)));
}
function transition([g,...parts]:string[]){
  const n=[4,5,8,9].includes(parts.length)?2:[6,7,12,13].includes(parts.length)?3:0;
  if(!n)return;
  const forward=group(...parts.slice(0,n)),reverse=group(...parts.slice(n,2*n));
  const quality=parts.length%2?',q='+parts.at(-1):'';
  const bounds=parts.slice(2*n,parts.length-parts.length%2);
  return '\\left(\\varphi='+forward+',\\varphi^{-1}='+reverse+quality+'\\right)_{'+g+'}'+domain(bounds);
}
function torus(parts:string[]){
  if(parts.length!==2&&parts.length!==4)return;
  const [a,b,c,d]=parts;
  const [u,v]=parts.length===2?[a,b]:[group(a,b),group(c,d)];
  return '\\mathbb{R}^{2}/\\left(\\mathbb{Z}'+u+'+\\mathbb{Z}'+v+'\\right)';
}
function literal(parts:string[]){
  // The drawing accepts type (p,q) with p+q <= 2 and dimension 2 or 3.
  // Its four leading arguments are the metric, point and two rank counts.
  if(parts.length<5||parts.length>13)return;
  const [g,p,upper,lower,...entries]=parts;
  if(!/^[012]$/.test(upper)||!/^[012]$/.test(lower))return;
  const order=Number(upper)+Number(lower);
  if(order>2||entries.length!==2**order&&entries.length!==3**order)return;
  return 'T^{('+upper+','+lower+')}_{'+g+','+p+'}'+group(...entries);
}

const formats=new Map<string,Format>(Object.entries<Format>({
  MovingFrame:at('\\mathcal{F}',2,3),
  Tangent:curve('T'),OsculatingPlane:curve('\\Pi^{\\mathrm{osc}}'),NormalPlane:curve('\\Pi^{\\perp}'),
  RectifyingPlane:curve('\\Pi^{\\mathrm{rect}}'),CurvatureCircle:curve('C^{\\mathrm{osc}}'),
  CurvatureCenter:curve('O^{\\mathrm{osc}}'),Curvature:curve('\\kappa'),Torsion:curve('\\tau'),
  ParameterT:curve('t'),ParameterU:surface('u'),ParameterV:surface('v'),
  ArcLength:a=>a.length===1?'\\ell'+group(...a):undefined,
  ArcScale:a=>a.length===1||a.length===2?'\\{s_{j}\\}_{'+a[0]+'}'+(a[1]?'^{N='+a[1]+'}':''):undefined,
  SurfaceParameters:at('(u,v)',2,3),TangentPlane:surface('\\mathrm{T}'),UnitNormal:surface('\\widehat{n}'),
  PrincipalDirection:principal('e'),PrincipalCurvature:principal('\\kappa'),
  GaussianCurvature:surface('K'),MeanCurvature:surface('H'),
  MetricValue:source,TensorValue:source,Metric:metric,ChartTransition:transition,FlatTorus:torus,
  SphereAtlas:a=>a.length===1?'S^{2}_{'+a[0]+'}':undefined,
  InducedMetric:a=>a.length===1?'\\iota_{'+a[0]+'}^{*}g_{\\mathrm{E}}':undefined,
  MetricTensor:a=>a.length===2?'{'+a[0]+'}_{'+a[1]+'}':undefined,
  Christoffel:curvature('\\Gamma'),RiemannTensor:curvature('R'),RicciTensor:curvature('\\operatorname{Ric}'),
  ScalarCurvature:curvature('\\operatorname{Scal}'),
  Tensor:literal,TensorProduct:a=>a.length===2?a.join('\\otimes '):undefined,
  TensorMatrix:a=>a.length===1?'\\left['+a[0]+'\\right]':undefined,
  Component:component,
  Contract:a=>a.length===3?'\\operatorname{tr}_{'+a[1]+','+a[2]+'}'+group(a[0]):undefined,
  RaiseIndex:musical('\\sharp'),LowerIndex:musical('\\flat'),
  TransformChart:a=>a.length===2?'\\left['+a[0]+'\\right]_{'+a[1]+'}':undefined,
  MetricLength:measured('norm'),MetricAngle:measured('\\angle'),SectionalCurvature:measured('K'),
  Geodesic:a=>a.length===4?'\\gamma^{'+a[0]+'}_{'+a[1]+','+a[2]+'}\\big|_{[0,'+a[3]+']}':undefined,
  ProjectTangent:a=>a.length===3?'\\operatorname{proj}_{T_{'+a[1]+'}'+a[0]+'}'+group(a[2]):undefined,
  ExpMap:a=>a.length===3?'\\exp^{'+a[0]+'}_{'+a[1]+'}'+group(a[2]):undefined,
  CutLocus:a=>a.length===2||a.length===3?'\\operatorname{Cut}^{'+a[0]+'}_{'+a[1]+'}'+(a[2]?group(a[2]):''):undefined,
  ConjugatePoints:a=>a.length===1?'\\operatorname{Conj}'+group(a[0]):undefined,
  FirstConjugatePoint:a=>a.length===1?'\\operatorname{Conj}_{1}'+group(a[0]):undefined,
  ConjugateLocus:a=>a.length===2||a.length===3?'\\operatorname{Conj}^{'+a[0]+'}_{'+a[1]+'}'+(a[2]?group(a[2]):''):undefined,
  JacobiField:a=>a.length===3?'J_{'+a[0]+'}'+group(a[1]+','+a[2]):undefined,
  ParallelTransport:a=>a.length===4?'\\mathcal{P}^{'+a[0]+'}_{'+a[1]+','+a[3]+'}'+group(a[2]):undefined,
  ParallelTransportField:a=>a.length===4?'\\{\\mathcal{P}^{'+a[0]+'}_{'+a[1]+',t_{j}}'+group(a[2])+'\\}_{j=1}^{'+a[3]+'}':undefined,
  GeodesicCircle:a=>a.length===3?'S^{'+a[0]+'}_{'+a[1]+'}'+group(a[2]):undefined,
  GeodesicGrid:a=>a.length===3?'\\mathcal{G}^{'+a[0]+'}_{'+a[1]+'}'+group(a[2]):undefined
}));

const flow=new Set(['CutLocus','ConjugatePoints','FirstConjugatePoint','ConjugateLocus','JacobiField','Geodesic','ProjectTangent','ExpMap','ParallelTransport','ParallelTransportField','GeodesicCircle','GeodesicGrid']);
const metrics=new Set(['Metric','ChartTransition','FlatTorus','SphereAtlas','InducedMetric']);
export const differentialCommand=(id:string)=>formats.has(id);
export function differentialTex(id:string,raw:string[],parts:string[],rank?:Rank){
  const format=formats.get(id);
  if(!format)return;
  let end=parts.length;
  if(flow.has(id)&&/^(auto|dopri5|dop853|taylor-ad)$/.test(raw[end-1]))end--;
  if((flow.has(id)||metrics.has(id))&&/^(dd|f64)$/.test(raw[end-1]))end--;
  if(id==='Geodesic'&&/^(arcLength|time)$/.test(raw[end-1]))end--;
  if(id==='Metric'&&raw[end-1]==='nondegenerate')end--;
  const args=parts.slice(0,end);
  if(id==='TensorProduct'){
    for(let i=0;i<args.length;i++)if(/[+-]/.test(raw[i]))args[i]=group(args[i]);
  }else if((id==='Component'||id==='RaiseIndex'||id==='LowerIndex')&&/^TensorProduct\s*\(/.test(raw[0])){
    args[0]=group(args[0]);
  }
  const tex=format(args,rank);
  if(!tex)return;
  // These are closed lists of option literals, never worksheet references.
  return tex+raw.slice(end).map(option=>'\\;\\mathrm{'+option+'}').join('');
}
