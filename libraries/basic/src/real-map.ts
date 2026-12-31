import {cellBudget,independentAxes,maxSurfaceCells,realSurfaceGrid} from './real-surface-grid.ts';
import {localParameterMesh,numericPaths} from '@projective3d/library';
import {affineWeight,sampleField,surfaceCell,surfaceTriangle} from '@projective3d/library';
import type {ConstructionResult,GeometryValue,ScalarValue,NumericMode,SurfaceFocus} from '@projective3d/contracts';
import type {Expr} from './expressions.ts';
import {numberOf} from './quantities.ts';
import {associateJet} from './dg-curve-jet.ts';

// Display only. Use an interval estimate over each whole cell to split
// branches at suspect poles and domain boundaries. Never certify incidence.
import {arcBound,surfaceBound} from './real-arc.ts';
import {binary,empty,gap,spansZero,unary,union,valid,type Range,type Sample} from './real-interval.ts';
type PreviewGap={box:Range|readonly [number,number,number,number];
  reason:'phase'|'domain'|'projection'|'accuracy'|'jacobian'|'budget'};
export {binary,unary,type Range} from './real-interval.ts';
export function compileNode(node:Expr,scalar:(e:Expr)=>ScalarValue,reference?:(e:Expr)=>Sample|undefined,phase?:{wide:boolean;span?:number}):Sample{
  if(node.op==='local')return node.axis===0?u=>u:node.axis===1?(_,v)=>v:(_u,_v,w)=>w??gap;
  if(node.op==='binary'){
    if(node.a.op==='binary'){
      const steps:{operator:string;run:Sample}[]=[];
      let item:Expr=node;
      while(item.op==='binary'){
        steps.push({operator:item.operator,run:compileNode(item.b,scalar,reference,phase)});
        item=item.a;
      }
      const first=compileNode(item,scalar,reference,phase);
      return (u,v,w)=>{
        let result=first(u,v,w);
        for(let i=steps.length-1;i>=0;i--){
          const step=steps[i];
          result=binary(step.operator,result,step.run(u,v,w));
        }
        return result;
      };
    }
    const a=compileNode(node.a,scalar,reference,phase),b=compileNode(node.b,scalar,reference,phase);
    return (u,v,w)=>binary(node.operator,a(u,v,w),b(u,v,w));
  }
  if(node.op==='unary'){
    const a=compileNode(node.a,scalar,reference,phase);
    if(phase&&(node.operator==='sin'||node.operator==='cos'))return (u,v,w)=>{
      const arg=a(u,v,w);
      const width=arg[1]-arg[0];
      if(width>Math.PI/2)phase.wide=true;
      if(phase.span!==undefined&&width>phase.span)phase.span=width;
      return unary(node.operator,arg);
    };
    return (u,v,w)=>unary(node.operator,a(u,v,w));
  }
  if(node.op==='power'){
    const a=compileNode(node.a,scalar,reference,phase),k=node.exponent;
    return (u,v,w)=>{
      const x=a(u,v,w);
      if(x===empty||k<=0&&x[0]===0&&x[1]===0)return empty;
      if(!valid(x)||k<=0&&spansZero(x))return gap;
      const [l,r]=union(x[0]**k,x[1]**k);
      return k%2===0&&spansZero(x)?[0,r]:[l,r];
    };
  }
  const dynamic=reference?.(node);
  if(dynamic)return dynamic;
  const c=numberOf(scalar(node)),constant:Range=[c,c];
  return ()=>constant;
}
// Point probes dominate the work on finely subdivided real curves.
// Compile common affine expressions once, using the same resolved leaves
// as the interval program. No probe replaces a domain or phase check.
// Fall back to the interval evaluator for long trees and other operators.
type Probe=(u:number,v:number)=>number;
function pointProbe(node:Expr,values:Map<Expr,number>,depth=0):Probe|undefined{
  if(depth>32)return;
  if(node.op==='local')return node.axis===0?u=>u:node.axis===1?(_,v)=>v:undefined;
  if(node.op==='binary'){
    const a=pointProbe(node.a,values,depth+1),b=pointProbe(node.b,values,depth+1);
    if(!a||!b)return;
    switch(node.operator){
      case '+':return (u,v)=>a(u,v)+b(u,v);
      case '-':return (u,v)=>a(u,v)-b(u,v);
      case '*':return (u,v)=>a(u,v)*b(u,v);
    }
    return;
  }
  if(node.op==='unary'){
    const a=pointProbe(node.a,values,depth+1);
    if(!a)return;
    if(node.operator==='sin')return (u,v)=>Math.sin(a(u,v));
    if(node.operator==='cos')return (u,v)=>Math.cos(a(u,v));
    if(node.operator==='-')return (u,v)=>-a(u,v);
    return;
  }
  const constant=values.get(node);
  if(constant!==undefined)return ()=>constant;
}

