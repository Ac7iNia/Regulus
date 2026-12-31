import type {GeometryValue as Value} from '@projective3d/contracts';
import {compute} from '@projective3d/library';
import {axes} from '../singular-polynomial.ts';
import {requireRange,zero,type V} from './ranges-math.ts';
import {LineCharts,type Chart,type Congruence} from './focal-charts.ts';

type Jet={x:V;u:V;v:V};
const matrix=(entries:readonly V[]):Value=>({kind:'matrix',points:[],matrix:{entries,dimension:0}});

function jet(k:LineCharts,p:Chart,u:string,v:string):Jet{
  const powers=[['1',u],['1',v]];
  const at=(i:number,j:number)=>{
    const row=powers[i];
    while(row.length<=j)row.push(k.f.mul(row.at(-1)!,row[1]));
    return row[j];
  };
  const x:string[]=[],du:string[]=[],dv:string[]=[];
  for(const r of p){
    let y='0',a='0',b='0';
    for(const {powers:[i,j],coefficient:c} of r){
      const s=at(0,i),t=at(1,j);
      y=k.f.add(y,k.f.mul(c,k.f.mul(s,t)));
      if(i)a=k.f.add(a,k.f.mul(k.f.mul(c,String(i)),k.f.mul(at(0,i-1),t)));
      if(j)b=k.f.add(b,k.f.mul(k.f.mul(c,String(j)),k.f.mul(s,at(1,j-1))));
    }
    x.push(y);du.push(a);dv.push(b);
  }
  return {x,u:du,v:dv};
}

function fibre(k:LineCharts,c:Congruence,member:Value|undefined,args:readonly string[]){
  const input=member?.congruence?.member;
  if(member&&!input)throw Error('请用 CongruenceLine 指定参数成员, 或直接输入 u, v');
  const uv=input??[k.f.real(args[0]),k.f.real(args[1])] as const;
  const st=c.secant?[k.f.add(...uv),k.f.mul(...uv)] as const:uv;
  const a=jet(k,c.a,...st),b=jet(k,c.b,...st);
  requireRange(!c.normal||!zero(a.x[3]),'无穷远点没有欧氏法线');
  const line=k.wedge(a.x,b.x);
  requireRange(!line.every(zero),'参数处无法确定母线');
  if(member){
    const src=member.congruence!;
    requireRange(src.normal===c.normal&&src.secant===c.secant&&
      (src.a===c.a&&src.b===c.b||JSON.stringify([src.a,src.b])===JSON.stringify([c.a,c.b]))
      &&k.same(line,k.vector(member)),'所选直线不是该参数线汇的成员');
  }
  return {a,b,line,uv};
}

// Existing linear line congruences also admit arbitrary members including
// intersections at infinity. Recenter a local chart on the two intersections.
function linearFibre(k:LineCharts,axes:readonly {plucker:V}[],member:Value){
  const [a,b]=axes.map(({plucker},i)=>{
    const axis=k.value('line',plucker);
    const p=k.meet(axis,member).coordinates!;
    const [x,y]=axis.points;
    const [s,t]=k.coordinates([x,y],p);
    const infinitary=zero(s),z=k.scale(k.inverse(infinitary?t:s),p);
    const diff=infinitary?k.scale('-1',x):y,constant=['0','0','0','0'];
    return {x:z,u:i?constant:diff,v:i?diff:constant};
  });
  const line=k.wedge(a.x,b.x);
  requireRange(k.same(line,k.vector(member)),'所选直线不是此线汇的成员');
  return {a,b,line,uv:['0','0'] as const};
}

export function evaluateFibre(k:LineCharts,cmd:string,values:readonly Value[],args:readonly string[]):Value{
  const [family,member]=values;
  const f=family.lineFamily;
  const c=member&&f?.type==='congruence'&&f.axes.length===2&&!f.degenerate?null:k.chartOf(family);
  const {a,b,line,uv}=c?fibre(k,c,member,args):linearFibre(k,f!.axes,member);
  if(cmd==='CongruenceLine'&&c)return {...k.value('line',line),extent:'line',congruence:{...c,member:uv}};

  // The tangent vectors live in Hom(line, world/line). The focal quadratic
  // is det[A B (s Au+t Bu) (s Av+t Bv)] with no affine normalization.
  const minor=(x:V,y:V)=>k.klein(line,k.wedge(x,y));
  const a0=minor(a.u,a.v),b0=k.add(minor(a.u,b.v),minor(b.u,a.v)),c0=minor(b.u,b.v);
  if(cmd==='FocalPolynomial')return matrix([[a0,b0,c0]]);
  const delta=k.sub(k.mul(b0,b0),k.mul('4',k.mul(a0,c0)));
  if([a0,b0,c0].every(zero)){
    const motion=(i:'u'|'v')=>k.plus(k.wedge(a[i],b.x),k.wedge(a.x,b[i]));
    const du=motion('u'),dv=motion('v');
    requireRange(!k.wedge(k.wedge(line,du),k.wedge(line,dv)).every(zero),'线汇参数退化, 两个参数方向不独立');
    throw Error('焦点方程恒零, 整条母线为焦集');
  }
  if(cmd==='FocalDiscriminant'){
    const exact=k.real(delta);
    const {approximation}=compute(k.kernel,{protocolVersion:1,op:'real',source:exact}) as {approximation:number|null};
    return {kind:'scalar',points:[],scalar:{dimension:0,exact,approximation}};
  }
  const branch=k.branch(args.at(-1)!);
  const root=k.mul(branch===1?'1':'-1',k.root(delta));
  // Use complementary homogeneous roots when the nominal numerator and
  // denominator both vanish, including double roots at infinity.
  let s=k.mul('2',c0),t=k.sub(root,b0);
  if(zero(s)&&zero(t)){s=k.neg(k.add(b0,root));t=k.mul('2',a0);}
  const blend=(i:keyof Jet)=>k.plus(k.scale(s,a[i]),k.scale(t,b[i]));
  const u=blend('u'),v=blend('v');
  requireRange(![s,t].every(zero)&&zero(minor(u,v)),'焦点方程回代失败');
  if(cmd==='FocalPoint')return {...k.value('point',blend('x')),multiplicity:zero(delta)?2:1};

  // Columns are coefficients of planes containing the given line and
  // a first derivative. Their proportionality gives a torsal direction.
  const equations=(x:V)=>k.basis(4).map(e=>minor(x,e));
  const p=equations(u),q=equations(v);
  const i=axes.findIndex(j=>!zero(p[j])||!zero(q[j]));
  requireRange(i>=0,'焦平面和可展方向不唯一');
  if(cmd==='FocalPlane')return k.value('plane',zero(p[i])?q:p);
  const direction=k.scale(k.inverse(zero(q[i])?k.neg(p[i]):q[i]),[q[i],k.neg(p[i])]);
  return matrix(direction.map(t=>[t]));
}
