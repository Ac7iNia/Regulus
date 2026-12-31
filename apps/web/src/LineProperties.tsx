import type {ConstructionDefinition as Def,ExactComplexInput,LineFamilyData as Family} from '@projective3d/contracts';
import type {SessionState} from '@projective3d/document';
import {doubleSixColors} from '@projective3d/library';
import {familyName} from '@projective3d/basic/line-geometry';
import {minors} from './lineSpaceMath';
import {Formula} from './Formula';
import {exactNumber} from './MatrixEditor';
import {MathBlock,PropDrawer,PropRow} from './PropertyPrimitives';
import {NumericMatrix,numericTerm} from './NumericMatrix';
import {numericFamily} from './numericProjectiveView';
import {usePrecision} from './Precision';
import './lineSpace.css';

export const isFamily=(d:Def)=>d.kind==='lineFamily'||d.kind==='kleinQuadric';
export const familyOf=(state:SessionState,id:string)=>{
  const r=state.results.get(id);
  return r?.status==='valid'&&!r.value.approximate?r.value.lineFamily:undefined;
};
export const exact=(x:ExactComplexInput)=>typeof x==='string'?x:x[1]==='0'?x[0]:'('+x[0]+'+('+x[1]+')i)';
export function summary(f:Family){
  if(f.dimension<0)return '没有直线满足这些条件.';
  if(f.enumerated)return familyName(f);
  return familyName(f)+'的维数为 '+f.dimension+(f.degenerate?', 对应的截面退化':'')+(f.real?'':', 该族不在实数域上定义')+'.';
}
export function equations(f:Family){
  if(f.quadratic){
    return <>
      <MathBlock compact>
        <Formula>{'p^T Q p = 0'}</Formula>
        <Formula>{'p = (p_{12}, p_{13}, p_{14}, p_{23}, p_{24}, p_{34})^T'}</Formula>
      </MathBlock>
      <div className="matrix-result"><table aria-label="二次线丛矩阵"><tbody>
        {f.quadratic.map((row,i)=><tr key={i}>{row.map((v,j)=><td key={j}><Formula>{exactNumber(v)}</Formula></td>)}</tr>)}
      </tbody></table></div>
    </>;
  }
  return <MathBlock compact>
    {f.constraints.map((row,i)=><Formula key={i}>{row.flatMap((v,k)=>{
      const c=exact(v);
      return c==='0'?[]:[(c==='1'?'':c==='-1'?'-':'('+c+')')+'p_{'+minors[k]+'}'];
    }).join('+').replaceAll('+-','-')+' = 0'}</Formula>)}
  </MathBlock>;
}

function DoubleSixRows({d,state,hub}:{d:Def;state:SessionState;hub:number}){
  const names=new Map(state.definitions.map(item=>[item.id,item.name]));
  const ids=d.inputs.filter((_,i)=>i!==hub);
  ids[11]=d.inputs[hub];
  for(const item of state.definitions){
    if(item.tool.name!=='MemberLine'||item.inputs[0]!==d.id)continue;
    const slot=Number(item.parameters.scalars?.[0])-1;
    if(slot>=5&&slot<=10&&!ids[slot])ids[slot]=item.id;
  }
  return <div className="line-props">
    <div className="prop-summary-bar">
      <strong>Schläfli 双六</strong>
      <span><Formula>2 \times 6</Formula> 配对</span>
    </div>
    <div><table className="schlafli-rows" aria-label="双六配对"><tbody>
      {doubleSixColors.map((ink,i)=><tr key={ink}>
        <th scope="row"><span style={{background:ink}}/></th>
        {Array.from({length:6},(_,j)=>{
          const k=6*i+j;
          const name=names.get(ids[k]);
          return <td key={j} title={'成员 '+(k+1)}><Formula>{name||(i?'b':'a')+'_'+(j+1)}</Formula></td>;
        })}
      </tr>)}
    </tbody></table></div>
  </div>;
}

