import {Fragment,type ReactNode,useReducer,useState} from 'react';
import {BASIC_IMPORT,correspondenceNames,correspondenceVertices,type CorrespondenceNaming} from '@projective3d/basic';
import type {ConstructionDefinition} from '@projective3d/contracts';
import type {DocumentSession,SessionState} from '@projective3d/document';
import {PROJECTIVE_IMPORT} from '@projective3d/basic/projective';
import {TRIANGLE_IMPORT} from '@projective3d/basic/triangle';
import {centerPicker,specialPicker} from './toolShelf';
import {descriptor,buildDefinition,buildBranches,hasLibrary} from './toolkit';
import type {viewTool} from './viewTool';
import {CurveFeatures} from './CurveFeatures';
import {featureCount,buildFeatures} from './curveTools';
import {CubicChoices} from './CubicChoices';
import {MatrixEditor} from './MatrixEditor';
import {Formula,MathText} from './Formula';
import {FieldLabel} from './PropertyPrimitives';
import {MathInput} from './MathInput';
import {Icon} from './Icon';
import {UnnamedButton} from './WorkspaceSnap';
import {ToolHeader} from './ToolWindow';
import {ToolSelect,type ToolOption} from './ToolSelect';
import {checkSphereMemberForm} from './sphereToolInputs';

export function modalTool(id:string|null){
  return id&&(id===centerPicker.id||id===specialPicker.id||descriptor(id)?.library===TRIANGLE_IMPORT)?id:null;
}

type Props={
  tool:ReturnType<typeof viewTool>;
  state:SessionState;
  frame?:ConstructionDefinition;
  tetraEnabled:boolean;
  perform(action:(model:DocumentSession)=>void):void;
  select(id:string):void;
  setCollapsed(value:boolean):void;
  setSearch(value:null):void;
};

const formats:readonly [CorrespondenceNaming,string][]=[['letters','字母'],['numbers','数字'],['primes','撇号']];
export function correspondenceNamingOptions(names:(style:CorrespondenceNaming)=>string[],index:string):ToolOption[]{
  return formats.map(([style,title])=>{
    const all=names(style),items=index?[all[Number(index)-1]]:all;
    return {
      value:style,
      label:title+' | '+items.join(', '),
      content:<span className="formula-choice">
        <span>{title}</span><span className="choice-divider">|</span>
        <span className="formula-choice-list">{items.map((n,j)=><Fragment key={n}>{j>0&&', '}<Formula>{n}</Formula></Fragment>)}</span>
      </span>
    };
  });
}

function BranchChoices({label,branches,withTetrahedron,names,far,submit,header}:{
  header:ReactNode;
  label:string;branches:readonly string[];withTetrahedron:boolean;
  names?:(style:CorrespondenceNaming)=>string[];far:boolean;
  submit(index:string,tetrahedron:boolean,format:CorrespondenceNaming):void;
}){
  const [index,setIndex]=useState('');
  const [include,setInclude]=useState(false);
  const [format,setFormat]=useState<CorrespondenceNaming>('letters');
  const labels=names?.(format);
  const branchLabel=(name:string)=>name.includes('|')?
    name.split('|').map((part,j)=><Fragment key={j}>{j>0&&<span className="choice-divider">|</span>}<Formula>{part.trim()}</Formula></Fragment>):
    <Formula>{name}</Formula>;
  const branchOptions:ToolOption[]=[
    {value:'',label:'全部'},
    ...branches.map((name,i)=>({
      value:String(i+1),
      label:labels?name+' → '+labels[i]:name,
      content:labels?<span className="formula-choice">{branchLabel(name)}<span className="choice-arrow">→</span><Formula>{labels[i]}</Formula></span>
        :<span className="formula-choice"><MathText>{name}</MathText></span>
    }))
  ];
  return <form className="tool-window tool-parameters" onSubmit={e=>{e.preventDefault();submit(index,withTetrahedron&&include&&!index,format);}}>
    {header}
    <div className="tool-window-body">
      <div className="parameter-row"><span>{withTetrahedron?'变号分量':'选择'}</span>
        <ToolSelect label={label} value={index} options={branchOptions} change={setIndex}/>
      </div>
      {names&&far&&<div className="parameter-row"><span>命名方式</span>
        <ToolSelect label="命名方式" value={format} options={correspondenceNamingOptions(names,index)}
          change={v=>setFormat(v as CorrespondenceNaming)}/>
      </div>}
      {labels&&<div className="correspondence-labels" aria-live="polite">
        {(index?[labels[Number(index)-1]]:labels).map(name=><Formula key={name}>{name}</Formula>)}
      </div>}
      {withTetrahedron&&<div><label><input type="checkbox" disabled={!!index} checked={!index&&include}
        onChange={e=>setInclude(e.target.checked)}/> 同时创建四面体</label></div>}
    </div>
    <footer><button className="accent"><Icon name="check" size={16}/>完成</button></footer>
  </form>;
}

