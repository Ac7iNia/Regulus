import type {Equation} from '@projective3d/contracts';
import type {GridStats} from './adaptive-grid.ts';
import type {BalanceAudit} from './surface-balanced-tree.ts';
import {coefficient,numeric,times} from './polynomial.ts';
import {divide,encode} from './roots.ts';
import {surfaceGradient} from './surface-gradient.ts';
import {shiftAxis} from './surface-layer-field.ts';

type V=[number,number,number];
const span=1024;
const guard=1e-10;

// Recognize P(X,Y)=Q(z) after an exact transverse translation. The
// even homogeneous form P must have nonnegative coefficients and both
// pure powers. Every section then has four overlapping height charts:
// X=+/-H(Y,z) for |X|>=|Y| and Y=+/-H(X,z) for |Y|>=|X|.
function atlas(e:Equation,k:number,m:number,r:number){
  const u=(k+1)%3,v=(k+2)%3,center:V=[0,0,0];
  for(const axis of [u,v]){
    const lead=e.terms.find(t=>t.powers[axis]===m);
    if(!lead)return;
    const next=e.terms.find(t=>t.powers[axis]===m-1&&t.powers[3]===1);
    if(!next)continue;
    const q=divide(coefficient(next.coefficient),times([-BigInt(m),1n],coefficient(lead.coefficient)));
    center[axis]=numeric(encode(q));
    if(!(Math.abs(center[axis])<r))return;
    e=shiftAxis(e,axis,q);
  }
  const form=[],row=[0,0,0];
  let sign=0,K=0;
  for(const {powers:p,coefficient:a} of e.terms){
    const c=numeric(a);
    if(!c||!Number.isFinite(c))return;
    if(!p[u]&&!p[v]){row[p[k]]=-c;continue;}
    if(p[u]+p[v]!==m||p[u]%2||p[v]%2||sign&&c*sign<0)return;
    sign=Math.sign(c);
    K+=Math.abs(c);
    form.push({p,c:Math.abs(c)});
  }
  const [a,b,c]=row.map(x=>x*sign/K),Q=(z:number)=>a+z*(b+c*z);
  const turn=-b/(2*c),values=[Q(-r),Q(r)];
  if(Math.abs(turn)<r)values.push(Q(turn));
  const margin=guard*(Math.abs(a)+r*(Math.abs(b)+r*Math.abs(c)));
  const lower=Math.min(...values)-margin,upper=Math.max(...values)+margin;
  if(!(lower>0&&Number.isFinite(upper)))return;
  const min=lower**(1/m),max=upper**(1/m);
  if(!(min>16*span*Number.EPSILON*Math.max(r,...center.map(Math.abs))))return;
  let extent=0;
  for(const axis of [u,v]){
    const pure=form.find(t=>t.p[axis]===m)!;
    const h=(K/pure.c)**(1/m);
    if(!(Math.abs(center[axis])+max*h<r*(1-guard)))return;
    extent=Math.max(extent,Math.hypot(h,1));
  }
  return {u,v,K,center,sign,form,max,extent,Q,b,c,lower,field:surfaceGradient(e)};
}

// Use dyadic knots shared by all four strips. A split adds a complete
// row or column. No neighbouring chart can skip a seam vertex.
function knots(error:(lo:number,hi:number)=>number,target:number){
  const marks=[0];
  let peak=0;
  function visit(i:number,j:number):boolean{
    const bound=error(i/span,j/span);
    if(bound<=target){
      marks.push(j);
      peak=Math.max(peak,bound);
      return true;
    }
    const h=(i+j)/2;
    return j-i>1&&visit(i,h)&&visit(h,j);
  }
  if(!visit(0,span))return;
  for(let i=1;i<marks.length-1;){
    const a=marks[i]-marks[i-1],b=marks[i+1]-marks[i];
    if(a>2*b){marks.splice(i,0,marks[i]-a/2);i=Math.max(1,i-1);}
    else if(b>2*a)marks.splice(i+1,0,marks[i]+b/2);
    else i++;
  }
  let depth=0,ratio=1,last=0;
  const values=marks.map((x,i)=>{
    if(i){
      const width=x-marks[i-1];
      if(last)ratio=Math.max(ratio,width/last,last/width);
      last=width;
      depth=Math.max(depth,Math.log2(span/width));
    }
    return x/span;
  });
  return {values,depth,ratio,peak};
}

