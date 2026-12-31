import type {GeometryValue,HomogeneousInput,KernelPort,ParameterTerm,ToolSpecification} from '@projective3d/contracts';
import {coefficient,compute,difference,displayVertices,divide,encode,fraction,guarded,numericPaths,
  plus,Ring,surfaceResolution,times,type Rational as Q} from '@projective3d/library';
import type {Metrics} from './index.ts';

// V_i = G + M S_i. The inellipsoid is y=M s/3, s.s=3, hence Ay=M^-T s.
const signs=[[1,1,1],[1,-1,-1],[-1,1,-1],[-1,-1,1]];
const axes=[0,1,2];
const q=(n:number)=>fraction(BigInt(n));
const dot=(x:Q[],y:Q[])=>x.map((a,i)=>times(a,y[i])).reduce(plus);
function inverse(m:Q[][]){
  const adj=axes.map(i=>axes.map(j=>{
    const a=m[(j+1)%3],b=m[(j+2)%3],c=(i+1)%3,d=(i+2)%3;
    return difference(times(a[c],b[d]),times(a[d],b[c]));
  }));
  const determinant=dot(m[0],adj[0]); // symmetric
  return adj.map(row=>row.map(x=>divide(x,determinant)));
}

function exactMap(frame:readonly HomogeneousInput[],{gram,edges}:Metrics):GeometryValue['parameterMap']{
  // On a sphere D-G=y. Even a common irrational squared edge cancels.
  const sphere=edges.every(edge=>edge.length.squared===edges[0].length.squared);
  if(!sphere&&gram.some(row=>row.some(x=>!/^[-+]?\d+(?:\/\d+)?$/.test(x))))return;
  const ring=new Ring(['u','v']);
  type P=ReturnType<Ring['parse']>;
  const sum=(p:P[])=>p.reduce((a,b)=>ring.sum(a,b));
  const linear=(row:Q[],s:P[])=>sum(row.map((x,i)=>ring.scale(s[i],x)));
  // Reflect b=(1,1,1) along d=b+u(1,-1,0)+v(1,1,-2). Since b.d=3,
  // s=b-6d/h covers the sphere except b, attained at parameter infinity.
  const h=ring.parse('3+2*u^2+6*v^2');
  const p=['1+u+v','1-u+v','1-2*v'].map(d=>ring.sub(h,ring.scale(ring.parse(d),q(6))));
  let w=ring.scale(h,q(3)),x=p;
  if(!sphere){
    // Gram uses the three edges from V_0. The common factor in H=16 M^T M
    // cancels between the squared norm and the inverse metric.
    const g=gram.map(row=>row.map(coefficient));
    const columns=axes.map(i=>signs.slice(1).map(row=>q(row[i])));
    const H=columns.map(x=>columns.map(y=>dot(x,g.map(row=>dot(row,y)))));
    // D-G = M (2s/3 - (s^T H s) H^-1 s / 9).
    const h2=ring.mul(h,h);
    const norm=sum(H.map((row,i)=>ring.mul(p[i],linear(row,p))));
    x=inverse(H).map((row,i)=>ring.sub(ring.scale(ring.mul(h2,p[i]),q(6)),ring.mul(norm,linear(row,p))));
    w=ring.scale(ring.mul(h2,h),q(9));
  }
  const polynomials=signs.map(row=>{
    const weight=ring.sum(w,linear(row.map(q),x));
    return Array.from(weight.values(),({powers,value}):ParameterTerm=>({
      powers:[powers[0],powers[1]],coefficient:encode(value)
    }));
  });
  return {field:'C',homogeneous:'tetrahedron',frame,variables:ring.names,polynomials,realPlotRanges:['-1','1','-1','1']};
}

