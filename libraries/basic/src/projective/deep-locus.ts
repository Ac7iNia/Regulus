import {curveAction} from './plane-action.ts';
import {Ring,coefficient,eliminateIdeal,equationsOf,withRingBudget} from '@projective3d/library';
import {Linear,fail,scalar,tr,unit,world,type Mat,type V,type Z} from './dynamics-linear.ts';
import {normalize} from './dynamics-action.ts';

function rational(z:Z){
  const [a,b]=typeof z==='string'?[z,'0']:z;
  if(b!=='0'||!/^[-+]?\d+(?:\/\d+)?$/.test(a))fail('闭包周期需要有理实系数','unsupported');
  return coefficient(a);
}
const names=['x','y','z','w'];
type P=ReturnType<Ring['term']>;
function combine(r:Ring,p:Mat,basis:P[]){
  return p.map(row=>row.reduce((s,a,j)=>r.sum(s,r.scale(basis[j],rational(a))),r.scalar([0n,1n])));
}

// Eliminate parameters and the scale from X = t F(u,v) to recover the
// homogeneous ideal of the *closure*. Base parameters add only the cone
// vertex. Neither draw bounds nor a chosen parametrization enter the test.
function parameterIdeal(o:Linear,m:NonNullable<V['parameterMap']>){
  const r=new Ring(['s','u','v',...names]),s=r.variable(0);
  const fields=m.polynomials.map(ts=>{
    const p=r.scalar([0n,1n]);
    for(const t of ts)r.append(p,[0,...t.powers,0,0,0,0],rational(t.coefficient));
    return p;
  });
  if(fields.length===3&&!m.frame&&!m.homogeneous)fields.push(r.scalar());
  if(fields.length!==4||fields.every(p=>!p.size))fail('无法确定参数化的齐次列','unsupported');
  const a=m.frame?combine(r,tr(m.frame.map(v=>o.scale([v],o.div('1',v[3]))[0])),fields):fields;
  const graph=a.map((p,i)=>r.sub(r.variable(i+3),r.mul(s,p)));
  return eliminateIdeal(r,graph,[0,1,2]).forms;
}
function invariantTest(o:Linear,x:V){
  const r=new Ring(names,'grevlex');
  const ideal=x.parameterMap?parameterIdeal(o,x.parameterMap):equationsOf(x).map(e=>{
    const p=r.scalar([0n,1n]);
    for(const t of e.terms)r.append(p,[...t.powers],rational(t.coefficient));
    return p;
  });
  if(!ideal.length||ideal.every(p=>!p.size))fail('所选曲线或曲面没有可核证的定义理想','unsupported');
  const basis=r.basis(ideal);
  return (h:Mat)=>{
    const linear=combine(r,h,names.map((_,i)=>r.variable(i))),powers=linear.map(y=>[r.scalar(),y]);
    // Degreewise finite dimensions and invertibility turn inclusion
    // into equality. A nonzero remainder in the full basis rules it out.
    return basis.every(f=>{
      let q=r.scalar([0n,1n]);
      for(const t of f.values()){
        let p=r.scalar(t.value);
        t.powers.forEach((n,i)=>{
          const v=powers[i];
          while(v.length<=n)v.push(r.mul(v.at(-1)!,linear[i]));
          if(n)p=r.mul(p,v[n]);
        });
        q=r.sum(q,p);
      }
      return !r.divide(q,basis).r.size;
    });
  };
}

export function period(o:Linear,h:V,x:V,max:number,check=false){
  return withRingBudget(()=>{
    const closes=invariantTest(o,x);
    h=curveAction(o,h);
    let p:Mat=unit();
    for(let n=1;n<=max;n++){
      p=normalize(o,o.mul(world(h),p));
      if(o.identity(p)||closes(p))return scalar(n);
    }
    return check?scalar(false):fail('在给定轮数内未能认证周期','unsupported');
  });
}
