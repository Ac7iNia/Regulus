import type {GeometryValue as Value,KernelPort,LibraryImport,ObjectKind} from '@projective3d/contracts';
import {output,type ExtensionTool} from '@projective3d/library';
import {metadataOnly} from '../descriptor-mode.ts';
import {Invalid,Limited,entries,matrix,normalized,transpose,type Form} from './biforms-field.ts';
import {rootColumns} from './biforms-roots.ts';
import {compose} from './biforms-elimination.ts';
import {canonicalIndices,ordinal} from './deep-indices.ts';
import {InvalidRange,pack,requireRange,zero,type Family,type MapPair,type V} from './ranges-math.ts';
import {Projectivities} from './ranges-geometry.ts';

export function relation(v:Value){
  const f=entries(v);
  if(f.length<2||f[0].length<2)throw new Invalid('对应的两个次数都应为正');
  return normalized(f);
}
export function relationError(e:unknown){
  if(e instanceof InvalidRange)return {status:'invalid' as const,reason:e.reason};
  if(e instanceof Invalid||e instanceof RangeError)return {status:'invalid' as const,reason:e.message};
  return {status:'unsupported' as const,reason:e instanceof Limited?e.message:'双齐次对应超出精确计算范围'};
}
function charts(r:Projectivities,v:Value){
  requireRange(v.biformRange,'请用 Correspondence(系数矩阵, 一维对应) 指定两端载体');
  return r.read({kind:'matrix',points:[],matrix:v.biformRange});
}
export function withCharts(f:Form,pair?:MapPair):Value{
  return pair?{...matrix(f),biformRange:pack(...pair).matrix}:matrix(f);
}
export function reverse(f:Form,v:Value,k:KernelPort){
  const g=normalized(transpose(f));
  if(!v.biformRange)return matrix(g);
  const [a,b]=charts(new Projectivities(k),v);
  return withCharts(g,[b,a]);
}

// The chart routines use descending powers of s, the biform coefficient
// matrix ascending powers. Reverse whole rows, never their entries.
const coefficients=(f:Form):Family=>({kind:'point',p:[...matrix(f).matrix!.entries].reverse()});
const exactMatrix=(rows:readonly V[]):Value=>({kind:'matrix',points:[],matrix:{dimension:0,entries:rows}});
function rescale(r:Projectivities,rows:readonly V[]){
  const pivot=rows.flat().find(x=>!zero(x));
  if(!pivot)return rows;
  const c=r.inverse(pivot);
  return rows.map(row=>r.scale(c,row));
}
function substitute(r:Projectivities,f:Form,from:Family,to:Family){
  if(from.kind===to.kind&&from.p.length===to.p.length&&r.same(from.p.flat(),to.p.flat()))return f;
  const changed=r.change(coefficients(f),r.transition(from,to));
  return entries(exactMatrix(rescale(r,[...changed.p].reverse())));
}
export function endomorphism(f:Form,v:Value,k:KernelPort){
  if(!v.biformRange)return {f};
  const r=new Projectivities(k),[src,dst]=charts(r,v);
  return {f:transpose(substitute(r,transpose(f),src,dst)),pair:[src,src] as MapPair};
}
export function composeRelations(f:Form,[outer,inner]:readonly Value[],k:KernelPort){
  const g=relation(inner);
  if(!outer.biformRange&&!inner.biformRange)return matrix(compose(f,g));
  const r=new Projectivities(k),[a,b]=charts(r,inner),[c,d]=charts(r,outer);
  return withCharts(compose(substitute(r,f,b,c),g),[a,d]);
}
export function aligned(f:Form,[left,right]:readonly Value[],k:KernelPort){
  const g=relation(right);
  if(!left.biformRange&&!right.biformRange)return [f,g];
  const r=new Projectivities(k),[a,b]=charts(r,left),[c,d]=charts(r,right);
  return [f,transpose(substitute(r,transpose(substitute(r,g,a,c)),b,d))];
}

// A single-valued projectivity changes the chart at one end only.
// Transport the chart rather than expanding a resultant of degree one.
function mixed(r:Projectivities,v:readonly Value[],after:boolean){
  const [f,t]=after?v:[v[1],v[0]];
  const [a,b]=charts(r,f),[c,d]=r.read(t);
  return withCharts(relation(f),after?[r.change(c,r.transition(a,d)),b]:[a,r.change(d,r.transition(b,c))]);
}

