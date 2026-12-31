import {Linear,diagonal,fail,tr,unit,world,zero,type Mat,type Row,type V,type Z} from './dynamics-linear.ts';
import {squareRoots} from './dynamics-central.ts';
import {compound,dual} from './klein-geometry.ts';
import {carrier} from './kummer-pencil.ts';
import {singularRoots} from './quartics-field.ts';
import {Ranges} from './ranges-math.ts';

export function joinForm(o:Linear,h:V){
  const a=o.mul(dual,compound(o,world(h)));
  return o.add(a,tr(a));
}

function quadratic(o:Linear,v:V):Mat{
  if(v.kind==='projectiveMap')return joinForm(o,v);
  return v.lineFamily?.quadratic??fail('需要二次线丛');
}

// Center D = J Q to remove the freedom to add a multiple of J. A Reye
// complex has three distinct eigenvalues, each repeated twice, with no
// Jordan parts. Newton's identities give its candidate minimal cubic
// t³ - p t - q. Its trace and second moment then force multiplicities 2.
function spectrum(o:Linear,form:Mat){
  const a=o.mul(dual,form),d=o.sub(a,unit(6,o.div(o.trace(a),'6')));
  const d2=o.mul(d,d),d3=o.mul(d,d2);
  const p=o.div(o.trace(d2),'4'),q=o.div(o.trace(d3),'6');
  if(!o.sub(o.sub(d3,o.scale(d,p)),unit(6,q)).flat().every(zero))return;
  const r=new Ranges(o.kernel);
  const delta=r.sub(r.mul('4',r.mul(p,r.mul(p,p))),r.mul('27',r.mul(q,q)));
  if(!zero(delta))return {d,p,q};
}

export function isReye(o:Linear,v:V){
  return !!spectrum(o,quadratic(o,v));
}

export function sameReye(o:Linear,x:V,y:V){
  const left=spectrum(o,quadratic(o,x));
  if(!left)return false;
  const right=spectrum(o,quadratic(o,y));
  return !!right&&o.proportional(left.d,right.d);
}

function roots(o:Linear,d:Mat,p:Z,q:Z):Row{
  const r=new Ranges(o.kernel);
  // A visible root in the current exact field leaves only a quadratic.
  // This also covers diagonal complexes with non-real coefficients.
  for(const a of ['0',...d.map((row,i)=>row[i])]){
    if(!zero(r.sub(r.mul(a,r.sub(r.mul(a,a),p)),q)))continue;
    const delta=r.sub(r.mul('4',p),r.mul('3',r.mul(a,a)));
    return [a,...squareRoots(o,delta).map(z=>r.mul('1/2',r.sub(z,a)))];
  }
  try{
    return singularRoots([r.neg(q),r.neg(p),'0','1']).map(s=>s.t);
  }catch(e){
    fail(e instanceof Error?e.message:'不能分离特征值','unsupported');
  }
}

export function reyeFrame(o:Linear,f:V){
  const form=quadratic(o,f);
  const {d,p,q}=spectrum(o,form)??fail('需要三个互异二重特征值的非退化 Reye 线丛');
  // Each two-dimensional kernel cuts Klein in two opposite edges.
  const pairs=roots(o,d,p,q).map(t=>{
    const m=o.sub(d,unit(6,t));
    if(o.rank(m)!==4)fail('特征空间维数未通过回代','unsupported');
    const family=o.call('Klein:KleinSection',[],m.flat()).lineFamily!;
    if(family.membersUnsupported||family.members.length!==2)
      fail('不能在当前精确数域分离一对对棱','unsupported');
    return family.members.map(l=>l.plucker);
  });
  if(pairs.length!==3)fail('未能分离三对对棱','unsupported');
  const vertices=pairs[0].flatMap(x=>pairs[1].map(y=>
    carrier(o,x,y,false)??fail('对棱未确定标架','unsupported')));
  const e=tr(vertices);
  if(o.rank(e)!==4)fail('恢复的标架退化','unsupported');
  const b=compound(o,e);
  if(![2,3].every(i=>pairs[2].some(edge=>o.proportional([edge],[tr(b)[i]]))))
    fail('第三对对棱未通过回代','unsupported');
  // The four recovered columns fix an order. In this order the equation
  // must reduce to p13 p24 - k p14 p23 modulo the Klein relation.
  const m=o.mul(tr(b),o.mul(form,b)),n=o.sub(m,o.scale(dual,m[0][5]));
  if(n.some((row,i)=>row.some((x,j)=>!zero(x)&&(i+j!==5||i===0||j===0)))||zero(n[1][4]))
    fail('特征四面体回代未通过','unsupported');
  const k=o.div(o.scale([[n[2][3]]],'-1')[0][0],n[1][4]);
  return {vertices,e,k};
}

// k(a-s)(b-c) = (a-c)(b-s), solved for the last eigenvalue.
export function fourthEigenvalue(o:Linear,k:Z,a:Z,b:Z,c:Z){
  const r=new Ranges(o.kernel),x=r.mul(k,r.sub(b,c)),y=r.sub(a,c),den=r.sub(x,y);
  if(!zero(den))return o.div(r.sub(r.mul(a,x),r.mul(b,y)),den);
}

export function reyeFromPair(o:Linear,f:V,x?:V,y?:V){
  const {e,k}=reyeFrame(o,f);
  const r=new Ranges(o.kernel);
  const create=(v:Row)=>{
    const h=o.map(o.mul(o.mul(e,diagonal(v)),o.inv(e)));
    if(!sameReye(o,h,f)||x&&y&&!o.proportional(o.mul(world(h),tr([x.coordinates!])),tr([y.coordinates!])))
      fail('恢复的射影变换未通过精确回代','unsupported');
    return h;
  };
  if(!x||!y){
    // At most two choices of c place the fourth eigenvalue at 0 or infinity.
    for(const c of ['3','4','5']){
      const d=fourthEigenvalue(o,k,'1','2',c);
      if(d&&!zero(d))return create(['1','2',c,d]);
    }
    fail('未能选出四个非零特征值','unsupported');
  }
  const columns=o.solve(e,tr([x.coordinates!,y.coordinates!]));
  if(columns.some(([a,b])=>zero(a)!==zero(b)))return false;
  const values=columns.map(([a,b])=>zero(a)?'0':o.div(b,a));
  const support=values.filter(v=>!zero(v));
  if(support.some((v,i)=>support.slice(0,i).some(w=>zero(r.sub(v,w)))))return false;
  // With only two or fewer ratios, infinitely many projective changes
  // of the spectrum preserve them. Three ratios determine the fourth.
  if(support.length<=2)return true;
  const last=values.findIndex(zero);
  // Double transpositions preserve the ordered cross ratio.
  const perm=[0,1,2,3].map(i=>i^(last<0?0:3^last));
  const [a,b,c]=perm.map(i=>values[i]);
  const s=fourthEigenvalue(o,k,a,b,c);
  if(!s||zero(s))return false;
  if(last<0&&!zero(r.sub(s,values[3])))return false;
  values[perm[3]]=s;
  return create(values);
}
