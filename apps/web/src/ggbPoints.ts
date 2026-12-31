import type {ConstructionResult,GeometryValue,KernelPort} from '@projective3d/contracts';
import {coefficient,locateAttachment,numericParameter,output,univariate as q} from '@projective3d/library';
import {curveSeed} from '@projective3d/basic';
import {rationalAttachment,rationalPosition,withinResidual} from './ggbAttachmentBasis.ts';
import {decimal} from './ggbSlider.ts';
import type {GgbRecipe,GgbRef} from './ggbTypes.ts';

const path=(r:GgbRef)=>['直线','线段','射线'].includes(r.kind);
const patch=(r:GgbRef)=>r.kind==='三角形'||r.sourceType==='polygon3d'||r.sourceType==='polygon';
const plane=(r:GgbRef)=>!patch(r)&&(r.kind==='平面'||r.kind==='轴平面');
type Helper=(recipe:GgbRecipe)=>GgbRef;

function numbers(coords?:readonly string[]){
  if(!coords||![3,4].includes(coords.length)||coords.some(c=>c.length>64||
    !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][+-]?\d{1,3})?$/.test(c)))return;
  const h=coords.map(Number);
  if(h.every(Number.isFinite))return h;
}

// A saved 2D point uses (x,y,w), even inside a 3D construction.
function position(coords?:readonly string[]){
  const h=numbers(coords);
  if(!h)return;
  if(h.length===3)h.splice(2,0,0);
  if(!h[3])return;
  const p=h.slice(0,3).map(x=>x/h[3]);
  if(p.every(Number.isFinite))return p;
}

// Only compare a source snapshot to a candidate initialization. Incidence,
// realness and path domains are always checked by the native evaluator.
function matches(target:readonly number[],candidate:readonly number[]){
  const error=Math.hypot(...target.map((v,i)=>v-candidate[i]));
  return Number.isFinite(error)&&error<=1e-9*Math.max(1,...target.map(Math.abs));
}

export function ggbBranchMatches(recipe:GgbRecipe,result:ConstructionResult):boolean{
  if(result.status!=='valid'||!result.display?.[0])return false;
  if(recipe.kind==='平面'){
    const h=numbers(recipe.hint);
    if(result.value.kind!=='plane'||result.display.length<3||h?.length!==4)return false;
    const [a,b,c]=result.display;
    const cross=(u:number[],v:number[])=>[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];
    const unit=(u:number[])=>{
      const norm=Math.hypot(...u);
      return u.map(x=>x/norm);
    };
    // Compare unoriented normals independently of the size of the patch.
    // A tiny triangle near the common edge can lie close to both planes.
    const normal=cross(unit(b.map((x,i)=>x-a[i])),unit(c.map((x,i)=>x-a[i])));
    const scale=Math.max(...h.slice(0,3).map(Math.abs));
    if(!scale||!Math.hypot(...normal))return false;
    const [x,y,z,w]=h.map(v=>v/scale);
    if(!Number.isFinite(w)||Math.hypot(...cross(unit(normal),unit([x,y,z])))>1e-9)return false;
    return [a,b,c].every(([u,v,t])=>{
      const error=Math.abs(x*u+y*v+z*t+w);
      return Number.isFinite(error)&&error<=1e-9*Math.max(1,Math.abs(w),Math.hypot(u,v,t));
    });
  }
  const p=position(recipe.hint);
  return !!p&&result.value.kind==='point'&&matches(p,result.display[0]);
}

function roundAttachment(label:string,p:number[],carrier:GeometryValue,kernel:KernelPort){
  const src=output(kernel,carrier);
  const ball=src.status==='valid'&&(src.sphere??src.circle);
  if(!ball||!(ball.radius>0))throw new Error('缺少有效的球面或圆周');
  const [x,y,z]=p.map((v,i)=>v-ball.center[i]),r=Math.hypot(x,y,z);
  const tolerance=1e-9*ball.radius+32*Number.EPSILON*Math.max(...ball.center.map(Math.abs));
  if(!(r>0&&Number.isFinite(r))||Math.abs(r-ball.radius)>tolerance)
    throw new Error('附着点与球面或圆周半径不符');
  if(src.circle){
    const [a,b,c]=src.circle.normal;
    const height=Math.abs(a*x+b*y+c*z)/Math.hypot(a,b,c);
    if(!(height<=tolerance))throw new Error('附着点不在圆平面上');
    return 'Point('+[label,...p.map(v=>decimal(String(v)))].join(',')+')';
  }
  // The pole facing the source position keeps both chart coordinates bounded.
  // Retaining that chart lets the point follow translations and radius changes.
  const scale=r+Math.abs(z);
  return 'SphereChart('+[label,decimal(String(x/scale)),decimal(String(y/scale)),z<0?'-1':'1'].join(',')+')';
}

