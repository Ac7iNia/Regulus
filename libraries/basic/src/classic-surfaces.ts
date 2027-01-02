import type {ConstructionResult,Equation,GeometryValue,HomogeneousInput,KernelPort,ObjectKind,ToolSpecification} from '@projective3d/contracts';
import {basicLibrary,compute,geometryRequest,implicitPreview,output,parseEquation,surfaceResolution,type ExtensionTool} from '@projective3d/library';
import {metadataOnly} from './descriptor-mode.ts';
import {certifiedLineFamily,frameMatrix,pluckerFamily} from './classic-lines.ts';
import {fanoDimension,fanoLines,fanoSupport,verifiedFanoFamily} from './fano-lines.ts';
import {withCubicProjection} from './fano-projective-real.ts';
import {fanoFiber} from './fano-fiber.ts';
import {componentResult} from './fano-components.ts';
import {rulingFamily,rulingLine} from './fano-ruling.ts';
import {fanoConfiguration,fanoDoubleSix} from './fano-configuration.ts';
import {normConfiguration} from './fano-incidence.ts';
import {exactPlaneItem,normMemberPlane,normPlanes} from './fano-tritangents.ts';
import {cayleyLines,clebschLines,clebschPlanes,modelImage} from './classic-cubics.ts';
import {kummerModel} from './classic-kummer.ts';
import {diagonal,Linear,scalar,tr} from './projective/dynamics-linear.ts';
import {tropePlanes} from './projective/kummer-config.ts';
import {axes,basis,FormArithmetic,pair,type Form} from './singular-polynomial.ts';
import {sylvesterPlanes} from './sylvester.ts';

type Evaluate=ToolSpecification['evaluate'];
const resample:NonNullable<ToolSpecification['resample']>=(d,value,kernel)=>
  implicitPreview(value,surfaceResolution(d,36),d.appearance?.bounds,kernel);

// Recover an invertible substitution x_i = s_i X_i from the *coefficients*.
// A global factor is immaterial. Test the entire support before using either
// enumeration, since tritangent planes do not go through the line verifier.
function recognizeCubic(kernel:KernelPort,e:Equation){
  if(e.degree!==3||e.terms.length!==4&&e.terms.length!==16)return;
  const arithmetic=new FormArithmetic(kernel),terms=arithmetic.combine(new Map(),e.terms);
  const model=terms.size===4?'cayley':'clebsch';
  const lookup=(powers:number[])=>terms.get(powers.join())?.coefficient;
  const factors=axes.map(i=>{
    if(model==='cayley')return lookup(axes.map(k=>+(k!==i)));
    if(!i)return '1';
    // c_{0^2 i} / c_{i^2 0} = s_i/s_0.
    const a=lookup(axes.map(k=>2*+(k===0)+ +(k===i)));
    const b=lookup(axes.map(k=>2*+(k===i)+ +(k===0)));
    return a&&b?a===b?'1':arithmetic.real('('+a+')/('+b+')'):undefined;
  });
  if(!factors.every((s):s is string=>s!==undefined&&s!=='0'))return;
  if(model==='clebsch'){
    if(terms.size!==16)return;
    let unit:string|undefined;
    for(const {powers,coefficient} of terms.values()){
      if(powers.some(p=>p>2))return;
      // Target coefficients are -3 for X_i² X_j and -6 for X_i X_j X_k.
      let value=arithmetic.mul(coefficient,powers.includes(2)?'2':'1');
      for(const i of axes)for(let j=0;j<powers[i];j++)value=arithmetic.mul(value,factors[i]);
      if(unit===undefined)unit=value;
      else if(arithmetic.add(unit,arithmetic.mul('-1',value))!=='0')return;
    }
  }
  let map=e.frame?frameMatrix(kernel,e.frame):undefined;
  if(!factors.every(s=>s===factors[0])){
    const scale=diagonal(factors);
    map={dimension:0,entries:map?new Linear(kernel).mul(map.entries,scale):scale};
  }
  return {model,map};
}

