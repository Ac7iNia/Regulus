import type {NumericMode} from '@projective3d/contracts';
import {dd,ddAdd,ddMul,ddSub,ScalarPool,type DD} from '../numeric/dd.ts';
import {evaluateDegree,JetBasis,JetWorkspace} from '../numeric/jet-nd.ts';
import type {JetProgram} from '../numeric/jet-program.ts';
import {DensePath,OdeDomainError,OdeSolver,type OdeOptions,type OdeProblem} from '../numeric/ode.ts';
import {initialRadii} from '../numeric/validated-taylor.ts';
import {chartTransitionAt,shouldSwitchChart,type ChartTransition} from './atlas.ts';
import type {FlowChart,FlowResult} from './flow-types.ts';
import {metricSpanGuard} from './metric-step.ts';
import {transitionResidual} from './connection.ts';

// The flow tapes already contain the required spatial derivatives. At each
// stage we only evaluate their values, never a further spatial jet.
const values=new JetBasis(0,1);
function valueWork(program:JetProgram,mode:NumericMode) {
  return new JetWorkspace(program.registers,values,program.results.length,mode);
}
function evaluate(program:JetProgram,work:JetWorkspace,p:ScalarPool,start:number) {
  evaluateDegree(work,program.results,0,p.hi,undefined,p.lo,undefined,start);
}

function inBounds(bounds:readonly number[]|undefined,p:ScalarPool,x:number) {
  if (!bounds) return true;
  for (let j=0;j<bounds.length;j+=2) {
    const i=x+j/2,low=bounds[j],high=bounds[j+1],v=p.hi[i];
    if (v<low||v>high||(v===low&&p.lo[i]<0)||(v===high&&p.lo[i]>0)) return false;
  }
  return true;
}

function quality(chart:FlowChart,mode:NumericMode) {
  const program=chart.quality,work=program&&valueWork(program,mode),bounds=chart.bounds;
  return (p:ScalarPool,x:number)=>{
    if (program&&work) {
      evaluate(program,work,p,x);
      const q=work.hi[0];
      if (!(q>=0&&q<=1)) throw new RangeError('图质量须在 [0,1] 内');
      return q;
    }
    let q=1;
    if (bounds) for (let i=0;i<chart.n;++i) {
      const low=bounds[2*i],high=bounds[2*i+1],v=p.hi[x+i];
      if (Number.isFinite(high-low)) q=Math.min(q,2*Math.min(v-low,high-v)/(high-low));
    }
    return q;
  };
}

// Push forward all tangent blocks (velocity and optional parallel field)
// with exactly the same D phi, including orientation-reversing charts.
function push(state:readonly DD[],point:readonly DD[],jacobian:readonly DD[]) {
  const n=point.length,result=point.slice();
  for (let offset=n;offset<state.length;offset+=n) for (let i=0;i<n;++i) {
    let value=dd(0);
    for (let j=0;j<n;++j) value=ddAdd(value,ddMul(jacobian[i*n+j],state[offset+j]));
    result.push(value);
  }
  return result;
}

function atlas(charts:readonly FlowChart[],mode:NumericMode,size:number,tail=0):Pick<OdeProblem,'transition'|'rechart'> {
  if (charts.length===1) return {};
  const n=charts[0].n,q=charts.map(chart=>quality(chart,mode));
  const links=charts.map(chart=>chart.transitions?.map(edge=>{
    const target=charts.findIndex(c=>c.id===edge.to);
    if (edge.from!==chart.id||target<0) throw new RangeError('图集过渡映射端点无效');
    return {edge,target};
  })??[]);
  // Scalar Jacobi coefficients are invariant, unlike tangent blocks.
  function change(state:readonly DD[],point:readonly DD[],jacobian:readonly DD[]){
    if(!tail)return push(state,point,jacobian);
    return [...push(state.slice(0,-tail),point,jacobian),...state.slice(-tail)];
  }
  function reverse(edge:ChartTransition,state:readonly DD[]) {
    // An inverse may be compiled to first order only. Validate the original
    // transition at the recovered point and use its checked inverse Jacobian.
    const f=edge.inverse,w=f.evaluate(f.workspace(),state.map(z=>z.hi),undefined,state.map(z=>z.lo));
    const point=Array.from({length:n},(_,i)=>dd(w.hi[i*f.width],w.lo[i*f.width]));
    return change(state,point,chartTransitionAt(edge,point).inverse);
  }
  return {
    transition(p,_time,x,current,scratch,dwell) {
      const edges=links[current];
      if (!edges.length||dwell<2) return current;
      const source=q[current](p,x);
      if (source>=0.2) return current;
      for (let k=0;k<edges.length;++k) {
        const {edge,target}=edges[k];
        if (!inBounds(edge.bounds,p,x)) continue;
        const state=Array.from({length:size},(_,i)=>p.read(x+i));
        const map=chartTransitionAt(edge,state.slice(0,n)),{point,jacobian}=map;
        for (let i=0;i<n;++i) p.load(scratch+i,point[i]);
        if (!inBounds(charts[target].bounds,p,scratch)||!shouldSwitchChart(source,q[target](p,scratch),dwell)) continue;
        const error=transitionResidual(charts[current].metric,charts[target].metric,state.slice(0,n),map);
        const next=change(state,point,jacobian);
        for (let i=0;i<size;++i) p.load(x+i,next[i]);
        return {chart:target,error};
      }
      return current;
    },
    rechart(state,from,to) {
      const forward=links[from].find(link=>link.target===to);
      if (forward) {
        const {point,jacobian}=chartTransitionAt(forward.edge,state.slice(0,n));
        return change(state,point,jacobian);
      }
      const backward=links[to].find(link=>link.target===from);
      if (backward) return reverse(backward.edge,state);
      throw new RangeError('积分终点缺少可验证的公共坐标图');
    },
  };
}

