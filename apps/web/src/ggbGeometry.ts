import {centers} from '@projective3d/basic/triangle';
import type {GgbRecipe,GgbRef} from './ggbTypes.ts';
import {tangentRecipes} from './ggbTangent.ts';

const line=(a:GgbRef)=>['直线','线段','射线'].includes(a.kind);
const face=(a:GgbRef)=>['平面','轴平面','三角形','多边形'].includes(a.kind);
const conic=(a:GgbRef)=>a.kind==='圆'||a.kind==='圆锥曲线';
const rigid=(a:GgbRef)=>['点','直线','线段','射线','平面','圆','球','二次曲面','圆锥曲线','向量'].includes(a.kind);
const radius=(a:GgbRef)=>['常数','数值','长度','线段'].includes(a.kind);
const etc=new Set(centers.map(c=>String(c.index)));
const xy:GgbRef={kind:'轴平面',label:'xOyPlane'};
type Aux=(kind:string,body:string,sectionNormal?:true)=>string;

// GeoGebra adds the two oriented unit directions first. AngleBisector(l,m,1)
// instead follows the smaller angle, swapping outputs on crossing 90 degrees.
// Preserve the input orientation with rays based at the carrier intersection.
function bisectors(a:GgbRef,b:GgbRef,aux:Aux):GgbRecipe[]{
  const support=(v:GgbRef)=>{
    if(v.kind==='直线')return v.label;
    if(v.vertices?.length!==2)throw new Error('缺少角平分线的端点次序');
    // Take the whole support, while keeping the named segment as an ancestor.
    return aux('直线','ParallelLine('+v.vertices[0]+','+v.label+')');
  };
  const origin=aux('点','Intersect('+support(a)+','+support(b)+')');
  function normal(p:GgbRef){
    if(p.vertices?.length===3){
      const [x,y,z]=p.vertices;
      const u=aux('向量','Vector('+x+','+y+')'),v=aux('向量','Vector('+x+','+z+')');
      return aux('向量','Cross('+u+','+v+')',true);
    }
    // The sign of a shared section normal cancels in both directions.
    if(a.planes?.some(f=>f.label===p.label)&&b.planes?.some(f=>f.label===p.label))return p.label+'.n';
    throw new Error('无法确认交线的方向次序');
  }
  function along(v:GgbRef){
    if(v.planes){
      const direction=aux('向量','Cross('+v.planes.map(normal).join(',')+')');
      const axis=aux('直线','Line('+origin+','+direction+')');
      return aux('点','Point('+axis+',1)');
    }
    if(v.vertices?.length===2){
      const direction=aux('向量','Vector('+v.vertices.join(',')+')');
      return aux('点','Translate('+origin+','+direction+')');
    }
    throw new Error('无法确认角平分线的方向次序');
  }
  const args=[along(a),origin,along(b)];
  return [1,2].map(i=>({kind:'直线',body:'AngleBisector('+args.join(',')+','+i+')'}));
}

