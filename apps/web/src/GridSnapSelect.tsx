import type {GridSnap} from '@projective3d/render';
import {Icon,type IconName} from './Icon';
import {hoverSelect,wheelSelect} from './wheelSelect';
import './gridSnap.css';

const names={none:'不吸附',minor:'小网格',major:'大网格'};
const icons:Record<GridSnap,IconName>={none:'gridSnapNone',minor:'gridSnapMinor',major:'gridSnapMajor'};
export function GridSnapSelect({mode,change,scrollable=false}:{scrollable?:boolean;mode:GridSnap;change(mode:GridSnap):void}){
  return <label className={'grid-snap '+mode} title={'网格吸附 | '+names[mode]+' (按住 Alt 暂停吸附)'}>
    <Icon name={icons[mode]} size={16}/>
    <select ref={scrollable?wheelSelect:hoverSelect} aria-label="网格吸附" value={mode} onChange={e=>change(e.target.value as GridSnap)}>
      {(['none','minor','major'] as const).map(k=><option key={k} value={k}>{names[k]}</option>)}
    </select>
  </label>;
}
