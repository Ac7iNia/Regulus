import type {Equation,ExactComplexInput as Z,HomogeneousInput as H,KernelPort} from '@projective3d/contracts';
import {coefficient,plus,Ring,times,univariate as poly,type Rational} from '@projective3d/library';
import type {SurfaceLine} from './classic-lines.ts';
import {axes,FormArithmetic,pair} from './singular-polynomial.ts';

// Read several polynomials at the same (largest real) root, sharing one
// selected embedding across all phases instead of adjoining each separately.
function largest(f:poly.Poly,rows:poly.Poly[]){
  const {roots,factors}=poly.decompose(f);
  const root=roots.at(-1);
  if(!root)throw new Error('无法分离对角曲面的比例根');
  const {interval:[a,b],multiplicity}=root;
  if(!poly.compare(a,b))return rows.map(p=>poly.encode(poly.valueAt(p,a)));
  const values=poly.isolatedCoordinates(factors,rows)(multiplicity,poly.encode(a),poly.encode(b));
  if(!values)throw new Error('对角曲面的比例根超出编码预算');
  return values;
}

function cosineTable(d:number){
  // cos(j*pi/(2d)) in the first quadrant.
  if(d===1)return ['1','0'];
  if(d===2)return ['1','sqrt(2)/2','0'];
  if(d===3)return ['1','sqrt(3)/2','1/2','0'];
  const table:poly.Poly[]=[[poly.one],[poly.zero,poly.one]];
  while(table.length<=d){
    const twiceX=[poly.zero,...poly.scale(table.at(-1)!,[2n,1n])];
    table.push(poly.add(twiceX,table.at(-2)!.map(poly.negate)));
  }
  // The largest root of T_d is cos(pi/(2d)).
  return largest(table[d],table);
}

export function phaseRoots(kernel:KernelPort,d:number){
  // Real and imaginary parts use indices 2m and d-2m. For even d both
  // are even, so cos(pi/d) generates them in half the previous degree.
  const stride=d%2?1:2;
  const table=cosineTable(d/stride),field=new FormArithmetic(kernel);
  function cos(j:number){
    const angle=Math.abs(j)%(4*d),k=Math.min(angle,4*d-angle);
    return k<=d?table[k/stride]:field.mul('-1',table[(2*d-k)/stride]);
  }
  const ratios=new Map<string,Z[]>();
  const radii=new Map<string,string>();
  return (q:Rational)=>{
    const key=poly.encode(q);
    const cached=ratios.get(key);
    if(cached)return cached;
    if(!q[0])throw new Error('直线比例因子不可为零');
    const offset=q[0]<0n?1:0,magnitude=offset?poly.negate(q):q;
    const inverse=radii.get(poly.encode(poly.divide(poly.one,magnitude)));
    const radius=radii.get(poly.encode(magnitude))??(poly.compare(magnitude,poly.one)===0n?'1':
      inverse?field.real('1/('+inverse+')'):
      d===4?field.real('sqrt(sqrt('+poly.encode(magnitude)+'))'):
      largest([poly.negate(magnitude),...Array(d-1).fill(poly.zero),poly.one],[[poly.zero,poly.one]])[0]);
    radii.set(poly.encode(magnitude),radius);
    const values:Z[]=[];
    for(let m=offset;m<2*d;m+=2){
      const x=field.mul(radius,cos(2*m)),y=field.mul(radius,cos(d-2*m));
      values.push(y==='0'?x:[x,y]);
    }
    ratios.set(key,values);
    return values;
  };
}

export function diagonalLines(kernel:KernelPort,e:Equation){
  const d=e.degree;
  if(e.terms.length!==4||!e.terms.every(t=>t.powers.includes(d)))return;
  // Four d-th powers on a binary line are independent for d >= 3 as
  // long as their directions are distinct (Vandermonde). Rank two thus
  // forces two proportional pairs, each nonzero. Conversely every pairing
  // gives d² lines. The four first-order variations affect distinct binary
  // coefficients, so each member has scheme length one.
  const work=new Ring(['t']);
  work.spend(3*d*d*(1+4*d));
  const a=axes.map(i=>coefficient(e.terms.find(t=>t.powers[i]===d)!.coefficient));
  const roots=phaseRoots(kernel,d);
  function points(i:number,j:number){
    return roots(poly.negate(poly.divide(a[i],a[j]))).map(t=>{
      const p:[Z,Z,Z,Z]=['0','0','0','0'];
      p[i]='1';p[j]=t;
      return p;
    });
  }
  const real=(p:H)=>p.every(z=>typeof z==='string');
  const lines:SurfaceLine[]=[];
  for(const j of [1,2,3]){
    const [k,l]=axes.filter(i=>i&&i!==j);
    const left=points(0,j),right=points(k,l);
    for(const u of left)for(const v of right)lines.push({u,v});
  }
  const realLine=({u,v}:SurfaceLine)=>real(u)&&real(v);
  return lines.sort((a,b)=>+realLine(b)- +realLine(a));
}

// A cyclic cubic A(x³+y³+z³+3t xyz)+B w³ projects onto a Hesse pencil.
// Its nine flex tangents split upstairs: for rho³=1, substitute
// x=-rho² y+t rho z. The remaining equation is A(1+t³)z³+B w³.
// When 1+t³ vanishes, the three tangent lifts collide and their lengths
// need the general solver. Otherwise smoothness gives 27 simple lines.
export function cyclicCubicLines(kernel:KernelPort,e:Equation){
  if(e.degree!==3||e.terms.length!==5)return;
  const cross=e.terms.find(t=>t.powers.filter(n=>n===1).length===3);
  if(!cross)return;
  const coefficients=axes.map(i=>e.terms.find(t=>t.powers[i]===3)?.coefficient);
  if(!coefficients.every((x):x is string=>x!==undefined))return;
  const w=cross.powers.indexOf(0),xyz=axes.filter(i=>i!==w);
  if(!xyz.every(i=>coefficients[i]===coefficients[xyz[0]]))return;
  const a=coefficient(coefficients[xyz[0]]),b=coefficient(coefficients[w]);
  const t=poly.divide(coefficient(cross.coefficient),times([3n,1n],a));
  const residual=plus(poly.one,times(t,times(t,t)));
  if(!residual[0])return;
  const roots=phaseRoots(kernel,3),ratios=roots(poly.negate(poly.divide(times(a,residual),b)));
  const field=new FormArithmetic(kernel),lines:SurfaceLine[]=[];
  for(const z of xyz){
    const [x,y]=xyz.filter(i=>i!==z);
    for(const rho of roots(poly.one)){
      const [re,im]=pair(rho);
      const u:[Z,Z,Z,Z]=['0','0','0','0'];
      u[x]='1';u[y]=[field.mul('-1',re),field.mul('-1',im)];
      for(const r of ratios){
        const v:[Z,Z,Z,Z]=['0','0','0','0'];
        v[x]=[field.mul(poly.encode(t),re),field.mul(poly.encode(t),im)];
        v[z]='1';v[w]=r;
        lines.push({u,v});
      }
    }
  }
  return lines;
}
