import type {Equation,GeometryValue,KernelPort} from '@projective3d/contracts';
import {implicitPieces} from './implicit-pieces.ts';
import {planeSection,previewSupport,worldEquation} from './common-surface.ts';
import {displayEquation} from './coordinate-frame.ts';
import {centralQuadric} from './quadric-chart.ts';
import {ellipsoidFoot} from './ellipsoid-foot.ts';
import {quadricLevels,realQuarticCut} from './quadric-levels.ts';
import {surfaceGradient} from './surface-gradient.ts';
import {displayPosition} from './affine-trace.ts';
import {output} from './geometry.ts';
import {equationOf} from './equations.ts';
import {numericPaths} from './numeric-path.ts';
import {numericCorrection} from './numeric-correction.ts';
import {coefficient,numeric,plus,type Rational as Q} from './polynomial.ts';
import {compare,divide,encode,negate,zero} from './roots.ts';
import {diff,distinctClosest,dot,length,localFoot,offset,radialAttachment,type Constraint,type Guard} from './numeric-projection.ts';

type V=number[];
type Locate=(start:V)=>V|undefined;

function polynomial(e:Equation):Constraint{
  const {evaluate}=surfaceGradient(e);
  return p=>{
    const row:V=[];
    const value=evaluate(p[0],p[1],p[2],row,true);
    return {value,row};
  };
}

function regular(field:(p:V)=>number,continuous?:Guard):Locate{
  const derivative:Constraint=p=>{
    const value=field(p);
    const row=p.map((x,i)=>{
      const q=p.slice();
      for(let h=Number.EPSILON**(1/3)*Math.max(1,Math.abs(x)),k=0;k<15;k++,h/=2){
        q[i]=x+h;
        const a=!continuous||continuous(p,q)?field(q):NaN;
        q[i]=x-h;
        const b=!continuous||continuous(p,q)?field(q):NaN;
        if(Number.isFinite(a)&&Number.isFinite(b))return (a-b)/(2*h);
      }
      return NaN;
    });
    return {value,row};
  };
  return p=>localFoot(p,[derivative],continuous);
}

// Retain only the leading homogeneous part of a central form, scaling
// its coefficients exactly before rounding. At the restricted center
// any residual linear term is a multiple of the carrier plane.
const absolute=(q:Q)=>q[0]<0n?negate(q):q;
function leading(e:Equation){
  const terms=e.terms.filter(t=>!t.powers[3]);
  let size=zero;
  for(const t of terms){
    const x=absolute(coefficient(t.coefficient));
    if(compare(x,size)>0n)size=x;
  }
  return {size,terms:terms.map(t=>({...t,coefficient:encode(divide(coefficient(t.coefficient),size))}))};
}

function central(piece:Equation[],shiftedLevel?:number):Locate|undefined{
  let chart;
  try{
    chart=centralQuadric(piece);
  }catch{return;}
  if(!chart||!chart.axes.length)return;
  const sign=chart.axes[0].weight[0],center=[...displayPosition(chart.center)];
  const definite=chart.axes.every(a=>sign*a.weight[0]>0n);
  const level=chart.constant;
  const levelSign=shiftedLevel===undefined?(level[0]>0n?1:level[0]<0n?-1:0):Math.sign(shiftedLevel);
  if(definite&&BigInt(levelSign)*sign>0n)return ()=>undefined;
  // A semidefinite zero level is its affine kernel, even though its
  // gradient vanishes everywhere on that kernel.
  if(definite&&!levelSign){
    const directions=chart.free.map(displayPosition);
    if(!directions.length)return ()=>[...center];
    const rows=center.map((_,i)=>directions.map(d=>d[i]));
    return p=>{
      const x=numericCorrection(rows,diff(p,[...center]));
      if(x)return rows.map((r,i)=>center[i]+dot(r,x));
    };
  }
  // With x=center+r*t, divide the local equation by |F(center)|. The
  // translated constant is known exactly as chart.constant / 2. Evaluating
  // the original expanded polynomial can lose the entire radius.
  const {size,terms}=leading(piece.find(e=>e.degree===2)!);
  const r=shiftedLevel!==undefined?Math.sqrt(Math.abs(shiftedLevel)/(2*numeric(encode(size)))):
    level[0]?Math.sqrt(numeric(encode(divide(absolute(level),plus(size,size))))):1;
  if(!(r>0))return ()=>undefined;
  if(levelSign)terms.push({powers:[0,0,0,2],coefficient:String(levelSign)});
  const constraints=[polynomial({degree:2,terms})];
  const plane=piece.find(e=>e.degree===1);
  if(plane)constraints.push(polynomial({degree:1,terms:leading(plane).terms}));
  const normal=constraints[1]?.([0,0,0]).row;
  const closest=definite?ellipsoidFoot(constraints[0],-levelSign,normal):undefined;
  const local=(x:V)=>diff(x,center).map(t=>t/r);
  return start=>{
    let displacement=diff(start,center);
    if(normal)displacement=offset(displacement,normal,-dot(displacement,normal)/dot(normal,normal));
    if(definite&&!chart.free.length&&length(displacement)<=64*Number.EPSILON*Math.max(length(start),length(center),r))return;
    const seed=displacement.map(x=>x/r);
    const p=closest?closest(seed):localFoot(seed,constraints);
    if(!p)return;
    const world=offset(center,p,r);
    // An image narrower than a world-coordinate ulp can round back
    // onto the center. Do not return that as a reliable attachment.
    if(length(diff(local(world),p))<=1e-4*Math.max(1,length(p)))return world;
  };
}

