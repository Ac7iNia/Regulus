import type {ConstructionResult,GeometryValue,HomogeneousInput,KernelPort} from '@projective3d/contracts';
import {worldEquation} from './common-surface.ts';
import {equationOf,path,substitute} from './equations.ts';
import {acceptsValue} from './numeric/certificate.ts';

function checkedPlane(v:GeometryValue){
  if(!v.approximate||!acceptsValue({acceptsNumeric:true},v)||v.previewBasis?.length!==3)return false;
  const [a,b,c]=v.previewBasis,u=b.map((x,i)=>x-a[i]),w=c.map((x,i)=>x-a[i]);
  const area=Math.hypot(...u.map((_,i)=>u[(i+1)%3]*w[(i+2)%3]-u[(i+2)%3]*w[(i+1)%3]));
  const radius=Math.max(1,...v.previewBasis.map(p=>Math.hypot(...p)));
  const diameter=Math.max(Math.hypot(...u),Math.hypot(...w),Math.hypot(...u.map((x,i)=>x-w[i])));
  return Number.isFinite(area)&&area>diameter*radius*(v.precision!.errorBound+32*Number.EPSILON)*8;
}

// Only return IDs. A view shares the document's existing display snapshot.
// Missing information permits a visual preview, never a construction proof.
export type Membership='on'|'off'|'preview';
export function membership(kernel:KernelPort,plane:HomogeneousInput,v:GeometryValue):Membership{
  if(v.approximate)return 'preview';
  if(v.inversionCarrier)return membership(kernel,plane,v.inversionCarrier);
  const equal=(other:HomogeneousInput)=>{
    const r=kernel.evaluate({protocolVersion:1,op:'equivalent',a:plane,b:other});
    return r.status==='exact'?r.value?'on':'off':'preview';
  };
  if(v.kind==='triangle'||v.kind==='polygon'||v.kind==='plane')return equal(v.coordinates!);
  if(v.plane)return equal(v.plane);
  if(v.kind==='point'||v.kind==='vector'||v.kind==='line'||v.kind==='segment'||v.isogonalCurve?.degree===1){
    if(!v.points.length)return 'preview';
    for(const point of v.points){
      const r=kernel.evaluate({protocolVersion:1,op:'incident',point,plane});
      if(r.status!=='exact')return 'preview';
      if(!r.value)return 'off';
    }
    return 'on';
  }
  if(v.cubic||v.kind==='sphere'||v.kind==='quadric')return 'off';
  if(v.kind==='curve'||v.kind==='surface'){
    try{
      const carrier=v.equations?.find(e=>e.degree===1)??v.planeSection?.plane;
      if(carrier){
        const terms=worldEquation(carrier).terms;
        const h=[0,1,2,3].map(i=>terms.find(t=>t.powers[i]===1)?.coefficient??'0');
        return equal(h as unknown as HomogeneousInput);
      }
      if(v.parameterMap?.variables.length===1){
        const equation=equationOf({kind:'plane',points:[],coordinates:plane});
        return substitute(equation,path(v)).length?'off':'on';
      }
    }catch{/* A numerical fallback is restricted to the view. */}
    return 'preview';
  }
  return v.kind==='pointSet'?'preview':'off';
}
export class PlaneFilter {
  private memo=new WeakMap<GeometryValue,WeakMap<GeometryValue,Membership>>();
  collect(kernel:KernelPort,results:ReadonlyMap<string,ConstructionResult>,id:string){
    const parent=results.get(id),members:string[]=[],preview:string[]=[];
    if(parent?.status!=='valid'||!parent.display||!['plane','triangle','polygon'].includes(parent.value.kind))return;
    const plane=parent.value.approximate?undefined:parent.value.coordinates;
    if(!plane){
      if(!checkedPlane(parent.value))return;
      // Only the carrier is known by identity. All other sheet membership
      // is a display test in the local chart, never an exact incidence.
      for(const [key,r] of results)if(key!==id&&r.status==='valid'&&r.display)preview.push(key);
      return {id,members:[id],preview};
    }
    let cache=this.memo.get(parent.value);
    if(!cache){cache=new WeakMap();this.memo.set(parent.value,cache);}
    for(const [key,result] of results){
      if(result.status!=='valid'||!result.display)continue;
      let kind=cache.get(result.value);
      if(!kind){
        try{kind=membership(kernel,plane,result.value);}catch{kind='preview';}
        cache.set(result.value,kind);
      }
      if(kind==='on')members.push(key);
      else if(kind==='preview')preview.push(key);
    }
    return {id,members,preview};
  }
}
