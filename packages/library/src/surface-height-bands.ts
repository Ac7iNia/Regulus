import type {Equation} from '@projective3d/contracts';
import {Ring} from './ideal.ts';
import {coefficient,numeric,type Polynomial} from './polynomial.ts';
import {divide,encode} from './roots.ts';
import {centralQuadric} from './quadric-chart.ts';
import {boxShape,heightCurvature} from './surface-box.ts';
import {surfaceEdgeRoots} from './surface-edge-roots.ts';
import {surfaceGradient} from './surface-gradient.ts';
import {shiftAxis} from './surface-layer-field.ts';

// Exact change of height z=t+shift. Centre the roots by removing the
// penultimate coefficient before converting to doubles. A gap narrower
// than cancellation in F(x,y,z) can still be resolved in this chart.
export function shiftPencil(ring:Ring,rows:Polynomial[],shift:Polynomial){
  const m=rows.length-1;
  let row=[rows[m]];
  for(let j=m-1;j>=0;j--){
    const next=[rows[j],...row];
    for(let i=0;i<row.length;i++)next[i]=ring.sum(next[i],ring.mul(row[i],shift));
    row=next;
  }
  return row;
}

function equation(rows:Polynomial[],degree:number):Equation{
  const terms=rows.flatMap((row,k)=>[...row.values()].map(({powers:[i,j],value})=>({
    powers:[i,j,k,degree-i-j-k],coefficient:encode(value),
  })));
  if(terms.length>128||terms.some(t=>{
    const c=numeric(t.coefficient);
    return !c||!Number.isFinite(c)||t.powers[3]<0;
  }))throw new Error('局部分层超出预览预算');
  return {degree,terms};
}

