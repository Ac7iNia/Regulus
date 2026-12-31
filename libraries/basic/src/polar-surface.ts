import type {ConstructionResult,Equation,GeometryValue,ObjectKind,ToolSpecification} from '@projective3d/contracts';
import {basicLibrary,implicitQuadric,locus,surfaceResolution,type ExtensionTool} from '@projective3d/library';
import {metadataOnly as ui} from './descriptor-mode.ts';
import {hessianSurface} from './hessian-surface.ts';
import {integerPolar,rationalDirection} from './polar-integers.ts';
import {singularPoints} from './singular-points.ts';
import {equation,exactSurface,FormArithmetic,localCoordinates,pair,polynomial,type Form} from './singular-polynomial.ts';
import {surfacePencil} from './surface-pencil.ts';

function indexOf(s:string,ops:FormArithmetic){
  const x=ops.real(s);
  if(!/^[1-9]\d*$/.test(x)||!Number.isSafeInteger(Number(x)))throw new RangeError('请输入正整数序号或阶数');
  return Number(x);
}

// D_P^k F = k! [t^k] F(X+tP). Enumerate only admissible exponents
// summing to k. For the last polar each source monomial contributes
// at most four terms, even if its middle polars have millions of terms.
function polarCoefficient(source:Equation,direction:string[],k:number,ops:FormArithmetic){
  let work=350000;
  const spend=(n:number)=>{if((work-=n)<0)throw new Error('极曲面展开超出预算');};
  const coefficients=new Map<number,bigint[]>();
  const choose=(n:number,j:number)=>{
    j=Math.min(j,n-j);
    let row=coefficients.get(n);
    if(!row){row=[1n];coefficients.set(n,row);}
    spend(Math.max(0,j+1-row.length));
    while(row.length<=j){
      const c=row.at(-1)!*BigInt(n+1-row.length)/BigInt(row.length);
      if(c>=1n<<13600n)throw new Error('极曲面系数超出预算');
      row.push(c);
    }
    return String(row[j]);
  };
  const cache=direction.map(x=>new Map([[0,'1'],[1,x]]));
  function power(i:number,j:number):string{
    const known=cache[i].get(j);
    if(known!==undefined)return known;
    const h=power(i,Math.floor(j/2)),square=ops.mul(h,h);
    const result=j%2?ops.mul(square,direction[i]):square;
    cache[i].set(j,result);
    return result;
  }
  const result:Form=new Map();
  for(const {powers,coefficient} of source.terms){
    const suffix=[0,0,0,0,0];
    for(let i=3;i>=0;i--)suffix[i]=suffix[i+1]+(direction[i]==='0'?0:powers[i]);
    if(suffix[0]<k)continue;
    const term=powers.slice();
    function visit(i:number,remaining:number,c:string){
      if(i===4){ops.accumulate(result,term.slice(),c);return;}
      const hi=Math.min(remaining,suffix[i]-suffix[i+1]);
      for(let j=Math.max(0,remaining-suffix[i+1]);j<=hi;j++){
        spend(1);
        term[i]=powers[i]-j;
        visit(i+1,remaining-j,j?ops.mul(c,ops.mul(choose(powers[i],j),power(i,j))):c);
      }
    }
    visit(0,k,coefficient);
  }
  if(!result.size)return result;
  let factorial=1n;
  for(let j=2;j<=k;j++){
    factorial*=BigInt(j);
    if(factorial>=1n<<13600n)throw new Error('极曲面系数超出预算');
  }
  return ops.combine(new Map(),result.values(),String(factorial));
}

// Differentiate in the chart in which F was created. The directional
// derivative contracts with P itself, never its complex conjugate.
function polar(source:Equation,p:GeometryValue,k:number,ops:FormArithmetic){
  if(k>=source.degree)throw new RangeError('极曲面阶数须小于方程次数');
  if(!p.coordinates||p.approximate)throw new Error('极曲面需要精确射影点');
  const direction=rationalDirection(p.coordinates,source.frame)??localCoordinates(ops.kernel,p.coordinates,source.frame).map(pair);
  const a=direction.map(z=>z[0]),b=direction.map(z=>z[1]);
  const exact=integerPolar(source,a,b,k);
  if(exact)return exact;
  const complex=b.some(x=>x!=='0');
  if(!complex&&k>=3)return equation(polarCoefficient(source,a,k,ops),source.degree-k,source.frame);
  let re=polynomial(source),im:Form=new Map();
  for(let step=0;step<k;step++){
    const real=ops.derivative(re,a);
    if(complex){
      ops.combine(real,ops.derivative(im,b).values(),'-1');
      im=ops.combine(ops.derivative(im,a),ops.derivative(re,b).values());
    }
    re=real;
  }
  // Equation stores real coefficients. A complex representative is still
  // allowed whenever one common phase makes the entire form real.
  if(im.size){
    const first=im.values().next().value!;
    const r=re.get(first.powers.join())?.coefficient??'0';
    const test=ops.combine(new Map(),re.values(),first.coefficient);
    ops.combine(test,im.values(),ops.mul('-1',r));
    if(test.size)throw new Error('当前隐式曲面不支持非实极方程');
    re=im;
  }
  return equation(re,source.degree-k,source.frame);
}

