import type {CommandLine} from './commandEditing.ts';
import {condition,exact,maxDepth,numberText} from './programLanguageControl.ts';

export type ExpandedLine=CommandLine&{
  temporary?:boolean;
  style?:{visible?:boolean;color?:string;opacity?:number};
  group?:string;
};
type Options=Pick<ExpandedLine,'group'|'style'>;
type Statement={line:CommandLine;text:string;body:Statement[]};
type Scope=Map<string,string|string[]>;
type Routine={args:string[];body:Statement[]};

const name=/^[\p{L}_][\p{L}\p{N}_]*'*$/u;
const reference=/^[\p{L}_][\p{L}\p{N}_]*'*(?:\.[\p{L}_][\p{L}\p{N}_]*'*)*$/u;
const arithmetic=/^[\d.\s+*/%()-]+$/;
const maxItems=512;
const close:Record<string,string>={'(':')','[':']','{':'}'};

// Skip complete groups and escaped strings when looking for statement syntax.
// An apostrophe in G' is part of a name, as in the command editor.
function endOf(text:string,start:number){
  const stack:string[]=[];
  for(let i=start;i<text.length;i++){
    const c=text[i];
    if(c==='"'){
      while(++i<text.length&&text[i]!=='"')if(text[i]==='\\')i++;
      if(i>=text.length)throw new Error('引号未闭合');
    }else if(close[c]){
      if(stack.push(close[c])>maxDepth)throw new Error('脚本表达式嵌套过深');
    }else if(')]}'.includes(c)&&stack.pop()!==c)throw new Error('括号不匹配');
    if(!stack.length)return i+1;
  }
  throw new Error('括号未闭合');
}
function split(text:string,separator=','){
  const parts:string[]=[];
  let start=0;
  for(let i=0;i<text.length;){
    if('"([{)]}'.includes(text[i]))i=endOf(text,i);
    else if(text.startsWith(separator,i)){
      parts.push(text.slice(start,i).trim());
      i+=separator.length;
      start=i;
      if(separator==='#')return parts;
    }else i++;
  }
  if(text.trim())parts.push(text.slice(start).trim());
  return parts;
}
function names(text:string){
  const keys=split(text.startsWith('(')&&text.endsWith(')')?text.slice(1,-1):text);
  if(keys.some(k=>!name.test(k))||new Set(keys).size!==keys.length)throw new Error('变量名无效或重复');
  return keys;
}
function unpack(targets:string[],value:string,scope:Scope){
  const values=targets.length===1?[value]:split(/^[[(]/.test(value)?value.slice(1,-1):value);
  if(values.length!==targets.length||values.some(v=>!v))throw new Error('解包的变量与值数量不符');
  targets.forEach((key,i)=>scope.set(key,values[i]));
}
function literal(text:string):string{
  if(!/^"(?:[^"\\]|\\.)*"$/.test(text))throw new Error('请使用双引号字符串');
  return JSON.parse(text);
}

// Expand only the scripting constructs. The Worker still resolves every
// emitted command against its staging document, including members, personal
// tools and frame aliases. No geometry or document objects are evaluated here.
export function expandProgram(lines:readonly CommandLine[],existing:readonly string[]):ExpandedLine[]{
  const output:ExpandedLine[]=[],globals:Scope=new Map();
  const routines=new Map<string,Routine>(),reserved=new Set(existing),declared=new Set(existing);
  const constants=new Map<string,string>(),promotions=new Map<string,string>();
  let current=lines[0],serial=0,steps=0,size=0,work=0;
  function step(){
    if(++steps>20000)throw new Error('脚本超过 20000 步');
  }
  function check(depth:number){
    step();
    if(depth>maxDepth)throw new Error('脚本嵌套或调用超过 32 层');
  }
  function fresh(prefix='RegulusTmp'){
    let key:string;
    do{step();key=prefix+ ++serial;}while(reserved.has(key));
    reserved.add(key);
    return key;
  }
  function emit(text:string,options:Options={},temporary=false){
    if(output.length>=maxItems)throw new Error('脚本最多展开 512 条命令');
    if(text.length>8192||(size+=text.length)>262144)throw new Error('脚本展开文本过长');
    output.push({...current,text,...options,...temporary&&{temporary}});
  }
  function argument(value:string){
    if(reference.test(value)||arithmetic.test(value))return value;
    const tmp=fresh();
    emit(tmp+'='+value,{},true);
    return tmp;
  }
  // A late explicit output can name an existing helper. Rename its references
  // together at the end, keeping a single construction and the same DAG.
  function promote(value:string,settings:Options,key?:string){
    const prior=output.findLast(row=>row.temporary&&row.text.startsWith(value+'='));
    if(!prior)return false;
    delete prior.temporary;
    Object.assign(prior,settings);
    promotions.set(value,key??fresh('Result'));
    return true;
  }
  function integer(text:string){
    const [n,d]=exact(text,step);
    if(d!==1n)throw new Error('下标和 range 需要整数');
    return n;
  }
  function indexOf(text:string){
    const n=integer(text);
    if(n<1n||n>999999n)throw new Error('下标从 1 起, 最多 6 位');
    return Number(n);
  }
  function predicate(text:string){
    while(text.startsWith('(')&&endOf(text,0)===text.length)text=text.slice(1,-1).trim();
    return condition(text,step);
  }
  function expression(text:string,scope:Scope,depth:number,control=false):string{
    check(depth);
    if((work+=text.length)>2097152)throw new Error('脚本表达式展开总量过大');
    const words=/"(?:[^"\\]|\\.)*"|[\p{L}_][\p{L}\p{N}_]*'*/gu;
    let result='',at=0;
    for(let match=words.exec(text);match;match=words.exec(text)){
      const key=match[0],start=match.index,member=text[start-1]==='.';
      if(key.startsWith('"'))continue;
      const variable=member?undefined:scope.get(key);
      let value:string|undefined;
      if(text[words.lastIndex]==='['){
        const open=words.lastIndex,end=endOf(text,open);
        const index=indexOf(expression(text.slice(open+1,end-1),scope,depth+1,true));
        if(Array.isArray(variable)){
          value=variable[index-1];
          if(value===undefined)throw new Error(key+' 下标越界');
        }else{
          const indexed=key+index,alias=member?undefined:scope.get(indexed);
          value=typeof alias==='string'?alias:indexed;
        }
        words.lastIndex=end;
      }else if(!member&&routines.has(key)&&text[words.lastIndex]==='('){
        const open=words.lastIndex,end=endOf(text,open);
        const call=invoke(key,text.slice(open+1,end-1),scope,depth+1);
        if(!call)throw new Error(key+' 没有返回值');
        value=!control&&(start>0||end<text.length)?argument(call):call;
        words.lastIndex=end;
      }else if(!member&&text[words.lastIndex]!=='('){
        if(Array.isArray(variable))throw new Error('请按下标或循环读取列表 '+key);
        value=control?constants.get(variable??key)??variable:variable;
      }
      if(value===undefined)continue;
      step();
      if((start>0||words.lastIndex<text.length)&&arithmetic.test(value)&&!/^\d+(?:\.\d+)?$/.test(value))value='('+value+')';
      result+=text.slice(at,start)+value;
      if(result.length>8192)throw new Error('脚本表达式过长');
      at=words.lastIndex;
    }
    result+=text.slice(at);
    if(result.length>8192||(work+=result.length)>2097152)throw new Error('脚本表达式过长');
    // A single iterated tetrahedral edge projects its midpoint directly.
    return result.replace(/^Midpoint\(\s*([\p{L}_][\p{L}\p{N}_]*'*\.(?:a[1-4]{2}|e[1-6]))\s*\)$/u,'$1.mid');
  }
  function sequence(source:string,scope:Scope,depth:number):string[]{
    check(depth);
    const stored=scope.get(source);
    if(Array.isArray(stored))return stored;
    const range=/^range\s*\((.*)\)$/.exec(source);
    if(range){
      const args=split(range[1]).map(s=>integer(expression(s,scope,depth,true)));
      if(args.length<1||args.length>3)throw new Error('range 需要 1 到 3 个整数');
      const [start,end,by=1n]=args.length===1?[0n,args[0]]:args;
      if(!by)throw new Error('range 步长不能为 0');
      const result:string[]=[];
      for(let i=start;by>0n?i<end:i>end;i+=by){
        step();
        if(result.length>=maxItems)throw new Error('range 最多展开 512 项');
        result.push(String(i));
      }
      return result;
    }
    if(source.startsWith('[')&&source.endsWith(']')){
      const [body,loop,...extra]=split(source.slice(1,-1),' for ');
      if(extra.length)throw new Error('每个列表推导只支持一次循环');
      if(loop===undefined){
        const rows=split(body??'');
        if(rows.length>maxItems||rows.some(x=>!x))throw new Error('列表项不能为空或超过 512 项');
        return rows.map(s=>expression(s,scope,depth));
      }
      const [clause,test,...rest]=split(loop,' if ');
      if(rest.length||!clause||!body)throw new Error('列表推导格式有误');
      const result:string[]=[];
      iterate(clause,new Map(scope),depth+1,local=>{
        if(test===undefined||predicate(expression(test,local,depth,true)))result.push(expression(body,local,depth));
      });
      return result;
    }
    const family=/^([\p{L}_][\p{L}\p{N}_]*'*)\.(edges|faces|A\*|f\*|a\*)((?:\.[\p{L}_][\p{L}\p{N}_]*'*)*)$/u.exec(source);
    if(family){
      const host=expression(family[1],scope,depth);
      const keys=['edges','a*'].includes(family[2])?['a12','a13','a14','a23','a24','a34']:
        [1,2,3,4].map(i=>(family[2]==='A*'?'A':'f')+i);
      return keys.map(k=>host+'.'+k+family[3]);
    }
    throw new Error('需要有限 range, 列表或四面体成员序列');
  }
  function iterate(clause:string,scope:Scope,depth:number,visit:(local:Scope)=>boolean|void){
    const [target,source,...extra]=split(clause,' in ');
    if(!target||!source||extra.length)throw new Error('请使用 for 变量 in 序列');
    const keys=names(target);
    if(!keys.length)throw new Error('循环缺少变量');
    // A loop updates its enclosing locals, but the iteration names must not
    // leak into the following geometry (in particular the imaginary unit i).
    const prior=keys.map(key=>scope.get(key));
    try{
      for(const item of sequence(source,scope,depth)){
        step();
        unpack(keys,item,scope);
        if(visit(scope))break;
      }
    }finally{
      keys.forEach((key,i)=>{const old=prior[i];if(old===undefined)scope.delete(key);else scope.set(key,old);});
    }
  }
  function invoke(key:string,args:string,scope:Scope,depth:number){
    check(depth);
    const routine=routines.get(key)!,values=split(args),local=new Map(globals),caller=current;
    if(values.length!==routine.args.length||values.some(v=>!v))throw new Error(key+' 参数数量不符');
    routine.args.forEach((arg,i)=>local.set(arg,argument(expression(values[i],scope,depth))));
    const start=output.length;
    let value=run(routine.body,local,depth,true);
    const last=output.at(-1);
    if(value&&output.length>start&&last?.temporary&&last.text.startsWith(value+'=')){
      output.pop();
      value=last.text.slice(value.length+1);
    }
    current=caller;
    return value;
  }
  function options(parts:string[],scope:Scope,depth:number){
    const settings:Options={};
    for(const part of parts){
      const annotation=/^(style|group)\((.*)\)$/.exec(part);
      if(!annotation)throw new Error('请使用 @style(...) 或 @group(...)');
      if(annotation[1]==='group'){
        const group=literal(annotation[2].trim()).trim();
        if(!group||group.length>80||settings.group)throw new Error('请指定一个有效集合名');
        settings.group=group;
      }else{
        const fields=split(annotation[2]);
        if(!fields.length||settings.style)throw new Error('请指定一组样式');
        const style:NonNullable<Options['style']>={};
        for(const field of fields){
          const entry=/^(color|visible|opacity)\s*=\s*(.+)$/.exec(field);
          if(!entry||Object.hasOwn(style,entry[1]))throw new Error('样式属性无效或重复');
          const value=expression(entry[2],scope,depth,true);
          if(entry[1]==='color'){
            style.color=literal(value);
            if(!/^#[\da-f]{6}$/i.test(style.color))throw new Error('颜色需要 "#RRGGBB"');
          }else if(entry[1]==='visible')style.visible=predicate(value);
          else{
            const [n,d]=exact(value,step);
            if(n<0n||n>d)throw new Error('不透明度应在 0 到 1 之间');
            style.opacity=Number(n)/Number(d);
          }
        }
        settings.style=style;
      }
    }
    return settings;
  }
  function assign(key:string,value:string,scope:Scope,local:boolean,settings:Options,original?:string){
    if(!value)throw new Error('缺少赋值表达式');
    if(local||key.startsWith('_')){
      if(settings.group||settings.style)throw new Error('请在输出或 show 上设置样式');
      const alias=arithmetic.test(value)?numberText(exact(value,step)):argument(value);
      scope.set(key,alias);
      return alias;
    }
    // Bare coordinate equations are disambiguated by the geometry parser.
    if(!/^[xyzw]$/.test(key)&&declared.has(key))throw new Error('对象名称已使用 '+key);
    declared.add(key);
    if(promote(value,settings,key))return key;
    if(!/^[xyzw]$/.test(key)&&arithmetic.test(value))constants.set(key,value);
    else constants.delete(key);
    emit(original??key+'='+value,settings);
    return key;
  }
  function publish(value:string,settings:Options){
    if(!promote(value,settings))emit(reference.test(value)&&value.includes('.')?fresh('Result')+'='+value:value,settings);
  }
  function command(text:string,scope:Scope,depth:number,local:boolean){
    if(/^(import|del)\s/.test(text)){
      if(local)throw new Error('函数内不支持修改库');
      return emit(text);
    }
    const [source,...parts]=split(text,' @'),settings=options(parts,scope,depth);
    const show=/^show\s*\((.+)\)$/.exec(source);
    if(!local&&source.startsWith('[')&&source.endsWith(']')){
      for(const value of sequence(source,scope,depth))publish(value,settings);
      return;
    }
    if(show){
      const arg=show[1].trim();
      if(arg.startsWith('[')||Array.isArray(scope.get(arg))){
        for(const value of sequence(arg,scope,depth))publish(value,settings);
      }else publish(expression(arg,scope,depth),settings);
      return;
    }
    const call=/^([\p{L}_][\p{L}\p{N}_]*)\s*\((.*)\)$/u.exec(source);
    if(call&&routines.has(call[1])){
      const value=invoke(call[1],call[2],scope,depth+1);
      if(value&&!local)publish(value,settings);
      return;
    }
    const assignment=/^([\p{L}_][\p{L}\p{N}_]*'*)(?:\[([^\]]+)\])?\s*=(?!=)\s*(.+)$/u.exec(source);
    if(!assignment){
      const equals=source.indexOf('='),target=source.slice(0,equals).trim();
      if(equals>0&&target.includes(',')&&/^\(?[\p{L}_][\p{L}\p{N}_',\s]*\)?$/u.test(target)){
        const keys=names(target),rhs=source.slice(equals+1).trim();
        const values=rhs.startsWith('[')||Array.isArray(scope.get(rhs))?sequence(rhs,scope,depth):
          split(rhs.startsWith('(')&&endOf(rhs,0)===rhs.length?rhs.slice(1,-1):rhs).map(v=>expression(v,scope,depth));
        if(keys.length!==values.length)throw new Error('解包的变量与值数量不符');
        keys.forEach((key,i)=>assign(key,values[i],scope,local,settings));
        return;
      }
      if(local)throw new Error('函数内请使用局部赋值, return 或 show');
      const change=/^([^=\s:]+)\s*(?::\s*=|≔)/.exec(source);
      const mutate=change?.[1]??/^(?:[\p{L}_][\p{L}\p{N}_]*\.)?(?:Bind|Detach)\s*\(\s*([^,)\s]+)/iu.exec(source)?.[1];
      if(mutate&&scope.has(mutate.split('[')[0]))throw new Error('请用原对象名修改构造, 不能改写局部变量或列表引用');
      if(change)constants.delete(change[1]);
      return emit(expression(source,scope,depth),settings);
    }
    const [,base,index,rhs]=assignment;
    const key=base+(index?indexOf(expression(index,scope,depth,true)):'');
    if(rhs.startsWith('[')||/^range\s*\(/.test(rhs)){
      const items=sequence(rhs,scope,depth);
      const outputs=rhs.includes(' for ')||items.some(x=>!reference.test(x)&&!arithmetic.test(x)&&!x.startsWith('('));
      if(!outputs&&(settings.style||settings.group))throw new Error('列表引用不创建对象, 请在输出上设置样式');
      scope.set(key,outputs?items.map((value,i)=>assign(key+(i+1),value,scope,local,settings)):items);
      return;
    }
    const value=expression(rhs,scope,depth);
    assign(key,value,scope,local,settings,!index&&value===rhs?source:undefined);
  }
  function run(block:Statement[],scope:Scope,depth:number,local:boolean):string|undefined{
    check(depth);
    let matched=false;
    for(const {line,text,body} of block){
      current=line;
      step();
      const branch=/^(if|elif)\s+(.+):$/.exec(text);
      if(branch||text==='else:'){
        if(branch?.[1]==='if')matched=false;
        if(matched||branch&&!predicate(expression(branch[2],scope,depth,true)))continue;
        matched=true;
        const result=run(body,scope,depth+1,local);
        if(result!==undefined)return result;
      }else if(/^for\s/.test(text)){
        let result:string|undefined;
        iterate(text.slice(4,-1),scope,depth+1,env=>{
          result=run(body,env,depth+1,local);
          return result!==undefined;
        });
        if(result!==undefined)return result;
      }else if(/^def\s/.test(text)){
        const definition=/^def\s+([\p{L}_][\p{L}\p{N}_]*)\s*\((.*)\)\s*:$/u.exec(text);
        if(!definition||depth||routines.has(definition[1]))throw new Error('请在顶层定义不重名的函数');
        routines.set(definition[1],{args:names(definition[2]),body});
      }else if(/^return\b/.test(text)){
        if(!local||!text.slice(6).trim())throw new Error('return 需要函数内的返回值');
        return expression(text.slice(6).trim(),scope,depth);
      }else command(text,scope,depth,local);
    }
  }
  try{
    let length=0;
    const rows:Statement[]=[];
    for(const line of lines){
      current=line;
      step();
      if(line.text.length>8192||(length+=line.text.length)>131072)throw new Error('脚本输入过长');
      const text=split(line.text,'#')[0];
      if(!text)continue;
      if(/\d{257}/.test(text.replace(/"(?:[^"\\]|\\.)*"/g,'')))throw new Error('脚本系数超过 256 位');
      for(const m of text.matchAll(/(?:RegulusTmp|Result)\d+/g))reserved.add(m[0]);
      rows.push({line,text,body:[]});
    }
    let at=0;
    function parse(column:number,depth:number){
      check(depth);
      const block:Statement[]=[];
      while(at<rows.length&&rows[at].line.column>=column){
        const row=rows[at++],{line,text}=row;
        current=line;
        if(line.column!==column)throw new Error('缩进不一致');
        if(/^(elif\s|else:)/.test(text)&&!/^(if|elif)\s/.test(block.at(-1)?.text??''))throw new Error('缺少对应的 if');
        if(/^(?:for|if|elif|def)\s|^else:/.test(text)){
          if(!text.endsWith(':')||!rows[at]||rows[at].line.column<=column)throw new Error('请用冒号和缩进定义语句块');
          row.body=parse(rows[at].line.column,depth+1);
        }else if(text.endsWith(':'))throw new Error('不支持此控制语句');
        block.push(row);
      }
      return block;
    }
    if(rows.length){
      // Legacy multi-line command lists accepted arbitrary leading spaces.
      const structured=rows.some(row=>/^(?:for|if|elif|def)\s|^else:/.test(row.text)||row.text.endsWith(':'));
      const block=structured?parse(rows[0].line.column,0):rows;
      if(!structured)at=rows.length;
      if(at!==rows.length){current=rows[at].line;throw new Error('缩进不一致');}
      run(block,globals,0,false);
    }
    if(promotions.size){
      size=0;
      const original=new Map(lines.map(line=>[line.offset,line]));
      for(const row of output){
        current=original.get(row.offset)!;
        let width=row.text.length;
        // All source occurrences of this prefix plus digits, including quoted
        // ones, were reserved before expansion. Only fresh names can match.
        row.text=row.text.replace(/RegulusTmp\d+/g,key=>{
          const replacement=promotions.get(key)??key;
          if((width+=replacement.length-key.length)>8192)throw new Error('脚本展开文本过长');
          return replacement;
        });
        if((size+=row.text.length)>262144)throw new Error('脚本展开文本过长');
      }
    }
    return output;
  }catch(error){
    throw Object.assign(error instanceof Error?error:new Error(String(error)),{line:current});
  }
}
