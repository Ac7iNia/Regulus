import type {Vector4} from 'three/webgpu';
import type {DisplayClip,DisplayMap,DisplayRegion} from '@projective3d/contracts';
import type {CoverageBox} from './publicationContours.ts';
import {integers,primitive} from './publicationPlanes.ts';
import {accumulate,constant,eventSupport,product,quarticFactors,sum,times,type Form as Poly} from './publicationQuarticFactors.ts';

type Terms=NonNullable<DisplayMap['polynomial']>;
type Bundle=(x:number,y:number)=>readonly [Vector4,Vector4];
type Test=(...box:CoverageBox)=>boolean;
export type AreaSample=(x:number,y:number)=>[number,number]|undefined;

// Bivariate polynomials on the normalized page. Power i+16*j represents
// u^i v^j. The quartic discriminant has degree at most 12. Work with the
// display doubles as dyadic integers during elimination: evaluating an
// almost cancelling resultant by subtracting sampled values loses folds.
function restriction(terms:readonly {powers:readonly number[];c:bigint}[],base:Poly[],direction:Poly[],order=3){
  const q=Array.from({length:order+1},()=>constant(0n));
  for(const t of terms){
    let row=[constant(t.c)];
    const degree=t.powers[0]+t.powers[1]+t.powers[2];
    for(let axis=0;axis<4;axis++){
      const power=axis===3?order-degree:t.powers[axis];
      for(let k=0;k<power;k++){
        const next=row.map(p=>times(p,base[axis]));
        next.push(constant(0n));
        if(axis!==3)row.forEach((p,j)=>{next[j+1]=sum(next[j+1],times(p,direction[axis]));});
        row=next;
      }
    }
    row.forEach((p,j)=>{q[j]=sum(q[j],p);});
  }
  while(q.length>1&&!q.at(-1)!.size)q.pop();
  return q;
}
function discriminant(q:Poly[]){
  if(q.length===5){
    // Binary quartic invariants. The nonzero factor 27 is immaterial.
    const [e,d,c,b,a]=q;
    const i=sum(product(12n,a,e),product(-3n,b,d),times(c,c));
    const j=sum(product(72n,a,c,e),product(9n,b,c,d),product(-27n,a,d,d),
      product(-27n,b,b,e),product(-2n,c,c,c));
    return sum(product(4n,i,i,i),product(-1n,j,j));
  }
  const [d,c,b,a]=q;
  if(a)return sum(product(18n,a,b,c,d),product(-4n,b,b,b,d),product(1n,b,b,c,c),
    product(-4n,a,c,c,c),product(-27n,a,a,d,d));
  if(b)return sum(times(c,c),product(-4n,b,d));
  return c??d;
}

// The image of a coordinate axis is L=O_i D_j-O_j D_i. Either O or
// D is constant on the page. A singular generator can put L^2 (or a
// higher power) in the discriminant, forcing zero slope on the whole
// line. Reduce it only after exact division in the snapshot integers.
// Keep one copy for contour discovery. This never changes the ray hits.
function axisSupport(p:Poly,base:Poly[],direction:Poly[],onLine:(line:Poly,rest:Poly,i:number,j:number)=>void){
  if(!p.size)return p;
  for(let i=0;i<3;i++){
    const j=(i+1)%3;
    const form=sum(times(base[i],direction[j]),product(-1n,base[j],direction[i]));
    if([...form.keys()].some(k=>k!==0&&k!==1&&k!==16))continue;
    const axis=form.has(16)?16:form.has(1)?1:0;
    if(!axis)continue;
    const values=primitive([...form.values()]);
    const line=new Map([...form.keys()].map((k,i)=>[k,values[i]]));
    const lead=line.get(axis)!;
    function divide(input:Poly){
      const rest=new Map(input),result:Poly=new Map();
      while(rest.size){
        const key=Math.max(...rest.keys()),c=rest.get(key)!;
        if((axis===16?key<16:key%16===0)||c%lead)return;
        result.set(key-axis,c/lead);
        for(const [k,v] of line)accumulate(rest,key-axis+k,-v*(c/lead));
      }
      return result;
    }
    let q=divide(p),copies=1;
    while(q){
      const next=divide(q);
      if(!next)break;
      p=q;q=next;copies++;
    }
    if(q&&copies===2)onLine(line,q,i,j);
  }
  return p;
}

