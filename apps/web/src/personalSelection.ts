import type {ConstructionDefinition as Definition,DisplayVector3,LibraryImport,ObjectKind} from '@projective3d/contracts';
import {compatibleKind} from '@projective3d/library';
import {callTool} from '@projective3d/document';
import {candidates,matchingTool,nextKinds,variants,type PersonalChoice} from './personalDispatch.ts';
import {kindNames,orderedInputs} from '@projective3d/basic';
import {toolCandidates} from './toolkit.ts';
import {sphereSlotAllowed,type SphereMemberForm} from './sphereToolInputs.ts';

export {personalChoices,type PersonalChoice} from './personalDispatch.ts';
export type ToolDraft={
  tool:string|null;personal?:PersonalChoice;inputs:Definition[];points:Definition[];
  sphereMember?:SphereMemberForm;
  anchor?:DisplayVector3;positions?:Map<string,DisplayVector3>;
};

export function acceptsPersonal(choice:PersonalChoice,index:number,actual:ObjectKind){
  return variants(choice).some(t=>t.args[index]&&compatibleKind(actual,t.args[index].kind));
}
// Partial matching only needs the candidate's type. Don't invent a point
// definition or assume which overload the remaining selections will complete.
export function acceptsInput({tool,personal,inputs}:ToolDraft,kind:ObjectKind,planar=false){
  if(personal)return nextKinds(personal,inputs,planar).some(expected=>compatibleKind(kind,expected));
  if(!tool)return false;
  if(tool==='AsSphere')return kind==='lieSphere';
  if(!sphereSlotAllowed(tool,inputs.length,kind))return false;
  if(planar){
    if(tool==='AutoIntersect'&&inputs.length===1&&(inputs[0].kind==='triangle'||inputs[0].kind==='polygon'))
      inputs=[{...inputs[0],kind:'plane'}];
    if((tool==='CircleCenterPointPlane'||tool==='Harmonic')&&kind!=='point')return false;
    if(tool==='LinePencil'&&(kind==='plane'||kind==='triangle'))return false;
    if(tool==='PerpendicularLine'&&(kind==='tetrahedron'||inputs.length&&inputs[0].kind!=='point'&&kind!=='point'))return false;
    if((tool==='CrossRatio'||tool==='Angle')&&kind==='plane')return false;
    if(tool==='Angle'&&inputs[0]?.kind==='point'&&kind!=='point')return false;
  }
  const partial=[...inputs,{id:'',kind}];
  const reference=tool==='Mirror'?(planar?'line':'plane'):tool==='Invert'?(planar?'circle':'sphere'):
    tool==='Rotate'?(planar?'point':'line'):undefined;
  return toolCandidates(tool).some(t=>(!reference||t.inputs[1]===reference)&&orderedInputs(t,partial,true));
}
export function personalPrompt(choice:PersonalChoice,index:number,inputs:Definition[]=[],planar=false){
  const title=choice.tool.presentation?.name??choice.alias;
  const options=candidates(choice,inputs,planar);
  if(options.length===1&&options[0].args[index]){
    const {args}=options[0],arg=args[index];
    return title+' '+(index+1)+'/'+args.length+' | 请选择'+kindNames[arg.kind]+' '+arg.name;
  }
  const more=nextKinds(choice,inputs,planar).map(k=>kindNames[k]).join('或');
  const finish=options.some(t=>t.args.length===index);
  return title+' | '+(finish?'点击完成, 或继续选择':'请选择')+more;
}
export function stepBack(draft:ToolDraft){
  if(draft.anchor){draft.anchor=undefined;return;}
  const last=draft.inputs.pop();
  if(!last||draft.inputs.some(p=>p.id===last.id))return;
  draft.points=draft.points.filter(p=>p.id!==last.id);
  draft.positions?.delete(last.id);
}

// Stage inputs only. The caller commits all temporary points and all results
// in one document operation. A type error must not consume the current slot.
export function pickPersonal(draft:ToolDraft,input:Definition|undefined,existing:readonly Definition[],imports:readonly LibraryImport[],planar=false){
  const choice=draft.personal;
  if(!choice)throw new Error('请先选择个人工具');
  const inputs=input?[...draft.inputs,input]:draft.inputs;
  const options=candidates(choice,inputs,planar);
  if(!options.length)throw new Error('此对象不符合当前工具的输入类型');
  if(input&&options.some(t=>inputs.length<t.args.length)){
    draft.inputs=inputs;
    return;
  }
  const selected=matchingTool(choice,inputs,planar);
  if(!selected)throw new Error('请继续选择输入');
  const outputs=callTool(selected,inputs,[...existing,...draft.points],imports);
  return {definitions:[...draft.points,...outputs],outputs};
}
