import {useMemo,type Ref} from 'react';
import {Toolbar,useToolShelf} from './Toolbar';
import {ToolIcon} from './ToolIcon';
import {ordered,toolLayout,type RailGroup,type ToolShelf} from './toolShelf';
import type {Entry,Group} from './toolMenus';
import {groups,slots,type Action} from './infinityTools';

const actions=groups.flatMap(([,items])=>[...items]);
const byId=new Map(actions.map(t=>[t.art,t]));
const sections:[RailGroup,string,string[]][]=[
  ['point','方向点',['Point','HorizonAttach','Midpoint','HorizonFoot']],
  ['line','方向线',['Line','ParallelLine','PerpendicularLine','HorizonBisector','AngleBisector']],
  ['intersection','求交',['HorizonMeet','HorizonSection','IdealPoint']],
  ['circle','局部圆',['CircleCenterPointPlane','CircleThreePoints']],
  ['conic','圆锥曲线',['ConicPoints','ConicLines','Ellipse','Hyperbola','Parabola','PolarLine','Pole']],
  ['numeric','测量',['HorizonAngle','HorizonLocalAngle','Angle','Distance']],
  ['equation','局部方程',['ImplicitCurve']],
  ['symmetry','局部变换',['Mirror','HorizonTranslate','Rotate','Invert']],
  ['projective','球圆与方向',['HorizonPolar','HorizonPole','HorizonNegative','AbsoluteConic','HorizonCircular','HorizonNormal','CrossRatio','Harmonic']],
  ['quadric','二次曲面方向',['HorizonPrincipal','HorizonCircleCuts']],
  ['plane','返回空间',['HorizonJoin','HorizonLifts','PerpendicularPlane','HorizonLiftLine','HorizonCone']]
];
const descriptions:Record<string,string>={
  Point:'单击空白处构造自由方向点.',HorizonAttach:'单击方向线, 创建可沿线拖动的附着点.',
  IdealPoint:'选择空间对象的截面, 创建随来源更新的独立对象.',
  AbsoluteConic:'创建球圆. 虚线单位圆仅供负反演参考.',
  HorizonAngle:'选择两个方向点或两条方向线, 量取对应的空间夹角.',
  HorizonLocalAngle:'量取当前方向标架中两条直线的较小夹角.',
  HorizonJoin:'选择有限点与方向点, 在空间中作直线.',
  HorizonLifts:'选择有限点与方向线, 在空间中作平面.',
  HorizonNegative:'按当前原点及球圆极线构造负反演点.',
  Invert:'依次选择原像, 圆心和圆上一点.',Rotate:'选择原像和旋转中心, 输入半角正切.',
  HorizonTranslate:'选择原像, 再选平移向量的起点与终点.',
  ImplicitCurve:'输入当前方向标架中的 u, v 或齐次 u, v, t 方程.'
};
function entry(id:string):Entry{
  const t=byId.get(id)!;
  const shape=[...t.slots].map(k=>'['+slots[k]+']');
  if(t.param)shape.push(t.command==='LocalRotate'?'[半角正切]':'[序号]');
  return {id,label:t.label,description:descriptions[id]??(t.local?'按创建时的局部标架构造.':''),
    signature:shape.join(', ')};
}
export function infinityMenus(state:ToolShelf,custom:boolean){
  const rows:Group[]=sections.flatMap(([group,label,all])=>{
    const ids=all.filter(id=>!custom||!(byId.get(id)?.local||id==='ImplicitCurve'||id==='HorizonAttach'));
    const layout=toolLayout(state,group,ids);
    return ids.length?[{group,label,layout,entries:ordered(layout,ids.map(entry),e=>e.id)}]:[];
  });
  const saved=state.layouts.all;
  const layout={order:[...new Set([...(saved?.order??[]),...rows.map(g=>g.group)])],
    after:saved?.after??['intersection','conic','symmetry']};
  return {layout,available:ordered(layout,rows,g=>g.group)};
}
export function InfinityToolbar({active,custom,choose,disabled,recallTool}:{
  active?:Action;custom:boolean;choose(t?:Action):void;disabled:boolean;recallTool?:Ref<()=>boolean>;
}){
  const shelf=useToolShelf('projective3d.infinity.tools.v1');
  const catalog=useMemo(()=>({label:'作图',move:true,menus:(state:ToolShelf)=>infinityMenus(state,custom),
    icon:({id}:Entry)=>{
      const kind=sections.find(([, ,items])=>items.includes(id))?.[0]??'point';
      return <ToolIcon kind="point" tone={kind==='projective'?'projective':kind==='circle'||kind==='conic'?'curve':
        kind==='numeric'?'quantity':kind==='symmetry'?'symmetry':kind==='plane'?'plane':'point'} variant={id}/>;
    }}),[custom]);
  return <Toolbar planar catalog={catalog} shelf={shelf} active={active?.art??null} disabled={disabled}
    recallTool={recallTool} personal={[]} onSelect={id=>choose(id?byId.get(id):undefined)}/>;
}
