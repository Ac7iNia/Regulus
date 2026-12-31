import type {ParameterTerm,SurfaceSection} from '@projective3d/contracts';
import type {ParameterPath} from './numeric-parameter.ts';
import {numeric} from './polynomial.ts';
import {numericCorrection} from './numeric-correction.ts';
import {diff,distinctClosest,dot,length,offset,project,type Constraint,type Guard} from './numeric-projection.ts';
import {sectionPieces} from './section-pieces.ts';
import {sectionConstraint} from './section-clip.ts';

type V=number[];
const inside=(p:readonly number[])=>p.every(x=>Math.abs(x)<=1);
const valid=(p:V)=>p.every(Number.isFinite);
const clamp=(p:V)=>p.map(x=>Math.min(1,Math.max(-1,x)));

// The Jacobian and all active-set steps use a unit box. A fitted parameter
// must remain in the requested finite intervals, including their endpoints.
function chart(path:ParameterPath){
  const {ranges}=path;
  const scale=ranges.filter((_,i)=>i%2===0).map((x,i)=>(ranges[2*i+1]-x)/2);
  const actual=(p:readonly number[])=>p.map((x,i)=>x===1?ranges[2*i+1]:x===-1?ranges[2*i]:
    (ranges[2*i]+ranges[2*i+1])/2+x*scale[i]);
  const clear:Guard=(p,q)=>inside(p)&&inside(q)&&(!path.continuous||path.continuous(actual(p),actual(q)));
  const map=(p:V)=>{const [u,v=0]=actual(p);return path.map(u,v);};
  function jacobian(p:V,y:V){
    if(path.derivative){
      const [u,v=0]=actual(p);
      return path.derivative(u,v).map(row=>scale.map((s,i)=>s*row[i]));
    }
    const columns=p.map((x,i)=>{
      // Real expressions provide interval guards instead of derivatives.
      // Take a one-sided difference near a finite endpoint.
      for(let h=Number.EPSILON**(1/3),k=0;k<14;k++,h/=2){
        const a=p.slice(),b=p.slice();
        a[i]=x+h;b[i]=x-h;
        const u=clear(p,a)?map(a):undefined,v=clear(p,b)?map(b):undefined;
        if(u&&v&&valid(u)&&valid(v))return diff(u,v).map(t=>t/(2*h));
        if(u&&valid(u)&&x-h< -1)return diff(u,y).map(t=>t/h);
        if(v&&valid(v)&&x+h>1)return diff(y,v).map(t=>t/h);
      }
      return y.map(()=>NaN);
    });
    return y.map((_,i)=>columns.map(c=>c[i]));
  }
  function restriction(poly:readonly ParameterTerm[]):Constraint{
    const evaluate=sectionConstraint(poly);
    return p=>{
      const {value,row}=evaluate(actual(p));
      return {value,row:row.map((x,i)=>x*scale[i])};
    };
  }
  return {map,clear,jacobian,restriction,surface:scale.length===2,tolerance:path.derivative?2e-12:1e-9};
}

function direction(p:V,rows:V[],toward:V,normal?:V){
  const admissible=(d:V)=>d.every((x,i)=>Math.abs(p[i])<1||x*p[i]<=0);
  const zero=p.map(()=>0);
  const line=(axis:V)=>{
    const v=rows.map(r=>dot(r,axis)),m=length(v);
    if(!m||!Number.isFinite(m))return;
    const t=dot(v.map(x=>x/m),toward)/m;
    const d=axis.map(x=>x*t);
    return admissible(d)?d:zero;
  };
  if(normal){
    const m=length(normal);
    return line([-normal[1]/m,normal[0]/m]);
  }
  const full=numericCorrection(rows,toward);
  if(!full||admissible(full))return full;
  if(p.length===1)return zero;
  // When a parameter is locked, solve again with the other column.
  // Clipping the unrestricted solve is wrong for a sheared chart.
  const choices=[line([1,0]),line([0,1])].filter((x):x is V=>!!x);
  const gain=(d:V)=>dot(rows.map(r=>dot(r,d)),toward);
  return choices.sort((a,b)=>gain(b)-gain(a))[0];
}

