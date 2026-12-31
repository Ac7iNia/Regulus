import {pageTextLimit} from '@projective3d/document';
import {decimal,ggbSlider} from './ggbSlider.ts';
import {ggbPageText} from './ggbText.ts';
import {inferredEquation,parseEquation} from '@projective3d/library';
import {ggbConstruction,type GgbTag} from './geogebraFile.ts';
import {geometryRecipes} from './ggbGeometry.ts';
import {ggbExpression,ggbParametric,ggbTuple} from './ggbParametric.ts';
import {attachmentMacro} from './ggbAttachmentMacro.ts';
import {ninePointQuadric} from './ggbTangent.ts';
import {readGgbStyle} from './ggbStyle.ts';
import {readGgbView} from './ggbView.ts';
import {solidRecipes} from './ggbSolids.ts';
import {partRecipes,resolvePolySlots} from './ggbParts.ts';
import {pointRecipes} from './ggbPoints.ts';
import {inlineArgument} from './ggbInline.ts';
import type {GgbPlan,GgbNode,GgbRef,GgbRecipe} from './ggbTypes.ts';
import {checkPersonalName} from './toolkit.ts';

export {MAX_GGB_BYTES} from './geogebraFile.ts';
export interface GeogebraItem {label:string;originalLabel?:string;command:string;kind:string}
export interface GeogebraIssue {label:string;reason:string}
interface Source {element?:GgbTag;expression?:GgbTag;command?:GgbTag;error?:string}
type Recipe=GgbRecipe;

function coordinates(type:string,element:GgbTag):Recipe{
  const coords=element.children.find(t=>t.name==='coords')?.attrs;
  if(!coords)throw new Error('缺少独立坐标');
  const axes=type==='point'||type==='line'?'xyz':'xyzw';
  const row=[...axes].map(axis=>decimal(coords[axis]));
  if(row.every(n=>n==='0'))throw new Error('齐次坐标不能全为 0');
  if(type==='line'){
    // ax+by+c=0 in z=0. Wedge a point of the line with (b,-a,0,0).
    const [a,b,c]=row;
    const minusB=b==='0'?b:b.startsWith('-')?b.slice(1):'-'+b;
    return {kind:'直线',body:'PluckerLine('+[c,'0',minusB,'0',a,'0'].join(',')+')'};
  }
  if(type==='plane3d'||type==='plane')return {kind:'平面',body:'HomogeneousPlane('+row.join(',')+')'};
  if(type==='point')row.splice(2,0,'0');
  const xy=type==='point'&&row[3]!=='0'?row.slice(0,2).map(s=>row[3]==='1'?s:s+'/'+row[3]) as [string,string]:undefined;
  return {kind:'点',...xy&&{xy},body:row[3]==='1'?'('+row.slice(0,3).join(',')+')':'HomogeneousPoint('+row.join(',')+')'};
}

const equationKinds=new Map([
  ['ImplicitPlane','平面'],['ImplicitLine','直线'],['ImplicitSphere','球'],['ImplicitQuadric','二次曲面'],
  ['ImplicitCircle','圆'],['ImplicitConic','圆锥曲线'],['ImplicitCurve','隐式曲线'],['ImplicitSurface','隐式曲面']
]);
// GeoGebra writes a styled element separately from its command or expression.
// Honor both declarations. A sphere is commonly stored as a quadric, and
// generic implicit equations can simplify to a lower degree.
const curveKinds=['直线','圆','圆锥曲线','隐式曲线'];
const declaredKinds=new Map<string,string[]>([
  ['locus',['轨迹']],['conicpart',['参数曲线']],['conic3dpart',['圆锥曲线','参数曲线']],
  ['quadriclimited',['有限圆锥']],['quadricpart',['参数曲面']],
  ['angle3d',['数值']],['angle',['数值']],['vector',['向量']],['vector3d',['向量']],['polyhedron',['四面体','多面体']],
  ['curvecartesian3d',['参数曲线']],['curvecartesian',['参数曲线']],['list',['列表']],['function',['函数']],
  ['surfacecartesian3d',['参数曲面']],['surfacecartesian',['参数曲面']],
  ['polygon',['三角形','多边形']],['polygon3d',['三角形','多边形','平面']],
  ['conic3d',['圆','圆锥曲线']],['numeric',['常数','长度','数值']],['point',['点']],['point3d',['点']],
  ['line',['直线']],['line3d',['直线']],['segment',['线段']],['segment3d',['线段']],
  ['ray',['射线']],['ray3d',['射线']],['plane',['平面']],['plane3d',['平面']],
  ['sphere',['球']],['sphere3d',['球']],['quadric',['球','二次曲面']],['quadric3d',['球','二次曲面']],
  ['conic',['圆','圆锥曲线']],['implicitpoly',curveKinds],['implicitcurve',curveKinds],
  ['implicitsurface',['平面','球','二次曲面','隐式曲面']]
]);

