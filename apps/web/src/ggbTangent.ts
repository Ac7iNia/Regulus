import type {ConstructionResult} from '@projective3d/contracts';
import {decimal} from './ggbSlider.ts';
import type {GgbRecipe,GgbRef} from './ggbTypes.ts';

// Match the Laplace expansion along the variable row of the 10 x 10
// interpolation determinant. Validate every sign, omitted column, point
// reference and monomial. No source expression is executed or forwarded.
export function ninePointQuadric(expression:string|undefined,bindings:ReadonlyMap<string,GgbRef>):GgbRecipe|undefined{
  if(bindings.size!==9||!expression||expression.length>65536||!expression.includes('Determinant'))return;
  const names=[...bindings.keys()],points=[...bindings.values()];
  if(points.some(p=>p.kind!=='点')||names.some(k=>!/^\p{L}[\p{L}\p{N}_'′]{0,39}$/u.test(k)))return;
  if(/[\p{L}\p{N}_'′]\s+[\p{L}\p{N}_'′]/u.test(expression))return;
  function row(name?:string){
    const [x,y,z]=['x','y','z'].map(a=>name?a+'('+name+')':a);
    const square=(t:string)=>(name?'('+t+')':t)+'^(2)';
    return ['1',x,y,z,square(x),square(y),square(z),'('+x+'*'+y+')','('+y+'*'+z+')','('+z+'*'+x+')'];
  }
  const rows=names.map(row);
  const expansion=row().map((term,i)=>{
    const minor=rows.map(r=>'{'+r.filter((_,j)=>j!==i).join(',')+'}').join(',');
    return (i===0?'':i%2?'-':'+')+'('+term+'*Determinant[{'+minor+'}])';
  }).join('');
  if(expression.replace(/\s+/g,'')!=='0='+expansion)return;
  return {kind:'二次曲面',body:'Quadric('+points.map(p=>p.label).join(',')+')'};
}

const subtract=(a:readonly number[],b:readonly number[])=>a.map((x,i)=>x-b[i]);
const cross=([a,b,c]:number[],[x,y,z]:number[])=>[b*z-c*y,c*x-a*z,a*y-b*x];
function unit(v:number[]){
  const size=Math.hypot(...v);
  return v.map(x=>x/size);
}

// Only identify the saved branch. Incidence and tangency are established
// by the native constructions, never inferred from the saved line.
export function tangentMatches(recipe:GgbRecipe,result:ConstructionResult){
  const {hint}=recipe;
  if(!hint||(hint.length!==8&&hint.length!==3)||
    result.status!=='valid'||result.value.kind!=='line'||!result.display||result.display.length<2)return false;
  let h:number[];
  try{h=hint.map(v=>Number(decimal(v)));}catch{return false;}
  let origin:number[],direction:number[];
  if(h.length===8&&h[3]&&h[7]===0){
    origin=h.slice(0,3).map(x=>x/h[3]);
    direction=h.slice(4,7);
  }else if(h.length===3){
    const [a,b,c]=h;
    origin=Math.abs(a)>Math.abs(b)?[-c/a,0,0]:[0,-c/b,0];
    direction=[b,-a,0];
  }else return false;
  const [p,q]=result.display,u=unit(direction),v=unit(subtract(q,p));
  const angle=Math.hypot(...cross(u,v)),distance=Math.hypot(...cross(subtract(p,origin),u));
  return angle<=1e-9&&Number.isFinite(distance)&&distance<=1e-9*Math.max(1,...origin.map(Math.abs),...p.map(Math.abs));
}

type Aux=(kind:string,body:string)=>string;
export function tangentRecipes(a:GgbRef,c:GgbRef,outputs:readonly GgbRef[],aux:Aux):GgbRecipe[]{
  const onRim=a.kind==='点'&&c.vertices?.includes(a.label);
  const single=(body:string)=>{
    if(outputs.filter(o=>o.original).length>1)throw new Error('圆锥曲线上点只有一条切线');
    return outputs.map(()=>({kind:'直线',body}));
  };
  const branches=(bodies:string[])=>outputs.map((out,i)=>({kind:'直线',body:bodies[i],
    ...out.coords&&{hint:out.coords,alternate:bodies[1-i]}}));
  if(c.kind==='圆锥曲线'&&a.kind==='点'){
    const polar='PolarLine('+a.label+','+c.label+')';
    if(onRim)return single(polar);
    const chord=aux('直线',polar);
    return branches([1,2].map(i=>{
      const contact=aux('点','IntersectionPoint('+chord+','+c.label+','+i+')');
      return 'PolarLine('+contact+','+c.label+')';
    }));
  }
  if(c.kind!=='圆')throw new Error('暂不支持此切线载体');
  const center=aux('点','Center('+c.label+')'),plane=c.label+'.plane';
  function at(contact:string){
    const radius=aux('直线','Line('+center+','+contact+')');
    const normal=aux('平面','PerpendicularPlane('+contact+','+radius+')');
    return 'Intersect('+normal+','+plane+')';
  }
  if(onRim)return single(at(a.label));
  if(a.kind==='点'){
    // The circle with diameter OP enforces coplanarity and gives both
    // points of contact, including a merged first branch when P is on c.
    const mid=aux('点','Midpoint('+center+','+a.label+')');
    const thales=aux('圆','Circle('+mid+','+a.label+','+plane+')');
    return branches([1,2].map(i=>at(aux('点','IntersectionPoint('+c.label+','+thales+','+i+')'))));
  }
  // A parallel tangent requires the given direction to lie in the plane.
  const parallel=aux('直线','ParallelLine('+center+','+a.label+')');
  const sample=aux('点','Point('+parallel+',1)');
  const check=aux('圆','Circle('+center+','+sample+','+plane+')');
  const origin=aux('点','Center('+check+')');
  const normal=aux('平面','PerpendicularPlane('+origin+','+a.label+')');
  return branches([1,2].map(i=>{
    const contact=aux('点','Intersect('+normal+','+c.label+','+i+')');
    return 'ParallelLine('+contact+','+a.label+')';
  }));
}
