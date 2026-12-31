import {memo} from 'react';
import {TextImage} from './PageText';
import {algebraMarkdownParts} from './algebraMarkdownParts';
import './algebraMarkdown.css';

export const AlgebraMarkdown=memo(function AlgebraMarkdown({source}:{source:string}){
  return <div className="algebra-markdown">
    {algebraMarkdownParts(source).map((part,index)=>part.kind==='code'
      ?<pre key={index}><code>{part.source}</code></pre>
      :<TextImage key={index} note={part.note}/>)}
  </div>;
});