// A general projective image no longer has the sparse support above.
// Normalize the unique relation on its five Sylvester covectors to sum=0.
// Clebsch has equal weights. Cayley has four equal weights and a quarter
// weight at the remaining covector, since for Y=X-(sum X)/2,
// sum(Y_i^3) - (sum Y_i)^3/4 = 3 e_3(X).
function projectiveCubic(kernel:KernelPort,e:Equation){
  if(e.degree!==3)return;
  let planes:readonly HomogeneousInput[];
  try{
    planes=sylvesterPlanes({kind:'surface',points:[],equations:[{degree:3,terms:e.terms}]},kernel);
  }catch(error){
    // The apolar ideal need not determine a pentahedron. The independent
    // Grassmannian solver is still available in this case.
    if(!(error instanceof Error))throw error;
    return;
  }
  if(!planes.flat().every(x=>pair(x)[1]==='0'&&/^-?\d+(?:\/\d+)?$/.test(pair(x)[0])))return;
  const o=new Linear(kernel),arithmetic=new FormArithmetic(kernel);
  const relation=o.basis(tr(planes)).flat(),rows=o.mul(diagonal(relation),planes);
  const sum:Form=new Map();
  const cubes=rows.map(row=>{
    const form:Form=new Map();
    row.forEach((x,i)=>arithmetic.accumulate(form,basis[i].map(Number),pair(x)[0]));
    const cube=arithmetic.multiply(form,arithmetic.multiply(form,form));
    arithmetic.combine(sum,cube.values());
    return cube;
  });
  function matches(candidate:Form){
    const first=e.terms[0],scale=candidate.get(first.powers.join())?.coefficient;
    if(!scale||candidate.size!==e.terms.length)return false;
    return e.terms.every(({powers,coefficient})=>{
      const c=candidate.get(powers.join())?.coefficient;
      return c!==undefined&&arithmetic.add(arithmetic.mul(first.coefficient,c),
        arithmetic.mul('-1',arithmetic.mul(scale,coefficient)))==='0';
    });
  }
  const clebsch=matches(sum);
  const omit=clebsch?4:cubes.findIndex(cube=>matches(arithmetic.combine(new Map(sum),cube.values(),'-3/4')));
  if(omit<0)return;
  let entries=o.inv(rows.filter((_,i)=>i!==omit));
  if(!clebsch)entries=o.mul(entries,axes.map(i=>axes.map(j=>i===j?'1/2':'-1/2')));
  if(e.frame)entries=o.mul(frameMatrix(kernel,e.frame).entries,entries);
  return {model:clebsch?'clebsch':'cayley',map:{dimension:0,entries}};
}

function planeList(planeFamily:readonly HomogeneousInput[],fanoSource?:Equation):ConstructionResult{
  // The ordinary list operations expose the same world covectors as
  // Matrix(plane), and MemberPlane returns a geometric object.
  const items=planeFamily.map((p):GeometryValue=>({kind:'matrix',points:[],matrix:{dimension:0,entries:p.map(x=>[x])}}));
  return {status:'valid',display:[],value:{kind:'list',points:[],planeFamily,list:{element:'matrix',items},
    ...fanoSource&&{fanoSource:structuredClone(fanoSource)}}};
}

