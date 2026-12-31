import {surfaceEdgeRoots} from './surface-edge-roots.ts';
import {shiftPencil} from './surface-height-bands.ts';
import {Ring} from './ideal.ts';
import {polynomialSquareRoot} from './rational-form.ts';
import type {Equation,SurfaceFocus} from '@projective3d/contracts';
import {add,coefficient,literal,multiply,numeric,plus,times,type Polynomial,type Rational} from './polynomial.ts';
import {decompose,divide,encode,midpoint,zero} from './roots.ts';
import {screenTiles,sheetWidth,type ScreenTiles,type SheetStats} from './screen-sheet-tiles.ts';

type Term={i:number;j:number;c:number};
type Jet=[number,number,number];
type Sheet={orientation:number;at:(x:number,y:number)=>Jet};

function terms(p:Polynomial){
  const result:Term[]=[];
  for(const {powers:[i,j],value} of p.values())if(value[0]){
    const c=numeric(encode(value));
    if(!c)throw new Error('曲面系数下溢');
    result.push({i,j,c});
  }
  return result;
}
function jet(poly:Term[],x:number,y:number):Jet{
  let f=0,u=0,v=0;
  for(const {i,j,c} of poly){
    const a=x**i,b=y**j;
    f+=c*a*b;
    if(i)u+=c*i*x**(i-1)*b;
    if(j)v+=c*j*a*y**(j-1);
  }
  return [f,u,v];
}

// Conservative display-only interval test. Prove the same sign over
// the full projection, including between samples, or decline the chart.
function positive(poly:Term[],r:number){
  if(!poly.some(t=>!t.i&&!t.j&&t.c>0))return false;
  function box(x:number,X:number,y:number,Y:number,depth:number):boolean{
    let lo=0,size=0;
    for(const {i,j,c} of poly){
      const a=x**i,b=X**i,d=y**j,e=Y**j;
      const u=c*a*d,v=c*a*e,w=c*b*d,t=c*b*e;
      lo+=Math.min(u,v,w,t);
      size+=Math.max(Math.abs(u),Math.abs(v),Math.abs(w),Math.abs(t));
    }
    if(lo>4096*Number.EPSILON*size)return true;
    if(!depth)return false;
    const s=(x+X)/2,t=(y+Y)/2;
    return box(x,s,y,t,depth-1)&&box(s,X,y,t,depth-1)&&box(x,s,t,Y,depth-1)&&box(s,X,t,Y,depth-1);
  }
  // Each power is monotone on a half-axis.
  return box(-r,0,-r,0,4)&&box(0,r,-r,0,4)&&box(-r,0,0,r,4)&&box(0,r,0,r,4);
}

function scale(p:Polynomial,q:Rational){
  const out:Polynomial=new Map();
  for(const [key,{powers,value}] of p)out.set(key,{powers,value:times(value,q)});
  return out;
}

function quadratic([c,b,a]:Polynomial[],r:number,degree:number):Sheet[]|undefined{
  if(b.size*b.size+a.size*c.size>1024)return;
  // Set A=2a, B=-b, D=b²-4ac over Q first: the true gap can be
  // smaller than the rounding error in either floating point product.
  const A=terms(scale(a,[2n,1n])),B=terms(scale(b,[-1n,1n])),C=terms(c);
  if(!positive(A,r))return;
  const D=terms(add(multiply(b,b,2*degree),multiply(scale(a,[-4n,1n]),c,2*degree)));
  if(!positive(D,r))return;
  return [-1,1].map(s=>({
    orientation:s,
    at(x,y){
      const [a,ax,ay]=jet(A,x,y),[b,bx,by]=jet(B,x,y),[d,dx,dy]=jet(D,x,y);
      const h=s*Math.sqrt(d);
      if(!(Math.abs(h)>64*Number.EPSILON*Math.abs(b)&&a>0))throw new Error('无法分离相邻曲面');
      // Rationalize the smaller root only when direct subtraction loses
      // precision. Use the same expression for both directional derivatives.
      if(Math.abs(b+h)*16<Math.abs(b-h)){
        const [c,cx,cy]=jet(C,x,y),z=2*c/(b-h);
        return [z,(2*cx-z*(bx-dx/(2*h)))/(b-h),(2*cy-z*(by-dy/(2*h)))/(b-h)];
      }
      const z=(b+h)/a;
      return [z,(bx+dx/(2*h)-z*ax)/a,(by+dy/(2*h)-z*ay)/a];
    }
  }));
}

