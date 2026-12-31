import type {ConstructionDefinition as Definition,LibraryImport} from '@projective3d/contracts';
import type {SessionState} from '@projective3d/document';
import {automaticName,BASIC_IMPORT} from '@projective3d/basic';
import {TETRA_IMPORT} from '@projective3d/basic/tetrahedron';
import {sameLibrary} from '@projective3d/library';
import type {MathDraft,MathInputHandle} from './MathInput';
import {stepBack,type PersonalChoice,type ToolDraft} from './personalSelection.ts';
import {descriptor,hasLibrary} from './toolkit.ts';
import {centerPicker} from './toolShelf.ts';
import {polarityPicker} from './polarity.ts';
import {nextInputs,preferredMode,rememberMode,repeatOptions,type ToolMode} from './toolRepeat.ts';
import {selectObject} from './selectionIds.ts';
import {sphericalTool} from './sphericalConstruction.ts';

// Delay releasing names until commit so staged points can still be picked and referenced.
export function toolOutput(definitions:readonly Definition[],unnamed:boolean){
  return unnamed?definitions.map(d=>d.internal?d:{...d,name:'',preferName:true as const}):definitions;
}

// The draft belongs to a drawing pane, not to the last camera that received
// focus. It never enters a drawing, a layout preset or the undo stack.
export class ViewToolState {
  draft:ToolDraft={tool:null,inputs:[],points:[]};
  mode:ToolMode='once';
  private carried=0;
  unnamed=false;
  output(definitions:readonly Definition[]){return toolOutput(definitions,this.unnamed);}
  snapping=true;
  // Ctrl picks are references, never construction inputs or document selection.
  // A lone selection from before tool activation may still seed a foot or focus.
  private initialSelection:readonly string[]=[];
  preselected:readonly string[]=[];
  // Repeat a method in this view without carrying any input IDs or values.
  readonly recentMethods=new Map<string,string>();
  initialMethod?:string;
  confirmSphere=false;
  references:readonly string[]=[];
  get snapSelection(){return this.references.length?this.references:this.initialSelection;}
  toggleReference(id:string){
    this.preselected=[];
    this.initialSelection=[];
    this.references=selectObject(this.references,id,true);
  }
  helpers=false;
  sphereId?:string;
  sphereGrid?:boolean;
  parameterTool:string|null=null;
  toolParameter='1';
  mapParameters:string[]=[];
  parameterInputs:Array<MathInputHandle|null>=[];
  parameterDrafts=new Map<string,MathDraft[]>();

  start(tool:string|null,personal?:PersonalChoice,selection:readonly string[]=[]){
    this.initialMethod=undefined;
    this.confirmSphere=false;
    this.preselected=selection;
    this.initialSelection=selection;
    this.references=[];
    if(tool!==this.draft.tool){this.snapping=true;this.helpers=false;}
    this.mode=preferredMode(tool);
    this.resetDraft(tool,personal,[]);
  }

  private resetDraft(tool:string|null,personal:PersonalChoice|undefined,inputs:Definition[]){
    this.carried=inputs.length;
    this.draft={tool,personal,inputs,points:[]};
    this.parameterTool=null;
    this.toolParameter='1';
    this.mapParameters=[];
    this.parameterInputs=[];
    this.parameterDrafts.clear();
  }

  setMode(mode:ToolMode,remember=true){
    const d=this.draft;
    if(!d.tool||this.parameterTool||mode===this.mode||!repeatOptions(d.tool).modes.includes(mode))return false;
    // Drop only untouched, automatic picks when starting independent
    // constructions. Once a user has added a pick, finish that draft as-is.
    if((mode==='once'||mode==='repeat')&&this.carried&&this.carried===d.inputs.length&&!d.anchor){
      d.inputs=[];
      this.carried=0;
    }
    this.mode=mode;
    if(remember)rememberMode(d.tool,mode);
    return true;
  }

  // Called only after the entire document transaction succeeded. Staged
  // input IDs now name real objects and are never submitted a second time.
  advance(inputs:readonly Definition[]){
    const {tool,personal}=this.draft,mode=this.mode;
    if(!tool||mode==='once')return false;
    this.references=[];
    this.preselected=[];
    this.resetDraft(tool,personal,nextInputs(tool,mode,inputs));
    return true;
  }

  back(){
    stepBack(this.draft);
    this.carried=Math.min(this.carried,this.draft.inputs.length);
  }
}

type SphereState=Pick<SessionState,'definitions'|'results'|'pending'|'error'>;
export function usableSphere(state:SphereState,id:string){
  const result=state.results.get(id);
  const ball=result?.status==='valid'&&result.sphere;
  return !state.pending&&!state.error&&!!ball&&ball.radius>0&&Number.isFinite(ball.radius)&&ball.center.every(Number.isFinite);
}
export class ViewTools {
  private slots=new Map<string,ViewToolState>();
  // Created frames can be reused in another camera in this drawing. Only
  // the camera's active mode belongs to its slot. Neither enters frameId.
  private sphereIds=new Set<string>();
  linked?:string;

