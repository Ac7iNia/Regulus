import {insideClips,type DisplaySphere,type DisplaySurface,type DisplayVector3} from '@projective3d/contracts';
import {asRatio,integers,primitive} from './publicationPlanes.ts';
import {compareParameters,type Depth} from './publicationDepth.ts';
import {approximate,crossings,filtered,gradient,type Candidate,type Crossing,type Quadric} from './publicationQuadricRoots.ts';

type Root=Candidate&{n:DisplayVector3;value:()=>Crossing};
type Group={surface:Quadric,sign:number,roots:Root[],count:number,coefficients:bigint[],magnitudes:number[]};
type RecordHit=(s:Quadric,p:DisplayVector3,side:number,n:DisplayVector3,depth:Depth)=>void;

function form(s:Quadric){
  if('coefficients' in s)return integers(s.coefficients);
  // Expand on the common integer lattice. Rounding x*x + ... - r*r first
  // could falsely match a translated sphere to a different quadric.
  const [x,y,z,r,w]=integers([...s.center,s.radius,1]);
  return [w*w,w*w,w*w,x*x+y*y+z*z-r*r,0n,0n,-2n*x*w,0n,-2n*y*w,-2n*z*w];
}

// Match the entire form, never just a common factor or one depth. A
// shared quadratic has at most two roots, with independent cuts, opacity
// and gradient orientation on each instance of each root.
export function publicationQuadrics(spheres:DisplaySphere[],quadrics:DisplaySurface[]){
  if(!spheres.length&&!quadrics.length)return;
  const groups=new Map<string,Group>();
  const instances=[...spheres,...quadrics].map(surface=>{
    const c=primitive(form(surface)),first=c.find(x=>x!==0n)??0n;
    const sign=first<0n?-1:1;
    const key=(sign<0?c.map(x=>-x):c).join(',');
    let group=groups.get(key);
    if(!group)groups.set(key,group={surface,sign,roots:[],count:0,coefficients:c,
      magnitudes:'center' in surface?[]:surface.coefficients.map(Math.abs)});
    return {surface,group,orientation:sign*group.sign};
  });
  const supports=[...groups.values()];
  return (o:DisplayVector3,d:DisplayVector3,far:number,limit:number,record:RecordHit,recheck:boolean)=>{
    for(const group of supports){
      const {surface,roots,coefficients,magnitudes}=group;
      group.count=0;
      const candidates:Candidate[]=[];
      let exact:ReturnType<typeof crossings>|undefined;
      const resolve=()=>exact??=crossings(coefficients,o,d);
      if(recheck||!filtered(surface,magnitudes,o,d,far,candidates)){
        candidates.length=0;
        const {roots:values,v}=resolve();
        for(const [i,root] of values.entries()){
          if(compareParameters(root,{n:0n,d:1n})<=0||
            Number.isFinite(far)&&compareParameters(root,asRatio(far))>=0)continue;
          candidates.push(approximate(root,v,i));
        }
      }
      for(const {t,error,p,index,side} of candidates){
        if(!Number.isFinite(t)||!Number.isFinite(p[0])||!Number.isFinite(p[1])||!Number.isFinite(p[2]))continue;
        roots[group.count++]={t,error,p,index,side,n:gradient(surface,p),value:()=>resolve().roots[index]};
      }
    }
    for(const {surface,group,orientation} of instances){
      const cut='cut' in surface?surface.cut:undefined;
      const bound=Math.min(limit,surface.bounds??Infinity);
      for(let k=0;k<group.count;k++){
        const root=group.roots[k];
        const {p,side,n}=root;
        if(cut){
          const i=cut.axis,gap=p[i]-cut.offset;
          let sign=Math.sign(gap);
          if(d[i]&&Math.abs(gap)<=root.error*Math.abs(d[i])+32*Number.EPSILON*(Math.abs(o[i])+Math.abs(p[i]))){
            const [a,b,v]=integers([cut.offset,o[i],d[i]]);
            const t=v<0n?{n:b-a,d:-v}:{n:a-b,d:v};
            sign=Math.sign(d[i])*compareParameters(root.value(),t);
          }
          if(cut.side*sign<0)continue;
        }
        if(!(Math.max(Math.abs(p[0]),Math.abs(p[1]),Math.abs(p[2]))<=bound+1e-7)||
          surface.clip&&!insideClips(p,surface.clip,1e-7))continue;
        record(surface,p,side?orientation*side:0,orientation===1?n:[-n[0],-n[1],-n[2]],root);
      }
    }
  };
}