// On a world-coordinate box with camera W>0, bound the operator norm of
// the perspective map by the two row norms of its Jacobian. The box also
// contains the interpolated chord. Propagate the bound down the subtree
// unless a depth boundary still needs isolation.
function cameraTolerance(view:SurfaceFocus){
  const m=view.clip,viewport=view.viewport;
  if(!m||m.length!==16||!m.every(Number.isFinite)||!viewport?.every(x=>x>0&&Number.isFinite(x))||viewport.length!==2)return;
  const norm=(j:number)=>Math.hypot(m[j],m[4+j],m[8+j]);
  const ax=norm(0),ay=norm(1),aw=norm(3);
  return (box:Range[])=>{
    const row=(j:number):Range=>{
      let l=m[12+j],r=l;
      for(let k=0;k<3;k++){
        const c=m[j+4*k];
        l+=c*box[k][c>=0?0:1];
        r+=c*box[k][c>=0?1:0];
      }
      return [l,r];
    };
    const [w,W]=row(3),[x,X]=row(0),[y,Y]=row(1),[z,Z]=row(2);
    if(x>W||X< -W||y>W||Y< -W||Z< -W||z>W)return Infinity;
    if(!(w>0))return 0;
    const dx=viewport[0]*(ax+aw*Math.max(-x,X)/w)/(2*w);
    const dy=viewport[1]*(ay+aw*Math.max(-y,Y)/w)/(2*w);
    const scale=Math.hypot(dx,dy);
    if(z<0&&Z>=0||z< -w&&Z>= -W||z<W&&Z>=w){
      const diameter=Math.hypot(...box.map(([l,r])=>r-l));
      if(!(scale*diameter<=.125))return 0;
    }
    return scale>0?.125/scale:0;
  };
}

// Visit a complete binary level before the next. Smooth cells relinquish
// their budget immediately, including when the chirp is at the left end.
// Never bridge an unresolved domain or phase gap.
function refineRealCurve(axis:number[],vertices:number[],usable:boolean[],indices:number[],
  evaluate:(u:Range,v:Range)=>Range[],phase:{wide:boolean},point:(u:number,v:number)=>number[],
  bound:(l:number,r:number)=>number,unitsPerPixel?:number,focus?:SurfaceFocus){
  const n=axis.length-1,zero:Range=[0,0];
  const cameras=focus?[focus,...focus.additional??[]].map(cameraTolerance).filter(c=>!!c):[];
  const target=Math.min(1e-4,10/(n*n),!cameras.length&&unitsPerPixel&&unitsPerPixel>0?unitsPerPixel/8:Infinity);
  type Cell={a:number;b:number;l:number;r:number;check:boolean;tolerance:number};
  let queue:Cell[]=Array.from({length:n},(_,a)=>({a,b:a+1,l:axis[a],r:axis[a+1],check:true,tolerance:target}));
  const accepted:Cell[]=[];
  let budget=16384;
  const unresolved:PreviewGap[]=[];
  function draw(cell:Cell,depth:number,next:Cell[]){
    let {a,b,l,r,check,tolerance}=cell;
    phase.wide=false;
    const box=check?evaluate([l,r],zero):undefined;
    if(box?.includes(empty))return;
    const validCell=!box||box.every(valid);
    if(box&&validCell)for(const test of cameras)tolerance=Math.min(tolerance,test(box));
    const wide=phase.wide;
    const connected=validCell&&usable[a]&&usable[b];
    const error=connected&&!wide&&tolerance>0?bound(l,r):Infinity;
    // At a domain endpoint (e.g. sqrt) the Hessian may be unbounded.
    // A whole image enclosure also contains the interpolated chord.
    const enclosure=connected&&!wide&&!Number.isFinite(error)&&tolerance>0?
      box??evaluate([l,r],zero):undefined;
    if(error<=tolerance||enclosure&&Math.hypot(...enclosure.map(([x,y])=>y-x))<=tolerance){
      accepted.push(cell);return;
    }
    const t=l+(r-l)/2;
    // A component can lie between three invalid probes. Exclude only
    // boxes proved empty, spending spare work on the unknown ones.
    if(depth>=48||wide&&depth>=18||!budget||!(l<t&&t<r)){
      const reason=!connected?'domain':wide?'phase':!tolerance?'projection':'accuracy';
      const last=unresolved.at(-1);
      if(last?.reason===reason&&last.box[1]===l)last.box=[last.box[0],r];
      else unresolved.push({box:[l,r],reason});
      // Keep a phase-resolved preview under the explicit budget warning,
      // but never cross an unknown domain or camera discontinuity.
      if(connected&&!wide&&tolerance>0)accepted.push(cell);
      return;
    }
    budget--;
    const m=vertices.length/3,[x,y,z]=point(t,0);
    usable[m]=Math.max(Math.abs(x),Math.abs(y),Math.abs(z))<=1e8;
    if(usable[m])vertices.push(x,y,z);else vertices.push(0,0,0);
    const repeat=wide||!validCell||!tolerance;
    const child=repeat?target:tolerance;
    next.push({a,b:m,l,r:t,check:repeat,tolerance:child},{a:m,b,l:t,r,check:repeat,tolerance:child});
  }
  for(let depth=0;queue.length;depth++){
    const next:Cell[]=[];
    for(const cell of queue)draw(cell,depth,next);
    queue=next;
  }
  accepted.sort((a,b)=>a.l-b.l);
  for(const {a,b} of accepted)indices.push(a,b);
  return unresolved;
}

