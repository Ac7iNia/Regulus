import type {AlgebraSheet} from './algebraSheets';
import {useState,type RefObject} from 'react';
import {algebraRegistry} from '@projective3d/basic/algebra';
import {Toolbar,useToolShelf} from './Toolbar';
import {ordered,toolLayout,type ToolShelf,type RailGroup} from './toolShelf';
import type {Entry,Group} from './toolMenus';
import type {MathInputHandle} from './MathInput';
import {AlgebraMatrixPicker} from './AlgebraMatrixPicker';
import {AlgebraGlyph} from './AlgebraGlyph';

const families:[RailGroup,string,string[]][]=[
  ['personal:number','数与符号',['Scalar','Symbol']],
  ['personal:group','群',['AbstractGroup','CyclicGroup','SymmetricGroup','AlternatingGroup','AlternatingSubgroup','Subgroup','QuotientGroup','GroupElement']],
  ['personal:ring','环与理想',['AbstractRing','ResidueRing','Ideal','QuotientRing','RingElement','IdealElement']],
  ['personal:field','域',['AbstractField','Field','PrimeField','FieldElement']],
  ['linear','矩阵',['Matrix','ChangeBasis']],
  ['personal:space','向量空间',['AbstractVectorSpace','VectorSpace','VectorSpaceElement']],
  ['personal:module','模',['AbstractModule','FreeModule','ModuleElement']],
  ['personal:algebra','代数',['AbstractAlgebra','MatrixAlgebra','AlgebraElement']],
  ['personal:limits','极限',['Substructure','Quotient','ProductOf','Coproduct','DirectSum','TensorProduct']],
  ['personal:form','型与张量',['BilinearForm','Tensor','EvaluateForm']],
  ['personal:action','群作用',['Action','TetrahedralAction','Orbit','Stabilizer','Representation']],
  ['personal:map','映射',['Homomorphism','Hom','Kernel','Image','Map','IdentityMap','Apply']],
  ['personal:measure','阶与维数',['Order','Dimension']]
];
const assigned=new Set(families.flatMap(([, ,ids])=>ids));
for(const {id,kind,palette} of algebraRegistry.values()){
  if(!palette||assigned.has(id))continue;
  const family=kind==='homSpace'?'personal:map':kind==='fieldMatrix'?'linear':kind==='basis'?'personal:space':
    ['set','operation','symbol','scalar'].includes(kind)?'personal:number':
    'personal:'+(['representation','orbit','stabilizer'].includes(kind)?'action':kind);
  (families.find(([key])=>key===family)??families[0])[2].push(id);
}
function describe(id:string):Entry{
  if(id==='Matrix')return {id,label:'矩阵',signature:'',description:''};
  const {label,params,command}=algebraRegistry.get(id)!;
  return {id,label,signature:command+'('+params.map(p=>p.label).join(', ')+')',description:''};
}
const catalog={
  label:'创建',
  menus(state:ToolShelf){
    // Resolve visibility before applying saved order, favorites and recent
    // choices. Matrix is an editor template rather than a registry entry.
    const groups:Group[]=families.map(([group,label,members])=>{
      const ids=members.filter(id=>id==='Matrix'||algebraRegistry.get(id)?.palette);
      const layout=toolLayout(state,group,ids);
      const saved=state.layouts[group];
      if(group==='personal:map'&&saved&&!saved.order.includes('Homomorphism')&&!saved.order.includes('Hom')){
        layout.order=[...new Set(['Homomorphism','Hom','Kernel','Image',...layout.order])];
      }
      return {group,label,entries:ordered(layout,ids.map(describe),entry=>entry.id),layout};
    }).filter(group=>group.entries.length);
    const defaults=families.map(([key])=>key);
    const saved=state.layouts.all;
    const order=[...new Set([...(saved?.order??[]),...defaults])];
    let after=saved?.after??['personal:number','personal:field','personal:algebra','personal:limits','personal:form'];
    // Keep user-defined group order. Only insert the new group for a
    // workspace whose saved layout predates it.
    if(saved&&!saved.order.includes('personal:limits')){
      order.splice(order.indexOf('personal:limits'),1);
      order.splice(order.indexOf('personal:algebra')+1,0,'personal:limits');
      after=[...new Set([...after,'personal:algebra','personal:limits'])];
    }
    const layout={order,after};
    return {layout,available:ordered(layout,groups,entry=>entry.group)};
  },
  icon:({id}:Entry)=><AlgebraGlyph kind={algebraRegistry.get(id)?.kind??'matrix'} tool={id}/>
};

export function AlgebraTools({field,active,choose,sheet}:{
  sheet:AlgebraSheet;
  field:RefObject<MathInputHandle|null>;active:string|null;choose:(id:string|null)=>void;
}){
  const shelf=useToolShelf('projective3d.algebra.tools.v1');
  const [anchor,setAnchor]=useState<HTMLElement>();
  function insert(template:string){
    const editor=field.current;
    if(editor)editor.insert(editor.getDraft().format==='text'?template.replaceAll('#?','\\placeholder{}'):template,'','latex');
  }
  return <>
    <Toolbar shelf={shelf} personal={[]} active={active} disabled={false} catalog={catalog} onSelect={id=>{
      if(id==='Matrix'){
        const button=document.querySelector<HTMLElement>('#algebra [data-member="Matrix"] .tool-main')??
          document.querySelector<HTMLElement>('#algebra [data-parent="linear"] .tool-main')??
          document.querySelector<HTMLElement>('#algebra .tools-index');
        if(button)setAnchor(button);
      }else choose(active===id?null:id);
    }}/>
    {anchor&&<AlgebraMatrixPicker anchor={anchor} sheet={sheet} close={()=>setAnchor(undefined)} insert={insert}/>}
  </>;
}
