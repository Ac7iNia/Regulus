import {checkDomain} from './plane-action.ts';
import type {LibraryImport,ObjectKind} from '@projective3d/contracts';
import {guarded,output,type ExtensionTool} from '@projective3d/library';
import {metadataOnly} from '../descriptor-mode.ts';
import {Linear,DynamicsError,fail,scalar,tr,unit,world,type V,type Mat} from './dynamics-linear.ts';
import {coordinates,normalize} from './dynamics-action.ts';
import {pencil,type Pencil} from './quartics-pencil.ts';
import {principal,rulingImage} from './quartics-geometry.ts';
import {indices} from './deep-indices.ts';
import {commonFixed,factor,group,matrices} from './deep-factors.ts';
import {period} from './deep-locus.ts';
import {cremonaAction,cremonaGroup} from './deep-nonlinear.ts';
import {rulingPolynomial,secantMember,contacts,center} from './deep-ruling.ts';

function signs(p:Pencil){
  return [unit(),...Array.from({length:7},(_,i)=>world(p.sign(i)))];
}
function chordOrbit(o:Linear,p:Pencil,index:number){
  const line=principal(p,index).chord,source=coordinates(o,line);
  const images:Mat[]=[];
  for(const h of signs(p)){
    const g=normalize(o,o.mul(o.mul(h,source),tr(h)));
    if(!images.some(m=>o.proportional(g,m)))images.push(g);
  }
  return matrices(images);
}
function rulingAction(o:Linear,[k,a,b,x]:readonly V[],[i,j,n]:number[],command:string):V{
  const p=pencil(o.kernel,k),items=[x];
  let current=x;
  for(let step=1;step<=n;step++){
    current=rulingImage(p,b,rulingImage(p,a,current,i-1),j-1);
    if(command==='RulingPeriod'&&o.proportional([x.coordinates!],[current.coordinates!]))return scalar(step);
    items.push(current);
  }
  if(command==='RulingPeriod')fail('在给定轮数内未能认证最小周期','unsupported');
  if(command==='RulingImage')return current;
  return {kind:'list',points:[],list:{element:'point',items}};
}

