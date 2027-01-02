import {centerResult} from './projective/quartic-polarity.ts';
import {dd,solveDD} from '@projective3d/library';
import {pointPreview} from './numeric-construction.ts';
import {add as offset,sub,dot,cross,unit,norm,trusted,NumericCheck,scaleOf,uncertain} from './numeric-vector.ts';
import {checkMeeting} from './numeric-incidence.ts';
import {svdSmall} from './numeric-fit.ts';
import {metadataOnly} from './descriptor-mode.ts';
import type {GeometryValue,LibraryImport,ObjectKind,IntersectionEvaluation} from '@projective3d/contracts';
import {compute,geometryRequest,output,worldEquation,exactCrossings,exactSectionPoint,type ExtensionTool} from '@projective3d/library';
import {numericLandmark} from './numeric-conic.ts';
import {ddQuadric} from './numeric-dd-fit-quadric.ts';
import {ddConicSection} from './numeric-dd-fit-conic.ts';
import {focalLandmark,retryFocalLandmark} from './focal-conic.ts';
import {numericConicSection} from './conic-section.ts';

export function landmarkTools(library:LibraryImport):ExtensionTool[]{
  const tools:ExtensionTool[]=[];
  function add(id:string,command:string,label:string,inputs:ObjectKind[],description:string,index=false){
    const kind=command==='Directrix'?'line':'point';
    const conic=id.startsWith('Conic'),section=id==='IntersectLineConic'||id==='IntersectConicPlane';
    tools.push({id,library,command,label,inputs,kind,description,group:id.startsWith('Intersect')?'intersection':'command',acceptsPreview:conic||section,acceptsNumeric:conic||section||['QuadricCenter','IntersectCircleSphere','IntersectCircles'].includes(id),
      ...(index?{scalars:1,fields:['分支'],defaults:['1']}:{}),
      retryNumeric:metadataOnly||!conic?undefined:(d,[value],kernel)=>
        retryFocalLandmark(command,value,d.parameters.scalars?.[0]??'1',kernel,d.parameters.precisionMode),
      evaluate:metadataOnly?undefined:(d,values,kernel)=>{
        const args=d.parameters.scalars??[];
        if(index?args.length!==1||!['1','2'].includes(args[0]):args.length!==0)
          return {status:'invalid',reason:'请用 1 或 2 指定分支'};
        if(id==='ConicCenter'&&values[0].ellipticQuartic&&!values[0].approximate)return centerResult(kernel,values[0]);
        if(values.some(v=>v.approximate)&&values.every(trusted)){
          if(id==='QuadricCenter'&&values[0].previewQuadric){
            if(d.parameters.precisionMode==='dd'){
              const high=ddQuadric(d,values,kernel);
              if(high)return high;
            }
            const q=values[0].previewQuadric;
            const matrix=[[2*q[0],q[4],q[5]],[q[4],2*q[1],q[7]],[q[5],q[7],2*q[2]]];
            const rhs=[-q[6],-q[8],-q[9]];
            const check=new NumericCheck(values),spectrum=svdSmall(matrix);
            if(!spectrum?.converged)return uncertain();
            // Undo row equilibration. A small Hessian row can disappear
            // within the coefficient uncertainty even at zero residual.
            const least=spectrum.singularValues[2]*Math.min(...spectrum.rowScales),size=Math.hypot(...q);
            if(!(least>2*size*check.resolution))return uncertain();
            const p=solveDD(matrix.flat().map(x=>dd(x)),rhs.map(x=>dd(x))).map(x=>x.hi) as [number,number,number];
            const residual=Math.hypot(...rhs.map((b,i)=>p.reduce((s,x,j)=>s+matrix[i][j]*x,-b)));
            check.measure(residual/(size*scaleOf(p)));
            check.amplify(size*Math.hypot(2*norm(p),1)/(scaleOf(p)*least));
            return check.finish(pointPreview(p));
          }
          if(id==='IntersectCircleSphere'||id==='IntersectCircles'){
            const [r,s]=values.map(v=>output(kernel,v));
            if(r.status!=='valid'||s.status!=='valid'||!r.circle)throw new Error('当前圆不可用');
            const a=r.circle,b=s.sphere??s.circle;
            if(!b||!(a.radius>0&&b.radius>0))return uncertain();
            const delta=sub(b.center,a.center),n=unit(a.normal),v=offset(delta,n,-dot(n,delta));
            const l=norm(v),u=unit(v,128*Number.EPSILON*Math.max(a.radius,b.radius,norm(delta)));
            const x=((a.radius-b.radius)*(a.radius+b.radius)+dot(delta,delta))/(2*l);
            if(a.radius-Math.abs(x)<=128*Number.EPSILON*a.radius)throw new Error('交点过近或无实交点');
            const height=Math.sqrt((a.radius-x)*(a.radius+x));
            const p=offset(offset(a.center,u,x),cross(n,u),args[0]==='1'?height:-height);
            // The solve uses one plane and two spheres. Their three unit
            // gradients give the crossing factor |n . (u1 x u2)|, which
            // tends to zero at tangency even at ordinary center distances.
            const check=new NumericCheck(values);
            checkMeeting(check,p,[{basis:[a.center],ball:a},
              {basis:[b.center],ball:{center:b.center,radius:b.radius}}],values);
            if(s.circle)check.measure(dot(sub(p,b.center),unit(s.circle.normal))/b.radius);
            return check.finish(pointPreview(p));
          }
        }
        if((conic||section)&&values.some(v=>v.approximate)){
          try{
            if(section&&d.parameters.precisionMode==='dd'){
              const high=ddConicSection(values,args[0]);
              if(high)return high;
            }
            return section?numericConicSection(values,Number(args[0]),kernel):numericLandmark(command,values[0],args[0],kernel,d.parameters.precisionMode);
          }
          catch(error){
            if(error instanceof Error)return {status:'unsupported',reason:error.message};
            throw error;
          }
        }
        if(conic){
          const direct=focalLandmark(command,values[0],args[0],kernel,d.parameters.precisionMode);
          if(direct)return direct;
        }
        const tool=id==='ThreePlanePoint'?'MeetPlanes':id.replace('Surface','Quadric');
        const base=geometryRequest(tool,values,args);
        const curve=values.find(v=>v.kind==='curve');
        const surface=values.find(v=>v.kind==='surface');
        // Use the same world form as conic polarity, including implicit
        // equations in a tetrahedral frame and detached conics.
        let {planes,coefficients}=base;
        if(curve){
          const carrier=geometryRequest('PolarLine',[curve]);
          planes=[...carrier.planes!,...planes??[]];
          coefficients=carrier.coefficients;
        }
        if(surface){
          const eq=surface.equations;
          if(eq?.length!==1||eq[0].degree!==2)return {status:'unsupported',reason:'请选择隐式二次曲面'};
          const q=worldEquation(eq[0]);
          coefficients=['2000','0200','0020','0002','1100','1010','1001','0110','0101','0011'].map(key=>
            q.terms.find(t=>t.powers.join('')===key)?.coefficient??'0');
        }
        const request={...base,planes,coefficients,extent:values[0].extent,
          circles:values.filter(v=>v.kind==='circle').map(v=>({center:v.center!,radiusSquared:v.radiusSquared!,plane:v.plane!})),
          spheres:values.filter(v=>v.kind==='sphere').map(v=>({center:v.center!,radiusSquared:v.radiusSquared!}))};
        if(command==='IntersectionPoint'&&index){
          const intersection=compute(kernel,{...request,includeSolutions:true}) as IntersectionEvaluation;
          if(intersection.selectionState!=='selected')return {status:'invalid',intersection,
            reason:intersection.selectionState==='merged'?'两支在切点重合, 请使用分支 1':
              intersection.selectionState==='outside-domain'?'交点在线段或射线的范围外':'此分支没有交点'};
          return {...output(kernel,intersection.selected!),intersection};
        }
        const value=compute(kernel,request) as GeometryValue;
        return output(kernel,kind==='line'?{...value,extent:'line'}:value);
      }});
  }
  add('CayleyPoint','CayleyPoint','Cayley 第八点',Array(7).fill('point'),'取经过这七点的所有二次曲面共有的第八个点. 八点须互异且孤立.');
  add('PlaneFoot','Foot','点到平面的垂足',['point','plane'],'过这个点作平面的垂线, 取垂线与平面的交点.');
  for(const [k,p,name] of [['curve','Conic','圆锥曲线'],['quadric','Quadric','二次曲面'],['surface','Surface','隐式二次曲面']] as const){
    add(p+'Center','Center',name+'中心',[k],'取'+name+'唯一的有限对称中心.');
    const hint=(k==='curve'?'椭圆和双曲线有两支, 抛物线取 1.':'支持长旋转椭球和双叶旋转双曲面, 旋转抛物面取 1.');
    add(p+'Focus','Focus',name+'焦点',[k],'取实焦点. '+hint,true);
    add(p+'Vertex','Vertex',name+'轴顶点',[k],'取焦轴上的顶点. '+hint,true);
  }
  add('ConicDirectrix','Directrix','圆锥曲线准线',['curve'],'取与同序号焦点对应的准线. 抛物线取 1.',true);
  add('ThreePlanePoint','IntersectionPoint','三平面的交点',['plane','plane','plane'],'取三个平面的唯一交点.');
  for(const [id,a,b,title] of [
    ['IntersectCircles','circle','circle','两圆'],['IntersectCircleSphere','circle','sphere','圆和球'],
    ['IntersectLineConic','line','curve','直线和圆锥曲线'],['IntersectConicPlane','curve','plane','圆锥曲线和平面'],
    ['IntersectLineSurface','line','surface','直线和隐式二次曲面']
  ] as const)add(id,'IntersectionPoint',title+'的交点',[a,b],'取'+title+'的指定交点. 重根使用分支 1.',true);
  for(const [a,b,label] of [
    ['line','surface','线与隐式曲面'],['curve','line','隐式曲线与直线'],['curve','curve','两条隐式曲线'],
    ['curve','circle','隐式曲线与圆'],['curve','plane','曲线与平面'],['curve','quadric','曲线与二次曲面'],
    ['curve','sphere','曲线与球'],['curve','surface','曲线与隐式曲面'],['circle','quadric','圆与二次曲面'],
    ['circle','surface','圆与隐式曲面']
  ] as const){
    tools.push({library,id:'Root_'+a+'_'+b,command:'IntersectionRoot',label:label+'的孤立交点',
      kind:'point',inputs:[a,b],group:'command',scalars:1,fields:['实根序号'],defaults:['1'],
      description:'按交点集的实根顺序取可精确表示的交点. 序号从 1 开始.',
      evaluate:metadataOnly?undefined:(d,values,kernel)=>{
        const i=Number(d.parameters.scalars?.[0]);
        if(!Number.isSafeInteger(i)||i<1)return {status:'invalid',reason:'请输入正整数序号'};
        try{return exactSectionPoint(kernel,exactCrossings(values,i)[i-1]);}
        catch(error){
          if(error instanceof Error)return {status:'unsupported',reason:error.message};
          throw error;
        }
      }});
  }
  return tools;
}
