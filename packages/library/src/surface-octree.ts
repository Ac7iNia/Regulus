export {balancedSurface} from './surface-balanced-tree.ts';
import type {Equation} from '@projective3d/contracts';
import {gridDepth,recordBox,type GridPoint,type GridStats} from './adaptive-grid.ts';
import {numeric} from './polynomial.ts';
import {squareRemainder} from './surface-support.ts';
import {surfaceEdgeRoots} from './surface-edge-roots.ts';
import type {surfaceGradient} from './surface-gradient.ts';

type V=[number,number,number];
type Field=ReturnType<typeof surfaceGradient>;

// Bernstein coefficients of 1,x,...,x^d on [a,b], all in degree d.
// A degree-d control is the mean product over draws without replacement
// from d endpoints (i upper, d-i lower). Cache only the current level.
function basis(a:number,b:number,d:number){
  let rows=[Float64Array.of(1)];
  for(let n=1;n<=d;n++){
    const next=[new Float64Array(n+1).fill(1)];
    for(let k=1;k<=n;k++){
      const prev=rows[k-1],row=new Float64Array(n+1);
      for(let i=0;i<=n;i++)row[i]=((i?i*b*prev[i-1]:0)+(i<n?(n-i)*a*prev[i]:0))/n;
      next.push(row);
    }
    rows=next;
  }
  return rows;
}

// Touching boxes must share a depth. Only components with no common
// vertex can stop independently. Do not let a resolved shell consume
// the remaining depth budget of a much smaller disconnected component.
function groups(cells:GridPoint[][]){
  const parents=cells.map((_,i)=>i),owners=new Map<number,number>();
  function root(i:number){
    while(i!==parents[i]){parents[i]=parents[parents[i]];i=parents[i];}
    return i;
  }
  cells.forEach((cell,i)=>{
    for(const point of cell){
      const previous=owners.get(point.id);
      if(previous===undefined)owners.set(point.id,i);
      else parents[root(i)]=root(previous);
    }
  });
  const parts=new Map<number,number[]>();
  cells.forEach((_,i)=>{
    const key=root(i);
    if(!parts.has(key))parts.set(key,[]);
    parts.get(key)!.push(i);
  });
  return parts.values();
}

