import type {Equation} from '@projective3d/contracts';
import {recordBox,type GridStats} from './adaptive-grid.ts';
import {Ring} from './ideal.ts';
import {coefficient,numeric,plus,times,type Rational,type Polynomial} from './polynomial.ts';
import {divide,encode,negate,zero} from './roots.ts';
import {RidgeLimit,sampleRidge} from './surface-ridge.ts';
import {curvedRidge} from './surface-curved-ridge.ts';

// Complete the square in each possible direction. Accept only after
// checking the entire discriminant in Q[y,z]. The chart is
// x=h(y,z)+s*(y-q)*t, z=p+t^2/k, t>=0, s=+/-1.
function complete(e:Equation,a:number,b:number,c:number){
  const ring=new Ring(['y','z']);
  const rows:Polynomial[]=[new Map(),new Map(),new Map()];
  for(const {powers:u,coefficient:v} of e.terms){
    if(u[a]>2)return;
    ring.append(rows[u[a]],[u[b],u[c]],coefficient(v));
  }
  const lead=rows[2].get('0,0')?.value;
  if(!lead||rows[2].size!==1||[...rows[1].values()].some(({powers:[i]})=>i>1))return;
  const h=ring.scale(rows[1],divide([-1n,2n],lead));
  const d=ring.sub(ring.mul(h,h),ring.scale(rows[0],divide([1n,1n],lead)));
  return {a,b,c,ring,h,d,lead};
}

function chart({a,b,c,ring,h,d,lead}:NonNullable<ReturnType<typeof complete>>){
  if([...h.values()].some(({powers:[i,j]})=>i+j>1))return;
  const get=(f:Polynomial,key:string)=>f.get(key)?.value??zero;
  const terms=[...d.values()];
  const u=Math.max(...terms.map(t=>t.powers[0])),v=Math.max(...terms.map(t=>t.powers[1]));
  if(!(u>=2&&u%2===0&&v>=1&&(v%2===1||v===2)))return;
  const k=get(d,[u,v].join());
  if(!k[0])return;
  const p=divide(get(d,[u,v-1].join()),times([-BigInt(v),1n],k));
  const q=divide(get(d,[u-1,v].join()),times([-BigInt(u),1n],k));
  const y=ring.sub(ring.variable(0),ring.scalar(q)),z=ring.sub(ring.variable(1),ring.scalar(p));
  let product=ring.scalar(k),floor=zero;
  for(let i=0;i<v;i++)product=ring.mul(product,z);
  if(v===2){
    floor=plus(get(d,[u,0].join()),negate(times(k,times(p,p))));
    if(k[0]<=0n||floor[0]<=0n)return;
    product=ring.sum(product,ring.scalar(floor));
  }
  for(let i=0;i<u;i++)product=ring.mul(product,y);
  if(ring.sub(d,product).size)return;
  const number=(x:Rational)=>numeric(encode(x));
  return {a,b,c,m:u/2,d:v,p:number(p),q:number(q),k:number(k),sign:lead[0]>0n?1:-1,
    A:number(get(h,'0,0')),B:number(get(h,'1,0')),C:number(get(h,'0,1')),floor:number(floor)};
}

