import type {Equation} from '@projective3d/contracts';
import {surfaceEdgeRoots} from './surface-edge-roots.ts';
import {recordBox,type GridStats} from './adaptive-grid.ts';

type V=[number,number,number];
type Axis={axis:number[];sites:number[];step:number};
type Point={id:number;p:V};
export type ReturnPatch={pairs:[V,V][];normal:number;cell:number};

// Isolation proves a return exists. Verify that the accepted patch
// actually traces it between the isolated endpoints, through at least
// one interior vertex, with opposite incidences on both sides.
export function joinedReturn({vertices:v,indices:I}:{vertices:number[];indices:number[]},
    {pairs,normal}:ReturnPatch,low:V,high:V,radius:number){
  const u=(normal+1)%3,w=(normal+2)%3,plane=pairs[0][0][normal];
  const inside=(i:number)=>v[3*i+normal]===plane&&v[3*i+u]>=low[u]&&v[3*i+u]<=high[u]&&
    v[3*i+w]>=low[w]&&v[3*i+w]<=high[w];
  const next=new Map<number,Set<number>>();
  for(let j=0;j<I.length;j++){
    const p=I[j];
    if(!inside(p))continue;
    const q=I[j-j%3+(j+1)%3];
    if(!inside(q))continue;
    const neighbours=next.get(p)??new Set<number>();
    if(neighbours.has(q))return false;
    neighbours.add(q);next.set(p,neighbours);
    // At the window boundary exactly one incident triangle is required.
    if(Math.abs(plane)===radius){
      const back=next.get(q)??new Set<number>();
      back.add(p);next.set(q,back);
    }
  }
  const nodes=[...next.keys()];
  const endpoint=(p:V)=>nodes.filter(i=>[u,w].every(d=>Math.abs(v[3*i+d]-p[d])<=1e-9*(high[d]-low[d])));
  for(const [a,b] of pairs){
    const from=endpoint(a),to=endpoint(b);
    if(from.length!==1||to.length!==1||from[0]===to[0])return false;
    let id=from[0],previous=-1;
    const fold=a[u]===b[u]||a[w]===b[w];
    for(;;){
      const neighbours=next.get(id);
      if(!neighbours)return false;
      next.delete(id);
      if(previous!==-1&&!neighbours.delete(previous))return false;
      if(id===to[0]){
        if(neighbours.size||fold&&previous===from[0])return false;
        break;
      }
      if(previous!==-1&&![u,w].every(d=>low[d]<v[3*id+d]&&v[3*id+d]<high[d]))return false;
      if(neighbours.size!==1)return false;
      previous=id;
      id=neighbours.values().next().value!;
    }
  }
  return !next.size;
}

// A single chord between two roots of one edge would lie *on* that
// edge. Locate the returning arc in the shared face instead. Use three
// intermediate fibres transverse to the original edge. Exactly one
// interior crossing on each is required. A loop could only contribute
// an even number, so the selected points belong to the return arc.
export function faceReturns(e:Equation,r:number,divisions:number,axes:Axis[],stats?:GridStats){
  const scale=2**Math.min(32,Math.floor(Math.log2(2**48/divisions)));
  let query:ReturnType<typeof surfaceEdgeRoots>|undefined;
  const [nx,ny]=axes.map(a=>a.axis.length),area=nx*ny;
  const sites=new Map<number,Point[]>();
  function isolate(origin:V,k:number,d:number,direction:number,lo:number,hi:number){
    const normal=3-k-d,edge=origin[0]+nx*origin[1]+area*origin[2];
    const key=3*(edge-(direction<0?[1,nx,area][d]:0))+normal;
    if(sites.has(key))return true;
    const base=origin.map((s,j)=>axes[j].sites[s]*scale);
    const width=axes[k].sites[origin[k]+1]*scale-base[k];
    const other=origin[d]+direction;
    function fail(reason:'grid-budget'|'roundoff'|'depth'){
      if(stats){
        stats.limited=true;
        recordBox(stats,origin.map((s,j)=>axes[j].axis[s]),
          origin.map((s,j)=>axes[j].axis[s+(j===k?1:j===d?direction:0)]),reason);
      }
      return false;
    }
    if(!(scale>=1&&(hi-lo)*width>=8))return fail('roundoff');
    const stations:Point[]=[];
    const along=axes[k].axis,start=along[origin[k]],length=along[origin[k]+1]-start;
    const across=axes[d].axis;
    const probe=query??=surfaceEdgeRoots(e,r,divisions*scale,3072);
    for(let j=1;j<=3;j++){
      const a=base.slice(),offset=Math.round((lo+(hi-lo)*j/4)*width);
      a[k]+=offset;
      const b=a.slice();b[d]=axes[d].sites[other]*scale;
      const result=probe(a,b);
      if(result.kind!=='roots')return fail(result.kind==='limited'?'grid-budget':'depth');
      const root=result.roots[0];
      if(result.roots.length!==1||root.multiplicity!==1||root.lo<=0||root.hi>=1)return fail('depth');
      const p=origin.map((s,j)=>axes[j].axis[s]) as V;
      p[k]=start+offset/width*length;
      p[d]=across[origin[d]]+(direction<0?1-root.t:root.t)*(across[other]-across[origin[d]]);
      if(p[d]===across[origin[d]]||p[d]===across[other]||p[k]<=(stations.at(-1)?.p[k]??start))
        return fail('roundoff');
      stations.push({id:-1,p});
    }
    sites.set(key,stations);
    return true;
  }
  function station(cell:number,code:number){
    const d=7^(code&7),axis=d===1?0:d===2?1:2;
    const key=3*(cell+((code>>3)&d?[1,nx,area][axis]:0))+axis;
    return sites.get(key)![(code-1024)>>6];
  }
  function restart(){
    for(const arc of sites.values())for(const point of arc)point.id=-1;
  }
  return {isolate,station,restart};
}