// Second chance for an unseeded display region. Empty leaves can exit at
// any depth. Potentially intersecting leaves advance a full level together
// so neighbouring cuts share the same lattice even across a thin shell.
// A failed search never establishes that the mathematical locus is empty.
export function hiddenSurface(e:Equation,r:number,n:number,field:Field,
    emit:(cell:GridPoint[])=>void,stats?:GridStats,seeds?:V[]){
  if(e.frame||e.degree<3||e.degree>12||!e.terms.length||e.terms.length>128||!(r>0&&Number.isFinite(r)))return;
  const terms=e.terms.map(({coefficient,powers:[i,j,k]})=>({i,j,k,c:numeric(coefficient)}));
  const degrees=[0,1,2].map(d=>Math.max(...e.terms.map(t=>t.powers[d])));
  if(degrees.some(d=>!d)||terms.some(t=>!t.c||!Number.isFinite(t.c)))return;
  const [dx,dy,dz]=degrees;
  const rem=squareRemainder(e);
  const lower=rem?.every(t=>t.c&&Number.isFinite(t.c)&&t.i<=dx&&t.j<=dy&&t.k<=dz)?rem:undefined;
  const unit=(dx+1)*(dy+1)*(dz+1)*terms.length;
  let budget=48_000_000,nextId=0;
  let previous:V[]=seeds??[[0,0,0]];
  const initial=seeds?n*2**gridDepth(n):1;
  const target=Math.min(1800,Math.max(384,n*n/2));
  const maxDepth=36-Math.ceil(Math.log2(initial));
  for(let depth=1;depth<=maxDepth;depth++){
    const divisions=initial*2**depth,step=2*r/divisions;
    const first=depth===1&&!seeds;
    function unresolved(reason:'grid-budget'|'roundoff'|'depth'){
      if(!stats)return;
      stats.limited=true;
      const low:V=[Infinity,Infinity,Infinity],high:V=[-Infinity,-Infinity,-Infinity];
      for(const cell of previous)for(let j=0;j<3;j++){
        low[j]=Math.min(low[j],first?-r:2*step*cell[j]);
        high[j]=Math.max(high[j],first?r:2*step*(cell[j]+1));
      }
      recordBox(stats,low,high,reason);
    }
    if(previous.length*8*unit>budget){unresolved('grid-budget');return;}
    budget-=previous.length*8*unit;
    if(stats){stats.cells+=previous.length*8;stats.depth=Math.max(stats.depth,depth);}
    const tables=degrees.map(d=>{
      const cache=new Map<number,ReturnType<typeof basis>>();
      return (i:number)=>{
        let data=cache.get(i);
        if(!data){data=basis(i*step,(i+1)*step,d);cache.set(i,data);}
        return data;
      };
    });
    const active:V[]=[],cells:GridPoint[][]=[];
    const cuts=new Set<number>(),trusted=new Set<number>();
    const nodes=new Map<string,GridPoint>();
    const axes=terms.map(()=>({x:new Float64Array(0),y:new Float64Array(0),z:new Float64Array(0),c:0}));
    for(const parent of previous)for(let oct=0;oct<8;oct++){
      const x=2*parent[0]+(oct&1)-Number(first);
      const y=2*parent[1]+((oct>>1)&1)-Number(first);
      const z=2*parent[2]+(oct>>2)-Number(first);
      const X=tables[0](x),Y=tables[1](y),Z=tables[2](z);
      if(lower){
        let positive=true;
        test:for(let i=0;i<=dx;i++)for(let j=0;j<=dy;j++)for(let k=0;k<=dz;k++){
          let sum=0,mag=0;
          for(const t of lower){
            const value=t.c*X[t.i][i]*Y[t.j][j]*Z[t.k][k];
            sum+=value;mag+=Math.abs(value);
          }
          if(!(sum>mag*Number.EPSILON*(lower.length+12*e.degree+16))){positive=false;break test;}
        }
        if(positive)continue;
      }
      for(let i=0;i<terms.length;i++){
        const t=terms[i],a=axes[i];
        a.x=X[t.i];a.y=Y[t.j];a.z=Z[t.k];a.c=t.c;
      }
      // Each half-axis has one sign. The sum of absolute products
      // bounds cancellation in the coefficient test. Retain uncertainty.
      let pos=false,neg=false;
      const guard=Number.EPSILON*(terms.length+12*e.degree+16);
      controls:for(let k=0;k<=dz;k++)for(let j=0;j<=dy;j++)for(let i=0;i<=dx;i++){
        let sum=0,size=0;
        for(const a of axes){
          const t=a.c*a.x[i]*a.y[j]*a.z[k];
          sum+=t;size+=Math.abs(t);
        }
        if(!Number.isFinite(size)){unresolved('roundoff');return;}
        if(sum>=-guard*size)pos=true;
        if(sum<=guard*size)neg=true;
        if(pos&&neg)break controls;
      }
      if(!pos||!neg)continue;
      active.push([x,y,z]);
      const cell:GridPoint[]=[];
      let lo=Infinity,hi=-Infinity;
      for(let i=0;i<8;i++){
        const a=x+(i&1),b=y+((i>>1)&1),c=z+(i>>2),key=a+','+b+','+c;
        let p=nodes.get(key);
        if(!p){
          const point:V=[a*step,b*step,c*step];
          p={id:nextId++,p:point,f:field.evaluate(...point),g:0};
          if(!Number.isFinite(p.f)){unresolved('roundoff');return;}
          nodes.set(key,p);
        }
        cell.push(p);lo=Math.min(lo,p.f);hi=Math.max(hi,p.f);
      }
      const index=cells.push(cell)-1;
      if(lo<0&&hi>=0){
        cuts.add(index);
        if(lo<0&&hi>0){
          let bound=0;
          for(const {i,j,k,c} of terms)bound+=Math.abs(c)*
            (step*Math.max(Math.abs(x),Math.abs(x+1)))**i*
            (step*Math.max(Math.abs(y),Math.abs(y+1)))**j*
            (step*Math.max(Math.abs(z),Math.abs(z+1)))**k;
          if(lo< -bound*guard&&hi>bound*guard)trusted.add(index);
        }
      }
    }
    if(!active.length)return;
    const capped=depth===maxDepth||active.length*8*unit>budget;
    if(!capped&&cuts.size<target){previous=active;continue;}
    const pending:V[]=[];
    const roots=surfaceEdgeRoots(e,r,divisions,2048);
    const visited=new Uint8Array(nextId);
    const guard=Number.EPSILON*(terms.length+12*e.degree+16);
    // Restrict every shared edge of an active component, including
    // same-sign cells. At most one Bernstein variation with strict
    // endpoint signs permits the usual single crossing. A cancellation
    // or multiple variations require exact lattice isolation instead.
    function ambiguous(site:V,corner:number,d:number){
      const X=tables[0](site[0]),Y=tables[1](site[1]),Z=tables[2](site[2]);
      let previous=0,changes=0;
      for(let j=0;j<=degrees[d];j++){
        const a=d===0?j:corner&1?dx:0,b=d===1?j:corner&2?dy:0,c=d===2?j:corner&4?dz:0;
        let sum=0,size=0;
        for(const t of terms){
          const value=t.c*X[t.i][a]*Y[t.j][b]*Z[t.k][c];
          sum+=value;size+=Math.abs(value);
        }
        if(!(Math.abs(sum)>guard*size+128*Number.MIN_VALUE))return true;
        const sign=Math.sign(sum);
        if(previous&&sign!==previous&&++changes>1)return true;
        previous=sign;
      }
      return false;
    }
    // At the last affordable level, a pair of crossings may require
    // only one shared transverse plane. Bisect that whole slab within
    // the component, including same-sign boxes. Faces on its two ends
    // are unchanged. Verify the split edges and every new in-plane edge
    // on the finer integer lattice before replacing any parent.
    function splitSlab(part:number[],axis:number,site:number){
      const affected=part.filter(i=>active[i][axis]===site);
      const cost=2*unit*affected.length;
      if(affected.length>2048||budget<cost||depth===maxDepth)return;
      budget-=cost;
      if(stats)stats.cells+=2*affected.length;
      const query=surfaceEdgeRoots(e,r,2*divisions,16384);
      const station=new Map<number,GridPoint>(),children:GridPoint[][]=[];
      const flag=1<<axis;
      for(const index of affected){
        const cell=cells[index],left=cell.slice(),right=cell.slice();
        const corner=(i:number)=>active[index].map((x,j)=>2*(x+((i>>j)&1))) as V;
        for(let i=0;i<8;i++)if(!(i&flag)){
          const key=cell[i].id;
          let mid=station.get(key);
          if(!mid){
            const a=corner(i);
            a[axis]++;
            const p=a.map(x=>x*step/2) as V;
            const f=field.evaluate(...p);
            if(!Number.isFinite(f))return;
            mid={id:nextId++,p,f,g:0};
            station.set(key,mid);
          }
          left[i|flag]=right[i]=mid;
        }
        for(const child of [left,right]){
          for(let i=0;i<8;i++)for(let d=0;d<3;d++)if(!(i&(1<<d))){
            if(d!==axis&&!!(i&flag)!==(child===left))continue;
            const a=corner(i),b=corner(i|(1<<d));
            a[axis]=2*site+Number(d!==axis||child===right);
            b[axis]=a[axis]+Number(d===axis);
            const result=query(a,b);
            if(result.kind!=='roots'||result.roots.length>1)return;
            const from=child[i].f,to=child[i|(1<<d)].f;
            if(!from||!to||result.roots.length!==Number((from<0)!==(to<0)))return;
            if(result.roots.length&&result.roots[0].direction!==Math.sign(to))return;
          }
          if(child.some(q=>q.f<0)&&child.some(q=>q.f>0))children.push(child);
        }
      }
      if(stats)stats.depth=Math.max(stats.depth,depth+1);
      return children;
    }
    for(const part of groups(cells)){
      const straddling=part.filter(i=>cuts.has(i)).map(i=>cells[i]);
      const postpone=()=>{for(const i of part)pending.push(active[i]);};
      if(!part.some(i=>trusted.has(i))||(!capped&&straddling.length<target)){
        postpone();continue;
      }
      const split:{index:number;axis:number;site:number}[]=[];
      check:for(const index of part){
        const cell=cells[index],origin=active[index];
        for(let i=0;i<8;i++)for(let d=0;d<3;d++)if(!(i&(1<<d))){
          const id=cell[i].id;
          if(visited[id]&(1<<d))continue;
          visited[id]|=1<<d;
          if(!ambiguous(origin,i,d))continue;
          const a=origin.map((q,j)=>q+((i>>j)&1)),b=a.slice();b[d]++;
          const result=roots(a,b);
          if(result.kind==='roots'&&result.roots.length<=1)continue;
          split.push({index,axis:d,site:a[d]});
          if(!capped)break check;
        }
      }
      if(!split.length||capped){
        if(split.length){
          const {axis,site}=split[0];
          const children=split.every(s=>s.axis===axis&&s.site===site)&&splitSlab(part,axis,site);
          if(children){
            for(const i of part)if(active[i][axis]!==site&&cuts.has(i))emit(cells[i]);
            for(const child of children)emit(child);
            continue;
          }
          if(stats){
            stats.limited=true;
            for(const {index} of split)recordBox(stats,cells[index][0].p,cells[index][7].p,depth===maxDepth?'depth':'grid-budget');
          }
        }
        if(straddling.length<target)unresolved(depth===maxDepth?'depth':'grid-budget');
        for(const cell of straddling)emit(cell);
      }else postpone();
    }
    if(!pending.length)return;
    if(depth===maxDepth){
      if(stats){
        stats.limited=true;
        for(const p of pending)recordBox(stats,p.map(v=>v*step),p.map(v=>(v+1)*step),'depth');
      }
      return;
    }
    previous=pending;
  }
}
