import type {Equation} from '@projective3d/contracts';
import {dd} from './numeric/dd.ts';
import {solveDD,symmetricEigen3DD} from './numeric/linear-dd.ts';
import {singularLatticePoint} from './surface-edge-roots.ts';
import type {surfaceGradient} from './surface-gradient.ts';

type V=[number,number,number];
type Field=ReturnType<typeof surfaceGradient>;
type Section={position:V;normal:V;residual:number};
export type ConeRegion={low:V;high:V;reason:'depth'};
export type ConeProbe={center:V;axis:V;regions:ConeRegion[];sides:[Section[],Section[]];resolved?:boolean};
const axes=[0,1,2];
const doubles=(x:number[])=>x.map(v=>dd(v));
const inside=(p:V,a:V,b:V)=>p.every((v,k)=>v>=a[k]&&v<=b[k]);

// Candidate discovery is numeric. The original affine polynomial must
// vanish together with all three first partials at the SAME rational site.
function stationary(e:Equation,f:Field,start:V,a:V,b:V){
  const x:V=[...start],g=[0,0,0];
  for(let i=0;i<16;i++){
    f.evaluate(...x,g,true);
    const step=solveDD(doubles(f.hessian(...x)),doubles(g)).map(t=>t.hi);
    for(const k of axes)x[k]-=step[k];
    if(!inside(x,a,b))return;
    if(Math.hypot(...step)>1e-10*Math.max(1,...x.map(Math.abs)))continue;
    for(let d=1;d<=4096;d++){
      if(!x.every(v=>Math.abs(v*d-Math.round(v*d))<1e-6))continue;
      const site=x.map(v=>Math.round(v*d));
      if(singularLatticePoint(e,.5,d)(site)){
        const p=site.map(v=>v/d||0) as V;
        if(inside(p,a,b))return p;
      }
      return;
    }
    return;
  }
}

// An indefinite nonsingular Hessian has a distinguished single-sign
// axis. Slice the two sides independently, correcting each ray against
// F itself. Reject folds or a small directional derivative. These rings
// are display diagnostics, never certificates for the rest of the box.
function slices(f:Field,p:V,step:number):Omit<ConeProbe,'regions'>|undefined{
  const h=f.hessian(...p);
  const {values,vectors}=symmetricEigen3DD(doubles(h));
  const l=values.map(v=>v.hi),scale=Math.max(...l.map(Math.abs));
  if(!(l[0]<0&&l[2]>0&&l.every(t=>Math.abs(t)>scale*1e-8)))return;
  const k=l[1]>0?0:2,j=2-k;
  const axis=axes.map(i=>vectors[3*i+k].hi) as V;
  const sides:[Section[],Section[]]=[[],[]];
  for(let side=0;side<2;side++)for(let n=0;n<16;n++){
    const angle=n*Math.PI/8;
    const radial=axes.map(i=>Math.cos(angle)*vectors[3*i+j].hi*Math.sqrt(-l[k]/l[j])+
      Math.sin(angle)*vectors[3*i+1].hi*Math.sqrt(-l[k]/l[1]));
    const position:V=[0,0,0],normal:V=[0,0,0];
    let r=1;
    for(let attempt=0;attempt<10;attempt++){
      for(const i of axes)position[i]=p[i]+step*((2*side-1)*axis[i]+r*radial[i]);
      const value=f.evaluate(...position,normal,true);
      const slope=normal.reduce((s,t,i)=>s+t*radial[i],0);
      const size=Math.hypot(...normal);
      if(!(slope*l[k]<0&&Math.abs(slope)>size*1e-5&&Number.isFinite(size)))return;
      const residual=Math.abs(value)/size;
      if(residual<step*1e-7){
        for(const i of axes)normal[i]/=size;
        sides[side].push({position,normal,residual});
        break;
      }
      r-=value/(slope*step);
      if(!(r>.5&&r<1.5))return;
    }
    if(sides[side].length!==n+1)return;
  }
  return {center:p,axis,sides};
}

export function inspectCone(e:Equation,field:Field,region:ConeRegion,cones:ConeProbe[]){
  const {low,high}=region;
  const a=low.map((s,i)=>2*s-high[i]) as V,b=high.map((s,i)=>2*s-low[i]) as V;
  const previous=cones.find(c=>inside(c.center,a,b));
  if(previous){previous.regions.push(region);return;}
  if(cones.length>=8||e.degree>12||e.terms.length>128)return;
  try{
    const center=low.map((s,i)=>(s+high[i])/2) as V;
    const p=stationary(e,field,center,a,b);
    if(!p)return;
    const width=Math.min(...high.map((v,i)=>v-low[i]));
    for(const fraction of [1/32,1/64,1/128]){
      const cone=slices(field,p,width*fraction);
      if(cone){cones.push({...cone,regions:[region]});return;}
    }
  }catch{
    // A singular Hessian or an unsupported coefficient keeps the existing
    // unresolved box. Do not invent a preferred direction or a smooth cap.
  }
}
