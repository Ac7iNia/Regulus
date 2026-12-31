import type {ExactComplexInput,GeometryValue,HomogeneousInput,ToolSpecification} from '@projective3d/contracts';
import {compute,geometryRequest,output} from '@projective3d/library';

const signs=[[1,1,1],[1,-1,-1],[-1,1,-1],[-1,-1,1]];
const opposite=(x:string)=>'-('+x+')';
const square=(x:string)=>'('+x+')*('+x+')';
function boxes(half:string[]){
  return signs.map(row=>row.map((s,i)=>s>0?half[i]:opposite(half[i])));
}

// The affine origin is a live independent point. Use homogeneous rows
// throughout so inversion never requires a rounded division.
export const specialTetrahedron:ToolSpecification['evaluate']=(d,[origin],kernel)=>{
  const {affine}=compute(kernel,geometryRequest('PointCoordinates',[origin])) as {affine:ExactComplexInput[]|null};
  if(!affine||affine.some(z=>typeof z!=='string'&&z[1]!=='0'))
    return {status:'invalid',reason:'请选择有限实点'};
  const name=d.tool.name,args=d.parameters.scalars??[];
  const count=name==='RegularTetrahedron'?1:name==='OrthocentricTetrahedron'||name==='IsodynamicTetrahedron'?4:3;
  if(args.length!==count)return {status:'invalid',reason:'四面体参数数量不匹配'};
  const [a,b,c,h]=args.map(x=>'('+x+')');
  let rows:string[][];
  switch(name){
    case 'RegularTetrahedron':{
      const u=a+'*sqrt(2)/4';
      rows=boxes([u,u,u]).map(v=>[...v,'1']);
      break;
    }
    case 'EquifacialTetrahedron':
      rows=boxes([a,b,c]).map(v=>[...v,'1']);
      break;
    case 'TrirectangularTetrahedron':
      rows=[['0','0','0','1'],[a,'0','0','1'],['0',b,'0','1'],['0','0',c,'1']];
      break;
    case 'OrthocentricTetrahedron':
      // The projection of D is the orthocenter of ABC. AB, AC and AD
      // have equal pairwise dot products ab, also for obtuse bases.
      rows=[['0','0','0','1'],[a,'0','0','1'],[b,c,'0','1'],
        [b+'*'+c,b+'*('+a+'-'+b+')',h+'*'+c,c]];
      break;
    case 'IsodynamicTetrahedron':
      // Inverting a regular tetrahedron multiplies each edge ij by
      // r²/(|v_i||v_j|). All three opposite products acquire one factor.
      rows=boxes([h,h,h]).map(v=>{
        const u=v.map((x,i)=>[a,b,c][i]+'+('+x+')');
        return [...u.map(x=>square(h)+'*('+x+')'),u.map(square).join('+')];
      });
      break;
    default:return {status:'invalid',reason:'未知四面体类型'};
  }
  const translation=[['1','0','0','0'],['0','1','0','0'],['0','0','1','0'],[...affine,'1']];
  const moved=compute(kernel,{protocolVersion:1,op:'construct',tool:'MatrixMultiply',
    matrices:[{entries:rows,dimension:0},{entries:translation,dimension:0}]}) as GeometryValue;
  const points=moved.matrix!.entries.map(([x,y,z,w]):HomogeneousInput=>[x,y,z,w]);
  if(points.some(p=>(typeof p[3]==='string'?p[3]:p[3][0])==='0'))
    return {status:'invalid',reason:'底面退化或反演中心与顶点重合'};
  // Frame enforces real, finite, noncoplanar vertices in the exact kernel.
  return output(kernel,compute(kernel,{protocolVersion:1,op:'construct',tool:'Frame',points}) as GeometryValue);
};
