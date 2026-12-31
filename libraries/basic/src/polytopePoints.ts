import type {GeometryValue,ObjectKind,ToolSpecification} from '@projective3d/contracts';
import {basicLibrary,complexLiteral,compute,guarded,output,type ConstructionRegistry} from '@projective3d/library';
import {dynamic} from './dynamic.ts';

export function registerPolytopePoints(registry:ConstructionRegistry){
  function add(name:string,inputs:ObjectKind[],edge=false){
    const slots=edge?1:2;
    const evaluate:ToolSpecification['evaluate']=guarded((d,values,kernel)=>{
      const scalars=d.parameters.scalars?.map(complexLiteral);
      if(scalars?.length!==slots)return {status:'invalid',reason:edge?'请输入一个棱参数':'请输入两个平面参数'};
      if(values.some(v=>v.approximate||v.kind==='point'&&!v.coordinates))
        return {status:'unsupported',reason:'辅助点需要精确的有限顶点'};
      const points=values[0].kind==='polygon'?values[0].points.slice(0,3):values.map(v=>v.coordinates!);
      if(points.length!==slots+1)return {status:'invalid',reason:'缺少辅助顶点'};
      // Reject ideal anchors before PointOnPatch or PointOnLine can
      // switch to the free-coordinate or direction chart. Both tools
      // require fixed affine parameters in the original vertex order.
      for(const point of points)compute(kernel,{protocolVersion:1,op:'affine-real',point});
      const result=compute(kernel,edge?
        {protocolVersion:1,op:'construct',tool:'PointOnLine',lines:[[points[0],points[1]]],extent:'segment',scalars}:
        {protocolVersion:1,op:'construct',tool:'PointOnPatch',points,scalars}) as GeometryValue;
      return output(kernel,result);
    });
    registry.register(dynamic({
      reference:{package:basicLibrary.package,version:basicLibrary.version,name},inputs,output:'point',evaluate,
      guarantee:'exact-supported-field',
      domain:edge?'Finite segment, 0 <= t <= 1':'Affine plane of the first three ordered finite vertices',
      degeneracy:edge?'Coincident endpoints or parameter outside the segment':'Collinear or coincident anchors'
    },slots));
  }
  add('EdgePoint',['point','point'],true);
  add('PolygonPoint',['point','point','point']);
  add('PointOnPolygon',['polygon']);
}