const cross=([x,y,z]:number[],[a,b,c]:number[])=>[y*c-z*b,z*a-x*c,x*b-y*a];
function preview(frame:readonly HomogeneousInput[],kernel:KernelPort){
  const vertices=displayVertices(frame,kernel);
  const center=axes.map(i=>vertices.reduce((n,v)=>n+v[i]/4,0));
  // Rotate the unit sphere so that the two poles include the omitted
  // stereographic point and its antipode. For y=L n we have Ay=L^-T n.
  const basis=[[1,-1,0],[1,1,-2],[1,1,1]].map(row=>row.map(x=>x/(Math.sqrt(3)*Math.hypot(...row))));
  const L=basis.map(row=>axes.map(i=>vertices.reduce((n,v,j)=>
    n+(v[i]-center[i])*signs[j].reduce((t,s,k)=>t+s*row[k],0)/4,0)));
  const cofactors=axes.map(i=>cross(L[(i+1)%3],L[(i+2)%3]));
  const det=cofactors[0].reduce((n,x,i)=>n+x*L[0][i],0);
  if(!det||!Number.isFinite(det))throw new Error('标架超出预览精度');
  const dual=cofactors.map(row=>row.map(x=>x/det));
  // Only the floating chart and numerical placement need this check.
  // A failed dual-basis residual never changes the exact rank or map.
  for(const i of axes)for(const j of axes){
    const residual=L[i].reduce((n,x,k)=>n+x*dual[j][k],0)-Number(i===j);
    if(!(Math.abs(residual)<=1e-10))throw new Error('标架超出预览精度');
  }
  function point(a:number,b:number,c:number,out:Float64Array,offset:number){
    let norm=0;
    for(let i=0;i<3;i++){
      const y=a*L[0][i]+b*L[1][i]+c*L[2][i];
      out[offset+i]=2*y;
      norm+=y*y;
    }
    for(let i=0;i<3;i++)
      out[offset+i]+=center[i]-norm*(a*dual[0][i]+b*dual[1][i]+c*dual[2][i]);
  }
  return point;
}

// Weld only sphere-domain neighbors. At self-intersections distinct
// contacts must retain their own triangles, even if their images agree.
function sample(point:ReturnType<typeof preview>,n:number){
  const m=2*n,last=m*(n-1)+1;
  const vertices=new Float64Array(3*(last+1)),indices=new Uint32Array(6*(last-1));
  point(0,0,1,vertices,0);
  point(0,0,-1,vertices,last*3);
  let offset=0;
  function triangle(i:number,j:number,k:number){
    indices[offset++]=i;indices[offset++]=j;indices[offset++]=k;
  }
  for(let i=1;i<n;i++){
    const r=Math.sin(Math.PI*i/n),z=Math.cos(Math.PI*i/n);
    for(let j=0;j<m;j++){
      const angle=2*Math.PI*j/m,k=1+(i-1)*m+j,next=j+1===m?k+1-m:k+1;
      point(r*Math.cos(angle),r*Math.sin(angle),z,vertices,k*3);
      if(i===1)triangle(0,k,next);
      else{
        triangle(k-m,k,next);
        triangle(k-m,next,next-m);
      }
      if(i===n-1)triangle(last,next,k);
    }
  }
  if(!vertices.every(x=>Math.abs(x)<=1e8))throw new Error('超出显示范围');
  return {vertices,indices,normals:[]};
}

export const resampleInversePedal:NonNullable<ToolSpecification['resample']>=(d,value,kernel)=>{
  try{
    const point=preview(value.steinerInversePedal!.frame,kernel);
    if(!value.parameterMap)numericPaths.set(value,{
      ranges:[-Math.PI,Math.PI,0,Math.PI],
      map:(u,v)=>{
        const out=new Float64Array(3);
        point(Math.sin(v)*Math.cos(u),Math.sin(v)*Math.sin(u),Math.cos(v),out,0);
        return Array.from(out);
      }
    });
    const sampledMap=sample(point,surfaceResolution(d,60));
    return {status:'valid',value,display:[],sampledMap};
  }catch(error){
    return {status:'valid',value,display:null,displayReason:error instanceof Error?error.message:String(error)};
  }
};

export const inversePedal:ToolSpecification['evaluate']=guarded((d,[tetra],kernel)=>{
  const frame=tetra.points;
  const metrics=compute(kernel,{protocolVersion:1,op:'construct',tool:'TetraMetrics',points:frame}) as Metrics;
  let parameterMap:GeometryValue['parameterMap'];
  try{parameterMap=exactMap(frame,metrics);}
  catch(error){return {status:'unsupported',reason:error instanceof Error?error.message:String(error)};}
  const value:GeometryValue={kind:'surface',points:[],steinerInversePedal:{frame},parameterMap};
  return resampleInversePedal(d,value,kernel);
});
