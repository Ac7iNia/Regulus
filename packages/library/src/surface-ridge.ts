type Ridge={a:number;b:number;c:number;m:number;p:number;q:number;k:number;
  A:number;B:number;C:number;sign:number;floor:number};

export class RidgeLimit extends Error{
  readonly reason:'roundoff'|'grid-budget';
  constructor(reason:'roundoff'|'grid-budget'){
    super('脊线超出显示精度');
    this.reason=reason;
  }
}

function bisect(f:(x:number)=>number,l:number,h:number){
  const positive=f(l)>0;
  for(let i=0;i<60;i++){
    const x=(l+h)/2;
    if((f(x)>0)===positive)l=x;else h=x;
  }
  return (l+h)/2;
}

// Exact discriminant (y-q)^(2m) (floor+k(z-p)^2), floor,k>0.
// The signed square root has two graph heights over every point.
// Their one-sided gradients coincide across y=q only for m>1.
export function sampleRidge({a,b,c,m,p,q,k,A,B,C,sign,floor}:Ridge,r:number,n:number){
  const plane=(y:number,z:number)=>A+B*y+C*z;
  const scale=(z:number)=>Math.hypot(Math.sqrt(floor),Math.sqrt(k)*(z-p));
  if(!(floor>0&&k>0&&Math.abs(q)<r&&Number.isFinite(r)))return;
  for(const y of [-r,r])for(const z of [-r,r])if(!(Math.abs(plane(y,z))<r))return;
  // Both clipping tests are convex. Split at the minimum before
  // isolating the entry and exit, and reuse those rows on every wing.
  const steps=Math.min(128,Math.max(24,n*m)),events=[-r,r];
  for(const side of [-1,1])for(const s of [-1,1]){
    const y=r*side,w=Math.abs(y-q)**m;
    const f=(z:number)=>s*plane(y,z)+scale(z)*w-r;
    const slope=(z:number)=>s*C+w*k*(z-p)/scale(z);
    const cuts=slope(-r)<0&&slope(r)>0?[-r,bisect(slope,-r,r),r]:[-r,r];
    for(let i=1;i<cuts.length;i++){
      const lo=cuts[i-1],hi=cuts[i];
      if((f(lo)>0)!==(f(hi)>0))events.push(bisect(f,lo,hi));
    }
  }
  for(let i=1;i<steps;i++)events.push((2*i/steps-1)*r);
  const rows=events.sort((x,y)=>x-y).filter((x,i,a)=>!i||x-a[i-1]>128*Number.EPSILON*r);
  rows[rows.length-1]=r;
  return ridgeMesh({a,b,c,m,sign},r,steps,rows,z=>({
    q,dq:0,B,amp:scale(z),slope:k*(z-p)/scale(z),plane:y=>plane(y,z),dz:()=>C,
  }));
}

type Profile={q:number;dq:number;B:number;amp:number;slope:number;plane:(y:number)=>number;dz:(y:number)=>number};

function span({amp,q,plane}:Profile,side:number,s:number,m:number,r:number){
  if(!(amp>0&&Number.isFinite(amp)&&Math.abs(q)<r&&Math.abs(plane(q))<r))throw new RidgeLimit('roundoff');
  const f=(t:number)=>s*plane(q+side*t)+amp*t**m-r;
  const max=r-side*q,atWall=f(max),corner=Math.abs(atWall)<=256*Number.EPSILON*r;
  const clipped=atWall>0&&!corner,width=clipped?bisect(f,0,max):max;
  return {clipped,corner,width};
}

