import type {GeometryValue,KernelPort,SampledMap,SurfaceFocus} from '@projective3d/contracts';
import {numeric,surfaceTriangle} from '@projective3d/library';
import {localGraph} from './publicationGraphBounds.ts';

// A separable graph is affine in two coordinates. Only the height contributes
// to interpolation error, so a bound on each whole strip is sufficient.
const capacity=65536,seed=60;
function strips(lo:number,hi:number,coefficients:number[],error:number){
  const knots=[lo],step=(hi-lo)/seed;
  for(let x=lo;x<hi;){
    if(knots.length*seed>capacity)return;
    const accepts=(y:number)=>{
      const r=Math.max(Math.abs(x),Math.abs(y));
      let curvature=0;
      for(let k=coefficients.length-1;k>=2;k--)curvature=curvature*r+k*(k-1)*Math.abs(coefficients[k]);
      // Barycentric variance in this interval is at most (y-x)^2/4.
      return curvature*(y-x)**2<=8*error;
    };
    const limit=x<0?Math.min(0,hi):hi;
    let end=limit-x<=step*(1+1e-12)?limit:x+step;
    if(!accepts(end)){
      let start=x;
      for(let i=0;i<20;i++){
        const mid=(start+end)/2;
        if(accepts(mid))start=mid;else end=mid;
      }
      end=start;
    }
    if(!(end>x))return;
    knots.push(end);x=end;
  }
  return knots;
}

// Bound the perspective derivative throughout the box, including packed
// vertices. Reserve 0.015 output pixels for conversion to Float32.
function heightTolerance(focus:SurfaceFocus,extent:number[],axis:number,scale:number){
  const m=focus.clip,size=focus.viewport;
  if(!m||m.length!==16||!m.every(Number.isFinite)||!size||focus.additional?.length||!size.every(x=>x>0))return;
  const span=(i:number)=>extent.reduce((s,r,k)=>s+Math.abs(m[4*k+i])*r,0)*(1+2**-23);
  const w=m[15]-span(3);
  if(!(w>0))return;
  const slope=(k:number)=>Math.hypot(...[0,1].map(i=>size[i]/(2*w)*
    (Math.abs(m[4*k+i])+Math.abs(m[4*k+3])*(Math.abs(m[12+i])+span(i))/w)));
  if(!(extent.reduce((s,r,k)=>s+slope(k)*r,0)*2**-24<.015))return;
  // Keep the existing world-space ceiling and reserve extra output error
  // for contour simplification. The full budget is 0.1 output pixels.
  const allowance=scale<8?.045:.062;
  return Math.min(.004,allowance/Math.max(slope(axis),1/focus.unitsPerPixel));
}

export function publicationGraph(value:GeometryValue,focus:SurfaceFocus,scale:number,kernel?:KernelPort):SampledMap|undefined{
  try{
    return stripsGraph(value,focus,scale)??localGraph(value,focus,kernel);
  }catch{
    // The normal preview path owns invalid domains and diagnostics.
    return;
  }
}

function stripsGraph(value:GeometryValue,focus:SurfaceFocus,scale:number){
  const chart=value.parameterMap;
  if(!chart||chart.frame||chart.homogeneous||chart.polynomials.length!==3||chart.realPlotRanges.length!==4||
    !chart.realPlotRanges.every(r=>/^-?\d+(?:\/[1-9]\d*)?$/.test(r)))return;
  const coordinate=(i:number)=>chart.polynomials.findIndex(row=>row.length===1&&row[0].coefficient==='1'&&
    row[0].powers[i]===1&&row[0].powers[1-i]===0);
  const a=coordinate(0),b=coordinate(1),h=3-a-b;
  if(a<0||b<0)return;
  const rows=[new Array<number>(13).fill(0),new Array<number>(13).fill(0)];
  let degree=0;
  for(const {coefficient,powers:[i,j]} of chart.polynomials[h]){
    if(i&&j||i+j>12||i<0||j<0||!Number.isInteger(i)||!Number.isInteger(j))return;
    rows[j?1:0][i+j]+=numeric(coefficient);
    degree=Math.max(degree,i+j);
  }
  if(degree<3)return;
  const [x,X,y,Y]=chart.realPlotRanges.map(numeric);
  if(!(x<X&&y<Y))return;
  const extent=[0,0,0];
  extent[a]=Math.max(Math.abs(x),Math.abs(X));extent[b]=Math.max(Math.abs(y),Math.abs(Y));
  for(const [k,axis] of [a,b].entries())extent[h]+=rows[k].reduce((s,c,i)=>s+Math.abs(c)*extent[axis]**i,0);
  if(!extent.every(r=>r<=1e8))return;
  const error=heightTolerance(focus,extent,h,scale);
  if(!error)return;
  const u=strips(x,X,rows[0],error/2),v=strips(y,Y,rows[1],error/2);
  if(!u||!v||(u.length-1)*(v.length-1)>capacity)return;
  function evaluate(t:number,row:number[]){
    let f=0,d=0;
    for(let i=degree;i>=0;i--){d=d*t+f;f=f*t+row[i];}
    return {f,d};
  }
  const vertices:number[]=[],normals:number[]=[],indices:number[]=[];
  const p=[0,0,0],normal=[0,0,0],sign=(a+1)%3===b?1:-1;
  for(let i=0;i<u.length;i++)for(let j=0;j<v.length;j++){
    const l=evaluate(u[i],rows[0]),r=evaluate(v[j],rows[1]);
    if(!Number.isFinite(l.f+r.f+l.d+r.d))return;
    p[a]=u[i];p[b]=v[j];p[h]=l.f+r.f;
    vertices.push(...p);
    normal[h]=sign/Math.hypot(1,l.d,r.d);
    normal[a]=-l.d*normal[h];normal[b]=-r.d*normal[h];
    normals.push(...normal);
    if(i&&j){
      const right=i*v.length+j-1,left=right-v.length;
      // The mixed derivative vanishes, hence each quad is planar.
      surfaceTriangle(indices,vertices,left,right,left+1);
      surfaceTriangle(indices,vertices,left+1,right,right+1);
    }
  }
  if(indices.length===6*(u.length-1)*(v.length-1))return {vertices,normals,indices};
}
