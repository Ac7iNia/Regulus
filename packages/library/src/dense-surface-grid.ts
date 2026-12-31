type Point=[number,number,number];
type Field={
  evaluate:(x:number,y:number,z:number)=>number;
  onEdge:(a:Point,b:Point,lo:number,hi:number,normals:number[])=>Point;
};
type Term={powers:readonly number[];c:number};

// Preview only. Contract z once per layer and y once per line, keeping
// the sum of absolute monomials for the relative error test. The lattice,
// shared edge IDs and cell triangulation are the ordinary sampler's.
export function denseSurfaceGrid(terms:Term[],degree:number,coords:Float64Array,fallback:Field){
  const n=coords.length,size=degree+1,count=terms.length;
  if(!Number.isSafeInteger(degree)||degree<1||degree>64||count<32||count>8192||
      !(degree*Math.abs(Math.log2(coords[n-1]))<350)||
      terms.some(t=>!(Math.abs(Math.log2(Math.abs(t.c)))<300)))return;
  const powers=Array.from(coords,x=>{
    const row=new Float64Array(size);
    row[0]=1;
    for(let i=1;i<size;i++)row[i]=x*row[i-1];
    return row;
  });
  const A=new Uint8Array(count),B=new Uint8Array(count),C=new Uint8Array(count),D=new Float64Array(count);
  for(let i=0;i<count;i++){
    const {powers:[a,b,c],c:v}=terms[i];
    A[i]=a;B[i]=b;C[i]=c;D[i]=v;
  }
  const layer=new Float64Array(size*size),layerBound=new Float64Array(size*size);
  const line=new Float64Array(size),lineBound=new Float64Array(size);
  const uncertainty=16*Number.EPSILON*(count+degree);
  function sample(out:Float64Array,z:number){
    layer.fill(0);layerBound.fill(0);
    const Z=powers[z];
    for(let i=0;i<count;i++){
      const k=A[i]*size+B[i],v=D[i]*Z[C[i]];
      layer[k]+=v;layerBound[k]+=Math.abs(v);
    }
    for(let y=0;y<n;y++){
      const Y=powers[y];
      for(let i=0;i<size;i++){
        let value=0,bound=0;
        for(let j=0,k=i*size;j<size;j++,k++){
          value+=layer[k]*Y[j];
          bound+=layerBound[k]*Math.abs(Y[j]);
        }
        line[i]=value;lineBound[i]=bound;
      }
      for(let x=0;x<n;x++){
        const X=powers[x];
        let value=0,bound=0;
        for(let i=0;i<size;i++){
          value+=line[i]*X[i];
          bound+=lineBound[i]*Math.abs(X[i]);
        }
        // Re-evaluate potential zeroes in the original arithmetic order.
        out[y*n+x]=bound>1e-180&&Math.abs(value)>uncertainty*bound?
          value/bound:fallback.evaluate(coords[x],coords[y],coords[z]);
      }
    }
  }

  // Correct on the same edge. Reuse each power across all terms and
  // partials. A small slope or an unresolved bracket keeps the existing
  // scaled solver, including its handling of lattice roots.
  const X=new Float64Array(size),Y=new Float64Array(size),Z=new Float64Array(size);
  X[0]=Y[0]=Z[0]=1;
  function onEdge(a:Point,b:Point,lo:number,hi:number,normals:number[]):Point{
    const p:Point=[0,0,0],u=b[0]-a[0],v=b[1]-a[1],w=b[2]-a[2];
    let left=0,right=1,t=lo/(lo-hi);
    for(let step=0;hi!==0&&step<12;step++){
      for(let j=0;j<3;j++)p[j]=a[j]===b[j]?a[j]:
        t<=.5?a[j]+t*(b[j]-a[j]):b[j]+(1-t)*(a[j]-b[j]);
      for(let i=1;i<size;i++){
        X[i]=p[0]*X[i-1];Y[i]=p[1]*Y[i-1];Z[i]=p[2]*Z[i-1];
      }
      let f=0,bound=0,dx=0,dy=0,dz=0;
      for(let k=0;k<count;k++){
        const i=A[k],j=B[k],l=C[k],c=D[k];
        const cx=c*X[i],xy=cx*Y[j],q=xy*Z[l];
        f+=q;bound+=Math.abs(q);
        if(i)dx+=i*c*X[i-1]*Y[j]*Z[l];
        if(j)dy+=j*cx*Y[j-1]*Z[l];
        if(l)dz+=l*xy*Z[l-1];
      }
      const slope=dx*u+dy*v+dz*w;
      if(!(bound>1e-180&&Number.isFinite(bound)&&Math.abs(slope)>uncertainty*bound))break;
      if(Math.abs(f)<1e-13*bound){
        const length=Math.hypot(dx,dy,dz);
        if(!(length>0&&Number.isFinite(length)))break;
        normals.push(dx/length,dy/length,dz/length);
        return p;
      }
      if(f<0)left=t;else right=t;
      const next=t-f/slope;
      t=next>left&&next<right?next:(left+right)/2;
    }
    return fallback.onEdge(a,b,lo,hi,normals);
  }
  return {sample,onEdge};
}
