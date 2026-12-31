import {lazy,useLayoutEffect,useRef,useState} from 'react';
import {Icon} from './Icon';

export const ReferenceDialog=lazy(()=>import('./ReferenceDialog').then(m=>({default:m.ReferenceDialog})));

const groups=[
  ['文件与编辑','打开工程|Ctrl+O','保存工程|Ctrl+S','撤销|Ctrl+Z','重做|Ctrl+Y / Ctrl+Shift+Z','全选|Ctrl+A','剪切|Ctrl+X','复制|Ctrl+C','粘贴|Ctrl+V','重命名|双击对象名或 F2','删除|Delete'],
  ['选择与作图','上次工具|空格','多选|Ctrl + 单击','精细拖动 (1/10)|按住 Shift','收放同级分组|Shift + 单击','临时忽略捕捉|按住 Alt','重选上一步|Backspace','取消作图|Esc'],
  ['对象栏','切换所选对象显隐|Tab','移动到相邻操作|← / →'],
  ['视图','3D 旋转|左键拖动','3D 平移|右键或中键拖动','平面平移|左键拖动','平面旋转|开启旋转后左键拖动','缩放|滚轮','聚焦所选对象|F','上一视图|Alt + PageUp','下一视图|Alt + PageDown'],
  ['窗口停靠','停靠到窗口|拖到窗口边缘','停靠到工作区|Shift + 拖到外缘','临时忽略停靠|按住 Ctrl 或 Alt','停回预留位置|Ctrl + 双击标题栏','取消拖动|Esc'],
  ['命令','命令输入|/','历史或候选|↑ / ↓','插入候选|Tab','执行命令|Enter','运行选区或当前行|Ctrl+Enter','运行全部|Ctrl+Shift+Enter','应用页面文本|Ctrl+Enter']
];
export function HelpMenu({open,anchorLeft}:{open:()=>void;anchorLeft:number}){
  const [shown,show]=useState(false),button=useRef<HTMLButtonElement>(null),panel=useRef<HTMLElement>(null);
  useLayoutEffect(()=>{
    if(!shown)return;
    const b=button.current!,box=panel.current!;
    const place=()=>{
      const r=b.parentElement!.getBoundingClientRect();
      const space=Math.max(r.left,innerWidth-r.right)-4;
      const wide=innerWidth>=480;
      const beside=space>=(wide?472:302);
      const width=Math.min(beside?space:innerWidth-8,wide?566:302);
      const left=beside?(r.right+width<=innerWidth-4?r.right-1:r.left-width+1):r.left;
      const top=beside?r.top:r.bottom-1;
      box.toggleAttribute('data-wide',wide);
      box.toggleAttribute('data-stacked',!beside);
      box.style.width=width+'px';
      box.style.left=Math.max(4,Math.min(left,innerWidth-width-4))+'px';
      box.style.top=top+'px';
      box.style.maxHeight=Math.max(0,innerHeight-top-4)+'px';
    };
    place();window.addEventListener('resize',place);
    return()=>window.removeEventListener('resize',place);
  },[shown,anchorLeft]);
  return <>
    <button className="menu-item" ref={button} aria-expanded={shown} aria-controls="help-keys"
      onPointerEnter={e=>{if(e.pointerType==='mouse')show(true);}}
      onClick={()=>{show(true);requestAnimationFrame(()=>panel.current?.focus());}}>
      <Icon name="keyboard"/>快捷键<Icon name="right"/>
    </button>
    <section className="popup shortcut-panel" hidden={!shown} id="help-keys" onBlur={()=>show(false)} ref={panel} tabIndex={0} aria-label="键盘与鼠标">
      {[groups.slice(0,2),groups.slice(2)].map(column=><div key={column[0][0]}>
        {column.map(([title,...items])=><section key={title}><strong>{title}</strong>
          {items.map(line=>{const [label,key]=line.split('|');return <div key={label}>{label}<kbd>{key}</kbd></div>;})}
        </section>)}
      </div>)}
    </section>
    <button className="menu-item" aria-haspopup="dialog" onPointerEnter={()=>{if(!panel.current?.hasAttribute('data-stacked'))show(false);}} onFocus={()=>show(false)} onClick={open}>
      <Icon name="book"/>参考文档
    </button>
  </>;
}