// A double generator has no painted area of its own. Directly on its
// projection two roots coalesce; treating that single ray's hit count
// as a region gives a false sliver. Use an interior ray on the SAME
// side only when every other fold and clip is excluded over the whole
// segment. Never use this substitution for a stroke or a depth query.
function areaSample(line:Poly,curves:Poly[],domains:(CoverageBox|undefined)[],width:number,height:number,
    tolerance:number):AreaSample{
  const normalizedLine=normalized(line);
  const coeff=(i:number,j:number)=>normalizedLine.find(p=>p.i===i&&p.j===j)?.c??0;
  const a=coeff(1,0),b=coeff(0,1),c=coeff(0,0),gx=2*a/width,gy=2*b/height;
  const norm=Math.hypot(gx,gy),delta=tolerance/4;
  const other=discovery(curves,width,height,0,domains,false);
  return (x,y)=>{
    const d=(a*(2*x/width-1)+b*(2*y/height-1)+c)/norm;
    if(!(Math.abs(d)<delta))return;
    let v=(d<0?-delta:delta)/norm;
    for(let i=0;i<12;i++,v/=2){
      // At a crop rim clamp the tangential roundoff as well as the
      // normal offset. A clamped segment must still enter this side.
      const u=Math.max(0,Math.min(width,x+gx*v)),w=Math.max(0,Math.min(height,y+gy*v));
      if(!(v*(gx*(u-x)+gy*(w-y))>0))return;
      if(!other(Math.min(x,u),Math.min(y,w),Math.max(x,u),Math.max(y,w)))return [u,w];
    }
  };
}

// Let s,t be the two (possibly complex) roots of the sphere along a ray.
// Project its intersection with P using a^n P(s) P(t), n=deg(P). Pair
// off-diagonal terms with s*t=c/a and L[k]=a^k (s^k+t^k), so tangencies
// and a clip cutting a single regular sheet require no root division.
function sphereCut(p:Poly[],[c,b,a]:Poly[]){
  const n=p.length-1;
  const l=[constant(2n),product(-1n,b)];
  for(let k=2;k<=n;k++)l.push(sum(product(-1n,b,l[k-1]),product(-1n,a,c,l[k-2])));
  const parts:Poly[]=[];
  for(let i=0;i<=n;i++)for(let j=i;j<=n;j++){
    parts.push(product(1n,p[i],p[j],i===j?constant(1n):l[j-i],
      ...Array<Poly>(i).fill(c),...Array<Poly>(n-j).fill(a)));
  }
  return sum(...parts);
}

// A root of each factor can meet at the same depth even where both
// silhouettes are regular. Eliminate the depth between the two rows.
// If the quadratic leading forms are proportional, subtract them first:
// this avoids an extraneous repeated curve coming from a root at infinity.
function meeting(p:Poly[],q:Poly[]):Poly{
  if(p.length<q.length)return meeting(q,p);
  const [c,b,a]=p,[f,e,d]=q;
  if(!e)return f;
  if(!a)return sum(times(b,f),product(-1n,c,e));
  if(!d)return sum(product(1n,a,f,f),product(-1n,b,e,f),product(1n,c,e,e));
  const k=Math.max(...a.keys()),u=a.get(k)!,v=d.get(k);
  if(v&&!sum(product(u,d),product(-v,a)).size){
    const linear=sum(product(u,e),product(-v,b)),base=sum(product(u,f),product(-v,c));
    return linear.size?meeting(p,[base,linear]):base;
  }
  const h=sum(times(a,f),product(-1n,c,d));
  const g=sum(times(a,e),product(-1n,b,d));
  const j=sum(times(b,f),product(-1n,c,e));
  return sum(times(h,h),product(-1n,g,j));
}

// If a plane is met at t=n/h, homogenize in (n,h) rather than dividing.
// For a cut through the eye or parallel to every orthographic ray, the
// only possible crossing projects to the line h=0 or n=0 itself.
function cut(q:Poly[],n:Poly,denominator:Poly){
  if(!n.size)return denominator;
  if(!denominator.size)return n;
  return sum(...q.map((p,i)=>product(1n,p,...Array<Poly>(i).fill(n),...Array<Poly>(q.length-1-i).fill(denominator))));
}