type Chart=ReturnType<typeof chart>;
function refine(c:Chart,start:V,seed:V,cut?:Constraint){
  const lift=(x:V)=>cut?project(x,[cut],c.clear)?.p:x;
  let p=lift(seed);
  if(!p||!c.clear(p,p))return;
  let point=c.map(p);
  let previous:{p:V;axis:V;gap:number}|undefined;
  for(let k=0;k<36;k++){
    if(!valid(point))return;
    const rows=c.jacobian(p,point),toward=diff(start,point);
    if(!rows.every(valid))return;
    if(length(toward)<128*Number.EPSILON*(1+length(point)))return point;
    const local=direction(p,rows,toward,cut?.(p).row);
    if(!local||!valid(local))return;
    let d=local;
    // On a one-dimensional path the tangential displacement is a
    // scalar root problem. Its variation can be arbitrarily small near
    // a curvature center. Use a secant when the two tangents agree up
    // to orientation, retaining the same guard and descent checks.
    const size=length(local),gap=length(rows.map(r=>dot(r,local)));
    if((cut||p.length===1)&&size>0&&gap>0){
      const axis=local.map(v=>v/size);
      if(previous){
        const align=dot(previous.axis,axis);
        if(Math.abs(align)>.75){
          const h=dot(diff(p,previous.p),previous.axis);
          const step=h*gap/(previous.gap-Math.sign(align)*gap);
          if(step>0&&Number.isFinite(step))d=axis.map(x=>x*Math.min(.5,step));
        }
      }
      previous={p,axis,gap};
    }
    let bound=1;
    for(let i=0;i<d.length;i++)if(d[i])bound=Math.min(bound,(Math.sign(d[i])-p[i])/d[i]);
    const small=Math.max(size,length(d))<c.tolerance&&gap<c.tolerance*(1+length(point));
    let improved=false;
    for(let t=bound;t>bound/4096;t/=2){
      const q=clamp(offset(p,d,t));
      if(!c.clear(p,q))continue;
      const x=lift(q);
      if(!x||!c.clear(p,x))continue;
      const y=c.map(x),move=diff(y,point);
      if(!valid(y))continue;
      if(small)return 2*dot(move,toward)>dot(move,move)?y:point;
      if(2*dot(move,toward)<=dot(move,move)){
        // Near a stationary foot the decrease can be below the rounding
        // error of its world coordinates. Require a smaller projected
        // correction before allowing such a final polishing step.
        if(length(d)>1e-6||length(move)>1e-6*(1+length(point)))continue;
        const next=direction(x,c.jacobian(x,y),diff(start,y),cut?.(x).row);
        if(!next||length(next)>=.85*size)continue;
      }
      p=x;point=y;improved=true;break;
    }
    if(!improved)return;
  }
}

// The parameter box belongs to the immutable map. Cache only seeds from
// the original function, never the winning branch of a previous pick.
type Seed={p:V;point:V};
const charts=new WeakMap<ParameterPath,{c:Chart;seeds:Seed[];n:number}>();
function searchGrid(path:ParameterPath){
  const hit=charts.get(path);
  if(hit)return hit;
  const c=chart(path),n=c.surface?16:128,seeds:Seed[]=[];
  for(let i=0;i<=n;i++)for(let j=0;j<=(c.surface?n:0);j++){
    const p=c.surface?[2*i/n-1,2*j/n-1]:[2*i/n-1],point=c.map(p);
    if(valid(point))seeds.push({p,point});
  }
  const grid={c,n,seeds};
  charts.set(path,grid);
  return grid;
}

const matches=(p:V,start:V)=>valid(p)&&Math.hypot(p[0]-start[0],p[1]-start[1],p[2]-start[2])<=
  32*Number.EPSILON*(1+length(start));

// Seed from the original expressions, never a sampled mesh or a pixel.
// Retain separated candidates to allow distinct local minima and ties.
export function parameterAttachment(path:ParameterPath,start:V,section?:SurfaceSection,boundary:V[]=[]){
  if(section?.realParameters==='empty'||section?.realParameters==='excluded-base')return;
  if(section?.isolated){
    const uv=section.isolated.uv.map(numeric);
    if(uv.some((x,i)=>x<path.ranges[i*2]||x>path.ranges[i*2+1]))return;
    if(path.continuous&&!path.continuous(uv,uv))return;
    const point=path.map(uv[0],uv[1]);
    if(valid(point))return point;
    return;
  }
  // Common graph maps (u,v,f(u,v)) allow an inexpensive inverse guess.
  // Check *all* output coordinates and the source domain. A nearby mesh
  // hit is insufficient, as is any match on an unverified section.
  if(!section&&!boundary.length){
    const [a,b,c,d]=path.ranges,u=start[0],v=c===undefined?0:start[1];
    if(u>=a&&u<=b&&(c===undefined||v>=c&&v<=d)){
      const uv=c===undefined?[u]:[u,v];
      if(!path.continuous||path.continuous(uv,uv)){
        const y=path.map(u,v);
        if(matches(y,start))return y;
      }
    }
  }
  const {c,n,seeds}=searchGrid(path);
  const cuts=section&&!section.contained?sectionPieces(section.polynomial).map(c.restriction):[undefined];
  const ordered=seeds.map(({p,point:y})=>({p,distance:Math.hypot(y[0]-start[0],y[1]-start[1],y[2]-start[2])}));
  ordered.sort((a,b)=>a.distance-b.distance);
  const selected:V[]=[];
  for(const {p,distance} of ordered){
    if(!Number.isFinite(distance))break;
    if(selected.some(q=>length(diff(p,q))<4/n))continue;
    selected.push(p);
    if(selected.length===10)break;
  }
  const candidates:(V|undefined)[]=[];
  for(const cut of cuts)for(const p of selected){
    const y=refine(c,start,p,cut);
    if(y&&!boundary.length&&matches(y,start))return y;
    candidates.push(y);
  }
  return distinctClosest(start,[...candidates,...boundary],8*c.tolerance);
}