const evaluate:Evaluate=(d,[input,point,second],kernel)=>{
  const args=d.parameters.scalars??[],id=d.tool.name;
  try{
    if(id==='RulingLine')return rulingLine(kernel,input,point,args);
    if(id==='RulingFamily')return rulingFamily(kernel,input,point,args);
    if(id==='MemberPlane'){
      const index=args[0];
      if(!input.planeFamily)return {status:'invalid',reason:'请选择三重切平面或双切平面列表'};
      if(args.length!==1||!/^\d+$/.test(index)||!input.planeFamily[Number(index)-1])
        return {status:'invalid',reason:'平面序号超出范围'};
      if(input.fanoSource)return normMemberPlane(kernel,input,Number(index)-1);
      const item=exactPlaneItem(input,Number(index)-1);
      return output(kernel,compute(kernel,geometryRequest('PlaneFromMatrix',[item])) as GeometryValue);
    }
    if(id==='KummerQuartic'||id==='Tetrahedroid'){
      if(args.length!==3)return {status:'invalid',reason:'需要三个结点坐标参数'};
      const {equation,singularCandidates,tropeSeed}=kummerModel(args);
      return resample(d,{kind:'surface',points:[],equations:[equation],classicSurface:'kummer',singularCandidates,tropeSeed},kernel);
    }
    if(args.length)return {status:'invalid',reason:'此构造不需要额外参数'};
    if(id==='FanoDoubleSix')return fanoDoubleSix(kernel,input);
    if(id==='FanoTritangentPlanes'){
      const proof=normConfiguration(kernel,input);
      return proof?planeList(normPlanes(proof),input.fanoSource):planeList(fanoConfiguration(kernel,input).planes);
    }
    if(id==='ClebschCubic'){
      const equation=parseEquation('x^3+y^3+z^3+w^3-(x+y+z+w)^3');
      return resample(d,{kind:'surface',points:[],classicSurface:'clebsch',equations:[equation],singularCandidates:[]},kernel);
    }
    if(id==='CayleyCubic'){
      const frame=input.points;
      const equation=parseEquation('xyz+xyw+xzw+yzw',frame);
      return resample(d,{kind:'surface',points:[],classicSurface:'cayley',equations:[equation],
        classicMap:frameMatrix(kernel,frame),singularCandidates:frame},kernel);
    }
    const equation=input.equations?.[0];
    if(id==='TropePlanes')return planeList(tropePlanes(new Linear(kernel),input));
    if(!equation||input.equations?.length!==1||input.approximate||input.parameterMap||input.precision&&input.precision.tier!=='exact')
      return {status:'unsupported',reason:'需要单个精确隐式曲面方程'};
    if(id==='FanoDimension')return {status:'valid',display:[],value:scalar(fanoDimension(equation))};
    if(id==='FanoIsolatedLines'||id==='FanoComponentTable')
      return componentResult(kernel,equation,id==='FanoComponentTable',e=>fanoLines(kernel,e));
    if(id==='FanoFiber'||id==='FanoFiber2')return fanoFiber(kernel,equation,id==='FanoFiber'?[point]:[point,second]);
    const {model,map}=input.classicSurface?{model:input.classicSurface,map:input.classicMap}:
      recognizeCubic(kernel,equation)??projectiveCubic(kernel,equation)??{};
    if(id==='SurfaceLines'||id==='FanoLines'||id==='FanoRealLines'||id==='FanoNonRealCount'){
      function selected(result:ConstructionResult):ConstructionResult{
        if(result.status!=='valid'||id==='FanoLines')return result;
        const {fanoSupport:support,lineFamily}=result.value;
        const members=lineFamily!.members;
        if(id==='FanoNonRealCount'){
          const count=support?.nonReal??members.filter(m=>!m.real).length;
          return {status:'valid',display:[],value:scalar(count)};
        }
        return support?result:pluckerFamily(kernel,members.filter(m=>m.real));
      }
      if(id!=='SurfaceLines'&&model!=='clebsch'&&model!=='cayley')
        return withCubicProjection(kernel,equation,id,()=>id==='FanoLines'?
          fanoLines(kernel,equation):selected(fanoSupport(kernel,equation)));
      if(model!=='clebsch'&&model!=='cayley')
        return {status:'unsupported',reason:'仅支持 Clebsch 和 Cayley 三次曲面及其射影像的直线提取'};
      const image=modelImage(kernel,map,'point');
      const lines=model==='clebsch'?clebschLines(image):cayleyLines(image);
      if(id==='SurfaceLines')return certifiedLineFamily(kernel,equation,lines);
      // The legacy doubled edge label is not its Fano scheme length.
      // At (s,t,as+bt,cs+dt), the middle equations eliminate c=-a+O(2)
      // and d=-b+O(2). The outer equations ac=bd=0 have relatively prime
      // initial forms -a²,-b², hence length 4 at each Cayley edge.
      const scheme=model==='cayley'?lines.map(l=>l.multiplicity===2?{...l,multiplicity:4}:l):lines;
      return selected(verifiedFanoFamily(kernel,equation,scheme,'world'));
    }
    if(model!=='clebsch')return {status:'unsupported',reason:'仅支持 Clebsch 三次曲面的三重切平面'};
    return planeList(clebschPlanes(modelImage(kernel,map,'plane')));
  }catch(error){
    if(!(error instanceof Error))throw error;
    return {status:error instanceof RangeError?'invalid':'unsupported',reason:error.message};
  }
};

