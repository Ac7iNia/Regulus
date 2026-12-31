import type {GeometryValue as Value,LibraryImport,ObjectKind,ConstructionResult} from '@projective3d/contracts';
import {output,conicResult,surfaceResolution,type ExtensionTool} from '@projective3d/library';
import {metadataOnly} from '../descriptor-mode.ts';
import {InvalidRange,pack,requireRange,type MapPair} from './ranges-math.ts';
import {Projectivities} from './ranges-geometry.ts';
import {projectPlanes,projectRays,projectRow,projectSkewRows} from './perspective.ts';
export {pointRangeMap} from './ranges-math.ts';

const elements=[['point','Point','点'],['line','Line','直线'],['plane','Plane','平面']] as const;
const carriers=['curve','circle'] as const;
const triple=(kind:ObjectKind)=>[kind,kind,kind];
const truth=(x:boolean):Value=>({kind:'scalar',points:[],scalar:{exact:x?'1':'0',dimension:0,approximation:Number(x)}});

export function rangeTools(library:LibraryImport):ExtensionTool[]{
  const tools:ExtensionTool[]=[];
  function add(command:string,label:string,kind:ObjectKind,inputs:ObjectKind[],description:string,
    run:(r:Projectivities,v:readonly Value[],branch:number)=>Value,variant='',branch=0){
    const id=(command.startsWith('Range')?'':'Range')+command+variant;
    tools.push({library,id,command,label,kind,inputs,description,group:'command',
      ...(branch?{fields:['分支'],defaults:['1'],scalars:1}:{}),
      evaluate:metadataOnly?undefined:(d,values,kernel):ConstructionResult=>{
        const args=d.parameters.scalars??[];
        if(branch?args.length!==1||!['1','2','3'].slice(0,branch).includes(args[0]):args.length!==0)
          return {status:'invalid',reason:branch?'请选择有效分支':'不接受额外参数'};
        try{
          const value=run(new Projectivities(kernel),values,Number(args[0]));
          requireRange(value.kind===kind,'输出类型与此对应不匹配');
          if(kind==='matrix'||kind==='scalar')return {status:'valid',value,display:[]};
          if(kind==='curve'){
            const {preview,...rest}=value as Value&{preview:number[]|null};
            return conicResult(rest,preview,surfaceResolution(d,192),d.appearance?.bounds??10);
          }
          return output(kernel,value);
        }catch(e){
          if(e instanceof Error)return {status:'unsupported',reason:e.message};
          if(e instanceof InvalidRange)
            return {status:'invalid',reason:e.reason};
          throw e;
        }
      }});
  }
  const variants=[...elements.map(([kind])=>({kind,carrier:false})),...carriers.map(kind=>({kind,carrier:true}))];
  for(const n of [2,4])add('Correspondence','二阶矩阵定点列对应','matrix',['matrix',...Array(n).fill('point')],
    '以两点的世界齐次代表为基, 左乘无量纲可逆二阶矩阵. 省略目标两点时使用同一基.',
    (r,[m,a,b,c=a,d=b])=>{
      const rows=m.matrix?.entries;
      requireRange(rows&&!m.matrix?.dimension&&rows.length===2&&rows.every(v=>v.length===2),'请输入无量纲二阶矩阵');
      const src=[r.vector(a),r.vector(b)],dst=[r.vector(c),r.vector(d)];
      r.coordinates(src,src[0]);r.coordinates(dst,dst[0]);
      return pack({kind:'point',p:src},r.change({kind:'point',p:dst},[[rows[0][0],rows[1][0]],[rows[0][1],rows[1][1]]]));
    },'Matrix'+n);
  for(const a of variants)for(const b of variants){
    const inputs=[...(a.carrier?[a.kind]:[]),...(b.carrier?[b.kind]:[]),
      ...triple(a.carrier?'point':a.kind),...triple(b.carrier?'point':b.kind)];
    // For a single curved carrier between point triples, its position
    // disambiguates source and target.
    if(!a.carrier&&b.carrier)inputs.splice(3,0,...inputs.splice(0,1));
    add('Correspondence','三对元素定射影对应','matrix',inputs,
      '按顺序给出两组三个互异元素. 单个曲线载体置于对应点组前, 两个载体一并置于开头.',
      (r,v)=>{
        const src=a.carrier?v[0]:undefined,dst=b.carrier?v[a.carrier?1:3]:undefined;
        const x=a.carrier?(b.carrier?2:1):0;
        return pack(r.family(v.slice(x,x+3),src),r.family(v.slice(-3),dst));
      },a.kind+b.kind);
  }
  add('RangeInverse','逆对应','matrix',['matrix'],'交换对应的源与像.',(r,[m])=>{
    const [a,b]=r.read(m);return pack(b,a);
  });
  add('RangeCompose','复合对应','matrix',['matrix','matrix'],'先作用右侧对应, 再作用左侧对应.',(r,[m,n])=>{
    const [a,b]=r.read(m),[c,d]=r.read(n);
    return pack(c,r.change(b,r.transition(d,a)));
  });
  for(const [kind,key,title] of elements){
    for(const [input,suffix] of elements)for(const inverse of [false,true])
      add((inverse?'RangePreimage':'Range')+key,title+(inverse?'的原像':'的像'),kind,['matrix',input],
        '给出一维对应和元素, 输出'+title+'.',(r,[m,x])=>{
          const [a,b]=r.read(m);
          return r.image(inverse?[b,a]:[a,b],x);
        },suffix);
    add('RangeFixed'+key,'不动'+title,kind,['matrix'],'按分支取自对应的不动元素, 包括非实解.',
      (r,[m],i)=>r.fixed(r.read(m),i),'',2);
    for(const n of [2,4])add('RangeInvolution','一维对合','matrix',Array(n).fill(kind),
      n===2?'给出两个不同的不动元素.':'依次给出两对共轭元素.',
      (r,v)=>r.involution(v),key+n);
  }
  add('IsRangeInvolution','判定对合','scalar',['matrix'],'判定射影平方是否恒等且自身非恒等.',
    (r,[m])=>truth(r.isInvolution(m)));
  for(const carrier of carriers){
    for(const n of [2,4])add('RangeInvolution','曲线对合','matrix',[carrier,...Array(n).fill('point')],
      n===2?'给出曲线和两个不动点.':'给出曲线和两对共轭点.',(r,[c,...v])=>r.involution(v,c),carrier+n);
    for(const seed of [true,false])add('FregierInvolution','中心定圆锥对合','matrix',[carrier,'point',...Array(Number(seed)).fill('point')],
      '给出曲线与中心. 可另给曲线上一点确定参数标架.',
      (r,[c,o,x])=>{
        const h=r.chart(c,x?r.vector(x):r.seed(c));
        return pack(h,{kind:'point',p:h.p.map(v=>r.fregier(c,r.vector(o),v))});
      },carrier+(seed?'':'Auto'));
    add('FregierPoint','圆锥对合的共轭点','point',[carrier,'point','point'],'给出曲线, 中心和待求共轭点的原像.',
      (r,[c,o,x])=>{
        r.chart(c,r.vector(x));
        return r.value('point',r.fregier(c,r.vector(o),r.vector(x)));
      },carrier);
  }
  add('FregierCenter','对合中心','point',['matrix'],'用圆锥曲线自对合求中心.',(r,[m])=>{
    const h=r.read(m);
    requireRange(h[0].p.length===3&&r.isInvolution(m),'需要圆锥曲线上的非恒等对合');
    return r.center(h);
  });
  add('FregierCenter','两弦交点','point',Array(4).fill('point'),'依次给出两对共轭点.',
    (r,v)=>r.meet(r.join(r.vector(v[0]),r.vector(v[1])),r.join(r.vector(v[2]),r.vector(v[3]))),'Chords');
  add('PerspectiveMap','中心投影','matrix',['point','line','line'],'依次给出中心和两条共面直线.',
    (r,[o,l,m])=>r.perspective(r.vector(o),l,m));
  add('PerspectiveMap','异面点列的轴投影','matrix',['line','line','line'],'依次给出投影轴和两个点列的载线. 三线须两两异面.',
    (r,[k,l,m])=>projectSkewRows(r,k,l,m),'Axis');
  add('PerspectiveMap','截线定线束透视','matrix',['line','point','point'],'依次给出公共截线和两个线束中心.',
    (r,[k,u,v])=>projectRays(r,k,u,v),'Rays');
  add('PerspectiveMap','同心线束的对偶透视','matrix',['line','plane','plane'],'依次给出对偶透视轴和两个载面. 对应射线共面且该平面包含透视轴.',
    (r,[k,p,q])=>projectRays(r,k,p,q),'Dual');
  add('PerspectiveMap','截线定面束透视','matrix',['line','plane','plane','plane','plane'],'先给出公共截线, 再为每个面束各选两个不同的平面.',
    projectPlanes,'Planes');
  add('PerspectiveMap','点列投到线束','matrix',['line','point'],'给出点列载线和线束中心.',
    (r,[l,o])=>projectRow(r,l,o),'PointLine');
  add('PerspectiveMap','点列投到面束','matrix',['line','line'],'给出点列载线和与它异面的面束轴线.',
    (r,[l,k])=>projectRow(r,l,k),'PointPlane');
  add('PerspectiveCenter','透视中心','point',['matrix'],'求对应点连线的公共交点或透视线束的唯一中心.',(r,[m])=>r.center(r.read(m)));
  add('IsPerspective','判定透视','scalar',['matrix'],'判定点列或束的透视关系. 异面点列和异轴面束需另给投影轴或截线.',
    (r,[m])=>truth(r.isPerspective(r.read(m))));
  add('IsPerspective','指定轴判定透视','scalar',['matrix','line'],'检验给定直线是否为对应的投影轴或公共截线.',
    (r,[m,k])=>truth(r.isPerspective(r.read(m),k)),'Axis');
  add('PerspectiveFactor','透视分解','matrix',['matrix'],'对点列, 共面线束或面束按次序取第 1 或第 2 次透视. 同一载体时另有第 3 次.',
    (r,[m],i)=>r.factor(r.read(m),i),'',3);
  add('PerspectiveAxis','对应轴','line',['matrix'],'求两共面点列的对应轴, 线束的公共截线或同心线束的对偶透视轴.',(r,[m])=>r.axis(r.read(m)));
  add('SteinerConic','施泰纳圆锥曲线','curve',['matrix'],'取两线束对应交点的轨迹或两点列对应连线的包络.',
    (r,[m])=>r.steiner(r.read(m)));
  add('SteinerQuadric','施泰纳直纹二次曲面','quadric',['matrix'],'取异面点列的对应连线或异轴面束的对应交线生成的二次曲面.',
    (r,[m])=>r.quadric(r.read(m)));
  for(const [command,kind,input,label] of [
    ['RangeJoin','line','point','对应点的连线'],['RangeMeet','point','line','对应直线的交点'],
    ['RangeIntersection','line','plane','对应平面的交线']] as const)
    add(command,label,kind,['matrix',input],'按给定原像构造'+label+'.',(r,[m,x])=>{
      const h:MapPair=r.read(m);
      requireRange(h[1].kind===input);
      const y=r.image(h,x);
      return input==='point'?r.join(r.vector(x),r.vector(y)):r.meet(x,y);
    });
  return tools;
}
