import type {PageText} from '@projective3d/document';

type Part={kind:'text';note:PageText}|{kind:'code';source:string};

// PageText handles paragraphs, inline styles and TeX. Keep fenced examples
// literal, including template syntax and formula delimiters inside them.
export function algebraMarkdownParts(source:string):Part[]{
  const parts:Part[]=[];
  let lines:string[]=[],fence='';
  function flush(){
    const body=lines.join('\n');
    if(fence)parts.push({kind:'code',source:body});
    else if(body.trim())parts.push({kind:'text',note:{
      id:'markdown-'+parts.length,markdown:body,x:0,y:0,width:1,
      family:'sans',size:15,lineHeight:1.65,color:'#20252a',align:'left',bold:false,italic:false
    }});
    lines=[];
  }
  for(const line of source.split(/\r\n?|\n/)){
    const marker=/^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if(marker&&!fence){
      flush();
      fence=marker[1];
    }else if(marker&&marker[1].startsWith(fence)&&!marker[2].trim()){
      flush();
      fence='';
    }else lines.push(line);
  }
  flush();
  return parts;
}
