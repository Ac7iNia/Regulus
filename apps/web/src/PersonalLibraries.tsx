import {useState} from 'react';
import type {ConstructionDefinition,LibraryImport} from '@projective3d/contracts';
import type {PersonalTool} from '@projective3d/document';
import {sameLibrary} from '@projective3d/library';
import {importPersonal,suggestedAlias} from './toolkit';
import {missingTools,personalDependencies} from './personalTools';
import {Icon} from './Icon';
import {ToolIcon} from './ToolIcon';

export type PersonalMenuProps={
  onManageTools():void;
  onShare:()=>void;waiting:PersonalTool[];
  onMigrate:(source:PersonalTool)=>void;
  onInstall:(wanted?:LibraryImport)=>void;onExport:(tool:PersonalTool)=>void;
  personal:PersonalTool[];libraryWarning:string;onPersonal:(tool?:PersonalTool)=>void;
  onImport:(imports:LibraryImport[])=>void;
};
type Props=PersonalMenuProps&{imports:readonly LibraryImport[];definitions:readonly ConstructionDefinition[];disabled:boolean};

function ToolRow({tool,imports,disabled,onPersonal,onExport,onImport,personal,onMigrate,definitions}:Props&{tool:PersonalTool}){
  const lib=tool.library,used=imports.find(i=>sameLibrary(i,lib));
  const [error,setError]=useState('');
  const alias=suggestedAlias(tool,imports);
  const conflict=personal.some(t=>t!==tool&&t.library.version===lib.version&&t.library.alias===lib.alias);
  const deps=personalDependencies(tool).map(ref=>personal.find(t=>sameLibrary(ref,t.library))?.library).filter(lib=>lib!==undefined);
  const canCompare=personal.some(t=>t!==tool&&t.library.alias===lib.alias)&&definitions.some(d=>sameLibrary(d.tool,lib));
  function load(name:string){
    try{onImport(importPersonal(tool,imports,name));setError('');}
    catch(e){setError(e instanceof Error?e.message:'导入失败');}
  }
  return <div className="personal-package">
    <div className="library-row personal-row">
      <ToolIcon kind="personal" strokes={tool.presentation?.strokes} strokeStyles={tool.presentation?.strokeStyles}/>
      <div title={tool.presentation?.description??lib.package}><strong>{tool.presentation?.name??lib.alias}</strong>
        <small>{tool.presentation?.name&&lib.alias+' | '}{lib.version}{conflict?' | '+lib.package.slice(-10):''}</small></div>
      <button className="icon-button" aria-label={'导出 '+lib.alias+' '+lib.version} title="导出工具文件" onClick={()=>onExport(tool)}><Icon name="export" size={15}/></button>
      {used&&<button className="accent" disabled={disabled} aria-label={'使用 '+alias} onClick={()=>onPersonal(tool)}>使用</button>}
      <button className="subtle" disabled={disabled} aria-label={(used?'移除 ':'导入 ')+alias+' '+lib.version}
        onClick={()=>used?onImport(imports.filter(i=>!sameLibrary(i,lib))):load(alias)}>{used?'移除':'导入'}</button>
    </div>
    {canCompare&&<button className="compare-tool" disabled={disabled} aria-label={'迁移预览 '+lib.alias+' '+lib.version}
      onClick={()=>onMigrate(tool)}><Icon name="migrate" size={14}/>迁移预览</button>}
    <details className="tool-alias" open={!used&&alias!==lib.alias||undefined}>
      <summary>{used?'调用名 ':'导入为 '}{alias}</summary>
      <form onSubmit={e=>{e.preventDefault();load(String(new FormData(e.currentTarget).get('alias')).trim());}}>
        <input name="alias" aria-label={lib.alias+' '+lib.version+' 别名'} defaultValue={alias} maxLength={40} required/>
        <button className="subtle" disabled={disabled}>{used?'修改':'导入'}</button>
      </form>
      <small title={lib.package}>SHA-256 | {lib.package.slice(-10)}</small>
    </details>
    {deps.length>0&&<details className="tool-alias"><summary>依赖工具</summary>
      {deps.map(d=><div key={d.package} title={d.package}>{d.alias} | {d.version} | {d.package.slice(-10)}</div>)}
    </details>}
    {error&&<div role="alert" className="draft-warning">{error}</div>}
  </div>;
}

export function PersonalLibraries(props:Props){
  const {disabled,onPersonal,onInstall,libraryWarning,personal,imports,definitions}=props;
  const missing=missingTools(personal,imports,definitions,props.waiting);
  return <>
    <button className="menu-item" disabled={disabled} onClick={()=>onPersonal()}><Icon name="plus"/>新建个人工具</button>
    <button className="menu-item" disabled={disabled} onClick={props.onManageTools}><Icon name="wrench"/>管理工具</button>
    <button className="menu-item" disabled={disabled} onClick={()=>onInstall()}><Icon name="import"/>安装工具文件</button>
    <button className="menu-item" disabled={disabled} onClick={props.onShare}><Icon name="library"/>绘图所需工具库</button>
    {libraryWarning&&<div className="draft-warning" role="alert">{libraryWarning}</div>}
    {missing.map(({library:lib,objects})=><div className="library-row missing-library" key={lib.package+'@'+lib.version}>
      <div title={lib.package}><strong>缺少 {lib.alias} | {lib.version}</strong>
        <small>{lib.package.startsWith('projective3d.personal.')?lib.package.slice(-10):lib.package}</small>
        {objects.length>0&&<small>涉及 {objects.slice(0,5).join(', ')}{objects.length>5?'…':''}</small>}
      </div>
      {lib.package.startsWith('projective3d.personal.')&&<button className="subtle" disabled={disabled} onClick={()=>onInstall(lib)}>补装</button>}
    </div>)}
    {personal.map(tool=><ToolRow {...props} key={tool.library.package+':'+(imports.find(i=>sameLibrary(i,tool.library))?.alias??'')+':'+suggestedAlias(tool,imports)} tool={tool}/>)}
  </>;
}
