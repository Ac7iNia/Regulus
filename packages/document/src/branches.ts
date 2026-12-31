import type {ConstructionResult,DisplayVector3 as V} from '@projective3d/contracts';
type Valid=Extract<ConstructionResult,{status:'valid'}>;
const distance=(a:V,b:V)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);
function samples(result:Valid){
  const finite=(p:V|null|undefined)=>p?.every(Number.isFinite)?p:null;
  if(result.value.approximate)return (result.display??[]).map(finite);
  const roots=result.value.section?.roots??result.value.system?.points??[];
  return roots.map((r,i)=>r.ideal||'admissible' in r&&!r.admissible?null:finite(result.sectionDisplay?.[i]));
}
// Branch labels belong to the current display session, never to the
// algebraic root order. Only match separated simple finite samples.
export function followBranches(previous:ConstructionResult|undefined,result:Valid):Valid{
  const points=samples(result);
  const fresh=points.map((_,i)=>i+1);
  const reset=(state:'start'|'multiple'|'lost'):Valid=>({...result,tracking:{labels:fresh,state}});
  const roots=result.value.section?.roots??result.value.system?.points;
  if(roots?.some(r=>r.multiplicity>1))return reset('multiple');
  if(!previous||previous.status!=='valid'||!previous.tracking)return reset('start');
  const old=samples(previous);
  const finite=(a:readonly (V|null)[])=>a.flatMap((p,i)=>p?[i]:[]);
  const a=finite(old),b=finite(points);
  if(old.length!==points.length||a.length!==b.length||previous.tracking.state==='multiple'||
     !!previous.value.approximate!==!!result.value.approximate)return reset('lost');
  if(!b.length)return reset('start');
  const labels=[...fresh],used=new Set<number>();
  for(const j of b){
    const ranked=a.map(i=>({i,d:distance(points[j]!,old[i]!)})).sort((x,y)=>x.d-y.d);
    const {i,d}=ranked[0];
    // Mutual nearest neighbors are insufficient for one root, e.g. a
    // finite point reappearing far away across infinity. Limit visual
    // matches to a local displacement in the current affine chart.
    const scale=Math.min(Math.hypot(...points[j]!,1),Math.hypot(...old[i]!,1));
    const label=previous.tracking.labels[i];
    if(!Number.isInteger(label)||label<1||label>labels.length||used.has(label)||d>scale||
       ranked[1]&&d*2>=ranked[1].d||b.some(k=>k!==j&&distance(old[i]!,points[k]!)<=2*d))return reset('lost');
    used.add(label);labels[j]=label;
  }
  // A hidden slot may have been occupied by a visible sample last time.
  // Reserve visible labels first, then assign unused labels to the rest.
  const spare=fresh.filter(label=>!used.has(label));
  let k=0;
  for(let i=0;i<points.length;i++)if(!points[i])labels[i]=spare[k++];
  return {...result,tracking:{labels,state:'local'}};
}
