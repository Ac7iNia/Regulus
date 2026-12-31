import {useId,useLayoutEffect,useRef,useState} from 'react';
import {ABOUT_INFO,REGULUS_WORDMARK_PATH} from './AboutPage';
import type {DraftEntry} from './drafts';
import {Icon,REGULUS_EMBLEM_LINES} from './Icon';
import {
  BUILTIN_STARTUP_TEMPLATES,
  deleteCustomTemplate,
  exportCustomTemplateFile,
  importCustomTemplateFile,
  listCustomTemplates,
  listRecentProjects,
  MAX_TEMPLATE_NAME_LENGTH,
  readStartupDialogPreference,
  removeRecentProject,
  renameCustomTemplate,
  writeStartupDialogPreference,
  type BuiltinTemplateId,
  type CustomStartupTemplate,
  type RecentProjectEntry,
} from './startupTemplates';
import './startupDialog.css';

export interface StartupDialogProps{
  ready:boolean;
  drafts:readonly DraftEntry[];
  onSelectBuiltin(id:BuiltinTemplateId):void;
  onSelectCustom(template:CustomStartupTemplate):void;
  onOpenLocal():void;
  onOpenRecent(entry:RecentProjectEntry):void;
  onOpenDraft(key:string):void;
  onExportTemplate(fileName:string,content:string):void;
  onClose():void;
  initialCustomTemplates?:readonly CustomStartupTemplate[];
  initialRecentProjects?:readonly RecentProjectEntry[];
  initialShowOnStartup?:boolean;
}

function formatTimestamp(time:number){
  return new Date(time).toLocaleString('zh-CN',{hour12:false});
}

function loadTemplates(initial?:readonly CustomStartupTemplate[]):CustomStartupTemplate[]{
  if(initial)return [...initial];
  if(typeof localStorage==='undefined')return [];
  return listCustomTemplates(localStorage);
}

function loadRecent(initial?:readonly RecentProjectEntry[]):RecentProjectEntry[]{
  if(initial)return [...initial];
  if(typeof localStorage==='undefined')return [];
  return listRecentProjects(localStorage);
}

function loadShowOnStartup(initial?:boolean):boolean{
  if(initial!==undefined)return initial;
  if(typeof localStorage==='undefined')return true;
  return readStartupDialogPreference(localStorage);
}

export function StartupBanner(){
  return <div className="startup-banner">
    <svg className="startup-banner-art" viewBox="0 0 680 196" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <g className="startup-banner-grid" strokeWidth="0.75">
        <line x1="0" y1="158" x2="680" y2="158"/>
        <line x1="364" y1="0" x2="364" y2="196"/>
        <ellipse cx="520" cy="98" rx="188" ry="62" transform="rotate(-11 520 98)"/>
        <ellipse cx="520" cy="98" rx="116" ry="38" transform="rotate(-11 520 98)"/>
      </g>
      <g className="startup-banner-emblem" transform="translate(324 -56) scale(1.92) rotate(-9 100 100)">
        {REGULUS_EMBLEM_LINES.map(([d,sw,op],i)=>(
          <path key={i} d={d} strokeWidth={+(sw*0.92).toFixed(2)} opacity={+(op<0.5?op*0.85:op*0.92).toFixed(2)}/>
        ))}
      </g>
    </svg>
    <div className="startup-banner-brand">
      <svg className="startup-wordmark" viewBox="0 -54 235 77" fill="currentColor" role="img" aria-label={ABOUT_INFO.name}>
        <title>{ABOUT_INFO.name}</title>
        <path d={REGULUS_WORDMARK_PATH}/>
      </svg>
      <span className="startup-version">{ABOUT_INFO.version}</span>
    </div>
  </div>;
}

