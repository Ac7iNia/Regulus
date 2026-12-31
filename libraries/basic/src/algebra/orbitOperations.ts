import type {HomogeneousInput} from '@projective3d/contracts';
import {barycentricColumn} from './coordinates.ts';
import {construct} from './structures.ts';
import {compose,even,symmetric,alternating} from './permutations.ts';
import {binary,isZero,parseReal,zero,one,scalarValue,type Scalar} from './scalar.ts';
import type {AlgebraValue as Value} from './types.ts';

export const orbitCommands=new Set([
  'SymmetryGroup','RotationGroup','VertexAction','EdgeAction','FaceAction','LineAction',
  'FiniteAction','PermutationRepresentation','ImageMatrix','OrbitKernel','Invariants','StabGroup'
]);
type Row={source:number[];image:number[]};
type Model=Value&{family:'induced';group:Value;n:number;table:Row[]};
const range=(n:number)=>Array.from({length:n},(_,i)=>i+1);
const identity=(p:number[])=>p.every((v,i)=>v===i+1);
function ensure(ok:unknown,reason:string):asserts ok{
  if(!ok)throw new Error(reason);
}
function squaredDistances(vertices:HomogeneousInput[]){
  // Check rank, affine weights and reality before comparing the six lengths.
  barycentricColumn(vertices[0],vertices);
  const points=vertices.map(v=>{
    const p=v.map((z):Scalar=>typeof z==='string'?[parseReal(z),zero[1]]:[parseReal(z[0]),parseReal(z[1])]);
    return p.slice(0,3).map(x=>binary('/',x,p[3]));
  });
  return points.map(a=>points.map(b=>a.reduce((sum,x,i)=>{
    const d=binary('-',x,b[i]);
    return binary('+',sum,binary('*',d,d));
  },zero)));
}
export function explicitGroup(perms:number[][],parent?:Value):Value{
  ensure(perms.length>0,'未找到单位元');
  const n=perms[0].length;
  return {kind:'group',family:'permutation',n,size:perms.length,permutations:perms,...parent&&{parent},
    display:'⟨'+perms.length+' 个置换⟩',detail:'阶 '+perms.length};
}
export function symmetry(column:Value,positive:boolean):Value{
  ensure(column.kind==='matrix'&&Array.isArray(column.vertices)&&column.vertices.length===4,'请选择关联四面体的重心坐标');
  const d=squaredDistances(column.vertices);
  const permutations=symmetric.filter(p=>(!positive||even(p))&&d.every((row,i)=>row.every((x,j)=>
    isZero(binary('-',x,d[p[i]-1][p[j]-1])))));
  const regular=permutations.length===(positive?12:24);
  const group=regular?construct(positive?'AlternatingGroup':'SymmetricGroup',['4']):explicitGroup(permutations);
  return {...group,regular,frameId:column.frameId,
    detail:(regular?'正四面体':'非正四面体')+' / '+(positive?'保向等距群':'等距群')+'阶 '+permutations.length};
}
export function elements(g:Value):number[][]{
  ensure(g.kind==='group','请选择群');
  if(g.family==='permutation'&&Array.isArray(g.permutations))return g.permutations;
  const n=Number(g.n);
  if(g.family==='cyclic'){
    const step=Number(g.step??1);
    ensure(Number(g.size)<=1024,'枚举上限为 1024 个元素');
    return range(Number(g.size)).map(i=>[(i-1)*step]);
  }
  ensure(g.family==='symmetric'||g.family==='alternating','需要具体置换群或循环群');
  if(Array.isArray(g.generator)){
    const list=[range(n)];
    for(let i=1;i<Number(g.size);i++)list.push(compose(g.generator,list.at(-1)!));
    return list;
  }
  ensure(n<=6,'完整枚举至多支持 6 元置换');
  if(n===4)return g.family==='symmetric'?symmetric:alternating;
  function enumerate(set:number[]):number[][]{
    return set.length?set.flatMap(i=>enumerate(set.filter(x=>x!==i)).map(p=>[i,...p])):[[]];
  }
  return enumerate(range(n)).filter(p=>g.family==='symmetric'||even(p));
}

