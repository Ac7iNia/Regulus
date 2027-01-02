import {imageEvaluator} from './locus-image.ts';
import {worldEquation} from './common-surface.ts';
import {algebraEvaluator} from './algebra.ts';
import type { ExactComplexInput, GeometryValue, KernelRequest, LibraryImport, ObjectKind, ToolSpecification } from '@projective3d/contracts';
import type { ConstructionRegistry } from './index.ts';
import {mapEvaluator} from './homogeneous-map.ts';
import { compute, guarded, output } from './geometry.ts';

export type ToolGroup='sphereGeometry'|'differential'|'symmetry'|'lineGeometry'|'linear'|'command'|'numeric'|'equation'|'point'|'line'|'plane'|'sphere'|'conic'|'quadric'|'cubic'|'quartic'|'circle'|'polyhedron'|'polytopes'|'intersection'|'projective'|'polarity'|'tetrahedron'|'tetraTransform'|'spaceCurve'|'ellipticQuartic'|'twistedCubic'|'triangle';
export interface ToolDescriptor {
  /** Projective relations distinguish the source from the target, even for mixed inputs. */
  projectiveRelation?:boolean;
  acceptsNumeric?:boolean;
  id:string; label:string; group:ToolGroup; kind:ObjectKind; inputs:readonly ObjectKind[]; command:string;
  scalars?:number; defaultRegion?:'patch'|'full'|'half'; description?:string;
  library?:LibraryImport; fields?:readonly string[]; defaults?:readonly string[];
  /** A one-based branch index can be omitted to emit every branch at once. */
  branches?:readonly string[];
}
export interface ExtensionTool extends ToolDescriptor {
  evaluate?:ToolSpecification['evaluate'];
  retryNumeric?:ToolSpecification['retryNumeric'];
  resample?:ToolSpecification['resample'];
  acceptsPreview?:boolean;
  library:LibraryImport; description:string; algebra?:'system'|'section'|'implicit'|'pair'|'extract'|'common'; mapChart?:'world'|'tetrahedron';
}
// World and barycentric charts expose the same conversions. The frame is
// always an explicit dependency of a barycentric definition, even if inferred.
export function geometryMatrixTools(library:LibraryImport,bary:boolean):ExtensionTool[]{
  const conversions:[string,string,ObjectKind,ObjectKind][]=[
    ['PointMatrix','点坐标列','point','matrix'],
    ['PointFromMatrix','坐标列确定的点','matrix','point'],
    ['PlaneMatrix','平面系数列','plane','matrix'],
    ['LineMatrix','Plücker 矩阵','line','matrix'],
    ['QuadricMatrix','二次型矩阵','quadric','matrix'],
    ['SphereMatrix','球面矩阵','sphere','matrix'],
    ['PlaneFromMatrix','系数列确定的平面','matrix','plane'],
    ['LineFromMatrix','矩阵确定的直线','matrix','line'],
    ['QuadricFromMatrix','矩阵确定的二次曲面','matrix','quadric'],
  ];
  return conversions.flatMap(([op,title,input,kind])=>{
    const command=(bary?'Bary':'')+op,label=(bary?'重心':'')+title;
    const descriptor:ExtensionTool={library,id:command,command,label,description:label,group:'command',kind,
      inputs:bary?['tetrahedron',input]:[input]};
    return bary?[{...descriptor,id:command+'Points',inputs:['point','point','point','point',input]},descriptor]:[descriptor];
  });
}
// Active maps have their own definitions. A numeric matrix alone has no chart.
export function transformationTools(library:LibraryImport,bary:boolean):ExtensionTool[]{
  return transformationDescriptors(library,bary,imageEvaluator);
}
// Passing no evaluator keeps the UI catalog independent of image sampling.
export function transformationDescriptors(library:LibraryImport,bary:boolean,images?:typeof imageEvaluator):ExtensionTool[]{
  const targets=[['point','点'],['line','直线'],['plane','平面'],['quadric','二次曲面'],['sphere','球'],['curve','曲线'],['surface','曲面'],['circle','圆']] as const;
  const frameTools:ExtensionTool[]=[];
  for(const [op,label,n] of [['ProjectiveFrame','五点射影标架',5],['Projectivity','五对点的射影变换',10]] as const){
    const id=(bary?'Bary':'')+op,points=Array<ObjectKind>(n).fill('point');
    const tool:ExtensionTool={id,command:id,library,group:'command',label:(bary?'重心':'')+label,kind:'matrix',
      description:n===5?'前四点确定列方向, 第五点确定相对尺度.':'先给出原像五点, 再按对应顺序给出像五点. 每组中任意四点不共面.',
      inputs:bary?['tetrahedron',...points]:points};
    if(bary)frameTools.push({...tool,id:id+'Points',inputs:['point','point','point','point',...points]});
    frameTools.push(tool);
    const columnCount=n/5,lists=Array<ObjectKind>(columnCount).fill('list');
    const fromLists:ExtensionTool={...tool,id:id+'Lists',label:tool.label+' (有序列表)',
      inputs:bary?['tetrahedron',...lists]:lists,
      evaluate:!images?undefined:(_,inputs,kernel)=>{
        const groups=inputs.slice(-columnCount);
        if(groups.some(v=>v.list?.element!=='point'||v.list.items.length!==5))
          return {status:'invalid',reason:'每个列表须按顺序给出五个点'};
        const values=[...inputs.slice(0,-columnCount),...groups.flatMap(v=>v.list!.items)];
        return output(kernel,compute(kernel,geometryRequest(id,values)) as GeometryValue);
      }};
    if(bary)frameTools.push({...fromLists,id:id+'PointsLists',inputs:['point','point','point','point',...lists]});
    frameTools.push(fromLists);
  }
  return frameTools.concat(targets.flatMap(([input,name])=>{
    const id=(bary?'Bary':'')+'Transform'+input[0].toUpperCase()+input.slice(1);
    const descriptor:ExtensionTool={id,command:id,library,group:'command',label:name+'的射影像',
      kind:input==='sphere'?'quadric':input==='circle'?'curve':input,
      evaluate:!images?undefined:input==='curve'||input==='surface'||input==='circle'?images(bary):undefined,description:'由可逆四阶矩阵确定的射影变换.',
      inputs:bary?['tetrahedron','matrix',input]:['matrix',input]};
    return bary?[{...descriptor,id:id+'Points',inputs:['point','point','point','point','matrix',input]},descriptor]:[descriptor];
  }));
}
export const sameLibrary=(a:Pick<LibraryImport,'package'|'version'>,b:LibraryImport)=>a.package===b.package&&a.version===b.version;

