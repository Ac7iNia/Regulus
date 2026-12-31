import {limitMaps,recordLimit} from './algebraLimitMaps';
import {acceptsLimit,canonicalActions,coproductChoice,limitTools} from './algebraLimits';
import {GeneratedGroupConstruction} from './AlgebraGroup';
import {constructionMode,overloadAccepts} from './algebraConstructionModes';
import {type ReactNode,useState,useSyncExternalStore} from 'react';
import {algebraRegistry,coproductOptions,type AlgebraTool,type AlgebraValue} from '@projective3d/basic/algebra';
import {ExtendedActions} from './AlgebraExtended';
import {StudyActions,type DrawingTarget} from './AlgebraResearch';
import {AlgebraGlyph,ValueLabel} from './AlgebraGlyph';
import type {AlgebraBook} from './algebraSheets';
import {domains} from './algebraSheets';
import {HomConstruction,homInput} from './AlgebraHom';
import {Formula} from './Formula';
import {AlgebraObjectPicker} from './AlgebraObjectPicker';
import {mathName} from './algebraNotation';
import {Icon} from './Icon';
import './algebraConstruction.css';

function accepts(tool:AlgebraTool,index:number,value:AlgebraValue,source?:AlgebraValue){
  const overloaded=overloadAccepts(tool.id,index,value,source);
  if(overloaded!==undefined)return overloaded;
  if(['Hom','Homomorphism','LinearMap'].includes(tool.id))return homInput(tool.id,value);
  if(!tool.params[index]?.accept?.includes(value.kind))return false;
  if(value.family==='abstract')return tool.id.startsWith('Abstract')||tool.id.endsWith('Element')||tool.id==='IdentityMap'||tool.id==='Map';
  if(value.formal)return tool.id==='Apply';
  if(value.rule==='declared'&&tool.id==='Apply')return false;
  if(tool.id==='TetrahedralAction')return value.n===4&&['symmetric','alternating'].includes(String(value.family))&&!value.generator;
  if(tool.id==='AlternatingSubgroup')return value.family==='symmetric'&&!value.generator;
  if(tool.id==='Order')return value.kind==='element'?(value.owner as AlgebraValue).kind==='group':
    !!value.size||!!(value.base as AlgebraValue|undefined)?.size;
  return true;
}

function example(tool:AlgebraTool,index:number,owner?:AlgebraValue){
  const fallback=tool.params[index].example??'';
  if(!owner||index===0)return fallback;
  if(tool.id.endsWith('Element')&&owner.step)return '0';
  const n=Number(owner.n);
  if(tool.id.endsWith('Element')&&['symmetric','alternating'].includes(String(owner.family))){
    return '['+Array.from({length:n},(_,i)=>i+1).join(',')+']';
  }
  if(tool.id.endsWith('Element')&&['space','module'].includes(owner.kind)&&n<=64){
    return '['+Array.from({length:n},(_,i)=>i+1).join(',')+']';
  }
  if(tool.id.endsWith('Element')&&owner.kind==='algebra'&&n<=16){
    return JSON.stringify(Array.from({length:n},(_,i)=>Array.from({length:n},(_,j)=>Number(i===j))));
  }
  return fallback;
}

