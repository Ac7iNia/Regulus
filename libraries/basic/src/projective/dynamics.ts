import {conjugateMatrix} from './semilinear.ts';
import {checkDomain,curveAction,endomorphism,planeAction,planeSpace} from './plane-action.ts';
import {metadataOnly} from '../descriptor-mode.ts';
import type {ConstructionDefinition,ConstructionResult,LibraryImport,ObjectKind} from '@projective3d/contracts';
import {complexLiteral,imageEvaluator,output,type ExtensionTool} from '@projective3d/library';
import {DynamicsError,Linear,fail,matrix,scalar,unit,world,type V,type Z} from './dynamics-linear.ts';
import {biaxial,central,fromPair,involutionAxis,recognize,recover,recoverPlane,restrict} from './dynamics-central.ts';
import {eigenFrame,eigenvalues,fixedSpaces} from './dynamics-frame.ts';
import {fixed,invariant,invariantSpace,iterate,orbit,order,power} from './dynamics-action.ts';
import {locusOrbit} from './dynamics-locus.ts';

function integer(z:Z){
  const [x,y]=typeof z==='string'?[z,'0']:z;
  if(y!=='0'||!/^-?\d+$/.test(x))fail('需要整数参数');
  if(!Number.isSafeInteger(Number(x)))fail('整数参数超出当前计算范围','unsupported');
  return Number(x);
}

