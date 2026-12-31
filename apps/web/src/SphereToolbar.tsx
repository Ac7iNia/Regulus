import {Toolbar,useToolShelf} from './Toolbar';
import {ordered,sphereShelfKey,toolLayout,type RailGroup,type ToolShelf} from './toolShelf';
import type {Entry,Group} from './toolMenus';
import {ToolIcon} from './ToolIcon';
import {sphereToolEntry} from './sphereToolInputs';
import {descriptor} from './toolkit';

const groups:[RailGroup,string,string[]][]=[
  ['point','标点取球',['@place']],
  ['sphere','定向/反向',['FlipSphere']],
  ['intersection','约束球族',['TangentSpheres','OrthogonalSpheres','CommonSphere']],
  ['personal:span','张成与相交',['SphereSpan','SphereIntersection']],
  ['line','球束',['SpherePencil']],
  ['conic','球列',['SphereSeries','PointCircle']],
  ['quadric','线性球汇',['SphereCongruence']],
  ['sphereGeometry','球丛',['SphereComplex','FixedRadiusComplex','AngleComplex']],
  ['linear','提取成员',['SphereMember']],
  ['personal:contact','接触点',['SphereContactPoint']],
  ['personal:carrier','提取载体',['LieCenter','AsSphere']],
  ['symmetry','复合反演',['DoubleInversion']],
  ['personal:dupin','Dupin 环面',['DupinCyclide']]
];
const place:Entry={id:'@place',label:'标点取球',signature:'',description:'在球空间中选取位置, 构造定向球.'};
const items=groups.map(([group,label,ids])=>({group,label,ids,
  entries:ids.map(id=>id===place.id?place:sphereToolEntry(descriptor(id)!))}));

const catalog={
  label:'作图',move:true,
  icon:({id}:Entry)=><ToolIcon kind="sphereGeometry" variant={id}/>,
  menus(state:ToolShelf){
    const rows:Group[]=items.map(({group,label,ids,entries})=>{
      const layout=toolLayout(state,group,ids);
      return {group,label,layout,entries:ordered(layout,entries,e=>e.id)};
    });
    const saved=state.layouts.all;
    const layout={order:[...new Set([...(saved?.order??[]),...rows.map(g=>g.group)])],
      after:saved?.after??['sphere','personal:span','sphereGeometry','personal:carrier']};
    return {layout,available:ordered(layout,rows,g=>g.group)};
  }
};

export function SphereToolbar({active,choose,recallTool}:{
  active:string|null;choose(id:string|null):void;recallTool?:React.Ref<()=>boolean>;
}){
  const shelf=useToolShelf(sphereShelfKey);
  return <Toolbar catalog={catalog} shelf={shelf} active={active} onSelect={choose}
    personal={[]} disabled={false} recallTool={recallTool}/>;
}
