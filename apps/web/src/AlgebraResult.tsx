import {PropertyDetails} from './PropertyBookmarks';
import type {ConstructionDefinition,GeometryValue} from '@projective3d/contracts';
import {termText} from '@projective3d/basic';
import {multiRankRows,rankProfile} from './rankProfile';
import {Formula,RootDefinition} from './Formula';

export type BranchAction=(action:'AtBranch'|'BranchParameter',slot:number)=>void;
export function AlgebraResult({value:v,definitions,onBranch}:{value:GeometryValue;definitions:readonly ConstructionDefinition[];onBranch?:BranchAction}){
  const names=new Map(definitions.map(d=>[d.id,d.name]));
  const conditions=new Set<string>();
  function display(f:NonNullable<GeometryValue['algebra']>){
    const replace=(s:string)=>s.replace(/@(\d+)/g,(_,i)=>names.get(f.ids[Number(i)])??'?');
    for(const condition of f.conditions)conditions.add(replace(condition));
    return replace(f.text);
  }
  const problem=v.linearProblem;
  const ranks=problem?.ranks,profile=ranks&&rankProfile(ranks);
  const multi=problem?.multiRanks,table=multi&&multiRankRows(multi);
  const symbols=(s:string)=>s.replace(/@(\d+)/g,(_,i)=>names.get(multi!.ids[Number(i)])??'?');
  const parameter=(s:string)=>s.replaceAll('@0',()=>names.get(ranks!.symbol)??'?');
  if(problem?.condition)display(problem.condition);
  const entries=(rows:GeometryValue['matrixForms'],imaginary:GeometryValue['matrixForms'])=>rows?.map((row,i)=>row.map((entry,j)=>{
    const a=display(entry),b=imaginary&&display(imaginary[i][j]);
    return !b||b==='0'?a:'('+a+') + ('+b+')i';
  }));
  const rows=entries(v.matrixForms,v.imaginaryForms);
  const basis=entries(problem?.basis,problem?.imaginaryBasis);
  const solve=problem?.operation==='MatrixSolve',kernel=problem?.operation==='MatrixKernel';
  function matrix(data:string[][]){
    return <div className="matrix-result"><table><tbody>{data.map((row,i)=><tr key={i}>{row.map((s,j)=>
      <td key={j}><Formula>{s}</Formula></td>)}</tr>)}</tbody></table></div>;
  }
  const parts=v.symbolicComplex?.forms.map(display);
  const text=v.algebra?display(v.algebra):v.symbolic?termText(v.symbolic.tree,names):'';
  return <div className="algebra-value">
    {parts&&<><Formula>{'Re = '+parts[0]}</Formula><Formula>{'Im = '+parts[1]}</Formula></>}
    {v.symbolicComplex&&[...new Set(v.symbolicComplex.forms.flatMap(f=>f.warning?[f.warning]:[]))].map(w=><div key={w} className="object-state">{w}</div>)}
    {text&&<Formula>{text}</Formula>}
    {!!v.symbolicDimension&&!problem?.inconsistent&&<div>量纲 <Formula>{'L^'+v.symbolicDimension}</Formula></div>}
    {v.algebra?.warning&&<div className="object-state">{v.algebra.warning}</div>}
    {solve&&<div>{problem.inconsistent?'当前条件下无解':basis?<>特解 <Formula>X_0</Formula></>:'唯一解'}</div>}
    {kernel&&<div>{rows?.[0]?.length?'核空间基':'核空间仅含零向量'}</div>}
    {!!rows?.[0]?.length&&matrix(rows)}
    {basis&&<><div>通解为 <Formula>X = X_0 + K T</Formula>.</div><div>矩阵 <Formula>K</Formula> 的各列构成核空间的一组基.</div>{matrix(basis)}
      <div><Formula>T</Formula> 可以是任意 <Formula>{problem?.free?.length+' × '+rows?.[0]?.length}</Formula> 矩阵.</div></>}
    {conditions.size>0&&<div className="algebra-conditions">条件 {[...conditions].map(c=><Formula key={c}>{c}</Formula>)}</div>}
    {problem?.rankLimit&&<div className="object-state">实参数分支未列出. {problem.rankLimit}</div>}
    {table&&<PropertyDetails name="detail:linear-table" className="linear-ranks">
      <summary>多参数秩分层 (<Formula>{multi!.ids.map(id=>names.get(id)??'?').join(', ')}</Formula>)</summary>
      {!!table.restrictions.length&&<div>原式定义域{table.restrictions.map(p=><div key={p}><Formula>{symbols(p)}</Formula></div>)}</div>}
      {table.rows.map((row,i)=><div key={i}>
        {row.conditions.length?row.conditions.map(p=><div key={p}><Formula>{symbols(p)}</Formula></div>):<strong>全部允许值</strong>}
        <div>{row.text}</div>
        {row.witness&&<div>可行取值 <Formula>{symbols(row.witness)}</Formula><RootDefinition source={row.witness}/></div>}
        {row.warning&&<div className="object-state">{row.warning}</div>}
      </div>)}
    </PropertyDetails>}
    {profile&&<PropertyDetails name="detail:linear-profile" className="linear-ranks">
      <summary>实参数分支 (按 <Formula>{names.get(ranks!.symbol)??'?'}</Formula> 的取值分类)</summary>
      {profile.equation&&<Formula>{parameter(profile.equation)}</Formula>}
      {profile.rows.map((row,i)=>{
        const root=ranks!.roots[i],r=root?.ranks;
        const canApply=r&&(r.augmented===undefined||r.rank===r.augmented);
        return <div key={i}>
          {row.value?<Formula>{parameter(row.value)}</Formula>:<strong>{row.label}</strong>} {row.text}
          {root&&onBranch&&<div className="branch-actions">
            <button type="button" aria-label={'提取第 '+(i+1)+' 个例外参数'} onClick={()=>onBranch('BranchParameter',i+1)}>取值</button>
            {canApply&&<button type="button" aria-label={'代入第 '+(i+1)+' 个例外参数'} onClick={()=>onBranch('AtBranch',i+1)}>代入</button>}
          </div>}
        </div>;
      })}
    </PropertyDetails>}
  </div>;
}
