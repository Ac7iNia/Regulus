import type {Equation,ExactComplexInput,HomogeneousInput,KernelPort} from '@projective3d/contracts';
import {changeVariables,coefficient,compute,fraction,plus,Ring,standardBoxes,times,univariate as poly,type Polynomial,type Rational} from '@projective3d/library';
import {chartSystem} from './fano-chart.ts';
import {eliminate} from './fano-quotient.ts';
import {axes,pair,rational} from './singular-polynomial.ts';
import {key,localBasis,shifted} from './singular-standard.ts';

const bound=1n<<4096n;
function checked(v:Rational){
  if(v[0]>=bound||v[0]<=-bound||v[1]>=bound)throw new Error('直线局部商系数超出预算');
  return v;
}
const field={
  unit:poly.one,neg:poly.negate,
  mul:(x:Rational,y:Rational)=>checked(times(x,y)),
  inverse:(x:Rational)=>checked(poly.divide(poly.one,x)),
  accumulate:(row:Map<number,Rational>,k:number,c:Rational)=>{
    const v=checked(plus(row.get(k)??poly.zero,c));
    if(v[0])row.set(k,v);else row.delete(k);
  }
};

// The Plücker pivot gives an *open* neighbourhood of the line. Never
// impose earlier vanishing minors on that neighbourhood: they select a
// Schubert cell and can shorten the local ring of a non-reduced point.
function chart(kernel:KernelPort,e:Equation,points:readonly HomogeneousInput[]){
  const {plucker}=compute(kernel,{protocolVersion:1,op:'line',line:[points[0],points[1]],normalize:true}) as
    {plucker:readonly ExactComplexInput[]};
  const q=axes.map(()=>Array<Rational>(4).fill(poly.zero));
  let index=0;
  for(const i of axes)for(const j of axes)if(i<j){
    const [x,y]=pair(plucker[index++]);
    if(y!=='0'||!rational.test(x))throw new Error('共用或重复因子的局部长需要曲面标架内的有理直线');
    q[i][j]=coefficient(x);
    q[j][i]=poly.negate(q[i][j]);
  }
  const choices=[];
  for(const i of axes)for(const j of axes)if(i<j&&q[i][j][0]){
    const [k,l]=axes.filter(t=>t!==i&&t!==j);
    const point=[q[k][j],q[i][k],q[l][j],q[i][l]].map(v=>poly.divide(v,q[i][j]));
    const cost=e.terms.reduce((s,{powers:p})=>s+(p[k]+1)*(p[l]+1),0);
    choices.push({i,j,k,l,point,cost});
  }
  if(!choices.length)throw new Error('直线局部坐标片没有非零主元');
  return choices.sort((x,y)=>x.cost-y.cost)[0];
}

// Centre the surface once, before substituting the two moving linear
// forms. In the resulting expression every term has chart order
// exactly p_k+p_l. Thus high powers can be omitted before expansion,
// even when a translation caused dense cancellation in the input.
type OpenChart=Omit<ReturnType<typeof chart>,'cost'>;
function centre(r:Ring,e:Equation,{i,j,k,l,point}:OpenChart){
  if(point.every(v=>!v[0]))return e;
  const form:Polynomial=new Map();
  for(const t of e.terms)r.append(form,[...t.powers],coefficient(t.coefficient));
  const vars=axes.map(h=>r.variable(h));
  for(const [h,a,b] of [[k,0,1],[l,2,3]])
    vars[h]=r.sum(vars[h],r.sum(r.scale(vars[i],point[a]),r.scale(vars[j],point[b])));
  const [image]=changeVariables(r,[form],r,vars);
  return {...e,terms:[...image.values()].map(({powers,value})=>({powers,coefficient:poly.encode(value)}))};
}

