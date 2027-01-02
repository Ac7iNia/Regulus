import type {Equation,ExactComplexInput as Z,HomogeneousInput as H,KernelPort} from '@projective3d/contracts';
import {changeVariables,coefficient,complexCoordinates,plus,quadraticPairs,rationalOrbits,Ring,standardBoxes,times,univariate as poly,type Polynomial,type Rational as Q} from '@projective3d/library';
import {axes,FormArithmetic} from './singular-polynomial.ts';
import {coneBase,connector,correspondence,type Correspondence} from './fano-correspondence.ts';
import {DirectionField,directions} from './fano-directions.ts';
import type {SurfaceLine} from './classic-lines.ts';

const positive='当前参数的纤维含正维直线族, 无法有限列举';
type Root={pair:readonly [Z,Z];multiplicity:number};
function roots(r:Ring,h:poly.Poly,infinity:number){
  const rows:Root[]=[];
  if(infinity)rows.push({pair:['0','1'],multiplicity:infinity});
  if(h.length<2)return rows;
  for(const factor of poly.decompose(h).factors){
    const f=factor.coefficients.map(coefficient),m=factor.multiplicity;
    if(f.length<=5||!factor.nonReal){
      for(const pair of directions(f,false))rows.push({pair,multiplicity:m});
      continue;
    }
    const before=rows.length,values=poly.decompose(f),extract=poly.isolatedCoordinates(values.factors,[[poly.zero,poly.one]]);
    for(const {interval:[a,b]} of values.roots){
      const value=poly.compare(a,b)?extract(1,poly.encode(a),poly.encode(b))?.[0]:poly.encode(a);
      if(!value)throw new Error('直线族纤维的实根坐标超出预算');
      rows.push({pair:['1',value],multiplicity:m});
    }
    const options={mode:'extended' as const,ring:r};
    const complex=f.length>7?complexCoordinates(factor,[],true,options):quadraticPairs(f,factor,[],options);
    for(const {parameter} of complex)
      rows.push({pair:['1',parameter],multiplicity:m});
    if(rows.length-before!==f.length-1)throw new Error('直线族纤维的复根计数未通过核验');
  }
  return rows;
}

type Layer={f:poly.Poly;length:number};
function wedge(x:Q[],y:Q[],q:Q[][]){
  let value=poly.zero;
  for(const i of axes)for(const j of axes)if(i<j){
    const [k,l]=axes.filter(h=>h!==i&&h!==j);
    const minor=poly.difference(times(x[i],y[j]),times(x[j],y[i]));
    const a=times(minor,q[k][l]);
    value=plus(value,(i+j)%2?a:poly.negate(a));
  }
  return value;
}

// G(x+s*a,s*b)=0 is the complete restriction on the open chart of
// incident lines. Its support has a=b=0 since there is no plane factor.
// Work on each irreducible orbit separately to avoid charging a shared
// point to two components. Its conjugates have equal local lengths.
function coneQuotient(plane:Ring,g:Polynomial,h:poly.Poly,d:number,extra:Polynomial,r:Ring){
  const rows=Array.from({length:d+1},():Polynomial=>new Map());
  for(const {powers:[i,j],value} of g.values()){
    let binomial=1n;
    for(let k=0;k<=i;k++){
      r.append(rows[k+j],[i-k,k,j],times(value,[binomial,1n]));
      binomial=binomial*BigInt(i-k)/BigInt(k+1);
    }
  }
  const layers:Layer[]=[];
  for(const t of poly.decompose(h).factors){
    const a=t.coefficients.map(coefficient);
    const split=rationalOrbits(poly.scale(a,poly.divide(poly.one,a.at(-1)!)),v=>plane.spend(v),80000);
    if(!split)return;
    for(const f of split){
      let power=[poly.one];
      for(let j=0;j<t.multiplicity;j++)power=poly.product(power,f);
      const support:Polynomial=new Map();
      power.forEach((v,k)=>r.append(support,[k,0,0],v));
      const basis=r.basis([support,extra,...rows.slice(1)].filter(p=>p.size));
      const box=standardBoxes(r,basis),n=BigInt(f.length-1);
      if(box.rank<0)continue;
      if(box.rank||box.degree%n||box.degree>Number.MAX_SAFE_INTEGER)return;
      layers.push({f,length:Number(box.degree/n)});
    }
  }
  return layers;
}

