import {useLayoutEffect,useMemo,useRef,useState,useSyncExternalStore} from 'react';
import {constructionFormula,derivable,expandConstruction,expandable} from '@projective3d/basic';
import {objectTypeName} from './objectTypes';
import type {SessionState} from '@projective3d/document';
import {Formula,MathText} from './Formula';
import {MatrixTable} from './MatrixEditor';
import {Icon} from './Icon';
import {usePrecision} from './Precision';
import {resultLabel} from './ObjectPanel';
import {AlgebraResult} from './AlgebraResult';
import {AlgebraBook,domains,type Domain} from './algebraSheets';
import {AlgebraTools} from './AlgebraTools';
import {AlgebraConstruction,RelatedTools} from './AlgebraConstruction';
import {algebraRegistry} from '@projective3d/basic/algebra';
import type {MathInputHandle} from './MathInput';
import {AlgebraHeader,AlgebraManuscript} from './AlgebraManuscript';
import {AlgebraTemplates} from './AlgebraTemplates.tsx';
import {GeometryLink} from './AlgebraResearch';
import {IntrinsicLink} from './AlgebraIntrinsicActions';
import {AlgebraCalculus} from './AlgebraCalculus';
import './algebra.css';
import './algebraSpace.css';

interface OperationsProps {
  state:SessionState;selected:string|null;onSelect:(id:string)=>void;onExecute:(s:string)=>boolean;disabled:boolean;
}

export function AlgebraWindow({book:project,...props}:OperationsProps&{book?:AlgebraBook}){
  const [book]=useState(()=>project??new AlgebraBook());
  useSyncExternalStore(book.subscribe,book.snapshot,book.snapshot);
  const sheet=book.active;
  useLayoutEffect(()=>()=>sheet.cancelCalculation(true),[sheet]);
  const [choice,setChoice]=useState<{sheet:string;id:string}>();
  const panel=choice?.sheet===sheet.id?choice.id:undefined;
  const active=panel?algebraRegistry.get(panel):undefined;
  function choose(id:string|null){
    if(id)setCollapsed(false);
    setChoice(id?{id,sheet:sheet.id}:undefined);
  }
  const field=useRef<MathInputHandle>(null);
  const [collapsed,setCollapsed]=useState(false);
  function select(next:typeof sheet){
    setChoice(undefined);
    book.active=next;
  }
  function changeDomain(domain:Domain){
    if(sheet.hasWriting){
      if(window.confirm('保留当前工作表, 新建'+domains[domain].name+'工作表?'))select(book.add(domain));
    }else{
      sheet.domain=domain;
      book.notify();
    }
  }
  return <>
    <AlgebraHeader openStudy={choose} book={book} sheet={sheet} select={select}>
      <div className="algebra-controls">
        <i className="divider" aria-hidden="true"/>
        <button className="algebra-panel-toggle" title="操作面板" aria-label={collapsed?'展开操作面板':'收起操作面板'}
          aria-expanded={!collapsed} aria-controls="algebra-operations" onClick={()=>setCollapsed(previous=>!previous)}>
          <Icon name={collapsed?'expand':'panel'} size={17}/>
        </button>
        <label className="projection-picker" title={'工作表数域 - '+domains[sheet.domain].name} data-symbol={domains[sheet.domain].symbol}>
          <select aria-label="工作表数域" value={sheet.domain} onChange={e=>changeDomain(e.target.value as Domain)}>
            {Object.entries(domains).map(([key,d])=><option key={key} value={key}>{d.name} {d.symbol}</option>)}
          </select>
        </label>
        <AlgebraTools key={sheet.id} sheet={sheet} field={field} active={active?.id??null} choose={choose}/>
      </div>
    </AlgebraHeader>
    <div className="algebra-body" id="algebra-document" role="tabpanel" aria-labelledby={'tab-'+sheet.id}>
      <div id="algebra-operations" className="algebra-operations" hidden={collapsed}>
        {panel==='templates'?<AlgebraTemplates book={book} close={()=>choose(null)}/>:
          panel==='geometry'?<GeometryLink book={book} selected={props.selected} close={()=>choose(null)}/>:
          panel==='intrinsic'?<IntrinsicLink book={book} selected={props.selected} close={()=>choose(null)}/>:
          panel==='calculus'?<AlgebraCalculus book={book} close={()=>choose(null)}/>:
          active?<AlgebraConstruction key={sheet.id+active.id} tool={active} book={book} close={()=>choose(null)}/>:
          book.category==='algebra'&&!sheet.drawingMatrix?<RelatedTools book={book} choose={choose} disabled={props.disabled} execute={props.onExecute}/>:<Operations {...props} collapsed={collapsed}/>}

      </div>
      <AlgebraManuscript key={sheet.id} sheet={sheet} field={field} book={book}/>
    </div>
  </>;
}

