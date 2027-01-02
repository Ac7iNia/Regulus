import type {GeometryValue as V} from '@projective3d/contracts';
import {indices,point,requireThat,zero,type Row} from './quartics-field.ts';
import type {Pencil} from './quartics-pencil.ts';
import {commonPolar,makePoint,nullSpace,plane} from './quartic-polarity.ts';
import {onCurve,rulingContact} from './quartics-geometry.ts';

function tangentData(p:Pencil,x:Row){
  p.smooth();
  onCurve(p,x);
  const line=commonPolar(p,x);
  const dir=line.points.find(y=>nullSpace(p,[x,y]).length===2);
  requireThat(dir,'未能确定切方向');
  return {line,dir};
}
export function tangentMember(p:Pencil,x:Row){
  return p.through(tangentData(p,x).dir);
}
export function tangent(p:Pencil,x:Row,osculating:boolean){
  const {line,dir}=tangentData(p,x);
  if(!osculating)return line;
  // The member containing T_x cuts its tangent plane in T_x plus
  // a second generator through x (a double T_x at a hyperflex).
  const q=p.through(dir);
  return plane(p,p.k.apply(p.k.form(q.coefficients!),x));
}
export function secant(p:Pencil,x:V,i:number){
  p.smooth();
  const q=p.through(x.coordinates!);
  if(q.rank===3){
    const y=nullSpace(p,p.k.form(q.coefficients!))[0];
    requireThat(nullSpace(p,[x.coordinates!,y]).length===2,'过锥顶有一族割线');
    requireThat(i===0,'锥面光滑点只有一条母线');
    return {kind:'line' as const,extent:'line' as const,points:[x.coordinates!,point(y)]};
  }
  return p.k.call('Generator',[q,x],[String(i+1)]);
}
export function bitangent(p:Pencil,x:Row,i:number){
  p.smooth();
  onCurve(p,x);
  const q=p.singular(i);
  return plane(p,p.k.apply(p.k.form(q.coefficients!),x));
}
export function hypercontact(p:Pencil,i:number,asPlane:boolean){
  const cone=i>>2;
  const x=rulingContact(p,p.singular(cone),i%4,false);
  return asPlane?bitangent(p,x.coordinates!,cone):x;
}
export function residual(p:Pencil,x:Row,y:Row,z:Row){
  p.smooth();
  for(const a of [x,y,z])onCurve(p,a);
  requireThat(nullSpace(p,[x,y,z]).length===1,'需要三个互异的曲线点');
  // In this plane the two conics have only XY, XZ and YZ terms.
  // Invert the cross products projectively, retaining a repeated vertex.
  const {k}=p;
  const [a,b,c]=nullSpace(p,[p.a,p.b].map(q=>[k.pair(x,q,y),k.pair(x,q,z),k.pair(y,q,z)]))[0];
  const result=k.lin('1',k.lin(k.mul(a,b),x,k.mul(a,c),y),k.mul(b,c),z);
  onCurve(p,result);
  return makePoint(p,result);
}
export function octad(p:Pencil,x:Row){
  p.smooth();
  onCurve(p,x);
  const {h}=p.frame(),{k}=p;
  const local=k.apply(k.mat('MatrixInverse',h),x);
  requireThat(!local.some(zero),'变号轨道不足八个不同点');
  return [0,3,5,6,1,2,4,7].map(mask=>{
    const y=k.apply(h,indices.map(i=>mask&(1<<i)?k.mul('-1',local[i]):local[i]));
    onCurve(p,y);
    return makePoint(p,y);
  });
}
export function contactOctad(p:Pencil,q:V){
  requireThat(q.rank===4,'接触八点组需要光滑束成员');
  return Array.from({length:8},(_,i)=>rulingContact(p,q,i,false));
}
