import type {ConstructionResult,DisplayVector3 as Vec,GeometryValue,KernelPort} from '@projective3d/contracts';
import {NumericCheck,dot as inner,norm,scaleOf,sub,uncertain} from '../numeric-vector.ts';
import {circleRows,lieResult,lieRow} from './conversion.ts';
import {dot,section,type Row} from './core.ts';

const length=(a:Row)=>Math.hypot(...a);
const xyz=(a:Row):Vec=>[a[0],a[1],a[2]];
const failure=(e:unknown):ConstructionResult=>({status:'unsupported',reason:e instanceof Error?e.message:String(e)});

// The mirror is the radius-free normal, not the isotropic oriented sphere.
// Its norm squared is R² for a sphere and 1 for a plane. Reflection fixes
// the radius coordinate, including for point spheres at the inversion pole.
function mirror(v:GeometryValue,k:KernelPort){
  const n=lieRow(v,k),radius2=n[5]**2;
  if(!radius2)throw new Error('反演需要非零半径的实球或平面');
  n[5]=0;
  // Reuse the quadratic form in the denominator. Squaring a rounded root
  // separately can leave a nonzero weight at the inversion centre.
  const square=dot(n,n);
  if(!(square>0))return uncertain();
  const gain=length(n)**2/square,defect=Math.abs(square/radius2-1);
  const apply=(a:Row)=>{
    const t=2*dot(a,n)/square;
    return a.map((x,i)=>x-t*n[i]);
  };
  return (a:Row)=>{
    const b=apply(a),back=apply(b),l=length(a),m=length(b);
    const residual=Math.max(defect,length(back.map((x,i)=>x-a[i]))/l,
      Math.abs(dot(a,a)-dot(b,b))/Math.max(l*l,m*m));
    // Differentiate both the input and the mirror, then account for the
    // change in homogeneous scale before the next operation.
    const condition=Math.max(1,(1+4*gain)*l/m);
    if(!(condition*(residual+128*Number.EPSILON)<=1e-9))return uncertain();
    return {row:b,condition,residual};
  };
}

export function doubleInversion(values:readonly GeometryValue[],kernel:KernelPort):ConstructionResult{
  try{
    if(values.length!==3)throw new Error('二次反演需要原像和两个反演对象');
    const [v,a,b]=values,first=mirror(a,kernel),second=mirror(b,kernel);
    let residual=0,condition=1;
    const transform=(row:Row)=>{
      // A repeated graph input is the same mirror, even under movement.
      // Never infer this identity from equality of rounded coordinates.
      if(a===b)return [...row];
      const x=first(row),y=second(x.row);
      residual=Math.max(residual,x.residual,y.residual);
      condition=Math.max(condition,x.condition*y.condition);
      return y.row;
    };
    const kind=v.inversionCarrier?.kind??v.kind;
    if(kind==='circle'||kind==='line'||kind==='segment'){
      // Reflection transports the signed orthonormal basis itself. Do not
      // solve for a new set of eigenvectors after each inversion.
      const f=section(circleRows(v,kernel));
      if(f.type!=='series'||f.signature[0]!==2||f.signature[1]!==1)return uncertain();
      const basis=f.basis.map(transform);
      residual=Math.max(residual,f.residual);
      for(const [i,a] of basis.entries()){
        if(a[5]!==0)return uncertain();
        for(const [j,b] of basis.entries())
          residual=Math.max(residual,Math.abs(dot(a,b)-(i===j?(i<2?1:-1):0)));
      }
      const sphereFamily={...f,basis,residual,condition:condition*f.condition};
      const check=new NumericCheck(values);
      check.measure(residual);
      check.amplify(sphereFamily.condition);
      return check.finish({status:'valid',value:{kind:'sphereFamily',points:[],approximate:true,sphereFamily},display:[]});
    }
    const image=transform(lieRow(v,kernel)),check=new NumericCheck(values);
    check.measure(residual);
    return lieResult(image,check,condition);
  }catch(e){return failure(e);}
}

// The point of contact lies in the pencil of the two null vectors and
// has radius zero. Its weight is nonzero exactly for a unique finite point.
export function contactPoint(values:readonly GeometryValue[],kernel:KernelPort):ConstructionResult{
  try{
    if(values.length!==2)throw new Error('接触点需要两个定向球');
    const [a,b]=values.map(v=>lieRow(v,kernel)),r=a[5],s=b[5],w=s*a[3]-r*b[3];
    if(!w)throw new Error('没有唯一的有限接触点');
    const row=a.map((x,i)=>(s*x-r*b[i])/w),p=xyz(row),u=xyz(a),v=xyz(b);
    const check=new NumericCheck(values);
    const scale=Math.max(scaleOf(u,v,p),Math.abs(r),Math.abs(s));
    const separation=a[3]&&b[3]?norm(sub(u,v))-Math.abs(w):
      a[3]?inner(v,u)-b[4]/2+r:inner(u,v)-a[4]/2+s;
    if(Math.abs(separation)>check.resolution*scale)throw new Error('两定向球不相切');
    check.measure(dot(a,b)/(length(a)*length(b)),dot(row,row)/scaleOf(p)**2);
    for(const t of [a,b]){
      const c=xyz(t);
      const gap=t[3]?norm(sub(p,c))-Math.abs(t[5]):inner(p,c)-t[4]/2;
      check.measure(gap/scaleOf(p));
    }
    const sensitivity=(Math.abs(r)+Math.abs(s)+1)*scale/(Math.abs(w)*scaleOf(p));
    check.amplify(sensitivity);
    return check.finish({status:'valid',value:{kind:'point',points:[],approximate:true,previewPoint:p},display:[p]});
  }catch(e){return failure(e);}
}
