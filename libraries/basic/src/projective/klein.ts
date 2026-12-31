import type {ConstructionDefinition,ConstructionResult,LibraryImport,ObjectKind} from '@projective3d/contracts';
import {output,type ExtensionTool} from '@projective3d/library';
import {metadataOnly} from '../descriptor-mode.ts';
import {DynamicsError,Linear,fail,matrix,scalar,world,type V} from './dynamics-linear.ts';
import {ambient,compound,frameKlein,inducedKlein,isKlein,kleinMatrix,kleinImage,lift,reverses} from './klein-geometry.ts';
import {fixedFamilies} from './klein-fixed.ts';
import {isReye,reyeFrame,reyeFromPair,sameReye} from './klein-reye.ts';

export function kleinTools(library:LibraryImport):ExtensionTool[]{
  const tools:ExtensionTool[]=[];
  function add(command:string,suffix:string,kind:ObjectKind,inputs:ObjectKind[],label:string,
    run:(o:Linear,values:readonly V[],d:ConstructionDefinition)=>V|ConstructionResult,description=label,indexed=false){
    tools.push({library,command,id:'Klein'+command+suffix,inputs,label,description,kind,group:'command',
      ...(indexed?{fields:['序号'],defaults:['1'],scalars:1}:{}),
      evaluate:metadataOnly?undefined:(d,v,kernel)=>{
        if((d.parameters.scalars??[]).length!==Number(indexed))return {status:'invalid',reason:'数值参数数量不匹配'};
        try{
          if(v.some(x=>x.plane&&x.matrix))fail('此构造需要作用于整个空间的变换');
          const value=run(new Linear(kernel),v,d);
          if('status' in value)return value;
          return kind==='line'||kind==='tetrahedron'?output(kernel,value):{status:'valid',value,display:[]};
        }catch(e){
          if(e instanceof DynamicsError)return {status:e.status,reason:e.message};
          throw e;
        }
      }});
  }
  add('ExteriorSquare','','matrix',['matrix'],'外平方矩阵',(o,[v])=>matrix(compound(o,ambient(v))),
    '按 12,13,14,23,24,34 取四阶无量纲矩阵的全部二阶子式. 保留比例, 允许奇异矩阵.');
  add('KleinMap','Space','matrix',['projectiveMap'],'射影变换诱导的 Klein 变换',
    (o,[v])=>matrix(compound(o,world(v))),'使用已命名空间变换的世界矩阵, 输出世界 Plücker 变换矩阵.');
  for(const correlation of [false,true]){
    const command=correlation?'CorrelationKleinMap':'KleinMap';
    const title=correlation?'点面相关诱导的 Klein 变换':'矩阵确定的 Klein 变换';
    add(command,correlation?'':'Matrix','matrix',['matrix'],title,(o,[v])=>matrix(inducedKlein(o,v,correlation)),
      correlation?'输入世界坐标下从点到面的四阶可逆矩阵.':'输入四阶世界矩阵取外平方, 或验证六阶世界矩阵保持 Klein 二次超曲面.');
    add('Bary'+command,'','matrix',['tetrahedron','matrix'],'重心标架的'+title,
      (o,[t,v])=>matrix(frameKlein(o,t,inducedKlein(o,v,correlation),true)));
    const liftCommand=correlation?'LiftCorrelation':'LiftCollineation';
    for(const bary of [false,true]){
      add((bary?'Bary':'')+liftCommand,'',correlation?'matrix':'projectiveMap',bary?['tetrahedron','matrix']:['matrix'],
        (bary?'从重心标架':'')+(correlation?'反求点面相关':'反求空间共线变换'),(o,v)=>{
          const k=kleinMatrix(o,v.at(-1)!);
          const a=lift(o,bary?frameKlein(o,v[0],k,true):k,correlation);
          return correlation?matrix(a):o.map(a);
        });
    }
  }
  add('KleinMatrix','World','matrix',['matrix'],'Klein 变换的世界矩阵',(o,[v])=>matrix(kleinMatrix(o,v)),
    '提取六阶矩阵的原有比例, 不再作为命名变换分派.');
  add('KleinMatrix','','matrix',['tetrahedron','matrix'],'世界 Klein 变换转重心矩阵',
    (o,[t,k])=>matrix(frameKlein(o,t,kleinMatrix(o,k),false)));
  add('IsKleinMap','','scalar',['matrix'],'保持 Klein 二次超曲面',(o,[v])=>scalar(isKlein(o,v)));
  add('IsKleinInvolution','','scalar',['matrix'],'Klein 变换是否为对合',(o,[v])=>{
    const a=kleinMatrix(o,v);
    return scalar(!o.identity(a)&&o.identity(o.mul(a,a)));
  });
  add('IsKleinCorrelation','','scalar',['matrix'],'Klein 变换交换点星与线场',(o,[v])=>scalar(reverses(o,kleinMatrix(o,v))));
  add('KleinInverse','','matrix',['matrix'],'Klein 逆变换',(o,[v])=>matrix(o.inv(kleinMatrix(o,v))));
  add('ComposeKlein','','matrix',['matrix','matrix'],'Klein 变换复合',(o,[a,b])=>matrix(o.mul(kleinMatrix(o,a),kleinMatrix(o,b))),
    '两个世界 Plücker 变换相乘, 先作用右侧变换.');
  for(const kind of ['line','lineFamily'] as const)for(const inverse of [false,true]){
    const subject=kind==='line'?'直线':'直线族';
    add(inverse?'KleinPreimage':'KleinImage',kind==='line'?'Line':'Family',kind,['matrix',kind],subject+'的 Klein '+(inverse?'原像':'像'),
      (o,[m,v],d)=>{
        const b=kleinMatrix(o,m);
        return kleinImage(o,inverse?o.inv(b):b,v,d);
      },'先选世界 Plücker 变换, 再选直线或直线族.');
  }
  for(const pointwise of [false,true])for(const source of ['projectiveMap','matrix'] as const){
    const label=pointwise?'逐点固定直线族':'整体不变直线族',prefix=pointwise?'PointwiseFixedLine':'FixedLine';
    const suffix=source==='matrix'?'Matrix':'';
    add(prefix+'Families',suffix,'list',[source],label+'的约束',(o,[h])=>{
      const items=fixedFamilies(o,h,pointwise).map(matrix);
      return {kind:'list',points:[],list:{element:'matrix',items}};
    },'按世界 Plücker 坐标列出各族的线性约束矩阵, 零行表示全部直线. 序号与 '+prefix+'Family 一致.');
    add(prefix+'Family',suffix,'lineFamily',[source],label,(o,[h],d)=>{
      const index=d.parameters.scalars![0];
      if(!/^[1-9]\d*$/.test(index))fail('直线族序号从 1 开始');
      const rows=fixedFamilies(o,h,pointwise).find((_,i)=>String(i+1)===index)??fail('直线族序号超出范围');
      return o.call('Klein:KleinSection',[],rows.flat());
    },'按序号取实际直线族, 各族保留 Klein 截面的维数和重数. 孤立直线用 MemberLine 提取.',true);
  }
  add('IsReyeComplex','','scalar',['lineFamily'],'是否为非退化 Reye 二次线丛',(o,[f])=>scalar(isReye(o,f)));
  add('ReyeFrame','','matrix',['lineFamily'],'Reye 特征标架',(o,[f])=>matrix(reyeFrame(o,f).e),
    '以特征四面体的四个顶点为列, 使用世界齐次坐标.');
  add('ReyeTetrahedron','','tetrahedron',['lineFamily'],'Reye 特征四面体',(o,[f])=>({
    kind:'tetrahedron',points:reyeFrame(o,f).vertices
  }));
  add('CharacteristicCrossRatio','','scalar',['lineFamily'],'Reye 特征标架中的交比',(o,[f])=>
    o.call('MatrixEntry',[matrix([[reyeFrame(o,f).k]])],['1','1']));
  for(const paired of [true,false])add('ReyeMap',paired?'Pair':'','projectiveMap',
    paired?['lineFamily','point','point']:['lineFamily'],paired?'由 Reye 线丛与对应点反求变换':'实现 Reye 线丛的一组射影变换',
    (o,[f,x,y])=>{
      const h=reyeFromPair(o,f,x,y);
      if(!h)fail('这对点与给定 Reye 线丛不相容');
      if(h===true)fail('这对点不能唯一确定变换, 请选不在特征棱上的点');
      return h;
    });
  add('IsReyePair','','scalar',['lineFamily','point','point'],'是否存在实现这对点的 Reye 变换',
    (o,[f,x,y])=>scalar(!!reyeFromPair(o,f,x,y)));
  for(const left of ['projectiveMap','lineFamily'] as const)for(const right of ['projectiveMap','lineFamily'] as const)
    add('SameReyeComplex',left+right,'scalar',[left,right],'是否确定同一非退化 Reye 线丛',(o,[x,y])=>scalar(sameReye(o,x,y)));
  return tools;
}