// For dense jets try to close the staircase with the lowest forms
// alone. If all d+1 generators are independent in degree m, a relation
// of order m+1 cannot involve any constant multipliers. The linear
// multiples then give its exact rank. In degree m+2 we only accept
// full rank, since syzygies could introduce additional relations there.
function shortLength(r:Ring,e:Equation,j:number,k:number,l:number,m:number){
  const terms=e.terms.filter(({powers:p})=>p[k]+p[l]===m);
  const forms=chartSystem({...e,terms},r,j,k,l);
  const vectors=forms.map(row=>{
    let den=1n;
    for(const {value:[,b]} of row.values()){
      den*=fraction(b,den)[0];
      if(den>=bound)throw new Error('直线局部秩分母超出预算');
    }
    return [...row.values()].map(({powers,value:[a,b]})=>({
      monomial:powers.reduce((s,d,i)=>shifted(s,d*key(i)),0),value:a*(den/b)
    }));
  });
  const size=(d:number)=>(d+1)*(d+2)*(d+3)/6;
  function rank(shifts:number[],degree:number){
    // The exact rational Gram matrix has the same kernel as the rows.
    const n=size(degree),index=new Map<number,number>();
    const gram=Array.from({length:n},()=>Array<bigint>(n).fill(0n));
    for(const shift of shifts)for(const v of vectors){
      r.spend(v.length*v.length);
      const indices=v.map(t=>{
        const id=shifted(t.monomial,shift);
        if(!index.has(id))index.set(id,index.size);
        return index.get(id)!;
      });
      v.forEach((a,i)=>v.forEach((b,j)=>{gram[indices[i]][indices[j]]+=a.value*b.value;}));
    }
    return eliminate(r,gram.map(row=>row.map(v=>[v,1n]))).rank;
  }
  const base=rank([0],m),variables=axes.map(key),next=rank(variables,m+1);
  const length=(m+4)*size(m)/4-base;
  if(next===size(m+1))return length;
  if(base!==e.degree+1)return;
  const pairs=variables.flatMap((x,i)=>variables.slice(i).map(y=>shifted(x,y)));
  if(rank(pairs,m+2)===size(m+2))return length+size(m+1)-next;
}

// Overlapping factors give convolution equations in the SAME four
// variables. Local lengths do not add. Translate every coefficient of
// the original restriction and compute a local standard basis. The
// staircase accepts a truncated jet only if the last layer vanishes.
export function fanoLocalLength(kernel:KernelPort,e:Equation,points:readonly HomogeneousInput[]){
  const r=new Ring(['a','b','c','d']);
  return fanoChartLength(r,e,chart(kernel,e,points));
}

export function fanoChartLength(r:Ring,e:Equation,coordinates:OpenChart){
  const {j,k,l}=coordinates;
  const model=centre(r,e,coordinates);
  const first=Math.min(...model.terms.map(({powers:p})=>p[k]+p[l]));
  if(!first||!Number.isFinite(first))throw new Error('直线限制的局部换元未通过核验');
  // For a homogeneous restriction any nonzero chart solution sweeps
  // out a line through the origin. A finite quotient therefore has all
  // its length at the origin. Use the graded basis directly for large
  // homogeneous powers, avoiding a long truncated local staircase.
  if(first>=4&&first<=8&&model.terms.every(({powers:p})=>p[k]+p[l]===first)){
    const g=r.fork(r.names,'grevlex');
    const result=standardBoxes(g,g.basis(chartSystem(model,g,j,k,l)));
    if(result.rank!==0||result.degree<=0n||result.degree>Number.MAX_SAFE_INTEGER)
      throw new Error('孤立直线的齐次局部商长度未决');
    return Number(result.degree);
  }
  const cost=model.terms.reduce((s,{powers:p})=>s+(p[k]+1)*(p[l]+1),0);
  if(first<=3&&cost>120){
    const length=shortLength(r,model,j,k,l,first);
    if(length!==undefined)return length;
  }
  const initial=cost<=120?4*first:first+2;
  for(const precision of [initial,initial+2,initial+4,Infinity]){
    const terms=model.terms.filter(({powers:p})=>p[k]+p[l]<precision);
    const rows=chartSystem({...model,terms},r,j,k,l).map(f=>{
      const row=new Map<number,Rational>();
      for(const {powers,value} of f.values()){
        const monomial=powers.reduce((s,d,i)=>shifted(s,d*key(i)),0);
        row.set(monomial,checked(value));
      }
      return row;
    });
    const basis=localBasis(r,4,field,precision);
    basis.include(rows);
    const n=basis.length();
    if(n!==undefined&&Number.isSafeInteger(n)&&n>0)return n;
  }
  throw new Error('孤立直线的局部商长度未决');
}
