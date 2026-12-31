import type {ConstructionDefinition,ConstructionResult,HomogeneousInput as H,LibraryImport} from '@projective3d/contracts';
import {compute,conicResult,guarded,surfaceResolution,worldEquation,type ExtensionTool} from '@projective3d/library';
import {metadataOnly} from '../descriptor-mode.ts';
import {modelImage} from '../classic-cubics.ts';
import {kummerPlanes} from '../classic-kummer.ts';
import {axes} from '../singular-polynomial.ts';
import {Linear,matrix,tr,zero,type V} from './dynamics-linear.ts';
import {requireThat} from './quartics-field.ts';
import {complexTropes} from './kummer-pencil.ts';
import {kummerMap} from './kummer-map.ts';

const valid=(value:V):ConstructionResult=>({status:'valid',value,display:[]});

export function tropePlanes(o:Linear,v:V){
  const {tropeSeed,singularCandidates:n,classicMap,equations}=v;
  if(v.classicSurface!=='kummer'||!equations?.length)throw Error('仅支持 Kummer 四次曲面及其射影像的双切平面');
  if(!n)throw Error('Kummer 结点及双切面超出当前分裂域预算');
  return tropeSeed?kummerPlanes(worldEquation(equations[0]),tropeSeed,n,modelImage(o.kernel,classicMap,'plane')):complexTropes(o,n);
}

function incidence(o:Linear,v:V){
  const planes=tropePlanes(o,v),points=v.singularCandidates!;
  // Keep every matrix operand inside the shared eight-row field budget.
  const rows=planes.map(h=>[0,8].flatMap(k=>o.mul(points.slice(k,k+8),tr([h])).flatMap(([x],i)=>zero(x)?[k+i]:[])));
  if(rows.some(r=>r.length!==6)||points.some((_,i)=>rows.filter(r=>r.includes(i)).length!==6))
    throw Error('未通过 Kummer 点面关联核验');
  return {points,planes,rows};
}

// In a trope plane its six nodes determine a unique conic. Coordinate
// elimination uses a non-zero plane coefficient, also for a plane at infinity.
function conic(o:Linear,d:ConstructionDefinition,h:H,points:H[]){
  const pivot=h.findIndex(x=>!zero(x));
  const free=axes.filter(i=>i!==pivot);
  const terms=[...axes.map(i=>[i,i]),...axes.flatMap(i=>axes.slice(i+1).map(j=>[i,j]))];
  const system=points.map(p=>{
    const s=o.mul(tr([p]),[p]);
    return terms.flatMap(([i,j])=>i===pivot||j===pivot?[]:[s[i][j]]);
  });
  const basis=o.basis(system);
  if(basis[0].length!==1)throw Error('六个结点没有确定唯一圆锥曲线');
  const values=basis.flat();
  let k=0;
  const coefficients=terms.map(([i,j])=>i===pivot||j===pivot?'0':values[k++]);
  const {preview,...value}=compute(o.kernel,{protocolVersion:1,op:'construct',tool:'FixedConic',
    scalars:[...h,...coefficients],indices:free}) as V&{preview:number[]|null};
  return conicResult({...value,multiplicity:2},preview,surfaceResolution(d,192),d.appearance?.bounds??10);
}

export function configurationTools(library:LibraryImport):ExtensionTool[]{
  const map:ExtensionTool={id:'KummerMap',command:'KummerMap',label:'Kummer 曲面间的射影对应',
    kind:'projectiveMap',inputs:['surface','surface'],library,group:'command',
    description:'匹配双切面内六点及全部结点, 取一个使四次式成比例的世界变换.',
    evaluate:metadataOnly?undefined:guarded((_,[a,b],kernel)=>{
      try{
        const o=new Linear(kernel);
        return valid(kummerMap(o,a,b,incidence(o,a),incidence(o,b)));
      }catch(e){
        if(!(e instanceof Error))throw e;
        return {status:e instanceof RangeError?'invalid':'unsupported',reason:e.message};
      }
    })};
  return [map,...([
    ['KummerIncidence','Kummer 点面关联','每个双切平面对应一行, 列出所含六个结点的序号.'],
    ['TropeConic','双切面截圆锥曲线','按双切面序号提取计重两次的截圆锥曲线.'],
    ['TropeNodes','双切面的六个结点','按双切面序号列出关联结点.'],
    ['NodeTropes','结点的六个双切面','按结点序号列出关联双切面, 可用 MemberPlane 提取.']
  ] as const).map(([id,label,description]):ExtensionTool=>({
    id,label,description,command:id,library,kind:id==='TropeConic'?'curve':'list',group:'command',
    inputs:['surface'],fields:id==='KummerIncidence'?[]:['序号'],scalars:id==='KummerIncidence'?0:1,
    evaluate:metadataOnly?undefined:guarded((d,[s],kernel)=>{
      try{
        const o=new Linear(kernel),{points,planes,rows}=incidence(o,s);
        if(id==='KummerIncidence'){
          const items=rows.map(r=>matrix([r.map(i=>String(i+1))]));
          return valid({kind:'list',points:[],list:{element:'matrix',items}});
        }
        const index=d.parameters.scalars?.[0]??'';
        requireThat(/^(?:[1-9]|1[0-6])$/.test(index),'请输入 1 至 16 的整数序号');
        const i=Number(index)-1;
        if(id==='NodeTropes'){
          const planeFamily=planes.filter((_,j)=>rows[j].includes(i));
          const items=planeFamily.map(h=>matrix(tr([h])));
          return valid({kind:'list',points:[],planeFamily,list:{element:'matrix',items}});
        }
        const nodes=rows[i].map(j=>points[j]);
        if(id==='TropeConic')return conic(o,d,planes[i],nodes);
        return valid({kind:'list',points:[],list:{element:'point',items:nodes.map(x=>o.point(x))}});
      }catch(error){
        if(!(error instanceof Error))throw error;
        return {status:error instanceof RangeError?'invalid':'unsupported',reason:error.message};
      }
    })
  }))];
}
