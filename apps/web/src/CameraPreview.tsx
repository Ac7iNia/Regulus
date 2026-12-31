import type {CameraEnvironment,CameraPreview} from '@projective3d/contracts';
import {Icon,type IconName} from './Icon';
import {hoverSelect,wheelSelect} from './wheelSelect';
import './cameraPreview.css';

const names={geometry:'几何作图',material:'材质预览',art:'艺术预览'} as const;
const icons:Record<CameraPreview,IconName>={geometry:'previewGeometry',material:'previewMaterial',art:'previewArt'};

export function CameraPreviewSelect({environment,disabled,onChange,compact=false}:{
  environment?:CameraEnvironment;disabled:boolean;onChange(value:CameraEnvironment):void;compact?:boolean;
}){
  const mode=environment?.preview??'material';
  const select=<select ref={compact?hoverSelect:wheelSelect} aria-label={compact?'显示模式':'摄像机显示模式'} value={mode} disabled={disabled}
    onChange={e=>onChange({...environment,preview:e.target.value as CameraPreview})}>
    {Object.entries(names).map(([id,name])=><option key={id} value={id}>{name}</option>)}
  </select>;
  if(!compact)return <label className="field-label">显示模式{select}</label>;
  return <label className="camera-preview" data-mode={mode} title={'当前显示模式为'+names[mode]}>
    <Icon name={icons[mode]} size={16}/><span aria-hidden="true">{names[mode]}</span>{select}
  </label>;
}