// All labels below have already been resolved in the source scope. The helper
// allocates local, hidden objects in the same import transaction.
export function geometryRecipes(name:string,inputs:readonly GgbRef[],count:number,
    helper?:(recipe:GgbRecipe)=>GgbRef,outputs:readonly GgbRef[]=[]):GgbRecipe[]|undefined{
  const [a,b,c,d]=inputs,n=inputs.length,labels=inputs.map(i=>i.label);
  const signature=inputs.map(i=>i.kind).join(',');
  const one=(kind:string,body:string,vertices?:string[]):GgbRecipe[]=>{
    if(count!==1)throw new Error(name+' 的输出数量不符');
    return [{kind,body,...vertices&&{vertices}}];
  };
  const direct=(kind:string,op=name,vertices?:string[])=>one(kind,op+'('+labels.join(',')+')',vertices);
  const aux:Aux=(kind,body,sectionNormal)=>{
    if(!helper)throw new Error(name+' 需要辅助构造');
    return helper({kind,body,...sectionNormal&&{sectionNormal}}).label;
  };
  function plane(v:GgbRef){
    switch(v.kind){
      case '平面':return v.label;
      case '三角形':return v.label+'.plane';
      case '多边形':return aux('平面','PolygonPlane('+v.label+')');
      case '轴平面':if(v.label==='xOyPlane')return aux('平面','HomogeneousPlane(0,0,1,0)');break;
      case '圆':case '圆锥曲线':return aux('平面','Plane('+v.label+')');
    }
    throw new Error('缺少可确定的所在平面');
  }
  const byRadius=(p:GgbRef,r:GgbRef)=>'Sphere('+p.label+','+(r.kind==='线段'?'1*':'')+r.label+')';
  switch(name){
    case 'Line':
      if(signature==='点,点')return direct('直线',name,labels);
      if(signature==='点,向量')return direct('直线');
      if(n===2&&a.kind==='点'&&line(b))return direct('直线','ParallelLine');
      break;
    case 'Segment':case 'Ray':
      if(signature==='点,点')return direct(name==='Ray'?'射线':'线段',name,labels);
      if(name==='Ray'&&signature==='点,向量'){
        const end=aux('点','Translate('+labels.join(',')+')');
        return one('射线','Ray('+a.label+','+end+')',[a.label,end]);
      }
      break;
    case 'Midpoint':
      if(signature==='点,点')return direct('点');
      if(signature==='线段')return one('点','Point('+a.label+',1/2)');
      if(n===1&&conic(a))return direct('点','Center');
      break;
    case 'Plane':
      if(signature==='点,点,点')return direct('平面',name,labels);
      if(n===2&&(a.kind==='点'||line(a))&&line(b)){
        const result=direct('平面');
        // Horizontal source planes may use the opposite normal. Select the
        // matching dynamic branch once, without copying any plane coefficients.
        if(a.kind==='点'&&b.sibling&&outputs[0]?.coords?.length===4){
          result[0].hint=outputs[0].coords;
          result[0].alternate='Plane('+a.label+','+b.sibling+')';
        }
        return result;
      }
      if(n===2&&a.kind==='点'&&face(b))return one('平面','ParallelPlane('+a.label+','+plane(b)+')');
      if(n===1&&conic(a))return direct('平面');
      if(signature==='三角形')return one('平面',a.label+'.plane');
      if(signature==='多边形')return direct('平面','PolygonPlane');
      if(signature==='平面'&&a.sourceType==='polygon3d'){
        const pt=aux('点','Point('+a.label+',0,0)');
        return one('平面','ParallelPlane('+pt+','+a.label+')');
      }
      break;
    case 'Sphere':
      if(signature==='点,点'||signature==='点,点,点,点')return direct('球');
      if(n===2&&a.kind==='点'&&radius(b))return one('球',byRadius(a,b));
      break;
    case 'OrthogonalLine':case 'PerpendicularLine':
      if(n===2&&a.kind==='点'&&face(b))return one('直线','PerpendicularLine('+a.label+','+plane(b)+')');
      if(n===2&&line(a)&&line(b))return direct('直线','PerpendicularLine');
      if((n===2||n===3)&&a.kind==='点'&&line(b)){
        if(c?.kind==='空间'||!c&&[a,b,outputs[0]].some(o=>o?.sourceType?.endsWith('3d')))
          return one('直线','PerpendicularLine('+a.label+','+b.label+')');
        if(!c||face(c)){
          // This also works when the point lies on the input line.
          const normal=aux('平面','PerpendicularPlane('+a.label+','+b.label+')');
          const base=plane(c??xy);
          const through=aux('平面','ParallelPlane('+a.label+','+base+')');
          return one('直线','Intersect('+normal+','+through+')');
        }
      }
      break;
    case 'OrthogonalPlane':case 'PerpendicularPlane':
      if(n===2&&a.kind==='点'&&line(b))return direct('平面','PerpendicularPlane');
      if(signature==='点,向量'){
        const axis=aux('直线','Line('+labels.join(',')+')');
        return one('平面','PerpendicularPlane('+a.label+','+axis+')');
      }
      break;
    case 'AngularBisector':case 'AngleBisector':
      if(signature==='点,点,点')return one('直线','AngleBisector('+labels.join(',')+',1)');
      if(n===2&&line(a)&&line(b)&&count===2)return bisectors(a,b,aux);
      break;
    case 'Angle':
      if(outputs[0]?.sourceType==='angle3d'&&(signature==='点,点,点'||n===2&&line(a)&&b.kind==='平面'))
        return direct('数值');
      break;
    case 'Mirror':case 'Reflect':
      if(n!==2||!rigid(a))break;
      if(b.kind==='点')return direct(a.kind,'CentralSymmetry');
      if(line(b)||face(b))return one(a.kind,'Mirror('+a.label+','+(face(b)?plane(b):b.label)+')');
      if(a.kind==='点'&&(b.kind==='圆'||b.kind==='球'))return direct('点','Invert');
      break;
    case 'Rotate':
      if(n!==3||!rigid(a)||!['常数','数值'].includes(b.kind))break;
      // A projective direction alone does not specify the sense of rotation.
      if(c.kind==='直线'&&c.vertices?.length===2)
        return one(a.kind,'Rotate('+a.label+','+c.label+','+b.label+')');
      if(c.kind==='点'&&a.sourceType&&!a.sourceType.endsWith('3d')&&c.sourceType==='point')
        return one(a.kind,'Rotate('+a.label+','+c.label+','+plane(xy)+','+b.label+')');
      break;
    case 'TriangleCenter':
      if(signature==='点,点,点,常数'){
        if(!etc.has(d.label))throw new Error('暂不支持此 ETC 编号');
        return direct('点');
      }
      break;
    case 'Circle':
      if(signature==='点,点,点')return direct('圆',name,labels);
      if(n===2&&line(a)&&b.kind==='点')return direct('圆',name,[b.label]);
      if((n===2||n===3)&&a.kind==='点'&&(b.kind==='点'||radius(b))){
        if(c&&!face(c)&&!conic(c)&&!line(c)&&c.kind!=='向量')break;
        if(!c&&[a,b,outputs[0]].some(o=>o?.sourceType?.endsWith('3d')))break;
        const base=c&&(line(c)||c.kind==='向量')
          ?aux('平面','PerpendicularPlane('+a.label+','+(line(c)?c.label:aux('直线','Line('+a.label+','+c.label+')'))+')')
          :aux('平面','ParallelPlane('+a.label+','+plane(c??xy)+')');
        if(b.kind==='点')return one('圆','Circle('+a.label+','+b.label+','+base+')',[b.label]);
        const sphere=aux('球',byRadius(a,b));
        return one('圆','Intersect('+sphere+','+base+')');
      }
      break;
    case 'Conic':
      if(signature==='点,点,点,点,点')return direct('圆锥曲线',name,labels);
      break;
    case 'Ellipse':case 'Hyperbola':
      if(signature==='点,点,点')return direct('圆锥曲线',name,[c.label]);
      break;
    case 'Parabola':
      if(n===2&&a.kind==='点'&&line(b))return one('圆锥曲线','Parabola('+b.label+','+a.label+')');
      break;
    case 'Tangent':
      if(n===2&&(count===1||count===2)&&(a.kind==='点'||line(a))&&conic(b))
        return tangentRecipes(a,b,outputs.length?outputs:Array.from({length:count},()=>({kind:'直线',label:''})),aux);
      break;
    case 'Center':
      if(n===1&&(conic(a)||a.kind==='球'||a.kind==='二次曲面'))return direct('点');
      break;
    case 'Polar':
      if(n===2&&a.kind==='点'&&conic(b))return direct('直线','PolarLine');
      break;
    case 'Vector':
      if(signature==='点,点')return direct('向量');
      if(signature==='点')return one('向量','Vector('+aux('点','(0,0,0)')+','+a.label+')');
      break;
    case 'Translate':
      if(signature==='点,向量')return direct('点');
      if(n===2&&rigid(a)&&a.kind!=='向量'&&b.kind==='向量'){
        // Two central symmetries about O and O+v/2 translate by v, even at v=0.
        const origin=aux('点','(0,0,0)');
        const half=aux('向量','Scale('+b.label+',1/2)');
        const target=aux('点','Translate('+origin+','+half+')');
        const inverted=aux(a.kind,'CentralSymmetry('+a.label+','+origin+')');
        return one(a.kind,'CentralSymmetry('+inverted+','+target+')');
      }
      break;
    case 'Dilate':
      if(n===3&&a.kind==='点'&&c.kind==='点'&&['常数','数值'].includes(b.kind)){
        const vector=aux('向量','Vector('+c.label+','+a.label+')');
        const scaled=aux('向量','Scale('+vector+','+b.label+')');
        return one('点','Translate('+c.label+','+scaled+')');
      }
      break;
    case 'Distance':
      if(signature==='点,点')return direct('长度');
      if(n===2&&(a.kind==='点'||b.kind==='点')){
        const pt=a.kind==='点'?a:b;
        const obj=pt===a?b:a;
        if(obj.kind!=='直线'&&obj.kind!=='轴平面'&&(obj.kind!=='平面'||obj.sourceType==='polygon3d'))break;
        const support=obj.kind==='轴平面'?plane(obj):obj.label;
        const foot=aux('点','Foot('+pt.label+','+support+')');
        return one('长度','Distance('+pt.label+','+foot+')');
      }
      break;
    case 'Length':
      if(signature==='向量')return direct('长度');
      if(signature==='线段')return direct('长度','Scalar');
      break;
    case 'Radius':
      if(signature==='球')return one('长度',a.label+'.r');
      if(signature==='圆'){
        const o=aux('点','Center('+a.label+')');
        const u=aux('点','Point('+a.label+'.plane,0,0)'),v=aux('点','Point('+a.label+'.plane,1,0)');
        const dir=aux('向量','Vector('+u+','+v+')');
        const diameter=aux('直线','Line('+o+','+dir+')');
        const p=aux('点','Intersect('+diameter+','+a.label+',1)');
        return one('长度','Distance('+o+','+p+')');
      }
      break;
    default:return;
  }
  throw new Error(name+' 的参数类型或输出数量不支持');
}
