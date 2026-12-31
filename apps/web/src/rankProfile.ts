import type {RealRankProfile,LinearRanks,MultiRankProfile} from '@projective3d/contracts';

function verdict(r:LinearRanks|undefined,n:number,rhs=0,complex=false){
  if(!r)return '原式在此处没有定义.';
  if(r.augmented===undefined)return '矩阵的秩为 '+r.rank+', 核空间的维数为 '+(n-r.rank)+'.';
  const ranks='系数矩阵的秩为 '+r.rank+', 增广矩阵的秩为 '+r.augmented;
  if(r.rank<r.augmented)return ranks+', 所以方程组无解.';
  if(n===r.rank)return ranks+', 所以方程组有唯一解.';
  const dimension=rhs?', 解集的'+(complex?'复':'实')+'维数为 '+(n-r.rank)*rhs:'';
  return ranks+'. 方程组有无穷多解, 每列有 '+(n-r.rank)+' 个自由参数'+dimension+'.';
}

// Irrational values are addressed by their order among all distinct real
// roots, including the rational ones. Rounding never identifies a branch.
export function rankProfile({columns,generic,roots,polynomial}:RealRankProfile){
  const equation=roots.some(({interval:[a,b]})=>a!==b)?polynomial.map((c,i)=>{
    if(c==='0')return '';
    const negative=c.startsWith('-'),abs=c.replace(/^-/,'');
    return (negative?'-':'+')+(i&&abs==='1'?'':abs+(i?'*':''))+(i?'@0'+(i===1?'':'^'+i):'');
  }).reverse().join('').replace(/^\+/,'')+'=0':undefined;
  const rows=roots.map(({interval:[a,b],ranks},i)=>({
    value:a===b?'@0='+a:undefined,
    label:a===b?'':'第 '+(i+1)+' 个实根',
    text:verdict(ranks,columns)
  }));
  rows.push({value:undefined,label:roots.length?'其余实数':'全部实数',text:verdict(generic,columns)});
  return {equation,rows};
}

// A tuple inequality expresses an OR without expanding a sum of squares.
// Format each equation separately so long systems can wrap in a narrow pane.
export function multiRankRows({columns,rightSides,complex,strata,domain}:MultiRankProfile){
  const some=(items:readonly string[])=>items.length===1?items[0]+'≠0':
    '('+items.join(',')+')≠('+items.map(()=>'0').join(',')+')';
  return {
    restrictions:domain.map(p=>p+'≠0'),
    rows:strata.map(({ranks,zero,nonzero,feasibility,witness})=>({
      conditions:[...zero.map(p=>p+'=0'),...nonzero.map(some)],
      text:verdict(ranks,columns,rightSides,complex),
      witness:witness?.map((value,i)=>'@'+i+'='+value).join(', '),
      warning:feasibility==='undetermined'?'暂时无法判断是否存在满足条件的实参数.':witness?'':'已证明存在满足条件的实参数, 但样值超出计算或显示范围.'
    }))
  };
}
