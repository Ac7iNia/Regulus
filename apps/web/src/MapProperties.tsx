import {useState} from 'react';
import type {ConstructionDefinition as Definition} from '@projective3d/contracts';
import type {SessionState} from '@projective3d/document';
import {relationKind} from '@projective3d/basic';
import {locusMethod} from './projectiveMethods';
import {MatrixTable} from './MatrixEditor';
import {NumericMatrix} from './NumericMatrix';
import {numericMap} from './numericProjectiveView';
import {type MapTab} from './projectiveActions';
import './projectiveDialog.css';

export function MapProperties({state,d,open,generate,disabled}:{state:SessionState;d:Definition;open(tab:MapTab,map:string):void;generate?():void;disabled:boolean}){
  const [chart,change]=useState<'world'|'matrix'|'inverse'>('matrix');
  const r=state.results.get(d.id),h=r?.status==='valid'&&!r.value.approximate?r.value.projectiveMap:undefined;
  const plane=r?.status==='valid'?r.value.planeMap:undefined;
  const actions=<div>
    <button onClick={()=>open('image',d.id)} disabled={disabled}>变换求像</button>
    {h&&!h.conjugate&&!plane&&<button onClick={()=>open('compare',d.id)} disabled={disabled}>原像与像</button>}
    {generate&&locusMethod(d,state)&&<button onClick={generate} disabled={disabled}>生成几何</button>}
  </div>;
  if(d.kind==='matrix')return relationKind(d)?<div className="map-properties">{actions}</div>:null;
  if(plane)return <div className="map-properties">
    <strong>平面对应矩阵{h?.conjugate?' (先取复共轭)':''}</strong>
    <MatrixTable matrix={{entries:plane.action,dimension:0}}/>
    <details><summary>原平面与像平面的基</summary>
      <MatrixTable matrix={{entries:plane.basis,dimension:0}}/>
      <MatrixTable matrix={{entries:plane.imageBasis,dimension:0}}/>
    </details>
    {actions}
  </div>;
  if(!h){
    const rows=!state.pending&&!state.error&&numericMap(r);
    return rows?<div className="map-properties">
      <strong>≈ 世界坐标下的代表矩阵</strong>
      <NumericMatrix rows={rows} label="近似变换矩阵"/>
      {actions}
    </div>:null;
  }
  return <div className="map-properties">
    <label>代表矩阵<select aria-label="显示变换矩阵" value={chart} onChange={e=>change(e.target.value as typeof chart)}>
      <option value="matrix">{h.chart==='world'?'世界坐标':'构造标架'}</option>
      {h.chart!=='world'&&<option value="world">世界坐标</option>}<option value="inverse">世界坐标下的逆变换</option>
    </select></label>
    <MatrixTable matrix={h[chart]}/>
    {actions}
  </div>;
}