function derivative(p:Polynomial,axis:number){
  const result:Polynomial=new Map();
  for(const {powers,value} of p.values())if(powers[axis]){
    const q=powers.slice(),n=q[axis]--;
    result.set(q.join(),{powers:q,value:times(value,[BigInt(n),1n])});
  }
  return result;
}

// Verify F(x,y,z)=U(z+P(x,y)) by checking both exact chain rules
// coefficient by coefficient. The z^(m-1) row fixes P up to a constant.
// Isolate U's real roots once, not independently at every lattice point.
function translated(rows:Polynomial[],degree:number):Sheet[]|undefined{
  const m=rows.length-1;
  if(rows[m].size!==1||!rows[m].has('0,0')||2*m>degree)return;
  const shift=scale(rows[m-1],[1n,BigInt(m)]);
  shift.delete('0,0');
  if(!shift.size||[...shift.values()].some(({powers:[i,j]})=>(i+j)*m>degree))return;
  for(const axis of [0,1]){
    const d=derivative(shift,axis);
    for(let i=m-2;i>=0;i--){
      const diff=add(derivative(rows[i],axis),multiply(scale(rows[i+1],[-BigInt(i+1),1n]),d,degree));
      for(const t of diff.values())if(t.value[0])return;
    }
  }
  const roots=decompose(rows.map(p=>p.get('0,0')?.value??zero)).roots;
  if(roots.length<2||roots.some(t=>t.multiplicity!==1))return;
  const levels=roots.map(({interval:[a,b]})=>numeric(encode(midpoint(a,b))));
  const gap=Math.min(...levels.slice(1).map((v,i)=>v-levels[i]));
  const p=terms(shift);
  return levels.map((level,i)=>({
    orientation:(levels.length-1-i)%2?-1:1,
    at(x,y){
      const [h,u,v]=jet(p,x,y);
      if(!(gap>64*Number.EPSILON*Math.max(Math.abs(h),Math.abs(level))))throw new Error('无法分离相邻曲面');
      return [level-h,-u,-v];
    }
  }));
}

function chart(e:Equation,k:number,r:number){
  const m=Math.max(...e.terms.map(t=>t.powers[k]));
  if(m<2||m>12||m>2&&2*m>e.degree)return;
  const u=(k+1)%3,v=(k+2)%3;
  const top=e.terms.find(t=>t.powers[k]===m&&!t.powers[u]&&!t.powers[v]);
  if(!top)return;
  const lead=coefficient(top.coefficient);
  const rows=Array.from({length:m+1},():Polynomial=>new Map());
  for(const t of e.terms){
    const powers=[t.powers[u],t.powers[v]];
    rows[t.powers[k]].set(powers.join(),{powers,value:divide(coefficient(t.coefficient),lead)});
  }
  const sheets=m===2?quadratic(rows,r,e.degree):translated(rows,e.degree);
  if(lead[0]<0n&&sheets)for(const s of sheets)s.orientation*=-1;
  return sheets;
}

// A graph height at an exact clipping corner may round one ulp inward.
// Only a rational zero can turn a near-boundary sample into a corner.
function onBoundary(e:Equation,p:number[]){
  if(p.some(x=>String(x).includes('e')))return false;
  const q=p.map(x=>literal(String(x)));
  const powers=q.map(([a,b])=>Array.from({length:e.degree+1},(_,i):Rational=>[a**BigInt(i),b**BigInt(i)]));
  let value=zero;
  for(const t of e.terms){
    let c=coefficient(t.coefficient);
    for(let i=0;i<3;i++)c=times(c,powers[i][t.powers[i]]);
    value=plus(value,c);
  }
  return !value[0];
}

