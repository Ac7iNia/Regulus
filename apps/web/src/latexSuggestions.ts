import type {MathfieldElement} from 'mathlive';

// MathLive recreates the LaTeX menu on each arrow key and delays showing
// the replacement. Keep the library's selection logic, but carry over the
// already measured placement before the next paint.
export function cycleSuggestion(mf:MathfieldElement,e:KeyboardEvent){
  if(e.defaultPrevented||e.isComposing||e.ctrlKey||e.altKey||e.metaKey||e.shiftKey||
    (e.key!=='ArrowDown'&&e.key!=='ArrowUp')||mf.mode!=='latex')return;
  const id='mathlive-suggestion-popover';
  const previous=mf.ownerDocument.getElementById(id);
  if(!previous?.classList.contains('is-visible'))return;
  const offset=previous.querySelector('ul')?.scrollTop??0;
  e.preventDefault();e.stopPropagation();
  mf.executeCommand(e.key==='ArrowDown'?'nextSuggestion':'previousSuggestion');
  const panel=mf.ownerDocument.getElementById(id);
  if(!panel||panel===previous||panel.classList.contains('is-visible'))return;
  panel.style.left=previous.style.left;panel.style.top=previous.style.top;
  for(const name of ['top-tip','bottom-tip','ML__popover--reverse-direction']){
    panel.classList.toggle(name,previous.classList.contains(name));
  }
  panel.classList.add('is-visible');
  const list=panel.querySelector('ul');
  if(list)list.scrollTop=offset;
  panel.querySelector('.ML__popover__current')?.scrollIntoView({block:'nearest',inline:'nearest'});
}