export function exactConicForm(carrier:GeometryValue){
  let plane=carrier.plane,coefficients=carrier.coefficients;
  if(carrier.kind==='curve'&&!carrier.conic){
    const eqs=carrier.equations?.map(worldEquation);
    const p=eqs?.find(e=>e.degree===1),q=eqs?.find(e=>e.degree===2);
    if(!p||!q||eqs?.length!==2)throw {status:'unsupported',reason:'expected exact conic'};
    const entry=(terms:typeof q.terms,key:string)=>terms.find(t=>t.powers.join('')===key)?.coefficient??'0';
    plane=['1000','0100','0010','0001'].map(key=>entry(p.terms,key)) as [string,string,string,string];
    coefficients=['2000','0200','0020','0002','1100','1010','1001','0110','0101','0011'].map(key=>entry(q.terms,key));
  }
  if(!plane||!coefficients)throw {status:'unsupported',reason:'expected exact conic'};
  return {plane,coefficients};
}

export function geometryRequest(tool:string, inputs:readonly GeometryValue[], scalars:readonly ExactComplexInput[]=[]):Extract<KernelRequest,{op:'construct'}> {
  if(tool==='CrossRatio'||tool==='Pole'||tool==='PolarLine'){
    const carrier=inputs.find(x=>x.kind==='circle'||x.kind==='curve');
    if(carrier){
      if(tool==='CrossRatio'&&carrier.cubic)return {protocolVersion:1,op:'construct',tool:'CubicCrossRatio',coefficients:carrier.cubic.entries,
        points:inputs.filter(x=>x.kind==='point').map(x=>x.coordinates!)};
      const {plane,coefficients}=exactConicForm(carrier);
      return {protocolVersion:1,op:'construct',tool:tool==='CrossRatio'?tool:'ConicPolarity',planes:[plane],coefficients,
        points:inputs.filter(x=>x.kind==='point').map(x=>x.coordinates!),
        lines:inputs.flatMap(v=>v.kind==='line'||v.kind==='segment'?[[v.points[0],v.points[1]] as const]:[])};
    }
  }
  return {
    protocolVersion:1,op:'construct',tool,scalars,
    points:inputs.flatMap(v=>v.kind==='tetrahedron'||v.kind==='triangle'?v.points:v.kind==='point'?[v.coordinates!]:[]),
    ...(inputs.some(v=>v.matrix)&&{matrices:inputs.flatMap(v=>v.matrix?[v.matrix]:[])}),
    ...(inputs.some(v=>v.vector)&&{vectors:inputs.flatMap(v=>v.vector?[v.vector]:[])}),
    lines:inputs.flatMap(v=>v.kind==='line'||v.kind==='segment'?[[v.points[0],v.points[1]] as const]:[]),
    planes:inputs.flatMap(v=>v.kind==='plane'?[v.coordinates!]:[]),
    coefficients:inputs.find(v=>v.kind==='sphere'||v.kind==='quadric')?.coefficients,
  };
}
export function complexLiteral(value:string):ExactComplexInput {
  if(!/^Complex\(.*\)$/i.test(value))return value;
  // An isolated generator can contain coefficient lists in either component.
  let depth=0;
  for(let i=8;i<value.length-1;i++){
    if(value[i]==='(')depth++;
    if(value[i]===')')depth--;
    if(value[i]===','&&depth===0)return [value.slice(8,i).trim(),value.slice(i+1,-1).trim()];
  }
  return value;
}

