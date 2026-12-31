import type {ConstructionDefinition,Equation,GeometryValue} from '@projective3d/contracts';
import {geometrySet,geometryValue,normalizeExpression,type AlgebraValue} from '@projective3d/basic/algebra';
import {equationOf,equationsOf,parseEquation,reframeIdeal,Ring,withRingBudget,worldEquation} from '@projective3d/library';
import type {FormulaRow} from './algebraDocument.ts';
import type {Drawing} from './algebraGeometry.ts';

const keys={Equation:'__equation',Equations:'__equations',FrameValue:'__agframe',Coordinates:'__coordinates',MatrixValue:'__matrix'};
export function pullOperation(d:ConstructionDefinition){
  if(d.internal)return;
  switch(d.kind){
    case 'point':return 'Coordinates';
    case 'curve':case 'circle':case 'line':return 'Equations';
    case 'matrix':return 'MatrixValue';
    case 'surface':case 'quadric':case 'plane':case 'sphere':return 'Equation';
    case 'metric':return 'MetricValue';
    case 'tensor':return 'TensorValue';
    case 'scalar':return d.tool.name==='Slider'?'SliderValue':undefined;
  }
}

// A direct four-vertex construction may coincide with a named frame, but
// only an actual, unique frame dependency may be bound by ID.
function frameSource(d:ConstructionDefinition,drawing:Drawing,frame:Equation['frame']){
  if(!frame)return;
  const candidates=d.inputs.filter(id=>{
    const source=drawing.results.get(id);
    return source?.status==='valid'&&source.value.kind==='tetrahedron'&&
      JSON.stringify(source.value.points)===JSON.stringify(frame);
  });
  return candidates.length===1?candidates[0]:undefined;
}
function validateFrame(frame:GeometryValue['points']){
  if(frame?.length!==4)throw new Error('标架需要四个顶点');
  // The same bounded inverse check as Reframe, with no generators to move.
  reframeIdeal(new Ring([...'xyzw']),[],frame);
}
function exactFrame(v:GeometryValue){
  if(v.kind!=='tetrahedron'||v.approximate||v.precision&&v.precision.tier!=='exact'||v.symbolic||v.symbolicComplex)
    throw new Error('需要精确四面体标架');
  validateFrame(v.points);
  return v.points;
}

function curveValue(d:ConstructionDefinition,v:GeometryValue,drawing:Drawing){
  if(v.approximate||v.precision&&v.precision.tier!=='exact'||v.symbolic||v.symbolicComplex||v.symbolicMatrix||
    v.regionDomain||v.regionEmpty||v.extent==='ray'||v.extent==='segment')throw new Error('需要完整的精确射影曲线');
  let original=v.equations;
  // ImplicitTwistedCubic verifies all three equations, but its result
  // exposes a parametrization. Recover the literal inputs in creation order.
  const cubic=v.cubic&&d.tool.package==='projective3d.basic'&&/^(?:Bary)?ImplicitTwistedCubic$/.test(d.tool.name);
  if(cubic){
    if(d.parameters.expressions||d.parameters.scalars?.length!==3)throw new Error('无法取回扭三次曲线的三条原式');
    let frame:Equation['frame'];
    if(d.tool.name.startsWith('Bary')){
      const source=drawing.results.get(d.inputs[0]);
      if(source?.status!=='valid')throw new Error('标架不可用');
      frame=exactFrame(source.value);
    }
    original=d.parameters.scalars.map(text=>parseEquation(text,frame));
  }else if(v.parameterMap)throw new Error('需要隐式方程组');
  else if(!original&&v.kind==='line')original=equationsOf(v);
  else if(original?.length===1&&v.plane&&original[0].degree>1)
    original=[equationOf({kind:'plane',points:[],coordinates:v.plane}),original[0]];
  else if(!original&&v.plane&&v.coefficients?.length===10){
    original=[equationOf({kind:'plane',points:[],coordinates:v.plane}),
      equationOf({kind:'quadric',points:[],coefficients:v.coefficients})];
  }
  if(!original||original.length<2)throw new Error('需要完整的曲线方程组');
  if(original.length>80)throw new Error('曲线方程数超出预算');
  for(const e of original){
    if(e.frame&&!cubic)validateFrame(e.frame);
    if(e.terms.some(t=>t.coefficient.length>2470||!/^-?\d+(?:\/[1-9]\d*)?$/.test(t.coefficient)))
      throw new Error('曲线需要有理实系数');
  }
  const frame=original[0].frame;
  const same=original.every(e=>JSON.stringify(e.frame)===JSON.stringify(frame));
  const frameId=same?frameSource(d,drawing,frame):undefined;
  const forms=same?[...original]:original.map(worldEquation);
  const value=geometrySet(forms,frameId);
  return {...value,originalEquations:original,carrierPlane:forms.find(e=>e.degree===1),verifiedCubic:!!cubic};
}
export function pullCommand(d:ConstructionDefinition,name:string){
  const operation=pullOperation(d);
  if(operation&&!/[,()]/.test(d.name))return name+':='+operation+'('+d.name+')';
}

export function pullFormula(input:string,drawing?:Drawing,saved?:FormulaRow){
  if(input.length>16384||!/(?:Equation|Coordinates|MatrixValue|FrameValue)/.test(input))return;
  const match=/^(?:([a-zA-ZΑ-Ωα-ωϕϵϑϱ][a-zA-ZΑ-Ωα-ωϕϵϑϱ0-9]*(?:_\d+)*)\s*:=\s*)?(Equations?|Coordinates|MatrixValue|FrameValue)\s*\(\s*([^,()]+?)\s*\)\s*=?$/u.exec(normalizeExpression(input));
  if(!match)return;
  const [,name,operation,label]=match,key=keys[operation as keyof typeof keys];
  const d=drawing?.definitions.find(item=>(operation==='FrameValue'?!item.internal&&item.kind==='tetrahedron':pullOperation(item)===operation)&&
    (saved?item.id===saved.bindings?.[key]:item.name===label));
  if(!drawing||!d)return {name,error:'请重新选择几何对象'};
  if(drawing.pending)return {name,error:'等待几何更新'};
  const result=drawing.results.get(d.id);
  if(drawing.error||result?.status!=='valid'||result.value.kind!==d.kind)return {name,error:d.name+' 暂不可用'};
  try{
    const value:AlgebraValue=operation==='Equations'?withRingBudget(()=>curveValue(d,result.value,drawing)):
      operation==='FrameValue'?{kind:'coordinateFrame',classical:true,frameId:d.id,frame:exactFrame(result.value),display:d.name}:
      geometryValue(result.value);
    if(operation==='Coordinates'){
      value.pointId=d.id;
      value.pointName=d.name;
    }else if(operation==='MatrixValue')value.matrixId=d.id;
    else if(operation==='Equation')value.frameId=frameSource(d,drawing,(value.equation as Equation).frame);
    return {name,value,operation,bindings:{[key]:d.id}};
  }catch(error){
    return {name,error:error instanceof Error?error.message:'精确几何值不可用'};
  }
}
