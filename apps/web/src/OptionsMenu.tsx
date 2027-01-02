import {useLayoutEffect,useRef,useState} from 'react';
import type {Appearance,DefaultStyles,PowerPreference,ViewOptions} from '@projective3d/contracts';
import {kindNames,objectColors} from '@projective3d/basic';
import {newDrawingStyles} from '@projective3d/document';
import {Formula} from './Formula';
import {Icon} from './Icon';
import {ObjectGlyph} from './ObjectGlyph';
import {odeSolverNames as solvers} from './objectExport';
import {palettes,usePalette,type PaletteName} from './swatches';
import {ColorField,StyleControls,styleFields} from './StyleControls';
import {compactQuery} from './workspaceLayout';
import {ToolManagement,type ToolManagementProps} from './ToolManagement';
import {ABOUT_INFO,AboutPage} from './AboutPage';
import './optionsMenu.css';

type Props={
  cursorBadge:boolean;changeCursorBadge(enabled:boolean):void;
  shortCenterLabels:boolean;changeShortCenterLabels(enabled:boolean):void;
  manageTools?:ToolManagementProps;openTools?:boolean;
  styles:DefaultStyles;view:ViewOptions;power:PowerPreference;adapter:string;disabled:boolean;
  onStyles(value:DefaultStyles,key?:symbol):void;onView(value:ViewOptions):void;
  onPower(value:PowerPreference):void;onClose():void;
};
const tabs=[
  {id:'style',name:'全局样式',icon:'palette'},
  {id:'space',name:'三维视图',icon:'cube'},
  {id:'precision',name:'数值精度',icon:'approximate'},
  {id:'tools',name:'工具',icon:'wrench'},
  {id:'about',name:'软件信息',icon:'info'}
] as const;
type Tab=typeof tabs[number]['id'];
type Bookmark={tab:Tab;scroll:Partial<Record<Tab,number>>};
const bookmarkKey='projective3d.options.bookmark';
export function readBookmark(raw:string|null):Bookmark{
  const scroll:Bookmark['scroll']={};
  try{
    const saved=JSON.parse(raw??'null');
    for(const {id} of tabs){
      const y=saved?.scroll?.[id];
      if(Number.isFinite(y)&&y>=0)scroll[id]=y;
    }
    return {tab:tabs.find(t=>t.id===saved?.tab)?.id??'style',scroll};
  }catch{return {tab:'style',scroll};}
}
let lastBookmark:Bookmark|undefined;
function loadBookmark(){
  if(lastBookmark)return lastBookmark;
  try{return readBookmark(window.localStorage.getItem(bookmarkKey));}
  catch{return readBookmark(null);}
}

// Segments and rays use line defaults. A tetrahedron gets its edge and face
// defaults from the corresponding line and plane cards.
const kinds=['point','line','vector','circle','curve','pointSet','plane','sphere','lieSphere','sphereFamily','quadric','surface','triangle','polygon','lineFamily','kleinQuadric','metric'] as const;
type Preset=typeof kinds[number];
const title=(kind:Preset)=>kind==='line'?'直线, 线段和射线':kindNames[kind];
const aliases:Partial<Record<Preset,string>>={
  curve:'圆锥曲线 扭三次曲线 平面三次曲线',surface:'三次曲面 Dupin 环面',line:'四面体棱',plane:'四面体面 边缘淡出 边框 网格',
  lieSphere:'球空间 点球 定向平面 Möbius 无穷远点',sphereFamily:'球空间 接触球束 线性球列 线性球汇 线性球丛 特殊线性球丛 有限球族 空球族 全体定向球',
  lineFamily:'一般线性线丛 特殊线性线丛 二次线丛 线性线汇 Regulus 退化 Regulus 点星 平面线场 直线束',kleinQuadric:'克莱因',metric:'Tissot 指示椭圆'
};
const presetSearch=kinds.map(kind=>{
  const fields=styleFields(kind);
  const terms=['全局样式预设 默认样式 默认颜色 配色 恢复默认',title(kind),aliases[kind],
    fields.size&&(fields.point?'点大小 点径 点形状 实心圆 空心圆 正八面体':'线宽'),
    fields.lineStyle&&'线型 实线 点线 短划线 点划线 虚线',
    fields.surface&&'着色 柔和漫反射 纯色 法向配色 分层明暗 高度渐变 透明时遮挡后方 线框线型 线框密度',
    (fields.surface||fields.layer)&&'不透明度 线框',fields.layer&&'直线空间 自动配色',
    fields.range&&'局部范围 局部显示范围 显示半径 半边长 中心 立方体 球体 无限制'
  ].filter(Boolean).join(' ').toLowerCase();
  return {kind,terms};
});

