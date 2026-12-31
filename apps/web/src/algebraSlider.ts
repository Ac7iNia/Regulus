import {normalizeExpression,type AlgebraValue} from '@projective3d/basic/algebra';
import type {FormulaRow} from './algebraDocument.ts';
import type {Drawing} from './algebraGeometry.ts';

// The drawing's slider is a driver for an illustration only. Never convert
// it to an algebraic scalar or fall back to a different slider by spelling.
export function sliderFormula(input:string,drawing?:Drawing,saved?:FormulaRow){
  if(input.length>16384||!input.includes('SliderValue'))return;
  const match=/^(?:([\p{L}][\p{L}\d]*(?:_\d+)*)\s*:=\s*)?SliderValue\s*\(\s*([^,()]+?)\s*\)\s*=?$/u.exec(normalizeExpression(input));
  if(!match)return;
  const [,name,label]=match;
  const d=drawing?.definitions.find(item=>!item.internal&&item.kind==='scalar'&&item.tool.name==='Slider'&&
    (saved?item.id===saved.bindings?.__slider:item.name===label));
  if(!d)return {name,error:'请重新选择滑动条'};
  const result=drawing?.results.get(d.id);
  if(drawing?.pending)return {name,error:'等待几何更新'};
  if(result?.status!=='valid')return {name,error:'滑动条暂不可用'};
  const v=result.value,s=v.scalar;
  if(!v.slider||v.approximate||v.precision&&v.precision.tier!=='exact'||!s||s.dimension!==0||!s.exact||
    !/^-?(?:\d+(?:\.\d+)?|\d+\/[1-9]\d*)$/.test(s.exact))return {name,error:'样值需要精确无量纲有理滑动条'};
  const value:AlgebraValue={kind:'sample',display:s.exact,exact:s.exact,sliderId:d.id,sliderName:d.name,
    detail:'跟随滑动条 '+d.name+', 仅用于样值'};
  return {name,value,bindings:{__slider:d.id},operation:'SliderValue'};
}
