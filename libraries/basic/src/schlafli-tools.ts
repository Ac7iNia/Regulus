import type {GeometryValue,ObjectKind,ToolSpecification} from '@projective3d/contracts';
import {basicLibrary,compute,geometryRequest,guarded,type ExtensionTool} from '@projective3d/library';
import {enumeratedLineFamily} from './classic-lines.ts';
import {cubicThroughLines} from './cubic-lines.ts';
import {metadataOnly} from './descriptor-mode.ts';
import {pentahedronTools} from './pentahedron-tools.ts';
import {doubleSix} from './schlafli.ts';
import {previewQuartic} from './tetrahedron/tet-quartics.ts';

const evaluate:ToolSpecification['evaluate']=guarded((d,values,kernel)=>{
  try{
    if(d.tool.name==='DoubleSix'){
      const {lines,inputs}=doubleSix(values,kernel);
      return enumeratedLineFamily(kernel,lines.map(({points:[u,v]})=>({u,v})),inputs.indexOf(11));
    }
    const family=values[0].lineFamily;
    if(d.tool.name==='CubicSurfaceDoubleSix'&&(family?.schlafliHub===undefined||family.members.length!==12))
      return {status:'invalid',reason:'请选择 Schläfli 双六'};
    const lines=family?family.members.map(m=>compute(kernel,geometryRequest('PluckerLine',[],m.plucker)) as GeometryValue)
      :doubleSix(values,kernel).lines;
    const equation=cubicThroughLines(lines,kernel);
    return previewQuartic(d,{kind:'surface',points:[],equations:[equation]},kernel);
  }catch(error){
    if(!(error instanceof Error))throw error;
    return {status:error instanceof RangeError?'invalid':'unsupported',reason:error.message};
  }
});

const star=Array<ObjectKind>(6).fill('line');
const common={library:basicLibrary,group:'cubic',evaluate:metadataOnly?undefined:evaluate} as const;
const surface={...common,command:'CubicSurface',kind:'surface',resample:metadataOnly?undefined:previewQuartic} as const;
export const schlafliTools:ExtensionTool[]=[
  {...surface,id:'CubicSurface',label:'三次曲面',inputs:star,
    description:'选择五条两两异面的直线及一条公共截线, 或选择已有的 Schläfli 双六, 作包含这十二条直线的唯一三次曲面.'},
  {...common,id:'DoubleSix',command:'DoubleSix',label:'Schläfli 双六',kind:'lineFamily',inputs:star,
    description:'选择五条两两异面的直线及一条公共截线, 补出其余六条直线. 同色的六条线两两异面, 每条线与另一组中的五条相交.'},
  ...pentahedronTools,
  {...surface,id:'CubicSurfaceDoubleSix',label:'双六确定的三次曲面',inputs:['lineFamily'],description:'选择 Schläfli 双六, 作包含全部十二条直线的三次曲面.'}
];
