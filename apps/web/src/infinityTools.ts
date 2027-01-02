import {automaticName} from '@projective3d/basic';
import type {ConstructionDefinition as Def,LibraryImport} from '@projective3d/contracts';
import {dragCoordinate} from '@projective3d/document';
import {parseTerms} from '@projective3d/library';
import {parseAction} from './toolkit.ts';
import {basisOf,charts,world,type Item,type Settings} from './infinityGeometry.ts';

export type Action={label:string;command:string;slots:string;art:string;param?:string;local?:boolean};
const a=(label:string,command:string,slots:string,art:string,param?:string):Action=>({label,command,slots,art,param,
  local:command.startsWith('Local')||command==='NegativeInverse'});
export const extractSection=a('提取截面','@extract','*','IdealPoint');
export const groups=[
  ['方向作图',[
    a('方向点','@point','','Point'),a('两点方向线','Line','pp','Line'),a('方向线交点','Intersect','ll','HorizonMeet'),
    extractSection,a('附着方向点','@attach','l','HorizonAttach'),
    a('方向交比','CrossRatio','pppp','CrossRatio'),a('调和共轭','Harmonic','ppp','Harmonic'),
    a('五点圆锥曲线','Conic','ppppp','ConicPoints'),a('五切线圆锥曲线','Conic','lllll','ConicLines'),
    a('极线或切线','PolarLine','pc','PolarLine'),a('极点','Pole','lc','Pole'),
    a('线与截面交点','IntersectionPoint','lc','HorizonSection','1'),a('局部方程','@equation','','ImplicitCurve')
  ]],
  ['球圆与方向',[
    a('球圆','AbsoluteConic','','AbsoluteConic'),a('球圆极线','AbsolutePolar','p','HorizonPolar'),
    a('球圆极点','AbsolutePole','l','HorizonPole'),a('球圆负反演','NegativeInverse','p','HorizonNegative'),
    a('公共垂直方向','OrthogonalDirection','pp','HorizonNormal'),a('方向夹角','DirectionAngle','dd','HorizonAngle'),
    a('虚圆点','@circular','l','HorizonCircular','1'),a('主轴方向','PrincipalDirections','q','HorizonPrincipal','1'),
    a('圆截面方向','CircularSections','q','HorizonCircleCuts','1')
  ]],
  ['局部度量',[
    a('局部中点','LocalMidpoint','pp','Midpoint'),a('局部平行线','LocalParallel','pl','ParallelLine'),
    a('局部垂线','LocalPerpendicular','pl','PerpendicularLine'),a('局部垂足','LocalFoot','pl','HorizonFoot'),
    a('垂直平分线','LocalBisector','pp','HorizonBisector'),a('角平分线','LocalAngleBisector','ppp','AngleBisector','1'),
    a('局部距离','LocalDistance','pp','Distance'),a('局部夹角','LocalAngle','ll','HorizonLocalAngle'),a('三点角','LocalAngle','ppp','Angle'),
    a('局部镜像','LocalReflect','pl','Mirror'),a('局部平移','LocalTranslate','ppp','HorizonTranslate'),
    a('局部旋转','LocalRotate','pp','Rotate','1'),a('局部圆反演','LocalInvert','ppp','Invert')
  ]],
  ['局部圆锥曲线',[
    a('圆心与一点','LocalCircle','pp','CircleCenterPointPlane'),a('三点圆','LocalCircle','ppp','CircleThreePoints'),
    a('焦点椭圆','LocalEllipse','ppp','Ellipse'),a('焦点双曲线','LocalHyperbola','ppp','Hyperbola'),a('焦点准线抛物线','LocalParabola','pl','Parabola')
  ]],
  ['返回空间',[
    a('过点作指定方向直线','Line','fp','HorizonJoin'),a('过点作指定方向平面','Plane','fl','HorizonLifts'),
    a('过点作法向平面','DirectionNormalPlane','fp','PerpendicularPlane'),
    a('过线作指定方向平面','Plane','ps','HorizonLiftLine'),a('以截面作锥面','DirectionCone','fc','HorizonCone')
  ]]
] as const;
export const slots:Record<string,string>={p:'方向点',l:'方向线',c:'圆锥曲线',d:'方向点或方向线','*':'截面',q:'二次曲面',f:'有限点',s:'空间直线'};
export function accepts(slot:string,row:Item,defs:readonly Def[]){
  if(slot==='*')return !!row.command;
  if(slot==='q')return defs.some(d=>d.id===row.owner&&d.kind==='quadric');
  if(slot==='s'||slot==='f')return row.key==='source'&&row.kind===(slot==='s'?'line':'point');
  return slot==='d'?['point','line'].includes(row.kind):slot==='p'?row.kind==='point':slot==='l'?row.kind==='line':slot==='c'&&['curve','absolute'].includes(row.kind);
}
export const chartNumber=(settings:Settings)=>String(charts.indexOf(settings.chart)+1);
export function directionScalars(x:number,y:number,s:Settings){
  return [...world(x,y,basisOf(s)).map(dragCoordinate),'0'];
}
export function localEquation(source:string,s:Settings){
  if(s.basis)throw Error('请切换到标准方向标架输入方程');
  const sides=source.replaceAll('²','^2').replaceAll('³','^3').replace(/([0-9)uvt])(?=[uvt(])/g,'$1*').split('=');
  if(sides.length>2)throw Error('请输入单个局部方程');
  const terms=parseTerms('('+sides[0]+')-('+(sides[1]??'0')+')',['u','v','t']);
  const degree=Math.max(...terms.map(t=>t.powers.reduce((a,b)=>a+b,0)));
  if(!(degree>=1))throw Error('需要非常量方程');
  const i=charts.indexOf(s.chart),[u,v,t]=('xyzxyz').slice(i,i+3);
  const expr=terms.map(({coefficient,powers:[a,b]})=>'('+coefficient+')*'+u+'^'+a+'*'+v+'^'+b+'*'+t+'^'+(degree-a-b)).join('+');
  return 'ImplicitCurve(w,'+expr+')';
}

