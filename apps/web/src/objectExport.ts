import type {ConstructionDefinition as Definition,ConstructionResult,ExactComplexInput,MatrixValue,PointChart} from '@projective3d/contracts';
import {kindNames} from '@projective3d/basic';
import {objectTypeLabel} from './objectTypes.ts';
import {ExportMath} from './exportMath.ts';
import {chart as frameChart,locusLines,polynomial} from './exportLoci.ts';
import {symbolicLines} from './exportSymbolic.ts';
import {worldPlucker} from './lineCoordinates.ts';

type Valid=Extract<ConstructionResult,{status:'valid'}>;
export interface CoordinateView {
  chart:PointChart|'frame';
  coordinates:readonly ExactComplexInput[];
  frameName?:string;
}
export interface ObjectExport {
  label:string;
  render(latex:boolean,inline?:boolean):string;
}
type Lines=(output:ExportMath,inline:boolean)=>string[];
export const odeSolverNames={auto:'自动',dopri5:'DOPRI5(4)',dop853:'DOP853','taylor-ad':'Taylor-AD'};
export const terminationLabel=(reason:string)=>reason==='outside-domain'?'到达定义域边界':reason;
const variables=[...'xyzw'];
const monomials=['x^2','y^2','z^2','w^2','x*y','x*z','x*w','y*z','y*w','z*w'];
const plucker='Plücker (12,13,14,23,24,34)';
function kind(d:Definition,result:Valid){
  const v=result.value;
  if(d.tool.name==='Frame')return '四面体标架';
  if(v.triangleCubic)return '平面三次曲线 K'+String(v.triangleCubic.index).padStart(3,'0');
  if(d.tool.name==='Symbol')return '自由实符号';
  return objectTypeLabel(d,result,v.isogonalSurface?(v.isogonalSurface.fixedPoint?'平面的等度共轭像':'平面的等角共轭像'):undefined);
}

// Obtain the original ordered anchor via IDs. An active display frame or a
// presentational vertex alias cannot change a saved column's meaning.
function anchor(d:Definition,name:(id:string)=>string,triangle=false){
  const count=triangle?(d.tool.name.includes('Frame')?1:3):d.tool.name.endsWith('Points')?4:1;
  return d.inputs.slice(0,count).map(name).join(', ');
}
function matrixChart(d:Definition,name:(id:string)=>string){
  if(d.tool.name.startsWith('TriangleCoordinates'))
    return '三角形 '+anchor(d,name,true)+(d.tool.name.endsWith('Line')?' | 直线对偶重心列':' | 点齐次重心列');
  if(d.tool.name==='ChartChange')return '换基 '+name(d.inputs[0])+' → '+name(d.inputs[1]);
  if(d.tool.name==='AffineCoordinates')return '标架 '+name(d.inputs[0])+' | 仿射坐标';
  const chart=/^Coordinates(Point|Line|Plane|Sphere|Quadric)$/.exec(d.tool.name);
  if(chart)return '标架 '+name(d.inputs[0])+' | '+(chart[1]==='Point'?'点齐次列':chart[1]==='Plane'?'平面系数列':
    chart[1]==='Line'?'Plücker 反对称矩阵':'二次型矩阵');
  const match=/^(Bary)?(Line|Plane|Sphere|Quadric)Matrix(Points)?$/.exec(d.tool.name);
  if(!match)return '';
  const description=match[2]==='Line'?'Plücker 反对称矩阵':match[2]==='Plane'?'平面系数列':'二次型矩阵';
  return (match[1]?'四面体 '+anchor(d,name)+' 重心':'世界齐次')+' | '+description;
}
export function matrixValue(m:ExportMath,a:MatrixValue){
  if(a.sparse){
    const {rows,columns,entries}=a.sparse;
    return m.text('SparseMatrix')+'('+[rows,columns,...entries.map(([i,j,z])=>'('+i+','+j+','+m.number(z)+')')].join(',')+')'+m.unit(a.dimension);
  }
  const matrix=a.emptyColumns?(m.latex?'\\mathbf{0}_{'+a.entries.length+'\\times 0}':a.entries.length+' × 0 空矩阵'):
    m.matrix(a.entries.map(row=>row.map(x=>m.number(x))));
  return matrix+m.unit(a.dimension);
}
function viewName(view:CoordinateView,d:Definition,name:(id:string)=>string){
  const frame='四面体 '+(view.chart==='original'?anchor(d,name):view.frameName);
  switch(view.chart){
    case 'affine':return '世界直角坐标';
    case 'homogeneous':return '世界齐次坐标';
    case 'barycentric':return frame+' | 齐次重心坐标';
    case 'normalized':return frame+' | 归一化重心坐标';
    case 'original':return frame+' | 原重心权重';
    case 'frame':return frame+' | 重心'+(d.kind==='vector'?'向量分量':view.coordinates.length===6?plucker:
      view.coordinates.length===10?'二次型系数 (x²,y²,z²,w²,xy,xz,xw,yz,yw,zw)':'平面系数 (x,y,z,w)');
  }
}