// Normalize all coefficients by the same power of two. Discarded low
// integer bits are below the rounding allowance for the largest term.
function normalized(p:Poly){
  let bits=0;
  for(const x of p.values())bits=Math.max(bits,(x<0n?-x:x).toString(2).length);
  const shift=BigInt(Math.max(0,bits-900)),scale=2**-Math.min(900,bits);
  return [...p].map(([k,c])=>({i:k%16,j:Math.floor(k/16),c:Number(c>>shift)*scale}));
}

// A sphere restricts the whole drawing, including depth-order events.
// Its projected discriminant is quadratic on the page. Use a Taylor
// upper bound for the entire rectangle, even when all corners miss.
function footprint(ball:Poly[],width:number,height:number):Test{
  const f=normalized(discriminant(ball));
  const coeff=(i:number,j:number)=>f.find(p=>p.i===i&&p.j===j)?.c??0;
  const a=coeff(2,0),b=coeff(1,1),c=coeff(0,2),d=coeff(1,0),e=coeff(0,1),h=coeff(0,0);
  return (l,t,r,bottom)=>{
    const x=(l+r)/width-1,y=(t+bottom)/height-1,dx=(r-l)/width,dy=(bottom-t)/height;
    const center=h+x*(a*x+b*y+d)+y*(c*y+e);
    const variation=Math.abs(2*a*x+b*y+d)*dx+Math.abs(b*x+2*c*y+e)*dy+
      Math.abs(a)*dx*dx+Math.abs(b)*dx*dy+Math.abs(c)*dy*dy;
    return center+variation>=-512*Number.EPSILON;
  };
}

function misses(plane:Vector4,sphere:DisplayClip){
  const [a,b,c,d,x,y,z,r,w]=integers([...plane.toArray(),...sphere.center,sphere.radius,1]);
  const offset=a*x+b*y+c*z+d*w;
  return offset*offset>r*r*(a*a+b*b+c*c);
}

// Near a singular projection, far-away monomials can cancel through
// several derivative orders. Translate in dyadic arithmetic once per
// 1/32-page tile, retaining the local scale before rounding to doubles.
const tileBits=5,divisions=2**tileBits;
function local(p:Poly,a:number,b:number){
  let result:Poly=new Map();
  for(const [k,c] of p)result.set(k,c<<BigInt(tileBits*(12-k%16-Math.floor(k/16))));
  for(const [stride,origin] of [[1,a],[16,b]]){
    const translated:Poly=new Map();
    for(const [k,c] of result){
      const n=Math.floor(k/stride)%16;
      let weight=1n;
      for(let i=0;i<=n;i++){
        accumulate(translated,k-i*stride,c*weight);
        weight=weight*BigInt((n-i)*origin)/BigInt(i+1);
      }
    }
    result=translated;
  }
  return normalized(result);
}

