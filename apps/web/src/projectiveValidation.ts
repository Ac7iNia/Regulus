import type {ConstructionDefinition as Definition,ExactComplexInput} from '@projective3d/contracts';
import type {SessionState} from '@projective3d/document';
import {relationKind} from '@projective3d/basic';
import {acceptsValue,coefficient,difference,times} from '@projective3d/library';

type Results=SessionState['results'];
const zero=(z:ExactComplexInput)=>typeof z==='string'?z==='0':z.every(x=>x==='0');

// Cheap filters only. The worker checks incidence and supported exact
// fields on submission, without installing partially valid batches.
export function imageCandidate(map:Definition,d:Definition,results?:Results,_inverse=false){
  const h=results?.get(map.id),x=results?.get(d.id);
  if(h&&h.status!=='valid'||x&&x.status!=='valid')return false;
  if(relationKind(map)==='biform'){
    const pair=x?.value.matrix?.entries.flat()??d.parameters.literal;
    if(pair?.length===2&&pair.every(zero))return false;
  }
  if(h?.value.projectiveMap&&h.value.plane&&!['point','line','segment','circle','curve'].includes(d.kind))return false;
  if(h?.value.approximate&&!acceptsValue({acceptsNumeric:true},h.value))return false;
  return !x?.value.approximate||acceptsValue({acceptsNumeric:true},x.value);
}

// Reject a provably different intermediate pencil before composing.
// Two rational linear carriers agree iff their row spaces agree. The
// general transition test for conics, cubics and field extensions remains
// in the exact range evaluator.
export function canChain(first:Definition,after:Definition,results?:Results){
  if(relationKind(first)!=='range'||relationKind(after)!=='range')return true;
  const a=results?.get(first.id),b=results?.get(after.id);
  if(a?.status!=='valid'||b?.status!=='valid')return true;
  const x=a.value.matrix?.entries,y=b.value.matrix?.entries;
  if(x?.length!==8||y?.length!==8)return true;
  if(x[4][0]!==y[0][0]||x[4][1]!==y[0][1])return false;
  if(x[4][1]!=='1')return true;
  const basis=[x[4],x[5],y[0],y[1]].map(row=>row.slice(3));
  if(!basis.flat().every(v=>typeof v==='string'&&/^-?\d+(?:\/[1-9]\d*)?$/.test(v)))return true;
  const rows=basis.map(row=>row.map(v=>coefficient(v as string)));
  for(let i=0;i<2;i++){
    const pivot=rows[i],k=pivot.findIndex(q=>q[0]!==0n);
    if(k<0)return false;
    for(let j=i+1;j<rows.length;j++){
      const row=rows[j];
      rows[j]=row.map((c,n)=>difference(times(c,pivot[k]),times(pivot[n],row[k])));
    }
  }
  return rows.slice(2).every(row=>row.every(q=>q[0]===0n));
}

export type ImageValidationTask={validateImages:readonly Definition[];quartic?:boolean;revision:number;port:MessagePort};
export function validateImages(worker:Worker,state:SessionState,added:readonly Definition[],signal?:AbortSignal){
  const quartic=added.length===1&&added[0].kind==='surface'&&added[0].tool.name.includes('Quartic');
  const action=quartic?'曲面构造':'求像';
  return new Promise<void>((resolve,reject)=>{
    if(state.pending||state.error||signal?.aborted){reject(Error('作图状态已更改'));return;}
    const {port1,port2}=new MessageChannel();
    const timeout=setTimeout(()=>finish(action+'检查超时, 请重试'),30000);
    function abort(){finish('已取消'+action);}
    function failed(){finish(action+'检查失败, 请重试');}
    function finish(reason?:string){
      clearTimeout(timeout);
      worker.removeEventListener('error',failed);
      signal?.removeEventListener('abort',abort);
      port1.close();
      if(reason)reject(Error(reason));
      else resolve();
    }
    worker.addEventListener('error',failed);
    signal?.addEventListener('abort',abort,{once:true});
    port1.onmessage=e=>finish(e.data);
    port1.onmessageerror=failed;
    try{
      worker.postMessage({validateImages:added,quartic,revision:state.snapshot.revision,port:port2} satisfies ImageValidationTask,[port2]);
    }catch{port2.close();failed();}
  });
}