function mesh(e:Equation,sheets:Sheet[],axis:number,r:number,n:number,focus?:SurfaceFocus,screen?:ScreenTiles){
  const vertices:number[]=[],indices:number[]=[],normals:number[]=[];
  const u=(axis+1)%3,v=(axis+2)%3;
  // Keep the construction region dense when the display radius expands.
  const limit=Math.floor((Math.sqrt(150000/sheets.length)-1)/2);
  const core=Math.min(4,r);
  const extra=r>core?Math.min(n,Math.ceil(Math.log(r/core)/Math.log(1+2/n))):0;
  const side=Math.min(Math.ceil(1.5*n),Math.max(Math.floor(limit*.6),limit-extra));
  const outer=Math.min(extra,limit-side),m=2*(side+outer)+1;
  const xy=Array.from({length:m},(_,i)=>{
    const a=Math.abs(i-side-outer);
    const x=a<=side?core*a/side:a===side+outer?r:core*(r/core)**((a-side)/outer);
    return i<side+outer?-x:x;
  });
  const heights=new Float64Array(m*m),ids=new Int32Array(m*m);
  // Both sheets must use identical projected lines. Uniform spacing in
  // asinh gives an almost uniform central interval and geometric tails.
  function grid(d:number){
    if(!focus||!(focus.unitsPerPixel>0&&Number.isFinite(focus.unitsPerPixel)))return xy;
    const center=focus.center[d];
    if(!(Math.abs(center)<=r))return xy;
    const width=sheetWidth(r,focus.unitsPerPixel);
    if(focus.additional?.length){
      // The strictest spacing is the lower envelope of
      // sqrt(w²+(x-c)²). After squaring, the x² term is common. Sweep
      // the remaining lines in slope order and integrate each winning
      // density by asinh, then invert at m equally spaced quantiles.
      const views=[focus,...focus.additional].filter(view=>view.unitsPerPixel>0&&
        Number.isFinite(view.unitsPerPixel)&&Math.abs(view.center[d])<=r)
        .map(view=>({c:view.center[d],w:sheetWidth(r,view.unitsPerPixel)}))
        .sort((a,b)=>a.c-b.c||a.w-b.w);
      const hull:{start:number;c:number;w:number}[]=[];
      for(const {c,w} of views){
        if(hull.at(-1)?.c===c)continue;
        let start=-r;
        while(hull.length){
          const prev=hull.at(-1)!;
          const cut=(prev.c+c)/2+(w-prev.w)*(w+prev.w)/(2*(c-prev.c));
          if(cut>prev.start){start=cut;break;}
          hull.pop();
        }
        if(start<r)hull.push({start,c,w});
      }
      let length=0;
      const parts=hull.map(({c,w,start},i)=>{
        const a=Math.asinh((start-c)/w),b=Math.asinh(((hull[i+1]?.start??r)-c)/w);
        const offset=length;
        length+=b-a;
        return {a,c,w,offset};
      });
      let j=0;
      return xy.map((_,i)=>{
        if(!i||i===m-1)return i?r:-r;
        const t=length*i/(m-1);
        while(j+1<parts.length&&t>=parts[j+1].offset)j++;
        const {a,c,w,offset}=parts[j];
        return c+w*Math.sinh(a+t-offset);
      });
    }
    const a=Math.asinh((-r-center)/width),b=Math.asinh((r-center)/width);
    return xy.map((_,i)=>i===0?-r:i===m-1?r:center+width*Math.sinh(a+(b-a)*i/(m-1)));
  }
  const columns=grid(u),rows=grid(v);
  const visible=screen&&focus?screenTiles(screen,focus,r,n,axis,columns,rows,sheets.length,
    e.terms.every(t=>t.powers[u]===0)?'u':e.terms.every(t=>t.powers[v]===0)?'v':undefined):undefined;
  if(visible&&!visible.points.includes(1))return {vertices,indices,normals};
  const X=(a:number)=>columns[a%m],Y=(a:number)=>rows[Math.floor(a/m)];
  let cutBudget=16384,cornerBudget=512;
  // Touch all source layers before allocating any destination pages.
  const samplers=visible&&sheets.map(sheet=>visible.sample(sheet.at));
  for(const [layer,{at,orientation}] of sheets.entries()){
    const sample=samplers?.[layer];
    function point(x:number,y:number,z:number,du:number,dv:number){
      const i=vertices.length,norm=Math.hypot(du,dv,1);
      if(!Number.isFinite(norm))throw new Error('曲面法向量溢出');
      vertices[i+u]=x;vertices[i+v]=y;vertices[i+axis]=z;
      normals[i+u]=-orientation*du/norm;normals[i+v]=-orientation*dv/norm;normals[i+axis]=orientation/norm;
      return i/3;
    }
    for(let i=0;i<m*m;i++){
      if(visible&&!visible.points[i])continue;
      const x=X(i),y=Y(i),[h,du,dv]=sample?sample(i,x,y):at(x,y);
      if(!Number.isFinite(h))throw new Error('曲面高度溢出');
      let z=h;
      if(Math.abs(h)!==r&&Math.abs(Math.abs(h)-r)<=8*Number.EPSILON*r&&cornerBudget-- >0){
        const p=[0,0,0];
        p[u]=x;p[v]=y;p[axis]=Math.sign(h)*r;
        if(onBoundary(e,p))z=p[axis];
      }
      heights[i]=z;
      ids[i]=Math.abs(z)<=r?point(x,y,z,du,dv):-1;
    }
    // Reuse a clipped vertex on both incident triangles. Locate the
    // intersection on the actual graph, not the chord between its samples.
    const cuts=new Map<number,number>();
    function cut(a:number,b:number,z:number){
      const key=2*(Math.min(a,b)*m*m+Math.max(a,b))+Number(z>0);
      const known=cuts.get(key);
      if(known!==undefined)return known;
      if(--cutBudget<0)throw new Error('超出曲面裁剪预算');
      let lo=0,hi=1;
      const x=X(a),y=Y(a),dx=X(b)-x,dy=Y(b)-y;
      for(let i=0;i<50;i++){
        const t=(lo+hi)/2,h=at(x+dx*t,y+dy*t)[0];
        if(h===z){lo=hi=t;break;}
        if((h<z)===(heights[a]<z))lo=t;else hi=t;
      }
      const t=(lo+hi)/2,s=x+dx*t,q=y+dy*t;
      const [h,du,dv]=at(s,q);
      if(!(Math.abs(h-z)<=1e-10*r))throw new Error('裁切交点无法收敛');
      const id=point(s,q,z,du,dv);
      cuts.set(key,id);
      return id;
    }
    function triangle(a:number,b:number,c:number){
      if(orientation>0)indices.push(a,b,c);else indices.push(a,c,b);
    }
    function cell(a:number,b:number,c:number){
      if(ids[a]>=0&&ids[b]>=0&&ids[c]>=0)return triangle(ids[a],ids[b],ids[c]);
      if(Math.min(heights[a],heights[b],heights[c])>=r||Math.max(heights[a],heights[b],heights[c])<=-r)return;
      const loop:number[]=[];
      function edge(i:number,j:number){
        if(ids[i]>=0)loop.push(ids[i]);
        const x=heights[i],y=heights[j];
        if(x< -r&&y> -r)loop.push(cut(i,j,-r));
        if(x<r&&y>r||x>r&&y<r)loop.push(cut(i,j,r));
        if(x> -r&&y< -r)loop.push(cut(i,j,-r));
      }
      edge(a,b);edge(b,c);edge(c,a);
      for(let i=1;i+1<loop.length;i++)triangle(loop[0],loop[i],loop[i+1]);
    }
    for(let i=0;i<m-1;i++)for(let j=0;j<m-1;j++){
      const a=i*m+j;
      if(visible&&!visible.cells[a])continue;
      cell(a,a+1,a+m+1);cell(a,a+m+1,a+m);
    }
  }
  if(indices.length)return {vertices,indices,normals};
}

