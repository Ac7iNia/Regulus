import type {ConstructionDefinition,ConstructionResult,GeometryValue,KernelPort} from '@projective3d/contracts';
import {compute,dd,DensePath,OdeSolver,ScalarPool,surfaceResolution,surfaceTriangle} from '@projective3d/library';
import {type Congruence} from './focal-charts.ts';
import {numericChart,sum} from './focal-preview.ts';
import {requireRange} from './ranges-math.ts';

type Local=NonNullable<ReturnType<ReturnType<typeof numericChart>['at']>>;
const basis=[0,1,2,3].map(i=>[0,1,2,3].map(j=>Number(i===j)));
const gap='焦点重合, 方向退化或超出实参数图, 请改用其他起点或缩短积分范围';

// A nonzero row of the quotient derivative gives both a torsal direction
// and a numerical residual test against all other rows.
function direction(p:Local){
  const u=sum(p.s,p.a.du,p.t,p.b.du),v=sum(p.s,p.a.dv,p.t,p.b.dv);
  const rows=basis.map(e=>[p.det(v,e),-p.det(u,e)]);
  const norm=rows.map(([x,y])=>Math.hypot(x,y)),best=Math.max(...norm);
  if(!p.D||!(best>0&&Number.isFinite(best)))throw Error(gap);
  const [x,y]=rows[norm.indexOf(best)].map(n=>n/best);
  const residual=Math.max(...rows.map(([a,b])=>Math.abs(x*b-y*a)/best));
  if(!(residual<=1e-9))throw Error(gap);
  return {x,y,residual};
}

export function flow(d:ConstructionDefinition,c:Congruence,uv:readonly string[],which:1|2,limit:string,
  kernel:KernelPort):ConstructionResult{
  const valueOf=(source:string)=>(compute(kernel,{protocolVersion:1,op:'real',source}) as {approximation:number|null}).approximation??NaN;
  const initial=uv.map(valueOf),span=valueOf(limit);
  requireRange(Number.isFinite(span)&&span!==0&&initial.every(Number.isFinite),'起点和非零积分长度必须有限');
  const {at}=numericChart(c,kernel);
  function sample(u:number,v:number){
    const p=at(u,v,which);
    if(!p)throw Error(gap);
    return p;
  }
  const field=(u:number,v:number)=>{
    const p=sample(u,v);
    let {x,y,residual}=direction(p);
    if(c.secant){
      // Differential of (u,v) -> (u+v,uv), inverted away from u=v.
      const ds=x,dt=y;
      x=(dt-u*ds)/(v-u);
      y=(dt-v*ds)/(u-v);
      const w=Math.hypot(x,y);
      if(!Number.isFinite(w)||!w)throw Error(gap);
      x/=w;y/=w;
    }
    return {x,y,residual};
  };
  const ref=field(initial[0],initial[1]);
  const path=new DensePath(),solver=new OdeSolver();
  const result=solver.solve({
    initial,tMax:span,
    rhs(pool,_time,i,out){
      const {x,y}=field(pool.hi[i],pool.hi[i+1]);
      // Direction is projective. Work in the open hemisphere of the initial
      // direction and stop instead of reversing a branch at a chart seam.
      const dot=x*ref.x+y*ref.y;
      if(Math.abs(dot)<1e-5)throw Error(gap);
      pool.set(out,Math.sign(dot)*x);pool.set(out+1,Math.sign(dot)*y);
    },
    residual(pool,_time,i){return field(pool.hi[i],pool.hi[i+1]).residual;}
  },{mode:'f64',method:d.parameters.odeSolver==='dop853'?'dop853':'dopri5',path,maxSteps:512,maxStep:Math.abs(span)/32});
  if(result.termination||!result.certificate.certified)throw Error(result.termination??'可展方向路径复算未通过');
  const vertices:number[]=[],indices:number[]=[],buf=new ScalarPool(2,'f64');
  const n=surfaceResolution(d,96),radius=d.appearance?.bounds??6;
  let prev:number[]|undefined;
  for(let i=0;i<=n;i++){
    let a=initial;
    if(i===n)a=result.state.map(x=>x.hi);
    else if(i){
      path.read(dd(span*i/n),buf,0);
      a=[buf.hi[0],buf.hi[1]];
    }
    const p=sample(a[0],a[1]);
    if(d.kind==='curve'){
      vertices.push(...p.p);
      if(i)indices.push(i-1,i);
      continue;
    }
    const w=sum(p.b.x[3],p.a.x,-p.a.x[3],p.b.x).slice(0,3);
    const m=Math.hypot(...w);
    if(!(m>0&&Number.isFinite(m)))throw Error(gap);
    const t=w.map(v=>v/m);
    if(prev&&prev.reduce((s,v,j)=>s+t[j]*v,0)<0)for(let j=0;j<3;j++)t[j]=-t[j];
    prev=t;
    const row=vertices.length/3;
    for(const m of [-radius,0,radius])vertices.push(...sum(1,p.p,m,t));
    if(i)for(const j of [row,row+1]){
      surfaceTriangle(indices,vertices,j-3,j,j-2);
      surfaceTriangle(indices,vertices,j-2,j,j+1);
    }
  }
  // The solver certifies the parameter trajectory only. A tessellated
  // envelope is never admissible as an exact or certified algebraic input.
  const value:GeometryValue={kind:d.kind,points:[],congruence:{...c,sheet:which},approximate:true,
    precision:{...result.certificate,tier:'preview-only',certified:false}};
  return {status:'valid',value,display:[],sampledMap:{vertices,indices,normals:[]}};
}
