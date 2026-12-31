import type {Equation} from '@projective3d/contracts';
import {recordBox,type GridStats} from './adaptive-grid.ts';
import {regularNeighbourhood} from './surface-certificates.ts';
import type {ConeRegion} from './surface-cone.ts';
import {boxShape} from './surface-box.ts';
import {surfaceGradient} from './surface-gradient.ts';
import {faceReturns,type ReturnPatch} from './surface-fold-arcs.ts';
import {numeric} from './polynomial.ts';
import {surfaceEdgeRoots} from './surface-edge-roots.ts';
import type {SectionCross} from './surface-section-lines.ts';

type V=[number,number,number];
export type Crossing={id:number;p:V;direction:number;t:number};
type Axis={axis:number[];sites:number[];step:number};
type Interval={lo:number;hi:number;basis:Float64Array;left?:Interval;right?:Interval};

// For each interval, store the degree-d Bernstein coefficients of the
// monomials 1,t,...,t^d. Its endpoints lie on the same half-axis, so
// each entry is a sum of like signs. Tables are shared by parallel rows.
function tree(axis:number[],d:number,lo:number,hi:number):Interval{
  const a=axis[lo],b=axis[hi],width=d+1;
  const basis=new Float64Array(width*width);
  basis[0]=1;
  for(let k=1;k<=d;k++){
    for(let i=k;i>=0;i--){
      const t=i/k;
      for(let j=k;j>=1;j--){
        const low=i<k?basis[i*width+j-1]*a*(1-t):0;
        const high=i?basis[(i-1)*width+j-1]*b*t:0;
        basis[i*width+j]=low+high;
      }
      basis[i*width]=1;
    }
  }
  const out:Interval={lo,hi,basis};
  if(hi-lo>1){
    const mid=(lo+hi)>>1;
    out.left=tree(axis,d,lo,mid);out.right=tree(axis,d,mid,hi);
  }
  return out;
}

