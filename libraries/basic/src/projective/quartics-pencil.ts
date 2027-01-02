import type {Equation,GeometryValue as V,KernelPort} from '@projective3d/contracts';
import {worldEquation} from '@projective3d/library';
import {field,real,indices,matrix,point,requireThat,transpose,zero,type Matrix,type Root,type Row} from './quartics-field.ts';
import {pencilRoots} from './quartics-roots.ts';

const powers=['2000','0200','0020','0002','1100','1010','1001','0110','0101','0011'];
function coefficients(e:Equation){
  requireThat(e.degree===2,'需要两个二次曲面的交线');
  const terms=worldEquation(e).terms;
  return powers.map(key=>terms.find(t=>t.powers.join('')===key)?.coefficient??'0');
}
function create(kernel:KernelPort,f:Row,g:Row){
  const k=field(kernel);
  const i=f.findIndex(z=>!zero(z));
  const j=g.findIndex((z,j)=>!zero(k.det([[f[i],g[i]],[f[j],z]])));
  requireThat(j>=0,'两个二次曲面必须线性独立');
  const a=k.form(f),b=k.form(g),d=k.discriminant(a,b);
  const invariants=k.invariants(d);
  function smooth(){
    requireThat(!zero(invariants.delta),'基曲线奇异, 需要光滑椭圆四次曲线');
  }
  function member([s,t]:Row){
    requireThat(s!==undefined&&t!==undefined&&!(zero(s)&&zero(t)),'两个束参数不能同时为零');
    return k.call('QuadricForm',[],k.lin(s,f,t,g));
  }
  // A real pencil may be presented by two nonreal generators. Its unique
  // basis with the two pivot columns equal to I is fixed by conjugation
  // precisely when the row span descends to the reals. Keep the ordered
  // originals for all commands whose parameters refer to the given basis.
  function realMembers(){
    const isReal=(row:Row)=>row.every(z=>real(z)!==undefined);
    if(isReal(f)&&isReal(g))return [member(['1','0']),member(['0','1'])];
    const pair=k.mat('MatrixInverse',[[f[i],f[j]],[g[i],g[j]]]).map(member);
    return pair.every(q=>isReal(q.coefficients!))?pair:undefined;
  }
  function through(p:Row){
    const x=k.pair(p,a,p),y=k.pair(p,b,p);
    requireThat(!zero(x)||!zero(y),'基点通过束中每个成员, 无法确定唯一成员');
    return member([y,k.mul('-1',x)]);
  }
  let roots:Root[]|undefined;
  function root(i:number){
    roots??=pencilRoots(k,d,f,g);
    requireThat(roots[i],'奇异成员序号越界');
    return roots[i];
  }
  function singular(i:number){
    const {s,t}=root(i),q=member([s,t]);
    requireThat(q.rank!==undefined&&q.rank<4,'奇异成员未通过秩检验');
    return q;
  }
  function vertex(i:number){
    const q=singular(i);
    requireThat(q.rank===3,'奇异子空间不是唯一顶点, 请用 SingularSpace 取核空间');
    return point(transpose(k.call('SingularSpace',[q]).matrix!.entries)[0]);
  }
  function buildFrame(){
    smooth();
    const vertices=indices.map(vertex),h=transpose(vertices);
    requireThat(!zero(k.det(h)),'四个锥顶未构成标架');
    function diagonal(q:Matrix){
      const m=k.product(vertices,k.product(q,h));
      requireThat(m.every((row,i)=>row.every((x,j)=>i===j||zero(x))),'公共自极标架回代失败');
      return indices.map(i=>m[i][i]);
    }
    const x=diagonal(a),y=diagonal(b);
    const brackets=indices.map(i=>indices.map(j=>k.det([[x[i],y[i]],[x[j],y[j]]])));
    const weights=indices.map(i=>brackets[i].reduce((s,t,j)=>i===j?s:k.mul(s,t),'1' as Row[number]));
    requireThat(!weights.some(zero),'二次曲面束有重根');
    return {vertices,h,x,y,brackets,weights};
  }
  let chart:ReturnType<typeof buildFrame>|undefined;
  const frame=()=>chart??=buildFrame();
  function contains(q:V){
    const c=q.coefficients!;
    const [s,t]=k.apply(k.mat('MatrixInverse',[[f[i],g[i]],[f[j],g[j]]]),[c[i],c[j]]);
    requireThat(k.lin('1',k.lin(s,f,t,g),'-1',c).every(zero),'所选二次曲面不在束中');
  }
  function sign(i:number){
    const {h}=frame();
    const negative=i<4?[i]:[0,i-3];
    const signs=indices.map(r=>indices.map(c=>c===r?negative.includes(r)?'-1':'1':'0'));
    return k.call('TransformMap',[matrix(k.product(k.product(h,signs),k.mat('MatrixInverse',h)))]);
  }
  return {k,f,g,a,b,d,invariants,realMembers,smooth,through,member,root,singular,vertex,frame,contains,sign};
}
export type Pencil=ReturnType<typeof create>;
const cache=new WeakMap<V,WeakMap<V,Pencil>>();
export function pencil(kernel:KernelPort,a:V,b?:V){
  const key=b??a;
  const found=cache.get(a)?.get(key);
  if(found)return found;
  const rows=b?[a.coefficients!,b.coefficients!]:a.quadricSystem?.basis??a.quarticBasis??a.equations?.map(coefficients);
  requireThat(rows?.length===2&&rows.every(row=>row?.length===10),'需要二次曲面束或两个二次曲面的交线');
  const p=create(kernel,rows[0],rows[1]);
  if(!cache.has(a))cache.set(a,new WeakMap());
  cache.get(a)!.set(key,p);
  return p;
}
