import type {
  ConstructionDefinition as Definition, ConstructionResult, ExactComplexInput as Z, GeometryValue as Value,
  KernelPort, LibraryImport, ObjectKind, ToolSpecification,
} from '@projective3d/contracts';
import {complexLiteral,compute,output,parameterPreview,parsePolynomial,type ExtensionTool} from '@projective3d/library';
import {metadataOnly} from '../descriptor-mode.ts';
import {pair} from '../singular-polynomial.ts';
import {InvalidRange,requireRange,zero,type V} from './ranges-math.ts';
import {Rulings,axes,isRational,matrix,type Data,type Rows} from './ruled-algebra.ts';
import {classify,directrices,parallelPencil,regression,rulingPlane,selection,striction,tangentAtPoint,tangentFamily,torsal,vertex} from './ruled-features.ts';

// Ordered generator columns A(t), B(t). The four examples are given
// in world coordinates. A repeated coordinate is a single coefficient,
// so preserve leading zeros and never normalize the rows separately.
const classical=[
  ['CayleyScroll','Cayley 三次直纹曲面','z = xy - x³',
    [['0','0','0','1'],['1','0','0','0'],['0','1','0','0']],[['0','1','0','0'],['0','0','1','0']]],
  ['PluckerConoid','Plücker 三次直纹面','z(x²+y²) = 2xy',
    [['0','0','0','1'],['0','0','2','0'],['0','0','0','1']],[['1','0','0','0'],['0','1','0','0']]],
  ['HyperbolicParaboloid','双曲抛物面','z = xy',
    [['0','0','0','1'],['1','0','0','0']],[['0','1','0','0'],['0','0','1','0']]],
  ['OneSheetHyperboloid','单叶双曲面','x²+y²-z² = 1',
    [['1','0','0','1'],['0','1','-1','0']],[['0','1','1','0'],['-1','0','0','1']]],
] as const;
const truth=(ok:boolean):Value=>({kind:'scalar',points:[],scalar:{dimension:0,exact:ok?'1':'0',approximation:Number(ok)}});
function rows(v:Value){
  const m=v.matrix;
  requireRange(m&&!m.dimension&&m.entries.length&&m.entries.every(r=>r.length===6),'需要六列无量纲 Plücker 系数矩阵');
  return m.entries;
}
function data(v:Value){
  requireRange(v.ruled,'请选择带母线参数的直纹曲面');
  return v.ruled;
}
function real(z:Z){
  const [r,i]=pair(z);
  requireRange(i==='0'&&isRational(r),'该参数映射含有非有理系数');
  return r;
}
function polynomials(columns:readonly Rows[],encode:(z:Z)=>string){
  return axes.map(i=>columns.flatMap((p,j)=>p.flatMap((c,h)=>zero(c[i])?[]:
    [{powers:[h,j] as const,coefficient:encode(c[i])}])));
}

function surface(ruled:Data,range:readonly string[]=[]):Value{
  const exact=ruled.columns.every(c=>c.every(v=>v.every(z=>pair(z)[1]==='0'&&isRational(pair(z)[0]))));
  return {kind:'surface',points:[],ruled,...exact&&{parameterMap:{field:'C',homogeneous:'world',
    variables:['u','v'],polynomials:polynomials(ruled.columns,real),
    realPlotRanges:[...(range.length===2?range:['-1','1']),'-1','1']}}};
}
function curve(map:Rows):Value{
  if(map.length>37)throw Error('特征曲线超过当前参数次数预算');
  return {kind:'curve',points:[],parameterMap:{field:'C',homogeneous:'world',
    variables:['t'],polynomials:polynomials([map],real),realPlotRanges:['-1','1']}};
}