// For a cone project from its vertex onto a plane containing the
// carrier. Write the plane curve as G(x,y) with carrier y=0. Nearby
// incident lines have G(x+s*a,s*b)=0. At a smooth point (a,b) is
// z times the tangent vector (G_y,-G_x). This is a change of variables
// over Q[x]/G(x,0), including at a multiple root of the section.
function coneSection(K:DirectionField,r:Ring,e:Equation,carriers:Q[][][]):SurfaceLine[]|undefined{
  const data=coneBase(e,r,true);
  if(!data)return;
  const {vertex,form}=data;
  const complement=(q:Q[][])=>axes.find(h=>{
    const [i,j,k]=axes.filter(t=>t!==h);
    return plus(plus(times(q[i][j],vertex[k]),times(q[j][k],vertex[i])),times(q[k][i],vertex[j]))[0]!==0n;
  });
  const q=carriers.find(q=>complement(q)!==undefined);
  if(!q)throw new Error(positive);
  const normal=complement(q)!;
  const i=q.findIndex(row=>row.some(x=>x[0])),j=q[i].findIndex(x=>x[0]);
  let p=q.map(row=>row[j]),v=q[i];
  const plane=r.fork(['x','y']);
  function restrict(){
    const vectors=axes.map(k=>plane.sum(plane.scalar(p[k]),plane.sum(plane.scale(plane.variable(0),v[k]),
      k===normal?plane.variable(1):plane.scalar(poly.zero))));
    return changeVariables(r,[form],plane,vectors)[0];
  }
  function column(f:Polynomial,k:number){
    const values=Array<Q>(e.degree*e.degree+1).fill(poly.zero);
    for(const {powers:[a,b],value} of f.values())if(b===k)values[a]=value;
    return poly.trim(values);
  }
  let g=restrict(),h=column(g,0);
  if(!h.length)throw new Error('不可约锥面底曲线含未分离的直线');
  if(h.length<e.degree+1){
    // Place a verified nonroot at infinity. No point of the fibre
    // may be lost in passing to the one-variable length calculation.
    let k=0n;
    while(k<=e.degree&&!poly.valueAt(h,[k,1n])[0])k++;
    if(k>e.degree)return;
    [p,v]=[v,p.map((x,l)=>plus(x,times(v[l],[k,1n])))];
    g=restrict();h=column(g,0);
    if(h.length!==e.degree+1)return;
  }
  const gx=plane.derivative(g,0),gy=plane.derivative(g,1);
  const apex=vertex.map(poly.encode) as unknown as H;
  const decode=(layers:Layer[])=>layers.flatMap(({f,length})=>roots(r,f,0).map(({pair:[,x]})=>({
    u:axes.map(k=>K.add(poly.encode(p[k]),K.mul(x,poly.encode(v[k])))) as unknown as H,
    v:apex,multiplicity:length
  })));
  if(e.degree>8||carriers.length===2||poly.common(poly.common(h,column(gx,0)),column(gy,0)).length>1){
    const local=r.fork(['x','a','b'],'grevlex'),extra:Polynomial=new Map();
    const other=carriers.find(t=>t!==q);
    if(other){
      // The second incidence acts on the full (possibly nonreduced)
      // line, even when its carrier passes through the cone vertex.
      const n=axes.map(k=>k===normal?poly.one:poly.zero);
      local.append(extra,[0,0,0],wedge(p,vertex,other));
      local.append(extra,[1,0,0],wedge(v,vertex,other));
      local.append(extra,[0,1,0],wedge(p,v,other));
      local.append(extra,[0,0,1],wedge(p,n,other));
      local.append(extra,[1,0,1],wedge(v,n,other));
    }
    const layers=coneQuotient(plane,g,h,e.degree,extra,local);
    return layers&&decode(layers);
  }
  const tangent=(derivative:Polynomial)=>{
    const velocity:Polynomial=new Map();
    for(const {powers:[x,y],value} of derivative.values())if(!y)plane.append(velocity,[x,1],value);
    return velocity;
  };
  const [jet]=changeVariables(plane,[g],plane,[plane.sum(plane.variable(0),tangent(gy)),plane.scale(tangent(gx),[-1n,1n])]);
  // The coefficient of z^k has annihilator (h,g2,...,gk). Split
  // the square-free supports as needed to accumulate their lengths,
  // without multiplying all layers into a high-degree eliminant.
  let layers=poly.decompose(h).factors.map(t=>({f:t.coefficients.map(coefficient),length:2*t.multiplicity}));
  for(let k=2;k<=e.degree;k++){
    h=poly.common(h,column(jet,k));
    if(h.length===1)break;
    for(const t of poly.decompose(h).factors){
      const a=t.coefficients.map(coefficient);
      layers=layers.flatMap(({f,length})=>{
        const u=poly.common(f,a);
        if(u.length===1)return [{f,length}];
        const v=poly.quotient(f,u),split=[{f:u,length:length+t.multiplicity}];
        if(v.length>1)split.push({f:v,length});
        return split;
      });
    }
  }
  if(h.length!==1)return;
  return decode(layers);
}