function sample({a,b,c,p,q,k,sign,A,B,C}:NonNullable<ReturnType<typeof chart>>,r:number,n:number){
  const end=Math.sign(k)*r,limit=Math.sqrt(k*(end-p));
  const height=(y:number,z:number)=>A+B*y+C*z;
  if(!(Math.max(Math.abs(q),Math.abs(p),Math.abs(height(q,p)),Math.abs(height(q,end)))<r&&
    limit>0&&Number.isFinite(limit)))return;
  // An edge can change its clipping face only when both coordinates
  // reach the cube boundary. Insert those events on all four patches.
  const knots=new Set([0,limit]);
  for(const s of [-1,1])for(const y of [-r,r])for(const x of [-r,r]){
    const u=C/k,v=s*(y-q),w=height(y,p)-x;
    const d=v*v-4*u*w;
    if(d<0)continue;
    const root=-(v+Math.sign(v)*Math.sqrt(d))/2;
    for(const t of [w/root,root/u])if(t>0&&t<limit)knots.add(t);
  }
  const rows=[...knots].sort((a,b)=>a-b);
  const steps=Math.ceil(n/2);
  while(rows.length<=steps){
    let i=1;
    for(let j=2;j<rows.length;j++)if(rows[j]-rows[j-1]>rows[i]-rows[i-1])i=j;
    rows.splice(i,0,(rows[i-1]+rows[i])/2);
  }
  function span(t:number,dir:number,s:number){
    const center=height(q,t===limit?end:p+t*t/k),slope=B+s*t,side=dir*slope>0?r:-r;
    return Math.min(r-dir*q,slope?dir*(side-center)/slope:Infinity);
  }
  // For a chord midpoint evaluate F and its gradient in the completed
  // square chart, without subtracting the affine shift from its position.
  // On a clipping face only the two tangential derivatives are available.
  // At the nominal radius and 36 divisions allow about .21 px at
  // 100 px/unit. Larger windows scale with the field of view.
  const tolerance=Math.max(4,r)/(320*Math.sqrt(n));
  function refine(l:number,h:number){
    const Z=(l*l+h*h)/2;
    for(const dir of [-1,1])for(const s of [-1,1]){
      const low=dir*span(l,dir,s),high=dir*span(h,dir,s);
      const onSide=span((l+h)/2,dir,s)===r-dir*q;
      for(let j=1;j<=steps;j++)for(const shift of [0,1]){
        const v=low*(j-shift)/steps,w=high*j/steps,y=(v+w)/2,x=s*(l*v+h*w)/2;
        const clipped=j===steps&&!shift;
        const da=clipped&&!onSide?0:2*x,db=clipped&&onSide?0:-2*(B*x+y*Z),dc=-2*C*x-k*y*y;
        if(Math.abs(x*x-y*y*Z)>tolerance*Math.hypot(da,db,dc))return true;
      }
    }
    return false;
  }
  // Split the same intervals on every wing, retaining each clipping
  // event and one shared spine even under a change of clipping plane.
  for(let i=1;i<rows.length&&rows.length<=steps*5;){
    const l=rows[i-1],h=rows[i],mid=(l+h)/2;
    if(l<mid&&mid<h&&refine(l,h))rows.splice(i,0,mid);
    else i++;
  }
  const vertices:number[]=[],normals:number[]=[],indices:number[]=[];
  const spine:number[]=[];
  for(const dir of [-1,1]){
    const bottom:number[]=[];
    for(const s of [-1,1]){
      const forward=(b===(a+1)%3?1:-1)*k*sign*s>0;
      function triangle(i:number,j:number,l:number){
        if(forward)indices.push(i,j,l);else indices.push(i,l,j);
      }
      let last:number[]=[];
      for(let i=0;i<rows.length;i++){
        const t=rows[i],z=i===rows.length-1?end:p+t*t/k;
        const center=height(q,z),slope=B+s*t,width=span(t,dir,s);
        const current:number[]=[];
        for(let j=0;j<=steps;j++){
          // The two half-stars at the pinch have the same position but
          // distinct links. Away from it all four wings share the spine.
          if(!i&&bottom[j]!==undefined){current.push(bottom[j]);continue;}
          if(!j&&i&&spine[i]!==undefined){current.push(spine[i]);continue;}
          const v=dir*width*j/steps;
          const xyz=[0,0,0],normal=[0,0,0];
          xyz[a]=center+slope*v;xyz[b]=q+v;xyz[c]=z;
          if(j===steps)for(const axis of [a,b])if(Math.abs(Math.abs(xyz[axis])-r)<=32*Number.EPSILON*r)
            xyz[axis]=Math.sign(xyz[axis])*r;
          const dx=2*s*t*v;
          normal[a]=dx;normal[b]=-dx*slope;normal[c]=-C*dx-k*v*v;
          const length=Math.hypot(...normal);
          if(![...xyz,length].every(Number.isFinite)||j&&!length)return;
          const index=vertices.length/3;
          vertices.push(...xyz);
          normals.push(...normal.map(u=>length?sign*u/length:0));
          if(!i)bottom[j]=index;
          else if(!j)spine[i]=index;
          current.push(index);
        }
        if(i)for(let j=0;j<steps;j++){
          triangle(last[j],last[j+1],current[j+1]);
          triangle(last[j],current[j+1],current[j]);
        }
        last=current;
      }
    }
  }
  return {vertices,indices,normals};
}


