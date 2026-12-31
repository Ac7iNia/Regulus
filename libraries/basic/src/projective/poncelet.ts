import type {ConstructionResult,DisplayVector3,GeometryValue,KernelPort,LibraryImport,ObjectKind} from '@projective3d/contracts';
import {compute,output,type ExtensionTool} from '@projective3d/library';
import {metadataOnly} from '../descriptor-mode.ts';
import {PonceletError,conicPair,invalid,unsupported,zero,type M,type Pair,type V} from './poncelet-field.ts';
import {cayley,cayleyPolynomial} from './poncelet-cayley.ts';

type Flag={p:V;l:V};
function scalar(n:number):ConstructionResult{
  return {status:'valid',display:[],value:{kind:'scalar',points:[],scalar:{dimension:0,exact:String(n),approximation:n}}};
}
function integer(text:string,min:number,max:number){
  if(!/^-?\d+$/.test(text)||Number(text)<min||Number(text)>max)invalid('请输入 '+min+' 至 '+max+' 的整数');
  return Number(text);
}
function orbit(pair:Pair,kernel:KernelPort,vertex:GeometryValue,tangent?:GeometryValue,branch?:string){
  const {f,A,B,dual,restrict,inner}=pair;
  const {apply,cross,dot,sub,mul,unit,equivalent}=f;
  const p=restrict(vertex.coordinates??unsupported('需要精确起点'));
  const tangentAtP=apply(A,p);
  if(!zero(dot(p,tangentAtP)))invalid('起点不在第一条圆锥曲线上');
  let l:V;
  if(tangent){
    if(tangent.points.length!==2)unsupported('缺少切线的精确基');
    l=unit(cross(restrict(tangent.points[0]),restrict(tangent.points[1])));
  }else{
    // The chord of the contacts is the polar of the starting vertex.
    // The kernel chooses one exact root here, never again during iteration.
    const [a,b]=pair.line(apply(B,p)).points;
    const q=compute(kernel,{protocolVersion:1,op:'construct',tool:'IntersectLineConic',
      planes:[inner.plane],coefficients:inner.coefficients,lines:[[a,b]],scalars:[branch!]}) as GeometryValue;
    l=unit(apply(B,restrict(q.coordinates!)));
  }
  if(!zero(dot(l,p)))invalid('起点不在指定切线上');
  const contact=apply(dual,l);
  if(!zero(dot(l,contact)))invalid('指定直线不与第二条圆锥曲线相切');
  if(equivalent(tangentAtP,l)&&equivalent(contact,p))invalid('两曲线在起点有公共切线, 联合迭代退化');
  // On the secant spanned by x,e the other root is
  // Q(e,e) x - 2 Q(x,e) e. This also works at a double contact.
  function other(x:V,line:V,q:M){
    const j=x.findIndex(t=>!zero(t));
    const e=cross(line,[0,1,2].map(i=>i===j?'1':'0'));
    const y=apply(q,e),a=dot(e,y),b=mul('2',dot(x,y));
    return unit(x.map((t,i)=>sub(mul(a,t),mul(b,e[i]))));
  }
  function step({p,l}:Flag,reverse:boolean):Flag{
    if(reverse)l=other(l,p,dual);
    p=other(p,l,A);
    if(!reverse)l=other(l,p,dual);
    return {p,l};
  }
  const start={p,l},closed=(x:Flag)=>equivalent(x.p,p)&&equivalent(x.l,l);
  return {start,closed,step};
}