// Only shorten the display domain if all parameter occurrences are inside
// periodic functions of linear phase. A z=t lift prevents this.
// The evaluator and differential data retain the entire original range.
function displayEnd(coords:readonly Expr[],values:Map<Expr,number>,axis:number,a:number,b:number){
  function slope(e:Expr,depth=0):number{
    if(depth>32)return NaN;
    if(e.op==='local')return Number(e.axis===axis);
    if(values.has(e))return 0;
    if(e.op==='unary'&&(e.operator==='-'||e.operator==='+'))
      return (e.operator==='-'?-1:1)*slope(e.a,depth+1);
    if(e.op==='binary'){
      if(e.operator==='+'||e.operator==='-')
        return slope(e.a,depth+1)+(e.operator==='-'?-1:1)*slope(e.b,depth+1);
      if(e.operator==='/'&&values.has(e.b))return slope(e.a,depth+1)/values.get(e.b)!;
      if(e.operator==='*'){
        if(values.has(e.a))return values.get(e.a)!*slope(e.b,depth+1);
        if(values.has(e.b))return values.get(e.b)!*slope(e.a,depth+1);
      }
    }
    return NaN;
  }
  let gcd=0;
  const stack=coords.slice();
  while(stack.length){
    const e=stack.pop()!;
    if(e.op==='local'&&e.axis===axis)return b;
    if(e.op==='binary')stack.push(e.a,e.b);
    if(e.op==='power')stack.push(e.a);
    if(e.op==='unary'){
      if(e.operator==='sin'||e.operator==='cos'){
        let k=Math.abs(slope(e.a));
        if(Number.isFinite(k)){
          // Remainders are taken on represented f64 frequencies, never
          // rounded to a nearby resonance. Near-periodic beats survive.
          while(k)[gcd,k]=[k,gcd%k];
          continue;
        }
      }
      stack.push(e.a);
    }
  }
  const end=a+2*Math.PI/gcd;
  return a<end&&end<b?end:b;
}

// A complementary weight is exactly 1-a-b-c. The origin vertex need
// not come last. Preserve every original domain check but avoid
// dependency inflation in the interval sum and its derivatives.
function complementaryWeight(coords:readonly Expr[]){
  return coords.some((expr,k)=>{
    let rest=expr;
    for(let i=3;i>=0;i--)if(i!==k){
      if(rest.op!=='binary'||rest.operator!=='-')return false;
      try{if(JSON.stringify(rest.b)!==JSON.stringify(coords[i]))return false;}catch{return false;}
      rest=rest.a;
    }
    return rest.op==='literal'&&rest.text==='1';
  });
}

