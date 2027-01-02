import type {ConstructionDefinition,Equation,GeometryValue,HomogeneousInput,KernelPort} from '@projective3d/contracts';
import {checkedFrame,constructionLimits,sparseConstructionLimits,guarded,implicitTools,locus,mapTool,parseEquation,registerGeometryTools,selectedField,surfaceResolution,univariate,worldEquation,type ConstructionRegistry} from '@projective3d/library';
import {BASIC_IMPORT} from './catalog.ts';
import {polynomialParameters,resolveParameters} from './dynamic.ts';
import {algebraicEquationParameters} from './coefficients.ts';
import {hasFrameSlots} from './frame-values.ts';
import {quantities} from './quantities.ts';

// A standalone value can reopen in a proper subfield. Include the input
// generators themselves to check the maps in their original power bases.
// Never accept proportional forms, changed powers or a display coincidence.
function sameTerms(source:Equation['terms'],restored:Equation['terms']){
  return source.length===restored.length&&source.every(({powers,coefficient:a},i)=>{
    const {powers:q,coefficient:b}=restored[i];
    if(powers.length!==q.length||!powers.every((v,j)=>v===q[j]))return false;
    if(a===b)return true;
    const roots=[a,b].flatMap(s=>Array.from(s.matchAll(/\balg\(extended;([^();]+;[^();]+;[^();]+;)[^();]+\)/g),
      m=>'alg(extended;'+m[1]+'0,1)'));
    if(!roots.length)return false;
    const field=selectedField([a,b,...roots],constructionLimits);
    return field.zero(univariate.add(field.read(a),field.read(b).map(univariate.negate)));
  });
}

// Re-enter the ordinary polynomial tools with an already homogeneous world
// form. Preserve factors at infinity, signs and exponents, even for a pair
// whose preview uses a reduced plane section or a common factor.
export function equationLiteral(source:Equation){
  return localLiteral(worldEquation(source));
}
function localLiteral({terms,degree}:Equation){
  if(!terms.length||!terms.every(t=>t.powers.length===4&&t.powers.reduce((a,b)=>a+b,0)===degree))
    throw new Error('无法确认齐次方程');
  const expression=terms.map(({coefficient:c,powers})=>{
    // Parenthesize a selected coefficient as one atom. The exact
    // parse-and-compare below rejects any loss of the chosen embedding.
    const scalar=/^-?\d+(?:\/[1-9]\d*)?$/.test(c)?c:'('+c+')';
    const variables=powers.flatMap((k,i)=>k?['xyzw'[i]+(k===1?'':'^'+k)]:[]).join('*');
    return (c==='1'?'':c==='-1'?'-':scalar+'*')+variables;
  }).join('+').replaceAll('+-','-');
  const roundTrip=parseEquation(expression,undefined,constructionLimits).terms;
  if(!sameTerms(terms,roundTrip))
    throw new Error('无法精确重建齐次方程');
  return expression;
}

// Keep each original equation in its own ordered frame. Index 0 means world
// coordinates. Avoid expanding an irrational inverse matrix or replacing a
// common component by one branch of its preview.
export function fixedPair(equations:readonly Equation[]){
  const frames:(readonly HomogeneousInput[])[]=[];
  const indices=equations.map(e=>{
    const frame=e.sourceChart?.frame??e.frame;
    if(!frame)return 0;
    const existing=frames.findIndex(f=>JSON.stringify(f)===JSON.stringify(frame));
    return existing<0?frames.push(frame):existing+1;
  });
  const scalars=equations.map(e=>{
    if(!e.sourceChart)return localLiteral(e);
    const expression=e.sourceChart.affine.map(({powers,coefficient})=>
      ['('+coefficient+')',...powers.flatMap((p,i)=>p?['xyzw'[i]+'^'+p]:[])].join('*')).join('+');
    const check=parseEquation(expression,e.sourceChart.frame,constructionLimits);
    if(!sameTerms(e.terms,worldEquation(check).terms))
      throw new Error('无法精确重建重心方程');
    return expression;
  });
  return {literal:frames.flat(2),indices,scalars};
}

export function barycentricFrame(d:ConstructionDefinition,value:GeometryValue){
  if(d.tool.package==='projective3d.basic'&&/^Bary(Implicit)?(Curve|Surface)(Points|Budget)?$/.test(d.tool.name))
    return value.parameterMap?.frame??value.equations?.[0]?.sourceChart?.frame??value.equations?.[0]?.frame;
}
export function directMap(d:ConstructionDefinition,value:GeometryValue){
  return value.parameterMap&&!value.cubic&&(barycentricFrame(d,value)||
    d.tool.package==='projective3d.basic'&&/^Homogeneous(Curve|Surface)$/.test(d.tool.name));
}

