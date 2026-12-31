import type {LibraryImport,ObjectKind,ToolSpecification} from '@projective3d/contracts';
import {complexLiteral,guarded,implicitPreview,output,surfaceResolution,type ExtensionTool} from '@projective3d/library';
import {metadataOnly} from '../descriptor-mode.ts';
import {fixedQuadraticComplex} from '../line-geometry/quadratic.ts';
import {DynamicsError,Linear,matrix,type Mat,type V} from './dynamics-linear.ts';
import {requireThat} from './quartics-field.ts';
import {discriminant,klein,simple,nodes,spectralData} from './kummer-pencil.ts';
import {branchCurve,singularConstraints,singularEquation,singularObject} from './kummer-locus.ts';
import {configurationTools} from './kummer-config.ts';
import {webTools} from './kummer-web.ts';

const resample:NonNullable<ToolSpecification['resample']>=(d,v,kernel)=>
  implicitPreview(v,surfaceResolution(d,36),d.appearance?.bounds,kernel);

function surface(o:Linear,q:Mat,kummer:boolean):V{
  if(kummer)requireThat(simple(o,q),'判别式有重根, 请用 SingularSurface 提取实际的退化曲面');
  const equations=[singularEquation(o,q)];
  if(!kummer)return {kind:'surface',points:[],equations};
  // The transversality certificate suffices to construct the quartic.
  // Its signed eigenbasis may need a much larger extension than Q itself.
  try{
    return {kind:'surface',points:[],equations,classicSurface:'kummer',singularCandidates:nodes(o,q)};
  }catch(error){
    if(!(error instanceof Error)&&!(error&&typeof error==='object'&&'status' in error))throw error;
    if(error instanceof TypeError||error instanceof ReferenceError)throw error;
    return {kind:'surface',points:[],equations,classicSurface:'kummer'};
  }
}

export function kummerTools(library:LibraryImport):ExtensionTool[]{
  const tools:ExtensionTool[]=[];
  function add(id:string,command:string,label:string,kind:ObjectKind,input:ObjectKind|undefined,
    run:(o:Linear,q:Mat,x:V)=>V,description=label){
    const locus=kind==='surface'||kind==='curve';
    tools.push({library,id,command,label,kind,group:'command',inputs:input?['lineFamily',input]:['lineFamily'],
      description,resample:!metadataOnly&&locus?resample:undefined,
      evaluate:metadataOnly?undefined:guarded((d,[family,x],kernel)=>{
        try{
          const q=family.lineFamily?.quadratic;
          requireThat(q,'请选择二次线丛');
          const value=run(new Linear(kernel),q,x);
          if(locus){
            const result=resample(d,value,kernel);
            if(result.status==='valid'&&value.classicSurface==='kummer'&&!value.singularCandidates)
              return {...result,displayReason:'已认证 Kummer 曲面, 显式结点及双切面超出当前分裂域预算'};
            return result;
          }
          return ['list','matrix','scalar'].includes(kind)?{status:'valid',value,display:[]}:output(kernel,value);
        }catch(error){
          if(!(error instanceof Error))throw error;
          return {status:error instanceof DynamicsError?error.status:error instanceof RangeError?'invalid':'unsupported',reason:error.message};
        }
      })});
  }
  add('SingularSurface','SingularSurface','线丛奇异曲面','surface',undefined,(o,q)=>surface(o,q,false),
    '给出过点的线丛锥退化处的齐次四次方程, 保留重分量.');
  add('ComplexKummer','KummerQuartic','二次线丛的 Kummer 四次曲面','surface',undefined,(o,q)=>surface(o,q,true),
    '选择与 Klein 二次型横截的二次线丛. 显式结点及双切面需要判别式的分裂域.');
  add('ComplexDiscriminant','Discriminant','二次线丛判别式','matrix',undefined,(o,q)=>matrix([discriminant(o,q)]),
    '按 λ 升幂列出 det(Q - λK) 的七个系数. K 的反对角线为 1,-1,1,1,-1,1.');
  add('ComplexBranchCurve','BranchCurve','判别六次式的双覆盖','curve',undefined,branchCurve,
    '取 y² = det(Q - xK) 在 z=0 平面上的射影闭包. 无穷远处未做正规化.');
  for(const [command,kind,label,description] of [
    ['SingularMembers','list','线丛束奇异成员','依次给出判别式不同根对应的奇异矩阵 Q - λK.'],
    ['Eigenvalues','matrix','二次线丛的特征参数','两列依次为判别式的根与代数重数.'],
    ['SegreSymbol','matrix','线丛的 Segre 型','首列是特征值, 其余是降序排列的 Jordan 块大小, 末尾补零.'],
    ['KleinFrame','matrix','典范 Klein 标架','以六个相异特征参数的核向量为列, 同时对角化 Q 和 K.']
  ] as const)add('Complex'+command,command,label,kind,undefined,(o,q)=>spectralData(o,q,command),description);
  add('SingularLineForms','SingularLineForms','奇异直线族方程','list',undefined,singularConstraints,
    '给出在世界 Plücker 坐标中同时为零的三个二次型 K,Q,QKQ.');
  for(const [command,input,kind,label] of [
    ['IsSingularLine','line','scalar','是否为奇异直线'],
    ['SingularPoint','line','point','奇异直线的关联点'],
    ['SingularPlane','line','plane','奇异直线的关联平面'],
    ['SingularLine','point','line','过点的奇异直线'],
    ['SingularLine','plane','line','平面中的奇异直线']
  ] as const)add('Complex'+command+input,command,label,kind,input,(o,q,x)=>singularObject(o,q,x,command));
  // X wedge V is its own K-orthogonal complement. D=KQ sends
  // some nonzero vector in that star into the same star iff
  // (D-tI)^(-1) does. Thus the whole family has one singular locus.
  tools.push({library,id:'ConfocalComplex',command:'ConfocalComplex',label:'共奇异曲面二次线丛',
    kind:'lineFamily',group:'command',inputs:['lineFamily'],fields:['参数'],scalars:1,defaults:['1'],
    description:'取 K(Q - tK)⁻¹K, 与原二次线丛共奇异曲面. t 不能是判别式的根.',
    evaluate:metadataOnly?undefined:guarded((d,[c],kernel)=>{
      const q=c.lineFamily?.quadratic,o=new Linear(kernel);
      if(!q||d.parameters.scalars?.length!==1)return {status:'invalid',reason:'请选择二次线丛和一个参数'};
      const a=o.sub(q,o.scale(klein,complexLiteral(d.parameters.scalars[0])));
      if(o.rank(a)!==6)return {status:'invalid',reason:'判别式的根不能确定此线丛'};
      const literal=o.mul(klein,o.mul(o.inv(a),klein)).flat();
      return fixedQuadraticComplex({...d,parameters:{literal}},[],kernel);
    })});
  return [...tools,...configurationTools(library),...webTools(library)];
}
