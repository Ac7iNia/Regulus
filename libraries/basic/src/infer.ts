import {featureKey,frameAliases} from '@projective3d/library';
import type {ConstructionDefinition} from '@projective3d/contracts';
import {splitArguments} from './formula.ts';
import {complexFunction,isFunction,requiresRealPlot} from './expressions.ts';

type Intent={id:string; values:string[]; name?:string; frame?:boolean; tick?:number};
const word=/^[\p{L}_][\p{L}\p{N}_]*'*$/u;
const range=['-4','4'];

// Separate top-level operators without interpreting punctuation inside calls.
function operators(s:string,chars:string){
  let depth=0,quote=false;
  const at:number[]=[];
  for(let i=0;i<s.length;i++){
    const ch=s[i];
    if(ch==='"'&&s[i-1]!=='\\')quote=!quote;
    if(quote)continue;
    if(ch==='(')depth++;
    else if(ch===')')depth--;
    else if(!depth&&chars.includes(ch))at.push(i);
    if(depth<0)throw new Error('括号不匹配');
  }
  if(depth||quote)throw new Error('括号或引号未闭合');
  return at;
}

// Only vector addition, subtraction and multiplication/division by scalars.
// Produce ordinary coordinate expressions so the existing evaluator owns domains.
function vector(source:string,depth=0):string[]|undefined{
  if(depth>32)throw new Error('向量表达式过深');
  const s=source.trim();
  if(!s.includes(','))return;
  for(const signs of ['+-','*/']){
    const at=operators(s,signs).filter(i=>i>0&&!/[+\-*/^]$/.test(s.slice(0,i).trimEnd())).at(-1);
    if(at===undefined)continue;
    const left=s.slice(0,at),right=s.slice(at+1),a=vector(left,depth+1),b=vector(right,depth+1),op=s[at];
    if(!a&&!b)return;
    if(signs==='+-'?(!a||!b||a.length!==b.length):(a&&b||b&&op==='/'))throw new Error('需要同维向量相加减, 或向量与标量相乘除');
    return (a??b!).map((_,i)=>'('+(a?.[i]??left)+')'+op+'('+(b?.[i]??right)+')');
  }
  if(s.startsWith('-'))return vector(s.slice(1),depth+1)?.map(c=>'-('+c+')');
  if(!s.startsWith('(')||!s.endsWith(')'))return;
  const args=splitArguments(s.slice(1,-1));
  if(args.length===1)return vector(args[0],depth+1);
  if(args.some(v=>!v))throw new Error('坐标分量不能为空');
  return args;
}