type Field=readonly [string,number];
export function deepTools(library:LibraryImport):ExtensionTool[]{
  const tools:ExtensionTool[]=[],map='projectiveMap';
  function add(command:string,suffix:string,label:string,kind:ObjectKind,inputs:ObjectKind[],
    fields:Field[],description:string,run:(o:Linear,v:readonly V[],args:number[])=>V){
    tools.push({library,id:'Deep'+command+suffix,command,label,description,kind,inputs,group:'command',
      fields:fields.map(a=>a[0]),scalars:fields.length,defaults:fields.map(()=>'1'),
      evaluate:metadataOnly?undefined:guarded((d,v,kernel)=>{
        try{
          const raw=d.parameters.scalars??[];
          if(raw.length!==fields.length)fail('参数数量不匹配');
          const args=indices(kernel,raw).map((n,i)=>{
            const [name,max]=fields[i];
            if(!Number.isSafeInteger(n)||n<1||n>max)fail(name+'应为 1 至 '+max+' 的整数');
            return n;
          });
          const o=new Linear(kernel);
          checkDomain(o,v,command);
          const value=run(o,v,args);
          return kind==='point'||kind==='quadric'?output(kernel,value):{status:'valid',value,display:[]};
        }catch(e){
          if(e instanceof DynamicsError)return {status:e.status,reason:e.message};
          if(e instanceof RangeError)return {status:'invalid',reason:e.message};
          if(e instanceof Error)return {status:'unsupported',reason:e.message};
          throw e;
        }
      })});
  }
  for(const prescribed of [false,true]){
    const inputs:ObjectKind[]=prescribed?[map,map]:[map],suffix=prescribed?'Given':'';
    const description='求 H = A B 的一组非恒等对合, 先作用 B. '+(prescribed?'第二个输入指定右因子 B.':'按特征链与倒数特征值配对.');
    add('InvolutionFactors',suffix,'对合分解','list',inputs,[],description+' 返回世界矩阵 A 和 B.',
      (o,[h,b])=>matrices(factor(o,h,b)));
    add('FactorInvolution',suffix,'提取对合因子',map,inputs,[['序号',2]],description+' 序号 1 为 A, 2 为 B.',
      (o,[h,b],[i])=>o.map(factor(o,h,b)[i-1]));
  }
  for(const [command,kind,label] of [['CommonFixedPoints','point','公共不动点'],['CommonFixedPlanes','plane','公共不变平面'],
    ['CommonFixedLineSpaces','line','公共不变直线的特征空间']] as const)
    add(command,'',label,'list',[map,map],[],'按列给出每个公共特征空间的一组基.'+
      (kind==='line'?' 多列时仍须满足 Klein 二次关系.':''),(o,[h,g])=>commonFixed(o,h,g,kind));
  for(const n of [1,2,3,4])for(const bounded of [false,true]){
    const inputs:ObjectKind[]=Array(n).fill(map),suffix=n+(bounded?'Limited':'');
    const fields:Field[]=bounded?[['项数上限',256]]:[];
    add('GroupElements',suffix,'射影群元素','list',inputs,fields,'从恒等起列出闭合群的全部世界矩阵, 最多 256 项.',
      (o,v,[limit=256])=>matrices(group(o,v,limit)));
    if(bounded||n>2)add('GroupOrder',suffix,'生成群的阶','scalar',inputs,fields,'闭合后返回精确的群阶, 最多计算 256 项.',
      (o,v,[limit=256])=>scalar(group(o,v,limit).length));
  }
  for(const target of ['circle','curve','surface'] as const){
    const label='以隐式定义理想或参数图像的射影闭包为准, 不使用绘制区间.';
    add('IsInvariant',target,'是否保持曲线或曲面','scalar',[map,target],[],label,(o,[h,x])=>period(o,h,x,1,true));
    for(const bounded of [false,true])add('Period',target+(bounded?'Bounded':''),'曲线或曲面的最小周期','scalar',
      [map,target],bounded?[['轮数上限',128]]:[],label+' 默认 64 轮, 最多 128 轮.',(o,[h,x],[n=64])=>period(o,h,x,n));
  }
  for(const k of ['matrix','isoconjugation'] as const){
    const label='依次应用两个标准或加权 Cremona 对合为一轮, 逐步检查基集.';
    add('CremonaOrbit',k,'双 Cremona 对合轨道','list',[k,k,'point'],[['轮数',64]],label,
      (o,v,[n])=>cremonaAction(o,v,n,false));
    add('CremonaPeriod',k,'双 Cremona 对合周期','scalar',[k,k,'point'],[['轮数上限',64]],label,
      (o,v,[n])=>cremonaAction(o,v,n,true));
    add('CremonaGroupOrder',k,'双 Cremona 对合群阶','scalar',[k,k],[['轮数上限',128]],
      '同一有序标架下, 由同构开集上权重之比的射影阶求两对合生成群的阶.',(o,v,[n])=>cremonaGroup(o,v,n));
  }
  add('SignGroup','','椭圆四次曲线的变号群','list',['curve'],[],'依次列出恒等和七个变号对合的世界矩阵.',
    (o,[k])=>matrices(signs(pencil(o.kernel,k))));
  add('PrincipalOrbit','','主弦在变号群下的轨道','list',['curve'],[['主弦序号',24]],'按变号群顺序列出不同主弦的世界反对称矩阵.',
    (o,[k],[i])=>chordOrbit(o,pencil(o.kernel,k),i-1));
  add('RulingPolynomial','','母线对合闭合参数条件','matrix',['curve','quadric','quadric'],[['轮数',5]],
    '选椭圆四次曲线, 束中秩三锥面 F 与独立成员 G. 对 G+tF 按 t 升幂给出 2 至 5 轮的闭合条件, 含更短周期.',
    (o,[k,f,g],[n])=>rulingPolynomial(pencil(o.kernel,k),f,g,n));
  add('RulingCenter','','母线对合中心','point',['curve','quadric'],[],'只对属于曲面束的秩三锥面取中心.',
    (o,[k,q])=>center(pencil(o.kernel,k),q));
  add('RulingFixedPoints','','母线对合不动点组','list',['curve','quadric'],[['母线族',2]],'按母线族取四个不动点, 锥面只有第一族.',
    (o,[k,q],[i])=>contacts(pencil(o.kernel,k),q,i-1));
  for(const family of [true,false])add(family?'RulingFamily':'RulingMember','',family?'割线所属的母线族':'过割线的曲面束成员',
    family?'scalar':'quadric',['curve','point','point'],[],'取椭圆四次曲线上两个不同点, 由其连线反求曲面束成员或其母线族序号.',
    (o,[k,x,y])=>secantMember(pencil(o.kernel,k),x,y,family));
  for(const [command,label,kind] of [['RulingImage','复合母线对合的像','point'],['RulingOrbit','母线对合轨道','list'],
    ['RulingPeriod','母线对合最小周期','scalar']] as const)
    add(command,'',label,kind,['curve','quadric','quadric','point'],[['第一母线族',2],['第二母线族',2],['轮数',64]],
      '给定椭圆四次曲线, 两个束成员及起点, 顺次应用两个母线对合为一轮. 锥面只用第一族.',
      (o,v,args)=>rulingAction(o,v,args,command));
  return tools;
}
