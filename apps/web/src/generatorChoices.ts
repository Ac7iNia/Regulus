import type {ConstructionDefinition as Definition,DisplayVector3,ExactComplexInput,GeometryValue} from '@projective3d/contracts';
import type {SessionState} from '@projective3d/document';
import {BASIC_IMPORT} from '@projective3d/basic';
import {coefficient,plus,sameLibrary,times,zero} from '@projective3d/library';
import {hasImaginaryRulings,previewGenerators,PROJECTIVE_IMPORT} from '@projective3d/basic/projective';
import type {GeneratorLine} from '@projective3d/render';
import type {ToolDraft} from './personalSelection.ts';
import {hasLibrary} from './toolkit.ts';

type Choice=GeneratorLine&{carrier:Definition;branch:number};

// At a selected *exact* point, only offer a carrier with a known incidence.
// A nearby rendered surface is insufficient. Keep arbitrary field extensions
// in the kernel, and limit pointer-time arithmetic to small rational tuples.
function incident(point:Definition,p:GeometryValue,carrier:Definition,q:GeometryValue){
  if(sameLibrary(carrier.tool,BASIC_IMPORT)){
    if(carrier.tool.name==='SphereCenterPoint'&&carrier.inputs[1]===point.id)return true;
    if(['SphereFourPoints','QuadricPoints'].includes(carrier.tool.name)&&carrier.inputs.includes(point.id))return true;
  }
  if(sameLibrary(point.tool,BASIC_IMPORT)){
    if(['IntersectLineSphere','IntersectLineQuadric'].includes(point.tool.name)&&point.inputs[1]===carrier.id)return true;
    if(['PointOnSphere','PointOnSphereChart','SpherePoint','PointOnQuadric'].includes(point.tool.name)&&point.inputs[0]===carrier.id)return true;
  }
  if(sameLibrary(point.tool,PROJECTIVE_IMPORT)&&['ContactPoint','ContactPointSphere'].includes(point.tool.name)
    &&point.inputs[0]===carrier.id)return true;
  if(!p.coordinates||q.coefficients?.length!==10)return false;
  function rational(z:ExactComplexInput){
    const [r,i]=typeof z==='string'?[z,'0']:z;
    return i==='0'&&r.length<=120&&/^-?\d+(?:\/[1-9]\d*)?$/.test(r)?coefficient(r):undefined;
  }
  const x=p.coordinates.map(rational);
  if(x.includes(undefined))return false;
  const pairs=[[0,0],[1,1],[2,2],[3,3],[0,1],[0,2],[0,3],[1,2],[1,3],[2,3]];
  let sum=zero;
  for(const [i,[j,k]] of pairs.entries()){
    const a=rational(q.coefficients[i]);
    if(!a)return false;
    sum=plus(sum,times(a,times(x[j]!,x[k]!)));
  }
  return sum[0]===0n;
}

export function generatorChoices(d:ToolDraft,state:Pick<SessionState,'pending'|'definitions'|'results'|'imports'>){
  if(d.tool!=='Line'||d.anchor||d.inputs.length!==1||state.pending||!hasLibrary(state.imports,PROJECTIVE_IMPORT))return;
  const point=d.inputs[0];
  if(point.kind!=='point')return;
  const attached=state.results.get(point.id);
  if(attached&&attached.status!=='valid')return;
  const a=attached?.display?.[0]??d.positions?.get(point.id);
  if(!a)return;
  const lines:Choice[]=[];
  const imaginary=(carrier:Definition,branch:number)=>lines.push({id:carrier.id+':'+branch,
    a,imaginary:true,carrierId:carrier.id,carrierName:carrier.name,carrier,branch});
  if(attached&&!attached.value.approximate){
    for(const carrier of state.definitions){
      if((carrier.kind!=='sphere'&&carrier.kind!=='quadric')||carrier.appearance?.visible===false)continue;
      const r=state.results.get(carrier.id);
      if(r?.status!=='valid'||!hasImaginaryRulings(r)||!incident(point,attached.value,carrier,r.value))continue;
      imaginary(carrier,1);imaginary(carrier,2);
    }
    if(lines.length||point.tool.name!=='PointOnQuadric')return lines.length?{point,lines}:undefined;
  }
  if(!sameLibrary(point.tool,BASIC_IMPORT)||!['PointOnQuadric','PointOnSphere','PointOnSphereChart'].includes(point.tool.name))return;
  const carrier=state.definitions.find(o=>o.id===point.inputs[0]&&(o.kind==='quadric'||o.kind==='sphere'));
  if(!carrier)return;
  const result=state.results.get(carrier.id);
  if(result?.status!=='valid')return;
  previewGenerators(result,a).forEach(({u,v},i)=>{
    if(v)return imaginary(carrier,i+1);
    const b:DisplayVector3=[a[0]+u[0],a[1]+u[1],a[2]+u[2]];
    lines.push({id:'generator:'+i,a,b,carrier,branch:i+1});
  });
  return {point,lines};
}