// Keep one keyed form per pane so MathLive selections, drafts in different
// coordinate modes and the matrix editor's hidden cells all survive switching.
export function ViewToolParameters({tool,state,frame,tetraEnabled,perform,select,setCollapsed,setSearch}:Props){
  const [,update]=useReducer(n=>n+1,0);
  const {slot,choose,parameterTool,parameterMode,draft}=tool;
  const headerAction=tool.controls&&<UnnamedButton unnamed={tool.controls.unnamed} toggleUnnamed={tool.controls.toggleUnnamed}/>;
  const {parameterDrafts,parameterInputs,mapParameters,toolParameter}=slot;
  if(!parameterTool||modalTool(parameterTool))return null;
  const meta=descriptor(parameterTool);
  const parameterBase=parameterTool.replace(/^(Bary|Homogeneous)/,'').replace(/^Vector$/,'VectorComponents');
  const map=parameterBase==='Curve'||parameterBase==='Surface';
  const coordinateDialog=map||parameterBase==='ImplicitCurve'||parameterBase==='ImplicitSurface'||parameterBase==='VectorComponents';
  const title=(coordinateDialog?descriptor(parameterBase):meta)?.label??parameterTool;
  const entry=parameterTool==='SpherePoint'?parameterTool:draft.tool??(coordinateDialog?parameterBase:parameterTool);
  const group=descriptor(entry)?.group??meta?.group;
  const kind=entry==='SpherePoint'?'point':entry==='AutoIntersect'?'intersection':group==='tetraTransform'?'polyhedron':group??'point';
  const header=<ToolHeader tool={entry} kind={kind} title={title} close={()=>choose(null)} closeLabel="取消作图">{headerAction}</ToolHeader>;
  const count=featureCount(parameterTool);
  if(count&&meta)return <CurveFeatures key={parameterTool} header={header} count={count} command={meta.command}
    submit={(indices,cones,frame,points)=>perform(m=>{
      const defs=buildFeatures(parameterTool,draft.inputs,indices,[...m.document.definitions,...draft.points],cones,frame,points);
      m.change(doc=>doc.add(slot.output([...draft.points,...defs])));
      tool.complete();select((defs.find(d=>d.kind==='tetrahedron')??defs[0]).id);setCollapsed(false);
    })}/>;
  if(meta?.branches){
    const tetra=meta.group==='tetraTransform';
    const existing=[...state.definitions,...draft.points];
    const vertices=tetra?correspondenceVertices(draft.inputs,existing):[];
    const branches=tetra?meta.branches.map(name=>name.replace(/[1-4]/g,n=>vertices[Number(n)-1])):meta.branches;
    return <BranchChoices header={header} key={parameterTool} label={meta.label} branches={branches}
      names={tetra?style=>correspondenceNames(meta.command,draft.inputs,existing,style):undefined} far={meta.command==='FarPoint'}
      withTetrahedron={tetra&&hasLibrary(state.imports,BASIC_IMPORT)}
      submit={(index,include,format)=>perform(m=>{
        const defs=buildBranches(parameterTool,draft.inputs,index,include,[...m.document.definitions,...draft.points],m.document.frameId,format);
        m.change(doc=>doc.add(slot.output([...draft.points,...defs])));
        tool.complete();select((defs.find(d=>d.kind==='tetrahedron')??defs[0]).id);
      })}/>;
  }
  function setToolParameter(value:string){
    slot.toolParameter=value;
    if(parameterTool==='SphereRadius')tool.previewRadius();
    update();
  }
  const cubicChoice=parameterTool==='CubicIdealPoint'||parameterTool==='Asymptote'?state.results.get(draft.inputs[0]?.id):undefined;
  function createDirections(id:string,indices:number[]){
    perform(model=>{
      const created:ConstructionDefinition[]=[];
      for(const i of indices)created.push(...buildDefinition(id,draft.inputs,[String(i)],[...model.document.definitions,...created],undefined,model.document.frameId));
      model.change(doc=>doc.add(slot.output(created)));tool.complete();select(created[0].id);setCollapsed(false);
    });
  }
  const member=draft.sphereMember;
  const fields=member?.finite?['球序号']:member?.split?meta?.fields?.map((label,i)=>i===mapParameters.length-1?'分支 (1 或 2)':label):
    meta?.fields??(parameterTool==='Curve'?['x(t)','y(t)','z(t)','t min','t max']:parameterTool==='Surface'?['x(u,v)','y(u,v)','z(u,v)','u min','u max','v min','v max']:undefined);
  const tetraForm='Bary'+(parameterBase==='VectorComponents'?'Vector':parameterBase);
  if(cubicChoice?.status==='valid'&&cubicChoice.value.cubic&&(parameterTool==='CubicIdealPoint'||parameterTool==='Asymptote'))
    return <CubicChoices headerAction={headerAction} cubic={cubicChoice.value.cubic} tool={parameterTool} onCancel={()=>choose(null)}
      onChoose={indices=>createDirections(parameterTool,indices)}/>;
  if(parameterTool==='Matrix')return <MatrixEditor headerAction={headerAction} onCancel={()=>choose(null)} onApply={rows=>perform(m=>{
    const defs=buildDefinition('Matrix',[],rows,m.document.definitions,undefined,m.document.frameId);
    m.change(doc=>doc.add(slot.output(defs)));
    tool.complete();select(defs[0].id);setCollapsed(false);setSearch(null);
  })}/>;
  return <form key={parameterTool} className={'tool-window tool-parameters'+(fields?' map-parameters':'')+(parameterTool==='SpherePoint'?' sphere-parameters':'')} onKeyDownCapture={e=>{
    if(parameterTool==='SphereRadius'&&e.key==='Escape'&&!e.nativeEvent.isComposing){
      e.preventDefault();e.stopPropagation();choose(null);
    }
  }} onSubmit={e=>{
    e.preventDefault();
    perform(model=>{
      if(member)checkSphereMemberForm(member,model.state.results.get(draft.inputs[0].id));
      const values=fields?mapParameters.map((value,i)=>parameterInputs[i]?.getValue()??value):[parameterInputs[0]?.getValue()??toolParameter];
      const definitions=tool.buildOnSheet(parameterTool,draft.inputs,values,[...model.document.definitions,...draft.points],model.document.frameId);
      model.change(doc=>doc.add(slot.output([...draft.points,...definitions])));
      tool.complete();
      if(definitions[0].kind!=='line')select(definitions[0].id);
      if(['scalar','lieSphere','sphereFamily'].includes(definitions[0].kind)){setCollapsed(false);setSearch(null);}
    });
  }}>
    {header}
    <div className="tool-window-body">
      {parameterTool==='SpherePoint'&&<div className="sphere-basis"><Formula>{draft.inputs[0]?.name??''}</Formula> 的北极沿 <Formula>+z</Formula>, 经度从 <Formula>+x</Formula> 向 <Formula>+y</Formula> 增大. 纬度范围为 <Formula>-π/2</Formula> 至 <Formula>π/2</Formula>.</div>}
      {coordinateDialog&&<div className="parameter-row"><span>坐标</span>
        <ToolSelect label="输入坐标系" value={parameterTool} change={id=>parameterMode(id,true)} options={[
          {value:parameterBase,label:map||parameterBase==='VectorComponents'?'世界直角':'世界'},
          ...map&&hasLibrary(state.imports,PROJECTIVE_IMPORT)?[{value:'Homogeneous'+parameterBase,label:'世界齐次'}]:[],
          ...frame&&tetraEnabled?[{value:tetraForm,label:frame.name+' | 重心',content:<><Formula>{frame.name}</Formula> | 重心</>}]:[]
        ]}/>
      </div>}
      {fields?mapParameters.map((value,i)=><label key={i}><FieldLabel text={fields[i]}/>
        <MathInput initialFormat={parameterDrafts.get(parameterTool)?.[i]?.format} ref={handle=>{parameterInputs[i]=handle;}}
          label={member?fields[i]:meta?.fields?.[i]??'映射参数 '+i} value={value}
          onChange={value=>{slot.mapParameters[i]=value;update();}}/>
      </label>):parameterTool.startsWith('Intersect')?<div className="parameter-row"><span>分支</span>
        <ToolSelect label="求交分支" value={toolParameter} change={setToolParameter} options={[
          {value:'1',label:'分支 1'},{value:'2',label:'分支 2'},{value:'all',label:'全部交点'}
        ]}/>
      </div>:<label>半径<MathInput ref={handle=>{parameterInputs[0]=handle;}} label="工具参数" value={toolParameter} onChange={setToolParameter}/></label>}
    </div>
    <footer><button className="accent"><Icon name="check" size={16}/>完成</button></footer>
  </form>;
}
