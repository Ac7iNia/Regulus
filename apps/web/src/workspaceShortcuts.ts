import type {DrawingClip} from '@projective3d/document';

export type TabClipboard=DrawingClip&{awayFrom?:string};
export type ActiveDrawing={id:string;sheet:DrawingClip['source']};

// Tab switches rebuild the workspace from a snapshot. A file load within
// one tab (including replacement of a placeholder) starts a new drawing.
export function followClipboard(clip:TabClipboard,from:ActiveDrawing,to:ActiveDrawing):TabClipboard{
  if(from.id===to.id)return clip;
  if(clip.source===from.sheet)return {...clip,awayFrom:from.id};
  if(clip.awayFrom===to.id)return {...clip,source:to.sheet,awayFrom:undefined};
  return clip;
}

type Context={canSaveAs?:boolean;canRepeat?:boolean;canRecall?:boolean;editing:boolean;dragging:boolean;modal:boolean;busy:boolean;canStepBack:boolean;selected:boolean;canFocus:boolean;multipleViews?:boolean;canToggleVisible?:boolean};
type Key=Pick<KeyboardEvent,'key'|'altKey'|'metaKey'|'ctrlKey'|'shiftKey'|'isComposing'|'defaultPrevented'|'repeat'>;
export function workspaceShortcut(e:Key,c:Context){
  if(c.editing||c.dragging||c.modal||e.defaultPrevented||e.isComposing||e.repeat)return;
  const key=e.key.toLowerCase();
  if(e.altKey){
    if(!c.multipleViews||e.ctrlKey||e.metaKey||e.shiftKey)return;
    if(key==='pageup')return 'previous-view';
    if(key==='pagedown')return 'next-view';
    return;
  }
  if(e.ctrlKey||e.metaKey){
    if(key==='z')return e.shiftKey?'redo':'undo';
    if(c.canSaveAs&&e.shiftKey&&key==='s')return 'saveAs';
    if(e.shiftKey)return;
    if(key==='y')return 'redo';
    if(key==='s')return 'save';
    if(key==='o')return 'open';
    if(c.busy)return;
    if(key==='a')return 'selectAll';
    if(key==='v')return 'paste';
    if(key==='c'&&c.selected)return 'copy';
    if(key==='x'&&c.selected)return 'cut';
    return;
  }
  if(e.shiftKey)return;
  if(key==='escape')return 'cancel';
  if(key===' '&&c.canRecall)return 'previous-tool';
  if(key==='r'&&c.canRepeat)return 'repeat';
  if(key==='backspace'&&c.canStepBack)return 'back';
  if(c.busy)return;
  if(key==='/')return 'command';
  if(key==='tab'&&c.canToggleVisible)return 'toggle-visible';
  if(!c.selected)return;
  if(key==='f2')return 'rename';
  if(key==='delete')return 'delete';
  if(key==='f'&&c.canFocus)return 'focus';
}

export function adjacentView(current:string,sheets:readonly {id:string}[],direction:1|-1){
  const ids=['view',...sheets.map(s=>s.id)];
  const currentIndex=Math.max(0,ids.indexOf(current));
  return ids[(currentIndex+direction+ids.length)%ids.length];
}

export function editingTarget(path:EventTarget[],key?:Pick<KeyboardEvent,'ctrlKey'|'metaKey'|'key'>){
  return path.some(item=>{
    const el=item as HTMLElement;
    const scope=el.getAttribute?.('data-editor-scope');
    // A focused text block may undo its last move or save the drawing, but
    // must not delete or rename the geometry that was selected before it.
    if(scope==='page-text')return !key?.ctrlKey&&!key?.metaKey;
    if(scope==='commands')return true;
    if(key?.key===' '&&(['BUTTON','SUMMARY','A'].includes(el.tagName)||
      ['button','checkbox','radio','switch','tab','option','menuitem','slider'].includes(el.getAttribute?.('role')??'')))return true;
    if(el.tagName==='INPUT'&&(el as HTMLInputElement).type==='range'&&(key?.ctrlKey||key?.metaKey))return false;
    return el.isContentEditable||['INPUT','TEXTAREA','SELECT','MATH-FIELD'].includes(el.tagName)||
      ['textbox','searchbox','combobox'].includes(el.getAttribute?.('role')??'');
  });
}

// Keep entry IDs only. Returning to a tool starts a fresh construction.
export class RecentTools {
  private last?:string;
  private previous?:string;
  remember(id:string|null){
    if(!id||this.last===id)return;
    this.previous=this.last;
    this.last=id;
  }
  target(active:string|null){
    return active===this.last?this.previous:this.last;
  }
}
