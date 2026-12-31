import {createContext,useContext,type HTMLAttributes,type ReactNode} from 'react';
import {Icon} from './Icon';

// The pane supplies its title, drag affordance and window actions. Editors
// keep their own controls mounted even as the surrounding layout changes.
export const PaneHeader=createContext<{title:ReactNode;actions:ReactNode;drag:HTMLAttributes<HTMLElement>}|undefined>(undefined);

export function ViewHeader({plane=false,start,children}:{plane?:boolean;start?:ReactNode;children?:ReactNode}){
  const fallback=<span className="view-name"><Icon name={plane?'planeView':'cube'} size={16}/>{plane?'平面视图':'3D 视图'}</span>;
  return <EditorHeader className="view-corner" fallback={fallback} start={start}>{children}</EditorHeader>;
}

export function EditorHeader({className,fallback,start,children}:{
  className:string;fallback?:ReactNode;start?:ReactNode;children?:ReactNode;
}){
  const pane=useContext(PaneHeader);
  return <header className={className} {...pane?.drag}>
    {start}
    {pane?.title??fallback}
    {children}
    {pane&&<><span className="pane-space" aria-hidden="true"/><div className="pane-actions">{pane.actions}</div></>}
  </header>;
}
