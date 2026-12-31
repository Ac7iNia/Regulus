import {Icon} from './Icon';

export function ViewLabelToggle({visible,disabled,toggle}:{visible:boolean;disabled?:boolean;toggle():void}){
  return <button className="icon-button" disabled={disabled} title={(visible?'隐藏':'显示')+'对象标签'}
    aria-label="切换对象标签" aria-pressed={visible} onClick={toggle}><Icon name="tag" size={16}/></button>;
}
