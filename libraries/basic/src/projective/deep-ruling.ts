import {entries,matrix,minus,mul,normalized,product,scalar,trim,type Poly} from './biforms-field.ts';
import {fail,matrix as coefficients,zero,scalar as index,type V} from './dynamics-linear.ts';
import type {Pencil} from './quartics-pencil.ts';
import {rulingContact,rulingImage} from './quartics-geometry.ts';

export function center(p:Pencil,q:V){
  p.smooth();p.contains(q);
  if(q.rank!==3)fail('只有秩三锥面具有唯一的母线对合中心');
  return p.k.call('HomogeneousPoint',[],p.k.call('SingularSpace',[q]).matrix!.entries.map(row=>row[0]));
}
export function contacts(p:Pencil,q:V,branch:number):V{
  const items=Array.from({length:4},(_,i)=>rulingContact(p,q,4*branch+i,false));
  return {kind:'list',points:[],list:{element:'point',items}};
}
export function secantMember(p:Pencil,x:V,y:V,family:boolean){
  p.smooth();
  const {a,b,k}=p,u=x.coordinates!,v=y.coordinates!;
  for(const m of [a,b])for(const z of [u,v])
    if(!zero(k.pair(z,m,z)))fail('两点必须在指定的椭圆四次曲线上');
  const s=k.pair(u,b,v),t=k.mul('-1',k.pair(u,a,v));
  if(zero(s)&&zero(t))fail('重合的点不能确定割线');
  const q=p.member([s,t]);
  if(!zero(k.pair(u,k.form(q.coefficients!),v)))fail('割线与二次曲面关联回代失败','unsupported');
  if(!family)return q;
  for(let i=0;i<(q.rank===3?1:2);i++){
    const image=rulingImage(p,q,x,i).coordinates!;
    if(k.mat('MatrixKernel',v.map((z,j)=>[z,image[j]]))[0].length===1)return index(i+1);
  }
  fail('割线无法认证所属母线族','unsupported');
}

const scale=(f:Poly,n:number)=>f.map(c=>mul(c,scalar(n)));
const derivative=(f:Poly)=>f.slice(1).map((c,i)=>mul(c,scalar(i+1)));

// In the double cover of the pencil, the given cone is the branch
// point O at infinity. A ruling at Q and the cone's ruling compose to
// translation by Q-O up to sign. Return after n such steps is equivalent
// to a section of L(n O) vanishing to order n at Q. At finite nonbranch
// points use the jet determinant in t for the basis 1,t,...,y,ty with
// pole weights 2,3 on y²=D(t). Finite branch points return for even n.
export function rulingPolynomial(p:Pencil,f:V,g:V,n:number){
  p.smooth();p.contains(f);p.contains(g);
  if(n<2)fail('闭合轮数至少为 2');
  if(f.rank!==3)fail('第一成员必须是秩三锥面');
  const d=p.k.discriminant(p.k.form(g.coefficients!),p.k.form(f.coefficients!));
  if(!zero(d[4])||zero(d[3]))fail('需要同一光滑束的两个独立成员');
  const [D]=entries(coefficients([d.slice(0,4)]));
  const first=derivative(D);
  // v[k] = 2^k y^(2k-1) d^k y/dt^k. For n=3,4 the remaining jet
  // determinant is a single derivative. For n=5 it is the 2x2 minor
  // of y,ty in orders three and four, giving 4*y'''² - 3*y''*y''''.
  const v=[D,first];
  for(let k=1;k<n-1;k++)
    v.push(minus(scale(product(D,derivative(v[k])),2),scale(product(first,v[k]),2*k-1)));
  const form=trim(n===2?D:n===3?v[2]:n===4?product(D,v[3]):
    minus(scale(product(v[3],v[3]),4),scale(product(v[2],v[4]),3)));
  const expected=[0,0,3,4,9,12][n];
  if(form.length!==expected+1)fail('判别式未通过次数校验','unsupported');
  return matrix(normalized([form]));
}
