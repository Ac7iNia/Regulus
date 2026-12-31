import {useLayoutEffect,useState} from 'react';
import {appearanceKey,defaultAppearance,readAppearance,type Appearance} from './appearance';
import type {WorkspaceScene} from './workspaceScene';

// Browser preferences never enter the construction, undo history or saved camera.
export function useAppearance(scene:WorkspaceScene){
  const centerKey='projective3d.shortCenterLabels.v1';
  const [shortCenterLabels,setShortCenterLabels]=useState(()=>{
    try{return localStorage.getItem(centerKey)==='true';}catch{return false;}
  });
  function changeShortCenterLabels(enabled:boolean){
    setShortCenterLabels(enabled);
    try{localStorage.setItem(centerKey,String(enabled));}catch{/* private session */}
  }
  const badgeKey='projective3d.cursorObjectBadge.v1';
  const [cursorBadge,setCursorBadge]=useState(()=>{
    try{return localStorage.getItem(badgeKey)!=='false';}catch{return true;}
  });
  function changeCursorBadge(enabled:boolean){
    setCursorBadge(enabled);
    try{localStorage.setItem(badgeKey,String(enabled));}catch{/* private session */}
  }
  const [tones,setTones]=useState(()=>{
    try{return readAppearance(localStorage.getItem(appearanceKey));}
    catch{return defaultAppearance;}
  });
  useLayoutEffect(()=>{
    document.documentElement.dataset.shell=tones.shell;
    document.documentElement.dataset.canvas=tones.canvas;
    scene.setDarkCanvas(tones.canvas==='dark');
    try{localStorage.setItem(appearanceKey,JSON.stringify(tones));}catch{/* private session */}
  },[scene,tones]);
  function toggle(key:keyof Appearance){
    setTones(last=>({...last,[key]:last[key]==='dark'?'light':'dark'}));
  }
  return {tones,toggle,cursorBadge,changeCursorBadge,shortCenterLabels,changeShortCenterLabels};
}