export function AlgebraConstruction(props:{tool:AlgebraTool;book:AlgebraBook;close:()=>void}){
  if(['PermutationGroup','MatrixGroup','Subgroup','GeneratedSubgroup'].includes(props.tool.id)){
    return <GeneratedGroupConstruction book={props.book} close={props.close} initial={props.tool.id}/>;
  }
  return ['Hom','Homomorphism','LinearMap'].includes(props.tool.id)?<HomConstruction {...props}/>:<StandardConstruction {...props}/>;
}
export function StandardConstruction({tool,book,close,before,initialMode}:{
  tool:AlgebraTool;book:AlgebraBook;close:()=>void;before?:ReactNode;initialMode?:string;
}){
  const sheet=book.active;
  useSyncExternalStore(sheet.subscribe,sheet.snapshot,sheet.snapshot);
  const scope=sheet.scope;
  const automatic=tool.id==='IdentityMap';
  const [name,setName]=useState(()=>sheet.suggest(tool.prefix));
  const [values,setValues]=useState<Record<number,string>>({});
  const [error,setError]=useState('');
  const [skipped,setSkipped]=useState<string[]>([]);
  const [choice,setChoice]=useState(initialMode);
  const objects=Array.from(scope.objects.values());
  const inputs=objects.filter(o=>accepts(tool,0,o.value));
  const selected=scope.objects.get(sheet.selectedId??'');
  const parent=selected?.value.parent as AlgebraValue|undefined;
  const fromChild=tool.id==='Quotient'&&parent&&selected&&acceptsLimit('Quotient',1,selected.value,parent);
  const preferredId=fromChild||tool.id==='QuotientGroup'&&parent?parent?.objectId:sheet.selectedId;
  const source=(inputs.find(o=>o.name===values[0])??inputs.find(o=>o.id===preferredId)??inputs[0])?.value;
  const mode=constructionMode(tool,source,choice);
  tool={...tool,params:mode.params};
  const owner=objects.find(o=>o.type==='action'&&o.name===values[0])??
    objects.find(o=>o.type==='action'&&o.id===sheet.selectedId)??objects.find(o=>o.type==='action');
  const spatial=(tool.id==='Orbit'||tool.id==='Stabilizer')&&owner?.value.family==='tetrahedral';
  if(spatial)tool={...tool,params:[tool.params[0],{label:'齐次重心坐标',accept:['matrix']}]};
  const options=tool.params.map((_,i)=>{
    const entries=objects.filter(o=>{
      if(!accepts(tool,i,o.value,source))return false;
      if(tool.id==='Coproduct'&&source&&i===1)
        return coproductOptions(o.value).includes(coproductChoice(source,choice).category);
      if(!spatial||i!==1)return true;
      const rows=o.value.entries as AlgebraValue[][];
      return rows.length*rows[0].length===4&&(rows.length===1||rows.length===4);
    });
    const preferred=entries.find(o=>o.id===preferredId);
    if(preferred&&i===0)return [preferred,...entries.filter(o=>o!==preferred)];
    return entries;
  });
  const args:string[]=[];
  tool.params.forEach((p,i)=>{
    const source=objects.find(o=>o.name===args[0]);
    if(i===1&&tool.id.endsWith('Element')&&source?.value.family==='abstract')return;
    const candidates=options[i];
    const child=i===1&&tool.id.startsWith('Quotient')&&
      (candidates.find(o=>o.id===sheet.selectedId&&(o.value.parent as AlgebraValue|undefined)?.objectId===source?.id)??
       candidates.find(o=>(o.value.parent as AlgebraValue|undefined)?.objectId===source?.id));
    const compatible=tool.id==='Representation'&&i===1&&candidates.find(o=>
      (o.value.owner as AlgebraValue).objectId===(source?.value.group as AlgebraValue|undefined)?.objectId);
    const spatialPoint=spatial&&i===1&&candidates.find(o=>o.id===sheet.selectedId);
    const partner=i===1&&limitTools.has(tool.id)&&candidates.find(o=>o.id!==source?.id);
    const initial=p.accept?(child||compatible||spatialPoint||partner||candidates[Math.min(i,candidates.length-1)])?.name??'':
      p.choices?(tool.id==='Field'?sheet.domain:p.choices[0]):example(tool,i,source?.value);
    const existing=values[i];
    args.push(p.accept&&!candidates.some(o=>o.name===existing)?initial:existing??initial);
  });
  const right=objects.find(o=>o.name===args[1])?.value;
  const maps=limitMaps(tool.id,source,right,name.trim(),scope.names);
  const missing=tool.params.some((p,i)=>p.accept&&!options[i].length);
  return <div className="algebra-panel">
    <div className="algebra-heading"><AlgebraGlyph kind={tool.kind} tool={tool.id} size={16}/>{tool.label}
      <button type="button" title="取消创建" aria-label="取消创建" onClick={close}><Icon name="close" size={16}/></button>
    </div>
    <form className="algebra-construction" aria-label={'创建'+tool.label} onKeyDown={e=>{
      e.stopPropagation();
      if(e.key==='Escape'&&!e.nativeEvent.isComposing)close();
    }} onSubmit={e=>{
      e.preventDefault();
      const label=name.trim();
      if(!/^[\p{L}][\p{L}\d]*(?:_\d+)*$/u.test(label)){setError('请输入有效的对象名');return;}
      const existing=automatic&&scope.names.get('id_'+args[0]);
      if(existing&&scope.objects.get(existing)?.value.rule==='identity'){
        book.browse('algebra',existing);close();return;
      }
      const call=mode.formula(args,right);
      const message=maps.length?recordLimit(sheet,label+':='+call,maps.filter(m=>!skipped.includes(m.key))):
        sheet.record({format:'text',value:automatic?call:label+':='+call},true);
      if(message){setError(message);return;}
      book.browse('algebra',sheet.selectedId);
      close();
      const last=maps.length?sheet.snapshot().rows.at(-1)?.id:sheet.selectedId;
      requestAnimationFrame(()=>document.getElementById('formula-'+last)?.scrollIntoView({block:'nearest'}));
    }}>
      {before}
      {!automatic&&<label>名称<span className="algebra-name-input"><input value={name} autoComplete="off" onChange={e=>{setName(e.target.value);setError('');}}/>
        {/^[\p{L}][\p{L}\d]*(?:_\d+)*$/u.test(name)&&<Formula>{mathName(name)}</Formula>}
      </span></label>}
      {mode.selector&&<label>{mode.selector.label}
        <select aria-label={mode.selector.label} value={mode.selected} onChange={e=>{
          setChoice(e.target.value);setValues(values[0]?{0:values[0]}:{});setError('');
        }}>
          {mode.selector.choices?.map(c=><option key={c} value={c}>{c}</option>)}
        </select>
      </label>}
      {tool.params.map((param,i)=>{
        if(i>=args.length)return null;
        function change(text:string){
          if(i===0&&['Substructure','Coproduct'].includes(tool.id))setChoice(undefined);
          setValues(i===0&&(limitTools.has(tool.id)||['Orbit','Stabilizer','BilinearForm','EvaluateForm','Subgroup','Projection','Tensor','Apply'].includes(tool.id))?{0:text}:{...values,[i]:text});
          setError('');
        }
        if(param.accept)return <AlgebraObjectPicker key={i} label={param.label} scope={scope}
          items={options[i]} selected={args[i]} change={change}/>;
        return <label key={i}>{param.label}
          {param.choices?<select value={args[i]} onChange={e=>change(e.target.value)}>
            {param.choices.map(c=><option key={c} value={c}>{domains[c as keyof typeof domains]?.symbol??c}</option>)}
          </select>:<input value={args[i]} autoComplete="off" onFocus={e=>e.target.select()} onChange={e=>change(e.target.value)}/>}
        </label>;
      })}
      {maps.length>0&&<fieldset className="algebra-limit-maps">
        <legend>同时创建</legend>
        {maps.map(({key,label,name})=><label key={key}>
          <input type="checkbox" aria-label={label} checked={!skipped.includes(key)} onChange={e=>{
            setSkipped(e.target.checked?skipped.filter(k=>k!==key):[...skipped,key]);setError('');
          }}/>
          {label}<Formula>{mathName(name)}</Formula>
        </label>)}
      </fieldset>}
      {error&&<span role="alert">{error}</span>}
      <button className="accent" type="submit" disabled={missing||!name.trim()||args.some(a=>!a.trim())}>创建</button>
    </form>
  </div>;
}