  rememberSphere(id:string){this.sphereIds.add(id);}
  sphereFrames(state:SphereState,current?:string){
    if(!this.sphereIds.size)return {current:undefined,choices:[]};
    const choices=state.definitions.filter(d=>d.kind==='sphere'&&!d.internal&&this.sphereIds.has(d.id))
      .map(({id,name})=>({id,name,disabled:!usableSphere(state,id)}));
    return {current:choices.find(d=>d.id===current)?.id,choices};
  }

  local(id:string){
    let slot=this.slots.get(id);
    if(!slot){slot=new ViewToolState();this.slots.set(id,slot);}
    return slot;
  }
  // Linking temporarily routes picks to one owner. The other panes keep
  // their drafts intact, including staged points and unsubmitted formulas.
  owner(id:string){return this.linked??id;}
  link(id:string){
    const slot=this.slots.get(id);
    this.linked=this.linked===id||!slot?.draft.tool||slot.parameterTool?undefined:id;
  }
  clear(){
    for(const slot of this.slots.values())slot.start(null);
    this.linked=undefined;
    this.sphereIds.clear();
    this.slots.clear();
  }
  points(){
    return [...this.slots.values()].flatMap(slot=>slot.draft.points);
  }
  // Only the pane being closed and drafts whose references disappeared
  // are discarded. Reusing a window number never revives its previous tool.
  reconcile(ids:readonly string[],definitions:readonly Definition[],imports:readonly LibraryImport[]|undefined,frameId?:string){
    let changed=false;
    const open=new Set(ids);
    for(const [key,slot] of this.slots)if(!open.has(key)){
      slot.start(null);
      this.slots.delete(key);
      changed=true;
    }
    if(this.linked&&(!open.has(this.linked)||open.size===1)){this.linked=undefined;changed=true;}
    if(this.sphereIds.size){
      const live=new Set(definitions.filter(d=>d.kind==='sphere'&&!d.internal).map(d=>d.id));
      for(const id of this.sphereIds)if(!live.has(id)){
        this.sphereIds.delete(id);changed=true;
      }
    }
    for(const [key,slot] of this.slots){
      if(!slot.sphereId||definitions.some(d=>d.kind==='sphere'&&!d.internal&&d.id===slot.sphereId))continue;
      slot.sphereId=undefined;
      slot.sphereGrid=undefined;
      if(sphericalTool(slot.draft.tool)){
        slot.start(null);
        if(this.linked===key)this.linked=undefined;
      }
      changed=true;
    }
    if(![...this.slots.values()].some(s=>s.draft.tool))return changed;
    const live=new Map(definitions.map(d=>[d.id,d]));
    const used=new Set(definitions.map(d=>d.name));
    if(frameId)for(const name of 'ABCDV')used.add(name);
    const reserved=[...definitions,...this.points()];
    for(const [id,slot] of this.slots){
      const {tool,personal,inputs,points}=slot.draft;
      if(!tool)continue;
      if(slot.references.some(key=>live.get(key)?.kind!=='point')){
        slot.references=slot.references.filter(key=>live.get(key)?.kind==='point');
        changed=true;
      }
      const library=personal?.tool.library??(tool===centerPicker.id?TETRA_IMPORT:descriptor(tool)?.library??BASIC_IMPORT);
      const enabled=tool==='Polarity'?!!polarityPicker(imports,id.startsWith('plane-')):hasLibrary(imports,library);
      const parameterLibrary=slot.parameterTool&&descriptor(slot.parameterTool)?.library;
      const staged=new Map(points.map(p=>[p.id,p]));
      if(!enabled||personal?.overloads?.some(t=>!hasLibrary(imports,t.library))||parameterLibrary&&!hasLibrary(imports,parameterLibrary)||
          slot.parameterTool?.startsWith('Bary')&&inputs[0]?.id!==frameId||
          inputs.some(p=>(staged.get(p.id)??live.get(p.id))?.kind!==p.kind)||
          points.some(p=>live.has(p.id)||!imports?.some(i=>sameLibrary(p.tool,i))||
            p.inputs.some(key=>!live.has(key)&&!staged.has(key)))){
        slot.start(null);
        if(this.linked===id)this.linked=undefined;
        changed=true;
        continue;
      }
      // Another view can commit a point with the same automatic name before
      // this tool is finished. Rename the temporary point, keeping its ID.
      for(const [i,p] of points.entries()){
        if(used.has(p.name)){
          const renamed={...p,name:automaticName(p.kind,reserved,frameId)};
          points[i]=renamed;staged.set(p.id,renamed);reserved.push(renamed);
          changed=true;
        }
        used.add(points[i].name);
      }
      for(const [i,p] of inputs.entries()){
        const current=staged.get(p.id)??live.get(p.id)!;
        if(current!==p){inputs[i]=current;changed=true;}
      }
    }
    return changed;
  }
}