export function objectExports(d:Definition,result:Valid,definitions:readonly Definition[],precision:number,view?:CoordinateView){
  const v=result.value,items:ObjectExport[]=[];
  const name=(id:string)=>definitions.find(p=>p.id===id)?.name??'?';
  const title=kind(d,result)+' '+d.name;
  const add=(label:string,chart:string,lines:Lines)=>{
    items.push({label,render(latex,inline=false){
      const m=new ExportMath(latex);
      return m.format(inline?'':chart?title+' | '+chart:title,lines(m,inline));
    }});
  };
  const decimal=(x:number)=>String(Number(x.toPrecision(precision)));
  const cosine=v.scalar?.angleCosine?.exact;
  const approx=(m:ExportMath)=>m.latex?'\\approx ':'≈ ';
  if(v.approximate){
    const pi=v.scalar?.piFactor;
    if(pi)add('π 倍数','符号表示',m=>[(pi==='1'?'':pi==='-1'?'-':'('+m.real(pi)+')')+(m.latex?'\\pi':'π')+m.unit(v.scalar?.dimension)]);
    const n=v.scalar?.approximation;
    if(n!=null&&Number.isFinite(n))add(cosine?'近似弧度':'近似值',cosine?'弧度近似':'数值近似',m=>[approx(m)+m.real(decimal(n))+m.unit(v.scalar?.dimension)]);
    else if(result.sphere){
      const {center,radius}=result.sphere;
      add('近似值','世界直角坐标 | 数值近似',m=>['C '+approx(m)+m.tuple(center.map(decimal),false),'r '+approx(m)+m.real(decimal(radius))]);
    }else if(v.conjugate){
      const {events,index}=v.conjugate;
      add('共轭时刻','数值近似',m=>[m.text('Morse 指数 '+index),...events.map(e=>
        't '+approx(m)+m.real(decimal(e.time.hi))+', '+m.text('数值重数 '+e.multiplicity+', 簇宽 '+decimal(e.width)+(e.endpoint?', 与终点不可分辨':'')))]);
    }else if(v.cutLocus){
      const {exactVertices,radius,truncated}=v.cutLocus;
      if(exactVertices)add('切割轨迹','解析原型',m=>exactVertices.map(p=>m.tuple(p.slice(0,3),false)));
      else add('切割轨迹','数值近似切割轨迹 (候选片段, 不保证全局完备)',m=>[m.text('搜索半径 '+radius+(truncated?', 搜索截断':''))]);
    }else if(v.conjugateLocus){
      const {radius,truncated}=v.conjugateLocus;
      add('共轭轨迹','数值近似',m=>[m.text('搜索半径 '+decimal(radius)+(truncated?', 边界截断':''))]);
    }else if(v.vectorField){
      const {origins,vectors}=v.vectorField;
      add('向量场采样','世界直角坐标 | 向量场采样',m=>origins.map((point,i)=>
        'P_{'+(i+1)+'} '+approx(m)+m.tuple(point.map(decimal),false)+', '+
        'V_{'+(i+1)+'} '+approx(m)+m.tuple(vectors[i].map(decimal),false)));
    }else if(v.geodesic){
      const {start,end,method,steps,switches,termination}=v.geodesic;
      add('积分区间','数值近似',m=>[
        (d.parameters.geodesicParam==='arcLength'?'s':'t')+(m.latex?'\\in ':' ∈ ')+'['+m.real(decimal(start))+', '+m.real(decimal(end))+']',
        m.text(odeSolverNames[method]+', '+steps+' 步, 切换坐标图 '+switches+' 次'),...termination?[m.text(terminationLabel(termination))]:[]
      ]);
    }else if(v.previewVector){
      const u=v.previewVector;
      add('近似分量','世界向量分量',m=>[approx(m)+m.tuple(u.map(decimal),false)]);
    }else if(v.localFrame){
      const f=v.localFrame;
      const axes=f.type==='curve'?[f.tangent,f.normal,f.binormal]:[...f.directions??[],f.normal];
      add('标架','世界直角坐标 | 数值近似',m=>[f.point,...axes].flatMap(p=>p?[approx(m)+m.tuple(p.map(decimal),false)]:[]));
    }else if(v.previewGenerator){
      const {p,u,v:imaginary}=v.previewGenerator;
      const direction=u.map((x,i)=>[decimal(x),decimal(imaginary[i])] as const);
      add('近似点与方向','虚母线 | 世界直角坐标 | 数值近似',m=>[
        'P '+approx(m)+m.tuple(p.map(decimal),false),'d '+approx(m)+m.tuple(direction,false)
      ]);
    }else if(result.display?.length&&['point','line','segment','plane'].includes(d.kind)){
      const positions=result.display;
      add('近似坐标','世界直角坐标 | 数值近似',m=>positions.map(p=>approx(m)+m.tuple(p.map(decimal),false)));
    }
    if(cosine)add('精确余弦','余弦',m=>[m.real(cosine)]);
    return items;
  }
  if(view&&view.chart!=='homogeneous'){
    const homogeneous=!['affine','normalized'].includes(view.chart)&&!v.vector;
    add('当前坐标',viewName(view,d,name),m=>[m.tuple(view.coordinates,homogeneous)+m.unit(v.vector?.dimension)]);
  }
  const {coordinates,vector,matrix,measure,scalar,coefficients,plane,points,triangleWeights}=v;
  const scalarFrame=v.scalarFrame?'四面体 '+name(v.scalarFrame):'';
  if(v.list){
    const {element,items}=v.list;
    add('有序列表',element==='point'?'世界齐次坐标':kindNames[element],m=>items.flatMap((x,i)=>{
      const index='['+(i+1)+'] ';
      if(x.matrixForms)return symbolicLines(m,x,name,precision).map((line,j)=>j?line:index+line);
      const value=x.coordinates?m.tuple(x.coordinates):x.matrix?matrixValue(m,x.matrix):
        x.vector?m.tuple(x.vector.components,false)+m.unit(x.vector.dimension):
        x.measure?m.number(x.measure.value)+m.unit(x.measure.dimension):
        m.real(x.scalar!.exact!)+m.unit(x.scalar!.dimension);
      return index+value;
    }));
  }else if(v.symbolic||v.symbolicComplex||v.matrixForms||v.algebra){
    if(d.tool.name==='Symbol')add('自由实符号','',m=>[m.identifier(d.name)+(m.latex?'\\in\\mathbb{R}':' ∈ ℝ')]);
    else add(v.matrixForms?'符号矩阵':'符号式',scalarFrame,m=>{
      const names=new Map(definitions.map(x=>[x.id,x.name]));
      return symbolicLines(m,v,id=>names.get(id)??'?',precision);
    });
  }else if(v.isoconjugation){
    const {pole,frame}=v.isoconjugation;
    add('共轭极点','',(m,inline)=>inline?[m.tuple(pole)]:[frameChart(m,d,frame,definitions),m.text('共轭极点 ')+m.tuple(pole)]);
  }else if(v.septic){
    const {pole,pivot,frame}=v.septic;
    add('枢点七次曲线','',(m,inline)=>[
      ...inline?[]:[frameChart(m,d,frame,definitions)],
      m.text('枢点 U ')+m.tuple(pivot),m.text('共轭极点 P ')+m.tuple(pole),
      m.latex?'x_i(x_i+v u_i)=q p_i,\\quad i=1,2,3,4':'x_i(x_i+v u_i) = q p_i, i = 1,2,3,4'
    ]);
  }else if(v.complexSection){
    const {plane,real,imaginary}=v.complexSection;
    add('复截线','世界齐次坐标',m=>{
      const part=(e:typeof plane)=>e.terms.length?polynomial(m,e.terms,'xyzw'):'0';
      return [part(plane)+' = 0','('+part(real)+') + i*('+part(imaginary)+') = 0'];
    });
  }else if(v.quartic||v.interpolatedQuartic||v.symmetricQuartic||v.triangleCubic||v.equations||v.cubic||v.parameterMap||v.surfaceSection||v.isogonalSurface||v.isogonalCurve){
    const label=v.surfaceSection?'参数域方程':v.cubic||v.parameterMap||v.isogonalCurve?'精确参数式':d.kind==='curve'?'精确方程组':'精确方程';
    add(label,'',(m,inline)=>locusLines(m,d,v,definitions,inline));
    if(v.isogonalCurve&&v.equations)add('精确方程组','',(m,inline)=>locusLines(m,d,{...v,isogonalCurve:undefined},definitions,inline));
    if(v.isogonalCurve?.degree===1&&v.plucker)add('世界 Plücker 坐标','世界齐次 | '+plucker,m=>[m.tuple(v.plucker!)]);
  }else if(d.kind==='point'&&coordinates){
    add('世界齐次坐标','世界齐次坐标',m=>[m.tuple(coordinates)]);
    if(triangleWeights&&d.tool.package==='projective3d.basic')
      add('三角形重心坐标','三角形 '+anchor(d,name,true)+' | 齐次重心坐标',m=>[m.tuple(triangleWeights)]);
  }else if(d.kind==='plane'&&coordinates){
    add('精确方程','世界齐次坐标',m=>[m.polynomial(coordinates,variables)+' = 0']);
  }else if((d.kind==='sphere'||d.kind==='quadric'||d.kind==='circle')&&coefficients){
    add('精确方程','世界齐次坐标',m=>[
      ...(plane?[m.polynomial(plane,variables)+' = 0']:[]),m.polynomial(coefficients,monomials)+' = 0',
    ]);
  }else if(d.kind==='line'||d.kind==='segment'){
    const p=worldPlucker(v);
    if(p)add('世界 Plücker 坐标','世界齐次 | '+plucker,m=>[m.tuple(p)]);
    if(points.length===2&&(!p||v.extent!=='line')){
      const basis=v.extent==='ray'?'起点, 方向上的点':v.extent==='segment'?'有序端点':'有序基点';
      add(basis,'世界齐次坐标 | '+basis,m=>points.map(x=>m.tuple(x)));
    }
  }else if(d.kind==='triangle'||d.kind==='tetrahedron'||d.kind==='polygon'){
    add('有序顶点','世界齐次坐标 | 有序顶点',m=>points.map((p,i)=>(d.kind==='polygon'?'P'+(i+1):'ABCD'[i])+' = '+m.tuple(p)));
  }else if(vector){
    add('精确分量','世界向量分量',m=>[m.tuple(vector.components,false)+m.unit(vector.dimension)]);
  }else if(v.projectiveMap){
    const map=v.projectiveMap;
    if(map.chart==='tetrahedron'){
      add('构造标架矩阵','四面体 '+anchor(d,name)+' | 齐次重心坐标',m=>[matrixValue(m,map.matrix)]);
    }
    add('世界矩阵','世界齐次坐标',m=>[matrixValue(m,map.world)]);
    add('世界逆变换矩阵','世界齐次坐标 | 逆变换',m=>[matrixValue(m,map.inverse)]);
  }else if(matrix){
    const {linear,basis}=matrix;
    const description=linear?.kind==='kernel'?matrix.emptyColumns?'核空间仅含零向量':'核空间基':
      linear?.kind==='solution'?basis?'特解':'唯一解':matrixChart(d,name);
    if(matrix.quadricRole==='dual')add('切平面方程','世界平面坐标',m=>[
      'G = '+matrixValue(m,matrix),'p^T G p = 0',
      ...(matrix.radical?['K = '+matrixValue(m,matrix.radical),'K^T p = 0']:[])
    ]);
    else add(basis?'特解矩阵':'精确矩阵',matrix.quadricRole==='singular'?'奇异子空间的基':
      matrix.quadricRole==='contact'?'切触子空间的基':description,m=>[matrixValue(m,matrix)]);
    if(basis&&linear){
      const rows=basis.sparse?.columns??basis.entries[0].length,cols=matrix.sparse?.columns??matrix.entries[0].length;
      add('通解','线性方程组通解',m=>[
        m.latex?'X = X_0 + K T':'X = X_0 + K*T',
        'X_0 = '+matrixValue(m,matrix),'K = '+matrixValue(m,basis),
        (m.latex?'T\\in\\mathbb{C}^{'+rows+'\\times '+cols+'}':'T ∈ ℂ^('+rows+' × '+cols+')')+m.unit(matrix.dimension),
        m.text('自由变量行 '+linear.free.join(', ')),
      ]);
    }
  }else if(measure){
    add('精确值','',m=>[m.number(measure.value)+m.unit(measure.dimension)]);
  }else if(scalar?.exact!==undefined){
    const exact=scalar.exact;
    add('精确值',scalarFrame,m=>[m.real(exact)+m.unit(scalar.dimension)]);
    if(cosine)add('精确余弦','余弦',m=>[m.real(cosine)]);
  }
  return items;
}
