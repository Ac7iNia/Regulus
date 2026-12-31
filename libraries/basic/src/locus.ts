import type {ConstructionContext,ConstructionDefinition as Definition,ConstructionResult,GeometryValue,KernelPort,ToolSpecification} from '@projective3d/contracts';
import {acceptsValue,checkedConstruction,numericPaths,surfaceResolution,type ConstructionRegistry} from '@projective3d/library';
import {locusDrivers} from './locus-drivers.ts';
import {constant,intervalGuard,type Cell} from './locus-cells.ts';
import {finite,fixed,motion,type Box} from './locus-motion.ts';

type Step={d:Definition;tool:ToolSpecification;inputs:Cell[];out:Cell;guard:()=>Box|undefined};
type Entry={signature:string;fixed:GeometryValue[];result:ConstructionResult};

function probe(p:Box,scalar:boolean):GeometryValue{
  if(scalar)return {kind:'scalar',points:[],scalar:{approximation:p[0][0],dimension:0},approximate:true};
  return {kind:'point',points:[],previewPoint:[p[0][0],p[1][0],p[2][0]],approximate:true};
}

// Only the intersection of the target's ancestors and the driver's
// descendants is replayed. No live result, definition, or tick is edited.
function sweep(d:Definition,ctx:ConstructionContext,kernel:KernelPort,registry:ConstructionRegistry,cache:Map<string,Entry>):ConstructionResult{
  if(d.parameters.inputMembers?.some(Boolean))throw new Error('暂不能检查动态特征成员的轨迹区间');
  const [point,driver]=d.inputs.map(id=>ctx.definitions.get(id)!);
  const ancestors=new Set([point.id]);
  for(const id of ancestors)for(const input of ctx.definitions.get(id)!.inputs)ancestors.add(input);
  const ordered=ctx.order.filter(id=>ancestors.has(id)).map(id=>ctx.definitions.get(id)!);
  if(!locusDrivers(point,ordered).some(c=>c.id===driver.id))
    return {status:'invalid',reason:'指定的驱动对象已不再是此点的上游滑动条或单参数附着点'};
  const varying=new Set([driver.id]);
  const chain:Definition[]=[],fixedIds=new Set<string>();
  for(const node of ordered){
    if(node===driver||!node.inputs.some(id=>varying.has(id)))continue;
    varying.add(node.id);chain.push(node);
    for(const id of node.inputs)if(!varying.has(id))fixedIds.add(id);
  }
  if(chain.length>96)throw new Error('轨迹中的动态构造过多, 请先跟踪中间点');
  const read=(id:string)=>{
    const r=ctx.result(id);
    if(r?.status!=='valid')throw new Error((ctx.definitions.get(id)?.name??'输入')+' 当前无效');
    if(r.value.symbolic||r.value.symbolicComplex||r.value.symbolicMatrix)throw new Error('请先代入自由符号');
    return r.value;
  };
  const scalar=driver.kind==='scalar',source=read(scalar?driver.id:driver.inputs[0]);
  const spec=registry.resolve(driver.tool);
  if(!spec)throw new Error('缺少驱动对象的构造工具');
  const n=surfaceResolution(d,192);
  // Moving the traced parameter alone leaves its whole image unchanged.
  // Compare the actual fixed values by identity and retain only recent sweeps.
  const values=[...fixedIds].map(read);
  const carrierMember=driver.parameters.inputMembers?.[0];
  const signature=JSON.stringify([d.inputs,driver.tool,driver.inputs,carrierMember,scalar?driver.parameters.expressions:driver.parameters.realChart,
    chain.map(c=>[c.id,c.tool,c.inputs,c.parameters,!!registry.resolve(c.tool)])]);
  const key=d.id+'/'+n,previous=cache.get(key);
  const constants=scalar?values:[source,...values];
  if(previous?.signature===signature&&constants.every((v,i)=>v===previous.fixed[i]))return previous.result;

  const carrier=carrierMember?registry.projectMember(source,carrierMember,kernel):source;
  if(!scalar&&!acceptsValue(spec,carrier))throw new Error('驱动对象的载体缺少精度证书');
  const input=motion(driver,carrier,spec,kernel);
  const seed:Cell={moving:true,box:[]};
  const cells=new Map<string,Cell>([[driver.id,seed]]);
  [...fixedIds].forEach((id,i)=>cells.set(id,constant(values[i],kernel)));
  const steps:Step[]=chain.map(node=>{
    const tool=registry.resolve(node.tool);
    if(!tool||tool.evaluateGraph||node.tool.package!=='projective3d.basic')
      throw new Error('无法在轨迹中重算 '+node.name);
    // Several slots may refer to different members of the same host. Use
    // the projected value for both the evaluator and its interval guard.
    const inputs=node.inputs.map((id,i)=>{
      const cell=cells.get(id)!,member=node.parameters.inputMembers?.[i];
      if(!member)return cell;
      if(cell.moving)throw new Error('暂不能检查动态特征成员的轨迹区间');
      return constant(registry.projectMember(cell.value!,member,kernel),kernel);
    });
    const out:Cell={moving:true,box:[]};
    cells.set(node.id,out);
    return {d:node,inputs,tool,out,guard:intervalGuard(node,tool,inputs,kernel)};
  });
  const target=cells.get(point.id)!;
  const requireChecked=steps.some(s=>!s.tool.acceptsPreview);
  const rejected:number[]=[];
  let reason:string|undefined;
  function evaluate(i:number){
    const box=input.box(fixed(i/n));
    if(!box?.every(finite)||!box.length)return;
    seed.value=input.exact?input.exact(i,n):requireChecked&&input.checked?input.checked(box):probe(box,scalar);
    if(!seed.value){rejected.push(i);return;}
    let result:ConstructionResult|undefined;
    for(const step of steps){
      const args=step.inputs.map(c=>c.value!);
      if(args.some(v=>!acceptsValue(step.tool,v))){
        reason=step.d.name+' 需要精确或经精度检查的输入, 当前驱动只能提供数值预览';
        rejected.push(i);
        return;
      }
      result=checkedConstruction(step.tool.evaluate(step.d,args,kernel),args);
      if(result.status!=='valid'){reason??=result.reason;rejected.push(i);return;}
      step.out.value=result.value;
    }
    const p=result?.status==='valid'&&result.display?.[0];
    if(p&&p.every(x=>Number.isFinite(x)&&Math.abs(x)<=1e8))return p;
  }
  function enclosure(u:number,v:number){
    const start=input.box([Math.min(u,v),Math.max(u,v)]);
    if(!start?.every(finite))return;
    seed.box=start;
    for(const step of steps){
      const box=step.guard();
      if(!box?.every(finite))return;
      step.out.box=box;
    }
    return target.box;
  }

  const vertices:number[]=[],indices:number[]=[];
  let last:number|undefined;
  for(let i=0;i<=n;i++){
    const p=evaluate(i);
    if(!p){last=undefined;continue;}
    const index=vertices.length/3;
    vertices.push(...p);
    if(last!==undefined&&p.some((x,j)=>vertices[3*last!+j]!==x)&&enclosure((i-1)/n,i/n))indices.push(last,index);
    last=index;
  }
  if(!indices.length&&reason&&!vertices.length)return {status:'unsupported',reason};
  const value:GeometryValue={kind:'curve',points:[],approximate:true,tracedCurve:{parameter:input.parameter}};
  const result:ConstructionResult=indices.length?
    {status:'valid',value,display:[],sampledMap:{vertices,normals:[],indices}}:
    {status:'valid',value,display:null,displayReason:'当前参数范围内未取得可连接的有限实弧段'};
  // Numerical attachments reevaluate the parameter, never interpolate the mesh.
  if(indices.length&&target.box.length===3){
    // A finite interval bound alone must not reopen a failed certificate.
    const path=(u:number,v:number)=>{
      const lo=Math.floor(n*Math.min(u,v)),hi=Math.ceil(n*Math.max(u,v));
      if(!rejected.some(i=>i>=lo&&i<=hi))return enclosure(u,v);
    };
    numericPaths.set(value,{ranges:[0,1],map:u=>path(u,u)?.map(r=>r[0])??[NaN,NaN,NaN],
      continuous:([u],[v])=>!!path(u,v)});
  }
  if(cache.size>=12)cache.delete(cache.keys().next().value!);
  cache.set(key,{signature,fixed:constants,result});
  return result;
}

export function registerLocus(registry:ConstructionRegistry){
  const caches=new WeakMap<KernelPort,Map<string,Entry>>();
  for(const name of ['Locus','LocusSlider']){
    registry.register({
      reference:{package:'projective3d.basic',version:'0.1.0',name},
      inputs:['point',name==='Locus'?'point':'scalar'],output:'curve',acceptsPreview:true,acceptsNumeric:true,
      domain:'One independent slider or path point, all other inputs held fixed',
      degeneracy:'Only continuous finite real intervals are sampled',guarantee:'dynamic-expression',
      evaluate:()=>({status:'unsupported',reason:'请在包含原构造的绘图中计算轨迹'}),
      evaluateGraph(d,context,kernel){
        let cache=caches.get(kernel);
        if(!cache){cache=new Map();caches.set(kernel,cache);}
        return sweep(d,context,kernel,registry,cache);
      },
    });
  }
}
