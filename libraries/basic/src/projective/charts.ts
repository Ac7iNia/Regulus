import {metadataOnly} from '../descriptor-mode.ts';
import type {ExactComplexInput,GeometryValue as Value,KernelPort,LibraryImport,ObjectKind} from '@projective3d/contracts';
import {compute,geometryRequest,output,type ExtensionTool} from '@projective3d/library';

const objects=[
  ['Point','点','point'],['Plane','平面','plane'],['Line','直线','line'],
  ['Quadric','二次曲面','quadric'],['Sphere','球面','sphere']
] as const;
const column=(data:readonly ExactComplexInput[]):Value=>({kind:'matrix',points:[],matrix:{entries:data.map(v=>[v]),dimension:0}});
const bad=(reason:string)=>({status:'invalid' as const,reason});
function chart(v:Value){
  return !!v.matrix&&!v.matrix.dimension&&v.matrix.entries.length===4&&v.matrix.entries[0].length===4;
}

// H maps local columns to world columns. A passive change of coordinates
// acts on the same tensors as an active projectivity with the inverse map.
// Only the local affine chart divides by coordinate four.
function evaluate(command:string,target:string,values:readonly Value[],kernel:KernelPort){
  const [h,x]=values;
  const call=(tool:string,...inputs:Value[])=>compute(kernel,geometryRequest(tool,inputs)) as Value;
  const done=(v:Value)=>output(kernel,v);
  if(!chart(h))return bad('射影标架需要无量纲可逆四阶矩阵');
  if(command==='ChartChange'){
    if(!chart(x))return bad('目标标架需要无量纲可逆四阶矩阵');
    const from=call('TransformMatrix',h),to=call('TransformInverse',x);
    return done(call('TransformMatrix',call('MatrixMultiply',to,from)));
  }
  if(command==='ChartInfinity'){
    const world=call('PlaneFromMatrix',column(['0','0','0','1']));
    return done(call('TransformPlane',h,world));
  }
  if(command==='Coordinates'||command==='AffineCoordinates'){
    const local=call('Transform'+target,call('TransformInverse',h),x);
    const data=call((target==='Sphere'?'Quadric':target)+'Matrix',local);
    if(command==='Coordinates')return done(data);
    const [a,b,c,w]=data.matrix!.entries.flat();
    if(typeof w==='string'?w==='0':w[0]==='0'&&w[1]==='0')
      return bad('点在此标架的无穷远平面上, 请用 Coordinates 读取齐次坐标');
    return done(call('MatrixMultiply',column([a,b,c]),call('MatrixInverse',column([w]))));
  }
  let data=x;
  if(!x.matrix||x.matrix.dimension)return bad('局部坐标请用无量纲矩阵');
  // A 3-column is an affine triple. Keep genuine homogeneous zeros in W.
  if(target==='Point'&&x.matrix.entries.flat().length===3)data=column([...x.matrix.entries.flat(),'1']);
  const local=call(target+'FromMatrix',data);
  return done(call('Transform'+target,h,local));
}

export function chartTools(library:LibraryImport):ExtensionTool[]{
  const tools:ExtensionTool[]=[];
  function add(command:string,target:string,label:string,kind:ObjectKind,inputs:ObjectKind[],description:string){
    tools.push({library,id:command==='Coordinates'?command+target:command,command,label,kind,inputs,
      group:'command',description,evaluate:metadataOnly?undefined:(d,values,kernel)=>d.parameters.scalars?.length?
        bad('只需标架和指定对象'):evaluate(command,target,values,kernel)});
  }
  for(const [target,title,input] of objects){
    add('Coordinates',target,title+'的标架坐标','matrix',['matrix',input],
      '以世界标架矩阵 H 的列为基, 读取'+title+'的齐次表示.');
    if(input!=='sphere')add('Chart'+target,target,'标架中的'+title,input,['matrix','matrix'],
      '将局部'+title+'坐标转换到世界标架.'+(input==='point'?' 三分量按仿射坐标, 四分量按齐次坐标.':''));
  }
  add('AffineCoordinates','Point','仿射片中的坐标','matrix',['matrix','point'],'在指定标架中用第四分量归一化, 返回三个局部坐标.');
  add('ChartInfinity','','标架的无穷远平面','plane',['matrix'],'给出局部第四分量为零的世界平面.');
  add('ChartChange','','标架间换基矩阵','matrix',['matrix','matrix'],'依次给出源标架 H 和目标标架 K, 返回与 K⁻¹H 成比例的换基矩阵.');
  return tools;
}