// Check nested powers before expansion. Even a constant can grow without
// increasing the polynomial degree, e.g. ((123^6)^6)^6.
function boundedPowers(input:string){
  const factors=[1];
  for(let i=input.length-1;i>=0;i--){
    // A zero power still requires its base to be parsed.
    const power=input[i+1]==='^'?Math.max(1,Number(input[i+2])):1;
    const factor=factors.at(-1)!*power;
    if(factor>12||factors.length>32)return false;
    if(input[i]===')')factors.push(factor);
    if(input[i]==='(')factors.pop();
    if(!factors.length)return false;
  }
  return factors.length===1;
}

function equation(type:string,raw:string):Recipe{
  if(raw.length>512||/[\d.]\s+[\d.]/.test(raw))throw new Error('方程过长或数字格式不支持');
  const input=raw.replace(/\s+/g,'').replace(/−/g,'-').replace(/[·×]/g,'*')
    .replace(/[²³⁴⁵⁶]/g,c=>'^'+('²³⁴⁵⁶'.indexOf(c)+2)).replace(/\^\((\d+)\)/g,'^$1')
    .replace(/([0-9xyz)])(?=[xyz(])/g,'$1*');
  // No functions, arbitrary symbols, command separators or unbounded powers.
  if(!/^[xyz0-9.+*/^()=-]+$/.test(input)||input.split('=').length!==2||/\d{33}|\^(?![0-6](?!\d))/.test(input)
    ||input.split('^').length>17||!boundedPowers(input))throw new Error('仅支持 x,y,z 的有理系数多项式方程');
  const flat=['line','conic','implicitpoly','implicitcurve'].includes(type)||!type&&!input.includes('z');
  if(flat&&input.includes('z'))throw new Error('二维方程不应含 z');
  const args=flat?['z=0',input]:[input];
  let id=inferredEquation(args,false);
  if(!id){
    const parsed=parseEquation(input);
    if(parsed.degree>6||parsed.terms.length>96)throw new Error('方程超过导入上限');
    id=flat?'ImplicitCurve':'ImplicitSurface';
  }
  return {kind:equationKinds.get(id)!,body:id+'('+args.join(',')+')'};
}

function independent(source:Source):Recipe{
  const {element,expression}=source;
  const type=(element?.attrs.type??expression?.attrs.type??'').toLowerCase();
  if(['numeric','angle','angle3d'].includes(type)&&element?.children.some(t=>t.name==='slider')){
    if(expression)throw new Error('暂不支持表达式控制的滑动条');
    return ggbSlider(element);
  }
  if(expression){
    const exp=expression.attrs.exp?.trim();
    if(!exp)throw new Error('缺少表达式');
    if(type==='point'||type==='point3d'||!type&&exp.startsWith('(')&&exp.includes(',')){
      if(!/^\([^()]+\)$/.test(exp))throw new Error('不支持此点表达式');
      const parts=exp.slice(1,-1).split(',');
      if(parts.length!==2&&parts.length!==3||type==='point'&&parts.length!==2||type==='point3d'&&parts.length!==3)
        throw new Error('点坐标数量不符');
      if(parts.length===2)parts.push('0');
      return {kind:'点',body:'('+parts.map(decimal).join(',')+')'};
    }
    if(type==='numeric')return {kind:'常数',body:'Scalar('+decimal(exp)+')'};
    if(['','line','plane','plane3d','conic','quadric','quadric3d','sphere','sphere3d','implicitpoly','implicitcurve','implicitsurface'].includes(type))
      return equation(type,exp);
    throw new Error('暂不支持此表达式类型');
  }
  if(element&&['point','point3d','line','plane','plane3d'].includes(type))return coordinates(type,element);
  if(element&&type==='numeric'){
    const value=element.children.find(t=>t.name==='value')?.attrs.val;
    return {kind:'常数',body:'Scalar('+decimal(value)+')'};
  }
  throw new Error(/^[a-z0-9]{1,32}$/.test(type)?'暂不支持 '+type+' 或缺少构造定义':'暂不支持此对象类型或缺少构造定义');
}