export function turningTube(e:Equation,r:number,n:number,stats?:GridStats,audit?:BalanceAudit){
  const m=e.degree;
  if(m<4||m%2||e.terms.some(t=>t.coefficient.length>128))return;
  const powers=[0,1,2].map(i=>Math.max(...e.terms.map(t=>t.powers[i])));
  const k=powers.findIndex(d=>d===1||d===2);
  if(k<0||powers.filter(d=>d===m).length!==2)return;
  let model;
  try{model=atlas(e,k,m,r);}catch{return;}
  if(!model)return;
  const {u,v,center,sign,K,form,max,Q,b,c,lower,field,extent}=model;
  const cache=[new Map<number,number>(),new Map<number,number>(),new Map<number,number>()];
  // Solve in the actual Cartesian height direction, with transverse
  // coordinate t fixed. P(H,t)=K has a unique H>=1 on 0<=t<=1.
  function height(axis:number,t:number){
    const saved=cache[axis].get(t);
    if(saved!==undefined)return saved;
    const other=axis===u?v:u;
    let lo=1,hi=(K/form.find(q=>q.p[axis]===m)!.c)**(1/m);
    if(t===1)hi=1;
    for(let i=0;i<54&&lo<hi;i++){
      const h=(lo+hi)/2;
      const value=form.reduce((s,q)=>s+q.c*h**q.p[axis]*t**q.p[other],0);
      if(value<K)lo=h;else hi=h;
    }
    cache[axis].set(t,hi);
    return hi;
  }
  const tolerance=.8*r/(n*n);
  const across=knots((a,b)=>{
    let curvature=0;
    for(const axis of [u,v]){
      const other=axis===u?v:u;
      // H decreases on this quadrant. Every partial of positive P
      // is bounded by the corresponding corner of the enclosing box.
      const lo=height(axis,b)*(1-guard),hi=height(axis,a)*(1+guard);
      function partial(i:number,j:number,h=hi,t=b){
        let sum=0;
        for(const {p,c} of form){
          const x=p[axis],y=p[other];
          if(x<i||y<j)continue;
          const d=(x:number,i:number)=>i===0?1:i===1?x:x*(x-1);
          sum+=c*d(x,i)*d(y,j)*h**(x-i)*t**(y-j);
        }
        return sum;
      }
      const slope=partial(1,0,lo,a)*(1-guard),w=partial(0,1)/slope;
      curvature=Math.max(curvature,(partial(0,2)+2*w*partial(1,1)+w*w*partial(2,0))/slope);
    }
    if(curvature*(b-a)>.28)return Infinity;
    return max*curvature*(b-a)**2/8*(1+guard);
  },tolerance*.48);
  if(!across)return;
  // A plane z=const cuts each triangle pair in the same profile chord
  // scaled by the linearly interpolated S=Q^(1/m). The transverse chord
  // error plus the axial scale error therefore bounds both directions.
  const axial=knots((a,h)=>{
    const x=r*(2*a-1),y=r*(2*h-1);
    // A high transverse degree can make S almost flat while the
    // defining level still bends appreciably. Also limit the relative
    // chord error of Q itself near grazing rays on the opposite chart.
    if(Math.abs(c)*(y-x)**2/4>lower/(n*n))return Infinity;
    const slope=Math.max(Math.abs(b+2*c*x),Math.abs(b+2*c*y));
    const curvature=extent*max/m*(2*Math.abs(c)/lower+(1-1/m)*(slope/lower)**2);
    if(curvature*(y-x)>.28)return Infinity;
    return curvature*(y-x)**2/8*(1+guard);
  },tolerance*.48);
  if(!axial)return;
  const columns=across.values.slice(1).reverse().map(t=>-t).concat(across.values);
  const cells=4*(columns.length-1)*(axial.values.length-1);
  if(cells>32000)return;
  const vertices:number[]=[],normals:number[]=[],indices:number[]=[];
  const seams=new Map<number,number>();
  for(const axis of [u,v])for(const side of [-1,1]){
    const other=axis===u?v:u,forward=sign*side*(axis===u?1:-1)>0;
    let last:number[]=[];
    for(let i=0;i<axial.values.length;i++){
      const z=r*(2*axial.values[i]-1),s=Q(z)**(1/m),row:number[]=[];
      for(const t of columns){
        const p:V=[0,0,0],g:V=[0,0,0];
        p[axis]=side*s*height(axis,Math.abs(t));p[other]=t*s;p[k]=z;
        const key=4*i+Number(p[u]>0)+2*Number(p[v]>0);
        if(Math.abs(t)===1&&seams.has(key)){row.push(seams.get(key)!);continue;}
        const value=field.evaluate(...p,g,true),len=Math.hypot(...g);
        if(!(side*sign*g[axis]>0&&Number.isFinite(len)&&Math.abs(value)<guard*K*Q(z)))return;
        const id=vertices.length/3;
        if(Math.abs(t)===1)seams.set(key,id);
        row.push(id);
        for(let j=0;j<3;j++){vertices.push(center[j]+p[j]);normals.push(g[j]/len);}
      }
      if(i)for(let j=1;j<row.length;j++){
        const a=last[j-1],b=last[j],c=row[j],d=row[j-1];
        if(forward)indices.push(a,b,c,a,c,d);else indices.push(a,c,b,a,d,c);
      }
      last=row;
    }
  }
  const depth=Math.max(across.depth+1,axial.depth);
  if(stats){stats.cells+=cells;stats.depth=Math.max(stats.depth,depth);}
  if(audit)Object.assign(audit,{boxes:cells,depth,seams:seams.size-4,maxRatio:Math.max(across.ratio,axial.ratio),
    error:across.peak+axial.peak});
  return {vertices,normals,indices};
}