function tool(id:string,label:string,kind:ObjectKind,inputs:ObjectKind[],description:string,fields?:string[],defaults?:string[]):ExtensionTool{
  return {id,command:id,label,kind,inputs,description,library:basicLibrary,group:'command',fields,defaults,scalars:fields?.length,
    evaluate:metadataOnly?undefined:evaluate,resample:!metadataOnly&&kind==='surface'?resample:undefined};
}
const kummer=(id:string)=>tool(id,'Kummer 四次曲面','surface',[],'输入结点 (1:p:q:r) 的三个有理参数.',['p','q','r'],['2','3','4']);
export const classicSurfaces:ExtensionTool[]=[
  tool('ClebschCubic','Clebsch 三次曲面','surface',[],'在世界坐标中作 Clebsch 对角三次曲面.'),
  tool('CayleyCubic','Cayley 三次曲面','surface',['tetrahedron'],'以四面体顶点为四个结点.'),
  kummer('KummerQuartic'),kummer('Tetrahedroid'),
  tool('SurfaceLines','曲面直线','lineFamily',['surface'],'提取 Clebsch 或 Cayley 三次曲面上的直线.'),
  tool('FanoLines','曲面有限直线集','lineFamily',['surface'],'求隐式曲面的有限直线集, 包含可精确分离的复直线.'),
  tool('FanoRealLines','曲面有限实直线集','lineFamily',['surface'],'求有限直线集中的全部实直线.'),
  tool('FanoNonRealCount','曲面非实直线数','scalar',['surface'],'计算有限直线集中的不同非实直线数, 不计重数.'),
  tool('FanoDimension','曲面直线簇维数','scalar',['surface'],'求复射影直线簇的最大维数, 空集记为 -1.'),
  tool('FanoIsolatedLines','曲面孤立直线集','lineFamily',['surface'],'提取未落在正维直线族内的全部孤立线, 保留局部长.'),
  tool('FanoComponentTable','曲面直线分量表','matrix',['surface'],'各列依次为族维数, 曲面因子次数, 因子幂次, 同类复分量数, 泛点局部长. 共用孤立线的因子次数和幂次均记 0.'),
  tool('FanoFiber','单参数直线族纤维','lineFamily',['surface','line'],'截取曲面上与给定直线相交的全部直线.'),
  {...tool('FanoFiber2','双参数直线族纤维','lineFamily',['surface','line','line'],'截取曲面上与两条给定直线均相交的全部直线.'),command:'FanoFiber'},
  tool('FanoTritangentPlanes','直线集的三重切平面','list',['lineFamily'],'从光滑三次曲面的 27 条直线恢复三重切平面.'),
  tool('FanoDoubleSix','直线集的双六','lineFamily',['lineFamily'],'从光滑三次曲面的 27 条直线恢复一组 Schläfli 双六.'),
  tool('RulingLine','过点母线','line',['surface','point'],'按序号取经过指定点的曲面直线.',['序号'],['1']),
  tool('RulingFamily','曲面母线族','lineFamily',['surface','point'],'取光滑二次曲面过指定点的第 1 或 2 条母线所属的一族.',['序号'],['1']),
  tool('TritangentPlanes','三重切平面','list',['surface'],'提取 Clebsch 三次曲面的三重切平面.'),
  tool('TropePlanes','双切平面','list',['surface'],'提取 Kummer 四次曲面的双切圆锥平面.'),
  tool('MemberPlane','取成员平面','plane',['list'],'从切平面列表中按序号取出平面.',['序号'],['1'])
];