// GeoGebra assigns meaning by the numeric suffix, not XML attribute order.
// Keep explicit empty slots in place (an unnamed intersection may precede a named one).
function slots(tag:GgbTag,name:string){
  const matches=tag.children.filter(t=>t.name===name);
  if(matches.length!==1)throw new Error('缺少或重复的 '+name);
  const attrs=matches[0].attrs,keys=Object.keys(attrs);
  if(!keys.length||keys.some(k=>!/^a(0|[1-9]\d*)$/.test(k)||Number(k.slice(1))>=keys.length))
    throw new Error('输入或输出槽编号无效');
  return keys.map((_,i)=>attrs['a'+i]);
}

const labelSyntax=/^[\p{L}_](?:[\p{L}\p{N}_'′{}]{0,63}|[\p{L}\p{N}_'′]{0,58}_\{⟂\})$/u;
function collect(tags:GgbTag[],issues:GeogebraIssue[]){
  const sources=new Map<string,Source>();
  for(const tag of tags){
    const command=tag.name==='command';
    if(!command&&tag.name!=='expression'&&tag.name!=='element'){
      issues.push({label:tag.name.slice(0,64),reason:'暂不支持此构造记录'});
      continue;
    }
    let outputs:string[];
    if(command){
      try{outputs=slots(tag,'output');}
      catch{
        // Never reinterpret the cached element of a malformed command as an independent object.
        for(const child of tag.children.filter(t=>t.name==='output'))
          for(const name of Object.values(child.attrs))if(name)sources.set(name,{error:'命令输出槽无效'});
        issues.push({label:'命令',reason:'命令输出槽无效'});
        continue;
      }
    }else outputs=[tag.attrs.label];
    for(const label of outputs){
      if(label===''&&(command||tag.name==='element'))continue;
      if(!label||!labelSyntax.test(label)){
        issues.push({label:'未命名对象',reason:'名称缺失或含不支持的字符'});
        continue;
      }
      const source=sources.get(label)??{};
      const key=command?'command':tag.name==='element'?'element':'expression';
      if(source[key]||key!=='element'&&(source.expression||source.command))source.error='对象定义重复';
      source[key]=tag;
      sources.set(label,source);
    }
    if(sources.size+issues.length>512)throw new Error('GGB 对象超过 512 个');
  }
  return sources;
}

interface Target {
  original?:string;
  source?:Source;
  internal:boolean;
}
function hint(target:Target):GgbRef{
  const {original,source}=target;
  const sourceType=(source?.element?.attrs.type??source?.expression?.attrs.type)?.toLowerCase();
  const raw=source?.element?.children.find(t=>t.name==='coords')?.attrs;
  const axes=sourceType==='line3d'?['ox','oy','oz','ow','vx','vy','vz','vw']:[...(raw?.w===undefined?'xyz':'xyzw')];
  const coords=raw&&axes.every(a=>raw[a]!==undefined)?axes.map(a=>raw[a]):undefined;
  const extended=/^(segment|ray)(3d)?$/.test(sourceType??'')&&
    source?.element?.children.some(t=>t.name==='outlyingIntersections'&&t.attrs.val==='true');
  return {...extended&&{allowOutlyingIntersections:true},label:'',kind:declaredKinds.get(sourceType??'')?.[0]??'',sourceType,coords,original};
}

function checkKind(source:Source|undefined,kind:string){
  if(source?.error)throw new Error(source.error);
  for(const tag of [source?.expression,source?.element]){
    const type=tag?.attrs.type?.toLowerCase();
    if(type&&!declaredKinds.get(type)?.includes(kind))throw new Error('构造与声明的对象类型不符');
  }
}

function recipes(name:string,inputs:GgbRef[],outputs:Target[],names:string[],helper:(recipe:GgbRecipe)=>GgbRef){
  const found=partRecipes(name,inputs,names,helper,outputs.map(hint))??solidRecipes(name,inputs,outputs.length,helper)
    ??pointRecipes(name,inputs,outputs.map(hint),helper)
    ??geometryRecipes(name,inputs,outputs.length,helper,outputs.map(hint));
  if(!found)throw new Error('暂不支持命令 '+name.slice(0,64));
  if(found.length!==outputs.length)throw new Error(name+' 的输出数量与构造不符');
  return found;
}

