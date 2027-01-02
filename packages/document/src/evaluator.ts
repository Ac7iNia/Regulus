import {propagateCertificate,acceptsValue,checkedConstruction,compatibleKind,represented,numericPaths} from '@projective3d/library';
import {mathLimits,type EvaluationTiming,type NumericCertificate,type SampledMap,type ToolSpecification} from '@projective3d/contracts';
import type {ParameterUpdate} from './parameter-updates.ts';
import {isolatedSurface} from './isolated-surface.ts';
import {followBranches} from './branches.ts';
import {frameCenter,focusInBounds,rangePoint,refocusSurface,sameSurfaceFocus,samplesParameter,samplesWindow,samplingBounds} from './bounds.ts';
import type { PointEditTask,PointEditReply,PointEditBuilder,BindPointTask, BindPointReply, FrameBindingBuilder, GeometryValue, DetachSlotTask, DetachSlotReply, DetachTask, DetachReply, IndependentBuilder, ConstructionDefinition, ConstructionResult, EvaluationReply, EvaluationTask, KernelPort } from '@projective3d/contracts';
import { DependencyGraph } from '@projective3d/graph';
import { PlaneFilter,ConstructionRegistry,conicPreview,implicitPreview,packWeightLift,parameterPreview,systemPreview,surfaceResolution,exactCrossings,exactSectionPoint } from '@projective3d/library';

type Accepted={
  hasIsolatedSurface:boolean;
  displayCenters:ReadonlySet<string>;
  revision:number;frameId?:string;byId:Map<string,ConstructionDefinition>;defaultStyles?:EvaluationTask['defaultStyles'];samplingRadius?:number;magnified?:boolean;surfaceFocus?:EvaluationTask['surfaceFocus'];
  graph:DependencyGraph;rank:Map<string,number>;tools:number;imports:EvaluationTask['imports'];
};
type SurfaceSample={equation:NonNullable<GeometryValue['equations']>[number];resolution:number;
  radius?:number;surfaceFocus?:EvaluationTask['surfaceFocus'];surfacePreview?:KernelPort['surfacePreview']};
type Meshless=Pick<Extract<ConstructionResult,{status:'valid'}>,'display'|'displayReason'>;
type Sampler=(job:SurfaceSample)=>Promise<SampledMap|Meshless|undefined>;
function needsFrameKernel(e:SurfaceSample['equation']){
  return e.frame?.some(p=>p.some(x=>typeof x!=='string'&&x[1]!=='0'||
    !/^[-+]?\d+(?:\/\d+)?$/.test(typeof x==='string'?x:x[0])));
}
function localMesh(mesh:SampledMap){
  // Preserve ordinary Array.map semantics locally without invoking the
  // iterator for every index of a large transferred triangle buffer.
  if(!(mesh.indices instanceof Uint32Array))return mesh;
  const packed=mesh.indices,indices=new Array<number>(packed.length);
  for(let i=0;i<packed.length;i++)indices[i]=packed[i];
  return {...mesh,indices};
}

const flows=new Set(['CutLocus','CutLocusRadius','ConjugatePoints','FirstConjugatePoint','ConjugateLocus','ConjugateLocusRadius','JacobiField','Geodesic','GeodesicCircle','GeodesicGrid','ParallelTransport','ParallelTransportField',
  'ExpMap','ExpMapZero','ProjectTangent','ProjectTangentSphere','ProjectTangentQuadric']);
function flowTool(d:ConstructionDefinition){
  return d.tool.package==='projective3d.basic'&&flows.has(d.tool.name);
}

// Analytic paths describe the source of a sampler. Their tessellation is
// not a mathematical output. Require the certificate on the attached value.
function meetsStrictTarget(v:GeometryValue,flow=false){
  if(represented(v))return true;
  const c=v.precision;
  if(!c)return (v.kind==='curve'||v.kind==='surface')&&!!numericPaths.get(v)?.analyticInputs;
  return c.tier==='certified-numeric'&&c.certified&&c.mode==='dd'&&
    (flow||Math.max(c.residual,c.errorBound)<=1e-28);
}

// The DD integrator checks its own method-specific local target. Its global
// error and conservation drift have separate limits after input propagation.
function combinedPrecision(inputs:readonly (NumericCertificate|undefined)[],local:NumericCertificate,flow:boolean){
  const result=propagateCertificate(inputs,local);
  if(!flow||result.certified||result.mode!=='dd'||result.tier!=='certified-numeric')return result;
  const checked=(c:NumericCertificate)=>c.tier==='certified-numeric'&&c.certified&&
    Number.isFinite(c.residual)&&c.residual>=0&&Number.isFinite(c.errorBound)&&c.errorBound>=0;
  if(checked(local)&&inputs.every(c=>!c||c.tier==='exact'||checked(c))&&
    result.residual<=1e-21&&result.errorBound<=1e-20)return {...result,certified:true};
  return result;
}

// A nonzero span is the relevant scale even for subnormal f32 samples.
// Only a constant coordinate can use the previous absolute tolerance,
// and even then a tiny nonzero offset must not disappear altogether.
function losesAxis(low:number,high:number,error:number){
  if(!error)return false;
  const scale=high===low?Math.min(Math.abs(low),1e-8):high-low;
  return error>scale*1e-6;
}

