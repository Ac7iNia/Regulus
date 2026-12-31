import {checkedPlaneCorrelation} from './planar-dual.ts';
import type {ConstructionDefinition as Definition,ExactComplexInput as Z,GeometryValue as Value,HomogeneousInput as H,KernelPort} from '@projective3d/contracts';
import {guarded,type ConstructionRegistry} from '@projective3d/library';
import {BASIC_IMPORT} from '../catalog.ts';
import {metadataOnly} from '../descriptor-mode.ts';
import {entries,normalized} from './biforms-field.ts';
import {checkedPlanarPolarity} from './correlationsGeometry.ts';
import {diagonal,Linear,matrix} from './dynamics-linear.ts';
import {isKlein} from './klein-geometry.ts';
import {Ranges,zero} from './ranges-math.ts';
import {fixedRelations as fixed,relationKind,relationLiterals,triangleLiteral as triangle} from './relation-kind.ts';
import {fixedRulingMap} from './ruling-map.ts';

// The output kind alone is insufficient. In particular the same 4x4 matrix
// acts differently on Plücker coordinates for a correlation and a collineation.
export function relationLiteral(d:Definition,v:Value){
  const kind=relationKind(d);
  if(!kind&&!v.cremona)return;
  const name=kind?fixed[kind]:triangle;
  let literal:Z[];
  if(v.cremona){
    literal=[...v.cremona.frame.flat(),...v.cremona.weights];
  }else{
    const rows=v.matrix!.entries;
    literal=rows.flat();
    if(kind==='biform'){
      literal.unshift(String(rows.length));
      if(v.biformRange)literal.push('range',...v.biformRange.entries.flat());
    }
    if(kind==='planarPolarity')literal.push(...v.plane!,...v.targetPlane??[]);
    if(v.conjugateCorrelation)literal.push('conjugate');
  }
  return {tool:{package:BASIC_IMPORT.package,version:BASIC_IMPORT.version,name},parameters:{literal}};
}

function restore(name:string,raw:readonly Z[],kernel:KernelPort):Value{
  function check(ok:unknown):asserts ok{
    if(!ok)throw Error('独立射影对应的类型, 载体或系数无效');
  }
  const rows=(m:number,n:number,start=0)=>Array.from({length:m},(_,i)=>raw.slice(start+i*n,start+(i+1)*n));
  const vector=(offset:number):H=>[raw[offset],raw[offset+1],raw[offset+2],raw[offset+3]];
  if(name===triangle){
    check(raw.length===15);
    const frame=[0,4,8].map(vector),weights=raw.slice(12);
    check(frame.every(p=>p[3]==='1')&&weights.every(w=>!zero(w)));
    const r=new Ranges(kernel);
    r.coordinates(frame,frame[0]);
    for(const w of weights)r.inverse(w);
    return {...matrix(diagonal(weights)),cremona:{frame,weights}};
  }
  if(name===fixed.ruling)return fixedRulingMap(kernel,raw);
  if(name===fixed.range){
    check(raw.length===72);
    const value=matrix(rows(8,9));
    new Ranges(kernel).read(value);
    return value;
  }
  if(name===fixed.biform){
    const end=raw.length-73,hasRange=end>0&&raw[end]==='range';
    const m=Number(raw[0]),n=((hasRange?end:raw.length)-1)/m;
    check(String(m)===raw[0]&&Number.isInteger(m)&&m>=2&&m<=17&&Number.isInteger(n)&&n>=2&&n<=17);
    const value=matrix(rows(m,n,1));
    normalized(entries(value));
    if(hasRange){
      const range=matrix(rows(8,9,end+1));
      new Ranges(kernel).read(range);
      return {...value,biformRange:range.matrix};
    }
    return value;
  }
  const o=new Linear(kernel);
  if(name===fixed.klein){
    check(raw.length===36);
    const value=matrix(rows(6,6));
    check(isKlein(o,value));
    return value;
  }
  const a=rows(4,4);
  if(name===fixed.planarPolarity){
    if(raw.length===17)return checkedPlaneCorrelation(kernel,vector(9),vector(13),{entries:rows(3,3),dimension:0});
    check(raw.length===20);
    return checkedPlanarPolarity(kernel,vector(16),{entries:a,dimension:0});
  }
  check(name===fixed.correlation&&(raw.length===16||raw.length===17&&raw[16]==='conjugate'));
  check(o.rank(a)===4);
  return {...matrix(a),...raw.length===17&&{conjugateCorrelation:true as const}};
}

export function registerFixedRelations(registry:ConstructionRegistry){
  for(const name of relationLiterals){
    registry.register({reference:{package:BASIC_IMPORT.package,version:BASIC_IMPORT.version,name},
      inputs:[],output:'matrix',guarantee:'exact-supported-field',domain:'独立射影对应',degeneracy:'精确系数及载体须有效',
      evaluate:guarded((d,_,kernel)=>{
        if(metadataOnly)return {status:'unsupported',reason:'请使用数学工作线程'};
        try{return {status:'valid',value:restore(name,d.parameters.literal??[],kernel),display:[]};}
        catch(error){
          if(error instanceof Error)return {status:'invalid',reason:error.message};
          throw error;
        }
      })});
  }
}
