import type {GeometryValue as Value,KernelPort,LibraryImport,ObjectKind} from '@projective3d/contracts';
import {implicitPreview,surfaceResolution,type ExtensionTool} from '@projective3d/library';
import {metadataOnly} from '../descriptor-mode.ts';
import {Invalid,Limited,diagonal,entries,factors,fiber,isZero,matrix,mul,neg,normalized,
  parameter,scalar,sub,sum,transpose,type Form,type Pair,type Poly} from './biforms-field.ts';
import {base,branch} from './biforms-elimination.ts';
import {aligned,boundBiformTools,composeRelations,endomorphism,relation,relationError,reverse,withCharts} from './bound-biform.ts';
import {indices} from './deep-indices.ts';
import {chart,common,critical,local,nonconstant,powers,splitRepeated,symmetric} from './deep-biforms.ts';
import {rootColumns} from './biforms-roots.ts';

const list=(items:Value[]):Value=>({kind:'list',points:[],list:{element:'matrix',items}});
const number=(n:number):Value=>({kind:'scalar',points:[],scalar:{dimension:0,exact:String(n),approximation:n}});
const row=(p:Poly)=>matrix(normalized([p],'整个参数直线都是纤维'));
const layers=(p:Poly)=>list(factors(p).map(row));
function point(v:Value){
  const p=entries(v).flat();
  if(p.length!==2)throw new Invalid('请用两个分量的行或列矩阵表示齐次参数');
  return parameter(p);
}
function multiplicity(p:Poly,[s,t]:Pair){
  if(p.every(isZero))throw new Invalid('整条直线都是纤维, 不存在有限重数');
  let count=0;
  while(p.length>1){
    if(isZero(t)){
      if(!isZero(p.at(-1)!))break;
      p=p.slice(0,-1);
    }else{
      const q=p.slice(1);
      for(let j=q.length-2;j>=0;j--)q[j]=sum(q[j],mul(q[j+1],s));
      if(!isZero(sum(p[0],mul(q[0],s))))break;
      p=q;
    }
    count++;
  }
  return count;
}
// Divide a homogeneous quadratic by t*u-s*v using a nonzero pivot.
// This works at infinity and on ramified fibres without root sorting.
function other(p:Poly,x:Pair):Pair{
  if(!multiplicity(p,x))throw new Invalid('参数对不在对应上');
  const [a,b,c]=p,[s,t]=x;
  const result=isZero(t)?parameter([neg(a),b]):parameter([neg(sum(b,mul(s,c))),c]);
  if(!multiplicity(p,result))throw new Limited('另一根未通过原式校验');
  return result;
}
function iterate(f:Form,v:Value,op:string,n:number){
  const m=entries(v);
  if(f.length!==3||f[0].length!==3||m.length!==2||m[0].length!==2)
    throw new Invalid('需要 (2,2) 对应与以两列表示参数对的二阶矩阵');
  if(!Number.isSafeInteger(n)||n<1||n>(op==='Involution'?2:64))
    throw new Invalid(op==='Involution'?'请选择第 1 或第 2 个对合':'迭代步数应为 1 至 64 的整数');
  const [a,b]=transpose(m).map(parameter),inverse=transpose(f);
  let x=a,y=b;
  const current=()=>matrix(transpose([x,y]));
  const step=(j:number)=>{
    if(j===1)y=other(fiber(f,x),y);
    else x=other(fiber(inverse,y),x);
  };
  if(op==='Involution'){step(n);return current();}
  if(op==='Orbit'){
    const items=[current()];
    for(let j=0;j<n;j++){step(j%2+1);items.push(current());}
    return list(items);
  }
  const same=(u:Pair,v:Pair)=>isZero(sub(mul(u[0],v[1]),mul(u[1],v[0])));
  for(let j=1;j<=n;j++){
    step(1);step(2);
    if(same(x,a)&&same(y,b))return number(j);
  }
  throw new Limited('在给定次数内未验证周期');
}

