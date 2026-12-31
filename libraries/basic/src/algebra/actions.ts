import {inducedOperation,naturalPermutation} from './orbitOperations.ts';
import type {AlgebraTool,AlgebraValue} from './types.ts';
import {construct} from './structures.ts';
import {one,zero,scalarValue,scalar} from './scalar.ts';

const action={label:'群作用',accept:['action']};
const point={label:'点编号',example:'1'};
export const actionTools:AlgebraTool[]=[
  {id:'Action',label:'自然置换作用',kind:'action',prefix:'A',params:[{label:'群',accept:['group']}]},
  {id:'Orbit',label:'轨道',kind:'orbit',prefix:'O',params:[action,point]},
  {id:'Stabilizer',label:'稳定子',kind:'stabilizer',prefix:'H',params:[action,point]},
  {id:'Representation',label:'置换表示矩阵',kind:'matrix',prefix:'P',params:[action,{label:'群元素',accept:['element']}]},
];

type Group=AlgebraValue & {
  kind:'group';family:'cyclic'|'symmetric'|'alternating';n:number;size:number;
  step?:number;generator?:number[];
};
const maxEntries=1024;
function permutation(p:unknown,n:number):number[]{
  if(!Array.isArray(p)||p.length!==n||new Set(p).size!==n||Array.from(p).some(i=>!Number.isInteger(i)||i<1||i>n)){
    throw new Error('置换的像无效');
  }
  return p;
}

// Validate the finite model before using its order in orbit-stabilizer.
// All supported permutation degrees have factorials below MAX_SAFE_INTEGER.
function finiteGroup(value:unknown):Group{
  const g=value as Group;
  if(g?.kind!=='group')throw new Error('请选择群');
  const {family,n,size,generator,step}=g;
  if(family!=='cyclic'&&family!=='symmetric'&&family!=='alternating'){
    throw new Error('需要具体的循环群, 对称群, 交错群或其支持的子群');
  }
  if(!Number.isSafeInteger(n)||n<1||!Number.isSafeInteger(size)||size<1)throw new Error('群的阶或次数无效');
  if(family==='cyclic'){
    const d=step??1;
    if(n>1000000||!Number.isInteger(d)||d<1||d>n||size*d!==n||generator!==undefined){
      throw new Error('循环群或子群数据无效');
    }
  }else{
    if(n>12||step!==undefined)throw new Error('置换群次数或子群数据无效');
    if(generator!==undefined){
      const p=permutation(generator,n);
      const member=construct('Element',[g,JSON.stringify(p)]);
      if(construct('Order',[member]).display!==String(size))throw new Error('生成元与子群阶不符');
    }else{
      const id=family==='symmetric'?'SymmetricGroup':'AlternatingGroup';
      if(construct(id,[String(n)]).size!==size)throw new Error('置换群的阶无效');
    }
  }
  return g;
}

function naturalAction(group:Group):AlgebraValue{
  const {n}=group;
  const detail=group.family==='cyclic'?'平移作用, 编号 k 对应剩余类 k - 1':'自然置换作用';
  return {kind:'action',group,n,display:group.display+' ↷ [1, '+n+']',detail};
}

function pointIndex(raw:unknown,n:number){
  if(typeof raw!=='string'||raw.length>16384||!/^\d+$/.test(raw.trim())||Number(raw)<1||Number(raw)>n){
    throw new Error('点编号应为 1 至 '+n+' 的整数');
  }
  return Number(raw);
}

// Restrict translations to the given subgroup, keeping the original n
// letters. Stabilizers need no orbit allocation even for very large n.
function pointStudy(group:Group,a:AlgebraValue,k:number,stabilizer:boolean):AlgebraValue{
  const {family,n,generator}=group;
  let size:number,points:number[]=[];
  if(family==='cyclic'){
    size=group.size;
    if(!stabilizer){
      if(size>maxEntries)throw new Error('轨道展开上限为 '+maxEntries+' 个点');
      const d=group.step??1,start=(k-1)%d+1;
      points=Array.from({length:size},(_,i)=>start+i*d);
    }
  }else if(generator){
    // A cyclic subgroup orbit is the single cycle containing k.
    let j=k;
    do{
      points.push(j);
      j=generator[j-1];
    }while(j!==k);
    size=points.length;
    points.sort((x,y)=>x-y);
  }else{
    // A_n is transitive for n >= 3. A_1 and A_2 both act trivially.
    points=family==='alternating'&&n<3?[k]:Array.from({length:n},(_,i)=>i+1);
    size=points.length;
  }
  if(!stabilizer)return {kind:'orbit',action:a,point:k,points,size,display:'{'+points.join(', ')+'}'};
  if(group.size%size!==0)throw new Error('轨道长度与群阶不相容');
  const order=group.size/size,condition=family==='cyclic'?'g = 0':'g('+k+') = '+k;
  return {kind:'stabilizer',action:a,point:k,size:order,condition,display:'Stab('+k+')',detail:condition+', 阶 '+order};
}

function representation(group:Group,element:AlgebraValue):AlgebraValue{
  const {n}=group;
  if(n*n>maxEntries)throw new Error('置换表示矩阵上限为 32 阶');
  if(element?.kind!=='element'||!element.owner)throw new Error('请选择群元素');
  if(element.permutation!==undefined){
    if(!Array.isArray(element.permutation)||element.permutation.length>12)throw new Error('置换的像无效');
  }else if(!Array.isArray(element.entries)||element.entries.length!==1||!element.entries[0]){
    throw new Error('群元素数据无效');
  }
  // The identity map reuses the structure library's stable owner checks,
  // ancestry checks and subgroup membership checks, including after reload.
  const member=construct('Apply',[construct('IdentityMap',[group]),element]);
  let images:number[];
  if(group.family==='cyclic'){
    if(!Array.isArray(member.entries)||member.entries.length!==1)throw new Error('需要循环群元素');
    const [[x,d],[imaginary]]=scalar(member.entries[0]);
    if(d!==1n||imaginary||x<0n||x>=BigInt(n))throw new Error('循环群代表元无效');
    images=Array.from({length:n},(_,j)=>(j+Number(x))%n+1);
  }else images=permutation(member.permutation,n);
  // Column j is the image of basis vector e_j, so P(gh) = P(g)P(h).
  const entries=Array.from({length:n},(_,i)=>images.map(k=>scalarValue(k===i+1?one:zero)));
  const display='['+entries.map(row=>'['+row.map(x=>x.display).join(',')+']').join(',')+']';
  return {kind:'matrix',entries,display};
}

export function constructAction(id:string,args:(string|AlgebraValue)[]):AlgebraValue{
  const tool=actionTools.find(t=>t.id===id);
  if(!tool||args.length!==tool.params.length)throw new Error('未知群作用操作或参数数量不符');
  const [a,b]=args;
  if(id==='Action'&&typeof a!=='string'&&a?.family==='permutation')return naturalPermutation(a);
  if(id==='Action')return naturalAction(finiteGroup(a));
  if(!a||typeof a==='string'||a.kind!=='action')throw new Error('请选择群作用');
  if(a.family==='induced')return inducedOperation(id,a,b);
  const group=finiteGroup(a.group);
  if(a.n!==group.n)throw new Error('群作用的次数已变化, 请重新计算');
  if(id==='Representation'){
    if(typeof b==='string')throw new Error('请选择群元素');
    return representation(group,b);
  }
  return pointStudy(group,a,pointIndex(b,group.n),id==='Stabilizer');
}
