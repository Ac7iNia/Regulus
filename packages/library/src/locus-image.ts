import type {ConstructionDefinition,ConstructionResult,GeometryValue,KernelPort,ParameterTerm,ToolSpecification} from '@projective3d/contracts';
import {frameMatrix,rationalScalar} from './coordinate-frame.ts';
import {curveImage} from './curve-image.ts';
import {locus} from './algebra.ts';
import {equationsOf} from './solutions.ts';
import {pullback} from './common-surface.ts';
import {cubicPreview} from './cubic-preview.ts';
import {sample,projectiveSample,biprojectiveSample} from './homogeneous-map.ts';
import {compute} from './geometry.ts';
import {geometryRequest} from './extension.ts';
import {coefficient,sumTerms,times,type Rational} from './polynomial.ts';
import {difference,encode} from './roots.ts';
import {surfaceResolution} from './sampling.ts';

type MapValue=NonNullable<GeometryValue['parameterMap']>;
type Ruled=NonNullable<GeometryValue['ruled']>;
function rulingImage(k:KernelPort,source:Ruled,m:Rational[][]):Ruled{
  // The columns and the Plücker coefficients are already in world space.
  // Act by the exterior square on the original series: taking a new wedge
  // of a polynomial kernel basis would change its excluded base factors.
  const pairs=[[0,1],[0,2],[0,3],[1,2],[1,3],[2,3]];
  const wedge=pairs.map(([i,j])=>pairs.map(([a,b])=>
    difference(times(m[i][a],m[j][b]),times(m[i][b],m[j][a]))));
  const matrix=(entries:Ruled['plucker']):GeometryValue=>({kind:'matrix',points:[],matrix:{dimension:0,entries}});
  const act=(rows:Ruled['plucker'],op:Rational[][])=>{
    const transpose=op[0].map((_,i)=>op.map(r=>encode(r[i])));
    return (compute(k,geometryRequest('MatrixMultiply',[matrix(rows),matrix(transpose)])) as GeometryValue).matrix!.entries;
  };
  const [a,b]=source.columns;
  return {columns:[act(a,m),act(b,m)],plucker:act(source.plucker,wedge)};
}
function apply(matrix:Rational[][],polys:MapValue['polynomials']){
  return matrix.map(row=>sumTerms(row.map((q,i)=>polys[i].map(t=>({
    powers:t.powers,coefficient:encode(times(coefficient(t.coefficient),q))
  })))));
}
function parametric(d:ConstructionDefinition,map:MapValue,matrix:Rational[][],ruled?:Ruled):ConstructionResult{
  const unit:ParameterTerm={powers:[0,0],coefficient:'1'};
  // Act on all four components before division. Never cancel a common
  // polynomial: its zero set belongs to the base locus of the source.
  const world=map.frame?apply(frameMatrix(map.frame),map.polynomials):
    map.homogeneous?map.polynomials:[...map.polynomials,[unit]];
  const polynomials=apply(matrix,world);
  const parameterMap:MapValue={...map,polynomials,homogeneous:'world',frame:undefined};
  const value:GeometryValue={kind:d.kind,points:[],parameterMap,...ruled&&{ruled},...(d.kind==='curve'&&curveImage(polynomials))};
  const surface=d.kind==='surface',n=surfaceResolution(d,surface?40:256);
  try{
    const sampledMap=surface&&(d.appearance?.biprojectiveDomain??!!ruled)?biprojectiveSample(polynomials,undefined,n,undefined,
      ruled?[ruled.columns[0].length-1,ruled.columns[1].length-1]:undefined)
      :d.appearance?.projectiveDomain?projectiveSample(polynomials,surface,undefined,n)
      :sample(polynomials,map.realPlotRanges,surface,undefined,n);
    return {status:'valid',display:[],value,sampledMap};
  }catch(e){
    return {status:'valid',value,display:null,displayReason:e instanceof Error?e.message:'没有可见的实像'};
  }
}
export function imageEvaluator(bary:boolean):ToolSpecification['evaluate']{
  return (d,inputs,kernel)=>{
    const source=inputs.at(-1)!,prefix=bary?'BaryTransform':'Transform';
    const request=(op:string)=>geometryRequest(prefix+op,inputs.slice(0,-1));
    if(source.cubic){
      const value=compute(kernel,{...request('Twisted'),coefficients:source.cubic.entries});
      return cubicPreview(d,value as Parameters<typeof cubicPreview>[1]);
    }
    if(!source.parameterMap&&!source.equations&&!source.ruled&&source.kind!=='circle')
      return {status:'unsupported',reason:'此对象没有可用于求像的精确有理方程或参数映射'};
    const map=compute(kernel,request(source.parameterMap||source.ruled&&!source.equations?'Matrix':'Inverse')) as GeometryValue;
    try{
      const m=map.matrix!.entries.map(r=>r.map(rationalScalar));
      if(source.parameterMap)return parametric(d,source.parameterMap,m,source.ruled&&rulingImage(kernel,source.ruled,m));
      if(source.ruled&&!source.equations)
        return {status:'valid',display:null,displayReason:'此系数域的直纹面像仅保留精确构造',
          value:{kind:'surface',points:[],ruled:rulingImage(kernel,source.ruled,m)}};
      // Pull every defining equation back by the inverse world map.
      const equations=equationsOf(source).map(e=>pullback(e,m));
      const result=locus(d.kind==='surface'?'surface':'curve',equations,surfaceResolution(d,36),d.appearance?.bounds,kernel);
      if(result.status!=='valid'||!source.classicSurface&&!source.ruled)return result;
      // Keep the model-to-world map separate from the inverse used for the
      // equation. Nodes move covariantly, trope planes move contragrediently.
      const forward=compute(kernel,request('Matrix')) as GeometryValue;
      if(source.ruled)return {...result,value:{...result.value,ruled:rulingImage(kernel,source.ruled,
        forward.matrix!.entries.map(row=>row.map(rationalScalar)))}};
      const classicMap=source.classicMap
        ?(compute(kernel,geometryRequest('MatrixMultiply',[forward,{kind:'matrix',points:[],matrix:source.classicMap}])) as GeometryValue).matrix
        :forward.matrix;
      const singularCandidates=source.singularCandidates?.map(coordinates=>
        (compute(kernel,geometryRequest('TransformPoint',[forward,{kind:'point',points:[],coordinates}])) as GeometryValue).coordinates!);
      return {...result,value:{...result.value,classicMap,singularCandidates,classicSurface:source.classicSurface,tropeSeed:source.tropeSeed}};
    }catch(error){
      return {status:'unsupported',reason:error instanceof Error?error.message:'曲线曲面换基超出计算范围'};
    }
  };
}