// A varying separator is allowed only if each projected tile has a
// disjoint sign bracket for EVERY visible root. Prove simple roots and
// exclude any remaining factor in the cube, so the ordering agrees across
// every shared side. Failure hands the whole chart to the grid fallback.
export function heightBands(e:Equation,k:number,m:number,r:number,size:number,extent=1){
  if(m<3||m>8||e.terms.some(t=>t.coefficient.length>128))return;
  const u=(k+1)%3,v=(k+2)%3;
  if(!e.terms.some(t=>t.powers[u]||t.powers[v]))return;
  const top=e.terms.filter(t=>t.powers[k]===m);
  const variable=top.some(t=>t.powers[u]||t.powers[v]);
  if(!variable&&e.terms.some(t=>t.powers[k]===m-1&&(t.powers[u]+t.powers[v])*m>e.degree))return;
  // Half-step centres occur on the deepest focus tiles.
  const roots=surfaceEdgeRoots(e,r,2*size,16384),at=(i:number)=>(i-size/2)*(2*r/size);
  const height=r*extent;
  function crossings(i:number,j:number){
    const a=[0,0,0];
    a[u]=2*i-size;a[v]=2*j-size;a[k]=-size*extent;
    const b=a.slice();b[k]=size*extent;
    const data=roots(a,b);
    if(data.kind!=='roots'||data.roots.some(q=>q.multiplicity!==1))return;
    return data.roots;
  }
  const count=crossings(size/2,size/2)?.length??0;
  if(!count||count!==m&&(!variable||count!==m-1))return;
  function fibre(i:number,j:number){
    const row=crossings(i,j);
    if(row?.length===count)return row;
  }
  for(const i of [0,size])for(const j of [0,size])if(!fibre(i,j))return;
  const pivot=e.terms.find(t=>t.powers[k]===count&&!t.powers[u]&&!t.powers[v]);
  if(!pivot)return;
  const lead=coefficient(pivot.coefficient),ring=new Ring(['u','v']);
  const rows=Array.from({length:m+1},():Polynomial=>new Map());
  for(const t of e.terms){
    const powers=[t.powers[u],t.powers[v]];
    rows[t.powers[k]].set(powers.join(),{powers,value:divide(coefficient(t.coefficient),lead)});
  }
  const shift:Polynomial=variable?new Map():ring.scale(rows[m-1],[-1n,BigInt(m)]);
  const reduced=variable?rows:shiftPencil(ring,rows,shift);
  let translated=equation(reduced,e.degree);
  const origin=[0,0];
  // The centred roots sum to zero. Hence the next coefficient is
  // -sum(t_i²)/2. If quadratic, recenter the field once at its extremum
  // over Q to keep box bounds sharp where the layers nearly coincide.
  const variance=reduced[m-2];
  if(!variable&&variance.size&&[...variance.values()].every(({powers:[i,j]})=>i+j<=2)){
    const chart=centralQuadric([equation([variance],2)]);
    if(chart&&chart.axes.every(a=>a.weight[0]<0n)){
      for(let i=0;i<2;i++){
        const x=numeric(encode(chart.center[i]));
        if(!x||Math.abs(x)>r)continue;
        translated=shiftAxis(translated,i,chart.center[i]);
        origin[i]=x;
      }
    }
  }
  if(translated.terms.length>128||translated.terms.some(t=>{
    const c=numeric(t.coefficient);
    return !c||!Number.isFinite(c);
  }))return;
  const sign=lead[0]<0n?-1:1;
  const field=surfaceGradient(translated);
  const base=surfaceGradient(equation([shift],e.degree));
  const shape=boxShape(field),offset=boxShape(base);
  const coefficientBound=(i:number)=>boxShape(surfaceGradient(equation([rows[i]],e.degree)));
  const dominant=variable?coefficientBound(count):undefined;
  const tail=count<m?coefficientBound(m):undefined;
  function bound(i:number,j:number,h:number){
    const data=fibre(i,j);
    if(!data)return;
    h+=16*Number.EPSILON*r;
    const {f,spread,H}=offset([at(i),at(j),0],[h,h,0]);
    const x=at(i)-origin[0],y=at(j)-origin[1];
    // With m-1 brackets, divide by their monic product. The remaining
    // linear factor is B+A*(z+sum(roots)), including where A vanishes.
    // Bound it on the whole tile to exclude any extra root entering
    // the cube between sampled fibres. With m roots only A remains.
    let factor=1;
    if(dominant){
      const row=dominant([x,y,0],[h,h,0]);
      factor=row.f-row.spread;
      if(tail){
        const a=tail([x,y,0],[h,h,0]);
        factor-=m*height*(Math.abs(a.f)+a.spread);
      }
      if(!(factor>0))return Infinity;
    }
    const levels=data.map(q=>(2*q.t-1)*height-f);
    const margin=extent>1 ? .06 : .22;
    const widths=levels.map((t,j)=>margin*Math.min(t-(levels[j-1]??-Infinity),(levels[j+1]??Infinity)-t));
    let curvature=0;
    for(let j=0;j<count;j++){
      const t=levels[j],w=widths[j],direction=(count-j)%2?1:-1;
      if(!(w>64*Number.EPSILON*height&&Math.abs(t+f)+spread+w<height))return Infinity;
      for(const side of [-1,1]){
        const end=shape([x,y,t+side*w],[h,h,0]);
        if(!(side*direction*end.f>end.spread))return Infinity;
      }
      // At a root, multiply the factor bound by the minimum distances
      // to each of the other disjoint root bands.
      let lower=factor;
      for(let l=0;l<count;l++)if(l!==j)lower*=Math.abs(t-levels[l])-w-widths[l];
      if(!(lower>0&&Number.isFinite(lower)))return Infinity;
      const box=shape([x,y,t],[h,h,w]);
      curvature=Math.max(curvature,heightCurvature(box,2,lower*.999));
    }
    return curvature+Math.max(H[0],H[4])+H[1];
  }
  function column(i:number,j:number){
    const data=fibre(i,j);
    if(!data)return;
    const x=at(i),y=at(j),s:number[]=[],g:number[]=[],points:number[]=[];
    const shift=base.evaluate(x,y,0,s,true);
    let last=-Infinity;
    for(const root of data){
      const z=(2*root.t-1)*height,t=z-shift;
      const value=field.evaluate(x-origin[0],y-origin[1],t,g,true);
      if(!(z-last>64*Number.EPSILON*r&&sign*root.direction*g[2]>0&&Math.abs(value/g[2])<1e-12*r))return;
      last=z;
      const a=points.length;
      points[a+u]=x;points[a+v]=y;points[a+k]=z;
      const dx=g[0]-s[0]*g[2],dy=g[1]-s[1]*g[2],len=sign*Math.hypot(dx,dy,g[2]);
      if(!Number.isFinite(len))return;
      points[a+3+u]=dx/len;points[a+3+v]=dy/len;points[a+3+k]=g[2]/len;
    }
    return points;
  }
  return {bound,column,sign,count};
}