type Run=(f:Form,inputs:readonly Value[],index:number,kernel:KernelPort)=>Value;
export function biformTools(library:LibraryImport):ExtensionTool[]{
  const tools:ExtensionTool[]=[];
  function add(command:string,label:string,kind:ObjectKind,count:number,description:string,run:Run,field?:string){
    tools.push({library,id:'Biform'+command,command,label,kind,description,group:'command',
      inputs:Array<ObjectKind>(count).fill('matrix'),
      ...(field?{fields:[field],scalars:1,defaults:['1']}:{}),
      evaluate:metadataOnly?undefined:(d,values,kernel)=>{
        try{
          const args=d.parameters.scalars??[];
          if(args.length!==Number(!!field))throw new Invalid('请检查对应的参数个数');
          const result=run(relation(values[0]),values,indices(kernel,args)[0],kernel);
          return kind==='curve'?implicitPreview(result,surfaceResolution(d,36),d.appearance?.bounds,kernel):
            {status:'valid',display:[],value:result};
        }catch(error){return relationError(error);}
      }});
  }
  add('Correspondence','双齐次对应','matrix',1,
    '无量纲系数矩阵行列从 1 起. 第 i+1 行第 j+1 列乘 s^i t^(m-i) u^j v^(n-j), 参数为 (s:t) 和 (u:v).',
    (f,[v])=>v.biformRange?{...matrix(f),biformRange:v.biformRange}:matrix(f));
  add('Bidegree','对应的双次数','matrix',1,'依次给出原像与像参数的齐次次数.',f=>matrix([[scalar(f.length-1),scalar(f[0].length-1)]]));
  add('ReverseCorrespondence','逆对应','matrix',1,'交换两组齐次参数与载体.',(f,[v],_,k)=>reverse(f,v,k));
  for(const inverse of [false,true]){
    const p=(f:Form,v:readonly Value[])=>fiber(inverse?transpose(f):f,point(v[1]));
    const qualifier=inverse?'逆':'正';
    add(inverse?'InverseFiber':'Fiber',qualifier+'向纤维','matrix',2,'给出对应与二分量齐次参数. 系数行按第一分量的幂升序排列, 末尾零保留无穷根.',(f,v)=>row(p(f,v)));
    add(inverse?'Preimage':'Image',inverse?'对应的原像':'对应的像','list',2,'给出对应与二分量齐次参数, 返回按重数重复的齐次参数列.',(f,v,_,k)=>list(rootColumns(p(f,v),k)));
    add(inverse?'InverseFiberRoots':'FiberRoots',qualifier+'向纤维的代数根','list',2,'按重数提取全部齐次参数列, 高次有理系数因子使用实根隔离和共轭根分离, 逐根回代.',(f,v,_,k)=>list(rootColumns(p(f,v),k,true)));
    add(inverse?'InverseFiberFactors':'FiberFactors',qualifier+'向纤维分解','list',2,'按重数列出齐次因子的系数行, 超出有理复数域的根保留在无重因子中.',(f,v)=>layers(p(f,v)));
  }
  add('Multiplicity','纤维重数','scalar',3,'给出对应, 原像和像的齐次参数. 像不在纤维上时返回零.',(f,v)=>number(multiplicity(fiber(f,point(v[1])),point(v[2]))));
  add('BasePoints','整纤维参数','list',1,'列出使像纤维成为整条直线的原像参数.',(f,_v,_,k)=>list(rootColumns(base(f),k)));
  add('Discriminant','纤维判别式','matrix',1,'移除整纤维分量, 求两个齐次偏导数的结式, 系数升序.',f=>row(branch(f)));
  add('BranchPoints','重纤维参数','list',1,'列出有重根的纤维参数, 按判别式重数重复. 奇异对应包含分支相交的值.',(f,_v,_,k)=>list(rootColumns(branch(f),k)));
  add('BranchFactors','分歧因子','list',1,'按重数列出纤维判别式的齐次因子.',f=>layers(branch(f)));
  add('FixedPolynomial','不动点方程','matrix',1,'统一两端参数后代入对角线, 返回升幂系数行.',(f,[v],_,k)=>row(diagonal(endomorphism(f,v,k).f)));
  add('FixedPoints','对应的不动点','list',1,'返回不动点的齐次参数列, 保留对角线交点重数.',(f,[v],_,k)=>list(rootColumns(diagonal(endomorphism(f,v,k).f),k)));
  add('FixedFactors','不动点因子','list',1,'按重数列出不动点方程的齐次因子.',(f,[v],_,k)=>layers(diagonal(endomorphism(f,v,k).f)));
  add('Compose','复合对应','matrix',2,'先作用右侧对应, 再作用左侧对应. 用齐次结式消去中间参数, 保留路径重数.',(f,v,_,k)=>composeRelations(f,v,k));
  add('Decompose','对应分解','list',1,'分离整纤维, 重分量和射影对应分量, 继续分解单侧至多二次的对应, 逐项核对原式乘积.',f=>list(splitRepeated(f).map(matrix)));
  add('CommonComponent','公共分量','matrix',2,'求两个对应的最大公因式, 保留整纤维及无穷因子.',(f,v,_,k)=>{
    const [a,b]=aligned(f,v,k),d=common(a,b);
    if(!nonconstant(d))throw new Invalid('两个对应没有公共分量');
    return matrix(d);
  });
  add('HasCommonComponent','是否有公共分量','scalar',2,'核对两个双齐次方程能否提出公共分量.',(f,v,_,k)=>{
    const [a,b]=aligned(f,v,k);
    return number(+nonconstant(common(a,b)));
  });
  add('IsSymmetricCorrespondence','是否为对称对应','scalar',1,'检查交换两端参数后原式是否只差非零比例.',(f,[v],_,k)=>number(+symmetric(endomorphism(f,v,k).f)));
  add('IsSingularPair','对应上的奇点判定','scalar',3,'给出对应和两个齐次参数, 同时检查正向与反向的一阶导数.',
    (f,v,_,k)=>number(+local(f,v[1],v[2],k).singular));
  add('RamificationIndex','分歧指数','scalar',3,'计算对应光滑点处第一投影的分歧指数, 不把奇点的分支相交当作分歧.',(f,v,_,k)=>{
    const p=local(f,v[1],v[2],k);
    if(p.singular||!Number.isFinite(p.index))throw new Invalid('奇点或整纤维不能直接读取分歧指数');
    return number(p.index);
  });
  add('SingularPairs','对应的奇点','list',1,'在无整纤维的约化对应上求全部奇点, 两列分别为原像和像参数.',
    (f,_,__,k)=>list(critical(f,k,true)));
  add('RamificationPairs','对应的分歧点','list',1,'在无整纤维的约化对应上求第一投影的光滑分歧点, 与奇点分列.',
    (f,_,__,k)=>list(critical(f,k,false)));
  add('IteratedCorrespondence','多值对应迭代','matrix',1,'用结式复合指定次数, 保留每条路径的贡献.',(f,[v],n,k)=>{
    if(n===1&&v.biformRange)return v;
    const self=endomorphism(f,v,k);
    return withCharts(powers(self.f,n),self.pair);
  },'轮数');
  add('PeriodicPolynomial','周期条件方程','matrix',1,'求 n 轮后存在返回路径的齐次方程, 包含更短周期及路径重数.',
    (f,[v],n,k)=>row(diagonal(powers(endomorphism(f,v,k).f,n))),'轮数');
  add('PeriodicParameters','返回参数','list',1,'列出经指定次数后存在返回路径的齐次参数, 按重数保留.',
    (f,[v],n,k)=>list(rootColumns(diagonal(powers(endomorphism(f,v,k).f,n)),k,true)),'轮数');
  add('CorrespondenceOrbit','多值对应第 n 轮的像','list',2,'给定对应, 起始齐次参数和轮数, 求所有终点, 保留重复路径.',
    (f,v,n,k)=>list(rootColumns(fiber(powers(n===1?f:endomorphism(f,v[0],k).f,n),point(v[1])),k,true)),'轮数');
  add('CorrespondenceCurve','对应的实参数图','curve',1,'在世界 xy 平面绘制关系曲线. 图 1 用原参数, 2 倒置横坐标, 3 倒置纵坐标, 4 同时倒置.',
    (f,_,i)=>chart(f,i),'图号');
  for(const [command,label,kind,hint,field] of [
    ['Involution','纤维对合','matrix','第 1 个对合保持第一列, 第 2 个保持第二列.','序号'],
    ['Orbit','双对合轨道','list','从第 1 个对合开始交替, 记录初值和每一步.','步数'],
    ['Period','双对合周期','scalar','依次作用第 1 和第 2 个对合为一轮, 返回首次复原的轮数.','轮数上限'],
  ] as const)add(command,label,kind,2,'给出 (2,2) 对应与两列齐次参数. '+hint,(f,v,i)=>iterate(f,v[1],command,i),field);
  return tools.concat(boundBiformTools(library));
}