// A chart belongs to the reduced world equation and the square on which
// separation was checked. A focus or a grid density belongs only to mesh().
// Retain bounded coefficient tables, never the sampled vertex arrays. Each
// worker evaluates a chart synchronously, including its local Horner scratch.
const limit=16;
type Charts=(Sheet[]|undefined|null)[];
const charts=new Map<string,Charts>();
let hits=0,misses=0,evicted=0;
export function sheetCacheStats(){
  return {hits,misses,evicted,entries:charts.size,limit,
    keyBytes:Array.from(charts.keys()).reduce((s,k)=>s+2*k.length,0)};
}
function atlas(e:Equation,radius:number,pencils:boolean):Charts{
  const key=JSON.stringify([pencils,radius,e.degree,e.terms]);
  const old=charts.get(key);
  if(old){
    hits++;
    charts.delete(key);
    charts.set(key,old);
    return old;
  }
  misses++;
  const axes:Charts=[];
  if(key.length<=32768){
    if(charts.size>=limit){
      charts.delete(charts.keys().next().value!);
      evicted++;
    }
    charts.set(key,axes);
  }
  return axes;
}

export function surfaceSheets(e:Equation,radius:number,n:number,focus?:SurfaceFocus,screen?:ScreenTiles){
  if(e.frame||e.degree<3||e.degree>64||e.terms.length>96||e.terms.some(t=>t.coefficient.length>256)||
      !(radius>0&&Number.isFinite(radius)&&Number.isInteger(n)&&n>=4&&n<=96))return;
  const axes=atlas(e,radius,false);
  for(let k=0;k<3;k++){
    try{
      if(axes[k]===undefined)axes[k]=chart(e,k,radius)??null;
      const sheets=axes[k];
      if(sheets){
        const result=mesh(e,sheets,k,radius,n,focus,screen);
        if(result)return result;
      }
    }catch{/* Unresolved sign, scale or root separation leaves the original grid path intact. */}
  }
}