// Every overload has a stable qualified reference, even when the command is shared.
export function registerGeometryTools(registry:ConstructionRegistry, tools:readonly ExtensionTool[],decorate:(tool:ToolSpecification)=>ToolSpecification=tool=>tool){
  for(const t of tools){
    const {package:pkg,version}=t.library;
    registry.register(decorate({
      reference:{package:pkg,version,name:t.id},output:t.kind,inputs:[...t.inputs],
      retryNumeric:t.retryNumeric,
      resample:t.resample,
      domain:t.description,degeneracy:'Exact rank, domain and common field checks',guarantee:t.mapChart||t.algebra?'symbolic-polynomial':'exact-supported-field',
      acceptsNumeric:t.acceptsNumeric,
      acceptsPreview:t.acceptsPreview||t.algebra==='system'||t.algebra==='pair'||t.algebra==='section',
      evaluate:t.evaluate?guarded(t.evaluate):t.algebra?algebraEvaluator(t):t.mapChart?mapEvaluator(t.mapChart,t.kind==='surface'):guarded((definition,inputs,kernel)=>{
        const values=definition.parameters.scalars??[];
        if(values.length!==(t.scalars??0))return{status:'invalid',reason:'数值参数数量不匹配'};
        const request=geometryRequest(t.command,inputs,values.map(complexLiteral));
        const value=compute(kernel,request) as GeometryValue;
        return output(kernel,value.kind==='line'?{...value,extent:definition.parameters.extent??'line'}:value);
      })
    }));
  }
}
