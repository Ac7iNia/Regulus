// Shared by the 3D palette and the line-space chart. These construct
// families containing the inputs. Regulus(a,b,c) in the command catalog
// instead denotes the family of common transversals.
export const lineFamilyEntries=[
  {id:'PencilLines',label:'直线束',icon:'LinePencil',tone:'plane',signature:'[相交直线] × 2',
    description:'选择两条相交直线, 取它们所在平面内经过交点的全部直线.'},
  {id:'LineSpan',label:'Regulus',icon:'Regulus',tone:'curve',signature:'[两两异面直线] × 3 / [Regulus]',
    description:'选择三条两两异面的直线, 构造包含它们的 Regulus. 也可选择已有的非退化 Regulus, 构造同一二次曲面上的另一组.'},
  {id:'LineSpan2',label:'线性线汇',icon:'LineSpanCongruence',tone:'form',signature:'[直线] × 4',
    description:'选择四条独立直线, 在 Klein 空间取它们的张成与二次超曲面的交集.'},
  {id:'@LineSpan',label:'线性张成',icon:'LineSpanFamily',tone:'projective',signature:'[直线] × 2 至 5 / [直线族] × 2 / [直线族], [直线]',
    description:'选择 2 至 5 条直线, 两个直线族或一条直线和一个直线族, 构造它们张成的直线族.'}
] as const;

export const lineFamilyEntry=new Map<string,typeof lineFamilyEntries[number]>(lineFamilyEntries.map(t=>[t.id,t]));
