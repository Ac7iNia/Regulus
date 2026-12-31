import {Vector3} from 'three/webgpu';
import {publicationIllustration} from './publicationProjection.ts';
import {publicationLayers} from './publicationSurfaces.ts';
import {restoreProjection,type ProjectionRequest,type ProjectionResult} from './publicationJob.ts';

// The contour graph always uses the complete camera and all sheets.
// Workers may shade disjoint sets of whole domains, never cropped tiles.
export function runProjection(data:ProjectionRequest):ProjectionResult{
  const {snapshot,width,height,options,axes,spacing,target,crop,scale,pointScale,pass}=data;
  const issues:ProjectionResult['issues']=[];
  const report=(issue:typeof issues[number])=>{
    if(issues.length>=1024)throw Error('未解区域过多, 请缩小裁剪范围');
    issues.push(issue);
  };
  const camera=restoreProjection(data.camera);
  if(pass==='coverage'||pass==='shade'){
    const coverage=data.light?.coverage??{issues:[]};
    const limit=options.region==='unlimited'?Infinity:options.regionSize??10;
    const bands=publicationLayers(snapshot,camera,width,height,crop,limit,scale,report,true,{...data.light,coverage});
    bands.draw(pass==='coverage',pointScale);
    return {ink:bands.finish(),issues,coverage:pass==='coverage'?coverage:undefined};
  }
  let gridIssues=0;
  const ink=publicationIllustration(snapshot,camera,width,height,options,axes,spacing,
    new Vector3().fromArray(target),crop,scale,report,pointScale,data.lighting,data.light,pass==='marks'?()=>{gridIssues=issues.length;}:undefined);
  return pass==='marks'?{ink,issues,gridIssues}:{ink,issues,coverage:data.light?.coverage};
}
