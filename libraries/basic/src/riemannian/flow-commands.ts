import type {ConstructionDefinition,ConstructionResult,GeometryValue,KernelPort,MetricValue,NumericCertificate,
  DisplayVector3 as Vec} from '@projective3d/contracts';
import {ball,ballBinary,dd,ddAdd as add,ddDiv as div,ddSub as sub,ddMul as mul,flowValue,worldPoint,worldVector,flowNorm,
  conjugatePoints,numericCertificate,polarNet,solveJacobi,solveGeodesic,solveTransport,tangentInput,
  type DD,type ExtensionTool,type FlowResult,type OdeOptions} from '@projective3d/library';
import {analyticCut} from './analytic-cut.ts';
import {locus} from './locus-commands.ts';
import {constant,position,rationalPosition,vector} from './arguments.ts';
import {flowCharts,transportAlong} from './flow-model.ts';
import {evaluateMetric} from './metric-jet.ts';
import {asVec,linesMap,registerRoute,representative,routes} from './flow-path.ts';

type Row=readonly DD[];
export function calculateFlow(tool:ExtensionTool,d:ConstructionDefinition,args:readonly GeometryValue[],s:string[],
  kernel:KernelPort,rounded:boolean):ConstructionResult{
  const [source,p,v]=args,project=tool.command==='ProjectTangent',name=tool.command;
  const interactive=!!kernel.interactive,flags=d.parameters;
  const original=routes.get(source);
  const mode=interactive?'f64':flags.precisionMode??original?.charts[0].metric.mode??source.metric?.mode??'f64';
  const metricId=d.inputs[0],g:MetricValue=project?
    {dimension:2,source:'induced',mode,chartId:'(u,v)',signature:'riemannian',carrier:source,carrierId:metricId}:original?.metric??source.metric!;
  if(!g)throw new RangeError('请选择已有的测地线');
  if(name==='CutLocus'){
    if(s.length&&!(constant(s[0],mode).hi>0))throw new RangeError('搜索半径须为正');
    const result=analyticCut(g,p,kernel);
    if(result)return result;
  }
  const charts=flowCharts(g,kernel,mode),chart=charts[0],n=chart.n;
  const budget=interactive?{remaining:4096,deadlineMs:performance.now()+150}:{remaining:500000};
  const pixel=kernel.surfaceFocus?.unitsPerPixel;
  const options:OdeOptions={mode,interactive,method:flags.odeSolver??'auto',budget,
    pixelTolerance:pixel===undefined?undefined:pixel*.1};
  // Keep the expensive general-purpose verifier opt-in and out of ray
  // fans and drag previews. Small polynomial reparametrizations of an
  // unrestricted flat chart can also be checked directly in a drawing.
  const simpleChange=name==='Geodesic'&&charts.length===2&&!g.carrier&&!g.lattice&&
    charts.every(c=>!c.bounds&&c.geodesic.registers.length<=40&&
      !c.metric.registers.some(r=>r.literal==='pi'||r.literal==='e')&&
      !c.quality?.registers.some(r=>!['+','-','neg','*','/','local','constant'].includes(r.op))&&
      c.transitions?.every(e=>!e.bounds&&[e.forward,e.inverse].every(q=>q.registers.length<=16&&
        q.registers.every(r=>r.literal!=='pi'&&r.literal!=='e'&&['+','-','neg','*','local','constant'].includes(r.op))))!==false);
  const straightOptions:OdeOptions=!interactive&&(charts.length===1||simpleChange)&&!chart.implicit&&!chart.bounds&&
    chart.metric.registers.every(r=>r.op==='constant')?{...options,validate:simpleChange?'when-unambiguous':true}:options;
  let initialError=0,initialResidual=0;
  const initial=()=>{
    const metric=g.mode===mode?g:{...g,mode},x=position(p,metric,kernel);
    if(g.carrier?.previewBall||g.carrier?.previewQuadric){
      // Include zero-velocity ExpMap and explicit tangent projections. They
      // can return without a single integration step or constraint check.
      const e=evaluateMetric(metric,x,kernel);
      const inherited=(source.precision?.errorBound??0)+(p.precision?.errorBound??0);
      initialResidual=e.residual;
      initialError=e.residual+32*Number.EPSILON*e.condition+(e.condition-1)*inherited;
      if(!numericCertificate('f64',initialResidual,initialError+inherited).certified)
        throw new RangeError('起点附近曲面精度不足');
    }
    return x;
  };
  const tangent=(x:Row)=>{
    const a=vector(v,g.carrier?3:n,mode,interactive);
    return g.carrier?tangentInput(chart,x,a,false,v.flowVector&&v.precision?.certified?v.precision.errorBound:0):a;
  };
  const base=(certificate:NumericCertificate=numericCertificate(mode,0,mode==='dd'?2**-101:Number.EPSILON*8))=>{
    if(interactive)return {points:[],approximate:true,precision:{...certificate,tier:'preview-only' as const,certified:false}};
    if(!certificate.certified)throw new RangeError('积分误差或守恒漂移超出当前精度');
    const precision=rounded||initialError?{...numericCertificate('f64',Math.max(certificate.residual,initialResidual),
      certificate.errorBound+initialError+(rounded?Number.EPSILON:0)),
      ...certificate.errorKind&&{errorKind:certificate.errorKind}}:certificate;
    if(!precision.certified)throw new RangeError('积分误差或守恒漂移超出当前精度');
    return {points:[],approximate:true,precision};
  };
  function arrow(x:Row,w:Row,precision?:NumericCertificate):ConstructionResult{
    x=representative(x,g.lattice);
    const a=asVec(x),b=asVec(w);
    return {status:'valid',value:{...base(precision),kind:'vector',previewBasis:[a,asVec(x.map((y,i)=>add(y,w[i])))],
      previewVector:b,flowVector:w},display:[a,[a[0]+b[0],a[1]+b[1],a[2]+b[2]]]};
  }
  function point(x:Row,precision?:NumericCertificate):ConstructionResult{
    x=representative(x,g.lattice);
    const p=asVec(x);
    return {status:'valid',value:{...base(precision),kind:'point',previewPoint:p,flowPoint:x,previewCarrierId:g.carrierId},display:[p]};
  }
  if(name==='ConjugatePoints'||name==='FirstConjugatePoint'){
    if(!original)throw new RangeError('请选择已有的测地线');
    const path=solveJacobi(charts,original.initial,original.path.end,options);
    if(path.termination)throw new RangeError('共轭点检测超出测地线定义域');
    // In dimension two compare the scalar curvature equation with the
    // full covariant system. In dimension three use an independent step
    // sequence, retaining both Jacobi columns for the multiplicity check.
    const comparison=interactive?undefined:solveJacobi(charts,original.initial,original.path.end,
      {...options,reduced:false,method:path.method==='dopri5'?'dop853':mode==='f64'?'dopri5':'auto',
        maxStep:original.path.end.hi/Math.max(8,path.steps*2)});
    if(comparison&&(!comparison.certificate.certified||comparison.termination))
      throw new RangeError('独立变分方程未通过精度核验');
    const conjugate={...conjugatePoints(path,comparison),carrierId:g.carrierId};
    const positions=conjugate.events.map(e=>worldPoint(charts,path.at(e.time)));
    if(name==='FirstConjugatePoint'){
      if(!positions.length)throw new RangeError('当前测地线区间内未检出共轭点');
      const result=point(positions[0],path.certificate);
      if(result.status!=='valid')return result;
      return {...result,value:{...result.value,conjugate}};
    }
    return {status:'valid',value:{...base(path.certificate),kind:'pointSet',conjugate},
      display:positions.map(a=>asVec(representative(a,g.lattice)))};
  }
  if(name==='JacobiField'){
    if(!original)throw new RangeError('请选择已有的测地线');
    const x=original.initial.slice(0,n);
    const input=(a:GeometryValue)=>{
      const z=vector(a,g.carrier?3:n,mode,interactive);
      return g.carrier?tangentInput(chart,x,z,false,a.precision?.errorBound):z;
    };
    const path=solveJacobi(charts,original.initial,original.path.end,{...options,field:[input(p),input(v)]});
    if(path.termination)throw new RangeError('Jacobi 场超出测地线定义域');
    const origins:Vec[]=[],vectors:Vec[]=[],tips:DD[][]=[];
    const count=Math.min(1024,Math.max(96,Math.ceil(path.steps/16)*16));
    for(let i=0;i<=count;i++){
      const y=path.field(i===count?path.end:mul(path.end,div(dd(i),dd(count))));
      const a=worldPoint(charts,y),b=worldVector(charts[y.chart],y.state.slice(0,n),y.j);
      tips.push(a.map((s,k)=>add(s,b[k])));
      if(i%(count/16)===0){origins.push(asVec(representative(a,g.lattice)));vectors.push(asVec(b));}
    }
    return {status:'valid',value:{...base(path.certificate),kind:'movingFrame',
      jacobi:{method:path.method,switches:path.resets,end:path.end,carrierId:g.carrierId},
      vectorField:{origins,vectors,carrierId:g.carrierId}},display:origins,sampledMap:linesMap([tips],g.lattice)};
  }
  if(project){
    const x=initial();
    return arrow(flowValue(chart.world,x),tangentInput(chart,x,vector(v,3,mode,interactive),true));
  }
  if(name==='ParallelTransport'||name==='ParallelTransportField'){
    const field=name==='ParallelTransportField',param=constant(s[0],mode),count=field?param.hi:1;
    if(field&&(!Number.isInteger(count)||param.lo||count<2||count>256))throw new RangeError('采样数须为 2 至 256 的整数');
    let path:FlowResult,at:(t:DD)=>{x:DD[];w:DD[]};
    const route=routes.get(p);
    let start=dd(0),end=param;
    if(route){
      if(p.geodesic?.metricId!==metricId)throw new RangeError('请选择由当前度量构造的测地线');
      if(field)end=route.path.end;
      if(end.hi<0||end.hi>route.path.end.hi)throw new RangeError('outside-domain: 参数超出测地线区间');
      const original=route.initial,x=original.slice(0,n);
      path=solveGeodesic(charts,[...original,...tangent(x)],end,straightOptions);
      at=t=>{
        const y=path.at(t),c=charts[y.chart];
        return {x:worldPoint(charts,y),w:worldVector(c,y.state.slice(0,n),y.state.slice(2*n))};
      };
    }else{
      const data=transportAlong(g,kernel,mode,p);
      start=dd(data.range[0]);if(field)end=dd(data.range[1]);
      if(end.hi<start.hi||end.hi>data.range[1])throw new RangeError('outside-domain: 参数超出曲线区间');
      const trace=(t:DD)=>flowValue(data.path,[t]);
      path=solveTransport(chart,data.program,data.path,tangent(trace(start)),start,end,options);
      at=t=>{
        const x=trace(t);
        return {x:flowValue(chart.world,x),w:worldVector(chart,x,path.at(t).state)};
      };
    }
    if(path.termination)throw new RangeError('outside-domain: 平行移动越出定义域');
    if(!field){
      const {x,w}=at(end);return arrow(x,w,path.certificate);
    }
    const origins:Vec[]=[],vectors:Vec[]=[];
    for(let i=0;i<count;i++){
      const t=i===count-1?end:add(start,mul(sub(end,start),div(dd(i),dd(count-1))));
      const {x,w}=at(t);origins.push(asVec(representative(x,g.lattice)));vectors.push(asVec(w));
    }
    return {status:'valid',value:{...base(path.certificate),kind:'movingFrame',
      vectorField:{origins,vectors,carrierId:g.carrierId}},display:origins};
  }
  const x=initial();
  if(chart.bounds&&x.some((z,i)=>z.hi<chart.bounds![2*i]||z.hi>chart.bounds![2*i+1]))
    throw new RangeError('outside-domain: 起点在定义域外');
  if(name==='ConjugateLocus'||name==='CutLocus')return locus(g,charts,x,s.length?constant(s[0],mode).hi:8,options,name==='CutLocus');
  const info={metricId,carrierId:g.carrierId,start:0};
  if(name==='GeodesicCircle'||name==='GeodesicGrid'){
    const radius=constant(s[0],mode);
    const net=polarNet(charts,x,radius,name==='GeodesicGrid',options);
    const geodesic={...info,end:radius.hi,method:net.method,steps:net.steps,switches:net.switches};
    return {status:'valid',value:{...base(net.precision),kind:'curve',geodesic},display:[],sampledMap:linesMap(net.lines,g.lattice)};
  }
  if(tool.id==='ExpMapZero'&&constant(s[0],mode).hi!==0)throw new RangeError('请指定切向量或 0');
  // Exp_p(0) = p. Check regularity at the original rational point before
  // any rounded implicit re-evaluation can lose a small translated radius.
  if(name==='ExpMap'&&chart.implicit&&rationalPosition(x)&&(!v||
    v.vector?.components.every(z=>typeof z==='string'?z==='0':z[0]==='0'&&z[1]==='0'))){
    evaluateMetric(g.mode===mode?g:{...g,mode},x,kernel);
    if(x.some(t=>Math.abs(t.hi)>1e8)){
      return {status:'valid',value:{...base(),kind:'point',flowPoint:x,previewCarrierId:g.carrierId},
        display:null,displayReason:'世界坐标超出显示范围'};
    }
    return point(x);
  }
  let velocity=v?tangent(x):Array<DD>(n).fill(dd(0));
  const length=flowNorm(chart,x,velocity);
  if(!length.hi){
    if(name==='ExpMap'){
      if(chart.implicit)tangentInput(chart,x,velocity);
      return point(flowValue(chart.world,x));
    }
    throw new RangeError('测地线初速度不能为零');
  }
  const end=name==='ExpMap'?dd(1):constant(s[0],mode);
  if(!(end.hi>0))throw new RangeError('测地线终止时间须为正');
  if(flags.geodesicParam==='arcLength')velocity=velocity.map(y=>div(y,length));
  const state=[...x,...velocity];
  const path=solveGeodesic(charts,state,end,straightOptions);
  if(name==='ExpMap'){
    if(path.termination)throw new RangeError('outside-domain: 指数映射未到达时间 1');
    return point(worldPoint(charts,path),path.certificate);
  }
  const box=path.enclosure;
  const world=box&&worldPoint(charts,path);
  const worldEndpointErrors=box?.worldAt(box.end).map((b,i)=>{
    const d=ballBinary('-',b,ball(world![i],0,'dd'));
    return (Math.abs(d.mid.hi)+Math.abs(d.mid.lo)+d.radius)*(1+8*Number.EPSILON)+4*Number.MIN_VALUE;
  });
  const value:GeometryValue={...base(path.certificate),kind:'curve',geodesic:{
    ...box&&{intervalCheck:{steps:box.steps,endpointErrors:box.absoluteError,
      verifiedSwitches:box.switches.length,worldEndpointErrors}},
    ...info,end:path.end.hi,method:path.method,steps:path.steps,switches:path.resets,termination:path.termination}};
  const sampledMap=registerRoute(value,{metric:g,charts,initial:state,path,lattice:g.lattice},interactive,pixel);
  return {status:'valid',value,display:[],sampledMap};
}
