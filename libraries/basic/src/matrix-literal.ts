import type {ConstructionDefinition,ExactComplexInput,MatrixValue,ToolSpecification} from '@projective3d/contracts';
import {complexLiteral} from '@projective3d/library';
import {splitArguments} from './formula.ts';
import {matrixReference,matrixTool} from './matrices.ts';

function cell(z:ExactComplexInput){
  return typeof z==='string'?z:z[1]==='0'?z[0]:'Complex('+z.join(',')+')';
}
export function matrixLiteral({entries,dimension,linear,basis,sparse}:MatrixValue):Pick<ConstructionDefinition,'tool'|'parameters'>{
  if(sparse){
    if(basis&&(!basis.sparse||!linear?.free.length||basis.dimension!==0))throw new Error('无法保存稀疏通解');
    const {rows,columns}=sparse,indices=sparse.entries.map(([i,j])=>(i-1)*columns+j-1);
    const parameters={shape:[rows,columns] as const,indices,literal:[...sparse.entries.map(t=>t[2]),String(dimension)]};
    if(!basis)return {tool:matrixReference,parameters};
    const data=Array.from({length:rows},():string[]=>[]);
    for(const [i,j,z] of basis.sparse!.entries)data[i-1].push(j+':'+cell(z));
    const scalars=[linear!.free.join(','),...data.map(row=>row.join(',')||'0')];
    return {tool:fixedSolution.reference,parameters:{...parameters,scalars}};
  }
  const shape=[entries.length,entries[0].length] as const,literal=[...entries.flat(),String(dimension)];
  if(!basis)return {tool:matrixReference,parameters:{shape,literal}};
  if(linear?.kind!=='solution'||basis.dimension!==0)throw new Error('无法保存通解的核空间基');
  // Keep X0 in ordinary matrix order. Only nonunique solutions also need
  // the one-based free rows and one exact coefficient list per row of K.
  const scalars=[linear.free.join(','),...basis.entries.map(row=>row.map(cell).join(','))];
  return {tool:fixedSolution.reference,parameters:{shape,literal,scalars}};
}

export const fixedSolution:ToolSpecification={
  reference:{...matrixReference,name:'FixedMatrixSolution'},inputs:[],output:'matrix',
  domain:'Exact solution family X = X0 + K T',degeneracy:'Check the free-row blocks of X0 and K',
  guarantee:'exact-supported-field',
  evaluate(d,_,kernel){
    const {shape,literal,scalars,indices}=d.parameters;
    const invalid={status:'invalid',reason:'独立通解的特解, 自由变量行或核空间基无效'} as const;
    if(!shape||!literal||scalars?.length!==shape[0]+1||!/^([1-9]\d*,)*[1-9]\d*$/.test(scalars[0]))return invalid;
    const free=scalars[0].split(',').map(Number);
    if(free.some((r,i)=>r>shape[0]||i>0&&r<=free[i-1]))return invalid;
    if(indices){
      // Each nonempty row is a list of one-based column:value pairs. Verify
      // the identity minor after the exact kernel has canonicalized entries.
      const offsets:number[]=[],cells:ExactComplexInput[]=[];
      try{
        for(let r=0;r<shape[0];r++)if(scalars[r+1]!=='0'){
          for(const item of splitArguments(scalars[r+1])){
            const match=/^([1-9]\d*):(.+)$/.exec(item);
            if(!match||+match[1]>free.length||cells.length>=65536)return invalid;
            offsets.push(r*free.length+Number(match[1])-1);
            cells.push(complexLiteral(match[2]));
          }
        }
      }catch{return invalid;}
      const p=matrixTool.evaluate({...d,parameters:{shape,literal,indices}},[],kernel);
      if(p.status!=='valid')return p;
      const g=matrixTool.evaluate({...d,parameters:{shape:[shape[0],free.length],indices:offsets,literal:[...cells,'0']}},[],kernel);
      if(g.status!=='valid')return g;
      const x=p.value.matrix!,basis=g.value.matrix!,minor=new Map(free.map((r,i)=>[r,i+1]));
      if(!x.sparse||!basis.sparse||x.sparse.entries.some(([r])=>minor.has(r)))return invalid;
      let hits=0;
      for(const [i,j,v] of basis.sparse.entries)if(minor.has(i)){
        if(minor.get(i)!==j||cell(v)!=='1')return invalid;
        hits++;
      }
      if(hits!==free.length)return invalid;
      return {...p,value:{...p.value,matrix:{...x,basis,linear:{kind:'solution',free}}}};
    }
    let rows:ExactComplexInput[][];
    try{rows=scalars.slice(1).map(row=>splitArguments(row).map(complexLiteral));}
    catch{return invalid;}
    if(rows.some(row=>row.length!==free.length))return invalid;
    const particular=matrixTool.evaluate({...d,parameters:{shape,literal}},[],kernel);
    if(particular.status!=='valid')return particular;
    const generators=matrixTool.evaluate({...d,parameters:{shape:[shape[0],free.length],literal:[...rows.flat(),'0']}},[],kernel);
    if(generators.status!=='valid')return generators;
    const x=particular.value.matrix!,basis=generators.value.matrix!;
    // The identity minor certifies full column rank over the exact field.
    if(free.some((r,i)=>x.entries[r-1].some(z=>cell(z)!=='0')||
      basis.entries[r-1].some((z,j)=>cell(z)!==(i===j?'1':'0'))))return invalid;
    return {...particular,value:{...particular.value,matrix:{...x,basis,linear:{kind:'solution',free}}}};
  }
};
