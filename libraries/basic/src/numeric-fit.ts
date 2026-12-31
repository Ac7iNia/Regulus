type Matrix=readonly (readonly number[])[];
const dot=(u:readonly number[],v:readonly number[])=>u.reduce((s,x,i)=>s+x*v[i],0);

// One-sided cyclic Jacobi on D^-1 A. Each rotation acts on the columns
// and on the corresponding right singular vectors. Never form A^T A:
// the gap that matters to a homogeneous fit may be smaller than sqrt(eps).
export function svdSmall(rows:Matrix,maxSweeps=32){
  const m=rows.length,n=rows[0]?.length;
  if(!m||!n||m>12||n>12||rows.some(row=>row.length!==n)||
    !Number.isInteger(maxSweeps)||maxSweeps<1||maxSweeps>32)return;
  const rowScales=rows.map(row=>Math.hypot(...row));
  if(rowScales.some(s=>!(s>0&&Number.isFinite(s))))return;
  const columns=rows[0].map((_,j)=>rows.map((row,i)=>row[j]/rowScales[i]));
  const vectors=columns.map((_,j)=>columns.map((_,i)=>Number(i===j)));
  const rotate=(u:number[],v:number[],c:number,s:number)=>{
    for(let k=0;k<u.length;k++){
      const x=u[k],y=v[k];
      u[k]=c*x-s*y;
      v[k]=s*x+c*y;
    }
  };
  const eps=Number.EPSILON;
  // Wide systems have a structural null column. Do not keep rotating
  // numerical noise within the unresolved part of the spectrum.
  const floor=(4*eps*Math.sqrt(m))**2;
  let converged=false,sweeps=0;
  while(!converged&&sweeps<maxSweeps){
    sweeps++;
    converged=true;
    for(let i=0;i<n-1;i++)for(let j=i+1;j<n;j++){
      const u=columns[i],v=columns[j],a=dot(u,u),b=dot(v,v);
      if(Math.min(a,b)<=floor)continue;
      const d=dot(u,v);
      if(Math.abs(d)<=8*eps*Math.sqrt(a*b))continue;
      const tau=(b-a)/(2*d);
      const t=(tau<0?-1:1)/(Math.abs(tau)+Math.hypot(1,tau));
      const c=1/Math.hypot(1,t),s=t*c;
      rotate(u,v,c,s);
      rotate(vectors[i],vectors[j],c,s);
      converged=false;
    }
  }
  const norms=columns.map(column=>Math.hypot(...column));
  const order=norms.map((_,i)=>i).sort((i,j)=>norms[j]-norms[i]);
  return {
    rowScales,sweeps,converged,
    singularValues:order.map(i=>norms[i]),
    // right[k] is the kth right singular vector, in decreasing order.
    right:order.map(i=>vectors[i])
  };
}

// A floating gap says whether a unique direction is resolved at the
// supplied precision. It never proves the exact rank of the source form.
export function nullDirection(rows:Matrix,reason:string,relativeNoise=0){
  const n=rows.length;
  const result=svdSmall(rows);
  if(!result?.converged||result.right.length!==n+1||!(relativeNoise>=0))throw new Error(reason);
  const {singularValues:s,right,rowScales}=result;
  const gap=s[n]/s[n-1],condition=s[0]/s[n-1];
  const resolution=Math.max(relativeNoise,64*Number.EPSILON);
  if(!(s[n-1]-s[n]>resolution*s[0]))throw new Error(reason);
  const v=right[n],length=Math.hypot(...v);
  const pivot=v.reduce((x,y)=>Math.abs(x)>=Math.abs(y)?x:y);
  const vector=v.map(x=>x/length*Math.sign(pivot));
  // Verify the original unrotated rows as well as their balanced copies.
  // The latter protect the check against underflow in a tiny input row.
  let residual=0;
  for(const [i,row] of rows.entries()){
    const original=dot(row,vector)/rowScales[i];
    const scaled=row.reduce((sum,x,j)=>sum+(x/rowScales[i])*vector[j],0);
    residual=Math.max(residual,Math.abs(original),Math.abs(scaled));
  }
  if(!(residual<=64*n*Number.EPSILON))throw new Error(reason);
  return {...result,vector,residual,gap,condition};
}
