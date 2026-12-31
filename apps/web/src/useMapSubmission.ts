import {useLayoutEffect,useRef,useState} from 'react';

// A closing window or a changed action must never commit a late worker reply.
export function useMapSubmission(){
  const [error,warn]=useState('');
  const [submitting,setSubmitting]=useState(false);
  const pending=useRef<AbortController|undefined>(undefined);
  useLayoutEffect(()=>()=>pending.current?.abort(),[]);
  function cancelCheck(){
    pending.current?.abort();pending.current=undefined;setSubmitting(false);
  }
  async function submit(action:(signal:AbortSignal)=>void|Promise<void>){
    if(pending.current)return;
    const check=new AbortController();
    pending.current=check;
    setSubmitting(true);
    try{await action(check.signal);}
    catch(e){
      if(!check.signal.aborted)warn(e instanceof Error?e.message:'无法完成变换');
    }finally{
      if(!check.signal.aborted){pending.current=undefined;setSubmitting(false);}
    }
  }
  return {error,warn,submitting,cancelCheck,submit};
}