// Recover parameters in the native ordered affine basis, which can have a
// different orientation from the source (especially on shared solid edges).
export function locateGgbPoint(recipe:GgbRecipe,carrier:GeometryValue,kernel:KernelPort):string{
  const p=position(recipe.hint),sheet=carrier.kind==='plane';
  if(!recipe.carrier||!p)throw new Error('缺少附着点的有限初始位置');
  if(carrier.kind==='sphere'||carrier.kind==='circle')return roundAttachment(recipe.carrier,p,carrier,kernel);
  if(carrier.kind==='curve'){
    // Test the candidate we actually commit. A closest point can be near
    // the source even when evaluating its graph coordinate is far away.
    const target=rationalPosition(recipe.hint!),seed=target.map(q.encode);
    const exact=curveSeed(carrier,seed);
    if(exact===null||exact&&!withinResidual(target,exact.map(coefficient)))
      throw new Error('附着点与参数曲线或定义域不符');
    if(!exact){
      const map=numericParameter(carrier,kernel);
      const hit=map?.ranges.length===2&&locateAttachment(carrier,p,kernel);
      if(!hit||!(Math.hypot(...p.map((x,i)=>x-hit[i]))<=1e-9*Math.hypot(...p)))
        throw new Error('附着点与参数曲线或定义域不符');
    }
    return 'Point('+[recipe.carrier,...exact??seed].join(',')+')';
  }
  if(!sheet&&carrier.kind!=='line'&&carrier.kind!=='segment')throw new Error('不支持此附着载体');
  const value=output(kernel,carrier);
  if(value.status!=='valid'||!value.display||value.display.length<(sheet?3:2)||value.value.realPatch)
    throw new Error('载体没有可用的实仿射基底');
  const rational=rationalAttachment(carrier,recipe.hint!,kernel);
  if(rational)return 'Point('+[recipe.carrier,...rational].join(',')+')';
  const [a,b,c]=value.display;
  const u=b.map((x,i)=>x-a[i]),w=p.map((x,i)=>x-a[i]);
  const v=sheet?c.map((x,i)=>x-a[i]):[0,0,0];
  const largest=(row:number[])=>row.reduce((best,x,i)=>Math.abs(x)>Math.abs(row[best])?i:best,0);
  const args:number[]=[];
  if(sheet){
    // Solve using the largest two-coordinate minor. Avoid the squared
    // condition number of the normal equations on nearly parallel spans.
    const minor=(i:number,j:number)=>u[i]*v[j]-u[j]*v[i];
    const i=largest([minor(0,1),minor(1,2),minor(2,0)]),j=(i+1)%3,d=minor(i,j);
    if(!d)throw new Error('平面基底退化');
    args.push((w[i]*v[j]-w[j]*v[i])/d,(u[i]*w[j]-u[j]*w[i])/d);
  }else{
    const i=largest(u);
    if(!u[i])throw new Error('路径基底退化');
    const t=w[i]/u[i];
    if((carrier.extent==='segment'||carrier.extent==='ray')&&t<0||
      carrier.extent==='segment'&&t>1)throw new Error('附着点超出路径范围');
    args.push(t);
  }
  if(args.some(x=>!Number.isFinite(x)||Math.abs(x)>1e8))throw new Error('附着点参数超出范围');
  const scalars=args.map(x=>decimal(String(x)));
  const [t,s=0]=scalars.map(Number);
  if(Math.hypot(...w.map((x,i)=>x-t*u[i]-s*v[i]))>1e-9*Math.hypot(...u,...v,...w))
    throw new Error('附着点初始位置与载体不符');
  return 'Point('+[recipe.carrier,...scalars].join(',')+')';
}

