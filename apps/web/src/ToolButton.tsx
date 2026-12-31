import {MathText} from './Formula';
import {useEffect,useId,useLayoutEffect,useRef,useState} from 'react';
import type {ButtonHTMLAttributes} from 'react';
import {createPortal} from 'react-dom';
import {placeToolPopup} from './toolPopup';

type Props=ButtonHTMLAttributes<HTMLButtonElement>&{heading:string;description:string;signature?:string;hideTip?:boolean};
export function ToolButton({heading,description,signature,hideTip,...props}:Props){
  const id=useId(),tip=useRef<HTMLDivElement>(null);
  const [anchor,setAnchor]=useState<HTMLButtonElement|null>(null);
  const [visible,setVisible]=useState(false);
  function close(){setVisible(false);setAnchor(null);}
  useEffect(()=>{
    if(!anchor||hideTip)return;
    const timer=setTimeout(()=>setVisible(true),420);
    window.addEventListener('scroll',close,true);
    window.addEventListener('resize',close);
    return()=>{
      clearTimeout(timer);
      window.removeEventListener('scroll',close,true);
      window.removeEventListener('resize',close);
    };
  },[anchor,hideTip]);
  useLayoutEffect(()=>{
    if(visible&&anchor&&tip.current)placeToolPopup(anchor,tip.current,'tip');
  },[visible,anchor,hideTip,heading,description,signature]);
  const show=visible&&!hideTip&&!!anchor;
  return <><button {...props} aria-describedby={show?id:undefined}
    onMouseEnter={e=>setAnchor(e.currentTarget)} onMouseLeave={close}
    onFocus={e=>{if(e.currentTarget.matches(':focus-visible'))setAnchor(e.currentTarget);}}
    onBlur={close} onClick={e=>{close();props.onClick?.(e);}}/>
    {show&&createPortal(<div ref={tip} className="tool-tooltip" role="tooltip" id={id}>
      <strong><MathText>{heading}</MathText></strong>{description&&<p><MathText>{description}</MathText></p>}{signature&&<code>{signature}</code>}
    </div>,document.body)}
  </>;
}
