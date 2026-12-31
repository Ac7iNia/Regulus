import {arithmetic,assembled,bounded,same,type Structure} from './structures.ts';
import {coordinateMap} from './extendedHom.ts';
import {fail,named,owner,range,requireArgs,type Resolve} from './extendedCommon.ts';
import {one,scalar,zero} from './scalar.ts';
import type {AlgebraValue as Value} from './types.ts';

// The tensor pairing is bilinear, not a linear map on a direct product.
// A factor alone only has a canonical arrow when the other has a unit.
export function hasTensorUnits(a:Value,b:Value){
  return [a,b].every(v=>v.kind==='algebra'&&!v.parent&&!v.algebraBasis&&
    (v.family==='matrix'||v.family==='abstract'&&!v.construction&&!v.kernel||v.tensorUnits===true));
}

export function tensorMap(target:Value,args:string[]):Value{
  const pair=target.tensorFactors as Structure[]|undefined;
  if(!pair||target.parent||target.kernel||target.construction!=='TensorProduct'&&target.coproductCategory!=='CAlg')return fail('请选择由两个结构构造的张量积');
  const [a,b]=pair;
  if(args.length===1){
    const source={kind:'product',factors:pair,display:a.display+' × '+b.display};
    return {kind:'map',rule:'bilinear',source,target,display:'τ ∶ '+source.display+' → '+target.display,
      detail:'典范双线性映射 (x,y) ↦ x ⊗ y'};
  }
  requireArgs('TensorMap',args,2);
  if(!hasTensorUnits(a,b))return fail('因子同态需要两个有单位元的代数');
  const k=bounded(args[1],2)-1,source=pair[k];
  if(target.family!=='matrix')return {kind:'map',rule:'declared',source,target,component:k,
    display:'ι ∶ '+source.display+' → '+target.display,detail:k?'x ↦ 1 ⊗ x':'x ↦ x ⊗ 1'};
  // With row-major matrix units the two arrows are X ⊗ I and I ⊗ Y.
  const n=Number(target.n);
  const rows=range(n*n).map(pos=>{
    const i=Math.floor(pos/n),j=pos%n;
    const r=Math.floor(i/b.n),s=Math.floor(j/b.n),u=i%b.n,v=j%b.n;
    const index=k?(r===s?u*b.n+v:-1):(u===v?r*a.n+s:-1);
    return range(source.n**2).map(col=>col===index?one:zero);
  });
  return coordinateMap(source,target as Structure,rows);
}

export function applyTensorMap(map:Value,args:string[],resolve:Resolve){
  requireArgs('Apply',args,3);
  const result=map.target as Value;
  if(result.family==='abstract')return fail('该张量积尚无可求值的坐标');
  const target=result as Structure;
  const [a,b]=target.tensorFactors as Structure[];
  const [x,y]=args.slice(1).map((name,i)=>{
    const item=named(name,resolve);
    if(!owner(item)||item!.formal)return fail('请选择两个具体元素');
    same(i?b:a,owner(item)!);
    return (item!.entries as Value[]).map(scalar);
  });
  const times=(i:number,j:number)=>arithmetic(target.base!,'*',x[i],y[j]);
  if(target.family==='matrix'){
    const n=target.n;
    return assembled(target,range(n*n).map(pos=>{
      const i=Math.floor(pos/n),j=pos%n;
      return times(Math.floor(i/b.n)*a.n+Math.floor(j/b.n),i%b.n*b.n+j%b.n);
    }));
  }
  return assembled(target,x.flatMap((_,i)=>y.map((_,j)=>times(i,j))));
}