function triangleHit(line:GgbRef,face:GgbRef,helper?:Helper):GgbRecipe[]|undefined{
  if(!helper||face.vertices?.length!==3||!['三角形','平面'].includes(face.kind))return;
  const [a,b,c]=face.vertices;
  const aux=(kind:string,body:string)=>helper({kind,body}).label;
  const support=face.kind==='三角形'?face.label+'.plane':face.label;
  const hit=aux('点','Intersect('+line.label+','+support+')');
  // Write hit = A + x AB + y AC. Projecting along AC and BC onto the
  // bounded edge AB enforces x and x+y in [0,1]. Reconstruct the same
  // crossing on a translated copy of AC to enforce y in [0,1] as well.
  // The translated segment never collapses, including at all three corners.
  const edge=aux('线段','Segment('+a+','+b+')');
  const ac=aux('向量','Vector('+a+','+c+')'),bc=aux('向量','Vector('+b+','+c+')');
  const along=(p:string,v:string)=>aux('直线','Line('+p+','+v+')');
  const project=(v:string)=>aux('点','Intersect('+along(hit,v)+','+edge+')');
  const start=project(ac),other=project(bc);
  const end=aux('点','Translate('+start+','+ac+')');
  const side=aux('线段','Segment('+start+','+end+')');
  return [{kind:'点',body:'Intersect('+side+','+along(other,bc)+')'}];
}

export function pointRecipes(name:string,inputs:readonly GgbRef[],outputs:readonly GgbRef[],
  helper?:Helper):GgbRecipe[]|undefined{
  if(!['Point','PointIn','Intersect','IntersectPath','IntersectConic'].includes(name))return;
  if(!inputs.length||!outputs.length||inputs.length>3)return;
  const [a,b,index]=inputs;
  if(inputs.some(r=>r.kind==='轴平面'&&(!helper||r.label!=='xOyPlane')))return;
  const native=(r:GgbRef)=>r.kind==='轴平面'?helper!({kind:'平面',body:'HomogeneousPlane(0,0,1,0)'}):r;
  if(name==='Point'||name==='PointIn'){
    const extra=name==='Point'?a.kind==='圆'||a.kind==='参数曲线':a.kind==='球';
    if(outputs.length!==1||!extra&&(name==='Point'?!path(a):!plane(a)))return;
    if(inputs.length===2&&a.kind==='线段'&&b.kind==='常数'&&/^(?:0(?:\.\d+)?|1(?:\.0+)?)$/.test(b.label)){
      const prefix='Point('+a.label+',',hint=outputs[0].coords;
      return [{kind:'点',body:prefix+b.label+')',...position(hint)&&{hint,alternate:prefix+'1-'+b.label+')'}}];
    }
    if(inputs.length!==1)return;
    const hint=outputs[0].coords;
    if(!position(hint))throw new Error('缺少附着点的有限初始位置');
    const carrier=native(a).label;
    return [{kind:'点',body:'Point('+carrier+(extra?',0,0,0)':plane(a)?',0,0)':',0)'),hint,carrier}];
  }
  if(!b)return;
  const pair=(left:string,right:string)=>a.kind===left&&b.kind===right||a.kind===right&&b.kind===left;
  const spherePlane=a.kind==='球'&&plane(b)||b.kind==='球'&&plane(a);
  if(inputs.length===2&&outputs.length===1){
    if(name==='Intersect'&&path(a)&&patch(b))return triangleHit(a,b,helper);
    if(name==='Intersect'&&path(b)&&patch(a))return triangleHit(b,a,helper);
    const single=(kind:string)=>{
      const r=native(a),s=native(b);
      return [{kind,body:'Intersect('+r.label+','+s.label+')',
        ...kind==='直线'&&{planes:[r,s] as const}}];
    };
    if(name!=='IntersectConic'&&plane(a)&&plane(b))return single('直线');
    if(spherePlane||pair('球','球'))return single('圆');
    if(name==='Intersect'&&(path(a)&&(path(b)||plane(b))||path(b)&&plane(a)))return single('点');
  }
  if(name!=='Intersect'||outputs.length>2)return;
  if(index&&(outputs.length!==1||index.kind!=='常数'||!['1','2'].includes(index.label)))return;
  const lineWith=(kind:string)=>path(a)&&b.kind===kind||path(b)&&a.kind===kind;
  const planeWith=(kind:string)=>plane(a)&&b.kind===kind||plane(b)&&a.kind===kind;
  const command=lineWith('球')||lineWith('二次曲面')||lineWith('圆')||planeWith('圆')?'Intersect':
    pair('圆','球')||pair('圆','圆')||lineWith('圆锥曲线')||planeWith('圆锥曲线')?'IntersectionPoint':undefined;
  if(!command)return;
  const prefix=command+'('+native(a).label+','+native(b).label+',';
  return outputs.map((out,i)=>{
    const n=index?Number(index.label):i+1;
    return {kind:'点',body:prefix+n+')',...position(out.coords)&&{hint:out.coords,alternate:prefix+(3-n)+')'}};
  });
}