function dot3(p:ScalarPool,out:number,a:number,b:number,temp:number) {
  p.set(out,0);
  for (let i=0;i<3;++i) {
    p.mul(temp,a+i,b+i);p.add(out,out,temp);
  }
}

/** F, gradient and Hessian provide both the Newton correction and a
 * scale-relative guard against vanishing normals. Never repair invalid
 * input vectors. Only accepted endpoints and dense samples are projected. */
function implicitConstraint(f:JetProgram,size:number,mode:NumericMode) {
  const work=new JetWorkspace(f.registers,new JetBasis(3,2),1,mode);
  const roundoff=mode==='dd'?2**-104:Number.EPSILON;
  function normal(p:ScalarPool,x:number,g:number) {
    evaluate(f,work,p,x);
    for (let i=0;i<3;++i) p.set(g+i,work.hi[i+1],work.lo[i+1]);
    dot3(p,g+3,g,g,g+4);
    const length=Math.sqrt(p.hi[g+3]),radius=Math.hypot(p.hi[x],p.hi[x+1],p.hi[x+2]);
    let scale=0;
    for (let i=4;i<10;++i) scale=Math.max(scale,Math.abs(work.hi[i]));
    if (!(length>128*roundoff*scale*radius)) throw new RangeError('隐式曲面梯度为零或过小');
    // A large world translation must not mask a normal offset comparable
    // with the local radius of curvature (exactly r on a round sphere).
    const local=scale?Math.min(Math.max(1,radius),length/scale):Math.max(1,radius);
    return Math.abs(work.hi[0])/length/local;
  }
  function correct(p:ScalarPool,start:number,g:number) {
    p.div(g+4,g+4,g+3);
    for (let j=0;j<3;++j) {
      p.mul(g+5,g+4,g+j);p.sub(start+j,start+j,g+5);
    }
  }
  return (p:ScalarPool,x:number,g:number,initial:boolean)=>{
    let drift=normal(p,x,g);
    if (initial) {
      if (drift>1024*roundoff) throw new RangeError('测地线初始点偏离隐式曲面');
    } else {
      p.set(g+4,work.hi[0],work.lo[0]);correct(p,x,g);
      const residual=normal(p,x,g);
      if (residual>1024*roundoff) {
        // A coarse interactive step can need a second Newton correction.
        p.set(g+4,work.hi[0],work.lo[0]);correct(p,x,g);
        if (normal(p,x,g)>1024*roundoff) throw new RangeError('隐式曲面 Newton 投影未收敛');
      }
    }
    for (let i=x+3;i<x+size;i+=3) {
      const length=Math.hypot(p.hi[i],p.hi[i+1],p.hi[i+2]);
      dot3(p,g+4,i,g,g+5);
      const relative=Math.abs(p.hi[g+4])/Math.sqrt(p.hi[g+3])/(!initial&&i>=x+9?Math.max(length,1):length||1);
      if (initial&&relative>(mode==='dd'?1e-23:1e-10))
        throw new RangeError('输入向量不在曲面切平面内, 请先使用 ProjectTangent');
      drift=Math.max(drift,relative);
      if (!initial) correct(p,i,g);
    }
    return drift;
  };
}

