import type {ConstructionDefinition,ConstructionResult,LibraryImport,ObjectKind} from '@projective3d/contracts';
import type {ExtensionTool} from '@projective3d/library';
import {metadataOnly} from '../descriptor-mode.ts';
import {fixedQuadraticComplex} from '../line-geometry/quadratic.ts';
import {DynamicsError,Linear,diagonal,fail,matrix,tr,world,zero,type Mat,type V} from './dynamics-linear.ts';
import {constraintBasis,uniqueMatrix} from './spatial-constraints.ts';
import {eigenFrame} from './dynamics-frame.ts';
import {fourthEigenvalue,joinForm} from './klein-reye.ts';
import {Ranges} from './ranges-math.ts';

function spans(o:Linear,v:V):Mat{
  switch(v.kind){
    case 'point':return [v.coordinates!];
    case 'line':case 'segment':return v.points.slice(0,2);
    case 'plane':return tr(o.basis([v.coordinates!]));
    default:fail('需要点, 直线或平面');
  }
}
function constraints(o:Linear,v:readonly V[],correlation:boolean){
  const n=v.length/2;
  if(!Number.isInteger(n)||correlation&&(n<4||n>6))fail('空间相关需要四至六对元素');
  const spaces=v.map(x=>spans(o,x));
  return constraintBasis(o,4,spaces.slice(0,n),spaces.slice(n),correlation);
}
function unique(o:Linear,v:readonly V[],correlation:boolean){
  const h=o.map(uniqueMatrix(o,constraints(o,v,correlation)));
  return correlation?matrix(world(h)):h;
}
function cross(o:Linear,h:V){
  const a=world(h),e=eigenFrame(o,a).matrix!.entries;
  const d=o.mul(o.mul(o.inv(e),a),e).map((r,i)=>r[i]);
  const k=new Ranges(o.kernel);
  if(d.some((x,i)=>d.slice(0,i).some(y=>zero(k.sub(x,y)))))fail('需要四个不同的特征值');
  const [p,q,r,s]=d;
  return o.div(k.mul(k.sub(p,r),k.sub(q,s)),k.mul(k.sub(p,s),k.sub(q,r)));
}
// For simple spectrum, joins of X,HX are dense in the locus where
// L meets H(L). Symmetrize the Klein pairing before reducing modulo K.
function reye(o:Linear,h:V,d:ConstructionDefinition){
  cross(o,h);
  return fixedQuadraticComplex({...d,parameters:{literal:joinForm(o,h).flat()}},[],o.kernel);
}
function realize(o:Linear,t:V,values:readonly string[]){
  const [k,a,b,c]=o.canonical([values])[0],r=new Ranges(o.kernel);
  const s=fourthEigenvalue(o,k,a,b,c)??fail('第四特征值在无穷远, 请更换前三个特征值');
  const e=tr(t.points),diag=[a,b,c,s];
  if(diag.some((z,i)=>zero(z)||diag.slice(0,i).some(w=>zero(r.sub(z,w)))))
    fail('需要四个互异非零特征值');
  return o.map(o.mul(o.mul(e,diagonal(diag)),o.inv(e)));
}
export function spatialTools(library:LibraryImport){
  const tools:ExtensionTool[]=[];
  function add(id:string,command:string,kind:ObjectKind,inputs:ObjectKind[],label:string,
    calc:(o:Linear,v:readonly V[],d:ConstructionDefinition)=>V|ConstructionResult,fields?:string[]){
    tools.push({id,command,library,kind,inputs,label,description:label,group:'command',fields,scalars:fields?.length,
      evaluate:metadataOnly?undefined:(d,v,kernel)=>{
        try{
          const value=calc(new Linear(kernel),v,d);
          return 'status' in value?value:{status:'valid',value,display:[]};
        }catch(e){
          if(e instanceof DynamicsError)return {status:e.status,reason:e.message};
          throw e;
        }
      }});
  }
  for(const correlation of [false,true]){
    const id=correlation?'SpatialCorrelation':'SpatialCorrespondence',basis=correlation?'CorrelationBasis':'CorrespondenceBasis';
    add(id,id,correlation?'matrix':'projectiveMap',Array(10).fill('line'),
      correlation?'四至六对点面, 面点或直线确定的空间相关':'对应点, 线和面确定的空间射影变换',
      (o,v)=>unique(o,v,correlation));
    add(basis,basis,'list',Array(10).fill('line'),
      correlation?'四至六对对偶元素的相关矩阵解空间基':'对应条件的矩阵解空间基, 其中可逆组合给出射影变换',
      (o,v)=>({kind:'list',points:[],list:{element:'matrix',items:constraints(o,v,correlation).map(matrix)}}));
  }
  for(const name of ['JoinLocus','QuadraticComplex'])
    add(name+'Spatial',name,'lineFamily',['projectiveMap'],'对应点连线的 Reye 二次线丛',(o,[h],d)=>reye(o,h,d));
  add('CharacteristicCrossRatio','CharacteristicCrossRatio','scalar',['projectiveMap'],'特征标架顺序下的特征值交比',
    (o,[h])=>o.call('MatrixEntry',[matrix([[cross(o,h)]])],['1','1']));
  add('ReyeMap','ReyeMap','projectiveMap',['tetrahedron'],'按四面交比和三个特征值构造射影变换',
    (o,[t],d)=>realize(o,t,d.parameters.scalars??[]),['交比','第一特征值','第二特征值','第三特征值']);
  return tools;
}
