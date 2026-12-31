import type {Equation,GeometryValue,ObjectKind} from '@projective3d/contracts';
import {coefficient,encode,equationOf,plus,times,worldEquation,type Rational} from '@projective3d/library';
import {DomainError,scalarOf} from './quantities.ts';

export const isEquation=(kind:ObjectKind)=>kind==='surface'||kind==='quadric'||kind==='sphere'||kind==='plane';
const value=(equation:Equation):GeometryValue=>({kind:'surface',points:[],equations:[equation]});

// Keep the degree of a vanishing intermediate term. At t=0 the member
// (1-t)F+tG is F, even though its second summand is the zero polynomial.
// Never re-normalize F or G independently: that would change the parameter.
export function scaleEquation(input:GeometryValue,factor:GeometryValue):GeometryValue{
  const e=equationOf(input),q=scalarOf(factor);
  if(q.dimension!==0)throw new DomainError('方程的线性组合需要无量纲系数');
  if(!q.exact||!/^[-+]?\d+(?:\/\d+)?$/.test(q.exact))throw new Error('方程的线性组合暂时需要精确有理系数');
  const k=coefficient(q.exact);
  return value({...e,terms:k[0]?e.terms.map(t=>({...t,coefficient:encode(times(k,coefficient(t.coefficient)))})):[]});
}

export function sumEquations(a:GeometryValue,b:GeometryValue,subtract:boolean):GeometryValue{
  let x=equationOf(a),y=equationOf(b);
  if(x.degree!==y.degree)throw new DomainError('只能线性组合次数相同的齐次方程');
  // Preserve a common local chart. Otherwise compare actual homogeneous
  // coefficients in world coordinates, never coordinates of rendered samples.
  if(x.frame!==y.frame&&JSON.stringify(x.frame)!==JSON.stringify(y.frame)){
    const world=(e:Equation)=>e.terms.length?worldEquation(e):{degree:e.degree,terms:[]};
    x=world(x);y=world(y);
  }
  const terms=new Map<string,{powers:readonly number[];c:Rational}>();
  for(const t of x.terms)terms.set(t.powers.join(),{powers:t.powers,c:coefficient(t.coefficient)});
  for(const t of y.terms){
    const key=t.powers.join(),prev=terms.get(key),c=coefficient(t.coefficient);
    const term:Rational=subtract?[-c[0],c[1]]:c;
    const next=prev?plus(prev.c,term):term;
    if(next[0])terms.set(key,{powers:t.powers,c:next});
    else terms.delete(key);
  }
  if(terms.size>4096)throw new Error('组合后的方程项数过多');
  return value({degree:x.degree,frame:x.frame,terms:[...terms.values()].map(t=>({powers:t.powers,coefficient:encode(t.c)}))});
}
