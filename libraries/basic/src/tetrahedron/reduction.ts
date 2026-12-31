import type {SymbolicTerm} from '@projective3d/contracts';
import {formalExpression,rationalForm,Ring} from '@projective3d/library';
import {familyRelations,type Family} from './metric.ts';

const labels=['AB','AC','AD','BC','BD','CD'];
const edges=['a_12','a_13','a_14','a_23','a_24','a_34'];
const squares=edges.map(e=>e+'^2');
const faces=[[3,4,5],[1,2,5],[0,2,4],[0,1,3]];
const gram=['(q_12+q_13-q_23)/2','(q_12+q_14-q_24)/2','(q_13+q_14-q_34)/2'];
const determinant='(q_12*q_13*q_14+2*g_12*g_13*g_23-q_12*g_23^2-q_13*g_13^2-q_14*g_12^2)/36';
function faceSquare(i:number){
  const [a,b,c]=faces[i].map(j=>squares[j]);
  return '(4*'+a+'*'+b+'-('+a+'+'+b+'-'+c+')^2)/16';
}
const symbol=(id:string):SymbolicTerm=>({op:'symbol',id});

// All assumptions belong to this request, never to the drawing. A rational
// chart eliminates CD, BD and BC in the isodynamic case. Polynomial relations
// in the other families use the same lexicographic basis as formal proofs.
export function reduceMetric(family:Family,expression:string){
  const order=family==='regular'?[...edges.slice(1),edges[0]]:[...edges.slice(3),...edges.slice(0,3)];
  if(family==='isodynamic')order.push('k');
  const ring=new Ring(order);
  const basis=family==='general'||family==='isodynamic'?[]:
    ring.basis(familyRelations(family).source.split('\n').map(s=>ring.parse(s)));
  const cache=new Map<string,{tree:SymbolicTerm;dimension:number}>();
  function lookup(name:string):{tree:SymbolicTerm;dimension:number}{
    const hit=cache.get(name);
    if(hit)return hit;
    const atom=resolve(name);cache.set(name,atom);return atom;
  }
  function resolve(name:string){
    if(name==='k'||name==='k_op'){
      if(family!=='isodynamic')throw new Error('k 仅在等力条件下有定义');
      return {tree:symbol('k'),dimension:2};
    }
    if(name==='volumeSquare')return formalExpression(determinant,lookup);
    if(/^area_[ABCD1-4]$/.test(name)){
      const i='ABCD1234'.indexOf(name.at(-1)!)%4;
      return formalExpression(faceSquare(i),lookup);
    }
    if(/^g_(12|13|23)$/.test(name))
      return formalExpression(gram[['g_12','g_13','g_23'].indexOf(name)],lookup);
    if(/^g_([1-3])\1$/.test(name))return formalExpression(squares[Number(name.at(-1))-1],lookup);
    const pair=name.replace(/^([aq])_?(\d)(\d)$/,'$1_$2$3');
    const [u,v]=[...name].sort(),index=name.length===2?labels.indexOf(u+v):
      edges.indexOf(pair.replace(/^q_/,'a_'));
    if(index<0)throw new Error('未知度量符号 '+name);
    if(pair.startsWith('q_'))return formalExpression(squares[index],lookup);
    if(family==='isodynamic'&&index>=3)return formalExpression('k/'+edges[5-index],lookup);
    return {tree:symbol(edges[index]),dimension:1};
  }
  const source=expression.replace(/_\{(\w+)\}/g,'_$1').replaceAll('²','^2').replaceAll('³','^3')
    .replaceAll('−','-').replace(/[·×]/g,'*')
    .replace(/\bS_([ABCD1-4])\s*\^\s*2\b/g,'area_$1').replace(/\bV\s*\^\s*2\b/g,'volumeSquare');
  const {tree,dimension}=formalExpression(source,lookup);
  const form=rationalForm(tree,order,'Simplify',basis.length?p=>ring.divide(p,basis).r:undefined);
  const show=(text:string)=>text.replace(/@(\d+)/g,(_,i)=>order[Number(i)]);
  return {text:show(form.text),conditions:form.conditions.map(show),dimension};
}
