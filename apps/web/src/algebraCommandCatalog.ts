import {algebraRegistry} from '@projective3d/basic/algebra';
import {commandEntry,type Completion} from './commandCatalog.ts';
import type {Scope} from './algebraScope.ts';

const groups:Record<string,string>={
  group:'群',action:'群作用',orbit:'群作用',stabilizer:'群作用',
  ring:'环与理想',ideal:'环与理想',field:'域',module:'模',algebra:'代数',
  matrix:'线性代数',fieldMatrix:'线性代数',space:'线性代数',basis:'线性代数',
  form:'型与张量',tensor:'型与张量',limit:'极限与余极限',
  map:'映射',homSpace:'映射',kernel:'映射',image:'映射',element:'元素与运算'
};

// The registry covers palette entries and overloads. The worksheet parser
// also supports commands with no palette tool, such as Diff and Matrix.
export const algebraCommands:Completion[]=[...algebraRegistry.values()].map(tool=>{
  const args=tool.params.map(p=>p.example??p.choices?.[0]??p.accept?.[0]?.at(0)?.toUpperCase()??'x');
  return commandEntry(groups[tool.kind]??'数值与符号',tool.label,tool.command+'('+args.join(',')+')','',tool.params.map(p=>p.label));
});
for(const [group,label,template,...params] of [
  ['数值与符号','化简','Simplify(x+x)','表达式'],
  ['数值与符号','展开','Expand((x+1)^2)','表达式'],
  ['数值与符号','因式分解','Factor(x^2-1)','表达式'],
  ['数值与符号','求解','Solve(x^2-1,x)','关系式','变量'],
  ['微积分','求导','Diff(x^2,x)','表达式','变量'],
  ['微积分','偏导','Partial(f,x)','表达式','变量或坐标'],
  ['微积分','积分','Integrate(x^2,x)','表达式','变量'],
  ['微积分','极限','Limit(x,x,0)','表达式','变量','趋近值'],
  ['微积分','求和','Sum(x,x,1,3)','表达式','变量','下限','上限'],
  ['微积分','连乘','Product(x,x,1,3)','表达式','变量','下限','上限'],
  ['线性代数','矩阵','Matrix([[1,0],[0,1]])','行列表'],
  ['线性代数','行列式','Det(M)','矩阵'],
  ['线性代数','秩','Rank(M)','矩阵'],
  ['线性代数','转置','Transpose(M)','矩阵'],
  ['群','交换群判定','IsAbelian(G)','群'],
  ['几何引用','方程','Equation(S)','几何对象'],
  ['几何引用','方程组','Equations(C)','曲线'],
  ['几何引用','四面体标架','FrameValue(T)','四面体'],
  ['几何引用','世界齐次坐标','Coordinates(P)','点'],
  ['几何引用','四面体重心坐标','Barycentric(P,T)','点','四面体'],
  ['几何引用','度量取值','MetricValue(g)','度量'],
  ['几何引用','张量取值','TensorValue(T)','张量'],
  ['几何引用','滑动条取值','SliderValue(a)','滑动条'],
  ['几何引用','矩阵取值','MatrixValue(M)','矩阵']
])algebraCommands.push(commandEntry(group,label,template,'',params));

// Keep legacy palette signatures first. The worksheet also resolves commands
// by argument type, e.g. saturation by one polynomial or by an ideal.
for(const [group,label,template,alias,...params] of [
  ['环与理想','多元多项式环','PolynomialRing(K,[x,y,z],lex)','lex grevlex','系数域','变量表','单项式序'],
  ['环与理想','多项式','Polynomial(R,x^2-y)','','母环','表达式'],
  ['环与理想','生成理想','Ideal(R,[x^2-y,x*y-1])','','多项式环','生成元列表'],
  ['环与理想','多项式商环','QuotientRing(P,I)','','多项式环','理想'],
  ['环与理想','商环元素','Element(A,x+1)','','商环','代表元'],
  ['环与理想','坐标环','CoordinateRing(X)','','代数集'],
  ['环与理想','定义理想','DefiningIdeal(X)','','代数集'],
  ['环与理想','Gröbner 基','GroebnerBasis(I)','格罗布纳基 格罗伯纳基 GB','理想'],
  ['环与理想','正规形','NormalForm(f,G)','余式','多项式','基'],
  ['环与理想','理想成员判定','IdealContains(I,f)','包含','理想','多项式'],
  ['环与理想','理想判等','SameIdeal(I,J)','','理想','理想'],
  ['环与理想','理想交','IdealIntersection(I,J)','','理想','理想'],
  ['环与理想','按元素饱和','Saturate(I,f)','','理想','多项式'],
  ['环与理想','按理想饱和','Saturate(I,J)','','理想','饱和理想'],
  ['环与理想','消元','Eliminate(I,[x])','','理想','消去变量表'],
  ['环与理想','结式','Resultant(f,g,t)','Sylvester','多项式','多项式','消去变量'],
  ['环与理想','判别式','Discriminant(f,t)','','多项式','主变量'],
  ['映射','换环','ChangeRing(I,R,[x,y,z])','','理想','目标环','变量替换'],
  ['映射','原像存在性','HasPreimage(J,[0])','纤维','消元理想','点'],
  ['映射','换标架','Reframe(C,T)','换基','代数集','目标标架'],
  ['映射','换到世界标架','Reframe(C,world)','','代数集','world'],
  ['环与理想','仿射代数集','AffineSet(I)','','理想'],
  ['环与理想','射影代数集','ProjectiveSet(I)','','齐次理想或方程'],
  ['环与理想','仿射片','AffineChart(X,w)','','射影代数集','线性式'],
  ['环与理想','射影闭包','ProjectiveClosure(J,[x,y,z,w])','','仿射理想','目标坐标'],
  ['环与理想','指定标架的射影闭包','ProjectiveClosure(J,[x,y,z,w],T)','','仿射理想','目标坐标','标架'],
  ['环与理想','代数集维数','Dimension(X)','','代数集'],
  ['环与理想','次数','Degree(X)','','代数集'],
  ['环与理想','算术亏格','ArithmeticGenus(C)','','曲线'],
  ['环与理想','奇异集','SingularLocus(X)','奇点','代数集'],
  ['环与理想','点重数','Multiplicity(X,[0,0,1])','','代数集','点'],
  ['环与理想','切锥','TangentCone(X,[0,0,1])','','代数集','点'],
  ['环与理想','局部交数','IntersectionMultiplicity(C,D,[0,0,1])','交重数','曲线','曲线','点'],
  ['环与理想','Bézout 总交数','Bezout(C,D)','贝祖 贝佐','曲线','曲线']
])algebraCommands.push(commandEntry(group,label,template,alias,params));

// Linked objects already appear under their local alias in scope.objects.
// Never enumerate the drawing, shared global names or foreign sheets.
export function algebraCatalog({objects}:Pick<Scope,'objects'>){
  const list:Completion[]=[];
  for(const {name,type} of objects.values())if(name.trim())list.push(commandEntry('当前对象',type,name));
  return list.concat(algebraCommands);
}

export function worksheetLatex(item:Completion){
  const paren=item.template.indexOf('(');
  if(paren<0)return item.template;
  return '\\operatorname{'+item.template.slice(0,paren)+'}('+(item.parameters??[]).map(()=>'\\placeholder{}').join(',')+')';
}