function compile(equations:readonly Equation[],kernel:KernelPort,section?:GeometryValue['planeSection']):Locate[]{
  if(!equations.length||equations.length>2||equations.some(e=>!e.degree))return [];
  const world=equations.map(e=>worldEquation(displayEquation(previewSupport(e),kernel)));
  const cut=section??planeSection(world);
  const trace=world.length===1?realQuarticCut(world[0]):undefined;
  if(trace&&!trace.length)return [];
  const support=trace??(cut?[cut.plane,cut.support]:world);
  const levels=quadricLevels(support);
  if(levels)return levels.levels.map(({value})=>central(levels.equations,value)??(()=>undefined));
  return (implicitPieces(support)??[support]).map(piece=>{
    const special=central(piece);
    if(special)return special;
    const constraints=piece.map(polynomial);
    return p=>localFoot(p,constraints);
  });
}

function make(value:GeometryValue,kernel:KernelPort):Locate[]{
  if(value.previewBall)return [start=>radialAttachment(start,value.previewBall!)];
  const path=numericPaths.get(value);
  if(path?.field)return [regular(path.field,path.continuous)];
  const equations=value.equations??path?.equations;
  if(equations){
    const split=value.split;
    if(split?.status==='shared')return [
      ...compile([split.common],kernel),
      ...compile(split.quotients,kernel,value.planeSection),
    ];
    return compile(equations,kernel,value.planeSection);
  }
  if(value.kind==='quadric'){
    try{return compile([equationOf(value)],kernel);}
    catch{/* Non-rational coefficients can still have a finite real preview. */}
  }
  if(!['quadric','sphere','circle'].includes(value.kind))return [];
  const result=output(kernel,value);
  if(result.status!=='valid')return [];
  const ball=result.circle??result.sphere;
  if(ball)return [start=>radialAttachment(start,ball)];
  const c=result.surface?.coefficients;
  if(c)return [regular(([x,y,z])=>c[0]*x*x+c[1]*y*y+c[2]*z*z+c[3]+c[4]*x*y+c[5]*x*z+c[6]*x+c[7]*y*z+c[8]*y+c[9]*z)];
  return [];
}

// Immutable construction values are replaced on an upstream edit.
// Reuse bounded factorizations only for repeated picks on that same value.
const cache=new WeakMap<GeometryValue,{kernel:KernelPort;pieces:Locate[]}>();
export function implicitAttachment(value:GeometryValue,start:V,kernel:KernelPort){
  try{
    let compiled=cache.get(value);
    if(!compiled||compiled.kernel!==kernel){
      compiled={kernel,pieces:make(value,kernel)};
      cache.set(value,compiled);
    }
    return distinctClosest(start,compiled.pieces.map(fn=>fn(start)));
  }catch{return;}
}