const matrixActions=[
  ['Transpose','转置','T','M^{\\mathsf{T}}'],
  ['Det','行列式','d','\\det'],
  ['Inverse','求逆','N','M^{-1}'],
  ['Rank','秩','r','\\mathrm{rk}']
] as const;
function MatrixActions({book,name}:{book:AlgebraBook;name:string}){
  const [error,fail]=useState('');
  function calculate(command:string,prefix:string){
    const sheet=book.active;
    const definition=sheet.suggest(prefix)+':='+command+'('+name+')';
    const error=sheet.record({format:'text',value:definition},true);
    if(error){fail(error);return;}
    book.browse('algebra',sheet.selectedId);
    requestAnimationFrame(()=>document.getElementById('formula-'+sheet.selectedId)?.scrollIntoView({block:'nearest'}));
  }
  return <>
    {matrixActions.map(([id,label,prefix,icon])=><button key={id} type="button" onClick={()=>calculate(id,prefix)}>
      <span className="algebra-glyph"><Formula>{icon}</Formula></span>{label}
    </button>)}
    {error&&<span role="alert">{error}</span>}
  </>;
}

export function RelatedTools({book,choose,...target}:DrawingTarget&{book:AlgebraBook;choose:(id:string)=>void}){
  const sheet=book.active;
  useSyncExternalStore(sheet.subscribe,sheet.snapshot,sheet.snapshot);
  const selected=sheet.scope.objects.get(sheet.selectedId??'');
  const parent=selected?.value.parent as AlgebraValue|undefined;
  const shortcuts=new Set(selected?canonicalActions(selected.value).map(([id])=>id==='FactorProjection'?'Projection':id):[]);
  const actions=Array.from(algebraRegistry.values()).filter(tool=>tool.palette&&selected&&!shortcuts.has(tool.id)&&(
    accepts(tool,0,selected.value)||tool.id==='Quotient'&&parent&&acceptsLimit('Quotient',1,selected.value,parent)
  ));
  return <div className="algebra-panel">
    <div className="algebra-heading">{selected?<Formula>{mathName(selected.name)}</Formula>:'代数对象'}</div>
    <div className="algebra-related">
      {selected&&selected.value.family!=='abstract'&&!selected.value.formal&&<div><ValueLabel value={selected.value} scope={sheet.scope}/></div>}
      {selected&&['fieldMatrix','matrix'].includes(selected.type)&&<MatrixActions key={'matrix-'+selected.id} name={selected.name} book={book}/>}
      {selected&&['classification','sample','assumption','boolean','verification'].includes(selected.type)&&
        <button onClick={()=>choose('calculus')}><AlgebraGlyph kind="expression" tool="calculus" size={17}/>符号计算</button>}
      {selected&&<StudyActions key={selected.id} book={book} object={selected} choose={choose} {...target}/>}
      {selected&&<ExtendedActions key={'extra-'+selected.id} book={book} object={selected}/>}
      {actions.map(({id,kind,label})=><button key={id} onClick={()=>choose(id)}>
        <AlgebraGlyph kind={kind} tool={id} size={17}/>{label}
      </button>)}
    </div>
  </div>;
}