function polygon(pair:Pair,kernel:KernelPort,flags:Flag[]):ConstructionResult{
  const vertices:number[]=[],indices:number[]=[];
  const points=flags.map(({p})=>pair.point(p));
  const display=points.map(v=>output(kernel,v));
  const real=display.map(r=>r.status==='valid'?r.display?.[0]:undefined);
  for(let i=0;i<flags.length;i++){
    const a=real[i],b=real[(i+1)%flags.length];
    if(!a||!b)continue;
    const j=vertices.length/3;
    vertices.push(...a,...b);indices.push(j,j+1);
  }
  const value:GeometryValue={kind:'curve',points:points.map(v=>v.coordinates!)};
  return {status:'valid',value,display:[],sampledMap:{vertices,indices,normals:[]}};
}
function grid(pair:Pair,kernel:KernelPort,flags:Flag[],gap?:number):ConstructionResult{
  const items:GeometryValue[]=[],isolated:DisplayVector3[]=[];
  for(let i=0;i<flags.length;i++)for(let j=i+1;j<flags.length;j++){
    if(gap!==undefined&&Math.min(j-i,flags.length+i-j)!==gap)continue;
    const p=pair.f.unit(pair.f.cross(flags[i].l,flags[j].l));
    const v=pair.point(p),r=output(kernel,v);
    items.push(v);
    if(r.status==='valid'&&r.display?.[0])isolated.push(r.display[0]);
  }
  return {status:'valid',value:{kind:'list',points:[],list:{element:'point',items}},display:[],
    sampledMap:{vertices:[],indices:[],normals:[],isolated}};
}
function evaluate(command:string,values:readonly GeometryValue[],params:readonly string[],kernel:KernelPort):ConstructionResult{
  if(values.some(v=>v.approximate))unsupported('Poncelet 判定需要精确对象');
  const [a,b,vertex,tangent]=values,pair=conicPair(kernel,a,b);
  if(command==='Cayley'||command==='CayleyMatrix'||command==='CayleyPolynomial'){
    const matrix=command==='CayleyPolynomial'?cayleyPolynomial(pair,pair.generator(vertex),integer(params[0],3,8)):
      cayley(pair,integer(params[0],3,32));
    return command==='Cayley'?scalar(Number(zero(pair.f.det(matrix)))):
      {status:'valid',display:[],value:{kind:'matrix',points:[],matrix:{entries:matrix,dimension:0}}};
  }
  const args=[...params];
  const branch=tangent?undefined:String(integer(args.shift()!,1,2));
  const indexed=command==='PonceletPoint'||command==='PonceletLine';
  const n=integer(args[0],indexed?-64:command==='PonceletPolygon'||command==='PonceletGrid'?3:1,command==='PonceletGrid'?32:64);
  const {start,step,closed}=orbit(pair,kernel,vertex,tangent,branch);
  const flags:Flag[]=[];
  let flag:Flag=start,period=0;
  for(let i=0;i<Math.abs(n);i++){
    flags.push(flag);
    flag=step(flag,n<0);
    if(closed(flag)){
      period=i+1;
      break;
    }
  }
  if(indexed){
    const {p,l}=period?flags[Math.abs(n)%period]:flag;
    return output(kernel,command==='PonceletLine'?pair.line(l):pair.point(p));
  }
  if(command==='PonceletPeriod')return period?scalar(period):unsupported('给定步数内未确定周期');
  if(command==='PonceletClosed')return scalar(Number(!!period&&n%period===0));
  if(period!==n)invalid(period?'指定边数不是最小周期':'指定边数未闭合');
  for(let i=0;i<n;i++)for(let j=0;j<i;j++){
    if(pair.f.equivalent(flags[i].p,flags[j].p)||pair.f.equivalent(flags[i].l,flags[j].l))
      invalid('多边形含重复的顶点或切线');
  }
  return command==='PonceletPolygon'?polygon(pair,kernel,flags):
    grid(pair,kernel,flags,args.length>1?integer(args[1],1,Math.floor(n/2)):undefined);
}

export function ponceletTools(library:LibraryImport):ExtensionTool[]{
  const result:ExtensionTool[]=[];
  for(const a of ['curve','circle'] as const)for(const b of ['curve','circle'] as const){
    const tag=(a==='circle'?'C':'Q')+(b==='circle'?'C':'Q');
    function add(command:string,suffix:string,label:string,kind:ObjectKind,inputs:ObjectKind[],fields:string[],description:string){
      result.push({library,id:command+tag+suffix,command,group:'command',inputs,kind,label,
        description,scalars:fields.length,fields,defaults:fields.map(f=>f==='分支'||f==='步数'||f==='间隔'?'1':f==='搜索上限'?'12':'3'),
        evaluate:metadataOnly?undefined:(d,values,kernel)=>{
          const args=d.parameters.scalars??[];
          if(args.length!==fields.length)return {status:'invalid',reason:'请检查 Poncelet 构造的参数个数'};
          try{return evaluate(command,values,args,kernel);}
          catch(error){
            if(error instanceof PonceletError)return {status:error.status,reason:error.message};
            throw error;
          }
        }});
    }
    add('Cayley','','Cayley 条件','scalar',[a,b],['边数'],'先给出顶点所在曲线 A 和切线所切曲线 B. 归一化 det(B+tA) 的 Cayley 条件成立时为 1, 不表示最小周期.');
    add('CayleyMatrix','','Cayley 矩阵','matrix',[a,b],['边数'],'给出归一化 det(B+tA) 平方根展开对应的 Hankel 矩阵.');
    for(const c of ['curve','circle'] as const)
      add('CayleyPolynomial',c==='curve'?'Q':'C','Cayley 参数条件','matrix',[a,b,c],['边数'],
        '顶点在 A 上, 边与 uB+vC 相切. 给出 3 至 8 边的清分母条件, 按 v 次数递增排列. 须排除退化成员并另验周期.');
    for(const explicit of [true,false]){
      const inputs:ObjectKind[]=explicit?[a,b,'point','line']:[a,b,'point'];
      const tag=explicit?'Line':'Branch',prefix=explicit?[]:['分支'];
      const hint='依次给出顶点所在曲线, 所切曲线, 起点和'+(explicit?'起始切线.':'起始切线的分支 1 或 2.');
      for(const [command,label,kind,field,h] of [
        ['PonceletPoint','Poncelet 顶点','point','步数','步数从 0 起, 负数反向.'],
        ['PonceletLine','Poncelet 切线','line','步数','步数从 0 起, 负数反向.'],
        ['PonceletClosed','Poncelet 闭合','scalar','步数','点和切线同时返回时为 1.'],
        ['PonceletPeriod','Poncelet 周期','scalar','搜索上限','给定上限内首次同时返回的步数.'],
        ['PonceletPolygon','Poncelet 多边形','curve','边数','指定最小闭合边数.'],
        ['PonceletGrid','Poncelet 网格','list','边数','列出所有不同边对的交点.']
      ] as const)add(command,tag,label,kind,inputs,[...prefix,field],hint+h);
      add('PonceletGrid',tag+'Gap','Poncelet 等间隔网格','list',inputs,[...prefix,'边数','间隔'],hint+'列出指定循环间隔的边对交点.');
    }
  }
  return result;
}