export class IncrementalEvaluator {
  // The evaluator, its last revision, and recentMeshes can all own the same
  // immutable mesh. Only freshly allocated outgoing storage is transferable.
  static prepareTransfer(source:EvaluationReply){
    const transfer:ArrayBuffer[]=[],copies=new Map<SampledMap,SampledMap>();
    function copy(map:SampledMap){
      const existing=copies.get(map);
      if(existing)return existing;
      // Copy directly from the indexed storage. A typed-array constructor
      // taking an ordinary array can first materialize its entire iterator.
      let vertices=map.preserveVertexPrecision?
        new Float64Array(map.vertices.length):new Float32Array(map.vertices.length);
      const normals=new Float32Array(map.normals.length),indices=new Uint32Array(map.indices.length);
      vertices.set(map.vertices);
      normals.set(map.normals);
      indices.set(map.indices);
      // Imported display coordinates outside f32 range retain their old
      // structured-clone representation instead of acquiring infinities.
      for(let i=0;i<vertices.length;i++)if(!Number.isFinite(vertices[i]))return map;
      for(let i=0;i<normals.length;i++)if(!Number.isFinite(normals[i]))return map;
      // Compare rounding with each axis span independently. A small
      // translated object can vanish in a direct f32 world-space upload.
      if(!map.preserveVertexPrecision&&!(map.vertices instanceof Float32Array)){
        for(let k=0;k<3;k++){
          let low=Infinity,high=-Infinity,error=0;
          for(let i=k;i<vertices.length;i+=3){
            const v=map.vertices[i];
            low=Math.min(low,v);high=Math.max(high,v);
            error=Math.max(error,Math.abs(v-vertices[i]));
          }
          // The global span can be almost entirely empty space between
          // remote components. Test the same rounding budget on each
          // side of that gap. Do not promote a whole connected mesh just
          // because a nearly repeated vertex rounds to its neighbour.
          let lost=losesAxis(low,high,error);
          if(!lost&&error>0&&high>low){
            const mid=(low+high)/2;
            let left=low,right=high,leftError=0,rightError=0;
            for(let i=k;i<vertices.length;i+=3){
              const v=map.vertices[i],delta=Math.abs(v-vertices[i]);
              if(v<mid){left=Math.max(left,v);leftError=Math.max(leftError,delta);}
              else{right=Math.min(right,v);rightError=Math.max(rightError,delta);}
              if(right-left<=(high-low)/2)break;
            }
            lost=right-left>(high-low)/2&&(losesAxis(low,left,leftError)||losesAxis(right,high,rightError));
          }
          // A midpoint partition cannot distinguish three evenly spaced
          // islands or two fine patches connected by very long triangles.
          // Compare the rounding loss to the full length of a real edge,
          // never to a tiny projection of a long edge or a gap between
          // primitives. The absolute guard exceeds one f32 step in the
          // usual [-128,128] sampling cube. Small translated models are
          // already covered by the two span checks above.
          if(!lost&&error>5e-6){
            const count=indices.length||vertices.length/3;
            const stride=normals.length===vertices.length?3:2;
            const offset=(i:number)=>3*(indices[i]??i);
            for(let j=0;j+stride<=count&&!lost;j+=stride){
              for(let i=0;i<(stride===3?3:1);i++){
                const a=offset(j+i),b=offset(j+(i+1)%stride);
                const width=map.vertices[a+k]-map.vertices[b+k];
                const delta=Math.abs(vertices[a+k]-vertices[b+k]-width);
                if(delta<=1e-5)continue;
                const length=Math.hypot(map.vertices[a]-map.vertices[b],
                  map.vertices[a+1]-map.vertices[b+1],map.vertices[a+2]-map.vertices[b+2]);
                if(delta>.001*length){lost=true;break;}
              }
            }
          }
          if(lost){
            vertices=new Float64Array(map.vertices.length);
            vertices.set(map.vertices);
            break;
          }
        }
      }
      // The same parameter interval can be revisited after a camera change.
      // Never detach chart data still owned by the evaluator or mesh cache.
      const parameters=map.curveParameters;
      const curveParameters=parameters&&{t:new Float64Array(parameters.t),power:new Float64Array(parameters.power)};
      const outgoing={...map,vertices,normals,indices,...curveParameters&&{curveParameters}};
      copies.set(map,outgoing);
      for(const array of [vertices,normals,indices])if(array.byteLength)transfer.push(array.buffer);
      if(curveParameters)transfer.push(curveParameters.t.buffer,curveParameters.power.buffer);
      return outgoing;
    }
    const results=source.results.map(([id,result])=>{
      if(result.status!=='valid'||!result.sampledMap&&!result.commonMap)return [id,result] as const;
      return [id,{...result,...result.sampledMap&&{sampledMap:copy(result.sampledMap)},
        ...result.commonMap&&{commonMap:copy(result.commonMap)}}] as const;
    });
    return {reply:{...source,results},transfer};
  }