const reason=(error:unknown)=>error instanceof Error?error.message.slice(0,200):'无法转换';
type Tool={inputs:string[];outputs:string[];sources:Map<string,Source>};
function template(tag:GgbTag):Tool{
  const inputs=slots(tag,'macroInput'),outputs=slots(tag,'macroOutput');
  const local=tag.children.filter(t=>t.name==='construction');
  if(local.length!==1||[...inputs,...outputs].some(key=>!labelSyntax.test(key))||
    new Set([...inputs,...outputs]).size!==inputs.length+outputs.length)throw new Error('工具的输入, 输出或构造区无效');
  const issues:GeogebraIssue[]=[];
  const sources=collect(local[0].children,issues);
  if(issues.length||outputs.some(o=>!sources.get(o)?.command&&!sources.get(o)?.expression))throw new Error('工具内部构造或输出不完整');
  return {inputs,outputs,sources};
}

/** Resolve local labels and macro templates before producing any native definitions. */
export async function readGeogebra(bytes:Uint8Array,existingNames:readonly string[],existingTexts:readonly string[]=[],baseOnly=false){
  const {tags,scripts,macros,macroError,screen,viewTags}=await ggbConstruction(bytes);
  const result=compileGgb(tags,macros,existingNames,existingTexts,baseOnly,screen,scripts,macroError);
  result.plan.view=readGgbView({name:'geogebra',attrs:{},children:viewTags},tags);
  return result;
}

