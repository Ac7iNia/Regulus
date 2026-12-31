import type {ReactNode} from 'react';
import type {LineFamilyData as Family} from '@projective3d/contracts';
import {familyName} from '@projective3d/basic/line-geometry';
import type {Study} from './lineStudy';
import {Formula} from './Formula';
import {exactNumber} from './MatrixEditor';

// Compare the supports, not the multiplicity of a doubled linear section.
// If the combined span has the same dimension as one input, it contains
// no directions outside that input. Both are sections of the Klein quadric.
const size=(f:Family)=>(f.supportBasis??f.basis).length;

function common(f:Family){
  if(f.dimension<0)return '没有公共直线.';
  if(f.dimension>0)return '的交集是'+familyName(f)+'.';
  if(f.membersUnsupported||!f.members.length)return '只有有限条公共直线, 目前还无法逐条求出.';
  if(f.members.length===1){
    const m=f.members[0];
    return '只有一条公共直线, 它是'+(m.real?'实':'非实')+'直线'+(m.multiplicity>1?', 重数为 '+m.multiplicity:'')+'.';
  }
  const real=f.members.filter(m=>m.real).length;
  return '有 '+f.members.length+' 条公共直线, '+(!real?'均为非实直线':real===f.members.length?'均为实直线':'其中 '+real+' 条是实直线')+'.';
}

type Props={study:Study;selection:string[];lines:string[];name(id:string):string;link(id:string):ReactNode};
export function LineRelations({study,selection,lines,name,link}:Props){
  const {span,pair,intersection}=study;
  const [a,b]=selection,n=selection.length;
  const first=study.cards.find(c=>c.id===a),second=study.cards.find(c=>c.id===b);
  const symbol=(id:string)=><Formula>{name(id)}</Formula>;
  const both=<>{symbol(a)} 和 {symbol(b)}</>;
  const twoFamilies=n===2&&first&&second;
  const opposite=first?.opposites?.includes(b)||second?.opposites?.includes(a);
  function conclusion(){
    if(n===2&&lines.length===2){
      if(!pair)return '暂时无法确定这两条直线的位置关系.';
      return <>{symbol(a)} 与 {symbol(b)} {pair.same?'重合':pair.meet?'相交':'是两条异面直线'}.</>;
    }
    if(n===2&&lines.length===1){
      const card=first??second;
      if(!card||card.error&&!span)return '暂时无法确定这条直线是否属于所选直线族.';
      const inside=span?size(span)===size(card.family):card.inside.includes(lines[0]);
      return <>直线 {symbol(lines[0])} {inside?'属于':'不属于'}{familyName(card.family)} {symbol(card.id)}.</>;
    }
    if(twoFamilies){
      if(first.family.dimension<0||second.family.dimension<0)return <>{both} 没有公共直线, 因为至少一个直线族为空.</>;
      const inFirst=span&&size(span)===size(first.family),inSecond=span&&size(span)===size(second.family);
      if(inFirst&&inSecond)return <>{both} 包含完全相同的直线.</>;
      if(inFirst||inSecond)return <>{symbol(inFirst?b:a)} 中的所有直线都属于 {symbol(inFirst?a:b)}.</>;
      if(opposite)return <>{both} 是同一二次曲面上的两个 Regulus. 两者没有公共直线, 但从两列中各取一条直线, 它们总是相交.</>;
      return <>{both} {intersection?common(intersection):'的交集暂时无法确定.'}</>;
    }
    if(lines.length===n&&n===4){
      if(!span)return '暂时无法判断这四条直线是否同属一个 Regulus.';
      if(span.type==='regulus')return study.duplicates?'去掉重合的直线后, 其余直线同属一个 Regulus.':'这四条直线同属一个 Regulus.';
      if(size(span)<3)return '不同的直线太少, 无法唯一确定一个 Regulus.';
      return '这四条直线不属于同一个非退化 Regulus.';
    }
    if(!span)return '暂时无法确定这些对象张成的直线族.';
    if(span.type==='klein')return '没有一个线性线丛能同时包含这些对象.';
    return <>这些对象张成的直线族是{familyName(span)}.</>;
  }
  const list=twoFamilies?first.inside.filter(id=>second.inside.includes(id)):
    span?.type==='klein'?[]:study.spanMembers?.filter(id=>!selection.includes(id));
  const rank=span&&size(span),count=span?.constraints.length;
  return <>
    <p className="line-conclusion">{conclusion()}</p>
    {study.duplicates&&n!==4&&<p>已将重合的直线按同一条载线计算.</p>}
    {pair&&<Formula>{'B='+exactNumber(pair.b)}</Formula>}
    {span&&<p>{rank===6?
      <>{twoFamilies?<>没有一个线性线丛能同时包含 {both}. 两族全部成员</>:'所选对象'}的 Plücker 坐标向量组的秩为 6, 因此张成族对应整个 Klein 二次超曲面.</>:
      <>秩为 {rank}. {count===1?' 恰好有一个线性线丛包含这些对象.':count&&count>1?' 包含这些对象的线丛有 '+(count-1)+' 个自由参数.':''}</>}</p>}
    {!!list?.length&&<div className="line-bar">{twoFamilies?'图中的公共直线':'这个直线族还包含'}{list.map(id=>link(id))}</div>}
  </>;
}