export function preferenceResults(search:string,adapter:string){
  const terms=search.toLowerCase().trim().split(/\s+/);
  const matches=(text:string)=>terms.every(term=>text.includes(term));
  const presets=presetSearch.filter(p=>matches(p.terms)).map(p=>p.kind);
  const space='三维视图 3d视图 ';
  const cursor=matches(space+'视图显示 光标显示可点选对象图标 平面视图');
  const centers=matches(space+'视图显示 平面视图 四面体特征点短标签 对象树 重心 内心 外心 monge');
  const labelTerms='几何视图 平面视图 直线空间 球空间 对象标签字号 标签字体 标签大小 字体大小';
  const labels=matches(space+'视图显示 '+labelTerms);
  const styleLabels=matches('全局样式 '+labelTerms);
  const projection=matches(space+'视图显示 视角 投影模式 透视 正交');
  const region=matches(space+'视图显示 显示区域 限定区域 无限制 区域半径 裁剪');
  const device=matches(space+'图形设备 当前设备 显卡偏好 gpu 自动 高性能 节能 '+adapter.toLowerCase());
  const precision=matches('数值精度 近似值 显示精度 有效数字 位数 计算精度 标准 严格要求高精度 数域超限时允许数值作图 f64 dd ode 求解器 自动 dopri5(4) dop853 taylor-ad');
  const palette=matches('常用颜色 色板 默认颜色 调色板 预设 配色 全局样式 霓虹 清新 复古 基础 自定义');
  const tools=matches('工具 工具库 自定义 个人 新建 安装 导入 导出 重载 分组 调用名 别名 显示名称 文字说明 手绘图标');
  const about=matches(`软件信息 关于 版本 regulus projective3d ${ABOUT_INFO.version} 作者 versin. 个人主页 ac7inia github 仓库 链接 问题反馈 软件许可 开源协议 polyform noncommercial 文件格式 rgl`);
  const available={style:styleLabels||palette||presets.length>0,space:cursor||centers||labels||projection||region||device,precision,tools,about};
  return {presets,palette,cursor,centers,labels,styleLabels,projection,region,device,about,tabs:tabs.filter(tab=>available[tab.id])};
}

export function resetPreset(styles:DefaultStyles,kind:Preset):DefaultStyles{
  const next={...styles},initial=newDrawingStyles()[kind];
  if(initial)next[kind]=initial;
  else delete next[kind];
  return next;
}

function PresetCard({kind,styles,disabled,onStyles}:Pick<Props,'styles'|'disabled'|'onStyles'>&{kind:Preset}){
  const value=styles[kind],layer=styleFields(kind).layer;
  const change=(patch:Partial<Appearance>,key?:symbol)=>onStyles({...styles,[kind]:{...value,...patch}},key);
  return <section className="preference-card" id={'preset-'+kind} tabIndex={-1} aria-labelledby={'preset-title-'+kind}>
    <header>
      <h3 id={'preset-title-'+kind}><ObjectGlyph kind={kind} color={value?.color??objectColors[kind]}/>{title(kind)}</h3>
      {layer&&<button className="preset-auto" disabled={disabled||!value?.color} onClick={()=>change({color:undefined})}>自动配色</button>}
      <button className="preset-reset" aria-label={'恢复'+title(kind)+'的默认样式'} disabled={disabled}
        onClick={()=>onStyles(resetPreset(styles,kind))}><Icon name="refresh" size={14}/>恢复默认</button>
    </header>
    <StyleControls kind={kind} value={value} automaticColor={layer&&!value?.color} disabled={disabled} onChange={change}/>
  </section>;
}