export function LineProperties({d,state}:{d:Def;state:SessionState}){
  const precision=usePrecision();
  if(!isFamily(d))return null;
  const f=familyOf(state,d.id);
  if(f?.schlafliHub!==undefined)return <DoubleSixRows d={d} state={state} hub={f.schlafliHub}/>;
  if(!f){
    const preview=!state.pending&&!state.error&&numericFamily(state.results.get(d.id));
    if(!preview)return null;
    return <div className="line-props">
      <div className="prop-summary-bar"><strong>≈ 直线族</strong></div>
      {!!preview.constraints.length&&<MathBlock compact label="Plücker 约束">
        {preview.constraints.map((row,i)=><Formula key={i}>{row.flatMap((v,k)=>
          v===0?[]:[(v===1?'':v===-1?'-':'('+numericTerm(v,precision)+')')+'p_{'+minors[k]+'}']
        ).join('+').replaceAll('+-','-')+' \\approx 0'}</Formula>)}
      </MathBlock>}
      {preview.quadratic&&<>
        <MathBlock compact>
          <Formula>{'p^T Q p \\approx 0'}</Formula>
          <Formula>{'p = (p_{12}, p_{13}, p_{14}, p_{23}, p_{24}, p_{34})^T'}</Formula>
        </MathBlock>
        <NumericMatrix rows={preview.quadratic} label="近似二次线丛矩阵"/>
      </>}
    </div>;
  }
  const nonreal=f.enumerated?f.members.filter(m=>!m.real).length:0;
  return <div className="line-props">
    <div className="prop-summary-bar">
      <strong>{familyName(f)}</strong>
      {f.inertia?<span>惯性指数 <Formula>{'('+f.inertia.join(', ')+')'}</Formula></span>:
        f.dimension>=0&&!f.enumerated?<span>维数 <Formula>{String(f.dimension)}</Formula></span>:
        nonreal>0?<><span>实直线 {f.members.length-nonreal} 条</span><span>非实直线 {nonreal} 条</span></>:
        f.enumerated&&f.members.length>0?<span><Formula>{String(f.members.length)}</Formula> 条直线</span>:null}
    </div>
    {f.dimension<0&&<div className="prop-note">没有直线满足这些条件.</div>}
    {f.dimension>=0&&!f.enumerated&&!f.real&&<div className="prop-note">该族不在实数域上定义.</div>}
    {!f.enumerated&&<>
      {f.dimension>=0&&!!f.inertia&&<PropRow label="维数" math><Formula>{String(f.dimension)}</Formula></PropRow>}
      {!f.quadratic&&<PropRow label="限制秩" math><Formula>{String(f.rank)}</Formula></PropRow>}
    </>}
    {f.type==='klein'&&<MathBlock compact label="Klein 方程">
      <Formula>{'p_{12}p_{34}-p_{13}p_{24}+p_{14}p_{23} = 0'}</Formula>
    </MathBlock>}
    {f.type!=='klein'&&!f.quadratic&&!!f.constraints.length&&<MathBlock compact
      label={f.constraints.length===1?'Plücker 方程':'Plücker 方程组 ('+f.constraints.length+')'}>
      {f.constraints.map((row,i)=><Formula key={i}>{row.flatMap((v,k)=>{
        const c=exact(v);
        return c==='0'?[]:[(c==='1'?'':c==='-1'?'-':'('+c+')')+'p_{'+minors[k]+'}'];
      }).join('+').replaceAll('+-','-')+' = 0'}</Formula>)}
    </MathBlock>}
    {f.quadratic&&equations(f)}
    {!!f.members.length&&<PropDrawer name="detail:line-members" title="成员直线" meta={f.members.length+' 条'}>
      {f.members.map((m,i)=><PropRow key={i} label={'直线 '+(i+1)}>
        {m.real?'实直线':'非实直线'}{m.multiplicity>1&&<> · 重数 <Formula>{String(m.multiplicity)}</Formula></>}
      </PropRow>)}
    </PropDrawer>}
  </div>;
}
