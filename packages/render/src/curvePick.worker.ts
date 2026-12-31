import {refineCurveCandidate} from './curvePicking.ts';
import type {PickBatch,PickResults} from './curvePickRetry.ts';

// No sampled geometry, screen state or object references cross this
// boundary. The caller rechecks the camera and repeats depth competition.
let deadline:number|undefined;
self.onmessage=({data}:MessageEvent<PickBatch>)=>{
  const until=deadline??=performance.now()+750;
  const hits:PickResults=[];
  for(const task of data){
    const now=performance.now();
    if(now>=until)break;
    // Reserve time for the unseen tail across batch boundaries. As soon
    // as inexpensive cases finish, later cases inherit their unused time.
    const left=data.remaining-hits.length;
    const slice=left>1?now+(until-now)/left:until;
    const point=refineCurveCandidate(...task,slice,()=>{
      if(slice<until)(hits.pending??=[]).push(hits.length);
    });
    if(performance.now()>=until)break;
    hits.push(point);
  }
  self.postMessage(hits);
};