function discovery(curves:Poly[],width:number,height:number,tolerance:number,domains:(CoverageBox|undefined)[],tighten:boolean):Test{
  const polynomials=curves.map(normalized);
  const pitch=Math.sqrt(256*tolerance);
  const tiles=new Map<number,typeof polynomials>();
  const x=[1],y=[1],ax=[1],ay=[1];
  // A centered Taylor enclosure includes interior extrema even if the
  // four corner signs agree. Bound each Hessian entry on the whole cell.
  return (l,t,r,b)=>{
    const dx=(r-l)/2,dy=(b-t)/2,span=2*Math.max(dx,dy);
    if(span<=tolerance)return false;
    const count=2*dx*divisions<=width&&2*dy*divisions<=height?divisions:1;
    const sx=2*count/width,sy=2*count/height;
    const cx=(l+dx)*sx,cy=(t+dy)*sy,i0=Math.floor(cx/2),j0=Math.floor(cy/2);
    const u=cx-2*i0-1,v=cy-2*j0-1,m=Math.abs(u)+dx*sx,n=Math.abs(v)+dy*sy;
    let list=polynomials;
    if(count>1){
      const key=i0+count*j0;
      list=tiles.get(key)??[];
      tiles.set(key,list);
    }
    for(let i=1;i<=12;i++){
      x[i]=x[i-1]*u;y[i]=y[i-1]*v;
      ax[i]=ax[i-1]*m;ay[i]=ay[i-1]*n;
    }
    let nx=0,ny=0;
    for(let k=0;k<curves.length;k++){
      const window=domains[k];
      if(window&&(r<window[0]||b<window[1]||l>window[2]||t>window[3]))continue;
      const terms=list[k]??=local(curves[k],2*i0+1-count,2*j0+1-count);
      let f=0,gx=0,gy=0,hxx=0,hyy=0,hxy=0;
      for(const {i,j,c} of terms){
        const a=Math.abs(c);
        f+=c*x[i]*y[j];
        if(i)gx+=i*c*x[i-1]*y[j];
        if(j)gy+=j*c*x[i]*y[j-1];
        if(i>=2)hxx+=i*(i-1)*a*ax[i-2]*ay[j];
        if(j>=2)hyy+=j*(j-1)*a*ax[i]*ay[j-2];
        if(i&&j)hxy+=i*j*a*ax[i-1]*ay[j-1];
      }
      gx*=sx;gy*=sy;hxx*=sx*sx;hyy*=sy*sy;hxy*=sx*sy;
      const guard=512*Number.EPSILON*terms.length;
      const variation=Math.abs(gx)*dx+Math.abs(gy)*dy+(hxx*dx*dx+hyy*dy*dy)/2+hxy*dx*dy;
      if(Math.abs(f)>variation+guard)continue;
      if(span>pitch)return true;
      const length=Math.hypot(gx,gy);
      let curvature=Math.max(hxx,hyy)+hxy;
      // Near a fold the expanded Hessian entries can cancel. Bound them
      // again as the signed central values plus their absolute variations.
      if(curvature*span*span>tolerance*length){
        let xx=0,yy=0,xy=0,ex=0,ey=0,ez=0;
        for(const {i,j,c} of terms){
          if(i>=2){
            const a=i*(i-1)*c,t=x[i-2]*y[j];
            xx+=a*t;ex+=Math.abs(a)*(ax[i-2]*ay[j]-Math.abs(t));
          }
          if(j>=2){
            const a=j*(j-1)*c,t=x[i]*y[j-2];
            yy+=a*t;ey+=Math.abs(a)*(ax[i]*ay[j-2]-Math.abs(t));
          }
          if(i&&j){
            const a=i*j*c,t=x[i-1]*y[j-1];
            xy+=a*t;ez+=Math.abs(a)*(ax[i-1]*ay[j-1]-Math.abs(t));
          }
        }
        // Recheck the Taylor enclosure with these tighter bounds. After
        // multiplying by sign(f), only negative diagonal curvature can
        // bring the value closer to zero. The mixed term can have either
        // sign. Keep the same roundoff guards, including at flat contacts.
        const mixed=(Math.abs(xy)+ez+32*guard)*sx*sy;
        if(tighten){
          const sign=Math.sign(f);
          const downX=Math.max(0,ex+32*guard-sign*xx)*sx*sx;
          const downY=Math.max(0,ey+32*guard-sign*yy)*sy*sy;
          if(Math.abs(f)>Math.abs(gx)*dx+Math.abs(gy)*dy+(downX*dx*dx+downY*dy*dy)/2+mixed*dx*dy+guard)continue;
        }
        curvature=Math.max((Math.abs(xx)+ex+32*guard)*sx*sx,(Math.abs(yy)+ey+32*guard)*sy*sy)+mixed;
      }
      const slope=length-curvature*Math.hypot(dx,dy)-guard*Math.max(sx,sy);
      if(!(slope>0)||curvature*span*span+2*guard>2*tolerance*slope)return true;
      // Two individually straight events can form a sharp corner where
      // a sheet switches clipping planes. Bound the transverse excursion
      // of their tangents instead of fitting a chord across that corner.
      if(span*Math.abs(nx*gy-ny*gx)>tolerance*length)return true;
      if(!nx&&!ny){nx=gx/length;ny=gy/length;}
    }
    return false;
  };
}

