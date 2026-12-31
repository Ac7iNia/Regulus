import type {GeometryValue,HomogeneousInput,ToolSpecification} from '@projective3d/contracts';
import {compute,geometryRequest,output} from '@projective3d/library';

type NamedFeature={command:string;name:string;detail:string;aliases:readonly string[]}&(
  |{kind:'line';through:readonly [number,number]}
  |{kind:'circle';center:number;on:'foot'|'vertex'|'midpoint'|'circumcenter'}
);

// The pairs identify the defining ETC centers. The line itself has a name,
// not a catalog number. Never insert temporary centers into the document.
export const namedFeatures:readonly NamedFeature[]=[
  {command:'EulerLine',name:'欧拉线',kind:'line',through:[2,3],aliases:['Euler line'],
    detail:'连接重心和外心. 垂心与九点圆心也在这条直线上. 等边三角形的欧拉线不唯一.'},
  {command:'NagelLine',name:'Nagel 线',kind:'line',through:[1,2],aliases:['Nagel line','纳格尔线'],
    detail:'连接内心和重心. 这条直线也经过 Nagel 点和 Spieker 圆心. 等边时不唯一.'},
  {command:'BrocardAxis',name:'Brocard 轴',kind:'line',through:[3,6],aliases:['Brocard axis','布罗卡轴'],
    detail:'连接外心和共轭重心. 这两点也是 Brocard 圆的一对直径端点. 等边时不唯一.'},
  {command:'SoddyLine',name:'Soddy 线',kind:'line',through:[1,7],aliases:['Soddy line','索迪线'],
    detail:'连接内心和 Gergonne 点. 内外两个 Soddy 圆心都在这条直线上. 等边时不唯一.'},
  {command:'Incircle',name:'内切圆',kind:'circle',center:1,on:'foot',aliases:['Incircle'],
    detail:'以内心为圆心, 以内心到任一边的距离为半径. 圆与三边都相切.'},
  {command:'Circumcircle',name:'外接圆',kind:'circle',center:3,on:'vertex',aliases:['Circumcircle'],
    detail:'以外心为圆心, 经过三角形的三个顶点.'},
  {command:'NinePointCircle',name:'九点圆',kind:'circle',center:5,on:'midpoint',aliases:['Nine-point circle','Euler circle','欧拉圆'],
    detail:'经过三边中点, 三条高的垂足和各顶点与垂心的中点. 圆心是外心与垂心的中点.'},
  {command:'BrocardCircle',name:'Brocard 圆',kind:'circle',center:182,on:'circumcenter',aliases:['Brocard circle','布罗卡圆'],
    detail:'以外心和共轭重心的连线段为直径. 等边时两个端点重合, 圆退化为一点.'}
];

export function featureEvaluator(feature:NamedFeature):ToolSpecification['evaluate']{
  return (d,inputs,kernel)=>{
    if(d.parameters.scalars?.length)return {status:'invalid',reason:'此作法只需要三点或一个三角形'};
    const center=(index:number)=>(compute(kernel,geometryRequest('TriangleCenter',inputs,[String(index)])) as GeometryValue).coordinates!;
    const same=(a:HomogeneousInput,b:HomogeneousInput)=>compute(kernel,{protocolVersion:1,op:'equivalent',a,b});
    if(feature.kind==='line'){
      const a=center(feature.through[0]),b=center(feature.through[1]);
      if(same(a,b))return {status:'invalid',reason:'两个特征点重合, '+feature.name+'不唯一'};
      return output(kernel,{kind:'line',points:[a,b],extent:'line'});
    }
    const origin=center(feature.center);
    const [a,b,c]=inputs[0].kind==='triangle'?inputs[0].points:inputs.map(v=>v.coordinates!);
    const plane=inputs[0].kind==='triangle'?inputs[0].coordinates!:
      (compute(kernel,{protocolVersion:1,op:'plane-through',points:[a,b,c]}) as GeometryValue).coordinates!;
    let on:HomogeneousInput;
    switch(feature.on){
      case 'vertex':on=a;break;
      case 'midpoint':
        on=(compute(kernel,{protocolVersion:1,op:'midpoint',a:b,b:c}) as GeometryValue).coordinates!;
        break;
      case 'foot':
        on=(compute(kernel,{protocolVersion:1,op:'construct',tool:'Foot',points:[origin],lines:[[b,c]]}) as GeometryValue).coordinates!;
        break;
      case 'circumcenter':
        on=center(3);
        if(same(origin,on))return {status:'invalid',reason:'外心与共轭重心重合, Brocard 圆退化为一点'};
    }
    return output(kernel,compute(kernel,{protocolVersion:1,op:'construct',tool:'CircleCenterPointPlane',
      points:[origin,on],planes:[plane]}) as GeometryValue);
  };
}