type Operation='PolarSurface'|'HessianSurface'|'SurfacePencil'|'SingularPoints'|'SingularPoint';
function evaluator(command:Operation,n:number):ToolSpecification['evaluate']{
  return (d,inputs,kernel):ConstructionResult=>{
    const parameters=d.parameters.scalars??[];
    if(parameters.length!==n)return {status:'invalid',reason:'参数数量不匹配'};
    const ops=new FormArithmetic(kernel);
    try{
      if(command==='SingularPoint')return singularPoints(inputs[0],kernel,indexOf(parameters[0],ops));
      if(command==='SingularPoints')return singularPoints(inputs[0],kernel,undefined,n?indexOf(parameters[0],ops):undefined);
      const f=exactSurface(inputs[0]);
      const result=command==='PolarSurface'?polar(f,inputs[1],indexOf(parameters[0],ops),ops):
        command==='HessianSurface'?hessianSurface(f,ops,n?indexOf(parameters[0],ops):undefined):surfacePencil(f,exactSurface(inputs[1]),parameters,ops);
      if(!result.terms.length)return {status:'invalid',reason:'方程恒零, 不能确定曲面'};
      if(result.degree===2)return implicitQuadric(result,kernel);
      return locus('surface',[result],surfaceResolution(d,36),d.appearance?.bounds,kernel);
    }catch(error){
      if(error&&typeof error==='object'&&'status' in error)throw error;
      return {status:error instanceof RangeError?'invalid':'unsupported',reason:error instanceof Error?error.message:String(error)};
    }
  };
}

export function surfaceTools(metadataOnly:boolean):ExtensionTool[]{
  const tools:ExtensionTool[]=[];
  function add(command:Operation,id:string,label:string,description:string,kind:ObjectKind,inputs:ObjectKind[],fields?:string[]){
    const scalars=fields?.length;
    tools.push({library:basicLibrary,group:'command',command,id,label,description,kind,inputs,
      ...(fields&&{fields,scalars,defaults:fields.map(()=>'1')}),
      evaluate:ui||metadataOnly?undefined:evaluator(command,scalars??0)});
  }
  const carriers=['surface','quadric','sphere'] as const;
  const suffix=(name:string)=>name[0].toUpperCase()+name.slice(1);
  for(const input of [...carriers,'curve'] as const){
    const tag=input==='surface'?'':suffix(input);
    add('SingularPoints','SingularPoints'+tag,'孤立奇点','提取隐式曲面, 平面曲线或空间完全交曲线的孤立奇点列表.','list',[input]);
    add('SingularPoint','SingularPoint'+tag,'按序号提取奇点','从 1 开始选取孤立奇点.','point',[input],['序号']);
    if(input==='curve')continue;
    add('PolarSurface','PolarSurface'+tag,'极曲面','选择曲面与极点. 阶数须小于曲面次数.','surface',[input,'point'],['阶数']);
  }
  add('SingularPoints','SingularPointsCurveBudget','曲线孤立奇点','指定重切向分支展开的最高重数, 为 1 至 96.','list',['curve'],['分支展开最高重数']);
  add('HessianSurface','HessianSurface','Hessian 曲面','选择至少三次的隐式曲面.','surface',['surface']);
  add('HessianSurface','HessianSurfaceBudget','高次 Hessian 曲面','指定行列式的最高结果次数.','surface',['surface'],['最高结果次数']);
  for(const a of carriers)for(const b of carriers){
    const id='SurfacePencil'+(a==='surface'&&b==='surface'?'':suffix(a)+suffix(b));
    add('SurfacePencil',id,'曲面束','同次方程的线性组合 F + t G.','surface',[a,b],['t']);
    add('SurfacePencil',id+'Ratio','曲面束成员','使用齐次比 u:v 构造 u F + v G.','surface',[a,b],['u','v']);
  }
  return tools;
}
export const surfaceScalarIds=surfaceTools(true).filter(t=>t.scalars).map(t=>t.id);
