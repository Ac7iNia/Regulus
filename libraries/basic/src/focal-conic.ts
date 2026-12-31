import {mathLimits} from '@projective3d/contracts';
import type {ConstructionResult,GeometryValue,HomogeneousInput,KernelPort,NumericMode} from '@projective3d/contracts';
import {checkedConstruction,compute,geometryRequest,output,precisionLimit} from '@projective3d/library';
import {numericConic,numericLandmark} from './numeric-conic.ts';

// A focal construction already gives both foci and their axis. Recovering
// them by diagonalizing the expanded algebraic form can introduce several
// unnecessary extensions and exceed the kernel's input size on readback.
type Source={id:string;inputs:readonly GeometryValue[]};
const sources=new WeakMap<GeometryValue,Source>();
export function keepFocalInputs(result:ConstructionResult,id:string,inputs:readonly GeometryValue[]){
  if(result.status==='valid'&&result.value.conic?.rank===3&&['Ellipse','Hyperbola','Parabola'].includes(id))
    sources.set(result.value,{id,inputs});
  return result;
}

// For an isolated algebraic root, dividing a finite vertex by its first
// coordinate can expand a small radical into an unreadable field inverse.
// Evaluate all three entries together (including the kernel's common-field
// check), keeping the exact affine representative with W=1 instead.
function affineLandmark(kernel:KernelPort,vertex:boolean,x:string[],y:string[],z:string[],
  parameter:string,footParameter:string):ConstructionResult|undefined{
  const position=(offset:boolean):HomogeneousInput|undefined=>{
    const t=offset?'(('+parameter+')+('+footParameter+'))':parameter;
    const entries=x.map((u,i)=>'('+u+')+(('+y[i]+')-('+u+'))*('+t+')'+(offset?'+(('+u+')-('+z[i]+'))':''));
    if(entries.some(s=>s.length>mathLimits.scalar))return;
    const [a,b,c]=compute(kernel,{protocolVersion:1,op:'affine-real',point:[entries[0],entries[1],entries[2],'1']}) as string[];
    if([a,b,c].some(s=>s.length>mathLimits.scalar))return;
    return [[a,'0'],[b,'0'],[c,'0'],['1','0']];
  };
  const anchor=position(false);
  if(!anchor)return;
  if(vertex)return output(kernel,{kind:'point',coordinates:anchor,points:[anchor],multiplicity:1});
  // Point(l,t) depends on the ordered basis. Keep the old ParallelLine
  // direction foot(P,AB)-P, not merely a proportional line equation.
  const other=position(true);
  if(!other)return;
  const line=[anchor,other] as const;
  const {plucker}=compute(kernel,{protocolVersion:1,op:'line',line,normalize:false}) as GeometryValue;
  return output(kernel,{kind:'line',points:line,plucker,extent:'line'});
}

function direct({id,inputs}:Source,command:string,branch:string,kernel:KernelPort):ConstructionResult{
  const [a,b,p]=inputs;
  const op=(tool:string,values:GeometryValue[],scalars:string[]=[])=>compute(kernel,geometryRequest(tool,values,scalars)) as GeometryValue;
  const point=({coordinates}:GeometryValue)=>output(kernel,{kind:'point',coordinates,points:[coordinates!],multiplicity:1});
  const midpoint=(x:GeometryValue,y:GeometryValue)=>point(compute(kernel,{
    protocolVersion:1,op:'midpoint',a:x.coordinates!,b:y.coordinates!
  }) as GeometryValue);
  if(id==='Parabola'){
    if(command==='Center'||branch!=='1')return {status:'invalid',reason:command==='Center'?'抛物线没有有限中心':'抛物线只有一个分支, 请使用 1'};
    if(command==='Focus')return point(b);
    if(command==='Directrix')return output(kernel,{kind:'line',extent:'line',points:a.points});
    return midpoint(b,op('Foot',[b,a]));
  }
  if(command==='Center')return midpoint(a,b);
  const affine=(v:GeometryValue)=>compute(kernel,{protocolVersion:1,op:'affine-real',point:v.coordinates!}) as string[];
  const real=(source:string)=>(compute(kernel,{protocolVersion:1,op:'real',source}) as {exact:string}).exact;
  const x=affine(a),y=affine(b);
  // Branch 1 points towards the first positive nonzero world component.
  // sqrt(t²)=t tests the exact sign even in a real algebraic extension.
  let positive=false;
  for(let i=0;i<3;i++){
    const delta=real('('+y[i]+')-('+x[i]+')');
    if(delta==='0')continue;
    positive=real('sqrt(('+delta+')^2)-('+delta+')')==='0';
    break;
  }
  const end=positive===(branch==='1');
  if(command==='Focus')return point(end?b:a);
  const z=affine(p);
  const squared=(u:string[],v:string[])=>'('+u.map((s,i)=>'(('+s+')-('+v[i]+'))^2').join('+')+')';
  const r=squared(x,z),s=squared(y,z),t=squared(x,y);
  const ratio='(('+r+'+'+s+(id==='Ellipse'?'+':'-')+'2*sqrt('+r+'*'+s+'))/'+t+')';
  const parameter='(1'+(end?'+':'-')+(command==='Vertex'?'sqrt'+ratio:ratio)+')/2';
  if([...x,...y,...z].some(entry=>entry.includes('alg('))){
    try{
      const projected='('+r+'-'+s+'+'+t+')/(2*'+t+')';
      const result=affineLandmark(kernel,command==='Vertex',x,y,z,parameter,projected);
      if(result?.status==='valid'&&result.display)return result;
    }catch(error){
      // A long affine expression may still fit the line construction.
      if(!error||typeof error!=='object'||!('status' in error)||error.status!=='unsupported')throw error;
    }
  }
  const axis:GeometryValue={kind:'line',extent:'line',points:[a.coordinates!,b.coordinates!]};
  const anchor=op('PointOnLine',[axis],[parameter]);
  if(command==='Vertex')return point(anchor);
  const perpendicular=op('PerpendicularLineLine',[p,axis]);
  return output(kernel,{...op('ParallelLine',[anchor,perpendicular]),extent:'line'});
}
export function retryFocalLandmark(command:string,value:GeometryValue,branch:string,kernel:KernelPort,mode?:NumericMode):ConstructionResult{
  const source=sources.get(value);
  if(!source)return {status:'unsupported',reason:'缺少圆锥曲线的焦点构造'};
  // The auxiliary chart is local, so propagate its error once here. The
  // evaluator sees only the original exact conic as a graph input.
  const chart=numericConic(source.id,source.inputs,kernel,8,10,mode);
  if(chart.status!=='valid'||chart.value.precision?.tier!=='certified-numeric')
    return {status:'unsupported',reason:'无法核验数值焦轴'};
  return checkedConstruction(numericLandmark(command,chart.value,branch,kernel,mode),[chart.value]);
}
export function focalLandmark(command:string,value:GeometryValue,branch:string,kernel:KernelPort,mode?:NumericMode){
  const source=sources.get(value);
  if(!source)return;
  try{
    return direct(source,command,branch,kernel);
  }catch(error){
    // Preserve the existing attached-point path. All ordinary exact
    // constructions defer the opt-in decision to the evaluator.
    if(!precisionLimit(error)||!source.inputs.some(v=>v.previewCarrierId))throw error;
    try{
      const attempt=retryFocalLandmark(command,value,branch,kernel,mode);
      if(attempt.status==='valid'&&attempt.value.precision?.tier==='certified-numeric')return attempt;
    }catch{/* Keep the original field-limit diagnostic. */}
    throw error;
  }
}
