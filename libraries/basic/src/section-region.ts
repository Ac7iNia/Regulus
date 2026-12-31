import type {ConstructionDefinition,ConstructionResult,DisplayRegion,DisplayVector3,Equation,ExactComplexInput,GeometryValue,
  HomogeneousInput,KernelPort,ScalarValue,SurfaceRegion,ToolSpecification} from '@projective3d/contracts';
import {regionClipLimit} from '@projective3d/contracts';
import {basicLibrary,compute,ConstructionRegistry,equationOf,implicitPreview,implicitQuadric,
  parameterPreview,surfaceResolution,worldEquation,type ExtensionTool} from '@projective3d/library';
import {quantities} from './quantities.ts';
import {simsonEnvelope,resampleSimsonEnvelope} from './tetrahedron/simson-envelope.ts';

type Domain=readonly SurfaceRegion[];
type Valid=Extract<ConstructionResult,{status:'valid'}>;
type Plane=NonNullable<SurfaceRegion['planes']>[number];
const unknown=(reason:string):ConstructionResult=>({status:'unsupported',reason});
const real=(z:ExactComplexInput)=>{
  if(typeof z==='string')return z;
  if(z[1]!=='0')throw new Error('数学区域需要实系数');
  return z[0];
};
const scalar=(k:KernelPort,source:string)=>compute(k,{protocolVersion:1,op:'real',source}) as Required<Pick<ScalarValue,'exact'|'approximation'>>;
const affine=(k:KernelPort,point:HomogeneousInput)=>compute(k,{protocolVersion:1,op:'affine-real',point}) as string[];
const planeValue=(p:readonly string[],c:readonly string[])=>p.map((x,i)=>'('+x+')*('+c[i]+')').join('+')+'+('+c[3]+')';

// The kernel simplifies on its ordered real embedding. If |s| cannot be
// certified in that field, leave the sign unknown. No binary64 fallback.
function sign(k:KernelPort,expression:string){
  const s=scalar(k,expression).exact;
  if(s==='0')return 0;
  if(/^-?\d+(?:\/\d+)?$/.test(s))return s.startsWith('-')?-1:1;
  return scalar(k,'sqrt(('+s+')^2)-('+s+')').exact==='0'?1:-1;
}

function domain(k:KernelPort,v:GeometryValue,side:1|-1,closed:boolean):SurfaceRegion{
  const number=(s:string)=>scalar(k,s).approximation??NaN;
  if(v.kind==='sphere'&&v.center&&v.radiusSquared){
    const center=affine(k,v.center),radiusSquared=real(v.radiusSquared),outside=side===-1;
    if(sign(k,radiusSquared)<=0)throw new Error('需要半径为正的实球');
    const radius=Math.sqrt(number(radiusSquared)),xyz=center.map(number) as [number,number,number];
    const shown=xyz.every(Number.isFinite)&&Number.isFinite(radius)&&radius>0;
    return {closed,sphere:{center,radiusSquared,outside},...!closed&&{excluded:[equationOf(v,true)]},
      preview:shown?[{shape:'sphere',center:xyz,radius,outside}]:[]};
  }
  const planes:Plane[]=[];
  if(v.kind==='plane'&&v.coordinates)planes.push({coefficients:v.coordinates.map(real),side});
  else if(v.kind==='tetrahedron'&&v.points.length===4&&side===1){
    for(let i=0;i<4;i++){
      const points=v.points.filter((_,j)=>i!==j) as [HomogeneousInput,HomogeneousInput,HomogeneousInput];
      const row=compute(k,{protocolVersion:1,op:'plane-through',points}) as {coordinates:HomogeneousInput};
      const coefficients=row.coordinates.map(real);
      const toward=sign(k,planeValue(affine(k,v.points[i]),coefficients));
      if(!toward)throw new Error('四面体退化, 无法确定内部');
      planes.push({coefficients,side:toward});
    }
  }else throw new Error('使用平面, 球或四面体内部');
  const preview:DisplayRegion[]=[],excluded:Equation[]=[];
  for(const {coefficients,side} of planes){
    const [nx,ny,nz,h]=coefficients;
    if(!closed)excluded.push(equationOf({kind:'plane',points:[],coordinates:[nx,ny,nz,h]},true));
    if(coefficients.slice(0,3).every(x=>x==='0'))throw new Error('无穷远平面没有有限半空间');
    const [x,y,z,c]=coefficients.map(number),norm=Math.hypot(x,y,z);
    if(!Number.isFinite(norm)||norm===0||!Number.isFinite(c/norm))return {closed,planes,preview:[]};
    preview.push({shape:'plane',normal:[side*x/norm,side*y/norm,side*z/norm],offset:-side*c/norm});
  }
  return {closed,planes,preview,...!closed&&{excluded}};
}

