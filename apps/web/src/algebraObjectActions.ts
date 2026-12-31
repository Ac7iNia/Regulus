import {memberTypes} from '@projective3d/basic/algebra';
import type {AlgebraBook} from './algebraSheets';
import {dependentRows,type AlgebraObject} from './algebraScope.ts';

export const algebraLabels:Record<string,string>={
  ringPolynomial:'多项式或商环元素',groebnerBasis:'Gröbner 基',affineSet:'仿射代数集',
  projectiveSet:'射影代数集',coordinateFrame:'坐标标架',polynomial:'齐次方程',
  metric:'度量',geometricTensor:'几何张量',connection:'联络',numericComponent:'数值分量',numericMatrix:'数值矩阵',
  homSpace:'Hom 空间',homomorphism:'同态',setElement:'集合元素',linearSolution:'线性方程组的解',assumption:'假设',sample:'样值',verification:'验证',representation:'表示',set:'集合',operation:'二元运算',fieldMatrix:'域上矩阵',basis:'有序基',image:'像',
  expression:'表达式',solutions:'解集',classification:'参数分类',parameterMatrix:'参数矩阵',
  scalar:'标量',integer:'整数',boolean:'判断',symbol:'自由符号',matrix:'矩阵',
  group:'群',ring:'环',ideal:'理想',field:'域',space:'向量空间',module:'模',
  algebra:'代数',form:'双线性型',tensor:'张量',map:'映射',
  nullspace:'核空间',action:'群作用',orbit:'轨道',stabilizer:'稳定子',
  ...Object.fromEntries(memberTypes.map(t=>[t.type,t.label]))
};

export function locateAlgebra(book:AlgebraBook,id:string){
  book.browse('algebra',id);
  book.active.reveal(id);
  requestAnimationFrame(()=>document.getElementById('formula-'+id)?.scrollIntoView({block:'nearest'}));
}

export function editAlgebra(book:AlgebraBook,object:AlgebraObject){
  if(book.active.snapshot().edit)return;
  locateAlgebra(book,object.id);
  book.active.edit(object.row);
  requestAnimationFrame(()=>document.querySelector<HTMLElement>('.algebra-writing input,.algebra-writing math-field')?.focus());
}

export function deleteAlgebra(book:AlgebraBook,id:string){
  const sheet=book.active;
  if(sheet.snapshot().edit)return;
  const ids=sheet.selection.has(id)?[...sheet.selection].filter(key=>sheet.scope.objects.has(key)):[id];
  const count=dependentRows(sheet.scope.rows,ids).size-ids.length;
  if(count&&!window.confirm('删除所选代数对象及依赖它们的 '+count+' 条后续公式?'))return;
  sheet.removeObjects(ids);
  book.notify();
}

export function toggleId(ids:Set<string>,id:string){
  if(ids.has(id))ids.delete(id);else ids.add(id);
}