// Build by stable IDs, including unnamed sources. Temporary aliases are
// parser input only. Private dependencies are reclaimed with their last user.
export function construct(defs:readonly Def[],imports:readonly LibraryImport[],action:Action,picks:Item[],s:Settings,param='',position?:[number,number]){
  const batch:Def[]=[];
  const known=new Map(defs.map(d=>[d.id,d]));
  function compile(command:string,args:Def[]=[],numbers:string[]=[],hidden=false){
    const used=new Set([...defs,...batch].map(d=>d.name.toLowerCase()));
    let prefix='HorizonInput';
    while(args.some((_,i)=>used.has(prefix.toLowerCase()+i)))prefix+='A';
    const names=new Map(args.map((d,i)=>[d.id,prefix+i]));
    const all=[...defs,...batch].map(d=>({...d,internal:undefined,name:names.get(d.id)??d.name}));
    const source=command.includes('(')?command:command+'('+[...args.map(d=>names.get(d.id)!),...numbers].join(',')+')';
    const result=parseAction(source,all,imports);
    if(!('definitions' in result)||result.definitions.length!==1)throw Error('无法创建该方向对象');
    const first=result.definitions[0],d={...first,name:automaticName(first.kind,[...defs,...batch])};
    const out:Def=hidden?{...d,internal:true,programLocal:true,appearance:{...d.appearance,visible:false}}:d;
    batch.push(out);return out;
  }
  const command=action.command;
  if(action.local&&s.basis)throw Error('请先选定局部欧氏构造的标准标架');
  if(command==='@equation'){compile(localEquation(param,s));return batch;}
  if(command==='@point'){compile('HomogeneousPoint',[],directionScalars(...position!,s));return batch;}
  const args=picks.map(row=>{
    const source=known.get(row.owner);
    if(!source)throw Error('来源已失效');
    if(command==='CircularSections'||command==='PrincipalDirections')return source;
    return row.command?compile(row.command,[source],row.index?[String(row.index)]:[],command!=='@extract'):source;
  });
  if(command==='@extract'){
    if(!batch.length)throw Error('此对象已位于无穷远平面');
  }else if(command==='@attach'){
    if(s.basis)throw Error('请先选择标准标架');
    const p=compile('HomogeneousPoint',[],directionScalars(...position!,s),true);
    compile('LocalFoot',[p,args[0]],[chartNumber(s)]);
  }else if(command==='@circular'){
    const o=compile('HomogeneousPoint',[],['0','0','0','1'],true);
    const plane=compile('Plane',[o,args[0]],[],true);
    compile('CircularPoint',[plane],[param]);
  }else{
    compile(command,args,[...action.param?[param]:[],...action.local?[chartNumber(s)]:[]]);
  }
  return batch;
}
