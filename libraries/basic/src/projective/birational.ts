import type {LibraryImport,ObjectKind} from '@projective3d/contracts';
import {complexLiteral,output,withRingBudget,type ExtensionTool} from '@projective3d/library';
import {metadataOnly} from '../descriptor-mode.ts';
import {DynamicsError,Linear,fail,scalar,type Row,type V} from './dynamics-linear.ts';
import {InvalidRange} from './ranges-math.ts';
import {reduce,sparse} from './birational-forms.ts';
import {compose,degree,image,isInvolution,multiDegree,pair,preimage,raw,rawDegree,reverse,steps} from './birational-map.ts';
import {blowup,contraction,directional,locus,member} from './birational-loci.ts';

export function birationalTools(library:LibraryImport):ExtensionTool[]{
  const tools:ExtensionTool[]=[];
  function add(command:string,suffix:string,label:string,kind:ObjectKind,inputs:ObjectKind[],
    run:(o:Linear,v:readonly V[],s:Row)=>V,fields:string[]=[],description=label){
    const id=(command==='CremonaPair'?'BirationalPair':command.startsWith('Birational')?command:'Birational'+command)+suffix;
    tools.push({library,id,command,label,kind,inputs,description,group:'command',
      ...fields.length&&{fields,scalars:fields.length},
      evaluate:metadataOnly?undefined:(d,values,kernel)=>{
        const args=d.parameters.scalars??[];
        if(args.length!==fields.length)return {status:'invalid',reason:'参数数量不符'};
        try{
          const o=new Linear(kernel),s=args.length?o.canonical([args.map(complexLiteral)])[0]:[];
          const value=withRingBudget(()=>run(o,values,s));
          return ['matrix','list','scalar'].includes(value.kind)?{status:'valid',value,display:[]}:output(kernel,value);
        }catch(e){
          if(e instanceof DynamicsError)return {status:e.status,reason:e.message};
          if(e instanceof InvalidRange)return {status:'invalid',reason:e.reason};
          if(e instanceof Error)return {status:'unsupported',reason:e.message};
          throw e;
        }
      }});
  }
  for(const kind of ['triangle','tetrahedron'] as const){
    const args:ObjectKind[]=[kind,'matrix','matrix'];
    add('CremonaPair',kind,'由正逆坐标组构造双有理映射','matrix',args,(o,v)=>{
      const data=pair(o,v,false);
      if(typeof data==='boolean')fail('需要一对互逆的坐标组');
      return compose(o,[data]);
    },[],'选择标架和两个同次系数矩阵. 每个坐标一行, 各列按单项式降字典序排列. 稀疏格式每行列幂次再列坐标系数, 3 x 6 固定为稠密格式.');
    add('IsBirational',kind,'双向验证给定有理逆','scalar',args,(o,v)=>scalar(pair(o,v,true)===true));
  }
  for(const inverse of [false,true])add(inverse?'BirationalPreimage':'BirationalImage','Point',
    inverse?'逆双有理映射的点像':'双有理映射的点像','point',['matrix','point'],(o,[c,p])=>{
      const chain=steps(o,c);
      return inverse?preimage(o,chain,p,false):image(o,chain,p);
    },[],inverse?'以逆坐标组求候选并在原定义域回代. 无法确定唯一原像时给出诊断.':'逐步保留原始基集. 输入或中间点落在基集时未定义.');
  const maps=['matrix','isoconjugation','projectiveMap'] as const;
  for(const left of maps)for(const right of maps)if(left!=='projectiveMap'||right!=='projectiveMap')
    add('BirationalCompose',left+right,'复合双有理变换','matrix',[left,right],
      (o,[f,g])=>compose(o,[...steps(o,g),...steps(o,f)]),[],'先作用右侧, 再作用左侧. 显示约去公共因子的齐次系数, 点像保留原始定义域.');
  for(const m of ['matrix','isoconjugation'] as const){
    add('HasPreimage',m,'实际原像存在性','scalar',[m,'point'],(o,[c,p])=>preimage(o,steps(o,c),p,true),[],
      '在复射影原定义域检查给定点是否可达, 允许原像非唯一.');
    add('BirationalInverse',m,'逆双有理变换','matrix',[m],(o,[c])=>compose(o,reverse(o,steps(o,c))));
    add('IsBirational',m,'是否为已认证的双有理变换','scalar',[m],(o,[c])=>scalar(!!steps(o,c).length));
    add('IsInvolution',m,'是否为非恒等双有理对合','scalar',[m],(o,[c])=>scalar(isInvolution(o,steps(o,c))));
    add('Degree',m,'双有理次数','scalar',[m],(o,[c])=>scalar(degree(o,steps(o,c))));
    add('RawDegree',m,'原始复合次数','scalar',[m],(o,[c])=>scalar(rawDegree(steps(o,c))));
    add('Multidegree',m,'双有理多重次数','matrix',[m],(o,[c])=>multiDegree(o,steps(o,c)));
    add('CancellationFactor',m,'复合公共因子','matrix',[m],(o,[c])=>{
      const {r,forms}=raw(o,steps(o,c));
      return sparse([reduce(r,forms).factor]);
    },[],'每行依次为标架坐标的幂次和系数. 原始定义域保持不变.');
    add('BaseLocus',m,'基集','list',[m],(o,[c])=>locus(o,steps(o,c),true),[],
      '标准及加权变换列出三个基点或六条基线的列基. 复合与一般坐标组返回原始基集方程的幂次和系数.');
    add('ExceptionalLocus',m,'例外集','list',[m],(o,[c])=>locus(o,steps(o,c),false),[],
      '标准及加权变换按对顶点给出例外子空间列基. 复合与一般坐标组返回约化后的 Jacobian 行列式.');
    for(const [op,label,out] of [['BasePoint','基点','point'],['ExceptionalLine','例外直线','line'],
      ['BaseLine','基线','line'],['ExceptionalPlane','例外平面','plane']] as const){
      if(m==='isoconjugation'&&(op==='BasePoint'||op==='ExceptionalLine'))continue;
      add(op,m,label,out,[m],(o,[c],[i])=>member(o,steps(o,c),op,i),['序号'],
        '标架顺序从 1 起. 六条基线按 12, 13, 14, 23, 24, 34 排列, 例外分量按对顶点排列.');
    }
    for(const input of ['line','plane'] as const)add('ContractedImage',m+input,'收缩像','point',[m,input],
      (o,[c,x])=>contraction(o,steps(o,c),x),[],'在原始定义域内验证整条直线或整个平面是否收缩为一点.');
    add('Blowup',m+'Direction','沿直线趋近基点的极限像','point',[m,'point','line'],
      (o,[c,p,l])=>directional(o,steps(o,c),p,l),[],'选取基点和经过该点的方向直线. 完全落入基集的直线不指定像.');
    for(const [op,label] of [['TotalTransform','局部全变换'],['BlowupTransform','局部严格变换'],['BlowupOrder','基点重数']] as const)
      add(op,m,label,op==='BlowupOrder'?'scalar':'matrix',[m,'point'],(o,[c,p],s)=>blowup(o,steps(o,c),p,op,s),
        op==='BlowupOrder'?[]:['局部片'],'局部片的坐标组以每行的 r,u 或 r,u,v 幂次和各坐标系数表示. 严格变换除去共同的例外因子.');
    for(const op of ['Blowup','Blowdown'])for(const planar of m==='matrix'?[true,false]:[false])
      add(op,m+(planar?'Plane':'Space'),op==='Blowup'?'局部爆破像':'吹下点','point',[m,'point'],
        (o,[c,p],s)=>blowup(o,steps(o,c),p,op,s),['局部片','r','u',...planar?[]:['v']],
        '标架坐标首个非零分量归一到 1. 剩余坐标按顺序编号, 选定轴增加 r, 其他轴依次增加 r*u 和 r*v.');
  }
  return tools;
}