function Operations({state,selected,onSelect,onExecute,disabled,collapsed}:OperationsProps&{collapsed:boolean}){
  const list=useRef<HTMLDivElement>(null);
  const [derived,setDerived]=useState(new Set<string>());
  const precision=usePrecision();
  const index=useMemo(()=>new Map(state.definitions.map(d=>[d.id,d])),[state.definitions]);
  useLayoutEffect(()=>{
    const el=list.current,active=el?.querySelector<HTMLElement>('[aria-current="true"]');
    if(!el||!active)return;
    const box=el.getBoundingClientRect(),row=active.getBoundingClientRect();
    if(row.top<box.top||row.height>box.height)el.scrollTop+=row.top-box.top;
    else if(row.bottom>box.bottom)el.scrollTop+=row.bottom-box.bottom;
  },[selected,collapsed]);
  return <div className="algebra-panel">
    <div className="algebra-heading">对象</div>
    <div className="algebra-list" ref={list}>
      <div className="algebra-records">
      {state.definitions.map(d=>{
        const r=state.results.get(d.id),v=r?.status==='valid'?r.value:undefined;
        const expand=expandable.includes(d.tool.name);
        const derive=expand||derivable.includes(d.tool.name);
        const identity=constructionFormula(d,index,derived.has(d.id));
        if(!derive&&!identity&&!['matrix','scalar','vector','projectiveMap'].includes(d.kind))return null;
        const symbolic=v?.symbolic||v?.symbolicMatrix||v?.symbolicComplex;
        const actions=d.tool.name==='Symbol'?[]:d.kind==='scalar'&&(v?.symbolic||v?.symbolicComplex)?
          [['化简','Simplify'],['展开','Expand'],['因式分解','Factor']]:
          d.kind==='projectiveMap'?[['逆变换','Inverse'],['导出矩阵','Matrix']]:
          d.kind==='matrix'?[['转置','Transpose'],['行列式','Det'],['求逆','Inverse'],['秩','Rank'],['核空间','Kernel']]:[];
        return <article key={d.id} aria-current={selected===d.id}>
          <button className="algebra-name" data-rename-object={d.id} onClick={()=>onSelect(d.id)} aria-label={'定位 '+d.name}>
            <Formula>{d.name}</Formula><span>{d.tool.name==='Symbol'?'自由符号':objectTypeName(d,r)}</span>
          </button>
          {r&&r.status!=='valid'?<span className="invalid">{r.reason}</span>:<>
            {identity&&<div className="algebra-value">
              <Formula>{identity.formula}</Formula>
              {identity.steps?.map(s=><Formula key={s}>{s}</Formula>)}
              {identity.condition&&<div className="algebra-conditions"><MathText>{identity.condition}</MathText></div>}
            </div>}
            {expand&&derived.has(d.id)&&<Expansion definition={d} index={index}/>}
            {v&&d.tool.name!=='Symbol'&&(symbolic?<AlgebraResult definitions={state.definitions} value={v}/>:
              v.projectiveMap?<MatrixTable matrix={v.projectiveMap.matrix}/>:
              v.matrix?<MatrixTable matrix={v.matrix}/>:d.kind==='scalar'||d.kind==='vector'?<MathText>{resultLabel(r,precision)}</MathText>:null)}
            <div className="algebra-actions">
              {derive&&<button onClick={()=>setDerived(prev=>{
                const next=new Set(prev);if(!next.delete(d.id))next.add(d.id);return next;
              })}>{derived.has(d.id)?'收起':expand?'展开坐标':'推导'}</button>}
              {actions.map(([label,op])=><button key={op} disabled={disabled} onClick={()=>onExecute(op+'('+d.name+')')}>{label}</button>)}
            </div>
          </>}
        </article>;
      })}
      </div>
    </div>
  </div>;
}

function Expansion({definition,index}:{definition:SessionState['definitions'][number];index:ReadonlyMap<string,SessionState['definitions'][number]>}){
  const lines=useMemo(()=>{
    try{return expandConstruction(definition,index);}
    catch(error){return [error instanceof Error?error.message:'无法展开'];}
  },[definition,index]);
  return <div className="algebra-value">{lines.map((s,i)=><Formula key={i}>{s}</Formula>)}</div>;
}
