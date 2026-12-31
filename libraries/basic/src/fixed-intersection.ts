import type {ConstructionDefinition,GeometryValue,ParameterTerm,ToolSpecification} from '@projective3d/contracts';
import {coefficient,constructionLimits,difference,divide,encode,equationOf,equationsOf,guarded,intersectEquations,parseEquation,
  parsePolynomial,path,restrictPath,sectionResult,surfaceResolution,surfaceSection,systemPreview,times,univariate,zero,
  type ConstructionRegistry,type Rational} from '@projective3d/library';
import {BASIC_IMPORT} from './catalog.ts';
import {equationLiteral} from './detach-polynomial.ts';

const tools=['FixedSystem','FixedDeepSystem','FixedExtendedSystem','FixedLineSection','FixedCurveSection','FixedCubicSection','FixedSurfaceSection'] as const;
type FixedTool=typeof tools[number];

// An independent intersection stores only its original equations and the
// ordered polynomial parametrization. Roots, charts and meshes are regenerated.
export function parameterLiteral(poly:readonly ParameterTerm[],vars:string){
  const source=poly.map(({coefficient:c,powers})=>{
    const term=powers.flatMap((n,i)=>n?[vars[i]+(n===1?'':'^'+n)]:[]).join('*');
    return term?(c==='1'?'':c==='-1'?'-':c+'*')+term:c;
  }).join('+').replaceAll('+-','-')||'0';
  const checked=parsePolynomial(source,[...vars]);
  if(checked.length!==poly.length||checked.some((t,i)=>t.powers.join()!==poly[i].powers.join()||t.coefficient!==poly[i].coefficient))
    throw new Error('无法精确重建参数分量');
  return source;
}
export function fixedIntersection(value:GeometryValue,inputs:readonly GeometryValue[],mode?:'tower'|'extended'){
  function fixed(name:FixedTool,scalars:string[],extent?:GeometryValue['extent']){
    const {version,package:pkg}=BASIC_IMPORT;
    return {tool:{version,package:pkg,name},parameters:{scalars,extent}};
  }
  if(value.system)return fixed(mode==='extended'?'FixedExtendedSystem':mode?'FixedDeepSystem':'FixedSystem',
    inputs.flatMap(equationsOf).map(equationLiteral));
  if(value.surfaceSection){
    const section=value.surfaceSection;
    const e=equationOf(inputs[inputs[0].parameterMap?1:0]);
    return fixed('FixedSurfaceSection',[...section.world.map(p=>parameterLiteral(p,'uv')),equationLiteral(e),...section.realPlotRanges]);
  }
  const [a,b]=inputs;
  const name=value.section?.domain==='line'?'FixedLineSection':a.cubic?'FixedCubicSection':'FixedCurveSection';
  const map=path(a).map(p=>parameterLiteral(p.flatMap((q,i)=>q[0]?[{coefficient:encode(q),powers:[i,0] as const}]:[]),'t'));
  return fixed(name,[...map,equationLiteral(equationOf(b))],a.extent);
}

// An edit or a hand-written file must not manufacture an infinity root by
// assigning a projective degree to a collapsed line or rational normal cubic.
function checkBasis(map:Rational[][],degree:1|3){
  if(map.some(row=>row.length>degree+1))throw new Error('参数次数超过 '+degree);
  const rows=map.map(row=>Array.from({length:degree+1},(_,i)=>row[i]??zero));
  for(let j=0;j<=degree;j++){
    const k=rows.findIndex((row,i)=>i>=j&&row[j][0]!==0n);
    if(k<0)throw new Error('参数系数列线性相关');
    [rows[j],rows[k]]=[rows[k],rows[j]];
    for(let i=j+1;i<4;i++){
      const ratio=divide(rows[i][j],rows[j][j]);
      rows[i]=rows[i].map((q,k)=>difference(q,times(ratio,rows[j][k])));
    }
  }
}
function evaluate(name:FixedTool,d:ConstructionDefinition){
  const args=d.parameters.scalars??[];
  if(name==='FixedSystem'||name==='FixedDeepSystem'||name==='FixedExtendedSystem'){
    if(args.length<3||args.length>4)throw new Error('需要三个或四个齐次方程');
    const equations=args.map(s=>parseEquation(s,undefined,constructionLimits));
    const complex=name==='FixedExtendedSystem'?'extended':name==='FixedDeepSystem'?'tower':undefined;
    return systemPreview(intersectEquations(equations,{deep:!!complex,complex}),surfaceResolution(d,36),d.appearance?.bounds);
  }
  const surface=name==='FixedSurfaceSection',variables=surface?['u','v']:['t'];
  if(args.length!==(surface?9:5))throw new Error('交集参数数量不符');
  const polynomials=args.slice(0,4).map(s=>parsePolynomial(s,variables)),e=parseEquation(args[4],undefined,constructionLimits);
  if(polynomials.every(p=>!p.length))throw new Error('四个分量不能同时恒为零');
  if(surface){
    const realPlotRanges=args.slice(5);
    return surfaceSection({homogeneous:'world',field:'C',variables,polynomials,realPlotRanges},e);
  }
  const map=polynomials.map(terms=>{
    const p=Array<Rational>(13).fill(zero);
    for(const t of terms)p[t.powers[0]]=coefficient(t.coefficient);
    return univariate.trim(p);
  });
  const degree=name==='FixedLineSection'?1:name==='FixedCubicSection'?3:0;
  if(degree)checkBasis(map,degree);
  return sectionResult(restrictPath(map,e,degree,degree===1?d.parameters.extent:undefined));
}
export function registerFixedIntersections(registry:ConstructionRegistry){
  for(const name of tools){
    const run:ToolSpecification['evaluate']=d=>evaluate(name,d);
    registry.register({
      reference:{package:BASIC_IMPORT.package,version:BASIC_IMPORT.version,name},inputs:[],
      output:name==='FixedSurfaceSection'?'curve':'pointSet',domain:'Exact independent intersection',
      degeneracy:'Re-evaluate the original parameter domain and all projective strata',
      guarantee:'exact-supported-field',evaluate:guarded(run),
    });
  }
}