export function compileGgb(tags:GgbTag[],macros:GgbTag[],existingNames:readonly string[]=[],existingTexts:readonly string[]=[],
    baseOnly=false,screen?:Record<string,string>,scripts=false,macroError?:string){
  const items:GeogebraItem[]=[],issues:GeogebraIssue[]=[],plan:GgbPlan={steps:[]};
  if(scripts)issues.push({label:'脚本或宏',reason:'已忽略, 未执行'});
  if(macroError)issues.push({label:'工具文件',reason:macroError});
  const main=collect(tags,issues),taken=new Set(existingNames);
  const catalog=new Map<string,GgbTag|null>(),templates=new Map<string,Tool>(),used=new Set<string>();
  for(const tag of macros){
    const key=tag.attrs.cmdName;
    if(key)catalog.set(key,catalog.has(key)?null:tag);
  }
  let suffix=1,nodes=0,calls=0,depth=0;
  function uniqueName(original?:string){
    if(original){
      try{
        checkPersonalName(original);
        if(!taken.has(original)){taken.add(original);return original;}
      }catch{/* Local display aliases may use different spelling from source references. */}
    }
    let name:string;
    do{name='Ggb'+suffix++;}while(taken.has(name)||main.has(name));
    taken.add(name);
    return name;
  }
  const hidden:Target={internal:true};
  function emit(parts:GgbRecipe[],targets:Target[]):GgbRef[]{
    if((nodes+=parts.length)>2048)throw new Error('展开后的构造超过 2048 项');
    const labels=targets.map(({internal,original})=>uniqueName(internal?undefined:original));
    const step:GgbNode[]=parts.map((raw,i)=>{
      const part=resolvePolySlots(raw,labels);
      const {source,original,internal}=targets[i];
      checkKind(source,part.kind);
      const label=labels[i],appearance=!internal&&readGgbStyle(source?.element,part.kind,screen);
      const show=appearance?appearance.visible:undefined;
      const initiallyUndefined=!internal&&source?.command?.attrs.name==='Intersect'&&part.kind==='点'&&
        hint(targets[i]).coords?.every(x=>x==='NaN');
      const {planes,cone,...recipe}=part;
      if(internal&&!recipe.carrier){delete recipe.alternate;delete recipe.hint;}
      return {...recipe,label,...initiallyUndefined&&{initiallyUndefined:true},...appearance&&{appearance},...!internal&&original!==label&&{originalLabel:original},
        ...internal?{internal:true,visible:false}:show===undefined?{}:{visible:show}};
    });
    plan.steps.push(step);
    for(const node of step){
      if(node.internal)continue;
      const {label,kind,originalLabel,part,body}=node;
      const command=label+'='+(part?step[0].label+'.'+part:body);
      items.push({label,kind,command,...originalLabel&&{originalLabel}});
    }
    const bisectors=step.length===2&&step.every(n=>n.internal&&n.body.startsWith('AngleBisector('));
    return step.map((node,i)=>({...hint(targets[i]),kind:node.kind,label:node.label,vertices:node.vertices,
      planes:parts[i].planes,cone:parts[i].cone,region:node.region,listKind:node.listKind,parameter:node.parameter,...bisectors&&{sibling:step[1-i].label}}));
  }

  const helper=(recipe:GgbRecipe)=>emit([recipe],[hidden])[0];

  // Every call owns its bindings and evaluation cache. Only immutable templates
  // are shared. A caller never sees a callee's private labels.
  function scope(sources:Map<string,Source>,bindings:Map<string,GgbRef>,exposed:Map<string,Target>,stack:string[]){
    const complete=new Map(bindings),pending=new Set<string>(),failed=new Map<string,string>();
    function target(name:string):Target{
      if(!name)return hidden;
      return exposed.get(name)??{original:name,source:sources.get(name),internal:sources!==main};
    }
    function lookup(key:string):GgbRef|undefined{
      if(sources.has(key)||bindings.has(key)){
        try{return resolve(key);}
        catch(error){throw new Error('所需的 GGB 输入缺失或无法转换 '+key+' - '+reason(error));}
      }
      if(key==='space'||key==='xOyPlane')return {label:key,kind:key==='space'?'空间':'轴平面'};
      if(/^[+.\d-]/.test(key)){
        try{return {kind:'常数',label:decimal(key)};}catch{/* A compound expression can begin with a digit. */}
      }
    }
    function argument(key:string):GgbRef{
      return lookup(key)??ggbTuple(key,lookup,helper)??inlineArgument(key,lookup,helper,
        (name,args)=>catalog.has(name)?invoke(name,args,[hidden])[0]:
          emit(recipes(name,args,[hidden],[''],helper),[hidden])[0]);
    }
    function invoke(name:string,inputs:GgbRef[],targets:Target[]){
      used.add(name);
      if(stack.includes(name)||stack.length>=16||++calls>512)throw new Error('自定义工具递归或调用数量超限');
      const tag=catalog.get(name);
      if(!tag)throw new Error('自定义工具重名');
      let tool=templates.get(name);
      if(!tool){tool=template(tag);templates.set(name,tool);}
      if(inputs.length!==tool.inputs.length||targets.length!==tool.outputs.length)throw new Error('工具输入或输出数量不符');
      const params=new Map<string,GgbRef>(),exports=new Map<string,Target>();
      for(const [i,key] of tool.inputs.entries()){
        checkKind(tool.sources.get(key),inputs[i].kind);
        params.set(key,inputs[i]);
      }
      if(tool.outputs.length===1){
        const output=tool.sources.get(tool.outputs[0])!;
        const quadric=params.size===9&&!output.command&&output.element?.attrs.type==='quadric'&&!catalog.has('Determinant')?
          ninePointQuadric(output.expression?.attrs.exp,params):undefined;
        const native=quadric??attachmentMacro(tag,inputs,targets.map(hint),helper,catalog);
        if(native)return emit([native],targets);
      }
      tool.outputs.forEach((key,i)=>exports.set(key,targets[i]));
      const local=scope(tool.sources,params,exports,[...stack,name]);
      const before=plan.steps.length,first=items.length;
      try{
        const refs=tool.outputs.map(key=>local(key));
        refs.forEach((r,i)=>checkKind(tool.sources.get(tool.outputs[i]),r.kind));
        // A multi-output macro can contain nested unoriented bisectors. Keep
        // its observable branch identities when an entire point tuple is known.
        if(refs.length>1&&refs.length<=32&&plan.steps.slice(before).some(s=>s.some(n=>n.body.startsWith('AngleBisector(')))&&
          refs.every((r,i)=>r.kind==='点'&&!targets[i].internal&&
          r.coords?.length===4&&r.coords.every(x=>Number.isFinite(Number(x)))&&Number(r.coords[3])!==0)){
          const normals=plan.steps.slice(before).flat().filter(n=>n.internal&&n.sectionNormal).map(n=>n.label);
          (plan.pointGroups??=[]).push({after:plan.steps.length,normals,outputs:refs.map(r=>({label:r.label,hint:r.coords!}))});
        }
        return refs;
      }catch(error){
        plan.steps.length=before;
        items.length=first;
        throw error;
      }
    }
    function resolve(key:string):GgbRef{
      const value=complete.get(key);
      if(value)return value;
      if(failed.has(key))throw new Error(failed.get(key));
      const source=sources.get(key);
      if(!source||source.error)throw new Error(source?.error??'未找到输入 '+key);
      if(pending.has(key)||depth>=128)throw new Error('循环引用或依赖过深');
      const tag=source.command,outputs=tag?slots(tag,'output'):[key];
      if(tag?.attrs.name==='Intersect'&&outputs.length===4&&!outputs[2]&&!outputs[3])outputs.length=2;
      if(outputs.some(o=>o&&pending.has(o)))throw new Error('存在循环引用');
      for(const o of outputs)if(o)pending.add(o);
      depth++;
      try{
        const targets=outputs.map(target);
        let results:GgbRef[];
        if(tag){
          const name=tag.attrs.name;
          if(!name)throw new Error('缺少命令名称');
          const params=slots(tag,'input');
          if(stack.length&&params.length===1&&(name==='Point'||name==='PointIn'))
            throw new Error('工具内部附着点缺少独立路径参数');
          const formula=!catalog.has(name)&&ggbParametric(name,params,lookup,helper);
          if(formula){
            if(targets.length!==1)throw new Error('表达式只允许一个输出');
            results=emit([formula],targets);
          }else if(catalog.has(name)){
            const args=params.map(argument);
            try{results=invoke(name,args,targets);}
            catch(e){throw new Error('自定义工具 '+name.slice(0,64)+' - '+reason(e));}
          }else results=emit(recipes(name,params.map(argument),targets,outputs,helper),targets);
        }else{
          const type=(source.element?.attrs.type??source.expression?.attrs.type??'').toLowerCase();
          const exp=source.expression?.attrs.exp;
          const formula=exp&&!source.element?.children.some(t=>t.name==='slider')?
            ggbExpression(type,exp,lookup,helper,key):undefined;
          const recipe=formula??independent(source);
          // Keep source decimals verbatim. Only independent affine pairs
          // acquire the xy constraint. Never detach a formula from its inputs.
          if(exp&&recipe.kind==='点'&&(type==='point'||!type)&&/^\(\s*[-+.0-9eE]+\s*,\s*[-+.0-9eE]+\s*\)$/.test(exp.trim()))
            recipe.xy=exp.trim().slice(1,-1).split(',').map(decimal) as [string,string];
          results=emit([recipe],targets);
        }
        for(const [i,o] of outputs.entries())if(o)complete.set(o,results[i]);
        return complete.get(key)!;
      }catch(error){
        for(const o of outputs)if(o)failed.set(o,reason(error));
        throw error;
      }finally{
        depth--;
        for(const o of outputs)pending.delete(o);
      }
    }
    return resolve;
  }
  const resolve=scope(main,new Map(),new Map(),[]);
  const textNames=new Set(existingTexts);
  // A separate retry can recover the base solid after a slow exact calculation.
  // Restrict the requested roots, never the steps required to build a root.
  const skipped:string[]=[];
  for(const key of main.keys()){
    try{
      const source=main.get(key)!;
      if(baseOnly&&source.command){
        const name=source.command.attrs.name;
        if(catalog.has(name)||name!=='Pyramid'&&name!=='Polygon'){
          skipped.push(key);
          continue;
        }
      }
      if(!source.command&&!source.error&&source.element?.attrs.type==='text'){
        const texts=plan.pageTexts??=[];
        if(texts.length+existingTexts.length>=pageTextLimit)throw new Error('已达到页面文本数量上限');
        const text=ggbPageText(source.element,source.expression,texts.length,screen,name=>main.has(name)?resolve(name):undefined);
        let label=key,n=1;
        while(textNames.has(label)||taken.has(label)||label!==key&&main.has(label))label=key+'_'+n++;
        taken.add(label);
        textNames.add(label);
        texts.push({...text,name:label});
        items.push({label,kind:'文本',command:text.references?.length?'动态文本':'静态文本',...label!==key&&{originalLabel:key}});
      }else resolve(key);
    }catch(error){issues.push({label:key,reason:reason(error)});}
  }
  if(skipped.length){
    const included=new Set(items.map(i=>i.originalLabel??i.label));
    for(const label of skipped)if(!included.has(label))issues.push({label,reason:'不在基础构造的依赖中'});
  }
  return {items,issues,plan,tools:{defined:macros.length,used:used.size,calls}};
}
