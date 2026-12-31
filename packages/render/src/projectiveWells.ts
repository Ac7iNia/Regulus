import type {DisplayMap,DisplayVector3 as Vec} from '@projective3d/contracts';
import {roots} from './polynomial-ray.ts';
import {visualWells} from './visualWells.ts';

// A strictly convex neighbourhood of a local minimum of one summand.
// Work in its translated coordinate to avoid subtracting a large value
// at every bisection. The omitted linear coefficient is checked below.
function minima(poly:number[]){
  const stationary=roots(poly.slice(1).map((v,i)=>v*(i+1)),-128,128);
  return stationary.flatMap(x=>{
    const a=poly.slice();
    for(let i=1;i<a.length;i++)for(let j=a.length-2;j>=i-1;j--)a[j]+=x*a[j+1];
    if(!(a[2]>0))return [];
    let scale=0;
    for(let j=poly.length-1;j>=0;j--)scale=scale*Math.abs(x)+Math.abs(poly[j]);
    function rise(t:number){
      let sum=0;
      for(let j=a.length-1;j>=2;j--)sum=sum*t+a[j];
      return t*t*sum;
    }
    function span(height:number){
      let r=.05*Math.max(1,Math.abs(x));
      for(let step=0;step<40;step++,r/=2){
        // Taylor majorant for the variation of f'' on [-r,r]. Both
        // endpoints must be above the prescribed level in this box.
        let error=0;
        for(let j=a.length-1;j>=3;j--)error=error*r+j*(j-1)*Math.abs(a[j]);
        if(!(r*error<a[2]))continue;
        if(!(Math.min(rise(-r),rise(r))>height))return;
        if(Math.abs(a[1])*r>height*1e-8)continue;
        const invert=(u:number)=>{
          if(Math.abs(u)<1e-14)return x;
          const target=u*u*height;
          let lo=0,hi=u<0?-r:r;
          for(let step=0;step<42;step++){
            const t=(lo+hi)/2;
            if(rise(t)<target)lo=t;else hi=t;
          }
          return x+(lo+hi)/2;
        };
        const left=invert(-1),right=invert(1);
        if(left<x&&x<right)return {invert,extent:Math.max(x-left,right-x)};
        return;
      }
    }
    return [{x,value:a[0],scale,span}];
  });
}

// F = monomial * (f(x)+g(y)+h(z)+d). A tiny compact component may
// have no affine samples and no lattice vertex inside. Assign the three
// positive rises independently as height * (u²,v²,w²) on the unit
// sphere. Strict convexity makes both half-axis inverses single-valued.
export function* projectiveWells(terms:NonNullable<DisplayMap['polynomial']>){
  const common=[Infinity,Infinity,Infinity];
  for(const {c,powers:p} of terms){
    if(!Number.isFinite(c)||p[0]+p[1]+p[2]>12)return;
    for(let j=0;j<3;j++)common[j]=Math.min(common[j],p[j]);
  }
  const polys=[0,1,2].map(()=>Array<number>(13).fill(0));
  let constant=0;
  for(const {c,powers:p} of terms){
    let axis=-1;
    for(let j=0;j<3;j++)if(p[j]>common[j]){
      if(axis!==-1){
        // Mixed monomials prevent three independent inversions. Search
        // for definite extrema of the full field, including its factors.
        yield* visualWells(terms);
        return;
      }
      axis=j;
    }
    if(axis===-1)constant+=c;
    else polys[axis][p[axis]-common[axis]]+=c;
  }
  for(const poly of polys){
    while(poly.length&&!poly.at(-1))poly.pop();
    if(poly.length<3||poly.length%2===0||poly.at(-1)!<=0)return;
  }
  const [X,Y,Z]=polys.map(minima);
  for(const x of X)for(const y of Y)for(const z of Z){
    const height=-constant-x.value-y.value-z.value;
    if(!(height>512*Number.EPSILON*(Math.abs(constant)+x.scale+y.scale+z.scale)))continue;
    const a=x.span(height),b=y.span(height),c=z.span(height);
    if(!a||!b||!c)continue;
    const center:Vec=[x.x,y.x,z.x],sizes=[a.extent,b.extent,c.extent];
    if(common.some((power,j)=>power&&Math.abs(center[j])<=sizes[j]))continue;
    let sign=1;
    for(let j=0;j<3;j++)if(common[j]%2&&center[j]<0)sign=-sign;
    const position=(u:number,v:number,w:number):Vec=>[a.invert(sign*u),b.invert(v),c.invert(w)];
    yield {center,radius:Math.hypot(...sizes),position};
  }
}