// An open boundary can contain the *whole* carrier. Removing a few sampled
// points cannot detect this case. Only an exact identity proves emptiness.
function excludedCarrier(equations:readonly Equation[]|undefined,domain:Domain,k:KernelPort){
  if(!equations)return false;
  for(const {excluded} of domain)for(const boundary of excluded??[])for(const eq of equations){
    if(eq.degree!==boundary.degree)continue;
    try{
      const terms=new Map(worldEquation(eq).terms.map(t=>[t.powers.join(),t.coefficient]));
      if(!terms.size||terms.size!==boundary.terms.length)continue;
      const first=boundary.terms[0],pivot=terms.get(first.powers.join());
      if(!pivot)continue;
      if(boundary.terms.every(({powers,coefficient:c})=>{
        const s=terms.get(powers.join());
        return s&&scalar(k,'('+s+')*('+first.coefficient+')-('+c+')*('+pivot+')').exact==='0';
      }))return true;
    }catch{/* Keep the original inequality if a basis change exceeds the field budget. */}
  }
  return false;
}

function contains(k:KernelPort,regions:Domain,point:HomogeneousInput){
  const info=compute(k,{protocolVersion:1,op:'point',point}) as {reality:string;location:string};
  if(info.reality!=='real'||info.location!=='finite')return false;
  const p=affine(k,point);
  return regions.every(({closed,planes,sphere})=>{
    const keep=(n:number)=>n>0||closed&&n===0;
    if(sphere){
      const squared=p.map((x,i)=>'(('+x+')-('+sphere.center[i]+'))^2').join('+');
      return keep((sphere.outside?-1:1)*sign(k,'('+sphere.radiusSquared+')-('+squared+')'));
    }
    return !!planes&&planes.every(({side,coefficients})=>keep(side*sign(k,planeValue(p,coefficients))));
  });
}

const preview:NonNullable<ToolSpecification['resample']>=(d,value,k)=>{
  if(value.regionEmpty)return {status:'valid',value,display:null,displayReason:'位于已排除的区域边界'};
  if(value.regionDomain?.some(r=>!r.preview.length))
    return {status:'valid',value,display:null,displayReason:'数学区域超出显示精度'};
  if(value.simsonEnvelope)return resampleSimsonEnvelope(d,value,k);
  if(value.parameterMap)return parameterPreview(d,value,k);
  if(!value.equations)return unknown('曲面缺少精确方程');
  const eq=value.equations[0];
  const result=eq.degree===2?implicitQuadric(eq,k):implicitPreview(value,surfaceResolution(d,36),d.appearance?.bounds,k);
  if(result.status!=='valid')return result;
  // Exact isolated support of a real quadric is the radical point.
  if(result.quadricSupport==='point'){
    const terms=new Map(worldEquation(eq).terms.map(t=>[t.powers.join(''),t.coefficient]));
    const coefficients=['2000','0200','0020','0002','1100','1010','1001','0110','0101','0011'].map(key=>terms.get(key)??'0');
    const radical=compute(k,{protocolVersion:1,op:'construct',tool:'SingularSpace',coefficients}) as GeometryValue;
    const rows=radical.matrix!.entries;
    if(!contains(k,value.regionDomain!,[rows[0][0],rows[1][0],rows[2][0],rows[3][0]]))
      return {...result,value,display:null,displayReason:'孤立点位于数学区域外'};
  }
  return {...result,value};
};
const restrict:ToolSpecification['evaluate']=(d,[source,boundary],k)=>{
  const args=d.parameters.scalars??[],[side,closed]=args.length?args:['1','1'];
  if(args.length!==(d.tool.name.endsWith('Sides')?2:0)||!['1','-1'].includes(side)||!['1','0'].includes(closed))
    return {status:'invalid',reason:'区域方向须为 1 或 -1, 包含边界须为 1 或 0'};
  const regions=source.regionDomain??[];
  if(regions.length>=regionClipLimit)return unknown('数学限制至多叠加两个区域');
  const regionDomain=[...regions,domain(k,boundary,side==='1'?1:-1,closed==='1')];
  const equations=source.parameterMap||source.simsonEnvelope?source.equations:[equationOf(source,true)];
  return preview(d,{...source,kind:'surface',equations,regionDomain,
    ...excludedCarrier(equations,regionDomain,k)&&{regionEmpty:true}},k);
};

function intersect(result:Valid,regionDomain:Domain,k:KernelPort):ConstructionResult{
  const v=result.value;
  if(v.approximate||v.precision&&v.precision.tier!=='exact')return unknown('无法精确核验交集的数学区域');
  if(v.kind==='curve'){
    if(excludedCarrier(v.equations,regionDomain,k))return {status:'valid',display:null,displayReason:'交线位于已排除的区域边界',
      value:{...v,regionDomain,regionEmpty:true}};
    return {...result,value:{...v,regionDomain}};
  }
  const {section,system}=v;
  const roots=section?.roots??system?.points;
  if(!roots||section?.contained||system?.common||system?.commonCurve||system?.commonCurveGenerators||
    system?.charts.some(c=>c.status==='component'||c.status==='unresolved'))
    return unknown('非孤立交集的数学区域待定');
  const indices:number[]=[];
  for(const [i,r] of roots.entries()){
    if(r.ideal||'admissible' in r&&!r.admissible)continue;
    if(!r.coordinates)return unknown('无法精确核验区域内的孤立点');
    if(contains(k,regionDomain,r.coordinates))indices.push(i);
  }
  const sectionDisplay=indices.map(i=>result.sectionDisplay?.[i]??null);
  return {...result,sectionDisplay,display:sectionDisplay.filter((p):p is DisplayVector3=>!!p),
    value:{...v,regionDomain,
      ...section&&{section:{...section,realPathOnly:true,roots:indices.map(i=>section.roots[i])}},
      ...system&&{system:{...system,points:indices.map(i=>system.points[i])}}}};
}

