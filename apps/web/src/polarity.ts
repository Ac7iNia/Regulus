import {orderedInputs} from '@projective3d/basic';
import type {ConstructionDefinition as Definition,LibraryImport} from '@projective3d/contracts';
import type {SessionState} from '@projective3d/document';
import {sameLibrary} from '@projective3d/library';
import {PROJECTIVE_IMPORT,projectiveTools} from '@projective3d/basic/projective';
import {CUBIC_IMPORT,cubicTools} from '@projective3d/basic/twisted-cubic';
import {lineGeometryTools,LINE_GEOMETRY_IMPORT} from '@projective3d/basic/line-geometry';
import {objectType} from './objectTypes.ts';

// The picker itself has no library reference. Keep all original overloads,
// including their different argument orders, for the final definition.
export const polarities=[
  ...projectiveTools.filter(t=>t.group==='polarity'||/^Quartic(CommonPolar|PolarSurface|PoleLocus)(Curve|QuadricSystem)$/.test(t.id)),
  ...lineGeometryTools.filter(t=>t.command==='NullPolarity'),
  ...cubicTools.filter(t=>t.command==='NullPolarity')
];

export function polarityKinds(imports:readonly LibraryImport[]|undefined,planar:boolean){
  const conic=!!imports?.some(i=>sameLibrary(i,PROJECTIVE_IMPORT));
  const surface=conic&&!planar;
  const cubic=!planar&&!!imports?.some(i=>sameLibrary(i,CUBIC_IMPORT));
  const family=!planar&&!!imports?.some(i=>sameLibrary(i,LINE_GEOMETRY_IMPORT));
  return {conic,surface,cubic,family,quartic:surface};
}

export function polarityPicker(imports:readonly LibraryImport[]|undefined,planar:boolean){
  const {conic,surface,cubic,family}=polarityKinds(imports,planar);
  if(!conic&&!cubic&&!family)return;
  const signatures=[];
  if(conic)signatures.push('[圆 / 圆锥曲线], [点 / 直线]');
  const spatial=[surface&&'球 / 二次曲面 / 椭圆四次曲线 / 二次曲面束',cubic&&'扭三次曲线',family&&'一般线性线丛'].filter(Boolean);
  if(spatial.length)signatures.push('['+spatial.join(' / ')+'], [点 / 直线 / 平面]');
  const nullCarriers=[cubic&&'扭三次曲线',family&&'一般线性线丛'].filter(Boolean).join('和');
  return {id:'Polarity',label:'配极',signature:signatures.join(' 或 '),
    description:(planar?'在同一平面内求极点或极线.':'按所选对象求极点, 极线或极面.')+
      (nullCarriers?' '+nullCarriers+'使用零配极.':'')+' 可交换输入顺序.'};
}

type State=Pick<SessionState,'imports'|'results'>;
function carrier(d:Definition,state:State){
  if(d.kind==='quadricSystem'){
    const r=state.results.get(d.id);
    return r?.status==='valid'&&r.value.quadricSystem?.projectiveDimension===1?'quartic':'unsupported';
  }
  if(d.kind==='lineFamily'){
    const r=state.results.get(d.id);
    if(r&&(r.status!=='valid'||r.value.lineFamily?.type!=='complex'))return 'unsupported';
    return 'family';
  }
  if(d.kind==='circle')return 'conic';
  if(d.kind==='sphere'||d.kind==='quadric')return 'surface';
  if(d.kind!=='curve')return;
  const result=state.results.get(d.id);
  if(result?.status==='valid'){
    const v=result.value;
    if(v.ellipticQuartic)return 'quartic';
    if(v.cubic)return 'cubic';
    // Include implicit plane sections with an explicit linear and quadratic
    // equation. Incidence and rank are checked by the ordinary conic tool.
    if(v.conic||v.absolute==='conic'||v.equations?.length===2&&
        [1,2].every(n=>v.equations?.some(e=>e.degree===n)))return 'conic';
  }
  if(objectType(d,result)==='conic')return 'conic';
  return 'unsupported';
}

export function polarityMatch(inputs:readonly Definition[],state:State,planar:boolean){
  const enabled=polarityKinds(state.imports,planar);
  // Both conics and twisted cubics have kind "curve". Match their actual
  // mathematical representation before using the common input matcher.
  const type=inputs.map(d=>carrier(d,state)).find(Boolean);
  if(type==='unsupported'||type&&!enabled[type])return;
  return polarities.find(t=>{
    const family=t.id.startsWith('Quartic')?'quartic':t.inputs.includes('lineFamily')?'family':t.command==='NullPolarity'?'cubic':t.inputs[1]==='circle'||t.inputs[1]==='curve'?'conic':'surface';
    return enabled[family]&&(!type||type===family)&&orderedInputs(t,inputs,true);
  });
}

export function polarityPrompt(inputs:readonly Definition[],state:State,planar:boolean){
  const first=inputs[0],type=first&&carrier(first,state);
  if(type==='conic')return '配极 1/2 | 请选择同平面内的点或直线';
  if(type==='quartic'||type==='surface'||type==='cubic'||type==='family')return '配极 1/2 | 请选择点, 直线或平面';
  const {conic,surface,cubic,family}=polarityKinds(state.imports,planar);
  const options=[conic&&first?.kind!=='plane'&&'圆或圆锥曲线',surface&&'球, 二次曲面, 椭圆四次曲线或二次曲面束',cubic&&'扭三次曲线',family&&'一般线性线丛'];
  return '配极 '+inputs.length+'/2 | 请选择'+options.filter(Boolean).join(', ');
}
