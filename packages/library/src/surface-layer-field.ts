import type {Equation} from '@projective3d/contracts';
import {coefficient,numeric,plus,times,type Rational} from './polynomial.ts';
import {encode,zero} from './roots.ts';
import {surfaceGradient} from './surface-gradient.ts';

type V=[number,number,number];
type Field=ReturnType<typeof surfaceGradient>;
export type LayerBand={axis:number;origin:Rational;center:number;width:number};

// On a very thin pair far from zero the expanded equation can lose even
// its sign. Translate just the fragile axis by the exact rational site.
// Each row is a univariate polynomial at fixed powers of the other axes.
export function shiftAxis(e:Equation,axis:number,origin:Rational):Equation{
  const rows=new Map<number,{powers:number[];p:Rational[]}>();
  for(const term of e.terms){
    const q=term.powers,k=q[axis];
    const id=q[(axis+1)%3]*(e.degree+1)+q[(axis+2)%3];
    let row=rows.get(id);
    if(!row){
      row={powers:q.slice(0,3),p:[]};
      rows.set(id,row);
    }
    while(row.p.length<=k)row.p.push(zero);
    row.p[k]=plus(row.p[k],coefficient(term.coefficient));
  }
  const terms=[];
  for(const {powers,p} of rows.values()){
    // Taylor shift by nested Horner steps, before any conversion to f64.
    for(let i=p.length-2;i>=0;i--){
      for(let j=i;j<p.length-1;j++)p[j]=plus(p[j],times(origin,p[j+1]));
    }
    for(let k=0;k<p.length;k++)if(p[k][0]){
      const q=powers.slice();
      q[axis]=k;
      q.push(e.degree-q[0]-q[1]-q[2]);
      terms.push({powers:q,coefficient:encode(p[k])});
    }
  }
  return {degree:e.degree,terms};
}
function shifted(e:Equation,{axis,origin}:LayerBand){
  const translated=shiftAxis(e,axis,origin);
  if(translated.terms.some(t=>!numeric(t.coefficient)))throw new Error('局部曲面系数下溢');
  return surfaceGradient(translated);
}

// Restrict the extra work to the new planes and their immediate vicinity.
// Classification, root correction and any later patch must use the same
// field, with unmodified world coordinates returned to the caller.
export function layerField(e:Equation,bands:LayerBand[],axes:number[][],world:Field){
  const charts=bands.map(band=>{
    const {axis,center,width}=band;
    const inside=(t:number)=>Math.abs(t-center)<=2*width;
    const low=axes[axis].findIndex(inside),high=axes[axis].findLastIndex(inside);
    return {axis,center,inside,low,high,field:shifted(e,band)};
  });
  const evaluate:Field['evaluate']=(x,y,z,out,raw)=>{
    for(const {axis,center,inside,field} of charts){
      if(!inside(axis===0?x:axis===1?y:z))continue;
      return field.evaluate(axis===0?x-center:x,axis===1?y-center:y,axis===2?z-center:z,out,raw);
    }
    return world.evaluate(x,y,z,out,raw);
  };
  const onEdge:Field['onEdge']=(a,b,lo,hi,normals)=>{
    for(const {axis,center,inside,field} of charts){
      if(!inside(a[axis])&&!inside(b[axis]))continue;
      let u:V=[...a],v:V=[...b];
      u[axis]-=center;v[axis]-=center;
      const start=u[axis],end=v[axis];
      // A shoulder chosen at the centre can be hundreds of local gaps
      // from the separator near the window boundary. Narrow the bracket
      // before the fixed-cost Newton corrector sees such a flat secant.
      for(let i=0;i<16&&hi>0&&(hi> -64*lo||lo< -64*hi);i++){
        const mid:V=[(u[0]+v[0])/2,(u[1]+v[1])/2,(u[2]+v[2])/2];
        const f=field.evaluate(...mid);
        if(!Number.isFinite(f))break;
        if(f<0){lo=f;u=mid;}else{hi=f;v=mid;}
      }
      const p=field.onEdge(u,v,lo,hi,normals);
      p[axis]=p[axis]===start?a[axis]:p[axis]===end?b[axis]:p[axis]+center;
      return p;
    }
    return world.onEdge(a,b,lo,hi,normals);
  };
  const [X,Y,Z]=axes;
  function correct(values:Float64Array,start:number,z:number){
    for(const {axis,low,high} of charts){
      if(axis===2&&(z<low||z>high))continue;
      for(let y=axis===1?low:0;y<=(axis===1?high:Y.length-1);y++){
        for(let x=axis===0?low:0;x<=(axis===0?high:X.length-1);x++){
          const s=evaluate(X[x],Y[y],Z[z]);
          if(!Number.isFinite(s))throw new Error('局部曲面超出显示范围');
          values[start+y*X.length+x]=s;
        }
      }
    }
  }
  return {field:{...world,evaluate,onEdge},correct};
}