// In the recovered basis the incidence equation of a join with a
// carrier q is a(s,t)u+b(s,t)v. A nonsingular carrier gives a graph
// (u:v)=(b:-a). It misses both isolated axes since det(a,b)=q01*q23.
function condition({dual}:Correspondence,q:Q[][]){
  const entry=(i:number,j:number)=>axes.reduce((s,k)=>axes.reduce((a,l)=>
    plus(a,times(times(dual[i][k],dual[j][l]),q[k][l])),s),poly.zero);
  const a=[poly.negate(entry(1,3)),entry(0,3)],b=[entry(1,2),poly.negate(entry(0,2))];
  const rank=poly.compare(times(a[0],b[1]),times(a[1],b[0]))?2:[...a,...b].some(x=>x[0])?1:0;
  return {a,b,rank};
}

function slice(K:DirectionField,r:Ring,e:Equation,pair:Correspondence,carriers:Q[][][]):SurfaceLine[]|undefined{
  const constraints=carriers.map(q=>condition(pair,q));
  if(constraints.every(c=>!c.rank))throw new Error(positive);
  const graph=constraints.find(c=>c.rank===2);
  if(!graph)return;
  const u=graph.b,v=graph.a.map(poly.negate);
  const powers=[[poly.one],[poly.zero,poly.one],u,v].map(q=>[[poly.one],q]);
  // Substitute into the original biform and its four partials.
  function restrict(derivative=-1){
    let row:poly.Poly=[];
    for(const {powers:p,value} of pair.form.values()){
      if(derivative>=0&&!p[derivative])continue;
      let term=[derivative<0?value:times(value,[BigInt(p[derivative]),1n])];
      for(const j of axes){
        const n=p[j]- +(derivative===j),table=powers[j];
        while(table.length<=n)table.push(poly.product(table.at(-1)!,table[1]));
        r.spend(1+term.length*table[n].length);
        term=poly.product(term,table[n]);
      }
      row=poly.add(row,term);
    }
    return poly.trim(row);
  }
  let h=restrict();
  if(!h.length)throw new Error('直线族的图像限制未通过不可约性核验');
  let infinity=e.degree+1-h.length;
  for(const {a,b} of constraints){
    const other=poly.add(poly.product(a,u),poly.product(b,v));
    if(other.length){
      h=poly.common(h,other);
      infinity=Math.min(infinity,3-other.length);
    }
  }
  // At each retained join both relative derivatives must be units.
  // Then the adjacent coefficients of the line restriction eliminate
  // the two transverse coordinates exactly in the local ring. Only the
  // restriction to the graph remains, with its full contact order.
  for(const j of [0,2]){
    const left=restrict(j),right=restrict(j+1);
    if(infinity&&left.length<e.degree&&right.length<e.degree)return;
    if(poly.common(poly.common(h,left),right).length!==1)return;
  }
  return roots(r,h,infinity).map(({pair:p,multiplicity})=>{
    const at=(q:Q[])=>K.add(K.mul(poly.encode(q[0]),p[0]),K.mul(poly.encode(q[1]),p[1]));
    return {...connector(K,pair,p,[at(u),at(v)]),multiplicity};
  });
}

export function familyFiber(kernel:KernelPort,e:Equation,carriers:Q[][][]){
  const r=new Ring([...'xyzw']),K=new DirectionField(new FormArithmetic(kernel));
  const pair=correspondence(e);
  if(pair)return slice(K,r,e,pair,carriers);
  if(e.degree>=3&&e.degree<=12)return coneSection(K,r,e,carriers);
}
