import {useLayoutEffect,useRef,useState,type RefObject} from 'react';
import type {DocumentSession,PersonalTool} from '@projective3d/document';
import {requestConstruction} from './commandProgramClient';
import {expansionRequest,commitExpansion,type ExpansionReply} from './personalExpansion';
import {Icon} from './Icon';

interface Props {
  id:string;
  session:RefObject<DocumentSession|null>;
  personal:readonly PersonalTool[];
  disabled:boolean;
}

export function PersonalExpandButton({id,session,personal,disabled}:Props){
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const pending=useRef<AbortController|null>(null);
  useLayoutEffect(()=>()=>pending.current?.abort(),[]);
  async function expand(){
    const model=session.current;
    if(!model||pending.current||disabled)return;
    const controller=new AbortController();
    pending.current=controller;
    setBusy(true);
    setError('');
    let worker:Worker|undefined;
    try{
      const task=expansionRequest(model,id,personal);
      worker=new Worker(new URL('./math.worker.ts',import.meta.url),{type:'module'});
      const result=await requestConstruction<ExpansionReply>(worker,task,
        data=>data.expandPersonal===id,controller.signal);
      if(!controller.signal.aborted&&model===session.current)commitExpansion(model,result);
    }catch(e){
      if(!controller.signal.aborted)setError(e instanceof Error?e.message:'无法展开');
    }finally{
      worker?.terminate();
      pending.current=null;
      if(!controller.signal.aborted)setBusy(false);
    }
  }
  return <>
    <button className="apply-button" aria-label="展开为普通构造" disabled={busy||disabled} onClick={expand}>
      <Icon name="unpack"/>{busy?'正在核对构造':'展开为普通构造'}
    </button>
    {error&&<div role="alert" className="exchange-error">{error}</div>}
  </>;
}
