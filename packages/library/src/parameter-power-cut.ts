import type {CoefficientField} from './equations.ts';
import {numeric,plus,times,type Rational} from './polynomial.ts';
import {add,compare,difference,divide,encode,midpoint,negate,one,zero,type Interval,type Poly} from './roots.ts';

type Term={powers:readonly number[];coefficient:string};
type Point={x:Rational;y:Rational;l:Rational;key:string};
type Budget={
  check:()=>void;charge:(work:number)=>void;bounded:(v:Rational)=>Rational;
  storage:(bytes:number)=>void;visit:()=>void;
};

// This chart is valid only for [u:v:1:A*(u+Bv+C)^d] on [-1,1]²
// or a subrectangle of it. In particular there is no common base point.
// Certify the complete identity in the original coefficient field, not
// in the rounded interval model, before making any geometric cuts.
export function powerCut(rows:readonly (readonly Term[])[],field:CoefficientField,root:Interval,d:number,
  u:Rational[],v:Rational[],budget:Budget){
  if(d<4||d>8||d%2||rows.slice(0,3).some((row,i)=>row.length!==1||row[0].coefficient!=='1'||
    row[0].powers.join()!==['1,0','0,1','0,0'][i]))return;
  if([u,v].some(axis=>compare(axis[0],negate(one))<0n||compare(axis.at(-1)!,one)>0n))return;
  const {bounded,charge,check}=budget;
  const original=new Map(rows[3].map(t=>[t.powers.join(),field.read(t.coefficient)]));
  const at=(i:number,j:number)=>original.get(i+','+j)??[];
  const leading=at(d,0);
  if(leading.length!==1||!leading[0][0]||at(d-1,1).length!==1)return;
  const product=(a:Poly,b:Poly)=>{
    charge(a.length*b.length);
    return field.mul(a,b).map(bounded);
  };
  const factor=bounded(divide([1n,BigInt(d)],leading[0]));
  const slope=bounded(times(at(d-1,1)[0],factor));
  const offset=product(at(d-1,0),[factor]);
  if(!slope[0]||offset.length!==2)return;
  let current=new Map<string,Poly>([['0,0',leading]]);
  for(let k=0;k<d;k++){
    check();
    const next=new Map<string,Poly>();
    function append(i:number,j:number,p:Poly){
      const key=i+','+j;
      next.set(key,add(next.get(key)??[],p).map(bounded));
    }
    for(const [key,p] of current){
      const [i,j]=key.split(',').map(Number);
      append(i+1,j,p);
      append(i,j+1,product(p,[slope]));
      append(i,j,product(p,offset));
    }
    current=next;
  }
  for(let i=0;i<=d;i++)for(let j=0;j<=d-i;j++){
    const delta=add(at(i,j),(current.get(i+','+j)??[]).map(negate)).map(bounded);
    if(!field.zero(delta))return;
  }

  // |u|,|v| <= 1, so the third coordinate alone attains the maximum.
  // Enclose the display threshold by rational bisection. The extra
  // half-width in C makes the cut safe throughout its isolating interval.
  const absolute=leading[0][0]<0n?negate(leading[0]):leading[0];
  const within=(q:Rational)=>{
    charge(d);
    const p=bounded([q[0]**BigInt(d),q[1]**BigInt(d)]);
    return compare(bounded(times(absolute,p)),[1n,100000000n])>=0n;
  };
  let low=zero,high=one;
  if(!within(high))return;
  for(let i=0;i<50;i++){
    const m=midpoint(low,high);
    if(within(m))high=m;else low=m;
  }
  const center=bounded(plus(offset[0],times(offset[1],midpoint(...root))));
  const error=bounded(times(offset[1],difference(root[1],root[0])));
  const uncertainty=error[0]<0n?negate(error):error;
  if(compare(uncertainty,[1n,1000000000000000n])>0n)return;
  const cut=bounded(plus(high,uncertainty));
  const n=u.length-1;
  // A line meets at most 2(n+1) lattice edges. Account for both sides
  // in addition to the original vertices and the two index triangles.
  budget.storage(((n+1)**2+4*(n+1))*640+n*n*48);
  const points:Point[]=[];
  for(const x of u){
    check();
    for(const y of v){
      charge(1);
      const l=bounded(plus(plus(x,times(slope,y)),center));
      // An ambiguous corner cannot certify which closed cells meet L=0.
      if(compare(l,uncertainty)<=0n&&compare(l,negate(uncertainty))>=0n)return;
      points.push({x,y,l,key:String(points.length)});
    }
  }
  const vertices:number[]=[],indices:number[]=[],ids=new Map<string,number>();
  const number=(x:Rational)=>numeric(encode(x));
  function index(p:Point){
    const old=ids.get(p.key);
    if(old!==undefined)return old;
    charge(d);
    const w=number(leading[0])*number(p.l)**d;
    const values=[number(p.x)/w,number(p.y)/w,1/w];
    if(!Number.isFinite(w)||!values.every(x=>Math.abs(x)<=1e8))throw new Error('极线裁剪超出显示范围');
    const id=vertices.length/3;
    vertices.push(...values);ids.set(p.key,id);
    return id;
  }
  function clip(cell:Point[],positive:boolean){
    const bound=positive?cut:negate(cut);
    const inside=(p:Point)=>positive?compare(p.l,bound)>=0n:compare(p.l,bound)<=0n;
    const polygon:number[]=[];
    for(let k=0;k<4;k++){
      const a=cell[k],b=cell[(k+1)%4];
      if(inside(a))polygon.push(index(a));
      if(inside(a)===inside(b)||!compare(a.l,bound)||!compare(b.l,bound))continue;
      charge(3);
      const t=bounded(divide(difference(bound,a.l),difference(b.l,a.l)));
      const mix=(x:Rational,y:Rational)=>bounded(plus(x,times(t,difference(y,x))));
      const key=(positive?'+':'-')+[a.key,b.key].sort().join(',');
      polygon.push(index({x:mix(a.x,b.x),y:mix(a.y,b.y),l:bound,key}));
    }
    for(let i=2;i<polygon.length;i++)indices.push(polygon[0],polygon[i-1],polygon[i]);
  }
  let poleCells=0,displayClippedCells=0,omittedParameterCells=0;
  for(let i=0;i<n;i++)for(let j=0;j<n;j++){
    budget.visit();
    const a=i*(n+1)+j,b=a+n+1,cell=[points[a],points[b],points[b+1],points[a+1]];
    const pole=cell.some(p=>p.l[0]<0n)&&cell.some(p=>p.l[0]>0n);
    if(pole)poleCells++;
    if(pole||cell.some(p=>compare(p.l,cut)<0n&&compare(p.l,negate(cut))>0n))displayClippedCells++;
    const start=indices.length;
    clip(cell,true);clip(cell,false);
    if(indices.length===start)omittedParameterCells++;
  }
  return {poleCells,displayClippedCells,omittedParameterCells,mesh:{vertices,indices,normals:[]}};
}
