import type {SessionState} from '@projective3d/document';
import {useSyncExternalStore} from 'react';

// A complete, accepted intermediate evaluation for live views. Keep the
// document session as the only owner of revisions and history.
export class PlaneMotion {
  private current?:SessionState;
  private listeners=new Set<()=>void>();
  read=()=>this.current;
  subscribe=(listen:()=>void)=>{
    this.listeners.add(listen);
    return ()=>{this.listeners.delete(listen);};
  };
  publish(next:SessionState){
    if(next.pending||next.error||this.current&&next.snapshot.revision<=this.current.snapshot.revision)return false;
    this.current=next;
    this.listeners.forEach(f=>f());
    return true;
  }
  clear(){
    if(!this.current)return;
    this.current=undefined;
    this.listeners.forEach(f=>f());
  }
}

const empty=()=>undefined,ignore=()=>empty;
export function usePlaneMotion(store?:PlaneMotion){
  return useSyncExternalStore(store?.subscribe??ignore,store?.read??empty,empty);
}