// The normalized transverse parameter t ranges from 0 to 1 on each
// clipped wing. Its coordinates are y=q+W*t, x=A+B*t+C*t^m. Test the
// axial interpolation of all coefficients, including the clipping trace
// itself and the mixed term of each diagonal. Split the entire row on
// all four wings or decline the chart before allocating any triangles.
function refine(rows:number[],profile:(z:number)=>Profile,r:number,steps:number,m:number){
  const tolerance=2*r/steps**2,limit=Math.floor(3_000_000/(48*(steps+1)));
  function sections(z:number){
    const p=profile(z),all=[];
    for(const side of [-1,1])for(const s of [-1,1]){
      const {width}=span(p,side,s,m,r);
      all.push([p.q,side*width,p.plane(p.q),side*p.B*width,s*p.amp*width**m]);
    }
    return all;
  }
  function split(lo:number,hi:number){
    const a=sections(lo),b=sections(hi);
    for(const t of [.25,.5,.75]){
      const sample=sections(lo+(hi-lo)*t);
      for(let i=0;i<4;i++){
        const error=(j:number)=>Math.abs(sample[i][j]-((1-t)*a[i][j]+t*b[i][j]));
        const delta=(j:number)=>Math.abs(a[i][j]-b[i][j]);
        const mixed=(delta(1)+delta(3)+m*delta(4))/(4*steps);
        if(!(error(0)+error(1)+error(2)+error(3)+error(4)+mixed<=tolerance))return true;
      }
    }
    return false;
  }
  for(let i=1;i<rows.length;){
    const x=rows[i-1],y=rows[i],z=(x+y)/2;
    if(!split(x,y)){i++;continue;}
    if(rows.length>=limit)throw new RidgeLimit('grid-budget');
    if(!(x<z&&z<y))throw new RidgeLimit('roundoff');
    rows.splice(i,0,z);
  }
}

// All four wings share every z station and every change of clipping
// face. Each row starts at the singular locus y=q(z). In transverse
// distance t the signed height is convex, so the exit is unique.
export function ridgeMesh({a,b,c,m,sign}:Pick<Ridge,'a'|'b'|'c'|'m'|'sign'>,
    r:number,steps:number,rows:number[],profile:(z:number)=>Profile){
  refine(rows,profile,r,steps,m);
  const vertices:number[]=[],indices:number[]=[],normals:number[]=[],seam=[[],[]] as number[][];
  for(const side of [-1,1])for(const s of [-1,1]){
    const forward=(b===(a+1)%3?1:-1)*sign*s*side>0;
    let last:number[]=[];
    for(let i=0;i<rows.length;i++){
      const z=rows[i],edge=seam[(s+1)/2],p=profile(z),{amp,q,dq,B,plane,dz,slope}=p;
      const {corner,clipped,width}=span(p,side,s,m,r);
      const row:number[]=[];
      for(let j=0;j<=steps;j++){
        // A transverse line has four distinct one-sided normal limits.
        // Duplicate only that hard edge; keep its positions bit-identical.
        if(!j&&m>1&&edge[i]!==undefined){row.push(edge[i]);continue;}
        const t=(j/steps)*width,y=j===steps&&!clipped?side*r:q+side*t;
        const xyz=[0,0,0],g=[0,0,0];
        const base=plane(y),offset=amp*t**m;
        xyz[a]=j===steps&&(clipped||corner)?s*r:base+s*offset;
        // A nonzero exact discriminant can still round both displaced
        // coordinates to the same world position after translation.
        if(j&&!(base-offset<base&&base+offset>base&&s*(xyz[a]-base)>0))throw new RidgeLimit('roundoff');
        xyz[b]=y;xyz[c]=z;
        g[a]=sign*s;
        g[b]=-sign*(s*B+side*m*amp*t**(m-1));
        g[c]=-sign*(s*dz(y)+t**m*slope-side*m*amp*t**(m-1)*dq);
        const len=Math.hypot(...g),id=vertices.length/3;
        if(!Number.isFinite(len)||!xyz.every(x=>Math.abs(x)<=r)||j&&vertices[3*row[j-1]+b]===y)
          throw new RidgeLimit('roundoff');
        row.push(id);vertices.push(...xyz);
        normals.push(...g.map(x=>x/len));
        if(!j)edge[i]=id;
      }
      if(i)for(let j=0;j<steps;j++){
        const l=last[j],h=last[j+1],u=row[j],v=row[j+1];
        if(forward)indices.push(l,h,v,l,v,u);
        else indices.push(l,v,h,l,u,v);
      }
      last=row;
    }
  }
  return {vertices,indices,normals};
}