export function frozenPolynomials(d:ConstructionDefinition,inputs:readonly GeometryValue[],kernel:KernelPort){
  const {scalars,expressions:raw}=d.parameters;
  if(!raw){
    if(!scalars)throw new Error('缺少精确多项式');
    return scalars;
  }
  const count=d.tool.name.startsWith('Bary')?d.tool.name.endsWith('Points')?4:1:0;
  const parameters=inputs.slice(count);
  // Freeze the same selected real coefficients as the dynamic evaluator.
  // This also checks the original syntax before folding a radical, so a
  // variable denominator or a real-only preview cannot become an equation.
  if(/^(?:Bary)?Implicit(?:Surface|Curve)(?:Points|Budget)?$/.test(d.tool.name)&&!raw.some(hasFrameSlots)&&
    (raw.some(s=>/\bsqrt\s*\(/i.test(s))||parameters.some(v=>v.scalar?.exact&&/(?:sqrt|alg)\(/.test(v.scalar.exact)))){
    const values=algebraicEquationParameters(d.tool.name,raw,parameters,quantities(kernel,parameters).evalNode);
    if(values)return values;
  }
  const {expressions,refs}=resolveParameters(kernel,d.tool.name,raw,inputs.slice(0,count),parameters);
  return polynomialParameters(expressions,refs);
}

// Keep the ordered frame with the original local equations or components.
// This avoids expanding a short equation in a large or non-rational basis
// and never cancels a common factor through a parameter map's base locus.
export function registerFixedPolynomials(registry:ConstructionRegistry){
  registry.register({
    reference:{package:BASIC_IMPORT.package,version:BASIC_IMPORT.version,name:'FixedComplexSection'},
    inputs:[],output:'curve',domain:'One complex homogeneous equation on a fixed real plane',
    degeneracy:'Validate the common homogeneous degree of both coefficient parts',guarantee:'symbolic-polynomial',
    evaluate:guarded(d=>{
      const {scalars}=d.parameters;
      if(!scalars||scalars.length!==3)throw new Error('复截线需要载平面和一个复方程');
      const [plane,re,im]=scalars.map(s=>{
        if(s==='0')return;
        const {degree,terms}=parseEquation(s,undefined,sparseConstructionLimits);
        return {degree,terms};
      });
      const degree=re?.degree??im?.degree;
      if(plane?.degree!==1||!degree||re&&im&&re.degree!==im.degree)throw new Error('复截线的载平面或次数无效');
      const real=re??{degree,terms:[]},imaginary=im??{degree,terms:[]};
      return {status:'valid',display:null,value:{kind:'curve',points:[],complexSection:{plane,real,imaginary}}};
    })
  });
  registry.register({
    reference:{package:BASIC_IMPORT.package,version:BASIC_IMPORT.version,name:'FixedImplicitPair'},
    inputs:[],output:'curve',domain:'Two ordered homogeneous forms in fixed frames',
    degeneracy:'Revalidate both frames and recompute the common and residual loci',guarantee:'symbolic-polynomial',
    evaluate:guarded((d,_,kernel)=>{
      const {literal,scalars,indices}=d.parameters;
      if(!literal||![16,32].includes(literal.length)||scalars?.length!==2||indices?.length!==2)
        throw new Error('缺少交线方程或完整标架');
      const frames:(readonly HomogeneousInput[])[]=[];
      for(let i=0;i<literal.length;i+=16){
        const points=[i,i+4,i+8,i+12].map((k):HomogeneousInput=>[literal[k],literal[k+1],literal[k+2],literal[k+3]]);
        frames.push(checkedFrame([{kind:'tetrahedron',points}],kernel));
      }
      if(indices.some(i=>!Number.isInteger(i)||i<0||i>frames.length)||frames.some((_,i)=>!indices.includes(i+1)))
        throw new Error('交线的标架序号无效');
      const equations=scalars.map((s,i)=>parseEquation(s,indices[i]?frames[indices[i]-1]:undefined,constructionLimits));
      return locus('curve',equations,surfaceResolution(d,36),d.appearance?.bounds,kernel);
    }),
  });
  for(const surface of [false,true]){
    const spec=mapTool(BASIC_IMPORT,false,surface);
    registerGeometryTools(registry,[{...spec,id:'Fixed'+spec.id}]);
  }
  const maps=[false,true].map(surface=>mapTool(BASIC_IMPORT,true,surface));
  for(const tool of [...maps,...implicitTools(BASIC_IMPORT,true)]){
    registerGeometryTools(registry,[{...tool,id:'Fixed'+tool.id}],spec=>({
      ...spec,inputs:[],
      evaluate(d,_,kernel){
        const raw=d.parameters.literal;
        if(raw?.length!==16)return {status:'invalid',reason:'缺少完整的重心标架'};
        const points=[0,4,8,12].map((i):HomogeneousInput=>[raw[i],raw[i+1],raw[i+2],raw[i+3]]);
        return spec.evaluate(d,[{kind:'tetrahedron',points}],kernel);
      },
    }));
  }
}