export function sampleRealMap(surface:boolean,trees:readonly Expr[],scalar:(e:Expr)=>ScalarValue,n=surface?48:512,homogeneous=false,frame?:readonly (readonly number[])[],mode:NumericMode='f64',unitsPerPixel?:number,focus?:SurfaceFocus):ConstructionResult&{unresolved?:PreviewGap[]}{
  const value:GeometryValue={kind:surface?'surface':'curve',points:[],approximate:true};
  const components=homogeneous?4:3;
  const [a,b,c=0,d=0]=trees.slice(components).map(t=>numberOf(scalar(t)));
  if(a>=b||surface&&c>=d)return {status:'invalid',reason:'参数下限须小于上限'};
  const coords=trees.slice(0,components),resolve=associateJet(value,coords,scalar,homogeneous,frame,mode);
  const unitWeight=!!(frame&&homogeneous&&complementaryWeight(coords));
  const phase={wide:false,span:surface?0:undefined};
  const constants=new Map<Expr,number>();
  const fs=coords.map(node=>compileNode(node,e=>{
    const q=resolve(e);
    constants.set(e,numberOf(q));
    return q;
  },undefined,phase));
  function evaluate(u:Range,v:Range):Range[]{
    const values=fs.map(f=>f(u,v));
    if(!homogeneous)return values;
    if(values.includes(empty))return [empty,empty,empty];
    const weight=unitWeight?[1,1] as const:affineWeight(frame?'tetrahedron':'world',values,v=>v.reduce((l,r)=>binary('+',l,r)));
    if(weight[0]===0&&weight[1]===0)return [empty,empty,empty];
    if(!valid(weight)||spansZero(weight)||values.some(x=>!valid(x)))return [gap,gap,gap];
    return [0,1,2].map(k=>{
      const x=frame?values.map((q,i)=>binary('*',q,[frame[i][k],frame[i][k]])).reduce((l,r)=>binary('+',l,r)):values[k];
      return binary('/',x,weight);
    });
  }
  const [x,y,z]=homogeneous?[]:coords.map(node=>pointProbe(node,constants));
  const point=x&&y&&z?(u:number,v:number)=>[x(u,v),y(u,v),z(u,v)]:
    (u:number,v:number)=>evaluate([u,u],[v,v]).map(r=>r===empty?NaN:r[0]);
  numericPaths.set(value,{map:(u,v)=>evaluate([u,u],[v,v]).map(r=>r===empty?NaN:r[0]),ranges:surface?[a,b,c,d]:[a,b],
    curveRange:surface?undefined:(l,r)=>evaluate(union(l,r),[0,0]),
    continuous:(p,q)=>evaluate(union(p[0],q[0]),union(p[1]??0,q[1]??0)).every(valid)});
  const axis=(x:number,y:number,k:number)=>Array.from({length:k+1},(_,i)=>i===0?x:i===k?y:x+(y-x)*i/k);
  const surfaceBudget='参数曲面细分超出显示预算';
  if(surface&&(!Number.isSafeInteger(n)||n<1||n*n>maxSurfaceCells))
    return {status:'valid',value,display:null,displayReason:surfaceBudget};
  if(!surface&&(!Number.isSafeInteger(n)||n<1||n>16384))
    return {status:'valid',value,display:null,displayReason:'参数曲线细分超出显示预算'};
  const seed=axis(a,displayEnd(coords,constants,0,a,b),n);
  const axes=surface&&!homogeneous?independentAxes(coords):undefined;
  const separate=axes?(axis:number,l:number,r:number)=>{
    phase.span=0;
    const range:Range=[l,r],t=l+(r-l)/2,mid:Range=[t,t];
    let ok=true;
    for(let k=0;k<3;k++)if(axes[k]===axis){
      const f=fs[k];
      if(!valid(f(range,range))||!valid(f(mid,mid)))ok=false;
    }
    return {valid:ok,span:phase.span};
  }:undefined;
  const probe=(l:number,r:number,bottom:number,top:number)=>{
    phase.span=0;
    const ok=evaluate([l,r],[bottom,top]).every(valid);
    return {valid:ok,span:phase.span};
  };
  const vertical=surface?axis(c,displayEnd(coords,constants,1,c,d),n):[];
  const bounds=surface?surfaceBound(coords,constants,frame,unitWeight):undefined;
  // A fast axial wave is best separated on its own strip schedule.
  // Keeping the other coordinate fixed is a routing hint only. Every
  // accepted rectangle is checked over both full parameter ranges.
  const axial=surface&&focus&&!axes&&
    ((probe(a,b,c,c).span>n*Math.PI)!==(probe(a,a,c,d).span>n*Math.PI));
  if(!axes&&!axial&&focus&&bounds){
    const local=localParameterMesh(seed,vertical,point,bounds,focus,cellBudget(coords,n*n),(l,r,b,t,steps=1)=>{
      const cell=probe(l,r,b,t);
      return cell.valid&&cell.span<=steps*Math.PI/2;
    });
    // A whole-grid frequency spike can need more binary subdivisions
    // than the local tree permits. Try non-dyadic strips in that case.
    if(local?.indices.length)return {status:'valid',value,display:[],sampledMap:local,
      ...local.limited&&{displayReason:surfaceBudget,unresolved:'unresolved' in local?local.unresolved:undefined}};
  }
  const grid=surface?realSurfaceGrid(seed,vertical,coords,probe,point,separate,focus,bounds):undefined;
  if(grid?.limited&&!grid.accepted.includes(1))
    return {status:'valid',value,display:null,displayReason:surfaceBudget,unresolved:grid.unresolved};
  const u=grid?.u??seed,v=grid?.v??[0],stride=v.length;
  const vertices:number[]=[],indices:number[]=[],usable:boolean[]=[];
  if(axes){
    const rows=u.map(s=>point(s,c)),columns=v.map(t=>point(a,t));
    for(const row of rows)for(const column of columns){
      const x=axes[0]?column[0]:row[0],y=axes[1]?column[1]:row[1],z=axes[2]?column[2]:row[2];
      const ok=Math.max(Math.abs(x),Math.abs(y),Math.abs(z))<=1e8;
      usable.push(ok);
      if(ok)vertices.push(x,y,z);else vertices.push(0,0,0);
    }
  }else for(const s of u)for(const t of v){
    const xyz=point(s,t);
    const ok=xyz.every(x=>Number.isFinite(x)&&Math.abs(x)<=1e8);
    vertices.push(...(ok?xyz:[0,0,0]));usable.push(ok);
  }
  if(!surface){
    const unresolved=refineRealCurve(u,vertices,usable,indices,evaluate,phase,point,arcBound(coords,constants,frame,unitWeight),unitsPerPixel,focus);
    if(unresolved.length){
      const displayReason='参数曲线细分超出显示预算';
      return indices.length?{status:'valid',value,display:[],sampledMap:{vertices,indices,normals:[]},displayReason,unresolved}:
        {status:'valid',value,display:null,displayReason,unresolved};
    }
  }else if(grid)for(let i=0;i<u.length-1;i++)for(let j=0;j<v.length-1;j++){
    const p=i*stride+j,q=p+stride;
    if(!usable[p]||!usable[q]||!usable[p+1]||!usable[q+1])continue;
    if(!grid.accepted[i*(stride-1)+j])continue;
    // Each opposite-corner sum is identical component by component.
    // Midpoint finiteness was already checked on each axis above.
    if(axes){
      surfaceTriangle(indices,vertices,p,q,p+1);
      surfaceTriangle(indices,vertices,p+1,q,q+1);
      continue;
    }
    const x=(u[i]+u[i+1])/2,y=(v[j]+v[j+1])/2;
    const center=point(x,y);
    if(center.every(Number.isFinite))surfaceCell(indices,vertices,p,q,center[0],center[1],center[2]);
  }
  if(grid?.limited)return indices.length?
    {status:'valid',value,display:[],sampledMap:{vertices,indices,normals:[]},displayReason:surfaceBudget,unresolved:grid.unresolved}:
    {status:'valid',value,display:null,displayReason:surfaceBudget,unresolved:grid.unresolved};
  if(!indices.length)return {status:'valid',value,display:null,displayReason:'当前区间没有可连接的实采样片'};
  return {status:'valid',value,display:[],sampledMap:{vertices,indices,normals:[]},...grid?.unresolved&&{unresolved:grid.unresolved}};
}

// Affine-only real previews. Skip cells where interval evaluation finds a
// possible pole or a domain boundary. Never expose these meshes as equations.
export function sampleImplicit(tree:Expr,scalar:(e:Expr)=>ScalarValue,n:number,radius=4,mode:NumericMode='f64'):ConstructionResult{
  const value:GeometryValue={kind:'surface',points:[],approximate:true};
  const evaluate=compileNode(tree,associateJet(value,[tree],scalar,false,undefined,mode));
  numericPaths.set(value,{field:([x,y,z])=>evaluate([x,x],[y,y],[z,z])[0],
    continuous:(p,q)=>valid(evaluate(union(p[0],q[0]),union(p[1],q[1]),union(p[2],q[2])))});
  try{
    const mesh=sampleField((x,y,z)=>evaluate([x,x],[y,y],[z,z])[0],radius,n,undefined,
      (a,b)=>valid(evaluate([a[0],b[0]],[a[1],b[1]],[a[2],b[2]])));
    return {status:'valid',value,display:[],sampledMap:mesh};
  }catch(error){return {status:'valid',value,display:null,displayReason:error instanceof Error?error.message:String(error)};}
}
