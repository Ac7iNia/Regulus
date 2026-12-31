import {changeVariables,encode,type Polynomial as P} from '@projective3d/library';
import {Linear,col,fail,matrix,scalar,tr,zero,type Row,type V} from './dynamics-linear.ts';
import {action,jacobian,rational,reduce,sparse,variables} from './birational-forms.ts';
import {affineChart,evaluateForms,local,raw,type Frame,type Steps} from './birational-map.ts';

function lines(frame:Frame){
  return frame.flatMap((a,i)=>frame.slice(i+1).map(b=>[a,b]));
}
export function index(x:Row[number],size:number){
  const n=Number(typeof x==='string'?x:x[1]==='0'?x[0]:'');
  if(!Number.isInteger(n)||n<1||n>size)fail('序号须为 1 至 '+size+' 的整数');
  return n-1;
}
export function member(o:Linear,chain:Steps,op:string,s:Row[number]){
  const [m]=chain;
  if(chain.length!==1||!('weights' in m))fail('按标架序号提取只适用于单个标准或加权 Cremona 变换','unsupported');
  const a=m.frame,n=a.length;
  if(op==='BasePoint'&&n===3)return o.point(a[index(s,n)]);
  if(op==='BaseLine'&&n===4)return o.line(tr(lines(a)[index(s,6)]));
  const opposite=a.filter((_,i)=>i!==index(s,n));
  if(op==='ExceptionalLine'&&n===3)return o.line(tr(opposite));
  if(op==='ExceptionalPlane'&&n===4)return o.plane(o.basis(opposite).flat());
  fail('平面变换有三个基点和三条例外直线, 空间变换有六条基线和四个例外平面');
}
export function locus(o:Linear,chain:Steps,base:boolean):V{
  const [m]=chain;
  if(chain.length===1&&'weights' in m){
    const a=m.frame;
    if(a.length===3&&base)return {kind:'list',points:[],list:{element:'point',items:a.map(p=>o.point(p))}};
    const blocks=base?lines(a):a.map((_,i)=>a.filter((_,j)=>i!==j));
    return {kind:'list',points:[],list:{element:'matrix',items:blocks.map(block=>matrix(tr(block)))}};
  }
  // In a general composed map return the defining system, not a list
  // claiming a complete irreducible decomposition. BaseLocus is the
  // original domain exclusion; the contracted divisor uses the reduced map.
  const {r,forms}=raw(o,chain);
  const f=base?forms:[jacobian(r,reduce(r,forms).forms)];
  const items=base||f[0].size>1||r.leading(f[0]).powers.some(k=>k)?[sparse(f)]:[];
  return {kind:'list',points:[],list:{element:'matrix',items}};
}
export function contraction(o:Linear,chain:Steps,x:V){
  const {r,frame,forms}=raw(o,chain);
  if(x.kind==='plane'&&frame.length!==4)fail('三角形变换的例外分量应为面内直线');
  const b=x.kind==='plane'?o.basis([x.coordinates!]):tr(x.points.slice(0,2));
  const restricted=r.fork(['a','b','c'].slice(0,b[0].length));
  const f=changeVariables(r,forms,restricted,action(restricted,local(o,frame,b),variables(restricted)));
  if(!f.some(p=>p.size))fail('对象全部落在基集');
  // A projective point image iff all coefficient columns are proportional.
  const key=f.find(p=>p.size)!.keys().next().value!;
  const target=f.map(p=>p.get(key)?.value);
  const i=target.findIndex(x=>x!==undefined);
  if(f.some((p,j)=>target[j]===undefined?p.size:restricted.sub(restricted.scale(p,target[i]!),
    restricted.scale(f[i],target[j]!)).size))fail('对象在定义域内未收缩为一点');
  return o.point(o.mul(tr(frame),col(target.map(q=>q?encode(q):'0'))).flat());
}

function center(o:Linear,chain:Steps,p:V){
  const {r,frame,forms}=raw(o,chain),v=local(o,frame,col(p.coordinates!)).flat();
  const x=o.scale([v],o.div('1',v.find(z=>!zero(z))!))[0];
  if(!evaluateForms(o,forms,x).every(zero))fail('请选择原始变换的基点');
  return {r,frame,forms,x};
}
export function blowup(o:Linear,chain:Steps,p:V,op:string,s:Row){
  const {r,frame,forms,x}=center(o,chain,p),n=x.length-1;
  const {chart,source}=affineChart(r,x,s.length?index(s[0],n):0);
  const total=changeVariables(r,forms,chart,source);
  const order=Math.min(...total.flatMap(f=>[...f.values()].map(t=>t.powers[0])));
  if(op==='BlowupOrder')return scalar(order);
  if(op==='TotalTransform')return sparse(total);
  // Saturate the coordinate tuple by the local exceptional divisor r=0.
  // Other forbidden components, including strict transforms of base lines,
  // stay in the chart. One blowup need not resolve the map.
  const strict=total.map(f=>{
    const q:P=new Map();
    for(const {powers,value} of f.values())chart.append(q,[powers[0]-order,...powers.slice(1)],value);
    return q;
  });
  if(op==='BlowupTransform')return sparse(strict);
  if(s.length!==n+1)fail('片号后输入径向参数及 '+(n-1)+' 个方向参数');
  const y=evaluateForms(o,op==='Blowup'?strict:source,s.slice(1));
  if(y.every(zero))fail('局部片内仍有基点, 此方向尚未解消');
  return o.point(o.mul(tr(frame),col(y)).flat());
}
export function directional(o:Linear,chain:Steps,p:V,l:V){
  const {r,frame,forms,x}=center(o,chain,p);
  const v=l.points.slice(0,2);
  if(o.rank([...v,p.coordinates!])!==2)fail('方向直线须经过指定基点');
  const b=tr(local(o,frame,tr(v))).find(row=>o.rank([row,x])===2)!;
  const line=r.fork(['s']),s=line.variable(0);
  const input=x.map((a,i)=>line.sum(line.scalar(rational(a)),line.scale(s,rational(b[i]))));
  const f=changeVariables(r,forms,line,input);
  if(!f.some(p=>p.size))fail('指定直线包含于基集');
  const order=Math.min(...f.flatMap(g=>[...g.values()].map(t=>t.powers[0])));
  const result=f.map(g=>g.get(String(order))?.value);
  return o.point(o.mul(tr(frame),col(result.map(v=>v?encode(v):'0'))).flat());
}