  private planeFilter=new PlaneFilter();
  private accepted?:Accepted;
  private definitions = new Map<string, string>();
  private mode:NonNullable<EvaluationTask['precisionMode']>='f64';
  private requireDD=false;
  private allowNumericFallback=false;
  private solver:NonNullable<EvaluationTask['odeSolver']>='auto';
  private readonly members=new WeakMap<GeometryValue,Map<string,GeometryValue>>();
  private projected(host:GeometryValue,key:string):GeometryValue{
    let values=this.members.get(host);
    if(!values)this.members.set(host,values=new Map());
    let member=values.get(key);
    if(!member){member=this.registry.projectMember(host,key,this.kernel,prefix=>this.projected(host,prefix));values.set(key,member);}
    return member;
  }
  private slotValue(d:ConstructionDefinition,index:number,host:GeometryValue){
    const key=d.parameters.inputMembers?.[index];
    return key?this.projected(host,key):host;
  }
  private results = new Map<string, ConstructionResult>();
  private orbitImages=new Map<string,Extract<ConstructionResult,{status:'valid'}>>();
  // A removed or hidden representative can expose a sibling without
  // changing any of its mathematical inputs. Include that display change
  // in the next patch and keep the original point for future restores.
  private updateOrbitImages(state:Accepted){
    const representatives=new Map<string,{id:string;index:number}>();
    for(const [id,result] of this.orbitImages){
      const d=state.byId.get(id);
      if(!d){this.orbitImages.delete(id);continue;}
      if(d.internal||d.appearance?.visible===false)continue;
      const {key,index}=result.orbitImage!;
      const winner=representatives.get(key);
      if(!winner||index<winner.index||index===winner.index&&state.rank.get(id)!<state.rank.get(winner.id)!)
        representatives.set(key,{id,index});
    }
    const changed:string[]=[];
    for(const [id,original] of this.orbitImages){
      const hidden=representatives.get(original.orbitImage!.key)?.id!==id;
      if(hidden===(this.results.get(id)!==original))continue;
      this.results.set(id,hidden?{...original,display:null,displayReason:'与同轨道的前序像重合'}:original);
      const timing=this.timings.get(id)!;
      if(timing.revision!==state.revision){
        this.timings.set(id,{...timing,revision:state.revision});
        changed.push(id);
      }
    }
    return changed;
  }
  private readonly registry: ConstructionRegistry;
  private readonly kernel: KernelPort;
  private bounds=new Map<string,number|undefined>();
  private previews=new Set<string>();
  private previewValues=new Set<string>();
  private deferred?:Map<string,SurfaceSample>;
  // Only an accepted static worker sample can seed another request. Weak
  // metadata never extends the lifetime of a mesh or pins a second copy.
  private readonly staticKeys=new WeakMap<SampledMap,string>();
  private timings=new Map<string,EvaluationTiming>();
  private readonly onCompute?:(definition:ConstructionDefinition)=>string|undefined;
  constructor(registry:ConstructionRegistry,kernel:KernelPort,onCompute?:(definition:ConstructionDefinition)=>string|undefined) {
    this.registry=registry;this.kernel=kernel;this.onCompute=onCompute;
  }
  private exactValue(id:string){
    const result=this.results.get(id);
    if(result?.status!=='valid')throw new Error('对象当前无效, 请先恢复构造');
    if(result.value.symbolic||result.value.symbolicMatrix||result.value.symbolicComplex)throw new Error('请先代入所有自由符号');
    if(result.value.approximate||result.value.precision&&result.value.precision.tier!=='exact')throw new Error('此操作需要精确值, 当前只有数值预览');
    return result.value;
  }
  private exactInputs(d:ConstructionDefinition){
    return d.inputs.map((id,i)=>{
      const value=this.slotValue(d,i,this.exactValue(id));
      if(value.approximate||value.precision&&value.precision.tier!=='exact')throw new Error('此操作需要精确的特征成员');
      return value;
    });
  }
  // Use the accepted exact inputs without submitting a temporary object
  // to the graph. Never send algebraic payloads back on pointer motion.
  previewRoots(revision:number,d:ConstructionDefinition){
    if(this.accepted?.revision!==revision||!this.registry.resolve(d.tool))return [];
    try{
      const inputs=this.exactInputs(d);
      if(inputs.some(v=>v.regionDomain||v.simsonEnvelope?.sourceDomain))return [];
      return exactCrossings(inputs).flatMap((root,i)=>{
        if(root.ideal||!root.coordinates)return [];
        try{
          const r=exactSectionPoint(this.kernel,root);
          if(r.status==='valid'&&r.display?.[0]?.every(Number.isFinite))
            return [{branch:String(i+1),position:r.display[0]}];
        }catch{ /* This root exceeds the supported field. */ }
        return [];
      });
    }catch{return [];}
  }
  private previewDefinition(d:ConstructionDefinition){
    return this.mode==='dd'&&!d.parameters.precisionMode?
      {...d,parameters:{...d.parameters,precisionMode:this.mode}}:d;
  }
  private previewInputs(d:ConstructionDefinition,tool:ToolSpecification,staged?:ReadonlyMap<string,GeometryValue>){
    // A landmark can become a snap target, while staged geometry may
    // consume preview-only inputs when explicitly supported by its tool.
    const policy=staged?tool:{acceptsNumeric:tool.acceptsNumeric};
    if(d.parameters.inputMembers&&d.parameters.inputMembers.length!==d.inputs.length)return;
    const inputs:GeometryValue[]=[];
    for(const [i,id] of d.inputs.entries()){
      const cached=this.results.get(id);
      const host=staged?.get(id)??(cached?.status==='valid'?cached.value:undefined);
      if(!host)return;
      let value:GeometryValue;
      try{value=this.slotValue(d,i,host);}
      catch{return;}
      if(d.parameters.inputMembers?.[i]&&i<tool.inputs.length&&!compatibleKind(value.kind,tool.inputs[i]))return;
      if(value.symbolic||value.symbolicMatrix||value.symbolicComplex||!acceptsValue(policy,value))return;
      inputs.push(value);
    }
    return inputs;
  }
  // The quartic dialog submits one definition. A pencil parameter may
  // add expression dependencies after the fixed geometric arguments.
  previewQuartic(revision:number,d:ConstructionDefinition):string|undefined{
    if(this.accepted?.revision!==revision)return '作图已更新, 请重新选择对象';
    const spec=this.registry.resolve(d.tool);
    if(!spec||d.tool.package!=='projective3d.basic'||d.kind!=='surface'||spec.output!==d.kind||
      !d.tool.name.includes('Quartic')||!spec.inputs.length)return '请选择四次曲面构造';
    const kinds=[...spec.inputs,...spec.expressionInputs?.(d)??[]];
    const inputs=this.previewInputs(d,spec);
    if(!inputs||inputs.length!==kinds.length||inputs.some((v,i)=>!compatibleKind(v.kind,kinds[i])))
      return '所选对象无效或精度不足';
    const query=this.previewDefinition({...d,appearance:{...d.appearance,sampling:'coarse'}});
    const result=checkedConstruction(spec.evaluate(query,inputs,this.kernel),inputs);
    if(result.status!=='valid')return result.reason;
    if(this.requireDD&&!meetsStrictTarget(result.value))return '未达到所需精度';
  }
  // Validate the full batch against one accepted revision. Use the same
  // evaluators as the committed graph, including non-real and ideal images.
  // A valid result needs no drawable sample. Do not append provisional IDs.
  previewImageBatch(revision:number,definitions:readonly ConstructionDefinition[]):string|undefined{
    const state=this.accepted;
    if(!state||state.revision!==revision)return '构造已更新, 请重新选择求像对象';
    for(const d of definitions){
      const spec=this.registry.resolve(d.tool);
      if(!spec||d.tool.package!=='projective3d.basic'||spec.output!==d.kind||d.inputs.length!==2||spec.inputs.length!==2)
        return '请选择支持的求像方式';
      const subject=state.byId.get(d.inputs[1]);
      const label=(subject?.name||'所选对象')+' ';
      const inputs=this.previewInputs(d,spec);
      if(!inputs)return label+'当前无效或精度不足';
      const result=checkedConstruction(spec.evaluate(this.previewDefinition(d),inputs,this.kernel),inputs);
      if(result.status!=='valid')return label+result.reason;
      if(this.requireDD&&!meetsStrictTarget(result.value))return label+'未达到所需精度';
    }
  }
  previewLandmark(revision:number,d:ConstructionDefinition){
    if(this.accepted?.revision!==revision||d.tool.package!=='projective3d.basic')return;
    const spec=this.registry.resolve(d.tool);
    if(!spec||spec.output!==d.kind||!['point','line'].includes(d.kind)||d.inputs.length!==spec.inputs.length)return;
    try{
      const inputs=this.previewInputs(d,spec);
      if(!inputs)return;
      const r=checkedConstruction(spec.evaluate(this.previewDefinition(d),inputs,this.kernel),inputs);
      if(this.requireDD&&r.status==='valid'&&!meetsStrictTarget(r.value))return;
      if(r.status==='valid'&&acceptsValue({acceptsNumeric:true},r.value)&&r.display?.length===(d.kind==='line'?2:1)&&
        r.display.every(p=>p.every(Number.isFinite)))return r.display;
    }catch{ /* A singular candidate does not invalidate other snap targets. */ }
  }
  // Use the ordinary Intersect overload against the accepted revision. A
  // hover must never install a temporary consumer or re-evaluate its inputs.
  previewSection(revision:number,d:ConstructionDefinition){
    const state=this.accepted;
    if(state?.revision!==revision||d.tool.package!=='projective3d.basic'||!d.tool.name.startsWith('Intersect')||
      !['line','circle','curve'].includes(d.kind)||d.inputs.length!==2||d.inputs[0]===d.inputs[1])return;
    const spec=this.registry.resolve(d.tool);
    if(!spec||spec.output!==d.kind||spec.inputs.length!==2)return;
    try{
      const inputs=this.previewInputs(d,spec);
      if(!inputs||inputs.some((v,i)=>v.kind!==spec.inputs[i]||v.regionDomain))return;
      // Keep dense, high-degree pullbacks and numerical continuation out
      // of pointer traffic. They remain available by explicitly picking.
      if(d.kind==='curve'&&(inputs.every(v=>v.parameterMap)||inputs.some(v=>
        v.approximate||v.equations?.some(e=>e.degree>4||e.terms.some(t=>t.coefficient.length>256))||
        v.parameterMap?.polynomials.some(p=>p.length>10||p.some(t=>
          t.powers[0]+t.powers[1]>3||t.coefficient.length>256)))))return;
      const bounds=samplingBounds(d,state.byId,state.defaultStyles,state.samplingRadius,frameCenter(this.results,state.frameId),this.results);
      const query=this.previewDefinition({...d,appearance:{bounds,sampling:'coarse'}});
      const result=checkedConstruction(spec.evaluate(query,inputs,this.kernel),inputs);
      if(result.status!=='valid'||!result.display||this.requireDD&&!meetsStrictTarget(result.value)||
        !acceptsValue({acceptsNumeric:true},result.value)||result.value.split?.status==='shared')return;
      const {display,circle,sampledMap,residualLine}=result;
      return {display,circle,sampledMap,residualLine};
    }catch{ /* Unsupported or singular sections have no snap target. */ }
  }
  // A small, read-only construction against the accepted inputs. Evaluate
  // staged points locally, then return only the final display geometry.
  previewShape(revision:number,definitions:readonly ConstructionDefinition[]){
    const target=definitions.at(-1);
    if(this.accepted?.revision!==revision||!target||target.tool.package!=='projective3d.basic')return;
    const name=target.tool.name;
    const sphere=name==='SphereRadius'||name==='SphereCircles';
    if(!sphere&&name!=='ConicPoints'&&name!=='ConicLines')return;
    if(definitions.length>(name==='ConicPoints'?5:name==='SphereRadius'?2:1))return;
    const staged=new Map<string,GeometryValue>();
    for(const d of definitions){
      const tool=this.registry.resolve(d.tool);
      if(!tool||this.accepted.byId.has(d.id)||staged.has(d.id)||d.kind!==tool.output)return;
      if(d!==target&&(d.kind!=='point'||!target.inputs.includes(d.id)))return;
      const inputs=this.previewInputs(d,tool,staged);
      if(!inputs)return;
      const bounds=d.kind==='curve'?samplingBounds(d,this.accepted.byId,this.accepted.defaultStyles,this.accepted.samplingRadius,frameCenter(this.results,this.accepted.frameId),this.results):undefined;
      const query=this.previewDefinition(bounds===undefined?d:{...d,appearance:{...d.appearance,bounds}});
      const result=checkedConstruction(tool.evaluate(query,inputs,this.kernel),inputs);
      if(result.status!=='valid'||this.requireDD&&!meetsStrictTarget(result.value))return;
      if(d===target){
        if(sphere)return result.sphere?{sphere:result.sphere}:undefined;
        if((result.value.conic||result.value.previewConic)&&result.sampledMap?.indices.length)return {conic:result.sampledMap};
        return;
      }
      staged.set(d.id,result.value);
    }
  }
  private verifyReplacement(definition:ConstructionDefinition,value:GeometryValue,inputs:GeometryValue[]){
    const tool=this.registry.resolve(definition.tool);
    if(!tool)throw new Error('请先导入 '+definition.tool.package+'@'+definition.tool.version);
    const data=definition.parameters;
    if([...(data.literal??[]),...(data.coordinates??[]),...(data.scalars??[])].flat().some(x=>x.length>mathLimits.scalar))
      throw new Error('精确参数超出工程文件长度限制');
    const checked=tool.evaluate(definition,inputs,this.kernel);
    if(checked.status!=='valid'||checked.value.approximate)throw new Error('无法从精确参数重建对象');
    // A point index refers to a particular ordered root list. A new chart
    // order, changed domain or multiplicity would silently retarget its children.
    const record=(v:unknown)=>JSON.stringify(v,(key,item)=>key==='approximation'?undefined:item);
    for(const key of ['quadricSystem','regionDomain','section','system','surfaceSection','cubic','isogonalSurface','isoconjugation','quartic','septic','simsonEnvelope'] as const){
      if(value[key]&&record(value[key])!==record(checked.value[key]))
        throw new Error('重建的交集或参数域与原结果不一致');
    }
    if(value.triangleCubic&&!value.equations&&record(value.triangleCubic.polynomial)!==record(checked.value.triangleCubic?.polynomial))
      throw new Error('无法确认重建的三次曲线方程');
    if(value.isogonalCurve?.source&&record(value.isogonalCurve)!==record(checked.value.isogonalCurve))
      throw new Error('重建的共轭像或参数域已改变');
    if(value.equations?.length===2&&checked.value.equations?.some(e=>e.frame)){
      const forms=(v:GeometryValue)=>record(v.equations?.map(e=>[e.frame,e.degree,e.terms.map(t=>[t.powers,t.coefficient])]));
      if(forms(value)!==forms(checked.value))throw new Error('重建的交线方程或标架顺序已改变');
    }
    if(value.projectiveMap&&(record(value.projectiveMap.world)!==record(checked.value.projectiveMap?.world)||
      value.projectiveMap.conjugate!==checked.value.projectiveMap?.conjugate))
      throw new Error('重建的射影变换与原作用不一致');
    if(value.kind==='matrix'&&(value.conjugateCorrelation!==checked.value.conjugateCorrelation||
      record(value.cremona)!==record(checked.value.cremona)||record(value.birational)!==record(checked.value.birational)))
      throw new Error('重建的对射或双有理变换已改变');
    if((value.projectiveMap||value.kind==='matrix')&&(value.plane||checked.value.plane)){
      const same=value.plane&&checked.value.plane&&this.kernel.evaluate({
        protocolVersion:1,op:'equivalent',a:value.plane,b:checked.value.plane});
      if(same?.status!=='exact'||same.value!==true)throw new Error('重建的变换已改变载面');
    }
    if(value.lineFamily){
      // Indexed roots and section coordinates both refer to this ordered basis.
      const family=(v:GeometryValue)=>record([v.lineFamily?.quadratic,v.lineFamily?.constraints,v.lineFamily?.basis,
        ...[v.lineFamily?.members,v.lineFamily?.axes].map(list=>list?.map(m=>[m.plucker,m.multiplicity]))]);
      if(family(value)!==family(checked.value))throw new Error('重建的直线族约束或分支已改变');
    }
    if(value.kind==='point'||value.kind==='plane'){
      const equal=this.kernel.evaluate({protocolVersion:1,op:'equivalent',a:value.coordinates!,b:checked.value.coordinates!});
      if(equal.status!=='exact'||equal.value!==true)throw new Error('无法确认齐次坐标等价');
    }
  }
  preparePointEdit(task:PointEditTask,build:PointEditBuilder):PointEditReply{
    const {editPoint:id,revision,frameId}=task;
    try{
      if(this.accepted?.revision!==revision)throw new Error('坐标已更新, 请重新编辑');
      const {byId}=this.accepted,source=byId.get(id);
      if(source?.kind!=='point')throw new Error('点不存在');
      this.exactValue(id);
      if(frameId&&new DependencyGraph([...byId.values()]).affected([id]).has(frameId))
        throw new Error('标架依赖此点, 请使用世界坐标编辑');
      const parents=this.exactInputs(source);
      const {definition:edited,point}=build(source,parents,task,frameId?this.exactValue(frameId):undefined,this.kernel);
      const {inputMembers}=source.parameters;
      const definition=inputMembers?{...edited,parameters:{...edited.parameters,inputMembers}}:edited;
      if(definition.id!==id||definition.kind!=='point'||definition.tool!==source.tool||definition.inputs!==source.inputs)
        throw new Error('坐标编辑不能更改构造依赖');
      this.verifyReplacement(definition,point,parents);
      return {...task,definition};
    }catch(error){
      return {...task,error:error instanceof Error?error.message:'请检查精确坐标'};
    }
  }
  prepareBinding(task:BindPointTask,build:FrameBindingBuilder):BindPointReply{
    const {bind:id,frameId,revision}=task;
    try{
      if(this.accepted?.revision!==revision)throw new Error('对象已有变化, 请重新选择');
      const {byId}=this.accepted,source=byId.get(id),frame=byId.get(frameId);
      if(source?.kind!=='point'||frame?.kind!=='tetrahedron')throw new Error('请选择点和四面体标架');
      if(new DependencyGraph([...byId.values()]).affected([id]).has(frameId))
        throw new Error('标架依赖此点, 绑定会产生循环依赖');
      const value=this.exactValue(id),anchor=this.exactValue(frameId);
      const definition=build(source,value,frame,anchor,this.kernel);
      if(definition.id!==id||definition.kind!=='point'||definition.inputs.length!==1||definition.inputs[0]!==frameId)
        throw new Error('绑定对象的类型或引用不兼容');
      this.verifyReplacement(definition,value,[anchor]);
      return {...task,definition};
    }catch(error){
      return {...task,error:error instanceof Error?error.message:'无法确认点的精确坐标'};
    }
  }
  // The worker owns both the exact results and the kernel. Prepare a new
  // definition there, without transferring any mesh or mutating the document.
  prepareDetachSlot(task:DetachSlotTask,build:IndependentBuilder):DetachSlotReply{
    try{
      const {revision,slot,anchorId}=task;
      const state=this.accepted;
      if(!state||state.revision!==revision)throw new Error('对象已有变化, 请重新选择');
      const host=state.byId.get(task.detachSlot);
      const source=host&&state.byId.get(host.inputs[slot]);
      if(!source||!host||!Number.isInteger(slot)||source.internal||state.byId.has(anchorId))throw new Error('输入位置无效');
      const key=host.parameters.inputMembers?.[slot],parent=this.exactValue(source.id);
      const value=key?this.projected(parent,key):parent;
      if(value.approximate)throw new Error('不能冻结近似值');
      if(value.kind==='list')throw new Error('暂不支持冻结列表');
      const snapshot={...(key?this.registry.memberDefinition!(source,key)!:source),internal:true as const};
      const fixed=this.registry.literalDefinition(snapshot,value)??build(snapshot,value,this.exactInputs(snapshot),this.kernel);
      if(fixed.kind!==value.kind||fixed.inputs.length)throw new Error('无法保留此输入的精确值');
      const anchor:ConstructionDefinition={id:anchorId,name:'$'+anchorId,kind:fixed.kind,tool:fixed.tool,internal:true,
        parameters:fixed.parameters,inputs:[],appearance:{visible:false}};
      this.registry.validate([anchor]);
      this.verifyReplacement(anchor,value,[]);
      return {...task,anchor};
    }catch(error){
      return {...task,error:error instanceof Error?error.message:'无法冻结此输入'};
    }
  }
  prepareDetach(task:DetachTask,build:IndependentBuilder):DetachReply{
    const {detach:id,revision}=task;
    try{
      if(this.accepted?.revision!==revision)throw new Error('对象已有变化, 请重新选择');
      const source=this.accepted.byId.get(id);
      if(!source?.inputs.length)throw new Error('对象不存在或已经独立');
      const value=this.exactValue(id);
      const inputs=source.inputs.map((key,i)=>{
        const r=this.results.get(key);
        if(r?.status!=='valid')throw new Error('输入对象当前无效');
        return this.slotValue(source,i,r.value);
      });
      const definition=this.registry.literalDefinition(source,value)??build(source,value,inputs,this.kernel);
      if(definition.id!==id||definition.kind!==source.kind||definition.inputs.length)throw new Error('独立对象的类型或引用不兼容');
      this.registry.validate([definition]);
      this.verifyReplacement(definition,value,[]);
      return {detach:id,revision,definition};
    }catch(error){
      return {detach:id,revision,error:error instanceof Error?error.message:'无法确认独立对象的精确值'};
    }
  }
  private fingerprint(d:ConstructionDefinition){
    return JSON.stringify([d.kind,d.tool,d.inputs,d.parameters,!!this.registry.resolve(d.tool),d.worksheet?.unavailable]);
  }
  // Full graph and camera passes may change the graph itself. Stage the
  // mutable indices, sharing immutable inputs, results and the one kernel.
  // The old revision remains usable until all deferred meshes are ready.
  async refineDisplay(task:EvaluationTask|ParameterUpdate,sample:Sampler,signal:AbortSignal):Promise<EvaluationReply>{
    const patch='parameterUpdates' in task,previous=this.accepted;
    const discarded=()=>({revision:task.revision,results:[],computed:[]});
    if(signal.aborted)return discarded();
    if(patch){
      if(!previous?.hasIsolatedSurface)return this.evaluate(task);
      // Point-only updates must retain the inexpensive incremental path.
      const affectsSurface=(id:string)=>{
        const d=previous.byId.get(id);
        return d&&isolatedSurface(d);
      };
      const release=!task.interactive&&Array.from(this.previews).some(affectsSurface);
      if(!release){
        const affected=previous.graph.affected(task.parameterUpdates.map(d=>d.id));
        if(!Array.from(affected).some(id=>affectsSurface(id)||previous.displayCenters.has(id)))return this.evaluate(task);
      }
    }else if(!task.definitions.some(isolatedSurface))return this.evaluate(task);
    const jobs=new Map<string,SurfaceSample>();
    const stage=new IncrementalEvaluator(this.registry,this.kernel);
    Object.assign(stage,this,{
      results:new Map(this.results),timings:new Map(this.timings),orbitImages:new Map(this.orbitImages),
      previews:new Set(this.previews),previewValues:new Set(this.previewValues),deferred:jobs,
      ...patch&&{bounds:new Map(this.bounds)},
      // update() mutates the input records and their fingerprints before
      // sampling. A cancelled drag must leave both at the accepted revision.
      ...patch&&task.parameterUpdates.length&&previous&&{
        accepted:{...previous,byId:new Map(previous.byId)},definitions:new Map(this.definitions)
      },
    });
    let reply:EvaluationReply;
    try{reply=stage.evaluate({...task,planeIds:undefined});}
    finally{this.registry.setImports(previous?.imports??null);}
    stage.deferred=undefined;
    const available=new Map<string,SampledMap>();
    // A completed display pass may have found only a point or a reason
    // there is no visible patch. Share these only within this revision.
    const meshless=new Map<string,Meshless>();
    if(!task.interactive&&jobs.size)for(const r of this.results.values()){
      if(r.status!=='valid'||!r.sampledMap)continue;
      const key=this.staticKeys.get(r.sampledMap);
      if(key)available.set(key,r.sampledMap);
    }
    for(const [id,job] of jobs){
      if(signal.aborted||this.accepted!==previous)break;
      const current=stage.results.get(id);
      if(current?.status!=='valid'||current.display!==null||current.displayReason)continue;
      const start=performance.now();
      // Some quartics supply a private display equation. Restore the
      // original value exactly as their synchronous sampler does.
      const source=current.value.equations?.[0]===job.equation?current.value:
        {...current.value,equations:[job.equation]};
      // The job contains the entire equation, ordered frame, grid, radius
      // and focus. Equal samplers can share display bytes, never values.
      const lift=packWeightLift(job.equation);
      const key=JSON.stringify([stage.mode,stage.requireDD,stage.allowNumericFallback,lift?{...job,equation:lift}:job]);
      let preview=available.get(key)??meshless.get(key);
      if(!preview){
        try{preview=await sample(job);}catch{/* A failed worker falls back to the ordinary display path. */}
      }
      if(signal.aborted||this.accepted!==previous)break;
      let result:ConstructionResult;
      if(!preview)result=implicitPreview(source,job.resolution,job.radius,this.kernel,job.surfaceFocus,job.surfacePreview);
      else if('display' in preview){
        if(key.length<=65536)meshless.set(key,preview);
        result={...current,display:preview.display,...preview.displayReason&&{displayReason:preview.displayReason}};
      }else result={...current,display:[],sampledMap:localMesh(preview)};
      if(result.status==='valid'&&result.sampledMap&&key.length<=65536)available.set(key,result.sampledMap);
      stage.results.set(id,result.status==='valid'?{...result,value:current.value}:result);
      const t=stage.timings.get(id)!,elapsed=performance.now()-start;
      stage.timings.set(id,t.resampleMs===undefined?{...t,evaluationMs:t.evaluationMs+elapsed}:{...t,resampleMs:t.resampleMs+elapsed});
    }
    if(signal.aborted||this.accepted!==previous)return discarded();
    this.registry.setImports(stage.accepted?.imports??null);
    const planeViews=task.planeIds?.flatMap(id=>stage.planeFilter.collect(this.kernel,stage.results,id)??[]);
    if(!task.interactive)for(const [key,mesh] of available)this.staticKeys.set(mesh,key);
    Object.assign(this,stage);
    if(!jobs.size)return {...reply,planeViews};
    const results=reply.results.map(([id,r])=>[id,jobs.has(id)?this.results.get(id)!:r] as const);
    return {...reply,planeViews,results,timings:results.map(([id])=>this.timings.get(id)!)};
  }
  private update(task:ParameterUpdate):EvaluationReply{
    const state=this.accepted;
    if(!state||state.revision!==task.baseRevision||task.revision<=state.revision||state.tools!==this.registry.size)
      throw new Error('当前修订与拖动起点不符, 请重新计算');
    const {byId,graph,rank}=state;
    this.registry.setImports(state.imports??null);
    const updates=task.parameterUpdates.map(({id,parameters})=>{
      const d=byId.get(id);
      if(!d)throw new Error('拖动对象不存在');
      return {...d,parameters};
    });
    if(new Set(updates.map(d=>d.id)).size!==updates.length)throw new Error('拖动对象重复');
    this.registry.validate(updates,byId);
    const fingerprints=new Map<string,string>();
    for(const d of updates){
      const key=this.fingerprint(d);
      if(this.definitions.get(d.id)!==key)fingerprints.set(d.id,key);
    }
    // Reuse the validated graph and sampling bounds. Only the original
    // inputs can be replaced, never their identity or graph edges.
    const dirty=graph.affected(task.interactive?fingerprints.keys():[...fingerprints.keys(),...this.previewValues]);
    const resample=task.interactive?new Set<string>():new Set(this.previews);
    const order=[...new Set([...dirty,...resample])].sort((a,b)=>rank.get(a)!-rank.get(b)!);
    this.accepted=undefined;
    for(const d of updates)byId.set(d.id,d);
    return this.run(task,{...state,revision:task.revision},fingerprints,dirty,resample,this.bounds,order);
  }
  evaluate(task: EvaluationTask|ParameterUpdate): EvaluationReply {
    if('parameterUpdates' in task)return this.update(task);
    const previous=this.accepted?.byId;
    const detailChanged=!!this.accepted?.magnified!==!!task.magnified;
    const previousFocus=this.accepted?.surfaceFocus,focusChanged=!sameSurfaceFocus(previousFocus,task.surfaceFocus);
    const newMode=task.requireDD?'dd':task.precisionMode??'f64',modeChanged=this.mode!==newMode||
      this.requireDD!==!!task.requireDD||this.allowNumericFallback!==!!task.allowNumericFallback;
    this.requireDD=!!task.requireDD;
    this.allowNumericFallback=!!task.allowNumericFallback;
    this.mode=newMode;
    const solver=task.odeSolver??'auto',solverChanged=solver!==this.solver;
    this.solver=solver;
    this.accepted=undefined;
    this.registry.setImports(task.imports??null);
    const graph = new DependencyGraph(task.definitions);
    const definitions = new Map<string,ConstructionDefinition>();
    const fingerprints = new Map<string,string>(),changed:string[]=[];
    let hasIsolatedSurface=false;
    for(const d of task.definitions){
      hasIsolatedSurface||=isolatedSurface(d);
      definitions.set(d.id,d);
      const key=this.fingerprint(d);
      fingerprints.set(d.id,key);
      if(modeChanged||solverChanged&&!d.parameters.odeSolver&&flowTool(d)||this.definitions.get(d.id)!==key)changed.push(d.id);
    }
    this.registry.validate(task.definitions,definitions);
    // A full request may add a consumer requiring exact input. Revisit
    // provisional values even if their own parameters did not change.
    for(const id of this.previewValues)if(definitions.has(id))changed.push(id);
    this.previewValues.clear();
    const dirty = graph.affected(changed);
    // Display changes don't propagate through mathematical dependencies.
    const resample=new Set<string>(),bounds=new Map<string,number|undefined>();
    const center=frameCenter(this.results,task.frameId);
    const displayCenters=new Set<string>();
    if(task.frameId)displayCenters.add(task.frameId);
    for(const d of task.definitions){
      if(d.kind!=='surface'&&d.kind!=='curve'&&!samplesWindow(d))continue;
      if(d.tool.name.startsWith('Intersect'))for(const id of d.inputs){
        const carrier=definitions.get(id);
        const point=carrier?.kind==='plane'&&rangePoint(carrier);
        if(point)displayCenters.add(point);
      }
      bounds.set(d.id,samplingBounds(d,definitions,task.defaultStyles,task.samplingRadius,center,this.results));
      const before=previous?.get(d.id)?.appearance;
      // Transform can return a parametric map or an implicit equation. A
      // change to a world-space clip only needs a new sample for the latter.
      const old=this.results.get(d.id);
      const ownDomain=old?.status==='valid'&&(old.value.parameterMap||old.value.cubic);
      const zoom=detailChanged&&!d.appearance?.sampling&&old?.status==='valid'&&old.sampledMap&&(
        ownDomain?old.value.parameterMap&&!old.value.cubic&&!old.value.isogonalCurve&&(samplesWindow(d)||samplesParameter(d)):
        samplesWindow(d)&&(old.value.conic||old.value.equations&&!old.value.triangleCubic&&!old.value.inversionCarrier));
      const refocus=focusChanged&&refocusSurface(d,old,previousFocus,task.surfaceFocus);
      if(refocus||zoom||before?.projectiveDomain!==d.appearance?.projectiveDomain||before?.biprojectiveDomain!==d.appearance?.biprojectiveDomain||
        !ownDomain&&bounds.get(d.id)!==this.bounds.get(d.id)||before?.sampling!==d.appearance?.sampling||!task.interactive&&this.previews.has(d.id))
        resample.add(d.id);
    }
    for (const id of this.results.keys()) if (!definitions.has(id)) {this.results.delete(id);this.timings.delete(id);this.previews.delete(id);}
    const rank=new Map(graph.order.map((id,i)=>[id,i]));
    const state={revision:task.revision,frameId:task.frameId,byId:definitions,defaultStyles:task.defaultStyles,samplingRadius:task.samplingRadius,magnified:task.magnified,surfaceFocus:task.surfaceFocus,
      imports:task.imports,graph,rank,tools:this.registry.size,displayCenters,hasIsolatedSurface};
    return this.run(task,state,fingerprints,dirty,resample,bounds,graph.order);
  }
  private run(task:EvaluationTask|ParameterUpdate,state:Accepted,fingerprints:Map<string,string>,
    dirty:Set<string>,resample:Set<string>,bounds:Map<string,number|undefined>,order:readonly string[]):EvaluationReply{
    const definitions=state.byId;
    const context={definitions,order:state.graph.order,result:(id:string)=>this.results.get(id)};
    const computed: string[] = [];
    // A frame or a plane's range point can depend on the very section
    // it clips. Revisit only the sample after the center is evaluated.
    const queue=[...state.displayCenters].some(id=>dirty.has(id))?[...order]:undefined;
    const scheduled=queue?new Set<string>():undefined;
    for (const id of queue??order) {
      if (!dirty.has(id)&&!resample.has(id)) continue;
      const started=performance.now();
      const stored=definitions.get(id)!;
      const interrupted=this.onCompute?.(stored);
      const flow=flowTool(stored);
      const useMode=this.mode==='dd'&&!stored.parameters.precisionMode;
      const useSolver=flow&&this.solver!=='auto'&&!stored.parameters.odeSolver&&
        !(stored.parameters.precisionMode==='dd'&&this.solver==='dopri5')&&
        !(stored.parameters.precisionMode==='f64'&&this.solver==='taylor-ad');
      const source=useMode||useSolver?{...stored,parameters:{...stored.parameters,
        ...useMode&&{precisionMode:this.mode},...useSolver&&{odeSolver:this.solver}}}:stored;
      const preview=task.interactive&&source.kind==='surface';
      const surfacePreview=preview?(dirty.has(id)&&task.reduceSurfacePreview?'reduced':'interactive'):undefined;
      const surfaceFocus=flow||samplesParameter(source)&&!source.appearance?.sampling?state.surfaceFocus:
        source.kind==='surface'&&samplesWindow(source)?focusInBounds(state.surfaceFocus,bounds.get(id)):undefined;
      const deferred=this.deferred&&isolatedSurface(source)?this.deferred:undefined;
      deferred?.delete(id); // A changed display centre can revisit this sample.
      // Avoid building a new radical tower at each drag sample. A consumer
      // requiring exact input must keep the full construction even in motion.
      const apexPreview=task.interactive&&!this.requireDD&&source.tool.package==='projective3d.basic'&&
        source.tool.name==='SpecialApex'&&['circumscriptible','isogonic'].includes(source.parameters.scalars?.[0]??'')&&
        [...state.graph.affected([id])].every(child=>this.registry.resolve(definitions.get(child)!.tool)?.acceptsNumeric);
      const kernel:KernelPort=preview||surfaceFocus||flow&&task.interactive||apexPreview||deferred?{
        evaluate:request=>this.kernel.evaluate(request),surfaceFocus,
        ...deferred&&{deferImplicitSurface:(equation,resolution,radius,surfaceFocus)=>{
          if(needsFrameKernel(equation))return false;
          deferred.set(id,{equation,resolution,radius,surfaceFocus,surfacePreview});
          return true;
        }},
        ...(flow||apexPreview)&&{interactive:!!task.interactive},
        surfacePreview
      }:this.kernel;
      // A provisional integration affects downstream mathematics, even if
      // this frame exceeded its budget and produced no drawable samples.
      if(flow&&task.interactive||apexPreview)this.previewValues.add(id);
      // Implicit surfaces have their own bounded interactive sampler. Do not
      // collapse all user settings to coarse before it budgets a frame.
      const quick=task.interactive&&(source.kind==='curve'||source.kind==='surface'&&!samplesWindow(source))&&source.appearance?.sampling!=='coarse';
      const detail=state.magnified&&(samplesWindow(source)||samplesParameter(source))?'fine':undefined;
      const definition:ConstructionDefinition=quick||bounds.has(id)?{...source,appearance:{...source.appearance,
        bounds:bounds.get(id),sampling:quick?'coarse':source.appearance?.sampling??detail}}:source;
      const cached=this.results.get(id);
      const tool = this.registry.resolve(definition.tool);
      const inputs = definition.inputs.map((input,i)=>{
        const r=this.results.get(input),key=definition.parameters.inputMembers?.[i];
        if(!key||r?.status!=='valid')return r;
        try{return {...r,value:this.projected(r.value,key)};}
        catch(error){return {status:'blocked' as const,reason:error instanceof Error?error.message:'特征成员暂时无效'};}
      });
      let result: ConstructionResult;
      if(interrupted)result={status:'unsupported',reason:interrupted};
      else if(definition.worksheet?.unavailable)result={status:'blocked',reason:'工作表来源缺失, 已过期或暂时无法投射'};
      else if (!tool) result = { status: 'unsupported', reason: `缺少工具库 ${definition.tool.package}@${definition.tool.version}` };
      else if(inputs.some((r,i)=>r?.status==='valid'&&r.value.reducedQuarticLocus&&tool.inputs[i]!==r.value.kind&&
        !(definition.tool.package==='projective3d.basic'&&/^Locus(Point|Line|Plane)From/.test(definition.tool.name))))
        result={status:'blocked',reason:'极空间维数已改变, 请按实际类型提取对象'};
      else if(inputs.some(i=>i?.status==='valid'&&!acceptsValue(tool,i.value)))
        result={status:'unsupported',reason:tool.acceptsNumeric?'此构造需要经精度检查的数值输入':'此构造需要精确输入, 不能使用当前数值结果'};
      else if(tool.evaluateGraph&&inputs.some(i=>i?.status==='valid'&&(i.value.regionDomain||i.value.simsonEnvelope?.sourceDomain)))
        result={status:'unsupported',reason:'此作法无法核验数学区域或生成域'};
      else if(tool.evaluateGraph){
        try{result=tool.evaluateGraph(definition,context,kernel);}
        catch(error){result={status:'unsupported',reason:error instanceof Error?error.message:String(error)};}
      }
      else if (inputs.some(input => input?.status !== 'valid')) result = { status: 'blocked', reason: '请检查构造输入, 有依赖对象暂时无效' };
      else if(!tool.acceptsSymbolic&&inputs.some(input=>input?.status==='valid'&&(input.value.symbolic||input.value.symbolicMatrix||input.value.symbolicComplex)))result={status:'blocked',reason:'请用 Substitute 代入数值, 或给自由符号赋值'};
      else if(!dirty.has(id)&&cached?.status==='valid'&&cached.value.regionEmpty)result=cached;
      else if(!dirty.has(id)&&cached?.status==='valid'&&tool.resample){
        result=tool.resample(definition,cached.value,kernel);
      }else if(!dirty.has(id)&&cached?.status==='valid'&&cached.value.parameterMap&&!cached.value.cubic&&
        !cached.value.isogonalCurve&&(samplesParameter(source)||samplesWindow(source))){
        result=parameterPreview(definition,cached.value,kernel);
      }else if(!dirty.has(id)&&cached?.status==='valid'&&cached.value.system){
        result=systemPreview(cached,surfaceResolution(definition,36),bounds.get(id));
      }else if(!dirty.has(id)&&cached?.status==='valid'&&cached.value.conic){
        result=conicPreview(cached.value,surfaceResolution(definition,192),bounds.get(id));
      }else if(!dirty.has(id)&&cached?.status==='valid'&&cached.value.equations&&!cached.value.triangleCubic&&!cached.value.inversionCarrier){
        result=implicitPreview(cached.value,surfaceResolution(definition,36),bounds.get(id),kernel);
      }else {
        try {
          const values=inputs.map(input=>input?.status==='valid'?input.value:neverValue());
          // Avoid adjoining a new algebraic root at every mouse sample.
          // Only opt in if the entire dependent chain can draw numerically.
          // Record a mathematical update (not just a resample) on release.
          const chart=task.interactive&&source.parameters.realChart&&source.tool.package==='projective3d.basic'&&
            (source.tool.name==='PointOnSurface'||source.tool.name==='PointOnQuadric')&&
            [...state.graph.affected([id])].every(child=>this.registry.resolve(definitions.get(child)!.tool)?.acceptsPreview);
          if(chart){
            const {realChart,...parameters}=definition.parameters;
            const point=tool.evaluate({...definition,parameters},values,kernel);
            if(point.status==='valid'){
              this.previewValues.add(id);
              result=point;
            }else result=tool.evaluate(definition,values,kernel);
          }else result=tool.evaluate(definition,values,kernel);
          if(this.allowNumericFallback&&!this.requireDD&&definition.tool.package==='projective3d.basic'&&
            result.status==='unsupported'&&result.precisionLimit&&tool.retryNumeric&&
            values.length===tool.inputs.length&&values.every(v=>!v.approximate&&!v.symbolic&&!v.symbolicComplex&&!v.symbolicMatrix)){
            // A failed alternative must preserve the original exact diagnosis.
            try{
              const attempt=tool.retryNumeric(definition,values,kernel);
              if(attempt.status==='valid'&&attempt.value.precision?.tier==='certified-numeric'&&
                checkedConstruction(attempt,values).status==='valid')
                result={...attempt,value:{...attempt.value,numericFallbackId:id}};
            }catch{/* Retain the original result. */}
          }
        }
        catch (error) { result = { status: 'unsupported', reason: error instanceof Error ? error.message : String(error) }; }
      }
      if(result.status==='valid'){
        const value=result.value;
        const flowPrecision=flow&&!!(value.conjugate||value.geodesic||value.vectorField||value.flowVector||value.flowPoint);
        const sources=inputs.flatMap(i=>i?.status==='valid'?[i.value]:[]);
        // A display-only resample can return the very same mathematical
        // value. Its certificate already includes every upstream bound.
        // Fresh values and all dependency changes still need the full check.
        if(dirty.has(id)||cached?.status!=='valid'||value!==cached.value)
          result=checkedConstruction(result,sources,
            flowPrecision?(sources,local)=>combinedPrecision(sources,local,true):undefined,flow&&!!value.geodesic);
        if(this.requireDD&&result.status==='valid'&&!meetsStrictTarget(result.value,flowPrecision)){
          if(task.interactive)this.previewValues.add(id);
          else result={status:'unsupported',reason:'当前输入或算法不能达到严格高精度'};
        }
        if(result.status==='valid'&&result.value.precision?.tier==='certified-numeric'){
          const first=sources.find(v=>v.numericFallbackId)?.numericFallbackId;
          if(first&&!result.value.numericFallbackId)Object.assign(result.value,{numericFallbackId:first});
        }
      }
      if(definition.parameters.finiteReal&&result.status==='valid'&&
        (result.displayReason==='non-real'||result.displayReason==='only-at-infinity'||
          definition.kind==='point'&&result.displayReason==='at-infinity')){
        result={status:'invalid',reason:'原作图需要有限实对象'};
      }
      const needsDetail=result.status==='valid'&&(
        preview&&result.value.equations?.some(e=>e.degree>2)||
        quick&&(result.value.tracedCurve||result.value.septic||result.value.equations||result.value.parameterMap||
          result.value.cubic||result.value.triangleCubic||result.value.conic||source.kind==='surface'));
      if(needsDetail)this.previews.add(id);
      else this.previews.delete(id);
      if(result.status==='valid'&&result.value.kind==='pointSet'){
        result=followBranches(this.definitions.get(id)===(fingerprints.get(id)??this.definitions.get(id))?cached:undefined,result);
      }
      const elapsed=performance.now()-started;
      // A display-only refresh must not erase the cost of the construction.
      const prior=!dirty.has(id)&&cached?.status==='valid'?this.timings.get(id):undefined;
      this.timings.set(id,prior?{revision:task.revision,evaluationMs:prior.evaluationMs,resampleMs:elapsed}
        :{revision:task.revision,evaluationMs:elapsed});
      this.results.set(id, result);
      if(result.status==='valid'&&result.orbitImage)this.orbitImages.set(id,result);
      else if(this.orbitImages.size)this.orbitImages.delete(id);
      if(!scheduled?.has(id))computed.push(id);
      scheduled?.add(id);
      if(queue&&state.displayCenters.has(id)){
        const center=frameCenter(this.results,state.frameId),pending=new Set(queue.slice(queue.indexOf(id)+1));
        for(const [key,before] of bounds){
          const d=definitions.get(key)!;
          const radius=samplingBounds(d,definitions,state.defaultStyles,state.samplingRadius,center,this.results);
          if(radius===before)continue;
          bounds.set(key,radius);
          resample.add(key);
          if(!pending.has(key)){
            dirty.delete(key);
            queue.push(key);
          }
        }
      }
    }
    this.bounds=bounds;
    const incremental='parameterUpdates' in task;
    if(incremental)for(const [id,key] of fingerprints)this.definitions.set(id,key);
    else this.definitions=fingerprints;
    this.accepted=state;
    // Only a patch against the exact last reply can skip the accumulated
    // changes. Full requests still replay everything the UI hasn't seen.
    const redisplayed=this.orbitImages.size?this.updateOrbitImages(state):undefined;
    const planeViews=task.planeIds?.flatMap(id=>this.planeFilter.collect(this.kernel,this.results,id)??[]);
    const results=incremental?(redisplayed?.length?computed.concat(redisplayed):computed).map(id=>[id,this.results.get(id)!] as const):
      [...this.results].filter(([id])=>task.baseRevision===undefined||(this.timings.get(id)?.revision??0)>task.baseRevision!);
    const timings=results.map(([id])=>this.timings.get(id)!);
    if(!task.interactive)this.previewValues.clear();
    return {planeViews,revision:task.revision,needsRefinement:!!(this.previews.size||this.previewValues.size),results,timings,computed};
  }
}
function neverValue(): never { throw new Error('无效的上游结果'); }