// x=A+B*y+C*z+s*sqrt(|k|)*|y-q|^m*t^d, z=p+sign(k)*t^2.
// Each of the four quadrants is a single graph. The two sides of
// a tangent ridge have distinct indices and opposite limiting normals.
// At a transverse ridge or at a cusp no common limit exists: use a
// zero normal there, so a triangle only sees its own side's normals.
function higher({a,b,c,p,q,k,sign,A,B,C,m,d}:NonNullable<ReturnType<typeof chart>>,r:number,n:number){
  const direction=Math.sign(k),amplitude=Math.sqrt(Math.abs(k));
  const end=direction*r,limit=Math.sqrt(direction*(end-p));
  const zAt=(t:number)=>t===limit?end:p+direction*t*t;
  const plane=(y:number,z:number)=>A+B*y+C*z;
  if(!(Math.max(Math.abs(p),Math.abs(q))<r&&amplitude>0&&Number.isFinite(amplitude)))return;
  for(const y of [-r,r])for(const z of [p,end])if(!(Math.abs(plane(y,z))<r))return;
  const knots=new Set([0,limit]);
  function isolate(f:(t:number)=>number,l:number,h:number){
    const negative=f(l)<0;
    for(let j=0;j<64;j++){
      const mid=(l+h)/2;
      if(mid===l||mid===h)break;
      if((f(mid)<0)===negative)l=mid;
      else h=mid;
    }
    return (l+h)/2;
  }
  for(const side of [-1,1])for(const s of [-1,1]){
    const y=side*r,w=amplitude*Math.abs(y-q)**m;
    const f=(t:number)=>s*plane(y,zAt(t))+w*t**d-r;
    // Only one possible turn on t>0. A clipping face can be entered
    // and left again on the same side. Include both transitions.
    const root=(-2*s*C*direction/(w*d))**(1/(d-2));
    const cuts=root>0&&root<limit?[0,root,limit]:[0,limit];
    for(let i=1;i<cuts.length;i++){
      const x=cuts[i-1],y=cuts[i];
      if((f(x)<0)!==(f(y)<0))knots.add(isolate(f,x,y));
    }
  }
  const rows=[...knots].sort((x,y)=>x-y).filter((x,i,a)=>!i||x-a[i-1]>32*Number.EPSILON*limit);
  rows[rows.length-1]=limit;
  const steps=Math.min(96,Math.max(18,n));
  while(rows.length<=steps){
    let i=1;
    for(let j=2;j<rows.length;j++)if(rows[j]-rows[j-1]>rows[i]-rows[i-1])i=j;
    rows.splice(i,0,(rows[i-1]+rows[i])/2);
  }
  function span(t:number,side:number,s:number){
    const yMax=r-side*q,z=zAt(t),amp=amplitude*t**d;
    const clip=(v:number)=>s*plane(q+side*v,z)+amp*v**m-r;
    return clip(yMax)>0?isolate(clip,0,yMax):yMax;
  }
  // Under a high ramification order the clipping trace can contract
  // rapidly near the tip. Bound both the change of span and the chord
  // midpoint error in its clipping plane on all four incident wings.
  function split(l:number,h:number){
    const t=Math.sqrt((l*l+h*h)/2);
    for(const side of [-1,1])for(const s of [-1,1]){
      const a=span(l,side,s),b=span(h,side,s),v=span(t,side,s);
      if(Math.abs(a-b)>.16*Math.min(a,b)||Math.abs((a+b)/2-v)>r/(40*steps))return true;
    }
    return false;
  }
  for(let i=1;i<rows.length&&rows.length<3*steps;){
    const l=rows[i-1],h=rows[i],mid=(l+h)/2;
    if(l<mid&&mid<h&&split(l,h))rows.splice(i,0,mid);
    else i++;
  }
  const vertices:number[]=[],normals:number[]=[],indices:number[]=[];
  const ridge=[[],[]] as number[][],tip=[[],[]] as number[][];
  for(const side of [-1,1])for(const s of [-1,1]){
    let last:number[]=[];
    const edge=ridge[(s+1)/2],base=tip[(side+1)/2];
    const forward=(b===(a+1)%3?1:-1)*side*direction*sign*s>0;
    for(let i=0;i<rows.length;i++){
      const t=rows[i],z=zAt(t),amp=amplitude*t**d;
      // The shift plane stays inside the cube. For fixed t the signed
      // graph is convex in v>=0, starts inside and can exit only once.
      const width=span(t,side,s);
      const current:number[]=[];
      for(let j=0;j<=steps;j++){
        if(!i&&!j&&vertices.length){current.push(0);continue;}
        if(!i&&base[j]!==undefined){current.push(base[j]);continue;}
        if(!j&&edge[i]!==undefined){current.push(edge[i]);continue;}
        const v=width*j/steps,y=q+side*v,x=plane(y,z)+s*amp*v**m;
        const xyz=[0,0,0],normal=[0,0,0];
        xyz[a]=x;xyz[b]=y;xyz[c]=z;
        if(j===steps)for(const axis of [a,b])if(Math.abs(Math.abs(xyz[axis])-r)<=64*Number.EPSILON*r)
          xyz[axis]=Math.sign(xyz[axis])*r;
        if(!xyz.every(w=>Math.abs(w)<=r))return;
        if(!i&&j&&d===1)normal[c]=-direction*sign;
        if(i&&(j||m>1)){
          normal[a]=s*sign;
          normal[b]=-sign*(s*B+side*m*amp*v**(m-1));
          normal[c]=-sign*(s*C+direction*d*amplitude*v**m*t**(d-2)/2);
        }
        const len=Math.hypot(...normal);
        if(!Number.isFinite(len))return;
        const id=vertices.length/3;
        vertices.push(...xyz);
        normals.push(...normal.map(w=>len?w/len:0));
        current.push(id);
        if(!i)base[j]=id;
        if(!j)edge[i]=id;
      }
      if(i)for(let j=0;j<steps;j++){
        const l=last[j],h=last[j+1],u=current[j],v=current[j+1];
        if(vertices[3*l+c]===vertices[3*u+c]||vertices[3*l+b]===vertices[3*h+b]||
          vertices[3*u+b]===vertices[3*v+b])return;
        if(forward)indices.push(l,h,v,l,v,u);
        else indices.push(l,v,h,l,u,v);
      }
      last=current;
    }
  }
  return {vertices,indices,normals};
}

export function pinchChart(e:Equation,r:number,n:number,stats?:GridStats){
  if(e.degree<3||e.degree>12||e.frame||n<8||n>96||!Number.isInteger(n)||!e.terms.some(t=>t.powers.includes(2)))return;
  for(let a=0;a<3;a++)for(const b of [(a+1)%3,(a+2)%3]){
    try{
      const square=complete(e,a,b,3-a-b);
      if(!square)continue;
      const model=chart(square);
      if(model?.d===2)return sampleRidge(model,r,n);
      if(model)return model.m===1&&model.d===1?sample(model,r,n):higher(model,r,n);
      const ridge=curvedRidge(square,r,n);
      if(ridge)return ridge;
    }catch(error){
      // An unknown factorization can still use the general grid. A
      // verified ridge beyond display resolution cannot be merged by it.
      if(error instanceof RidgeLimit){
        if(stats){
          stats.limited=true;
          recordBox(stats,[-r,-r,-r],[r,r,r],error.reason);
        }
        return {vertices:[],indices:[],normals:[]};
      }
    }
  }
}
