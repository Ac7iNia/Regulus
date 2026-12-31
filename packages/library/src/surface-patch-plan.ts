import type {Equation} from '@projective3d/contracts';
import type {GridStats} from './adaptive-grid.ts';
import {recordBox} from './adaptive-grid.ts';
import type {crossingTable} from './surface-crossings.ts';
import {singularLatticePoint,surfaceEdgeRoots} from './surface-edge-roots.ts';
import type {surfaceGradient} from './surface-gradient.ts';
import {sectionLines,type SectionCross} from './surface-section-lines.ts';
import {faceSeparator} from './surface-face-pairing.ts';

type V=[number,number,number];
type Table=NonNullable<ReturnType<typeof crossingTable>>;
type Axis={axis:number[];sites:number[];step:number};
type Gap={a:number;b:number;point:V};
export type PatchPlan=ReturnType<typeof patchPlan>;

// Allocate at most the existing three interior stations. A shifted cut
// belongs to the axis interval, not to a cell. Hence all four incident
// patches and every parallel row still agree, including at a corner.
function fit(gaps:Gap[],fixed:boolean){
  const sites=[.25,.5,.75];
  const covered=({a,b}:Gap)=>sites.some(t=>a<t&&t<b);
  if(gaps.every(covered))return sites;
  const ordered=gaps.slice().sort((p,q)=>p.b-q.b);
  // Move an uncommitted station into the common intersection of as many
  // intervals as possible. Keep the midpoint of a singular face fixed.
  const locked=new Set<number>(fixed?[.5]:[]);
  for(let j=0;j<ordered.length;j++){
    const {a,b}=ordered[j];
    if([...locked].some(t=>a<t&&t<b))continue;
    let low=a;
    for(let k=j+1;k<ordered.length;k++)if(ordered[k].a<b)low=Math.max(low,ordered[k].a);
    const t=(low+b)/2;
    let best=-1;
    for(let i=0;i<sites.length;i++)if(!locked.has(sites[i])&&
      (best<0||Math.abs(sites[i]-t)<Math.abs(sites[best]-t)))best=i;
    if(best<0)break;
    if(!(low<sites[best]&&sites[best]<b))sites[best]=t;
    locked.add(sites[best]);
  }
  if(ordered.every(covered)&&new Set(sites).size===3)return sites.sort((a,b)=>a-b);
}

