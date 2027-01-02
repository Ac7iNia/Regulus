import type {GeometryValue,KernelPort} from '@projective3d/contracts';
import {pencil,type Pencil} from './quartics-pencil.ts';
import {matrix,requireThat,zero,type Row} from './quartics-field.ts';

const complexNames={'1111':'四单点型','211':'单切型','22':'双切型','31':'密切型','4':'超密切型'};
const names={I:'四曲型',Ia:'椭圆型',Ib:'双曲椭圆型',II:'双曲抛物型',IIa:'椭圆抛物型',
  III:'双抛物型',IIIa:'共轭双抛物型',IV:'双曲密切型',V:'超密切抛物型'};
type Partition=keyof typeof complexNames;
type RealType=keyof typeof names;
const types:Record<Partition,Partial<Record<number,RealType>>>={
  '1111':{4:'I',2:'Ib',0:'Ia'},'211':{3:'II',1:'IIa'},'22':{2:'III',0:'IIIa'},'31':{2:'IV'},'4':{1:'V'}
};

// Classify over C without extracting a single root. Change parameter so
// det(B) != 0 before differentiating, including a repeated root at infinity.
export function infinitySection(p:Pencil){
  p.smooth();
  const {k}=p,{add,sub,mul,div,det}=k;
  const A=p.a.slice(0,3).map(row=>row.slice(0,3)),B=p.b.slice(0,3).map(row=>row.slice(0,3));
  const form=(s:Row[number],t:Row[number])=>A.map((row,i)=>k.lin(s,row,t,B[i]));
  const a=det(A),d=det(B),plus=det(form('1','1')),minus=det(form('1','-1'));
  const b=sub(div(sub(plus,minus),'2'),d),c=sub(div(add(plus,minus),'2'),a);
  const coefficients=[a,b,c,d];
  const j=['0','1','-1','2'].find(s=>!zero(det(form(s,'1'))));
  requireThat(j!==undefined,'无穷远截面含公共分量');
  // det(A+t(B+jA)) = a + e t + f t² + g t³
  const e=add(b,mul('3',mul(j,a))),f=add(c,mul(j,add(mul('2',b),mul('3',mul(j,a))))),g=det(form(j,'1'));
  const h=sub(mul(f,f),mul('3',mul(g,e)));
  const l=sub(mul('9',mul(g,a)),mul(f,e));
  const m=sub(mul(e,e),mul('3',mul(f,a)));
  let partition:Partition='1111';
  if(zero(sub(mul('4',mul(h,m)),mul(l,l)))){
    const triple=zero(h);
    const t=triple?div(f,mul('-3',g)):div(l,mul('2',h));
    const q=form(add('1',mul(t,j)),t);
    requireThat(zero(det(q)),'重根回代失败');
    const rank=Number(k.call('MatrixRank',[matrix(q)]).measure!.value[0]);
    requireThat(rank===1||rank===2,'退化截面秩未认证');
    partition=triple?(rank===1?'4':'31'):(rank===1?'22':'211');
  }
  return {coefficients,partition};
}

export function affineQuartic(v:GeometryValue,kernel:KernelPort,directions?:readonly {real:boolean;multiplicity:number}[]){
  const p=pencil(kernel,v),{coefficients,partition}=infinitySection(p);
  const {cube,delta}=p.invariants,j=p.k.div(p.k.mul('1728',cube),delta);
  let realType:RealType|undefined;
  if(directions&&v.equations?.length===2){
    const key=directions.map(d=>d.multiplicity).sort((a,b)=>b-a).join('');
    requireThat(key===partition,'无穷远点重数与限制三次式不一致');
    realType=types[partition][directions.filter(d=>d.real).length];
    requireThat(realType,'无穷远点实性未通过共轭校验');
  }
  return {partition,realType,label:(realType?names[realType]:complexNames[partition])+'椭圆四次曲线',
    discriminant:p.d,section:coefficients,j};
}