function PaletteCard(){
  const {colors,name,custom,choose}=usePalette(),[slot,setSlot]=useState(0);
  return <section className="preference-card preset-palette" aria-label="常用色板">
    <header><h3><Icon name="palette" size={17}/>常用色板</h3>
      <select aria-label="色板预设" value={name} onChange={e=>choose(e.currentTarget.value as PaletteName)}>
        {Object.keys(palettes).map(n=><option key={n}>{n}</option>)}
        {custom&&<option>自定义</option>}
      </select>
    </header>
    <div className="color-swatches" aria-label="编辑色板" role="group">
      {colors.map((color,i)=><button key={i} style={{backgroundColor:color}} aria-label={'编辑第 '+(i+1)+' 色'} title={color}
        aria-pressed={slot===i} onClick={()=>setSlot(i)}>{slot===i&&<Icon name="check" size={15}/>}</button>)}
    </div>
    <ColorField key={slot} label={'第 '+(slot+1)+' 色'} name="色板颜色" disabled={false} color={colors[slot]}
      apply={value=>choose('自定义',colors.map((c,i)=>slot===i?value:c))}/>
  </section>;
}

type PageProps=Omit<Props,'onClose'>&{tab:Tab;results:ReturnType<typeof preferenceResults>};
function GeometryLabelSize({view,onView}:Pick<Props,'view'|'onView'>){
  const size=view.labelFontSize??21;
  const change=(value:string)=>onView({...view,labelFontSize:Number(value)||undefined});
  return <div className="geometry-label-size">
    <label className="field-label">几何视图标签字号
      <select aria-label="全局对象标签字号" value={view.labelFontSize??''} onChange={e=>change(e.target.value)}>
        <option value="">默认</option>
        {Array.from({length:41},(_,i)=><option key={i} value={i+8}>{i+8} px</option>)}
      </select>
    </label>
    <input type="range" min={8} max={48} step={1} value={size} aria-label="调整标签大小"
      aria-valuetext={size+' px'} onChange={e=>change(e.target.value)}/>
    <output aria-label="标签预览" style={{fontSize:size}}><Formula>A_1</Formula></output>
  </div>;
}
function compatible(mode:NonNullable<ViewOptions['precisionMode']>,solver:ViewOptions['odeSolver']){
  return mode==='dd'?solver!=='dopri5':solver!=='taylor-ad';
}
export function PreferencePage({tab,results,cursorBadge,changeCursorBadge,shortCenterLabels,changeShortCenterLabels,styles,view,power,adapter,disabled,onStyles,onView,onPower,manageTools}:PageProps){
  if(tab==='about')return <AboutPage/>;
  if(tab==='tools')return manageTools?<ToolManagement {...manageTools}/>:null;
  if(tab==='style')return <>
    {results.styleLabels&&<section className="preference-card"><GeometryLabelSize view={view} onView={onView}/></section>}
    {results.palette&&<PaletteCard/>}
    {!!results.presets.length&&<p>默认样式保存在本机并随工程保存. 打开已有工程时保留文件内样式.</p>}
    {results.presets.map(kind=><PresetCard key={kind} kind={kind} styles={styles} disabled={disabled} onStyles={onStyles}/>)}
  </>;
  if(tab==='precision'){
    const digits=view.precision??8,mode=view.precisionMode??'f64';
    return <>
      <p>有效数字决定近似值的显示位数, 不改变计算结果.</p>
      <section className="preference-card" aria-label="数值计算">
        <div className="field-label">计算精度<div className="precision-choices" role="radiogroup" aria-label="计算精度">
          {(['f64','dd'] as const).map(precisionMode=><label key={precisionMode}>
            <input type="radio" name="precisionMode" value={precisionMode} checked={mode===precisionMode}
              onChange={()=>onView({...view,precisionMode,requireDD:precisionMode==='dd'&&view.requireDD,odeSolver:compatible(precisionMode,view.odeSolver)?view.odeSolver:'auto'})}/>
            {precisionMode==='dd'?'高精度 (dd)':'标准 (f64)'}
          </label>)}
        </div></div>
        {mode==='dd'&&<label className="field-label precision-toggle">严格要求高精度
          <input type="checkbox" name="requireDD" checked={!!view.requireDD}
            onChange={e=>onView({...view,requireDD:e.target.checked})}/>
        </label>}
        <label className="field-label precision-toggle">数域超限时允许数值作图
          <input type="checkbox" name="allowNumericFallback" checked={!view.requireDD&&!!view.allowNumericFallback} disabled={!!view.requireDD}
            onChange={e=>onView({...view,allowNumericFallback:e.target.checked})}/>
        </label>
        <div className="field-label">ODE 求解器<div className="precision-choices" role="radiogroup" aria-label="ODE 求解器">
          {(Object.keys(solvers) as (keyof typeof solvers)[]).map(odeSolver=><label key={odeSolver}>
            <input type="radio" name="odeSolver" value={odeSolver} checked={(view.odeSolver??'auto')===odeSolver}
              disabled={!compatible(mode,odeSolver)} onChange={()=>onView({...view,odeSolver})}/>
            {solvers[odeSolver]}
          </label>)}
        </div></div>
      </section>
      <section className="preference-card" aria-label="近似值">
        <label className="field-label">有效数字<select aria-label="数值精度" value={digits} onChange={e=>onView({...view,precision:Number(e.target.value)})}>
          {Array.from({length:14},(_,i)=><option key={i} value={i+2}>{i+2} 位有效数字</option>)}
        </select></label>
        <div className="field-label">显示示例<output aria-live="polite"><Formula>{'π ≈ '+Number(Math.PI.toPrecision(digits))}</Formula></output></div>
      </section>
    </>;
  }
  return <>
    {(results.cursor||results.centers||results.labels||results.projection||results.region)&&<section className="preference-card" aria-label="视图显示">
      <h3>视图显示</h3>
      {results.cursor&&<label className="field-label">光标显示可点选对象图标<input type="checkbox" checked={cursorBadge} onChange={e=>changeCursorBadge(e.target.checked)}/></label>}
      {results.centers&&<label className="field-label">四面体特征点短标签<input type="checkbox" name="shortCenterLabels" checked={shortCenterLabels} onChange={e=>changeShortCenterLabels(e.target.checked)}/></label>}
      {results.labels&&<GeometryLabelSize view={view} onView={onView}/>}
      {results.projection&&<label className="field-label">投影<select aria-label="投影模式" value={view.projection??'perspective'} onChange={e=>onView({...view,projection:e.target.value as ViewOptions['projection']})}>
        <option value="perspective">透视</option><option value="orthographic">正交</option>
      </select></label>}
      {results.region&&<>
        <label className="field-label">显示区域<select aria-label="三维显示区域" value={view.region??'bounded'} onChange={e=>onView({...view,region:e.target.value as ViewOptions['region']})}>
          <option value="bounded">限定区域</option><option value="unlimited">无限制</option>
        </select></label>
        <label className="field-label">区域半径<input disabled={view.region==='unlimited'} aria-label="区域半径" type="number" min="1" max="100"
          value={view.regionSize??10} onChange={e=>{const n=Number(e.target.value);if(n>=1&&n<=100)onView({...view,regionSize:n});}}/></label>
      </>}
    </section>}
    {results.device&&<section className="preference-card" aria-label="图形设备">
      <h3>图形设备</h3>
      <label className="field-label">显卡偏好<select aria-label="显卡偏好" value={power} disabled={disabled} onChange={e=>onPower(e.target.value as PowerPreference)}>
        <option value="auto">自动</option><option value="high-performance">高性能</option><option value="low-power">节能</option>
      </select></label>
      {adapter&&<div className="field-label">当前设备<span className="preference-device">{adapter}</span></div>}
    </section>}
  </>;
}

