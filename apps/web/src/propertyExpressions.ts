import type {ConstructionDefinition as Definition} from '@projective3d/contracts';
import {bindMembers,formulaText,memberDefinition} from '@projective3d/basic';
import {buildDefinition,descriptor} from './toolkit.ts';

export function editExpressions(d:Definition,values:readonly string[],definitions:readonly Definition[],frameId?:string):Definition{
  const count=descriptor(d.tool.name)?.inputs.length??0;
  // The leading slots are already bound by ID. Type-check their projected
  // kinds without looking up an editable name or changing the original host.
  const keys=d.parameters.inputMembers;
  const inputs=d.inputs.slice(0,count).map((id,i)=>{
    const host=definitions.find(o=>o.id===id)!;
    const key=keys?.[i];
    if(!key)return host;
    const projected=memberDefinition(host,key);
    if(!projected)throw new Error('成员不可用');
    return {...projected,id};
  });
  const anchor=d.inputs.slice(count).find((id,i)=>!keys?.[count+i]&&definitions.some(o=>o.id===id&&o.kind==='tetrahedron'));
  // Bind all fields together so repeated references share a slot. The
  // separator cannot occur in an expression, even inside nested calls.
  if(values.some(s=>s.includes('\0')))throw new Error('公式含有无效字符');
  // World-frame matrix projections are stored directly as member slots.
  // A barycentric conversion already holds its own frame input.
  const world=keys?.some(k=>k&&/(?:^|\.)(?:eq|matrix|plucker)$/.test(k));
  const binding=bindMembers(values.map(s=>formulaText(s,false)).join('\0'),definitions,world?undefined:anchor??frameId);
  const [built]=buildDefinition(d.tool.name,inputs,binding?.rewritten.split('\0')??values,
    binding?.definitions??definitions,undefined,anchor??frameId);
  const next=binding?binding.restore(built):built;
  const inputMembers=next.inputs.map((_,i)=>(i<count?keys:next.parameters.inputMembers)?.[i]??null);
  // Editing a parameter does not change the chart chosen by a mouse pick.
  const parameters={...next.parameters,...(inputMembers.some(Boolean)&&{inputMembers}),
    ...(d.parameters.realChart&&{realChart:true as const}),
    ...(d.parameters.pathDomain&&{pathDomain:d.parameters.pathDomain})};
  return {...d,inputs:next.inputs,parameters};
}