// A single well-separated fibre supplies candidate separators, not a
// topology decision. Only accept if every separator keeps its strict
// sign on the *entire* projected square. With degree m and m disjoint
// sign brackets, all roots are simple and ordered on every fibre.
function pencil(e:Equation,k:number,r:number,rows:Polynomial[],sign:number):Sheet[]|undefined{
  const m=rows.length-1,ring=new Ring(['u','v']);
  const shift=ring.scale(rows[m-1],[-1n,BigInt(m)]);
  const base=terms(shift);
  if(m===2){
    // At a crossing sqrt(D) loses the sign of the underlying factor.
    // Recover a polynomial square root over Q, including its sign
    // changes, so each sheet carries its own continuous normal.
    const delta=ring.sub(ring.mul(shift,shift),rows[0]);
    const root=polynomialSquareRoot(delta,ring);
    if(!root||!root.size)return;
    const gap=terms(root);
    return [-1,1].map(s=>({orientation:s*sign,at(x,y){
      const [h,hx,hy]=jet(base,x,y),[g,gx,gy]=jet(gap,x,y);
      if(g!==0&&Math.abs(g)<=64*Number.EPSILON*Math.abs(h))throw new Error('分层间距超出显示精度');
      return [h+s*g,hx+s*gx,hy+s*gy];
    }}));
  }
  const a=[0,0,0],b=[0,0,0];
  a[k]=-1;b[k]=1;
  const axis=surfaceEdgeRoots(e,r,2,1)(a,b);
  if(axis.kind!=='roots'||axis.roots.length!==m||axis.roots.some(v=>v.multiplicity!==1))return;
  // Translate z=t+shift by exact Horner substitution. This avoids
  // subtracting powers of the common height when the layers nearly touch.
  const row=shiftPencil(ring,rows,shift);
  const data=row.map(terms);
  if(data.reduce((s,p)=>s+p.length,0)>128)return;
  const offsets=axis.roots.map(root=>(2*root.t-1)*r-jet(base,0,0)[0]);
  const cuts:number[]=[];
  for(let i=1;i<m;i++){
    const x=(offsets[i-1]+offsets[i])/2;
    if(!(offsets[i-1]<x&&x<offsets[i]))return;
    const t=literal(x.toFixed(30));
    let p=row[m];
    for(let j=m-1;j>=0;j--)p=ring.sum(row[j],ring.scale(p,t));
    if(!positive(terms((m-i)%2?ring.scale(p,[-1n,1n]):p),r))return;
    cuts.push(numeric(encode(t)));
  }
  // Evaluate the reduced polynomial once per column. The implicit
  // derivative on a branch is -F_u/F_t plus the shift derivative.
  const coeff=new Float64Array(m),du=new Float64Array(m),dv=new Float64Array(m);
  return offsets.map((_,index)=>{
    const direction=(m-index)%2?1:-1;
    return {orientation:sign*direction,at(x,y){
      const [h,hx,hy]=jet(base,x,y);
      let limit=0;
      for(let j=0;j<m;j++){
        [coeff[j],du[j],dv[j]]=jet(data[j],x,y);
        limit=Math.max(limit,Math.abs(coeff[j])**(1/(m-j)));
      }
      let lo=index?cuts[index-1]:-2*limit,hi=index<m-1?cuts[index]:2*limit;
      // A separator may lie outside the local root bound.
      if(!(lo<hi&&Number.isFinite(lo)&&Number.isFinite(hi)))throw new Error('曲面分层越界');
      let t=lo<0&&hi>0?0:(lo+hi)/2;
      for(let step=0;step<64;step++){
        let f=1,d=0;
        for(let j=m-1;j>=0;j--){d=d*t+f;f=f*t+coeff[j];}
        if(f===0)break;
        if(direction*f<0)lo=t;else hi=t;
        const trial=t-f/d;
        if(trial===t)break;
        t=trial>lo&&trial<hi&&step<16?trial:(lo+hi)/2;
        if(t===lo||t===hi)break;
      }
      let f=1,d=0,u=0,v=0,mag=1;
      for(let j=m-1;j>=0;j--){
        d=d*t+f;f=f*t+coeff[j];
        u=u*t+du[j];v=v*t+dv[j];mag=mag*Math.abs(t)+Math.abs(coeff[j]);
      }
      if(!(d*direction>0&&Math.abs(f)<=mag*1e-12&&
        cuts.every(s=>Math.abs(t-s)>64*Number.EPSILON*Math.max(Math.abs(h),Math.abs(s)))))
        throw new Error('无法核实曲面分层');
      return [h+t,hx-u/d,hy-v/d];
    }};
  });
}

