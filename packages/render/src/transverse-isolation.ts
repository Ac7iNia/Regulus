import type {DisplayMap} from '@projective3d/contracts';
import {Vector3} from 'three/webgpu';

type Field=NonNullable<DisplayMap['polynomial']>;

// Convert finite binary64 data to integers with one common denominator.
// This is exact for the *display coefficients*, not the construction.
function integers(xs:number[]){
  const exponents=xs.map(x=>x?Math.max(-1074,Math.floor(Math.log2(Math.abs(x)))-53):0);
  const shift=Math.min(0,...exponents);
  return {d:1n<<BigInt(-shift),v:xs.map((x,i)=>BigInt(x/2**exponents[i])<<BigInt(exponents[i]-shift))};
}

// Coordinates are affine forms [constant, u, v] over a common denominator.
// Eliminate the dominant tangent component, so the two free coordinates
// cover the entire normal disk when u and v range from 0 to 1.
function plane(origin:Vector3,tangent:Vector3,bound:number){
  const t=tangent.toArray(),p=origin.toArray();
  const k=t.map(Math.abs).indexOf(Math.max(...t.map(Math.abs)));
  const i=(k+1)%3,j=(k+2)%3;
  const {d,v}=integers([...p,bound]),r=v[3],w=integers(t).v;
  const h=w[k],a=w[i]*r,b=w[j]*r;
  const forms:bigint[][]=[];
  forms[i]=[(v[i]-r)*h,2n*r*h,0n];
  forms[j]=[(v[j]-r)*h,0n,2n*r*h];
  forms[k]=[v[k]*h+a+b,-2n*a,-2n*b];
  const point=(u:number,v:number)=>{
    const q=origin.clone();
    q.setComponent(i,p[i]+u*bound);
    q.setComponent(j,p[j]+v*bound);
    q.setComponent(k,p[k]-bound*(u*t[i]+v*t[j])/t[k]);
    return q;
  };
  return {forms,denominator:d*h,point};
}

function restrict(field:Field,n:number,{forms,denominator}:ReturnType<typeof plane>,deadline:number){
  const coefficients=integers(field.map(term=>term.c)).v;
  const stride=n+1,count=stride**2;
  const result=Array<bigint>(count).fill(0n),work=result.slice();
  for(const [index,{powers}] of field.entries()){
    if(!(index%8)&&performance.now()>=deadline)return;
    work.fill(0n);
    work[0]=coefficients[index]*denominator**BigInt(n-powers[0]-powers[1]-powers[2]);
    let degree=0;
    for(let axis=0;axis<3;axis++){
      const [a,b,c]=forms[axis];
      for(let j=0;j<powers[axis];j++){
        for(let u=degree;u>=0;u--)for(let v=degree-u;v>=0;v--){
          const k=u*stride+v,x=work[k];
          if(!x)continue;
          work[k]=a*x;work[k+stride]+=b*x;work[k+1]+=c*x;
        }
        degree++;
      }
    }
    for(let k=0;k<count;k++)result[k]+=work[k];
  }
  // Power to tensor Bernstein, scaled by (n!)^2. Each row shares an
  // integer scale, including both halves after each subdivision.
  const factorial=[1n];
  for(let i=1;i<=n;i++)factorial.push(factorial[i-1]*BigInt(i));
  for(const step of [1,stride]){
    for(let row=0;row<=n;row++)for(let i=n;i>=0;i--){
      const base=row*stride/step;
      let value=0n;
      for(let j=0;j<=i;j++)value+=result[base+j*step]*(factorial[i]/factorial[i-j])*factorial[n-j];
      result[base+i*step]=value;
    }
  }
  return result;
}

function split(net:bigint[],size:number,step:number){
  const left=net.slice(),right=net.slice(),tmp:bigint[]=[];
  for(let line=0;line<size;line++){
    const base=line*size/step;
    for(let i=0;i<size;i++)tmp[i]=net[base+i*step];
    for(let i=0;i<size;i++){
      const j=size-i-1;
      left[base+i*step]=tmp[0]<<BigInt(j);
      right[base+j*step]=tmp[j]<<BigInt(j);
      for(let k=0;k<j;k++)tmp[k]+=tmp[k+1];
    }
  }
  return [left,right];
}

