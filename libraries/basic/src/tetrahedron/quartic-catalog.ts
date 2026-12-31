export const quarticGroups=['变号型','不变型','广义共轭型','一般型'] as const;
type Item={
  group:typeof quarticGroups[number];command:string;label:string;description:string;
  carrier?:'line'|'lineFamily'|'quadric'|'plane';parameter?:boolean;count?:number;
};
export const tetraQuartics:readonly Item[]=[
  {group:'变号型',command:'PivotQuartic',label:'枢轴四次曲面',carrier:'line',
    description:'点与其共轭点的连线和所选枢轴相交.'},
  {group:'变号型',command:'ComplexQuartic',label:'线丛四次曲面',carrier:'lineFamily',
    description:'点与其共轭点的连线属于所选线性线丛.'},
  {group:'不变型',command:'SymmetricQuartic',label:'对称共轭四次曲面',carrier:'quadric',
    description:'点与其共轭点关于所选二次曲面互为共轭.'},
  {group:'不变型',command:'ZeroDiagonalQuartic',label:'零对角型四次曲面',carrier:'quadric',
    description:'由经过四个顶点的二次曲面诱导, 重心坐标下的矩阵对角元全为零.'},
  {group:'不变型',command:'ProductQuartic',label:'平面乘积四次曲面',carrier:'plane',parameter:true,
    description:'由不经过顶点的平面与其共轭像生成曲面束. 参数为 0 时保留平面与三次曲面.'},
  {group:'不变型',command:'HessianQuartic',label:'共轭 Hessian 四次曲面',parameter:true,
    description:'取无穷远平面生成平面乘积束, 用参数选取一个成员.'},
  {group:'广义共轭型',command:'GeneralSkewQuartic',label:'广义变号型四次曲面',count:8,
    description:'四顶点至少为二重点, 经过八个共轭不动点, 共轭代换并消去公共权重后方程变号.'},
  {group:'广义共轭型',command:'GeneralInvariantQuartic',label:'广义不变型四次曲面',count:9,
    description:'四个顶点均为至少二重点, 共轭代换并消去公共权重后方程不变.'},
  {group:'广义共轭型',command:'OppositeDifferenceQuartic',label:'对棱平方差型四次曲面',count:2,
    description:'由三组对棱对应的重心坐标乘积的加权平方差线性组合而成.'},
  {group:'广义共轭型',command:'OppositeSumQuartic',label:'对棱平方和型四次曲面',count:2,
    description:'由三组对棱对应的重心坐标乘积的加权平方和线性组合而成.'},
  {group:'广义共轭型',command:'OppositeProductQuartic',label:'对棱平方和与乘积型四次曲面',count:3,
    description:'在对棱平方和型中加入四个重心坐标的乘积项.'},
  {group:'一般型',command:'SixEdgeQuartic',label:'六棱四次曲面',count:12,
    description:'包含四面体全部六条棱所在的直线.'},
  {group:'一般型',command:'DoubleVertexQuartic',label:'四顶点二重四次曲面',count:18,
    description:'在四个顶点处的重数均至少为 2.'},
  {group:'一般型',command:'VertexQuartic',label:'过四顶点四次曲面',count:30,
    description:'经过四个顶点, 不额外限定顶点重数或包含的棱.'}
];
