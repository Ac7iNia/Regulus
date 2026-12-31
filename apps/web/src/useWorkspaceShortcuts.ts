import {visibilityChange} from './memberStyles';
import {selectedTracks} from './workspacePlayback';
import type {useWorkspaceGroups} from './WorkspaceGroups';
import {drawableIds,selectedObjects} from './selectionIds';
import {adjacentView,editingTarget,followClipboard,workspaceShortcut,type ActiveDrawing,type TabClipboard} from './workspaceShortcuts';
import {useEffect,useEffectEvent,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {supportsSphereSpace,type DragMode} from '@projective3d/contracts';
import {copyObjects,cutObjects,pasteObjects,pasteRoots,type DrawingClip,type PasteBinding,type DocumentSession} from '@projective3d/document';
import type {SessionState} from '@projective3d/document';
import {revealTreeObject} from './ObjectTree';
import {renameText} from './PageText';
import {canvasSliders} from './CanvasSliders';
import type {WorkspaceModel} from './App.tsx';

export function useSelectionState(state:SessionState,groups:ReturnType<typeof useWorkspaceGroups>,drawingKey:number,modes:React.RefObject<Map<string,DragMode>>){
  const [manualSelection,setSelection]=useState<readonly string[]>([]),[pickMany,setPickMany]=useState(false);
  const selection=groups.current?.ids??manualSelection;
  const [allIds,setAllIds]=useState<readonly string[]>();
  const allSelected=selection===allIds&&selection.length===state.definitions.filter(d=>!d.internal).length;
  useLayoutEffect(()=>{if(groups.current)setSelection(groups.current.ids);},[groups.current]);
  const multipleRef=useRef(pickMany);
  const selected=!groups.current&&selection.length===1?selection[0]:null;
  const multiple=selection.length>1||!!groups.current&&selection.length>0;
  const mode=selected?modes.current.get(selected)??'horizontal':'horizontal';
  const drawingIds=useMemo(()=>selection.length?drawableIds(selection,state.definitions):[],[selection,state.definitions]);
  const [tracksOpen,showTracks]=useState(false);
  const trackButton=useRef<HTMLButtonElement>(null);
  const tracks=useMemo(()=>multiple?selectedTracks(selection,state):undefined,[multiple,selection,state.definitions,state.results]);
  const sliders=useMemo(()=>canvasSliders(state),[state.definitions,state.results]);
  useEffect(()=>showTracks(false),[selection,drawingKey]);
  useEffect(()=>{setSelection(ids=>selectedObjects(ids,state.definitions));},[state.definitions]);
  return {manualSelection,setSelection,selection,allIds,setAllIds,allSelected,multipleRef,selected,multiple,mode,drawingIds,
    tracksOpen,showTracks,trackButton,tracks,sliders,pickMany,setPickMany};
}

export function useWorkspaceShortcuts(workspace:WorkspaceModel,otherViews:readonly {id:string}[],save:(as?:boolean)=>void,activeProjectId:string,
  confirmDeletion?:(ids:readonly string[])=>boolean){
  const {scene,setSelectedText,modes,panes,setSearch,fileInput,commandWindow,groups,setLocks,isolation,isolate,selection,
    pinId,setPinId,drafts,select,selectText,selectMembers,openCollection,setAnchors,selectedObject,
    page,selectedText,canFocus,state,dragging,selectedCameraId,pickCamera,masks,changeVisibility,editText,dependencyRoot,
    inspectDependencies,renameAt,requestRename,setAllIds,allSelected,menu,setMenu,setCollapsed,perform,active,choose,
    parameterTool,controls,insertActive,cameraKey,recallTool}=workspace;
  const [clipboard,setClipboard]=useState<TabClipboard>();
  const previousDrawing=useRef<ActiveDrawing|undefined>(undefined);
  useLayoutEffect(()=>{
    const sheet=workspace.session.current?.document.workspace;
    if(!sheet)return;
    const previous=previousDrawing.current,current={id:activeProjectId,sheet};
    previousDrawing.current=current;
    if(previous&&previous.id!==current.id)setClipboard(clip=>clip&&followClipboard(clip,previous,current));
  },[activeProjectId,workspace.drawingKey,workspace.ready,workspace.session]);
  const roots=useMemo(()=>clipboard?pasteRoots(clipboard):[],[clipboard]);
  const [bindingKey,showBindings]=useState<number>();
  const binding=bindingKey===workspace.drawingKey&&!!clipboard;
  function deleteObjects(ids:readonly string[],includeTexts=false){
    if(confirmDeletion?.(ids)===false)return;
    perform(m=>{
      const before=m.document.definitions;
      m.change(doc=>{
        if(!includeTexts||!doc.pageTexts.length)return doc.deleteMany(ids);
        // Only explicit select-all includes page text. Deleting a referenced
        // point alone must preserve its dynamic text and missing-input warning.
        doc.begin();
        try{
          doc.deleteMany(ids);
          doc.setPageTexts([]);
          doc.end();
        }catch(error){doc.end(true);throw error;}
      });
      if(includeTexts){setAllIds(undefined);select(null);}
      const live=new Set(m.document.definitions.map(d=>d.id));
      const removed=before.filter(d=>!live.has(d.id)).map(d=>d.id);
      if(!removed.length)return;
      const removedSet=new Set(removed);
      for(const id of removed)modes.current.delete(id);
      if(selection.some(id=>removedSet.has(id))){select(null);setAllIds(undefined);}
      if(pinId&&removedSet.has(pinId))setPinId(undefined);
      if(renameAt&&removedSet.has(renameAt.id))requestRename(undefined);
      if(dependencyRoot&&removedSet.has(dependencyRoot))inspectDependencies(undefined);
      isolate(current=>{
        if(!current||!removed.some(id=>current.has(id)))return current;
        const kept=new Set([...current].filter(id=>!removedSet.has(id)));
        return kept.size?kept:null;
      });
      setLocks(current=>{
        if(!removed.some(id=>current.has(id)))return current;
        const next=new Set(current);
        for(const id of removed)next.delete(id);
        return next;
      });
      setAnchors(current=>{
        if(!removed.some(id=>current.has(id)))return current;
        const next=new Map(current);
        for(const id of removed)next.delete(id);
        return next;
      });
      for(const [view,hidden] of masks){
        const stale=removed.filter(id=>hidden.has(id));
        if(stale.length)changeVisibility(view,stale,false);
      }
    });
  }
  function deleteObject(id:string){deleteObjects([id]);}

  function travelHistory(action:'undo'|'redo'){
    drafts.flush();
    // One pane may just have completed a linked construction for another.
    // Reconcile only the inputs that disappeared from the shared document.
    setMenu(null);
    perform(model=>model.change(sheet=>action==='redo'?sheet.redo():sheet.undo()));
  }
  const canEdit=!dragging&&!active&&!parameterTool&&!insertActive&&!binding;
  const canCopy=canEdit&&(selection.length>0||!!selectedText||allSelected||!!groups.current);
  function copySelection(cut=false){
    setMenu(null);
    perform(m=>{
      const clip=copyObjects(m.document,{ids:selection,textId:selectedText?.id,collectionId:groups.current?.id,all:allSelected},cut);
      if(cut){m.change(doc=>cutObjects(doc,clip));select(null);}
      setClipboard(clip);
    });
  }
  function applyPaste(m:DocumentSession,clip:DrawingClip,bindings?:ReadonlyMap<string,PasteBinding>){
    m.change(doc=>{
      const copy=pasteObjects(doc,clip,bindings);
      if(copy.ids.length)selectMembers(copy.ids);
      else if(copy.textId)selectText(copy.textId);
      else if(copy.collectionId)openCollection(copy.collectionId);
    });
    setSearch(null);
  }
  const pasteBindings=binding&&clipboard?{
    clip:clipboard,roots,state,names:workspace.names,tools:workspace.library.tools,selected:selectedObject,
    onPick:()=>{workspace.setStyleBrush(null);select(null);},
    onCancel:()=>showBindings(undefined),
    onPaste:(bindings?:ReadonlyMap<string,PasteBinding>)=>{
      const model=workspace.session.current;
      if(!model||model.document.editing||dragging||active||parameterTool||insertActive)throw new Error('请先结束当前操作');
      applyPaste(model,clipboard,bindings);
      workspace.setError('');
      showBindings(undefined);
    }
  }:undefined;
  const editActions={
    selectAll:canEdit&&(state.definitions.length||page.texts.length||state.collections?.length)?()=>{
      const ids=state.definitions.filter(d=>!d.internal).map(d=>d.id);
      setMenu(null);selectMembers(ids);setAllIds(ids);
    }:undefined,
    copy:canCopy?()=>copySelection():undefined,
    cut:canCopy?()=>copySelection(true):undefined,
    rebind:canEdit&&clipboard&&roots.length?()=>{setMenu(null);showBindings(workspace.drawingKey);}:undefined,
    pasteDirect:canEdit&&clipboard?()=>{setMenu(null);perform(m=>applyPaste(m,clipboard));}:undefined,
    paste:canEdit&&clipboard?()=>{
      setMenu(null);
      perform(m=>{
        if(roots.length&&m.document.workspace!==clipboard.source)showBindings(workspace.drawingKey);
        else applyPaste(m,clipboard);
      });
    }:undefined
  };
  const shortcut=useEffectEvent((e:KeyboardEvent)=>{
    const saving=(e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s';
    const target=e.target instanceof Element?e.target:null;
    const deleteAll=allSelected&&e.key==='Delete'&&target?.matches('[data-editor-scope="page-text"]');
    if(e.key==='Delete'&&!allSelected&&panes.active==='line-space'&&
      (!target||target===document.body||target.closest('#line-space'))&&
      !panes.host.current?.querySelector('#line-space .line-space[data-selection-visible]'))return;
    const tab=e.key==='Tab',space=e.key===' ';
    const change=tab&&selection.length?visibilityChange(state.definitions,selection):undefined;
    const action=workspaceShortcut(e,{canSaveAs:workspace.ready,editing:!deleteAll&&(!saving||e.shiftKey)&&editingTarget(e.composedPath(),e),dragging,
      modal:binding||!!menu||!!target?.closest('dialog[open]')||!!document.querySelector('dialog:modal, [aria-modal="true"]')||(tab||space)&&!!document.querySelector(
        'dialog[open], [role="dialog"]:not([hidden]), .popup:not([hidden]), .selection-style-popover, .command-list, [role="menu"]:not([hidden])'),
      canRecall:space&&!!recallTool.current&&workspace.ready&&!panes.algebraActive&&!insertActive&&!workspace.toolRequest&&
        (panes.active==='line-space'||panes.active==='sphere-space'||workspace.viewTools.has(panes.active)&&!parameterTool),
      canToggleVisible:!!change,canRepeat:!!active&&!parameterTool&&controls.modes.includes('repeat'),
      multipleViews:!!otherViews.length&&(!panes.compact||panes.collapsed),
      busy:!!active||!!parameterTool||insertActive,canStepBack:!!controls.back,selected:canCopy||!!selectedObject||selection.length>0||!!selectedText||!!selectedCameraId,
      canFocus:panes.active.startsWith('plane-')?!!selectedObject&&!panes.algebraActive&&workspace.planeWindows.focus.has(panes.active):
        panes.active==='sphere-space'?!!selectedObject&&supportsSphereSpace(selectedObject.kind,selectedObject.tool.name)&&
        !workspace.sphereSpace?.hidden?.includes(selectedObject.id):canFocus(cameraKey)});
    if(!action)return;
    if(action==='previous-tool'){
      if(recallTool.current?.())e.preventDefault();
      return;
    }
    if(action==='copy'||action==='cut'||action==='paste'||action==='selectAll'){
      if(!editActions[action]||action==='copy'&&!window.getSelection()?.isCollapsed)return;
      e.preventDefault();editActions[action]();return;
    }
    e.preventDefault();
    switch(action){
      case 'previous-view':case 'next-view':{
        const id=adjacentView(panes.active,otherViews,action==='next-view'?1:-1);
        panes.maximize(undefined);panes.raise(id);
        requestAnimationFrame(()=>{
          const host=panes.host.current;
          if(!host||editingTarget([document.activeElement??document]))return;
          const panel=CSS.escape(id==='view'?'view-pane':id);
          const tab=host.querySelector<HTMLElement>('.workspace-tabs [role=tab][aria-selected=true][aria-controls="'+panel+'"]');
          (tab??host.querySelector<HTMLElement>('#'+panel))?.focus({preventScroll:true});
        });
        return;
      }
      case 'repeat':controls.setMode(controls.mode==='once'?'repeat':'once');return;
      case 'cancel':if(isolation)isolate(null);pickCamera(undefined);setSelectedText(undefined);choose(null);return;
      case 'back':controls.back?.();return;
      case 'toggle-visible':if(change)workspace.applySelectionStyle(change.ids,{visible:change.visible});return;
      case 'delete':
        if(selectedCameraId)panes.host.current?.querySelector<HTMLButtonElement>('[aria-label="删除摄像机"]')?.click();
        else if(selectedText)page.remove(selectedText.id);
        else if(selection.length||allSelected)deleteObjects(selection,allSelected);
        return;
      case 'focus':
        if(panes.active.startsWith('plane-'))workspace.planeWindows.focus.get(panes.active)?.();
        else if(panes.active==='sphere-space')workspace.focusSphere(n=>n+1);
        else scene.get(cameraKey)?.focusObject(selectedObject!.id);
        return;
      case 'save':save();return;
      case 'saveAs':save(true);return;
      case 'open':fileInput.current?.click();return;
      case 'command':panes.maximize(undefined);panes.raise('command');commandWindow.reveal();return;
      case 'rename':{
        if(selectedCameraId){panes.host.current?.querySelector<HTMLInputElement>('[aria-label="摄像机名称"]')?.focus();return;}
        if(selectedText){renameText(editText,selectedText.id);return;}
        if(selection.length>1){workspace.setBatchRenameIds(selection);return;}
        if(panes.maximized!=='objects')panes.maximize(undefined);
        setCollapsed(false);
        setSearch(null);
        const id=selectedObject?.id;
        requestAnimationFrame(()=>{
          if(!id)return;
          const row=revealTreeObject(panes.host.current,id);
          row?.querySelector<HTMLButtonElement>('[data-rename]')?.click();
          row?.querySelector<HTMLInputElement>('.card-rename input')?.focus();
        });return;
      }
      case 'undo':case 'redo':travelHistory(action);return;
    }
  });
  useEffect(()=>{
    const key=(e:KeyboardEvent)=>shortcut(e);
    window.addEventListener('keydown',key);
    return()=>window.removeEventListener('keydown',key);
  },[]);
  return {deleteObjects,deleteObject,editActions,travelHistory,pasteBindings};
}
