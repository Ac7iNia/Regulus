import {useMemo} from 'react';
import {Toolbar,useToolShelf} from './Toolbar';
import {chartFavorites,lineShelfKey,ordered,toolLayout,type RailGroup,type ToolShelf} from './toolShelf';
import {transversalEntry,type Entry,type Group} from './toolMenus';
import {lineConstructionTools as tools,type LineConstruction} from './lineConstructionTools';
import {lineFamilyEntry} from './lineFamilyEntries.ts';
import {kindNames} from '@projective3d/basic';
import {ToolIcon} from './ToolIcon';
import type {Panel} from './LineInspector';

const groups:[RailGroup,string,string[]][]=[
  ['point','标点作直线',['point']],
  ['intersection','相交的全体直线',['Transversals']],
  ['personal:span','线性张成',['@LineSpan']],
  ['line','直线束',['PencilLines']],
  ['conic','Regulus',['LineSpan']],
  ['quadric','线性线汇',['LineSpan2']],
  ['lineGeometry','线性线丛',['LineSpan3']],
  ['projective','参数构造',['ParameterJoin','ParameterPlane','@baseTransversals']],
  ['linear','提取成员',['@Member']],
  ['personal:check','验证成员',['MemberCheck']],
  ['personal:polar','零极线',['FamilyNullLine']],
  ['personal:special','参数作图',['special']],
  ['personal:trace','相交轨迹',['trace']],
  ['personal:analysis','关系探索',['analysis']]
];
const auxiliary:Record<string,string>={
  point:'单击两次确定成员直线的水平位置和高度',special:'输入参数构造成员直线和直线族',
  trace:'指定直线, 显示与它们相交的成员',analysis:'选择多条直线检验关系或构造直线族'
};
const lookup=new Map(tools.map(t=>[t.id,t]));
const signatures:Record<string,string>={
  '@Member':'[直线族], [参数] / [直线族], [载线], [参数]'
};
function describe(id:string,label:string):Entry{
  if(id==='Transversals')return transversalEntry;
  const shared=lineFamilyEntry.get(id);
  if(shared)return shared;
  const t=lookup.get(id);
  return t?{id,label:t.label,signature:signatures[id]??[...t.inputs.map(k=>'['+kindNames[k]+']'),...t.fields].join(', '),description:t.description}:
    {id,label,signature:'',description:auxiliary[id]};
}
// The chart palette keeps each family visually distinct while sharing the
// unified 3D drafting style of ToolIcon across every line-space entry.
const chartIcons:Record<string,[string,string]>={
  point:['LinePointPlace','point'],
  LineSpan3:['LineComplex','symmetry'],
  '@Member':['LineMemberExtract','point'],
  MemberCheck:['MemberCheck','projective'],
  FamilyNullLine:['FamilyNullLine','point'],
  trace:['LineTrace','point'],
  analysis:['LineAnalysis','point'],
  special:['LineSpecial','projective']
};
export function lineToolIcon({id}:Pick<Entry,'id'>){
  const shared=lineFamilyEntry.get(id);
  if(shared)return <ToolIcon kind="lineGeometry" variant={shared.icon} tone={shared.tone}/>;
  const spec=chartIcons[id];
  if(spec)return <ToolIcon kind="lineGeometry" variant={spec[0]} tone={spec[1]}/>;
  const variant=lookup.get(id)!.icon;
  return <ToolIcon kind={variant==='Line'?'line':variant==='Plane'?'plane':'lineGeometry'} variant={variant}/>;
}
export function LineToolbar({complex,special,base,active,start,panel,point,recallTool}:{
  recallTool?:React.Ref<()=>boolean>;
  complex:boolean;special:boolean;base:boolean;active:string|null;
  start(tool:LineConstruction):void;panel(id:Panel):void;point(on:boolean):void;
}){
  const shelf=useToolShelf(lineShelfKey,chartFavorites);
  const catalog=useMemo(()=>({label:'作图',move:true,icon:lineToolIcon,menus(state:ToolShelf){
    const entries:Group[]=groups.map(([group,label,items])=>{
      const ids=items.filter(id=>id==='point'?complex:id==='special'?special:!lookup.get(id)?.base||base);
      const layout=toolLayout(state,group,ids);
      return {group,label,layout,entries:ordered(layout,ids.map(id=>describe(id,label)),t=>t.id)};
    }).filter(g=>g.entries.length);
    const saved=state.layouts.all;
    const layout={order:[...new Set([...(saved?.order??[]),...groups.map(g=>g[0])])],after:saved?.after??['personal:span','lineGeometry','personal:polar']};
    return {layout,available:ordered(layout,entries,g=>g.group)};
  }}),[complex,special,base]);
  return <Toolbar recallTool={recallTool} catalog={catalog} shelf={shelf} active={active} personal={[]} disabled={false} onSelect={id=>{
    if(!id||id==='point')return point(!!id);
    const tool=lookup.get(id);
    if(tool)start(tool);else panel(id as Panel);
  }}/>;
}