function roots(r:Projectivities,p:V):readonly V[]{
  let row;
  try{row=entries(exactMatrix([p]))[0];}
  catch(e){
    // Algebraic inputs can leave the Gaussian rationals. Solve degrees
    // one and two in the kernel and verify every homogeneous root.
    if(!(e instanceof Limited)||p.length>3)throw e;
    const [a,b,c='0']=p;
    const result:V[]=[];
    if(zero(c)){
      if(p.length===3)result.push(['1','0']);
      result.push([r.neg(a),b]);
    }else{
      const h=r.root(r.sub(r.mul(b,b),r.mul('4',r.mul(a,c))));
      result.push([r.sub(h,b),r.mul('2',c)],[r.neg(r.add(b,h)),r.mul('2',c)]);
    }
    const poly:Family={kind:'point',p:[...p].reverse().map(z=>[z])};
    if(result.some(u=>!u.some(z=>!zero(z))||!zero(r.at(poly,u)[0])))throw new Limited('代数根未通过原纤维回代');
    return result;
  }
  return rootColumns(row,r.kernel,true).map(m=>m.matrix!.entries.flat());
}
function geometricFiber(r:Projectivities,[v,x]:readonly Value[],inverse:boolean,equation:boolean):Value{
  const [a,b]=charts(r,v),[src,dst]=inverse?[b,a]:[a,b];
  requireRange(x.kind===src.kind,'输入类型与对应载体不符');
  const uv=r.param(src,r.vector(x)),f=relation(v);
  const [p]=rescale(r,[r.at(coefficients(inverse?transpose(f):f),uv)]);
  if(equation)return exactMatrix([p.map(z=>typeof z==='string'?[z,'0']:z)]);
  requireRange(!p.every(zero),'整条载体都是纤维, 无法列出有限个元素');
  const items=roots(r,p).map(u=>r.value(dst.kind,r.at(dst,u)));
  return {kind:'list',points:[],list:{element:dst.kind,items}};
}

export function boundBiformTools(library:LibraryImport):ExtensionTool[]{
  const tools:ExtensionTool[]=[];
  function add(id:string,command:string,label:string,kind:ObjectKind,inputs:ObjectKind[],description:string,
    run:(r:Projectivities,v:readonly Value[],args:readonly string[])=>Value,pick=false){
    tools.push({library,id:'Biform'+id,command,label,kind,inputs,description,group:'command',
      ...(pick?{fields:['序号'],scalars:1,defaults:['1']}:{}),
      evaluate:metadataOnly?undefined:(d,values,kernel)=>{
        try{
          const args=d.parameters.scalars??[];
          requireRange(args.length===Number(pick),'请检查对应的参数个数');
          const value=run(new Projectivities(kernel),values,args);
          return pick?output(kernel,value):{status:'valid',display:[],value};
        }catch(e){return relationError(e);}
      }});
  }
  add('Bound','Correspondence','载体上的双齐次对应','matrix',['matrix','matrix'],
    '依次给出双齐次系数矩阵和一维对应. 两端沿用该对应的参数标架, 行列分别按原像和像的第一分量幂升序排列.',
    (r,[m,t])=>{
      requireRange(!m.biformRange,'此对应已指定两端载体');
      return withCharts(relation(m),r.read(t));
    });
  for(const after of [false,true]){
    const name=after?'AfterRange':'BeforeRange';
    add(name,'Biform'+name,'复合一维与双齐次对应','matrix',['matrix','matrix'],
      after?'先作用右侧的一维对应, 再作用左侧的双齐次对应.':'先作用右侧的双齐次对应, 再作用左侧的一维对应.',
      (r,v)=>mixed(r,v,after));
  }
  for(const [kind,suffix,label] of [['point','Point','点'],['line','Line','直线'],['plane','Plane','平面']] as const){
    for(const inverse of [false,true])for(const equation of [false,true]){
      const name=equation?(inverse?'InverseFiber':'Fiber'):(inverse?'Preimage':'Image');
      add(name+suffix,name,label+(inverse?'的原像':'的像')+(equation?'纤维方程':''),equation?'matrix':'list',['matrix',kind],
        equation?'给出绑定载体的对应和一个元素. 返回升幂齐次系数行, 零行表示整条载体.':
          '按重数保留全部像或原像, 可用 FiberPoint, FiberLine 或 FiberPlane 按序号提取.',
        (r,v)=>geometricFiber(r,v,inverse,equation));
    }
    add('Fiber'+suffix+'At','Fiber'+suffix,'提取纤维中的'+label,kind,['list'],
      '从几何像或原像列表中按序号取出一个'+label+'. 序号从 1 开始, 不表示连续分支.',
      (r,[v],args)=>{
        requireRange(v.list?.element===kind,'请给出'+label+'列表');
        const index=ordinal(canonicalIndices(r.kernel,args)[0],v.list.items.length);
        const item=v.list.items[index-1];
        requireRange(item?.kind===kind,'元素类型不匹配');
        return item;
      },true);
  }
  return tools;
}