function model(g:Value,table:Row[],label:string):Model{
  return {kind:'action',family:'induced',group:g,table,n:table[0].image.length,display:g.display+' ↷ '+label};
}
function induced(g:Value,kind:string){
  ensure(g.n===4&&g.family!=='cyclic','请选择四个顶点的置换群');
  const sets:Record<string,string[]>={
    VertexAction:['1','2','3','4'],EdgeAction:['12','13','14','23','24','34'],
    FaceAction:['234','134','124','123'],LineAction:['12','13','14','23','24','34']
  };
  const labels:Record<string,string>={VertexAction:'顶点',EdgeAction:'棱',FaceAction:'面',LineAction:'棱的载线'};
  const items=sets[kind];
  const table=elements(g).map(source=>({source,image:items.map(s=>
    items.indexOf([...s].map(k=>source[Number(k)-1]).sort().join(''))+1)}));
  return {...model(g,table,labels[kind]),detail:items.join(', ')};
}
function custom(g:Value,arg:string){
  ensure(g.kind==='group'&&g.family==='cyclic'&&!g.step,'自定义作用需要完整循环群');
  ensure(/^\[\s*\d+(?:\s*,\s*\d+)*\s*\]$/.test(arg),'请输入生成元作用的置换');
  const p=arg.slice(1,-1).split(',').map(Number);
  ensure(p.length<=32&&new Set(p).size===p.length&&p.every(x=>x>=1&&x<=p.length),'需要 1 到 32 阶的有效置换');
  let image=range(p.length);
  const table=elements(g).map(source=>{
    const entry={source,image};
    image=compose(p,image);
    return entry;
  });
  ensure(identity(image),'生成元的置换不满足群的阶关系');
  return model(g,table,'[1, '+p.length+']');
}
function tableFor(action:Value):Model{
  ensure(action.kind==='action','请选择群作用');
  if(action.family==='induced')return action as Model;
  const g=action.group as Value;
  const n=Number(g.n);
  ensure(n<=1024,'作用集合过大');
  return model(g,elements(g).map(source=>({source,
    image:g.family==='cyclic'?range(n).map(k=>(k-1+source[0])%n+1):source})),'自然作用');
}
export function naturalPermutation(group:Value){
  ensure(group.kind==='group'&&Array.isArray(group.permutations)&&group.permutations.length>0,'需要明确的置换群');
  return model(group,elements(group).map(source=>({source,image:source})),'自然作用');
}
function subgroup(g:Value,perms:number[][]){
  if(g.family==='cyclic'){
    const step=Number(g.n)/perms.length;
    return {kind:'group',family:'cyclic',n:g.n,step,size:perms.length,parent:g,display:'⟨'+step+'⟩'};
  }
  return explicitGroup(perms,g);
}

function matrix(images:number[]){
  ensure(images.length<=32,'表示矩阵上限为 32 阶');
  const entries=images.map((_,i)=>images.map(x=>scalarValue(x===i+1?one:zero)));
  return {kind:'matrix',entries,display:'['+entries.map(row=>'['+row.map(x=>x.display).join(',')+']').join(',')+']'};
}
export function inducedOperation(id:string,action:Value,arg:Value|string):Value{
  const {group,table,n}=tableFor(action);
  if(id==='Representation'){
    ensure(typeof arg!=='string'&&arg.kind==='element','请选择群元素');
    const value=construct('Apply',[construct('IdentityMap',[group]),arg]);
    const key=(value.permutation as number[]|undefined)?.join()??(value.entries as Value[])[0].real;
    const row=table.find(row=>row.source.join()===key);
    ensure(row,'群元素不属于指定作用');
    return matrix(row.image);
  }
  ensure(typeof arg==='string'&&/^\d+$/.test(arg)&&Number(arg)>=1&&Number(arg)<=n,'编号不在作用集合中');
  const k=Number(arg),points=[...new Set(table.map(r=>r.image[k-1]))].sort((a,b)=>a-b);
  if(id==='Orbit')return {kind:'orbit',action,point:k,points,size:points.length,display:'{'+points.join(', ')+'}'};
  const permutations=table.filter(r=>r.image[k-1]===k).map(r=>r.source);
  return {kind:'stabilizer',action,point:k,permutations,size:permutations.length,display:'Stab('+k+')',detail:'稳定子阶 '+permutations.length};
}
export function orbitOperation(id:string,args:string[],_domain:'R'|'C'|'Q',resolve:(name:string)=>Value|undefined):Value|undefined{
  if(!orbitCommands.has(id))return;
  ensure(args.length===(id==='FiniteAction'||id==='ImageMatrix'?2:1),'作用参数数量不符');
  const a=resolve(args[0].trim());
  ensure(a,'请选择有效的研究对象');
  if(id==='SymmetryGroup'||id==='RotationGroup')return symmetry(a,id==='RotationGroup');
  if(id==='FiniteAction')return custom(a,args[1]);
  if(id.endsWith('Action'))return induced(a,id);
  if(id==='StabGroup'){
    ensure(a.kind==='stabilizer','请选择稳定子');
    const action=a.action as Value;
    const group=action.group as Value;
    if(Array.isArray(a.permutations))return subgroup(group,a.permutations);
    if(group.family==='cyclic')return construct('Subgroup',[group,'0']);
    return subgroup(group,elements(group).filter(p=>p[Number(a.point)-1]===a.point));
  }
  if(id==='PermutationRepresentation'){
    ensure(a.kind==='action'&&Number(a.n)<=32,'请选择至多 32 阶的群作用');
    return {kind:'representation',action:a,display:'ρ ∶ '+(a.group as Value).display+' → GL('+a.n+')'};
  }
  if(id==='ImageMatrix'){
    const element=resolve(args[1].trim());
    ensure(a.kind==='representation'&&element,'请选择表示及群元素');
    return inducedOperation('Representation',a.action as Value,element);
  }
  const action=a.kind==='representation'?a.action as Value:a;
  const {group,table,n}=tableFor(action);
  if(id==='OrbitKernel')return subgroup(group,table.filter(row=>identity(row.image)).map(row=>row.source));
  ensure(n<=32,'不变向量空间的维数上限为 32');
  const indices=new Set(range(n)),basis:number[][]=[];
  for(const i of indices){
    const orbit=new Set(table.map(row=>row.image[i-1]));
    for(const j of orbit)indices.delete(j);
    basis.push(range(n).map(j=>Number(orbit.has(j))));
  }
  const entries=range(n).map(i=>basis.map(v=>scalarValue(v[i-1]?one:zero)));
  return {kind:'matrix',entries,display:'['+entries.map(row=>'['+row.map(x=>x.display).join(',')+']').join(',')+']',
    detail:'不变子空间的一组列基, 维数 '+basis.length};
}
