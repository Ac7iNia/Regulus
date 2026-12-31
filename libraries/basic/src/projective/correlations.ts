import {curveAction} from './plane-action.ts';
import type {GeometryValue,LibraryImport,ObjectKind} from '@projective3d/contracts';
import {compute,geometryRequest,output,transformationDescriptors,transformationTools,type ExtensionTool} from '@projective3d/library';
import {metadataOnly} from '../descriptor-mode.ts';
import {CorrelationInputError,correlations} from './correlationsGeometry.ts';
import {DynamicsError,Linear} from './dynamics-linear.ts';
import {mixedPlane} from './plane-mixed.ts';

export function correlationTools(library:LibraryImport):ExtensionTool[]{
  const tools:ExtensionTool[]=[];
  function add(id:string,command:string,label:string,kind:ObjectKind,inputs:ObjectKind[],
    action:Exclude<keyof ReturnType<typeof correlations>,'restriction'|'checkedPlane'>|typeof mixedPlane,description:string){
    tools.push({library,id,command,label,kind,inputs,description,group:'command',
      evaluate:metadataOnly?undefined:(d,values,kernel)=>{
        if(d.parameters.scalars?.length)return {status:'invalid',reason:'此构造不接受额外数值参数'};
        try{
          const value:GeometryValue=typeof action==='function'?action(new Linear(kernel),values,kind==='matrix'):correlations(kernel)[action](values);
          return output(kernel,value);
        }catch(error){
          if(error instanceof CorrelationInputError)return {status:'invalid',reason:error.message};
          if(error instanceof DynamicsError)return {status:error.status,reason:error.message};
          throw error;
        }
      }});
  }
  for(const type of ['point','line'] as const){
    const name=type==='point'?'点':'直线';
    const id=type==='point'?'PlaneCorrespondencePoints':'PlaneCorrespondenceLines';
    add(id,'Correspondence','四对'+name+'确定的平面对应',
      'projectiveMap',Array<ObjectKind>(8).fill(type),'correspondence',
      '依次给出原平面和像平面上的四个元素. PlaneImage 检查载面, Transform 使用空间延拓, 面外的像不唯一.');
    add(id+'OnPlanes','Correspondence','指定载面的四对'+name+'对应',
      'projectiveMap',['plane','plane',...Array<ObjectKind>(8).fill(type)],'correspondence',
      '先选原平面和像平面, 再按对应顺序给出每个平面的四个元素.');
  }
  // Reuse the exact image and sampling paths after proving containment.
  const actions=(metadataOnly?transformationDescriptors:transformationTools)(library,false);
  for(const t of actions){
    if(!t.id.startsWith('Transform')||!['point','line','circle','curve'].includes(t.inputs[1]))continue;
    for(const inverse of [false,true])for(const explicit of [false,true]){
      const command=inverse?'PlanePreimage':'PlaneImage';
      tools.push({library,id:command+t.id.slice('Transform'.length)+(explicit?'OnPlanes':''),command,kind:t.kind,group:'command',
        inputs:['projectiveMap','plane',...explicit?['plane' as const]:[],t.inputs[1]],
        label:t.label.replace('射影像',inverse?'平面原像':'平面像')+(explicit?' (指定两载面)':''),
        description:'依次给出对应, 原平面'+(explicit?', 像平面':'')+'和'+(inverse?'像平面内':'原平面内')+'的对象. 直线取载线.',
        evaluate:metadataOnly?undefined:(d,values,kernel)=>{
          if(d.parameters.scalars?.length)return {status:'invalid',reason:'此构造不接受额外数值参数'};
          const [h,...rest]=values,x=rest.at(-1)!;
          const m=h.plane&&(x.kind==='curve'||x.kind==='circle')?curveAction(new Linear(kernel),h):h;
          const r=correlations(kernel).restriction([m,...rest],inverse);
          if(r.status!=='valid')return r;
          if(t.evaluate)return t.evaluate(d,r.inputs,kernel);
          const value=compute(kernel,geometryRequest(t.command,r.inputs)) as GeometryValue;
          return output(kernel,value.kind==='line'?{...value,extent:'line'}:value);
        }});
    }
  }
  add('PlanePerspective','Perspective','中心投影','projectiveMap',['point','plane','plane'],'perspective',
    '从给定中心将原平面投到像平面, 返回固定中心的可逆空间延拓.');
  for(const frame of [[],['tetrahedron'],['point','point','point','point']] as const){
    const name=frame.length?'BaryCorrelation':'Correlation';
    add(name+(frame.length===4?'Points':''),name,'矩阵确定的相关','matrix',[...frame,'matrix'],'fromMatrix',
      '在指定标架中输入可逆四阶矩阵, 返回世界坐标下由点到面的相关矩阵.');
    for(const hermitian of [false,true]){
      const command=(frame.length?'Bary':'')+(hermitian?'HermitianPolarity':'ConjugateCorrelation');
      add(command+(frame.length===4?'Points':''),command,hermitian?'Hermitian 配极':'共轭相关','matrix',[...frame,'matrix'],
        hermitian?'hermitian':'conjugateCorrelation',hermitian?'选择非奇异四阶 Hermitian 矩阵, 对点先取复共轭再映到极面.':
          '选择可逆四阶矩阵, 对点先取复共轭再映到平面.');
    }
  }
  add('CorrelationPairs','Correlation','五对点面确定的相关','matrix',
    [...Array<ObjectKind>(5).fill('point'),...Array<ObjectKind>(5).fill('plane')],'fromPairs',
    '先给出五点, 再按对应顺序给出五个平面. 两组须分别构成射影标架.');
  add('InverseCorrelation','InverseCorrelation','逆相关','matrix',['matrix'],'inverse','返回逆相关的点到面矩阵.');
  add('ComposeCorrelations','ComposeCorrelations','复合两个相关','projectiveMap',['matrix','matrix'],'product','先作用右侧相关, 再作用左侧相关.');
  add('ComposeMapCorrelation','Compose','直射与对射复合','matrix',['projectiveMap','matrix'],'mixed','先作用右侧相关, 再作用左侧直射变换.');
  add('ComposeCorrelationMap','Compose','对射与直射复合','matrix',['matrix','projectiveMap'],'mixed','先作用右侧直射变换, 再作用左侧相关.');
  for(const kind of ['lineFamily','curve'] as const)
    add('NullPolarity'+kind,'NullPolarity','零配极','matrix',[kind],'nullPolarity','选择一般线性线丛或非退化扭三次曲线.');
  for(const kind of ['curve','circle'] as const)
    add('Polarity'+kind,'Polarity','平面配极','matrix',[kind],'planar','选择非退化圆锥曲线或圆. 配极只作用于载面内的点和直线.');
  add('PlaneCorrelation','PlaneCorrelation','同一平面内的相关','matrix',['plane','matrix'],'planeMatrix',
    '选择载面和一个可逆三阶矩阵, 把点的面内坐标映到直线坐标.');
  add('PlaneCorrelationBetween','PlaneCorrelation','两平面间的相关','matrix',['plane','plane','matrix'],'planeMatrix',
    '选择原平面, 像平面和一个可逆三阶矩阵.');
  const pairs:ObjectKind[]=['point','point','point','point','line','line','line','line'];
  add('PlaneCorrelationPairs','PlaneCorrelation','四对点线确定的相关','matrix',pairs,'planePairs',
    '先给出四个共面点, 再按对应顺序给出四条共面直线. 任意三点不共线, 任意三线不共点.');
  add('PlaneCorrelationOnPlanes','PlaneCorrelation','指定载面的四对点线相关','matrix',['plane','plane',...pairs],'planePairs',
    '先指定原平面和像平面, 再按对应顺序给出四点和四线.');
  for(const dual of [false,true])for(const explicit of [false,true]){
    const id=(dual?'PlaneCorrelation':'PlaneCorrespondence')+'Mixed'+(explicit?'OnPlanes':'');
    add(id,dual?'PlaneCorrelation':'Correspondence',(explicit?'指定载面的':'')+'四对点线混合'+(dual?'相关':'对应'),
      dual?'matrix':'projectiveMap',[...explicit?['plane' as const,'plane' as const]:[],...Array<ObjectKind>(8).fill('line')],
      mixedPlane,(explicit?'先选原平面和像平面. ':'')+'按顺序给出四对'+(dual?'点到线或线到点':'点到点或线到线')+'的对应, 两点两线不能唯一确定变换.');
  }
  add('InversePlanarPolarity','InversePlanarPolarity','平面逆相关','matrix',['matrix'],'inversePlanar','交换原平面与像平面, 取逆相关.');
  add('ComposePlanarPolarities','ComposePlanarPolarities','两次平面相关','projectiveMap',['matrix','matrix'],'planarProduct',
    '先作用右侧相关, 再作用左侧相关. 中间载面须相同.');
  add('ComposeMapPlaneCorrelation','ComposeMapPlaneCorrelation','平面直射复合相关','matrix',['projectiveMap','matrix'],'planarProduct',
    '先作用右侧平面相关, 再作用左侧平面直射.');
  add('ComposePlaneCorrelationMap','ComposePlaneCorrelationMap','平面相关复合直射','matrix',['matrix','projectiveMap'],'planarProduct',
    '先作用右侧平面直射, 再作用左侧平面相关.');
  for(const kind of ['point','line'] as const){
    add('PlanarCorrelate'+kind,'PlanarCorrelate',kind==='point'?'点的对应直线':'直线的对应点',
      kind==='point'?'line':'point',['matrix',kind],'planarImage','选择平面相关及其原平面上的点或直线.');
    add('PlanarCorrelateInverse'+kind,'PlanarCorrelateInverse',kind==='point'?'点的原像直线':'直线的原像点',
      kind==='point'?'line':'point',['matrix',kind],'planarPreimage','选择平面相关及其像平面上的点或直线.');
  }
  add('IsPolarity','IsPolarity','判定配极','scalar',['matrix'],'polarity','同一载体上的相关连续作用两次为恒等时返回 1, 否则返回 0.');
  add('AbsoluteQuadric','AbsoluteQuadric','绝对点二次曲面','quadric',['matrix'],'absolute','求落在自身对应面上的全部点. 交替型的绝对点为全空间.');
  add('CorrelatelineFamily','Correlate','点星或平面线场的相关像','lineFamily',['matrix','lineFamily'],'image','点星映到平面线场, 平面线场映到点星.');
  add('CorrelateInverselineFamily','CorrelateInverse','点星或平面线场的相关原像','lineFamily',['matrix','lineFamily'],'inverseImage','反向取点星或平面线场的原像.');
  for(const type of ['point','plane','line'] as const){
    const label={point:'点',plane:'面',line:'直线'}[type];
    add('Correlate'+type,'Correlate',label+'的相关像',type==='point'?'plane':type==='plane'?'point':'line',['matrix',type],
      'image','给出世界坐标相关矩阵与原像, 直线取载线.');
    add('CorrelateInverse'+type,'CorrelateInverse',label+'的相关原像',type==='point'?'plane':type==='plane'?'point':'line',['matrix',type],
      'inverseImage','给出世界坐标相关矩阵与像, 反向求原像.');
    add('SelfConjugate'+type,'SelfConjugate','自共轭'+label,'scalar',['matrix',type],'self',
      '点落在像线或像面上, 线或面包含像点, 或空间直线与像线重合时返回 1, 否则返回 0.');
  }
  for(const a of ['quadric','sphere'] as const){
    add('Polarity'+a,'Polarity','二次曲面配极','matrix',[a],'quadric','选择非退化二次曲面或球, 建立点面配极.');
    add('ConjugatePoints'+a,'Conjugate','判定共轭点对','scalar',[a,'point','point'],'conjugate',
      '若两点关于给定非退化二次曲面共轭则返回 1, 否则返回 0.');
    for(const b of ['quadric','sphere'] as const){
      add('ComposePolarities'+a+b,'Compose','两次配极','projectiveMap',[a,b],'product','先按右侧曲面配极, 再按左侧曲面配极.');
      add('CommutePolarities'+a+b,'Commute','配极交换判定','scalar',[a,b],'commute','若两种次序给出同一射影变换则返回 1, 否则返回 0.');
    }
  }
  return tools;
}