export function OptionsMenu(props:Props){
  const {onClose}=props;
  const [bookmark]=useState(loadBookmark);
  const [tab,setTab]=useState<Tab>(props.openTools?'tools':bookmark.tab),[search,setSearch]=useState('');
  const [compact,setCompact]=useState(false);
  const dialog=useRef<HTMLDialogElement>(null),input=useRef<HTMLInputElement>(null),panel=useRef<HTMLDivElement>(null);
  const results=preferenceResults(search,props.adapter);
  const choices=results.tabs,current=choices.find(t=>t.id===tab)??choices[0];
  useLayoutEffect(()=>{
    const node=dialog.current!,media=window.matchMedia(compactQuery);
    const resize=()=>setCompact(media.matches);
    resize();
    media.addEventListener('change',resize);
    node.showModal();
    if(!media.matches)input.current?.focus({preventScroll:true});
    return()=>{
      lastBookmark=bookmark;
      try{window.localStorage.setItem(bookmarkKey,JSON.stringify(bookmark));}catch{/* Keep in memory. */}
      node.close();media.removeEventListener('change',resize);
    };
  },[]);
  useLayoutEffect(()=>{
    if(!panel.current||!current)return;
    if(!search)bookmark.tab=current.id;
    panel.current.scrollTop=search?0:bookmark.scroll[current.id]??0;
  },[search,current?.id]);
  const clear=()=>{setSearch('');input.current?.focus();};
  return <dialog ref={dialog} className="options-dialog preferences" aria-modal="true" aria-label="选项"
    onCancel={onClose} onKeyDown={e=>e.stopPropagation()} onClick={event=>{
      if(event.target!==event.currentTarget)return;
      const r=event.currentTarget.getBoundingClientRect();
      if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)onClose();
    }}>
    <div className="options-heading">
      <strong><Icon name="options" size={16}/>选项</strong>
      <button className="icon-button" aria-label="关闭选项" onClick={onClose}><Icon name="close" size={16}/></button>
    </div>
    <div className="preference-sidebar">
      <div className="preference-search">
        <Icon name="search" size={16}/>
        <input ref={input} type="search" placeholder="搜索设置" aria-label="搜索设置" value={search}
          onChange={e=>setSearch(e.target.value)} onKeyDown={e=>{
            if(e.nativeEvent.isComposing)return;
            if(e.key==='Escape'&&search){e.preventDefault();clear();}
            if(e.key==='ArrowDown'&&current){e.preventDefault();dialog.current?.querySelector<HTMLButtonElement>('[role=tab][aria-selected=true]')?.focus();}
          }}/>
        {search&&<button aria-label="清空搜索" onClick={clear}><Icon name="close" size={15}/></button>}
      </div>
      {current&&<div className="preference-tabs" role="tablist" aria-label="选项" aria-orientation={compact?'horizontal':'vertical'} onKeyDown={event=>{
        const key=event.key;
        if(key==='Enter'){event.preventDefault();panel.current?.focus();return;}
        if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes(key))return;
        event.preventDefault();
        const step=key==='ArrowLeft'||key==='ArrowUp'?-1:1;
        const next=key==='Home'?0:key==='End'?choices.length-1:(choices.indexOf(current)+step+choices.length)%choices.length;
        setTab(choices[next].id);
        event.currentTarget.querySelectorAll<HTMLButtonElement>('[role=tab]')[next].focus();
      }}>
        {choices.map(item=><button key={item.id} role="tab" aria-selected={current===item} tabIndex={current===item?0:-1}
          id={'preferences-'+item.id} aria-controls="preferences-panel" onClick={()=>setTab(item.id)}>
          <Icon name={item.icon} size={17}/>{item.name}
        </button>)}
      </div>}
      {current?.id==='style'&&results.presets.length>1&&<nav aria-label="定位样式卡片" className="preset-links">
        <h3>对象类型</h3>
        {results.presets.map(kind=><button key={kind} onClick={()=>{
          const card=panel.current?.querySelector<HTMLElement>('#preset-'+kind);
          card?.focus({preventScroll:true});
          card?.scrollIntoView({block:'start'});
        }}><ObjectGlyph kind={kind} color={props.styles[kind]?.color??objectColors[kind]}/>{title(kind)}</button>)}
      </nav>}
    </div>
    {current?<div className="preference-page" ref={panel} id="preferences-panel" tabIndex={0} role="tabpanel" aria-labelledby={'preferences-'+current.id}
      onScroll={e=>{if(!search)bookmark.scroll[current.id]=e.currentTarget.scrollTop;}}>
      <h2>{current.name}</h2>
      <PreferencePage {...props} tab={current.id} results={results}/>
    </div>:<div className="preference-empty"><p role="status">没有找到匹配的设置.</p><button className="subtle" onClick={clear}>显示所有设置</button></div>}
  </dialog>;
}