function excludesZero(net:bigint[]){
  if(!net[0])return false;
  return net[0]>0n?net.every(c=>c>0n):net.every(c=>c<0n);
}

// Only for an already-hit chord whose regular normal-plane Newton solve
// is singular or stalls. Reject an unresolved tube, disjoint possible
// roots, and every budget exhaustion. The caller checks both original
// residuals, the disk and all display cuts before accepting a position.
export function isolateTransverse(f:Field,g:Field,origin:Vector3,tangent:Vector3,bound:number,deadline:number){
  // A full trivariate polynomial through degree twelve has C(15,3)
  // monomials. The old 256-term limit rejected legal pairs before even
  // restricting them to the normal plane.
  if(!Number.isFinite(bound)||f.length+g.length>910||performance.now()>=deadline)return;
  const section=plane(origin,tangent,bound);
  const zero=section.forms.map(form=>form.every(x=>x===0n));
  const survives=({powers:p,c}:Field[number])=>c!==0&&!zero.some((z,i)=>z&&p[i]);
  let n=0;
  for(const terms of [f,g])for(const {powers:p,c} of terms){
    if(!Number.isFinite(c)||![p[0],p[1],p[2]].every(x=>Number.isInteger(x)&&x>=0))return;
    const degree=p[0]+p[1]+p[2];
    if(degree>12)return;
    if(survives({powers:p,c}))n=Math.max(n,degree);
  }
  if(n<2||n>12)return;
  const size=n+1;
  const a=restrict(f.filter(survives),n,section,deadline),b=restrict(g.filter(survives),n,section,deadline);
  if(!a?.some(Boolean)||!b?.some(Boolean))return;
  const nets=[a,b];
  // Cancel a common first-order part before testing ranges. Tangent
  // paraboloids otherwise leave a long row of indistinguishable boxes.
  for(const k of [1,size]){
    const x=a[k]-a[0],y=b[k]-b[0];
    if(x&&y){
      const reduced=a.map((c,i)=>c*y-b[i]*x);
      if(!reduced.some(Boolean))return;
      nets.push(reduced);
      break;
    }
  }
  const depth=46,scale=2**depth;
  let budget=Math.min(4096,Math.ceil(4e6/size**3));
  let minU=Infinity,minV=Infinity,maxU=-Infinity,maxV=-Infinity;
  function visit(patches:bigint[][],u:number,v:number,d:number):boolean{
    if(--budget<0||performance.now()>=deadline)return false;
    if(patches.some(excludesZero))return true;
    if(d===depth){
      minU=Math.min(minU,u);maxU=Math.max(maxU,u+1);
      minV=Math.min(minV,v);maxV=Math.max(maxV,v+1);
      return maxU-minU<=2&&maxV-minV<=2;
    }
    const rows=patches.map(p=>split(p,size,size));
    for(let i=0;i<2;i++){
      if(rows.some(row=>excludesZero(row[i])))continue;
      const cells=rows.map(row=>split(row[i],size,1));
      for(let j=0;j<2;j++)if(!visit(cells.map(c=>c[j]),2*u+i,2*v+j,d+1))return false;
    }
    return true;
  }
  if(!visit(nets,0,0,0)||!Number.isFinite(minU))return;
  const candidate=section.point((minU+maxU)/scale-1,(minV+maxV)/scale-1);
  // Retain an exact chart-axis zero inside the final interval. A rounded
  // nonzero midpoint of y^2=0 can never pass a relative residual test.
  for(let i=0;i<3;i++)if(Math.abs(candidate.getComponent(i))<=4*bound/scale)candidate.setComponent(i,0);
  if(candidate.distanceTo(origin)<=bound)return candidate;
}