export function polynomialBounds(terms:Terms,levels:readonly number[],center:readonly number[],bundle:Bundle,
  planes:readonly Vector4[],near:number,far:number,width:number,height:number,tolerance:number,
  windows:(CoverageBox|undefined)[],layered:boolean,spheres:readonly Extract<DisplayRegion,DisplayClip>[],tighten=true,
  register?:(sample:AreaSample)=>void):Test|undefined{
  if(terms.length>64||levels.length>4||planes.length>32||levels.length*(planes.length+3)>48||
    terms.some(t=>!Number.isFinite(t.c)||t.powers.length<3||t.powers.slice(0,3).some(p=>!Number.isInteger(p)||p<0)||
      t.powers[0]+t.powers[1]+t.powers[2]>4))return;
  const quartic=terms.some(t=>t.powers[0]+t.powers[1]+t.powers[2]===4);
  const values=[[0,0],[1,0],[0,1]].flatMap(([u,v])=>bundle(u,v).flatMap(x=>x.toArray()));
  const coords=[...values,...center,1,...spheres.flatMap(s=>[...s.center,s.radius])];
  if(![...coords,...levels,near,far].every(Number.isFinite))return;
  const basis=integers(coords);
  function linear(i:number){
    const p=constant(basis[i]);
    accumulate(p,1,basis[i+8]-basis[i]);
    accumulate(p,16,basis[i+16]-basis[i]);
    return p;
  }
  const world=[0,1,2,3].map(linear),direction=[4,5,6,7].map(linear);
  const base=world.map((p,i)=>i===3?p:sum(p,constant(-basis[24+i])));
  const balls=spheres.map((_,k)=>{
    const v=world.slice(0,3).map((p,i)=>sum(p,constant(-basis[28+4*k+i])));
    return [sum(...v.map(p=>times(p,p)),constant(-(basis[31+4*k]**2n))),
      sum(...v.map((p,i)=>product(2n,p,direction[i]))),
      sum(...direction.slice(0,3).map(p=>times(p,p)))];
  });
  // An exterior mask adds its intersection curve, but cannot exclude
  // events beyond the sphere's footprint or on a plane missing the ball.
  const interiors=spheres.filter(s=>!s.outside);
  const curves:Poly[]=[],domains:(CoverageBox|undefined)[]=[];
  const axes:{line:Poly;rest:Poly}[]=[];
  function events(q:Poly[]){
    const disc=discriminant(q);
    curves.push(q.length===4?axisSupport(disc,base,direction,(line,rest,i,j)=>{
      if(register&&!quartic&&!layered&&levels.length===1&&levels[0]===0&&
        terms.every(t=>!t.c||t.powers[i]+t.powers[j]>=2))axes.push({line,rest});
    }):disc);
    domains.push(undefined,undefined,undefined);
    for(const depth of [near,far]){
      const [a,b]=integers([depth,1]);
      curves.push(a?cut(q,constant(a),constant(b)):q[0]);
    }
    for(const ball of balls){
      curves.push(sphereCut(q,ball));
      domains.push(undefined);
    }
    for(const [i,plane] of planes.entries()){
      if(interiors.some(s=>misses(plane,s)))continue;
      const v=integers(plane.toArray());
      const n=sum(...world.map((p,i)=>product(-v[i],p)));
      const h=sum(...direction.map((p,i)=>product(v[i],p)));
      curves.push(cut(q,n,h));
      domains.push(windows[i]);
    }
  }
  for(const level of levels){
    const pair=quartic&&quarticFactors(terms,level);
    if(pair){
      const rows=pair.map(f=>restriction(f,base,direction));
      for(const row of rows)events(row);
      if(rows.length===2){
        curves.push(meeting(rows[0],rows[1]));
        domains.push(undefined);
      }
    }else{
      const coefficients=integers([...terms.map(t=>t.c),level]);
      const source=terms.map(({powers},i)=>({powers,c:coefficients[i]}));
      source.push({powers:[0,0,0],c:-coefficients[terms.length]});
      const row=restriction(source,base,direction,quartic?4:3);
      // Preserve the slab diagnostic for a degree drop across the entire
      // bundle or a layered level set without a verified factorization.
      if(quartic&&(layered||row.length!==5))return;
      events(row);
    }
    if(curves.length>48)return;
  }
  if(curves.some(p=>!p.size))return;
  if(register&&axes.length===1)register(areaSample(axes[0].line,[axes[0].rest,...curves.slice(1)],domains,width,height,tolerance));
  const test=discovery(quartic?curves.map(eventSupport):curves,width,height,tolerance,domains,tighten);
  if(!interiors.length)return test;
  const possible=balls.flatMap((ball,k)=>spheres[k].outside?[]:[footprint(ball,width,height)]);
  return (...box)=>possible.every(check=>check(...box))&&test(...box);
}
