// Small dense systems in *numerical previews* only. The relative cutoff
// reflects the precision of finite differences, not an algebraic rank test.
type V=number[];
const dot=(a:V,b:V)=>a.reduce((s,x,i)=>s+x*b[i],0);
const transpose=(a:V[])=>a[0].map((_,i)=>a.map(r=>r[i]));

// Use QR on a tall matrix, or on the transpose for a minimum-norm
// correction to an underdetermined system. Normalize each input vector
// independently and reorthogonalize once. Forming the Gram matrix here
// squares the condition number and loses small intersection angles.
export function numericCorrection(a:V[],b:V):V|undefined{
  if(!a.length||!a[0].length||a.length!==b.length||!b.every(Number.isFinite))return;
  // One constraint has an explicit minimum-norm step. Normalize before
  // division, keeping the same scale protection as the general QR solve.
  if(a.length===1){
    const row=a[0],norm=Math.hypot(...row);
    if(!norm||!Number.isFinite(norm))return;
    const t=b[0]/norm,x=row.map(v=>(v/norm)*t);
    return x.every(Number.isFinite)?x:undefined;
  }
  const wide=a.length<a[0].length;
  const columns=wide?a:transpose(a),n=columns.length;
  const scales=columns.map(c=>Math.hypot(...c));
  if(scales.some(s=>!s||!Number.isFinite(s)))return;
  const q:V[]=[],r=columns.map(()=>Array<number>(n).fill(0));
  for(let j=0;j<n;j++){
    const u=columns[j].map(x=>x/scales[j]);
    for(let pass=0;pass<2;pass++)for(let i=0;i<j;i++){
      const k=dot(q[i],u);
      r[i][j]+=k;
      for(let t=0;t<u.length;t++)u[t]-=k*q[i][t];
    }
    const norm=Math.hypot(...u);
    if(!(norm>64*Number.EPSILON**(2/3)))return;
    r[j][j]=norm;
    q.push(u.map(x=>x/norm));
  }
  if(wide){
    // A = D R^T Q^T, x = Q (R^T)^-1 D^-1 b.
    const y=b.map((x,i)=>x/scales[i]);
    for(let i=0;i<n;i++){
      for(let j=0;j<i;j++)y[i]-=r[j][i]*y[j];
      y[i]/=r[i][i];
    }
    const x=transpose(q).map(row=>dot(row,y));
    if(x.every(Number.isFinite))return x;
    return;
  }
  const y=q.map(c=>dot(c,b));
  for(let i=n-1;i>=0;i--){
    for(let j=i+1;j<n;j++)y[i]-=r[i][j]*y[j];
    y[i]/=r[i][i];
  }
  const x=y.map((v,i)=>v/scales[i]);
  if(x.every(Number.isFinite))return x;
}

// Bound the residual in each equation in parameter units. A constant
// mismatch perpendicular to both tangents must not be accepted simply
// because a least-squares step vanishes.
export function smallResidual(rows:V[],v:V){
  return v.every((x,i)=>Math.abs(x)<=2e-10*Math.hypot(...rows[i])+64*Number.EPSILON);
}
