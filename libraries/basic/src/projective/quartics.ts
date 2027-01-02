import {automorphisms,group} from './quartic-group.ts';
import {enumeratedLineFamily} from '../classic-lines.ts';
import {scalar} from './dynamics-linear.ts';
import {affineCenter,makePoint,commonPolar,infinity,polarSurface,poleLocus,symmetryPlanes} from './quartic-polarity.ts';
import {bitangent,contactOctad,hypercontact,octad,residual,secant,tangent,tangentMember} from './quartic-contact.ts';
import type {ConstructionDefinition,ConstructionResult,KernelPort,GeometryValue as V,LibraryImport,ObjectKind} from '@projective3d/contracts';
import {complexLiteral,equationOf,guarded,implicitPreview,output,surfaceResolution,type ExtensionTool} from '@projective3d/library';
import {metadataOnly} from '../descriptor-mode.ts';
import {matrix,real,requireThat,zero,type Row} from './quartics-field.ts';
import {pencil,type Pencil} from './quartics-pencil.ts';
import {principal,rulingContact,rulingImage} from './quartics-geometry.ts';
import {canonicalIndices,ordinal} from './deep-indices.ts';

type Action=(p:Pencil,items:readonly V[],args:Row,d:ConstructionDefinition,kernel:KernelPort)=>V|ConstructionResult;
const index=(args:Row,n=4,j=0)=>ordinal(args[j],n,j?'端点':'序号')-1;
export function quarticTools(library:LibraryImport):ExtensionTool[]{
  const tools:ExtensionTool[]=[];
  // Two spheres always share the absolute conic and cannot define a
  // smooth elliptic quartic. Their singular members are still available.
  const sources=[['curve'],['quadricSystem'],['quadric','quadric'],['sphere','quadric'],['quadric','sphere'],['sphere','sphere']] as const;
  for(const source of sources){
    const suffix=source.map(x=>x[0].toUpperCase()+x.slice(1)).join('');
    const spheres=source.every(x=>x==='sphere');
    function add(command:string,label:string,kind:ObjectKind,inputs:ObjectKind[],fields:string[],description:string,action:Action){
      tools.push({library,id:'Quartic'+command+suffix,command,label,kind,inputs:[...source,...inputs],group:'command',
        description,fields,scalars:fields.length,defaults:fields.map(()=>'1'),
        evaluate:metadataOnly?undefined:guarded((d,v,kernel)=>{
          try{
            const p=pencil(kernel,v[0],source.length===2?v[1]:undefined);
            const raw=d.parameters.scalars??[];
            requireThat(raw.length===fields.length,'参数数目不符');
            const args=command==='QuadricPencil'?raw.map(complexLiteral):canonicalIndices(kernel,raw);
            const result=action(p,v.slice(source.length),args,d,kernel);
            if('status' in result){
              return result.status==='valid'&&result.value.kind!==kind?
                {...result,value:{...result.value,reducedQuarticLocus:true}}:result;
            }
            if(result.kind!==kind)return output(kernel,{...result,reducedQuarticLocus:true});
            if(result.quarticBasis&&!result.equations)return {status:'valid',value:result,display:null,displayReason:'unsupported-real-locus'};
            return kind==='curve'?implicitPreview(result,surfaceResolution(d,36),d.appearance?.bounds,kernel):output(kernel,result);
          }catch(e){
            if(!(e instanceof Error))throw e;
            return {status:e instanceof RangeError?'invalid':'unsupported',reason:e.message};
          }
        })});
    }
    if(source[0]==='quadricSystem'||source.length===2&&!spheres)add('EllipticQuartic','光滑二次曲面交线','curve',[],[],'选择两个二次曲面, 要求齐次判别式有四个相异根.',p=>{
      p.smooth();
      const complex=[p.f,p.g].some(row=>row.some(z=>real(z)===undefined));
      const base:V={kind:'curve',points:[],ellipticQuartic:true,...(complex&&{quarticBasis:[p.f,p.g]})};
      const members=p.realMembers();
      if(!members)return base;
      return {...base,equations:members.map(v=>equationOf(v,true)),split:{status:'coprime'}};
    });
    add('QuadricPencil','二次曲面束成员','quadric',[],['u','v'],'取齐次参数 [u:v] 对应的二次曲面.',(p,_,a)=>p.member(a));
    add('SurfacePencil','过点二次曲面束成员','quadric',['point'],[],'取经过给定点的唯一束成员.',(p,[x])=>p.through(x.coordinates!));
    add('Discriminant','二次曲面束判别式','matrix',[],[],'按 u⁴ 到 v⁴ 的顺序给出 det(uA+vB) 的五个系数.',p=>matrix([p.d]));
    if(!spheres)add('JInvariant','椭圆四次曲线的 j 不变量','scalar',[],[],'由束的二元四次判别式求 j 不变量.',p=>{
      p.smooth();
      const {cube,delta}=p.invariants;
      return p.k.call('MatrixDet',[matrix([[p.k.div(p.k.mul('1728',cube),delta)]])]);
    });
    add('SingularMember','束中奇异二次曲面','quadric',[],['序号'],'按不同参数取成员, 有限实根后接非实根, 无穷参数在末位.',(p,_,a)=>p.singular(index(a)));
    add('PencilMultiplicity','奇异成员重数','scalar',[],['序号'],'取对应参数在齐次判别式中的重数.',(p,_,a)=>
      p.k.call('MatrixDet',[matrix([[String(p.root(index(a)).m)]])]));
    add('PencilVertex','奇异成员锥顶','point',[],['序号'],'仅在所选奇异成员秩三时有唯一锥顶.',(p,_,a)=>
      p.k.call('HomogeneousPoint',[],p.vertex(index(a))));
    if(spheres)continue;
    if(source.length===1){
      add('EllipticAdd','曲线点相加','point',['point','point','point'],[],'选原点 O 和两曲线点 P, Q.',(p,[o,x,y])=>
        makePoint(p,group(p,o.coordinates!).sum(x.coordinates!,y.coordinates!)));
      add('EllipticNegate','曲线点取逆','point',['point','point'],[],'选原点 O 和曲线点 P.',(p,[o,x])=>
        makePoint(p,group(p,o.coordinates!).negate(x.coordinates!)));
      add('EllipticMultiple','整数倍点','point',['point','point'],['倍数'],'选原点 O, 曲线点 P 和整数倍数.',(p,[o,x],a)=>
        makePoint(p,group(p,o.coordinates!).multiple(x.coordinates!,a[0])));
      add('TorsionPoints','挠点集','list',['point'],['阶数'],'选原点 O 和 1, 2 或 4, 取 n 倍为 O 的全部点.',(p,[o],a)=>group(p,o.coordinates!).torsion(a[0]));
      add('ProjectiveAutomorphisms','射影自同构群','list',[],[],'给出保持曲线的全部世界射影矩阵.',automorphisms);
      add('CommonPolar','公共配极','line',['point'],[],'取公共极线. 锥顶对应公共极面.',(p,[x])=>commonPolar(p,x.coordinates!));
      add('CommonPolarPlane','公共极面','plane',['point'],[],'取锥顶的公共极面.',(p,[x])=>{
        const result=commonPolar(p,x.coordinates!);
        requireThat(result.kind==='plane','公共极空间不是平面');
        return result;
      });
      add('CommonConjugate','公共共轭','scalar',['point','point'],[],'判定两点是否关于整个束共轭.',(p,[x,y])=>
        scalar([p.a,p.b].every(q=>zero(p.k.pair(x.coordinates!,q,y.coordinates!)))));
      add('PolarSurface','极线轨迹','quadric',['line'],[],'取直线关于束中正则成员的极线轨迹.',(p,[l])=>polarSurface(p,l));
      add('PoleLocus','极点轨迹','curve',['plane'],[],'取平面关于束中正则成员的极点轨迹.',(p,[h],_,d,k)=>poleLocus(d,p,h.coordinates!,k));
      add('CenterLocus','中心轨迹','curve',[],[],'取无穷远平面的极点轨迹.',(p,_,_a,d,k)=>poleLocus(d,p,infinity,k));
      add('SymmetryPlanes','仿射对称平面','list',[],[],'取无穷远锥顶对应的斜反射固定面.',symmetryPlanes);
      if(source[0]==='quadricSystem'){
        add('Center','基曲线中心','point',[],[],'取光滑基曲线唯一的有限仿射中心.',affineCenter);
        add('Tangent','切线','line',['point'],[],'选取光滑基曲线上的点.',(p,[x])=>tangent(p,x.coordinates!,false));
        add('OsculatingPlane','密切平面','plane',['point'],[],'选取光滑基曲线上的点.',(p,[x])=>tangent(p,x.coordinates!,true));
      }
      add('Secant','割线','line',['point'],['序号'],'过外点取一条割线, 含重合交点.',(p,[x],a)=>secant(p,x,index(a,2)));
      add('ParallelChord','平行弦','line',['point'],['序号'],'过给定无穷远点取割线.',(p,[x],a)=>{
        requireThat(zero(x.coordinates![3]),'请选择无穷远方向');
        return secant(p,x,index(a,2));
      });
      add('TangentMember','切线所属束成员','quadric',['point'],[],'取包含该点切线的唯一束成员.',(p,[x])=>tangentMember(p,x.coordinates!));
      add('ResidualPoint','平面第四交点','point',['point','point','point'],[],'选择三个不同曲线点, 取所在平面的剩余交点.',(p,[x,y,z])=>residual(p,x.coordinates!,y.coordinates!,z.coordinates!));
      add('BitangentPlane','双切平面','plane',['point'],['锥面序号'],'在曲线点取指定锥面的切平面, 含四重接触.',(p,[x],a)=>bitangent(p,x.coordinates!,index(a)));
      for(const plane of [false,true])add('Hyperosculating'+(plane?'Plane':'Point'),plane?'超密切平面':'超密切点',
        plane?'plane':'point',[],['序号'],'每个锥面对应四个四重接触点.',(p,_,a)=>hypercontact(p,index(a,16),plane));
      const list=(items:V[]):V=>({kind:'list',points:[],list:{element:'point',items}});
      add('SignOctad','变号八点组','list',['point'],[],'曲线上一般点的完整变号轨道.',(p,[x])=>list(octad(p,x.coordinates!)));
      add('ContactOctad','接触八点组','list',['quadric'],[],'取光滑束成员的八个切母线接触点.',(p,[q])=>list(contactOctad(p,q)));
      add('DesmicTetrahedra','透视四面体','tetrahedron',['point'],['序号'],'依次取偶变号组, 奇变号组和自极四面体.',(p,[x],a)=>{
        const i=index(a,3),points=octad(p,x.coordinates!);
        return {kind:'tetrahedron',points:i===2?p.frame().vertices:points.slice(i*4,i*4+4).map(x=>x.coordinates!)};
      });
      add('PrincipalQuadric','主弦所属曲面','quadric',[],['序号'],'取六组主弦对应的束成员.',(p,_,a)=>principal(p,index(a,6)*4).member());
      add('PrincipalQuadrilateral','主弦四边形','lineFamily',[],['序号'],'按循环次序取四条主弦.',(p,_,a,_d,kernel)=>
        enumeratedLineFamily(kernel,[0,1,2,3].map(i=>{
          const [u,v]=principal(p,index(a,6)*4+i).chord.points;
          return {u,v};
        })));
    }

    add('SelfPolarTetrahedron','公共自极四面体','tetrahedron',[],[],'用四个相异奇异锥的锥顶确定公共自极四面体.',
      p=>({kind:'tetrahedron',points:p.frame().vertices}));
    add('SignInvolution','椭圆四次曲线的变号对合','projectiveMap',[],['序号'],'1 至 4 单独变号, 5 至 7 分别同时变号第一项与第 2 至 4 项.',(p,_,a)=>p.sign(index(a,7)));
    // A nonreal complete intersection need not have a real pair of
    // implicit equations. Allow its defining pair as a direct input.
    if(source.some(x=>x==='sphere'))continue;
    add('RulingInvolution','母线对合像','point',['quadric','point'],['分支'],'选束成员和曲线上点, 沿过该点的第 1 或 2 条母线取另一交点.',(p,[q,x],a)=>rulingImage(p,q,x,index(a,2)));
    add('RulingFixedPoint','母线对合不动点','point',['quadric'],['序号'],'第 1 至 4 和第 5 至 8 分属两族, 锥面仅有前四点.',(p,[q],a)=>rulingContact(p,q,index(a,8),false));
    add('TangentGenerator','椭圆四次曲线的切母线','line',['quadric'],['序号'],'取对应母线对合不动点处的切母线.',(p,[q],a)=>rulingContact(p,q,index(a,8),true));
    add('PrincipalChord','椭圆四次曲线的主弦','line',[],['序号'],'取 24 条主弦之一, 每连续四条围成一个空间四边形.',(p,_,a)=>principal(p,index(a,24)).chord);
    add('PrincipalVertex','主弦四边形顶点','point',[],['序号'],'取所选边和同组前一边的交点.',(p,_,a)=>p.k.call('HomogeneousPoint',[],principal(p,index(a,24)).vertex));
    add('PrincipalPoint','主弦与曲线的交点','point',[],['序号','端点'],'取指定主弦的第 1 或第 2 个曲线交点.',(p,_,a)=>principal(p,index(a,24)).endpoint(index(a,2,1),false));
    add('PrincipalPlane','主弦交点的密切面','plane',[],['序号','端点'],'取指定主弦与曲线交点处的密切面.',(p,_,a)=>principal(p,index(a,24)).endpoint(index(a,2,1),true));
  }
  return tools;
}