// Restrict every row once, bounding many consecutive edges at a time.
// Descartes variation <= 1 permits the ordinary shared single-root slot.
// Only a still ambiguous individual edge needs integer isolation.
export function crossingTable(e:Equation,r:number,axes:Axis[],stats?:GridStats,owned?:(site:V)=>boolean,pending?:ConeRegion[]){
  if(e.frame||e.degree<3||e.degree>12||e.terms.length>128)return;
  // Each grid contains zero. A restriction c*t^k+d (or constant)
  // is monotone on both half-axes even when c depends on the row.
  // It has at most one cut per edge, including a zero endpoint.
  const degrees=[0,1,2].map(k=>{
    const powers=new Set(e.terms.map(t=>t.powers[k]));
    powers.delete(0);
    return powers.size>1?Math.max(...powers):0;
  });
  if(!degrees.some(Boolean))return;
  const divisions=Math.round(2*r/axes[0].step);
  const query=surfaceEdgeRoots(e,r,divisions,16384);
  let turnProbe:ReturnType<typeof surfaceEdgeRoots>|undefined;
  const [nx,ny,nz]=axes.map(x=>x.axis.length),layer=nx*ny;
  const stride=[1,nx,layer],size=[nx,ny,nz];
  const extras=new Map<number,Crossing[]>(),active=new Set<number>();
  const guard=(e.terms.length+16*e.degree+32)*Number.EPSILON;
  const terms=e.terms.map(t=>({p:t.powers,c:numeric(t.coefficient)}));
  const powers=axes.map(g=>g.axis.map(x=>Array.from({length:e.degree+1},(_,i)=>x**i)));
  const returns=faceReturns(e,r,divisions,axes,stats);
  let field:ReturnType<typeof surfaceGradient>|undefined,shape:ReturnType<typeof boxShape>|undefined;
  // A return next to a seeded singularity can replace the fine tip
  // patch with an inaccurate coarse arc. Check the entire four-cell
  // star, including its opposite cell, before committing such a turn.
  const checked=new Set<number>();
  const regular=regularNeighbourhood(e);
  function preferPatch(site:V,u:number,v:number){
    const key=3*(site[0]+nx*site[1]+layer*site[2])+(3-u-v);
    if(checked.has(key))return false;
    checked.add(key);
    field??=surfaceGradient(e);
    shape??=boxShape(field);
    let seeded=false;
    const uncertain:{low:V;high:V}[]=[];
    for(let i=0;i<2;i++)for(let j=0;j<2;j++){
      const cell:V=[...site];
      cell[u]-=i;cell[v]-=j;
      if(cell[u]<0||cell[v]<0||cell[u]>=size[u]-1||cell[v]>=size[v]-1||owned&&!owned(cell))continue;
      const low=cell.map((s,k)=>axes[k].axis[s]) as V,high=cell.map((s,k)=>axes[k].axis[s+1]) as V;
      const {g,G}=shape(low.map((s,k)=>(s+high[k])/2) as V,low.map((s,k)=>(high[k]-s)/2) as V);
      if(!g.some((x,k)=>Math.abs(x)>G[k]))uncertain.push({low,high});
      let mask=0;
      for(let c=0;c<8;c++)if(field.evaluate(c&1?high[0]:low[0],c&2?high[1]:low[1],c&4?high[2]:low[2])<0)
        mask|=1<<c;
      if(mask&&mask!==255)seeded=true;
    }
    if(!seeded||!uncertain.length)return false;
    if(stats||pending){
      // Certify the support of the return plus one cell of its seam.
      // A true critical zero in this neighbourhood must stay visible
      // in diagnostics even after the local resampling succeeds.
      for(const {low,high} of uncertain){
        if(regular(low.map((x,i)=>2*x-high[i]) as V,high.map((x,i)=>2*x-low[i]) as V))continue;
        if(pending&&pending.length<16)pending.push({low,high,reason:'depth'});
        else if(stats){stats.limited=true;recordBox(stats,low,high,'depth');}
      }
    }
    return true;
  }
  let exhausted=false,probes=0;
  let blocked:number|undefined;
  for(let k=0;k<3;k++){
    const d=degrees[k];
    if(d<2)continue;
    const u=(k+1)%3,v=(k+2)%3,axis=axes[k].axis,zero=axis.indexOf(0);
    if(zero<1)continue;
    const left=tree(axis,d,0,zero),right=tree(axis,d,zero,axis.length-1);
    const coeff=new Float64Array(d+1),mag=new Float64Array(d+1);
    const site:V=[0,0,0];
    function test({basis,lo,hi,left,right}:Interval){
      if(exhausted)return;
      let previous=0,changes=0;
      for(let i=0;i<=d;i++){
        let f=0,m=0;
        for(let j=0;j<=d;j++){
          const w=basis[i*(d+1)+j];
          f+=coeff[j]*w;m+=mag[j]*Math.abs(w);
        }
        if(!m)continue;
        if(!(Math.abs(f)>guard*m+128*Number.MIN_VALUE)){changes=2;break;}
        const sign=Math.sign(f);
        if(previous&&previous!==sign&&++changes>1)break;
        previous=sign;
      }
      // Zero controls at an endpoint may hide one additional interior
      // crossing next to a grid node. Recheck the pair in that case.
      if(changes<2&&!(changes&&lo===zero&&!mag[0])&&!(changes&&hi===zero&&!mag[0]))return;
      if(left&&right){test(left);test(right);return;}
      site[k]=lo;
      const a=site.map((s,j)=>axes[j].sites[s]),b=a.slice();
      b[k]=axes[k].sites[hi];
      const result=query(a,b);
      if(result.kind==='zero')return;
      if(result.kind!=='roots'){
        if(stats)recordBox(stats,site.map((s,i)=>axes[i].axis[s]),site.map((s,i)=>axes[i].axis[s+Number(i===k)]),'grid-budget');
        exhausted=true;return;
      }
      if(result.roots.length<2)return;
      const start=site.map((s,j)=>axes[j].axis[s]) as V;
      const list:Crossing[]=[];
      for(const root of result.roots){
        // The existing >=0 convention assigns an end root to the
        // negative half-edge. A contact without a sign change is not
        // a cut through the face.
        const {direction,t}=root;
        if(!direction||t===0&&direction>0||t===1&&direction<0)continue;
        const p:V=[...start];
        p[k]=t===1?axis[hi]:axis[lo]+t*(axis[hi]-axis[lo]);
        list.push({id:-1,p,direction,t});
      }
      if(list.length<2)return;
      // If a face has exactly two interior crossings, both on this
      // edge, the trace must turn back. Probe the returning arc and
      // detect any failure to separate its transverse roots before
      // building (and then discarding) a second full window. Test the
      // remaining three edges exactly, and only for a face we own.
      const node=site[0]+site[1]*nx+site[2]*layer;
      if(blocked===undefined&&owned&&list.length===2&&result.roots.length===2&&result.roots[0].lo>0&&
          result.roots[1].hi<1&&probes++<8){
        const empty=(p:number[],q:number[])=>{
          // Keep speculative work separate from the edge table's budget.
          const probe=turnProbe??=surfaceEdgeRoots(e,r,divisions,96);
          const hit=probe(p,q);
          return hit.kind==='roots'&&!hit.roots.length;
        };
        faces:for(const d of [u,v])for(const direction of [1,-1]){
          const j=site[d]+direction;
          if(j<0||j>=size[d])continue;
          const side=d===u?v:u,cell:V=[...site];
          cell[d]=Math.min(site[d],j);
          if(!(cell[side]<size[side]-1&&owned(cell))){
            if(cell[side]===0)continue;
            cell[side]--;
            if(!owned(cell))continue;
          }
          const x=a.slice(),y=b.slice();
          x[d]=y[d]=axes[d].sites[j];
          if(!empty(a,x)||!empty(b,y)||!empty(x,y))continue;
          if(preferPatch(site,u,v)||!returns.isolate(site,k,d,direction,list[0].t,list[1].t)){
            blocked=node-Number(site[u]===size[u]-1)*stride[u]-Number(site[v]===size[v]-1)*stride[v];
            break faces;
          }
        }
      }
      extras.set(3*node+k,list);
      for(let i=0;i<2;i++)for(let j=0;j<2;j++){
        if(site[u]-i<0||site[v]-j<0||site[u]-i>=size[u]-1||site[v]-j>=size[v]-1)continue;
        active.add(node-i*stride[u]-j*stride[v]);
      }
    }
    for(let i=0;i<size[u]&&!exhausted;i++)for(let j=0;j<size[v]&&!exhausted;j++){
      site[u]=i;site[v]=j;
      const U=powers[u][i],V=powers[v][j];
      coeff.fill(0);mag.fill(0);
      for(const {p,c} of terms){
        const value=c*U[p[u]]*V[p[v]];
        coeff[p[k]]+=value;mag[p[k]]+=Math.abs(value);
      }
      test(left);test(right);
    }
    if(exhausted){
      if(stats){
        stats.limited=true;
        recordBox(stats,[-r,-r,-r],[r,r,r],'grid-budget');
      }
      return;
    }
  }
  if(!extras.size)return;
  // A cell with several cuts on one edge shares the entire edge
  // star with its neighbours. Roll back a whole face-connected group
  // of such cells, so no retained face can border a rejected multi-cut.
  const pitch=Math.ceil((nx-1)/31);
  const bits=new Int32Array(pitch*ny*nz);
  const removed=new Set<number>();
  function discard(cell:number){
    if(!active.delete(cell))return;
    const queue=[cell];
    while(queue.length){
      const id=queue.pop()!,x=id%nx;
      removed.add(id);
      bits[Math.floor(id/nx)*pitch+Math.floor(x/31)]&=~(1<<(x%31));
      // No cell starts on a final grid plane. The unused row and
      // column on each plane prevent a step from wrapping around.
      for(const step of stride)for(const neighbour of [id-step,id+step])
        if(active.delete(neighbour))queue.push(neighbour);
    }
  }
  if(blocked!==undefined)discard(blocked);
  // Roll back only the stars that can be resampled locally. A large
  // layer can switch between even and odd corner counts many times.
  // Preserve the entire connected star if it contains narrow double
  // crossings that a four-way split cannot separate.
  function retainLayers(){
    const thin=new Set<number>(),queue:number[]=[];
    for(const [key,list] of extras){
      if(!list.some((p,i)=>i>0&&p.t-list[i-1].t<1/32))continue;
      const k=key%3,u=(k+1)%3,v=(k+2)%3,node=Math.floor(key/3);
      for(let i=0;i<2;i++)for(let j=0;j<2;j++)queue.push(node-i*stride[u]-j*stride[v]);
    }
    while(queue.length){
      const id=queue.pop()!;
      if(thin.has(id)||!active.has(id))continue;
      thin.add(id);
      for(const s of stride)queue.push(id-s,id+s);
    }
    field??=surfaceGradient(e);
    for(const id of active){
      if(thin.has(id))continue;
      const x=id%nx,y=Math.floor(id/nx)%ny,z=Math.floor(id/layer);
      let mask=0;
      for(let c=0;c<8;c++)if(field.evaluate(axes[0].axis[x+(c&1)],axes[1].axis[y+((c>>1)&1)],axes[2].axis[z+(c>>2)])<0)mask|=1<<c;
      if(mask&&mask!==255)discard(id);
    }
  }
  if(blocked!==undefined)retainLayers();
  for(const cell of active){
    const x=cell%nx;
    bits[Math.floor(cell/nx)*pitch+Math.floor(x/31)]|=1<<(x%31);
  }
  const delta=[0,1,nx,nx+1,layer,layer+1,layer+nx,layer+nx+1];
  function edge(cell:number,code:number){
    const d=code&7,k=d===1?0:d===2?1:2;
    return extras.get((cell+delta[(code>>3)&7])*3+k);
  }
  const faceKey=(cell:number,side:number)=>3*(cell+side%2*stride[side>>1])+(side>>1);
  const sections=new Map<number,SectionCross>();
  const turns=new Map<number,ReturnPatch>();
  function requestTurn(key:number,turn:ReturnPatch){
    if(turns.size>=64)return false;
    turns.set(key,turn);
    return true;
  }
  function fold(cell:number,side:number,code:number){
    const list=edge(cell,code);
    if(!list||list.length!==2)return false;
    const bit=code&7,k=bit===1?0:bit===2?1:2;
    const d=3-k-(side>>1);
    const node=cell+delta[(code>>3)&7];
    const origin:V=[node%nx,Math.floor(node/nx)%ny,Math.floor(node/layer)];
    const patch=preferPatch(origin,(k+1)%3,(k+2)%3);
    if(!returns.isolate(origin,k,d,(code>>3)&(1<<d)?-1:1,list[0].t,list[1].t))return false;
    if(!patch)return true;
    // A seeded star uses the fine grid. Keep its two isolated roots
    // until we can check the actual returning arc in the joined mesh.
    return requestTurn(faceKey(cell,side),{pairs:[[list[0].p,list[1].p]],normal:side>>1,cell})?'patch':false;
  }
  const arcs=new Map<number,number[]>();
  function restart(){
    retainLayers();
    for(const list of extras.values())for(const root of list)root.id=-1;
    returns.restart();
    arcs.clear();
  }
  function* patchEdges(){
    for(const [key,list] of extras){
      const axis=key%3,u=(axis+1)%3,v=(axis+2)%3,node=Math.floor(key/3);
      // A grid edge on a maximum face belongs to the preceding cell.
      const cell=node-Number(Math.floor(node/stride[u])%size[u]===size[u]-1)*stride[u]-
        Number(Math.floor(node/stride[v])%size[v]===size[v]-1)*stride[v];
      if(removed.has(cell))yield {node,axis,list};
    }
  }
  return {active,bits,edge,faceKey,fold,station:returns.station,arcs,discard,restart,removed,patchEdges,sections,turns,requestTurn};
}
