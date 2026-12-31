import {PropertyDetails} from './PropertyBookmarks';
import {materialPalettes,type MaterialSettings,type SurfaceMaterial} from '@projective3d/contracts';
import {materialColors} from '@projective3d/render/materials';
import {Icon} from './Icon';
import {ColorField,MixedCheckbox,RangeField,useStylePreview} from './StyleControls';
import {finishes,finishNames,materialPresets,materialVisible,paletteNames,sameSettings,settingsForMaterial,type Finish} from './materialEffects';
import './materialProperties.css';

type Props={
  value?:SurfaceMaterial;color:string;disabled:boolean;overridden:boolean;mixed?:boolean;mixedVisibility?:boolean;
  wireframe?:boolean;scope?:'all'|'surfaces';
  onChange(value?:SurfaceMaterial,key?:symbol):void;
};
const sources={inherit:'跟随样式色',gradient:'基于样式色渐变',independent:'独立配色'} as const;
const ramp=(colors:readonly string[])=>'linear-gradient(105deg,'+colors.join(',')+')';

export function MaterialProperties({value,color,disabled,mixed,mixedVisibility,scope,wireframe,overridden,onChange}:Props){
  const preview=useStylePreview();
  const visible3d=materialVisible(value);
  const settings=settingsForMaterial(color,value);
  const colors=materialColors(color,settings);
  function change(patch:Partial<MaterialSettings>,key?:symbol){
    onChange({visible3d,settings:{...settings,...patch}},key);
  }
  function source(coloring:MaterialSettings['coloring']){
    change({coloring,...coloring==='independent'&&!settings.colors&&{colors}});
  }
  return <section className="card-properties" id="properties-material" aria-labelledby="tab-material">
    <PropertyDetails name="section:material" open className="property-group prop-section">
      <summary>{scope==='surfaces'?'材质 (仅曲面)':'材质'}</summary>
      <div className="prop-stack style-controls material-controls" ref={preview}>
        <div className="prop-card">
          {mixed?<div className="material-status">材质不同, 选择预设可统一材质{mixedVisibility?'并开启预览':''}</div>:
            <label className="layer-row" title="关闭后仅在艺术预览和艺术渲染中应用">参与材质预览
              <MixedCheckbox name="在 3D 视图中显示材质" checked={visible3d} disabled={disabled} mixed={mixedVisibility}
                apply={visible3d=>onChange(value?.effects?
                  {visible3d,effects:value.effects.filter(e=>e.type!=='opacity')}:{settings,visible3d})}/>
            </label>}
          {!mixed&&mixedVisibility&&<div className="material-status">预览设置不同, 勾选后可统一编辑</div>}
          {wireframe&&<div className="material-status">线框模式不显示材质</div>}
          <div className="material-presets" role="group" aria-label="材质预设">
            {materialPresets.map(p=><button key={p.name} type="button" disabled={disabled}
              aria-pressed={!mixed&&!!value&&sameSettings(settings,p.settings)}
              aria-label={'套用'+p.name+'预设'} title={p.name+' | '+sources[p.settings.coloring]}
              onClick={()=>onChange({settings:p.settings,visible3d:!!mixedVisibility||visible3d})}>
              <span aria-hidden="true" data-finish={p.settings.finish} style={{backgroundColor:color,backgroundImage:ramp(materialColors(color,p.settings))}}/>
              {p.name}
            </button>)}
          </div>
        </div>
        {!mixed&&!mixedVisibility&&<div className="prop-card">
          <label className="field-label">配色
            <select aria-label="材质配色" value={settings.coloring} disabled={disabled}
              onChange={e=>source(e.target.value as MaterialSettings['coloring'])}>
              {Object.entries(sources).map(([id,label])=><option key={id} value={id}>{label}</option>)}
            </select>
          </label>
          <div className="material-colors" style={{background:ramp(colors)}} title={colors.join(', ')}/>
          {settings.coloring==='gradient'&&<>
            <RangeField name="色相偏移" min={-180} max={180} step={1} value={settings.hue} unit="°"
              disabled={disabled} apply={(hue,key)=>change({hue},key)}/>
            <RangeField name="明度变化" min={0} max={1} step={.01} value={settings.spread} unit="%"
              disabled={disabled} apply={(spread,key)=>change({spread},key)}/>
          </>}
          {settings.coloring==='independent'&&<>
            <div className="material-palettes" role="group" aria-label="独立配色方案">
              {Object.entries(materialPalettes).map(([id,stops])=>{
                const label=paletteNames[id as keyof typeof paletteNames];
                return <button type="button" key={id} disabled={disabled} aria-label={label+'配色'} title={label}
                  aria-pressed={colors.join()===stops.join()} style={{background:ramp(stops)}} onClick={()=>change({colors:stops})}/>;
              })}
            </div>
            {['起始色','中间色','结束色'].map((label,i)=><ColorField key={label} label={label} name={'材质'+label}
              color={colors[i]} disabled={disabled} apply={(next,key)=>{
                const stops:[string,string,string]=[...colors];
                stops[i]=next;
                change({colors:stops},key);
              }}/>)}
            <button type="button" className="card-link" disabled={disabled} onClick={()=>change({colors:[colors[1],colors[1],colors[1]]})}>统一为中间色</button>
          </>}
          <label className="field-label">质感
            <select aria-label="表面质感" value={settings.finish} disabled={disabled} onChange={e=>{
              const finish=e.target.value as Finish;
              change({finish,...finishes[finish]});
            }}>
              {Object.entries(finishNames).map(([id,label])=><option key={id} value={id}>{label}</option>)}
            </select>
          </label>
          {([['roughness','粗糙度'],['gloss','光泽度'],['reflection','反射强度']] as const).map(([field,label])=>
            <RangeField key={field} name={label} min={0} max={1} step={.01} value={settings[field]} unit="%"
              disabled={disabled} apply={(amount,key)=>change({[field]:amount},key)}/>)}
        </div>}
        {overridden&&<button type="button" disabled={disabled} className="apply-button" onClick={()=>onChange(undefined)}>
          <Icon name="refresh" size={15}/>恢复默认材质
        </button>}
      </div>
    </PropertyDetails>
  </section>;
}
