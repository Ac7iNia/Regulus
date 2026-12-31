import type {ConstructionResult,MetricValue,DisplayVector3 as Vec} from '@projective3d/contracts';
import {geodesicRay,numericCut,type DD,type FlowChart,type OdeOptions} from '@projective3d/library';

type Fan={points:number[][];lines:number[][][];residual:number;truncated:boolean;radius:number};
function firstWave(ray:(angle:number)=>ReturnType<typeof geodesicRay>,radius:number):Fan{
  const hits:(number[]|undefined)[]=[];
  let residual=0,truncated=false;
  for(let i=0;i<128;i++){
    const r=ray(Math.PI*i/64);
    residual=Math.max(residual,r.error);
    truncated||=r.boundary;
    hits.push(r.conjugate?r.at(r.end).world:undefined);
  }
  const points:number[][]=[],lines:number[][][]=[];
  const first=hits.find(p=>p!==undefined);
  if(first&&hits.every(p=>p&&Math.hypot(...p.map((x,i)=>x-first[i]))<=Math.max(residual*8,1e-8*radius)))
    points.push(first);
  else{
    // Start just after a missing ray. Never join two ends across a gap.
    const gap=hits.indexOf(undefined);
    let line:number[][]=[];
    for(let i=0;i<=hits.length;i++){
      const p=hits[(gap+1+i)%hits.length];
      if(p)line.push(p);
      if(!p||i===hits.length){
        if(line.length>1)lines.push(line);
        else if(line.length)points.push(line[0]);
        line=[];
      }
    }
  }
  return {points,lines,residual,truncated,radius};
}

export function locus(g:MetricValue,charts:readonly FlowChart[],x:readonly DD[],radius:number,options:OdeOptions,cut:boolean):ConstructionResult{
  if(g.dimension!==2||g.signature!=='riemannian')throw new RangeError('轨迹需要二维正定度量');
  if(!(radius>0&&Number.isFinite(radius)))throw new RangeError('搜索半径须为正');
  const ray=(theta:number)=>{
    for(let i=0;;i++){
      try{
        const r=geodesicRay(charts,x,theta,radius/2**i,options);
        return i?{...r,boundary:true}:r;
      }catch(error){
        // Only a singular chart or domain permits a shorter search. Never
        // swallow a budget, phase, or precision failure as an empty locus.
        if(i>=6||!(error instanceof RangeError)||!/局部度量接近奇异|局部度量非正定|梯度为零或过小|outside-domain/.test(error.message))throw error;
      }
    }
  };
  const c=charts[0];
  // chartBounds lifts only axes whose embedding and metric are periodic.
  const periods=g.carrier&&!c.implicit?[0,1].map(i=>!c.bounds||c.bounds[i*2]===-Infinity&&c.bounds[i*2+1]===Infinity?2*Math.PI:0):undefined;
  const fan:Fan=options.interactive?{points:[],lines:[],residual:0,truncated:false,radius}:
    cut?numericCut(ray,radius,{charts,implicit:!!c.implicit,lattice:g.lattice?.map(y=>y.hi),periods}):firstWave(ray,radius);
  const {points,lines,residual,truncated}=fan;
  const vertices:number[]=[],parts:{start:number;count:number}[]=[];
  for(const line of lines){
    parts.push({start:vertices.length/3,count:line.length});
    for(const p of line)vertices.push(...p);
  }
  if(![...vertices,...points.flat()].every(y=>Math.abs(y)<=1e8))throw new RangeError('轨迹超出显示范围');
  const info={carrierId:g.carrierId,radius:fan.radius,truncated};
  // A finite angular sample cannot certify the topology of the whole locus.
  return {status:'valid',display:points.map(([a,b,c]):Vec=>[a,b,c]),sampledMap:{vertices,parts,indices:[],normals:[]},
    value:{kind:'curve',points:[],approximate:true,
      ...cut?{cutLocus:{...info,locusKind:'numeric-candidate' as const,residual}}:{conjugateLocus:info},
      precision:{mode:options.mode??g.mode,tier:'preview-only',certified:false,residual,errorBound:residual}}};
}
