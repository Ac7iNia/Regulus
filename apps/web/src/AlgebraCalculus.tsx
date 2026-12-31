import {AlgebraSamplePreview} from './AlgebraSamplePreview';
import {useState} from 'react';
import {Formula} from './Formula';
import {Icon} from './Icon';
import type {AlgebraBook} from './algebraSheets';
import {mathName} from './algebraNotation';

const operations=[
  ['Simplify','化简','(x^2-1)/(x-1)'],['Expand','展开','(x+1)^3'],['Factor','因式分解','x^2-1'],
  ['Solve','方程与不等式','x^2<=4','变量'],['Diff','求导','x^3','变量','阶数'],
  ['Partial','偏导','x^2*y','变量','阶数'],
  ['Limit','极限','(x^2-1)/(x-1)','变量','趋于','方向'],
  ['Integrate','积分','x^2','变量','下限','上限'],
  ['Sum','求和','x^2','指标','下限','上限'],['Product','求积','x','指标','下限','上限'],
  ['Classify','参数分类','[[1,0],[0,a]]','实参数'],['GenericRank','一般秩','M'],
  ['InSolution','检验解','S','待检验点'],['Function','偏函数','1/x','变量'],
  ['Polynomial','多项式','x^2+1','变量'],['FractionField','分式域元素','1/x','变量'],
  ['RationalMap','有理映射','1/x','变量'],['Morphism','仿射直线态射','x^2','变量'],
  ['Equivalent','判等','f','比较对象'],['At','代入','f','代入值'],
  ['Assume','假设','x>=0','范围','上级假设'],['Verify','验证','q','前提'],['Under','条件化简','H','待化简式'],
  ['Sample','样值','a','取值'],['SliderValue','滑动条样值','s']
];
export function AlgebraCalculus({book,close}:{book:AlgebraBook;close:()=>void}){
  const sheet=book.active;
  const object=sheet.scope.objects.get(sheet.selectedId??'');
  const parameter=object?.type==='parameterMatrix';
  const active=object&&(parameter||['symbol','expression','classification','boolean','assumption'].includes(object.type))?object:undefined;
  const variable=active?.value.variable;
  const parameters=active?.value.variables;
  const [op,change]=useState(parameter?'Classify':active?.type==='classification'?'Sample':active?.type==='boolean'?'Verify':active?.type==='assumption'?'Under':'Simplify');
  const defaultName=sheet.suggest(op==='Assume'?'H':op==='Sample'||op==='SliderValue'?'s':op==='Solve'?'S':op==='Classify'?'r':'f');
  const [name,setName]=useState('');
  const [expr,setExpr]=useState(active?.name??'');
  const [inputs,setInputs]=useState<Record<string,string>>({
    '范围':'Sheet','变量':typeof variable==='string'?variable:active?.name??'x','实参数':parameter&&Array.isArray(parameters)&&parameters.length>1?'['+parameters.join(',')+']':parameter?String(variable):'a'
  });
  const [error,fail]=useState('');
  const [,,example,...labels]=operations.find(([id])=>id===op)!;
  if(op==='Classify'&&expr.includes('='))labels.unshift('未知数');
  const integral=op==='Integrate';
  function optional(label:string){
    return label==='上级假设'||label==='前提'||label==='阶数'||label==='方向'||integral&&(label==='下限'||label==='上限')&&!inputs['下限']&&!inputs['上限'];
  }
  return <div className="algebra-panel">
    <div className="algebra-heading">符号计算
      <button aria-label="关闭符号计算" onClick={close}><Icon name="close" size={16}/></button>
    </div>
    <form className="algebra-construction algebra-calculus" onKeyDown={e=>{
      e.stopPropagation();if(e.key==='Escape'&&!e.nativeEvent.isComposing)close();
    }} onChange={()=>fail('')} onSubmit={e=>{
      e.preventDefault();
      if(sheet.snapshot().edit){fail('请先结束公式编辑');return;}
      const args=[expr,...labels.map(label=>inputs[label]??'')];
      while(!args.at(-1)?.trim()&&args.length>1)args.pop();
      const target=name.trim()||defaultName;
      if(!/^[\p{L}][\p{L}\d]*(?:_\d+)*$/u.test(target)){fail('请输入有效的对象名');return;}
      const command=target+':='+op+'('+args.join(',')+')';
      const message=sheet.record({format:'text',value:command},true);
      if(message){fail(message);return;}
      book.browse('algebra',sheet.selectedId);
      close();
      requestAnimationFrame(()=>document.getElementById('formula-'+sheet.selectedId)?.scrollIntoView({block:'nearest'}));
    }}>
      <label>运算<select value={op} onChange={e=>change(e.target.value)}>
        {operations.map(([id,label])=><option key={id} value={id}>{label}</option>)}
      </select></label>
      <label>名称<span className="algebra-name-input"><input value={name} placeholder={defaultName}
        onChange={e=>setName(e.target.value)}/>{name&&<Formula>{mathName(name)}</Formula>}</span></label>
      <label>表达式<input value={expr} autoComplete="off" required placeholder={example}
        onFocus={e=>e.target.select()} onChange={e=>setExpr(e.target.value)}/></label>
      {labels.map(label=>label==='范围'?<label key={label}>范围<select value={inputs[label]} onChange={e=>setInputs({...inputs,[label]:e.target.value})}>
        <option value="Sheet">工作表</option><option value="Branch">局部分支</option><option value="Once">单次计算</option>
      </select></label>:<label key={label}>{label}<input autoComplete="off"
        placeholder={label==='方向'?'左 / 右':label==='阶数'?'1':optional(label)?integral?'不定积分':'可选':''} required={!optional(label)}
        onChange={e=>setInputs({...inputs,[label]:e.target.value})} value={inputs[label]??''}/></label>)}
      {op==='Sample'&&<AlgebraSamplePreview sheet={sheet} target={expr.trim()} input={inputs['取值']??''}
        choose={text=>setInputs({...inputs,'取值':text})}/>}
      {error&&<span role="alert">{error}</span>}
      <button type="submit" disabled={!expr.trim()} className="accent">{op==='Sample'?'应用样值':'计算'}</button>
    </form>
  </div>;
}