export function dynamicsTools(library:LibraryImport):ExtensionTool[]{
  const tools:ExtensionTool[]=[],map='projectiveMap';
  function add(command:string,suffix:string,kind:ObjectKind,inputs:ObjectKind[],label:string,
    evaluate:(o:Linear,values:readonly V[],s:Z,d:ConstructionDefinition)=>V|ConstructionResult,field?:string,description=label){
    tools.push({library,id:'Dynamics'+command+suffix,group:'command',command,kind,inputs,label,description,
      fields:field?[field]:undefined,scalars:field?1:undefined,evaluate:metadataOnly?undefined:(d,values,kernel)=>{
        const params=d.parameters.scalars??[];
        if(params.length!==(field?1:0))return {status:'invalid',reason:'数值参数数量不匹配'};
        const o=new Linear(kernel),s=field?o.canonical([[complexLiteral(params[0])]])[0][0]:'1';
        try {
          checkDomain(o,values,command);
          const value=evaluate(o,values,s,d);
          if('status' in value)return value;
          return kind==='list'||kind==='matrix'||kind==='scalar'||kind==='lineFamily'||kind===map?{status:'valid',value,display:[]}:output(kernel,value);
        }catch(error){
          if(error instanceof DynamicsError)return {status:error.status,reason:error.message};
          throw error;
        }
      }});
  }
  for(const [suffix,kind] of [['Space','plane'],['Plane','line']] as const){
    for(const [command,elation] of [['CentralCollineation',undefined],['Homology',false],['Elation',true]] as const)
      add(command,suffix+'Pair',map,['point',kind,'point','point'],'对应点确定的中心共线变换',
        (o,v)=>fromPair(o,v,elation),undefined,'依次给出中心, 固定轴, 原像和像. 两个对应点须在轴外且与中心共线.');
  }
  for(const [suffix,inputs] of [['Space',['point','plane']],['Plane',['point','line']],['Carrier',['plane','point','line']]] as const){
    add('Homology',suffix,map,[...inputs],'中心共线变换',(o,v,s)=>central(o,v,false,s),'特征值比',
      '中心特征值除以轴特征值, 不能为 0 或 1. 平面变换延拓为保持该平面的空间变换.');
    add('Involution',suffix,map,[...inputs],'调和对合',(o,v)=>central(o,v,false,'-1'));
    if(suffix!=='Plane')add('Elation',suffix,map,[...inputs],'中心在轴上的共线变换',(o,v,s)=>central(o,v,true,s),'参数',
      '中心须在轴上. 按世界标架归一化的中心列和轴面行构造 I + k C a, 参数非零.');
  }
  add('Involution','Axes',map,['line','line'],'双轴对合',biaxial);
  add('SourcePlane','','plane',[map],'原平面',(o,[h])=>planeAction(o,h).source);
  add('TargetPlane','','plane',[map],'像平面',(o,[h])=>planeAction(o,h).target);
  add('PlaneMatrix','','matrix',[map],'平面对应的三阶矩阵',(o,[h])=>matrix(planeAction(o,h).action));
  add('Center','','point',[map],'共线变换中心',(o,[h])=>h.plane?recoverPlane(o,[h,o.plane(h.plane)],true):o.point(recover(o,h).center));
  add('Center','Plane','point',[map,'plane'],'平面共线变换中心',(o,v)=>recoverPlane(o,v,true));
  add('Axis','','plane',[map],'共线变换轴面',(o,[h])=>h.plane?fail('请用 Axis(H,p) 求平面对应的轴线'):o.plane(recover(o,h).axis));
  add('Axis','Plane','line',[map,'plane'],'平面共线变换轴线',(o,v)=>recoverPlane(o,v,false));
  add('Axis','Index','line',[map],'双轴对合的轴线',(o,[h],s)=>h.plane?fail('双轴对合需要空间变换'):involutionAxis(o,world(h),integer(s)),'序号');
  for(const suffix of ['','Plane']){
    const inputs:ObjectKind[]=suffix?[map,'plane']:[map];
    const action=(o:Linear,[h,p]:readonly V[])=>p?restrict(o,h,p).action:endomorphism(o,h);
    add('IsInvolution',suffix,'scalar',inputs,'是否为非恒等对合',(o,v)=>{
      const [h,p]=v;
      if(h.projectiveMap?.conjugate){
        const a=p&&!h.plane?endomorphism(o,{...h,plane:p.coordinates}):endomorphism(o,h);
        const bar=conjugateMatrix(o.kernel,{entries:a,dimension:0}).entries;
        return scalar(o.identity(o.mul(a,bar)));
      }
      const a=action(o,v);
      return scalar(!o.identity(a)&&o.identity(o.mul(a,a)));
    });
    for(const elation of [true,false])add(elation?'IsElation':'IsHomology',suffix,'scalar',inputs,elation?'是否为中心在轴上的共线变换':'是否为中心在轴外的共线变换',
      (o,v)=>scalar(recognize(o,action(o,v))?.elation===elation));
  }
  add('EigenFrame','','matrix',[map],'特征标架',(o,[h])=>eigenFrame(o,endomorphism(o,h),h.plane?planeAction(o,h).basis:undefined),undefined,'每列为一个特征点, 平面取三列, 空间取四列.');
  add('Eigenvalues','','list',[map],'射影变换的特征值',(o,[h])=>eigenvalues(o,h),undefined,'列出归一化世界矩阵的不同特征值.');
  for(const [command,kind,label] of [['FixedPoints','point','不动点空间'],['FixedPlanes','plane','不变平面族'],['FixedLines','line','不变直线族']] as const)
    add(command,'','list',[map],label,(o,[h])=>fixedSpaces(o,h,kind),undefined,
      '每个矩阵按列给出一个特征空间的基. '+(kind==='line'?'按 12,13,14,23,24,34 排列, 多列空间须再与 Klein 二次超曲面相交.':
        kind==='plane'?'每列给出平面系数, 取逆转置作用.':'每列给出不动点的齐次坐标.'));
  add('FixedSpace','','matrix',[map],'不动点特征空间',(o,[h],s)=>h.plane?matrix(planeSpace(o,h,'point',s)):o.nullspace(o.sub(world(h),unit(4,s))),'特征值',
    '以归一化世界矩阵的特征值选取不动点空间, 按列给出基.');
  add('Order','','scalar',[map],'射影变换阶',(o,[h])=>order(o,h));
  add('Commute','','scalar',[map,map],'是否射影交换',(o,[h,g])=>{
    const a=endomorphism(o,h),b=endomorphism(o,g);
    return scalar(o.proportional(o.mul(a,b),o.mul(b,a)));
  });
  add('GroupOrder','','scalar',[map,map],'生成群的阶',(o,v)=>orbit(o,v));
  add('Iterate','Map',map,[map],'变换的整数次幂',(o,[h],s)=>power(o,h,integer(s)),'次数');
  for(const [kind,label] of [['curve','曲线'],['circle','圆'],['surface','曲面']] as const){
    const suffix=kind[0].toUpperCase()+kind.slice(1),image=kind==='circle'?'curve':kind;
    add('Iterate',suffix,image,[map,kind],label+'的迭代像',
      (o,[h,x],s,d)=>imageEvaluator(false)(d,[matrix(world(power(o,curveAction(o,h),integer(s)))),x],o.kernel),'次数');
    add('Orbit',suffix,'list',[map,kind],label+'的轨道',(o,[h,x])=>locusOrbit(o,curveAction(o,h),x),undefined,
      '从恒等开始列出一轮已确认闭合的世界变换矩阵, 至多 64 项. 像可能重复, 长度不代表最小周期. 用 OrbitMember 提取像.');
    add('OrbitMember',suffix,image,['list',kind],label+'的轨道成员',(o,[l,x],s,d)=>{
      const i=integer(s),a=l.list?.items[i-1];
      if(l.list?.element!=='matrix'||!a?.matrix||a.matrix.dimension!==0||a.matrix.entries.length!==4||a.matrix.entries.some(row=>row.length!==4))
        fail('需要轨道中的四阶变换矩阵, 序号从 1 开始');
      if(l.plane)checkDomain(o,[{...o.map(a.matrix.entries),plane:l.plane},x],'OrbitMember');
      return imageEvaluator(false)(d,[a,x],o.kernel);
    },'序号','依次给出轨道矩阵列表和原对象. 序号 1 取原像.');
  }
  for(const [kind,label] of [['point','点'],['plane','平面'],['line','直线'],['sphere','球'],['quadric','二次曲面'],['lineFamily','线性线丛']] as const){
    const suffix=kind[0].toUpperCase()+kind.slice(1),forms=kind==='sphere'||kind==='quadric';
    add('Eigenvalues',suffix,'list',[map,kind],label+'的诱导特征值',(o,[h,x])=>eigenvalues(o,h,x),undefined,
      '按对象类型列出不同特征值, 供 InvariantSpace 选取特征空间.');
    add('IsInvariant',suffix,'scalar',[map,kind],label+'是否整体不变',(o,[h,x])=>scalar(invariant(o,h,x)));
    add('IsPointwiseFixed',suffix,'scalar',[map,kind],label+(kind==='lineFamily'?'是否逐线固定':'是否逐点固定'),(o,[h,x])=>scalar(fixed(o,h,x)));
    add('Iterate',suffix,forms?'quadric':kind,[map,kind],label+'的迭代像',(o,[h,x],s)=>iterate(o,h,x,integer(s)),'次数');
    add('InvariantSpace',suffix,forms?'list':'matrix',[map,kind],label+'的不变空间',(o,[h,x],s)=>h.plane?matrix(planeSpace(o,h,x.kind,s)):invariantSpace(o,h,x,s),'特征值',
      '以所选对象指定类型, 用归一化世界矩阵及其逆的诱导作用求特征空间. '+(forms?'返回对称矩阵基列表.':
        kind==='line'||kind==='lineFamily'?'基按列给出, 行序 12,13,14,23,24,34. 直线还须满足 Plücker 关系.':'按列给出基.'));
    add('Period',suffix,'scalar',[map,kind],label+'的周期',(o,[h,x])=>orbit(o,[h],x,true));
    for(const group of [false,true])add('Orbit',(group?'Group':'')+suffix,'list',group?[map,map,kind]:[map,kind],
      label+(group?'的群轨道':'的轨道'),(o,v)=>orbit(o,v.slice(0,-1),v.at(-1)),undefined,
      '包括原像, 至多 64 项. '+(kind==='point'?'返回点列表.':'返回世界标架下的齐次矩阵列表.'));
  }
  return tools;
}