export function separatedSheets(e:Equation,radius:number,n:number,focus?:SurfaceFocus,screen?:ScreenTiles){
  if(e.frame||e.degree<3||e.degree>12||e.terms.length>96||e.terms.some(t=>t.coefficient.length>128)||
    !(radius>0&&Number.isFinite(radius)&&Number.isInteger(n)&&n>=4&&n<=96))return;
  const axes=atlas(e,radius,true);
  for(let k=0;k<3;k++){
    const known=axes[k];
    if(known!==undefined){
      try{
        const result=known&&mesh(e,known,k,radius,n,focus,screen);
        if(result)return result;
      }catch{/* Retry another projection on a sampling failure. */}
      continue;
    }
    const m=Math.max(...e.terms.map(t=>t.powers[k]));
    if(m<2||m>8)continue;
    const u=(k+1)%3,v=(k+2)%3;
    // Only monic pencils up to a constant factor. Bound substitution
    // growth before constructing any bivariate coefficient tables.
    const top=e.terms.filter(t=>t.powers[k]===m);
    if(top.length!==1||top[0].powers[u]||top[0].powers[v])continue;
    if(e.terms.some(t=>t.powers[k]===m-1&&(t.powers[u]+t.powers[v])*m>e.degree))continue;
    if(m>2&&!e.terms.some(t=>t.powers[k]===m-1&&(t.powers[u]||t.powers[v]))&&
      !e.terms.some(t=>t.powers[k]===1&&!t.powers[u]&&!t.powers[v]))continue;
    try{
      const lead=coefficient(top[0].coefficient);
      const rows=Array.from({length:m+1},():Polynomial=>new Map());
      for(const t of e.terms){
        const powers=[t.powers[u],t.powers[v]];
        rows[t.powers[k]].set(powers.join(),{powers,value:divide(coefficient(t.coefficient),lead)});
      }
      const sheets=pencil(e,k,radius,rows,lead[0]<0n?-1:1);
      axes[k]=sheets??null;
      if(sheets){
        const result=mesh(e,sheets,k,radius,n,focus,screen);
        if(result)return result;
      }
    }catch{/* Inconclusive or over budget. Keep the original contour path. */}
  }
}

/** A single viewport only. Publication and the shared mathematical
 * snapshot always use the complete chart, without projected rejection. */
export function screenSurfaceSheets(e:Equation,radius:number,n:number,focus:SurfaceFocus,
  stats:SheetStats={total:0,sampled:0,reused:0,skipped:0,bytes:0}){
  const {clip}=focus;
  if(clip?.length!==16||!clip.every(Number.isFinite)||focus.additional?.length||!focus.center.every(Number.isFinite)||
     !(focus.unitsPerPixel>0&&Number.isFinite(focus.unitsPerPixel))||e.terms.some(t=>!/^[-+]?\d+(?:\/[1-9]\d*)?$/.test(t.coefficient)))return;
  const screen={clip,stats};
  const result=surfaceSheets(e,radius,n,focus,screen)??separatedSheets(e,radius,n,focus,screen);
  return result&&!result.indices.length?{...result,indices:new Uint32Array()}:result;
}
