import type {ConstructionDefinition as Definition} from '@projective3d/contracts';
import type {buildDefinition} from '../commands.ts';

// Expand at construction time. Each shared source vertex produces exactly one
// dual vertex. All leaves stay live, including a moving polarity carrier.
export function dualConstruction(
  source:Definition,carrier:Definition,existing:readonly Definition[],name:string|undefined,
  build:typeof buildDefinition,frameId?:string
){
  const planar=carrier.kind==='circle'||carrier.kind==='curve';
  if(!planar&&carrier.kind!=='quadric'&&carrier.kind!=='sphere')
    throw Error('请选择圆, 圆锥曲线, 球或非退化二次曲面作为配极对象');
  const suffix=carrier.kind==='circle'?'Circle':planar?'Conic':carrier.kind==='sphere'?'Sphere':'';
  const all=new Map(existing.map(d=>[d.id,d]));
  const created:Definition[]=[],dual=new Map<string,Definition>();
  const names=new Set(existing.map(d=>d.name));
  if(name&&names.has(name))throw Error('对象名称已使用');
  if(name)names.add(name);
  function make(id:string,parents:Definition[],target?:string){
    let unique=target;
    if(!unique){
      const base=parents[0].name.replace(/[^\p{L}\p{N}_]/gu,'')+'ᵈ';
      unique=base;
      for(let i=2;names.has(unique);i++)unique=base+i;
      names.add(unique);
    }
    const [d]=build(id,parents,[],[...existing,...created],unique,undefined,frameId);
    created.push(d);
    return d;
  }
  const rules:Record<string,string>=planar?
    {Line:'IntersectLines',IntersectLines:'Line',ConicPoints:'ConicLines',ConicLines:'ConicPoints'}:
    {Line:'IntersectPlanes',IntersectPlanes:'Line',PlanePointLine:'IntersectLinePlane',
      IntersectLinePlane:'PlanePointLine',PlaneLines:'IntersectLines',IntersectLines:'PlaneLines',
      TangentPlane:'ContactPoint',TangentPlaneSphere:'ContactPoint',
      ContactPoint:'TangentPlane',ContactPointSphere:'TangentPlane'};
  const polarRules:Record<string,string>=planar?
    {PoleConic:'PolarLine',PoleCircle:'PolarLine',PolarLineConic:'Pole',PolarLineCircle:'Pole'}:
    {Pole:'PolarPlane',PoleSphere:'PolarPlane',PolarPlane:'Pole',PolarPlaneSphere:'Pole',
      PolarLine:'PolarLine',PolarLineSphere:'PolarLine'};
  let polarity:Definition|undefined;
  function visit(d:Definition):Definition{
    const known=dual.get(d.id);
    if(known)return known;
    const op=d.tool.name;
    const target=d.id===source.id?name:undefined;
    const inputs=()=>d.inputs.map(id=>{
      const item=all.get(id);
      if(!item)throw Error('缺少对偶构造输入');
      return visit(item);
    });
    let out:Definition;
    if(d.tool.package!=='projective3d.basic')throw Error('不能自动对偶外部工具 '+d.name);
    if(Object.hasOwn(polarRules,op)){
      // In the chosen duality B, a polarity Q becomes B Q^-1 B. B itself
      // stays fixed. Reuse it directly, even when it is a circle or sphere.
      const element=all.get(d.inputs[0]),form=all.get(d.inputs[1]);
      if(!element||!form)throw Error('缺少对偶构造输入');
      const image=visit(element);
      const dualForm=form.id===carrier.id?carrier:visit(form);
      const type=form.id===carrier.id?suffix:planar?'Conic':'';
      out=make(polarRules[op]+type,[image,dualForm],target);
    }else if(Object.hasOwn(rules,op)){
      out=make(rules[op],inputs(),target);
    }else if(!planar&&(d.kind==='quadric'||d.kind==='sphere')){
      // A tangent covector a = Bx satisfies a^t Q^-1 a = 0. Taking
      // the inverse twice also checks that the polarity B is nonsingular.
      polarity??=make('MatrixInverse',[make('DualQuadric'+suffix,[carrier])]);
      const inverse=make('DualQuadric'+(d.kind==='sphere'?'Sphere':''),[d]);
      const product=make('MatrixMultiply',[make('MatrixMultiply',[polarity,inverse]),polarity]);
      out=make('QuadricFromMatrix',[product],target);
    }else if(!planar&&(op==='Plane'||op==='MeetPlanes')){
      const [a,b,c]=inputs();
      out=op==='Plane'?make('IntersectLinePlane',[make('IntersectPlanes',[a,b]),c],target)
        :make('Plane',[a,b,c],target);
    }else{
      // A metric operation cannot be dualized by silently treating its output
      // as a free leaf. Call PolarPlane / Pole directly to dualize just that value.
      const free=!d.inputs.length||['Point','HomogeneousPoint','HomogeneousPlane','BaryPoint','BaryPlane',
        'PointFromMatrix','PlaneFromMatrix','LineFromMatrix','PluckerLine'].includes(op);
      const leaf=d.kind==='point'?(planar?'PolarLine':'PolarPlane'):
        d.kind==='line'?(planar?'Pole':'PolarLine'):!planar&&d.kind==='plane'?'Pole':undefined;
      if(!free||!leaf)throw Error('无法自动对偶 '+d.name+' 的构造 '+op);
      out=make(leaf+suffix,[d,carrier],target);
    }
    dual.set(d.id,out);
    return out;
  }
  visit(source);
  return created;
}