const measure:ToolSpecification['evaluate']=(d,[v],k)=>{
  const roots=v.section?.roots??v.system?.points;
  if(!roots||v.section?.contained||v.system?.common||v.system?.commonCurve||v.system?.commonCurveGenerators||
    v.system?.charts.some(c=>c.status==='component'||c.status==='unresolved'))
    return unknown('需要有限的孤立实交点集');
  const points:GeometryValue[]=[];
  for(const r of roots){
    if(r.ideal||'admissible' in r&&!r.admissible)continue;
    if(!r.coordinates)return unknown('交点坐标无法精确核验');
    if(!contains(k,[],r.coordinates))continue;
    if(points.some(p=>compute(k,{protocolVersion:1,op:'equivalent',a:p.coordinates!,b:r.coordinates!})===true))continue;
    points.push({kind:'point',coordinates:r.coordinates,points:[r.coordinates]});
  }
  const span=d.tool.name==='SectionSpan';
  if(span&&points.length!==2)return {status:'invalid',reason:'弦长需要恰好两个不同的有限实交点'};
  const scalar=span?quantities(k,points).distance(0,1):{exact:String(points.length),approximation:points.length,dimension:0};
  return {status:'valid',display:null,value:{kind:'scalar',points:[],scalar}};
};

export function regionTools(metadataOnly:boolean):ExtensionTool[]{
  const common={library:basicLibrary,group:'command'} as const;
  const tools:ExtensionTool[]=[];
  for(const boundary of ['plane','sphere','tetrahedron'] as const)for(const explicit of [false,true]){
    const title=boundary==='plane'?'平面':boundary==='sphere'?'球':'四面体';
    tools.push({...common,id:'Restrict_'+boundary+(explicit?'Sides':''),command:'Restrict',label:title+'限制',
      inputs:['surface',boundary],kind:'surface',description:'限定有限实点. 默认取正侧或内部并包含边界. -1 取负侧或球外, 0 排除边界.',
      ...explicit&&{scalars:2,fields:['方向','包含边界'],defaults:['1','1']},
      ...!metadataOnly&&{evaluate:restrict,resample:preview}});
  }
  tools.push({...common,id:'SimsonEnvelopeRegion',command:'SimsonEnvelope',label:'限制生成域的平面包络',
    inputs:['surface'],kind:'surface',description:'选择带数学区域的 Simson-Wallace 曲面. 不添加由边界族单独产生的包络.',
    ...!metadataOnly&&{evaluate:simsonEnvelope,resample:resampleSimsonEnvelope}});
  for(const [id,label] of [['SectionCount','有限实交点数'],['SectionSpan','两交点弦长']] as const)
    tools.push({...common,id,command:id,label,description:label,kind:'scalar',inputs:['pointSet'],...!metadataOnly&&{evaluate:measure}});
  return tools;
}

// All entry points (including nested personal tools and direct registry
// calls) reject consumers that could silently discard the semialgebraic set.
export class RegionRegistry extends ConstructionRegistry {
  override literalDefinition(d:ConstructionDefinition,v:GeometryValue){
    if(v.regionDomain||v.simsonEnvelope?.sourceDomain)return;
    return super.literalDefinition(d,v);
  }
  override register(tool:ToolSpecification){
    if(!tool.inputs.some(kind=>kind==='surface'||kind==='curve'||kind==='pointSet'))return super.register(tool);
    const name=tool.reference.name;
    const trusted=tool.reference.package===basicLibrary.package;
    const allowed=trusted&&(/^(Restrict_|Intersect(?:surface_|line_surface|curve_|System_))/.test(name)||
      ['SimsonEnvelopeRegion','SectionCount','SectionSpan','SectionPoint'].includes(name));
    super.register({...tool,evaluate:(d,inputs,k)=>{
      if(!inputs.some(v=>v.regionDomain||v.simsonEnvelope?.sourceDomain))return tool.evaluate(d,inputs,k);
      if(!allowed||inputs.some(v=>v.simsonEnvelope?.sourceDomain&&!name.startsWith('Restrict_')))
        return unknown('此作法尚不能核验数学区域或生成域');
      const result=tool.evaluate(d,inputs,k);
      if(result.status!=='valid'||!name.startsWith('Intersect'))return result;
      const regions=inputs.flatMap(v=>v.regionDomain??[]);
      if(regions.length>regionClipLimit&&result.value.kind==='curve')return unknown('交线的数学区域超过显示上限');
      return intersect(result,regions,k);
    }});
  }
}
