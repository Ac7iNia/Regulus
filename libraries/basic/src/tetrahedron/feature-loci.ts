import type {HomogeneousInput,LibraryImport,ToolSpecification} from '@projective3d/contracts';
import {checkedFrame,guarded,type ExtensionTool} from '@projective3d/library';
import {metadataOnly} from '../descriptor-mode.ts';
import {desmicQuartic,steinerQuartic,weddleQuartic} from './classic-loci.ts';
import {pedalVolume,pedalOrthocentric,reflectionSphere,resamplePedal,pedalSphereTangent} from './pedal-loci.ts';
import {simsonEnvelope,resampleSimsonEnvelope} from './simson-envelope.ts';
import {reyeComplex} from '../line-geometry/quadratic.ts';
import {inversePedal,resampleInversePedal} from './inverse-pedal.ts';
import {planeImage,resampleIsogonal} from './isogonal-plane.ts';
import {previewSteiner} from './steiner-preview.ts';
import {previewQuartic} from './tet-quartics.ts';

type Evaluate=ToolSpecification['evaluate'];
const simson:Evaluate=(d,[frame],kernel)=>planeImage(d,frame.points,['0','0','0','1'],kernel);

export function featureLoci(library:LibraryImport):ExtensionTool[]{
  const tools:ExtensionTool[]=[];
  function add(command:string,label:string,description:string,evaluate:Evaluate,
    options:{extra?:'point'|'sphere';parameter?:string;kind?:'curve'|'lineFamily';resample?:ToolSpecification['resample']}={}){
    for(const vertices of [false,true]){
      const parameter=options.parameter;
      tools.push({library,id:command+(vertices?'Points':''),command,label,description,group:'tetrahedron',
        kind:options.kind??'surface',
        inputs:[...(vertices?Array(4).fill('point'):['tetrahedron']),...(options.extra?[options.extra]:[])],
        ...parameter&&{fields:[parameter],scalars:1,defaults:[command==='ReyeComplex'?'-1':'0']},
        resample:metadataOnly||options.kind==='lineFamily'?undefined:options.resample??previewQuartic,
        evaluate:metadataOnly?undefined:!vertices?evaluate:(d,inputs,kernel)=>{
          const points=checkedFrame(inputs.slice(0,4),kernel);
          return evaluate(d,[{kind:'tetrahedron',points},...inputs.slice(4)],kernel);
        }});
    }
  }
  add('SimsonWallace','Simson-Wallace 三次曲面',
    '动点向四个面所在平面作正交投影, 四个垂足共面. 这也是垂足四面体体积为零的轨迹. 等角共轭有定义时, 共轭点在无穷远平面上.',
    simson,{resample:resampleIsogonal});
  add('PedalVolumeCubic','垂足四面体等体积三次曲面',
    '动点在四个面上的垂足按对顶点顺序组成四面体. 滑动条控制其有向体积, 与原四面体同向取正, 反向取负. 取零时四个垂足共面.',
    pedalVolume,{resample:resamplePedal,parameter:'垂足四面体有向体积'});
  add('PedalOrthocentricQuartic','垂足四面体成为垂心四面体的椭圆四次曲线',
    '从动点向四个面所在平面作垂线, 使四个垂足组成的四面体三组对棱分别垂直. 一般为两张二次曲面相交的椭圆四次曲线. 正四面体时退化为四条中线.',
    pedalOrthocentric,{kind:'curve',resample:resamplePedal});
  add('SteinerQuartic','Steiner 四次曲面',
    '先选四面体, 再选一个不在任何面上的点 P 作为三重点. 三条二重直线交于 P, 四面各与曲面沿一条圆锥曲线相切. P 为重心时, 六个棱中点为夹点.',
    steinerQuartic,{extra:'point',resample:previewSteiner});
  add('DesmicQuartic','Desmic 四次曲面束',
    '滑动条控制曲面束参数 λ. 一般成员在六个棱中点和六个棱方向的无穷远点有二重点, 包含各面的三条中位线与无穷远直线. λ 取 8 或 -8 时分解为四个平面.',
    desmicQuartic,{parameter:'λ'});
  add('ReflectionSphereQuintic','四面反射共球五次曲面',
    '先选四面体, 再选一个有限点 Q. 动点关于四个面所在平面的镜像与 Q 共球. 四个镜像确定唯一球时, 球心是动点的等角共轭点. 曲面也包含共面极限.',
    reflectionSphere,{extra:'point',resample:resamplePedal});
  add('SteinerInversePedal','过重心的球与 Steiner 内接椭球相切的十次曲面',
    '以四面体重心 G 和动点 D 为直径两端作球, 使球与 Steiner 内接椭球相切. D 的轨迹为该椭球关于 G 的逆垂足曲面. 正四面体时退化为球面.',
    inversePedal,{resample:resampleInversePedal});
  add('PedalSphereTangentOctic','垂足球与给定球相切的八次曲面',
    '先选四面体, 再选一个球. 动点在四个面所在平面上的垂足确定一个球, 使它与所选球内切或外切. 等角共轭点共用垂足球, 因此轨迹在等角共轭下不变.',
    pedalSphereTangent,{extra:'sphere',resample:resamplePedal});
  add('SimsonEnvelope','Simson-Wallace 平面包络',
    '动点沿 Simson-Wallace 三次曲面运动, 它在四个面上的垂足共面. 这些平面在各自的接触点处与包络相切, 法向由动点的无穷远等角共轭点给出.',
    simsonEnvelope,{resample:resampleSimsonEnvelope});
  add('ReyeComplex','Reye 四面体二次线丛',
    '直线与四个面所在平面的交点按对顶点顺序排列, 交比恒为 λ. 滑动条初值 -1 对应调和分离. 在直线空间中可查看实截面并预览成员直线.',
    reyeComplex,{kind:'lineFamily',parameter:'交比 λ'});
  tools.push({library,id:'WeddleQuartic',command:'WeddleQuartic',group:'quartic',kind:'surface',
    label:'Weddle 四次曲面',inputs:Array(6).fill('point'),
    description:'选择六个点, 任意四点不共面. 构造经过这六点的二次锥面的顶点轨迹, 包含六点的两两连线和互补三点组确定的两平面的交线.',
    evaluate:metadataOnly?undefined:weddleQuartic,resample:metadataOnly?undefined:previewQuartic});
  return tools;
}

export function fixedFrameSurface(library:LibraryImport,kind:'SteinerInversePedal'|'SimsonEnvelope'):ToolSpecification{
  const envelope=kind==='SimsonEnvelope';
  return {reference:{package:library.package,version:library.version,name:'Fixed'+kind},
    inputs:[],output:'surface',domain:'冻结的四面体标架',degeneracy:'要求四个不共面的有限实点',
    guarantee:'exact-supported-field',resample:envelope?resampleSimsonEnvelope:resampleInversePedal,
    literalFrom:v=>{
      const source=envelope?v.simsonEnvelope:v.steinerInversePedal;
      return source?{literal:source.frame.flat()}:undefined;
    },
    evaluate:guarded((d,_,kernel)=>{
      const a=d.parameters.literal;
      if(a?.length!==16)return {status:'invalid',reason:'需要完整四面体标架'};
      const points=[0,4,8,12].map((i):HomogeneousInput=>[a[i],a[i+1],a[i+2],a[i+3]]);
      return (envelope?simsonEnvelope:inversePedal)(d,[{kind:'tetrahedron',points}],kernel);
    })};
}