// Keep exact algebraic coefficients and non-real lines in ruled. The
// rational sampler only sees a temporary numerical display copy.
export const ruledPreview:NonNullable<ToolSpecification['resample']>=(d,value,kernel)=>{
  const definition=d.tool.name==='TwistedDevelopable'||classical.some(([id])=>id===d.tool.name)
    ?{...d,appearance:{...d.appearance,biprojectiveDomain:true}}:d;
  if(value.parameterMap)return parameterPreview(definition,value,kernel);
  try{
    const approximate=(z:Z)=>{
      const [s,b]=pair(z);
      if(b!=='0')throw Error('非实母线族仅保留精确构造');
      if(isRational(s))return s;
      if(!kernel)throw Error('需要代数系数求值');
      const {approximation:x}=compute(kernel,{protocolVersion:1,op:'real',source:s}) as {approximation:number};
      if(!Number.isFinite(x))throw Error('系数超出显示范围');
      const [m,e]=x.toExponential(16).split('e'),i=Number(e)-16;
      const a=BigInt(m.replace('.',''));
      return i>=0?String(a*10n**BigInt(i)):String(a)+'/'+String(10n**BigInt(-i));
    };
    const v:Value={...value,parameterMap:{field:'C',homogeneous:'world',variables:['u','v'],
      polynomials:polynomials(data(value).columns,approximate),realPlotRanges:['-1','1','-1','1']}};
    const result=parameterPreview(definition,v,kernel);
    if(result.status==='valid')return {...result,value};
    return result;
  }catch(e){
    return {status:'valid',value,display:null,displayReason:e instanceof Error?e.message:'代数母线预览不可用'};
  }
};

function failure(e:unknown):ConstructionResult{
  if(e instanceof InvalidRange)return {status:'invalid',reason:e.reason};
  if(e instanceof Error)return {status:'unsupported',reason:e.message};
  throw e;
}
export function tangentDevelopable(d:Definition,source:Value,kernel:KernelPort){
  try{
    return ruledPreview(d,surface(new Rulings(kernel).tangent(source),source.parameterMap?.realPlotRanges),kernel);
  }catch(e){return failure(e);}
}
function correspondence(k:Rulings,m:Value,dual:boolean){
  const [a,b]=k.read(m).map(f=>{
    requireRange(f.kind===(dual?'plane':'point'),'对应两端的元素类型不匹配');
    return f.p;
  });
  return k.join(a,b,dual);
}
function build(k:Rulings,values:readonly Value[],dual=false){
  const [a,b]=values;
  if(b)return k.join(k.input(a,dual),k.input(b,dual),dual);
  if(a.kind==='surface')return data(a);
  if(a.kind==='lineFamily')return k.fromRing(a);
  if(a.matrix?.entries[0]?.length===6)return k.fromPlucker(rows(a));
  return correspondence(k,a,dual);
}