// Token boundaries protect function names, scalar names and x(A), y(A), z(A).
function locals(s:string,alphabet:string,names:ReadonlySet<string>,substitute:Record<string,string>={}){
  const used=new Set<string>();
  const tokens=s.match(/(?:\d+(?:\.\d*)?|\.\d+)|[\p{L}_][\p{L}\p{N}_]*'*|\S/gu)??[];
  const result:string[]=[];
  let end=false,coordinate=false;
  for(const [i,token] of tokens.entries()){
    const coord=/^[xyz]$/i.test(token);
    const call=tokens[i+1]==='('&&(isFunction(token)||complexFunction(token))&&(!coord||tokens[i+3]===')'&&names.has(tokens[i+2]));
    if(tokens[i+1]==='('&&!call&&word.test(token)&&token.length>1&&!names.has(token)&&token!=='pi'&&!featureKey(token))
      throw new Error('未知函数 '+token);
    const variable=!call&&!coordinate&&[...token].every(c=>alphabet.includes(c))&&(token.length===1||!names.has(token));
    const parts=variable?[...token]:[token];
    for(const part of parts){
      const atom=word.test(part)||/^[.\d]/.test(part);
      if(end&&(atom||part==='('))result.push('*');
      if(variable)used.add(part);
      result.push(variable?substitute[part]??part:part);
      end=part===')'||atom&&!call;
    }
    coordinate=token==='('&&/^[xyz]$/i.test(tokens[i-1])&&tokens[i+2]===')'&&names.has(tokens[i+1]);
  }
  return {used,value:result.join('')};
}

export function inferInput(source:string,definitions:readonly ConstructionDefinition[],frameId:string|undefined,reserved:ReadonlySet<string>):Intent|undefined{
  const equals=operators(source,'=');
  const aliases=frameAliases(definitions,definitions.find(d=>d.id===frameId));
  const names=new Set([...definitions.map(d=>d.name),...aliases.keys()]);
  const left=equals.length?source.slice(0,equals[0]).trim():'';
  const right=equals.length?source.slice(equals[0]+1).trim():source;
  const graph=/^([\p{L}_][\p{L}\p{N}_]*)\s*\(\s*x\s*,\s*y\s*\)$/u.exec(left);
  // x=..., y=..., z=... denote equations. Keep explicit construction calls
  // (including w=InfinityPlane()) and ordinary scalar assignments unambiguous.
  const tool=/^([A-Za-z_]\w*(?:(?:-\w+)*\.\w+)?)\s*\(/.exec(right)?.[1];
  if(tool&&!graph&&(!isFunction(tool)||/^distance$/i.test(tool))){
    // A coordinate letter may still name the output of a registered tool.
    if(!/^[xyz]$/.test(left)||reserved.has(tool.toLowerCase())||tool.includes('.'))return;
  }
  const coordLeft=/^[xyz]$/.test(left)||/^[wW]$/.test(left)&&/^[+\-\d.]/.test(right)||/^[xyzwXYZW]+$/.test(left)&&
    (left.length>1||/[xyzwXYZW]/.test(right))&&!names.has(left)&&!right.includes(',');
  const name=graph?.[1]??(word.test(left)&&!coordLeft?left:undefined);
  const body=name?right:source;
  // Keep top-level equation rows separate. Commas inside arguments, tuples
  // and explicit constructors belong to their own grammars.
  if(equals.length>=2&&body.includes(',')){
    const rows=splitArguments(body);
    if(rows.length>1){
      if(rows.length>3||rows.some(s=>operators(s,'=').length!==1||s.split('=').some(part=>!part.trim())))
        throw new Error('请分别输入完整的曲线方程');
      const equations=rows.map(row=>locals(row,'xyzwXYZW',names));
      if(equations.some(e=>!e.used.size))throw new Error('曲线方程需要坐标变量');
      return {name,id:(frameId?'Bary':'')+(rows.length===3?'ImplicitTwistedCubic':'ImplicitCurve'),
        frame:!!frameId,values:equations.map(e=>e.value)};
    }
  }
  if(!body||equals.length>1&&!name)throw new Error('请输入一个完整的表达式或方程');
  if(/^(?:[A-Za-z_]\w*\.)?[A-Za-z_]\w*\s*\(/.test(body)&&tool&&!isFunction(tool))return;
  if((body.startsWith('(')||body.includes(',')&&body.includes('('))&&!body.includes('=')){
    const tuple=vector(body);
    if(tuple){
      if(tuple.length!==3&&tuple.length!==4)throw new Error('需要三个坐标或四个齐次分量');
      const symbols=new Set(tuple.flatMap(s=>[...locals(s,'tuv',names).used]).filter(k=>!names.has(k)));
      if(!symbols.size)return;
      if(symbols.has('t')&&symbols.size>1)throw new Error('请使用 t 表示曲线参数, 或用 u,v 表示曲面参数');
      const surface=symbols.size===2;
      const values=tuple.map(s=>locals(s,[...symbols].join(''),names,surface?{}:{u:'t',v:'t'}).value);
      const frame=!!frameId;
      if(frame&&values.length===3)values.push('1-'+values.map(v=>'('+v+')').join('-'));
      const prefix=frame?'Bary':values.length===4?'Homogeneous':'';
      return {id:prefix+(surface?'Surface':'Curve'),name,frame,values:[...values,...range,...(surface?range:[])]};
    }
  }
  if(body.includes('=')){
    const sides=body.split('=');
    if(sides.length!==2||sides.some(x=>!x.trim()))throw new Error('方程需要一个等号和完整的两边');
    const {used,value}=locals(body,'xyzwXYZW',names);
    if(!used.size)return;
    const projective=used.has('w')||used.has('W')||[...used].some(c=>'XYZ'.includes(c));
    // Existing real plots stay in world space. Functions of coefficients
    // alone, e.g. cos(theta_AB), don't change the polynomial's frame.
    const frame=!!frameId&&(projective||!requiresRealPlot(value));
    if(!frame&&!projective&&sides[0].trim()==='z'&&!usedIn(sides[1],'z')&&/(?:sin|cos|tan|log|ln|sqrt|abs|exp)\s*\(|\b(pi|e)\b/.test(sides[1])){
      return plot(sides[1],name);
    }
    return {name,id:frame?'BaryImplicitSurface':'ImplicitSurface',frame,values:[value]};
  }
  function usedIn(s:string,chars:string){return locals(s,chars,names).used.size>0;}
  function plot(s:string,output?:string):Intent{
    if(/\b[uv]\b/.test(s))throw new Error('图像中的 u,v 与参数重名, 请给变量改名或显式使用 Surface');
    const {value}=locals(s,'xy',names,{x:'u',y:'v'});
    return {name:output,id:'Surface',values:['u','v',value,...range,...range]};
  }
  // An explicitly declared x or y binds in a scalar expression. Equations
  // and f(x,y)=... still introduce their own local coordinates.
  const axes=locals(body,'xy',names).used;
  const freeAxis=[...axes].some(axis=>!definitions.some(d=>d.name===axis&&d.tool.name==='Symbol'));
  if(graph||freeAxis&&!usedIn(body,'zw')){
    if(/\.(?!\d)/.test(body))throw new Error('函数图像中含有无效的名称或小数');
    return plot(body,name);
  }
  if(featureKey(body)&&!definitions.some(d=>d.name===body))return;
  if(!name&&word.test(body)&&!names.has(body)&&!['pi','e'].includes(body)){
    if(reserved.has(body.toLowerCase())||isFunction(body)||['z','w'].includes(body))throw new Error('请输入完整的命令或方程');
    return {id:'Slider',name:body,values:['-5','5','1/10'],tick:60};
  }
}