export function patchPlan(e:Equation,r:number,axes:Axis[],field:ReturnType<typeof surfaceGradient>,stats?:GridStats,
    sections=new Map<number,SectionCross>()){
  const [nx,ny]=axes.map(a=>a.axis.length),layer=nx*ny;
  const points:V[]=[],fixed=axes.map(()=>new Set<number>());
  let table:Table|undefined;
  let check:ReturnType<typeof singularLatticePoint>|undefined;
  const count=Math.round(4*r/axes[0].step);
  const find=sectionLines(e,r,axes);
  const hubs=new Map<number,{point:V;side:number;arms:number}>();
  const diagonals=new Map<number,boolean>();
  function crossing(id:number,normal:number){
    const key=3*id+normal;
    if(sections.has(key))return true;
    const start:V=[id%nx,Math.floor(id/nx)%ny,Math.floor(id/layer)];
    if(!start[normal]||start[normal]===axes[normal].axis.length-1||sections.size>=64)return false;
    const item=find(start,normal);
    if(!item)return false;
    sections.set(key,item);
    return true;
  }
  function saddle(id:number,normal:number){
    const start=[id%nx,Math.floor(id/nx)%ny,Math.floor(id/layer)];
    const middle=start.map((t,k)=>t+(k===normal?0:.5)) as V;
    const site=start.map((t,k)=>axes[k].sites[t]+axes[k].sites[t+Number(k!==normal)]);
    check??=singularLatticePoint(e,r,count);
    if(!check(site))return false;
    const p=site.map(t=>t*axes[0].step/2) as V;
    const h=field.hessian(...p),u=(normal+1)%3,v=(normal+2)%3;
    const d=h[0]*(h[4]*h[8]-h[5]*h[7])-h[1]*(h[3]*h[8]-h[5]*h[6])+h[2]*(h[3]*h[7]-h[4]*h[6]);
    const scale=Math.max(...h.map(Math.abs));
    if(!(Number.isFinite(scale)&&Math.abs(d)>scale**3*1e-10&&
          h[3*u+u]*h[3*v+v]-h[3*u+v]**2< -(scale**2)*1e-10))return false;
    points.push(middle);
    fixed[u].add(start[u]);fixed[v].add(start[v]);
    return true;
  }
  function setTable(t:Table){table=t;}
  function prepare(coords:number[][],k:number){
    const anchors=new Set<number>();
    const gaps=axes.map(()=>new Map<number,Gap[]>());
    if(table)for(const {node,axis,list} of table.patchEdges()){
      const j=Math.floor(node/[1,nx,layer][axis])%axes[axis].axis.length;
      const group=gaps[axis].get(j)??[];
      for(let i=1;i<list.length;i++)group.push({a:list[i-1].t,b:list[i].t,point:list[i].p});
      gaps[axis].set(j,group);
    }
    // Separate both line cuts on each interior column as well as on
    // the original perimeter. Never increase the subdivision budget.
    for(const {point,slopes,start,normal} of sections.values()){
      const u=(normal+1)%3,v=(normal+2)%3,j=start[v];
      const a=coords[v][k*j],h=coords[v][k*j+k]-a;
      const group=gaps[v].get(j)??[];
      for(let i=0;i<=k;i++){
        const x=coords[u][k*start[u]+i]-point[u];
        const [lo,hi]=slopes.map(m=>(point[v]+m*x-a)/h).sort((x,y)=>x-y);
        if(0<lo&&lo<hi&&hi<1)group.push({a:lo,b:hi,point});
        // Avoid a split through a line at a transverse knot. The two
        // corresponding edge evaluations could round to different IDs.
        for(const t of [lo,hi])if(t>.125&&t<.875&&Math.abs(k*t-Math.round(k*t))<1e-10&&
          !fixed[v].has(j))group.push({a:t+1/64,b:t+1/32,point});
      }
      gaps[v].set(j,group);
    }
    function place(axis:number,j:number,group:Gap[]){
      const values=k===4?fit(group,fixed[axis].has(j)):undefined;
      if(!values)return false;
      const a=coords[axis][k*j],h=coords[axis][k*(j+1)]-a;
      for(let p=0;p<values.length;p++)coords[axis][k*j+1+p]=a+h*values[p];
      return true;
    }
    for(let axis=0;axis<3;axis++)for(const [j,group] of gaps[axis]){
      if(!place(axis,j,group)&&stats){
        stats.limited=true;
        for(const {point} of group)recordBox(stats,point,point,'depth');
      }
    }
    // A second branch can cross an interior fibre of a returning arc.
    // Probe nearby dyadic fibres to choose stations, keeping all perimeter
    // constraints. Acceptance still depends on the actual joined trace.
    if(table?.turns.size){
      const scale=2**Math.min(20,Math.floor(Math.log2(2**48/count)));
      const query=surfaceEdgeRoots(e,r,count*scale/2,512);
      for(const [key,{normal,pairs}] of table.turns){
        const id=Math.floor(key/3),p=[id%nx,Math.floor(id/nx)%ny,Math.floor(id/layer)];
        for(const axis of [(normal+1)%3,(normal+2)%3]){
          const d=3-axis-normal,j=p[axis],group=(gaps[axis].get(j)??[]).slice();
          const before=group.length;
          for(let x=1;x<k;x++){
            const a=p.map((t,i)=>axes[i].sites[t]*scale),b=a.slice();
            b[axis]=axes[axis].sites[j+1]*scale;
            a[d]=b[d]=Math.round(coords[d][p[d]*k+x]/axes[0].step*scale);
            const result=query(a,b);
            if(result.kind!=='roots')continue;
            const roots=result.roots;
            for(let m=1;m<roots.length;m++)group.push({a:roots[m-1].t,b:roots[m].t,point:pairs[0][0]});
          }
          if(group.length>before&&place(axis,j,group))gaps[axis].set(j,group);
        }
      }
    }
    const fy=coords[0].length,fz=fy*coords[1].length;
    if(table?.turns.size){
      const separator=faceSeparator(e,field),step=[1,fy,fz];
      for(const [key,{normal}] of table.turns){
        const id=Math.floor(key/3),u=(normal+1)%3,v=(normal+2)%3;
        const start=[id%nx,Math.floor(id/nx)%ny,Math.floor(id/layer)].map(t=>t*k);
        const point=(a:number,b:number)=>start.map((t,d)=>coords[d][t+(d===u?a:d===v?b:0)]) as V;
        for(let i=0;i<k;i++)for(let j=0;j<k;j++){
          const a=point(i,j),b=point(i+1,j),c=point(i+1,j+1),d=point(i,j+1);
          const negative=field.evaluate(...a)<0;
          if((field.evaluate(...b)<0)===negative||(field.evaluate(...c)<0)!==negative||
            (field.evaluate(...d)<0)===negative)continue;
          const ac=separator.saddle(a,b,c,d);
          const node=start[0]+fy*start[1]+fz*start[2]+i*step[u]+j*step[v];
          if(ac!==undefined)diagonals.set(3*node+normal,ac);
        }
      }
    }
    for(const {point,start,normal,slopes} of sections.values()){
      const u=(normal+1)%3,v=(normal+2)%3,step=[1,fy,fz];
      const X=coords[u],Y=coords[v];
      const sign=(i:number,j:number)=>slopes.map(m=>{
        const t=m*(X[i]-point[u]),s=Y[j]-point[v]-t;
        return Math.abs(s)>1e-12*(Math.abs(Y[j])+Math.abs(point[v])+Math.abs(t))?Math.sign(s):0;
      });
      for(let i=k*start[u];i<k*start[u]+k;i++)for(let j=k*start[v];j<k*start[v]+k;j++){
        const id=i*step[u]+j*step[v]+k*start[normal]*step[normal];
        const corners=[sign(i,j),sign(i+1,j),sign(i+1,j+1),sign(i,j+1)];
        let cuts=0;
        for(let l=0;l<4;l++){
          const a=corners[l],b=corners[(l+1)%4];
          if(a.includes(0)||(a[0]!==b[0]&&a[1]!==b[1]))return;
          if(a[0]!==b[0]||a[1]!==b[1])cuts++;
        }
        if(cuts!==4)continue;
        if(X[i]<point[u]&&point[u]<X[i+1]&&Y[j]<point[v]&&point[v]<Y[j+1]){
          hubs.set(id,{point,side:2*normal,arms:0});
          hubs.set(id-step[normal],{point,side:2*normal+1,arms:0});
        }else{
          // Away from the crossing, two disjoint lines leave exactly
          // one diagonal uncut. The same diagonal serves both cells.
          diagonals.set(3*id+normal,corners[0].every((s,d)=>s===corners[2][d]));
        }
      }
    }
    for(const [x,y,z] of points)anchors.add(k*(x+fy*y+fz*z));
    return anchors;
  }
  return {saddle,setTable,prepare,crossing,sections,hubs,diagonals,hasStars:()=>!!table?.removed.size};
}
