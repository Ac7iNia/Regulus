import {createContext,useContext,useLayoutEffect,useState} from 'react';
import type {MapTool} from './projectiveMethods';
import type {ConstructionEntry} from './toolMenus';

export type ToolDestination={kind:'line';tool:string}|{kind:'map';tool:MapTool}|{kind:'spatial';tool:ConstructionEntry};
export type ToolNavigation={navigate?:(target:ToolDestination,seed?:readonly string[])=>void};
export type RouteDrafts=Map<string,Map<string,unknown>>;
export const RouteCache=createContext<Map<string,unknown>|null>(null);

// One cache per destination in the current window. Keep inputs, never mounted
// pickers, pending submissions, validation errors or live document results.
export function useRouteState<T>(key:string,initial:T|(()=>T)){
  const cache=useContext(RouteCache);
  const [value,set]=useState<T>(()=>cache?.has(key)?cache.get(key) as T:
    typeof initial==='function'?(initial as ()=>T)():initial);
  useLayoutEffect(()=>{cache?.set(key,value);},[cache,key,value]);
  return [value,set] as const;
}
type Route=ToolDestination&{label:string};
const groups:Route[][]=[
  [{kind:'map',tool:'MapCreate',label:'同类求像 (直射)'},{kind:'map',tool:'CorrelationCreate',label:'对偶求像 (对射)'}],
  [{kind:'map',tool:'CorrespondenceCreate',label:'对应与对合'},{kind:'spatial',tool:'JoinLocus',label:'生成几何'}],
  [{kind:'map',tool:'KleinCreate',label:'Klein 直线变换'},{kind:'line',tool:'KleinQuadric',label:'Klein 二次超曲面'}],
  [{kind:'spatial',tool:'QuadraticComplex',label:'构造与奇异对象'},{kind:'line',tool:'BattagliniComplex',label:'Battaglini 调和线丛'},
    {kind:'spatial',tool:'ComplexCone',label:'锥面与包络'}],
  [{kind:'line',tool:'@LineSpan',label:'自由张成'},{kind:'line',tool:'LineSpan',label:'三线定同族 (Regulus)'},
    {kind:'line',tool:'QuadricRegulus',label:'曲面上取同族'},{kind:'line',tool:'OppositeRegulus',label:'取另一族'},{kind:'line',tool:'LineSpan2',label:'四线张成线汇'}],
  [{kind:'line',tool:'MemberLine',label:'取成员与验证'},{kind:'line',tool:'Axis',label:'取轴线或准线'}]
];
export function ToolRoutes({tool,navigate,seed}:{tool:string;seed?:readonly string[]}&ToolNavigation){
  const routes=groups.find(g=>g.some(r=>r.tool===tool));
  if(!routes||!navigate)return null;
  return <div role="group" className="tool-routes" aria-label="操作">
    {routes.map(({label,...target})=><button type="button" key={target.tool} data-route={target.tool} aria-pressed={target.tool===tool}
      onClick={()=>{if(target.tool!==tool)navigate(target,seed);}}>{label}</button>)}
  </div>;
}