export function ruledTools(library:LibraryImport):ExtensionTool[]{
  const tools:ExtensionTool[]=[];
  type Run=(k:Rulings,values:readonly Value[],args:V)=>Value|ConstructionResult;
  function add(id:string,command:string,label:string,kind:ObjectKind,inputs:ObjectKind[],description:string,
    run:Run,fields:string[]=[]){
    tools.push({library,id,command,kind,group:'command',inputs,label,description,
      ...fields.length&&{fields,scalars:fields.length,defaults:fields.map(f=>f==='t'?'1':'0')},
      ...!metadataOnly&&(kind==='surface'||kind==='curve')&&{resample:ruledPreview},
      evaluate:metadataOnly?undefined:(d,values,kernel)=>{
        try{
          const k=new Rulings(kernel),raw=d.parameters.scalars??[];
          requireRange(raw.length===fields.length,'参数个数不符');
          const args=raw.map(arg=>pair(complexLiteral(arg)).map(x=>k.f.real(x)) as [string,string]);
          const result=run(k,values,args);
          if('status' in result)return result;
          requireRange(result.kind===d.kind,'此直纹构造的输出类型不匹配');
          if(kind==='surface'||kind==='curve')return ruledPreview(d,result,kernel);
          if(kind==='matrix'||kind==='scalar'||kind==='lineFamily')return {status:'valid',display:[],value:result};
          return output(kernel,result);
        }catch(e){return failure(e);}
      }});
  }
  for(const dual of [false,true])for(const maps of [false,true]){
    const command=dual?'MeetLocus':'JoinLocus';
    add(command+(maps?'Curves':'Range'),command,dual?'对应平面的交线曲面':'对应点的连线曲面',
      'surface',maps?['curve','curve']:['matrix'],
      !maps?'使用一维射影对应的共同参数.':dual?'两条世界齐次参数曲线分别表示两族平面系数.':'两条参数曲线使用同一参数.',
      (k,v)=>surface(maps?build(k,v,dual):correspondence(k,v[0],dual),v[0].parameterMap?.realPlotRanges));
  }
  for(const [suffix,inputs,desc] of [
    ['',['curve','curve'],'连接两条曲线的同参数点.'],
    ['Vertex',['curve','point'],'连接曲线与顶点. 顶点在无穷远处时生成柱面.'],
    ['CircleVertex',['circle','point'],'连接圆与给定顶点, 可指定无穷远点.'],
    ['CircleCurve',['circle','curve'],'连接圆与曲线的同参数点.'],
    ['Circles',['circle','circle'],'连接两圆的同参数点.'],
    ['Ring',['lineFamily'],'选择非退化 Regulus 或直线束, 保留环上的齐次参数.'],
    ['Plucker',['matrix'],'六列世界 Plücker 坐标系数按参数升幂排列.'],
  ] as const){
    add('RuledSurface'+suffix,'RuledSurface','直纹曲面','surface',[...inputs],desc,
      (k,v)=>surface(build(k,v),v[0].parameterMap?.realPlotRanges));
    add('RuledSeries'+suffix,'LineSeries','参数直线列','matrix',[...inputs],desc,
      (k,v)=>matrix(suffix==='Plucker'?k.checkPlucker(rows(v[0])):build(k,v).plucker));
  }
  for(const [id,label,formula,a,b] of classical)
    add(id,id,label,'surface',[],'世界坐标标准模型 '+formula+'.',k=>surface(k.join(a,b)));
  tools.push({library,id:'RuledSeriesFormula',command:'LineSeries',label:'参数直线列',kind:'matrix',group:'command',
    inputs:[],fields:['p12','p13','p14','p23','p24','p34'],scalars:6,defaults:['1','t','0','0','0','0'],
    description:'按 12, 13, 14, 23, 24, 34 顺序输入六个世界 Plücker 参数多项式, 参数为 t.',
    evaluate:metadataOnly?undefined:(d,_,kernel)=>{
      try{
        const forms=d.parameters.scalars?.map(p=>parsePolynomial(p,['t']));
        requireRange(forms?.length===6,'需要六个 Plücker 坐标');
        const degree=Math.max(0,...forms.flatMap(f=>f.map(c=>c.powers[0])));
        const p=Array.from({length:degree+1},()=>Array<string>(6).fill('0'));
        for(const [j,form] of forms.entries())for(const term of form)p[term.powers[0]][j]=term.coefficient;
        return {status:'valid',display:[],value:matrix(new Rulings(kernel).checkPlucker(p))};
      }catch(e){return failure(e);}
    }});
  add('RuledSeriesSurface','LineSeries','母线列','matrix',['surface'],'六列 Plücker 系数, 各行按 u 的幂升序排列.',
    (_,[s])=>matrix(data(s).plucker));
  add('TangentDevelopable','TangentDevelopable','切线展面','surface',['curve'],'取参数曲线的切线族.',
    (k,[g])=>surface(k.tangent(g),g.parameterMap?.realPlotRanges));
  for(const [id,command,label,kind] of [
    ['RuledGenerator','Generator','母线','surface'],['RuledMember','MemberLine','直线列的成员','matrix']
  ] as const){
    for(const affine of [true,false])add(id+(affine?'':'Pair'),command,label,'line',[kind],
      affine?'按参数 u 提取母线.':'按齐次参数 (s:t) 提取母线, u=s/t.',
      (k,[s],args)=>k.lineAt(kind==='matrix'?k.checkPlucker(rows(s)):data(s).plucker,args),affine?['u']:['s','t']);
  }
  add('RuledGeneratorPoint','Generator','过点母线','line',['surface','point'],'提取经过指定点的唯一母线.',
    (k,[s,p])=>{
      const result=selection(k,data(s),p);
      if(result.status!=='valid')return result;
      const lines=result.value.lineFamily!.members;
      requireRange(lines.length===1,lines.length?'此点有多条母线, 可用 GeneratorsThrough 查看':'没有过该点的母线');
      return {...k.value('line',lines[0].plucker),extent:'line'};
    });
  for(const [command,label,kind,desc] of [
    ['GeneratorsThrough','过点母线集','point','求经过指定点的全部孤立母线.'],
    ['IntersectingGenerators','相交母线集','line','求与指定直线有公共点的全部孤立母线.'],
    ['ParallelGenerators','平行母线集','plane','求方向平行于指定平面的全部孤立有限母线.']
  ] as const)add('Ruled'+command,command,label,'lineFamily',['surface',kind],desc,(k,[s,p])=>selection(k,data(s),p));
  add('RuledDirectrices','Directrices','准线族','lineFamily',['surface'],'求与全部母线相交的直线.',
    (k,[s])=>directrices(k,data(s)));
  add('RuledPlane','RulingPlane','母线上的切平面','plane',['surface'],'取参数 A(u)+vB(u) 处的切平面.',
    (k,[s],args)=>rulingPlane(k,data(s),args),['u','v']);
  add('RuledPlanePoint','RulingPlane','曲面点的切平面','plane',['surface','point'],'从点反求母线参数, 检查各支切平面是否一致.',
    (k,[s,p])=>tangentAtPoint(k,data(s),p));
  add('RuledPlanePair','TangentPlaneFamily','母线切平面束','matrix',['surface'],'按 u 提取母线的切平面束, 每行一个平面.',
    (k,[s],[u])=>matrix(parallelPencil(k,data(s),u)),['u']);
  add('RuledDevelopable','IsDevelopable','判断可展','scalar',['surface'],'按 Klein 切方向判定是否可展.',
    (k,[s])=>truth(torsal(k,data(s)).every(zero)));
  for(const [command,label,type] of [
    ['IsCone','锥面','cone'],['IsCylinder','柱面','cylinder'],['IsTangentDevelopable','切线展面','tangent'],
    ['IsSkewRuled','扭曲直纹面','skew'],['IsPlanarRuling','共面母线族','plane'],
  ] as const)add('Ruled'+command,command,'判断'+label,'scalar',['surface'],'判断直纹面类型是否为'+label+'.',
    (k,[s])=>truth(classify(k,data(s))===type));
  add('RuledTorsal','TorsalGenerators','可展母线','lineFamily',['surface'],'求非可展直纹面上的孤立可展母线.',
    (k,[s])=>selection(k,data(s)));
  add('RuledTorsalEquation','TorsalPolynomial','可展母线方程','matrix',['surface'],'齐次方程的系数按参数升幂排列.',
    (k,[s])=>matrix([torsal(k,data(s))]));
  add('RuledVertex','RulingVertex','公共顶点','point',['surface'],'求母线族的公共顶点, 柱面返回无穷远点.',
    (k,[s])=>vertex(k,data(s)));
  add('RuledRegression','RegressionCurve','回归曲线','curve',['surface'],'求可展直纹面的回归曲线.',
    (k,[s])=>curve(regression(k,data(s))));
  add('RuledStriction','StrictionCurve','收缩线','curve',['surface'],'用世界欧氏度量求收缩线.',
    (k,[s])=>curve(striction(k,data(s))));
  add('RuledTangentFamily','TangentPlaneFamily','展面切平面族','matrix',['surface'],'可展面的切平面系数, 各行按 u 的幂升序排列.',
    (k,[s])=>matrix(tangentFamily(k,data(s))));
  return tools;
}