export function StartupDialog({
  ready,
  drafts,
  onSelectBuiltin,
  onSelectCustom,
  onOpenLocal,
  onOpenRecent,
  onOpenDraft,
  onExportTemplate,
  onClose,
  initialCustomTemplates,
  initialRecentProjects,
  initialShowOnStartup,
}:StartupDialogProps){
  const dialog=useRef<HTMLDialogElement>(null);
  const snapshotScope=useId();
  const importInput=useRef<HTMLInputElement>(null);
  const renameInput=useRef<HTMLInputElement>(null);
  const [customTemplates,setCustomTemplates]=useState<CustomStartupTemplate[]>(()=>loadTemplates(initialCustomTemplates));
  const [recentProjects,setRecentProjects]=useState<RecentProjectEntry[]>(()=>loadRecent(initialRecentProjects));
  const [showOnStartup,setShowOnStartup]=useState<boolean>(()=>loadShowOnStartup(initialShowOnStartup));
  const [renamingId,setRenamingId]=useState<string|null>(null);
  const [renameValue,setRenameValue]=useState('');
  const [error,setError]=useState('');

  useLayoutEffect(()=>{
    const node=dialog.current!;
    node.showModal();
    return ()=>node.close();
  },[]);

  useLayoutEffect(()=>{
    if(renamingId){
      renameInput.current?.focus();
      renameInput.current?.select();
    }
  },[renamingId]);

  function toggleStartupPreference(next:boolean){
    setShowOnStartup(next);
    try{
      if(typeof localStorage!=='undefined')writeStartupDialogPreference(localStorage,next);
    }catch{
      setError('无法保存启动窗口偏好');
    }
  }

  function handleDeleteTemplate(id:string){
    setError('');
    if(renamingId===id)setRenamingId(null);
    try{
      if(typeof localStorage!=='undefined')setCustomTemplates(deleteCustomTemplate(localStorage,id));
      else setCustomTemplates(list=>list.filter(item=>item.id!==id));
    }catch(err){
      setError(err instanceof Error?err.message:'无法删除模板');
    }
  }

  function handleCommitRename(id:string){
    setError('');
    try{
      if(typeof localStorage!=='undefined')setCustomTemplates(renameCustomTemplate(localStorage,id,renameValue));
      setRenamingId(null);
    }catch(err){
      setError(err instanceof Error?err.message:'无法重命名模板');
    }
  }

  function handleExportTemplate(template:CustomStartupTemplate){
    setError('');
    try{
      const {fileName,content}=exportCustomTemplateFile(template);
      onExportTemplate(fileName,content);
    }catch(err){
      setError(err instanceof Error?err.message:'无法导出模板');
    }
  }

  async function handleImportFiles(files:readonly File[]){
    setError('');
    for(const file of files){
      try{
        const text=await file.text();
        if(typeof localStorage!=='undefined'){
          const {templates}=importCustomTemplateFile(localStorage,file.name,text);
          setCustomTemplates(templates);
        }
      }catch(err){
        setError(err instanceof Error?err.message:'无法读取模板文件');
        break;
      }
    }
  }

  function handleRemoveRecent(id:string){
    setError('');
    try{
      if(typeof localStorage!=='undefined')setRecentProjects(removeRecentProject(localStorage,id));
      else setRecentProjects(list=>list.filter(item=>item.id!==id));
    }catch{
      setError('无法移除最近工程');
    }
  }

  function runAction(fn:()=>void){
    setError('');
    try{fn();}
    catch(err){setError(err instanceof Error?err.message:'无法打开工程');}
  }

  const hasRecentOrDrafts=recentProjects.length>0||drafts.length>0;

  return <dialog
    ref={dialog}
    className="startup-dialog"
    aria-modal="true"
    aria-label="启动窗口"
    onCancel={e=>{
      if(renamingId){
        e.preventDefault();
        setRenamingId(null);
        setError('');
        return;
      }
      onClose();
    }}
    onKeyDown={e=>e.stopPropagation()}
    onClick={event=>{
      if(event.target!==event.currentTarget)return;
      const r=event.currentTarget.getBoundingClientRect();
      if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)onClose();
    }}
  >
    <StartupBanner/>
    <div className="startup-body">
      <section className="startup-column" aria-label="新建与模板">
        <div className="startup-col-head">
          <h2>新建与模板</h2>
          <button
            type="button"
            className="startup-head-action"
            aria-label="导入模板"
            title="导入 .rgl 模板"
            onClick={()=>importInput.current?.click()}
          >
            <Icon name="import" size={14}/>导入模板
          </button>
          <input
            ref={importInput}
            type="file"
            accept=".rgl,.json"
            hidden
            aria-label="导入模板文件"
            onChange={e=>{
              const files=Array.from(e.currentTarget.files??[]);
              e.currentTarget.value='';
              if(files.length)void handleImportFiles(files);
            }}
          />
        </div>
        <div className="startup-list">
          {BUILTIN_STARTUP_TEMPLATES.map(tpl=>(
            <button
              key={tpl.id}
              type="button"
              className="startup-item"
              disabled={tpl.id!=='blank'&&!ready}
              onClick={()=>runAction(()=>onSelectBuiltin(tpl.id))}
            >
              <Icon name={tpl.icon} size={16}/>
              <span className="startup-item-label">{tpl.name}</span>
            </button>
          ))}
          {customTemplates.length>0&&<>
            <div className="startup-subhead">自定义模板</div>
            {customTemplates.map(tpl=>renamingId===tpl.id?(
              <form
                key={tpl.id}
                className="startup-rename-form"
                onSubmit={e=>{
                  e.preventDefault();
                  handleCommitRename(tpl.id);
                }}
              >
                <input
                  ref={renameInput}
                  value={renameValue}
                  maxLength={MAX_TEMPLATE_NAME_LENGTH}
                  aria-label="新模板名称"
                  onChange={e=>{setRenameValue(e.target.value);setError('');}}
                />
                <button type="submit" className="accent">确定</button>
                <button type="button" className="subtle" onClick={()=>{setRenamingId(null);setError('');}}>取消</button>
              </form>
            ):(
              <div key={tpl.id} className="startup-row">
                <button
                  type="button"
                  className="startup-item"
                  disabled={!ready}
                  title={tpl.name}
                  onClick={()=>runAction(()=>onSelectCustom(tpl))}
                >
                  <Icon name="templates" size={16}/>
                  <span className="startup-item-label">{tpl.name}</span>
                </button>
                <div className="startup-row-actions">
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={'导出模板 '+tpl.name}
                    title="导出 .rgl"
                    onClick={()=>handleExportTemplate(tpl)}
                  >
                    <Icon name="export" size={14}/>
                  </button>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={'重命名模板 '+tpl.name}
                    title="重命名"
                    onClick={()=>{setRenamingId(tpl.id);setRenameValue(tpl.name);setError('');}}
                  >
                    <Icon name="edit" size={14}/>
                  </button>
                  <button
                    type="button"
                    className="icon-button danger"
                    aria-label={'删除模板 '+tpl.name}
                    title="删除"
                    onClick={()=>handleDeleteTemplate(tpl.id)}
                  >
                    <Icon name="trash" size={14}/>
                  </button>
                </div>
              </div>
            ))}
          </>}
        </div>
        <div className="startup-open-local">
          <button
            type="button"
            className="startup-item"
            disabled={!ready}
            onClick={()=>runAction(onOpenLocal)}
          >
            <Icon name="open" size={16}/>
            <span className="startup-item-label">打开本地工程 (.rgl)</span>
          </button>
        </div>
      </section>

      <section className="startup-column" aria-label="最近工程">
        <div className="startup-col-head">
          <h2>最近工程</h2>
        </div>
        {hasRecentOrDrafts&&<p id={snapshotScope} className="startup-scope">本机快照和草稿仅含绘图. 完整工程请从磁盘打开.</p>}
        {!hasRecentOrDrafts?(
          <div className="startup-empty">暂无最近工程</div>
        ):(
          <div className="startup-list">
            {recentProjects.map(entry=>(
              <div key={entry.id} className="startup-row">
                <button
                  type="button"
                  className="startup-item startup-recent-item"
                  disabled={!ready}
                  aria-describedby={snapshotScope}
                  title={entry.source||entry.name}
                  onClick={()=>runAction(()=>onOpenRecent(entry))}
                >
                  <Icon name="file" size={16}/>
                  <span className="startup-recent-meta">
                    <strong>{entry.name}</strong>
                    <time dateTime={new Date(entry.timestamp).toISOString()}>{formatTimestamp(entry.timestamp)}</time>
                  </span>
                </button>
                <div className="startup-row-actions">
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={'移除最近工程 '+entry.name}
                    title="从列表移除"
                    onClick={()=>handleRemoveRecent(entry.id)}
                  >
                    <Icon name="close" size={13}/>
                  </button>
                </div>
              </div>
            ))}
            {drafts.length>0&&<>
              <div className="startup-subhead">本机草稿</div>
              {drafts.map(draft=>(
                <button
                  key={draft.key}
                  type="button"
                  className="startup-item startup-recent-item"
                  disabled={!ready}
                  aria-describedby={snapshotScope}
                  title={draft.names||'本机草稿'}
                  onClick={()=>runAction(()=>onOpenDraft(draft.key))}
                >
                  <Icon name="draftRestore" size={15}/>
                  <span className="startup-recent-meta">
                    <strong>{draft.names||'本机草稿'}</strong>
                    <time dateTime={new Date(draft.time).toISOString()}>{formatTimestamp(draft.time)}</time>
                  </span>
                </button>
              ))}
            </>}
          </div>
        )}
      </section>
    </div>
    {error&&<div className="startup-error" role="alert">{error}</div>}
    <footer className="startup-footer">
      <label className="startup-pref">
        <input
          type="checkbox"
          checked={showOnStartup}
          onChange={e=>toggleStartupPreference(e.target.checked)}
        />
        启动时显示
      </label>
      <button type="button" className="subtle" onClick={onClose}>关闭</button>
    </footer>
  </dialog>;
}