function product(p:ScalarPool,out:number,g:JetWorkspace,n:number,a:number,b:number) {
  p.set(out,0);
  for (let i=0;i<n;++i) for (let j=0;j<n;++j) {
    const k=i*n+j;
    p.scale(out+1,a+i,g.hi[k],g.lo[k]);p.mul(out+1,out+1,b+j);p.add(out,out,out+1);
  }
}

/** x,v and optionally W use the same solver, step controller and atlas.
 * Coordinates of a periodic chart remain on its universal cover throughout. */
export function solveGeodesic(charts:readonly FlowChart[],initial:readonly DD[],tMax:DD,
  options:OdeOptions={},variation?:{programs:JetProgram[];scalar:boolean}):FlowResult {
  const first=charts[0],n=first?.n,size=initial.length;
  const {initialRadii:raw,...settings}=options;
  options={...settings,initialRadii:initialRadii(raw,size)};
  if (!first||(n!==2&&n!==3)||(variation?size<4*n||size%n!==0||variation.programs.length!==charts.length:size!==2*n&&size!==3*n)||
    charts.some(c=>c.n!==n||c.metric.results.length!==n*n||c.metric.inputs>n||
      (c.implicit&&(n!==3||charts.length!==1||c.implicit.results.length!==1))||
      (c.bounds&&c.bounds.length!==2*n))) throw new RangeError('测地线初始状态或坐标图维数无效');
  const transport=!!variation||size===3*n,programs=variation?.programs??charts.map(c=>transport?c.transport:c.geodesic);
  const mode=options.interactive?'f64':options.mode??first.metric.mode;
  const metric=charts.map(c=>valueWork(c.metric,mode));
  const tail=variation?.scalar?n:0;
  const constraint=first.implicit&&implicitConstraint(first.implicit,size-tail,mode);
  const baseline=new ScalarPool(3,mode),sample=new ScalarPool(size+8,mode);
  const path=options.path??new DensePath();
  const result=new OdeSolver().solve({
    initial,tMax,program:programs[0],chartPrograms:programs,blockSize:n,...atlas(charts,mode,size,tail),
    validationChart:first,validationAtlas:{charts,tail},
    acceptSpan:metricSpanGuard(charts),
    // Measure position increments in units of distance travelled per unit
    // time. The origin of a chart and the independent W scale are arbitrary.
    referenceBlocks:variation?Array.from({length:size/n},(_,i)=>i<2?1:i):transport?[1,1,2]:[1,1],
    metric(p,_t,x,out,chart) {
      const c=charts[chart],work=metric[chart];
      if (!inBounds(c.bounds,p,x)) throw new OdeDomainError('测地线离开坐标图定义域');
      evaluate(c.metric,work,p,x);
      for (let k=0;k<n*n;++k) p.set(out+k,work.hi[k],work.lo[k]);
    },
    project:constraint?(p,_t,x,_chart,scratch)=>constraint(p,x,scratch,false):undefined,
    residual(p,_t,x,chart,scratch,start) {
      const v=x+n,w=v+n;
      let drift=start&&constraint?constraint(p,x,scratch,true):0;
      // checkMetric just evaluated this exact endpoint. Read the unmodified
      // metric values, not the in-place Cholesky factors used by the solver.
      for (let j=0;j<(transport?3:1);++j) {
        product(p,scratch,metric[chart],n,j===1?w:v,j===0?v:w);
        if (start) baseline.set(j,p.hi[scratch],p.lo[scratch]);
        else {
          p.set(scratch+1,baseline.hi[j],baseline.lo[j]);p.sub(scratch,scratch,scratch+1);
          // For orthogonal vectors the initial mixed product can vanish.
          const scale=j===2?Math.sqrt(baseline.hi[0])*Math.sqrt(baseline.hi[1]):baseline.hi[j];
          drift=Math.max(drift,Math.abs(p.hi[scratch])/(scale||1));
        }
      }
      return drift;
    },
  },{...options,mode,path});
  if(!result.certificate.certified&&mode==='f64'&&options.adaptivePrecision&&!options.interactive&&
    !options.onStep&&!options.path&&(!options.method||options.method==='auto')&&charts.length===1)
    return solveGeodesic(charts,initial,tMax,{...options,mode:'dd',adaptivePrecision:false},variation);
  return {...result,at(t:DD) {
    if (mode==='f64'?t.hi===result.end.hi:!ddSub(t,result.end).hi) return {chart:result.chart,state:result.state};
    if (!t.hi&&!t.lo&&!result.enclosure?.initialCorrection) return {chart:0,state:initial};
    const chart=path.read(t,sample,0);
    if(t.hi||t.lo)constraint?.(sample,0,size,false);
    return {chart,state:Array.from({length:size},(_,i)=>sample.read(i))};
  }};
}
