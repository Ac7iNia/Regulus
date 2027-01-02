import type {CameraState,DrawingView} from '@projective3d/contracts';
import type {decodeDrawing} from '@projective3d/document';
import type {CameraWindow} from './workspaceCameras';
import type {WorkspaceLayout} from './workspaceLayout';

export type FileView=NonNullable<ReturnType<typeof decodeDrawing>['view']>;
export type SavedViews=NonNullable<FileView['workspace']>;
export const maxExtraCameras=8;
export const maxPlaneWindows=96;
export type ViewLayout=Pick<WorkspaceLayout,'arrangement'|'view'|'dockTree'|'desktop'>;
type ViewExtras=Pick<SavedViews,'bookmarks'|'pinnedObjects'|'localHidden'|'algebra'|'algebraActive'|'mainGuideHidden'|'lineSpace'|'sphereSpace'|'dependencies'|'projectiveBall'|'infinityView'>;

// Capture at save time, including a pose pending renderer initialization.
// The viewport's cameraState() masks temporary off-box point navigation.
export function captureViews(layout:ViewLayout,active:string,cameras:readonly CameraWindow[],
  planes:SavedViews['planes'],pose:(id:string)=>CameraState|undefined,extras:ViewExtras={}):SavedViews{
  const live=active==='dependencies'&&!!extras.dependencies||
    active==='projective-ball'&&!!extras.projectiveBall||
    active==='sphere-space'&&!!extras.sphereSpace&&!extras.sphereSpace.closed||
    active==='line-space'&&!!extras.lineSpace&&!extras.lineSpace.closed||cameras.some(c=>!c.closed&&c.id===active)||planes.some(p=>!p.closed&&'plane-'+p.id===active);
  const sphere=extras.sphereSpace;
  const camera=sphere&&!sphere.closed?pose('sphere-space'):undefined;
  // The session retains deleted plane masks for undo. Only export masks
  // belonging to the bounded window list, including its closed records.
  let localHidden:SavedViews['localHidden'];
  if(extras.localHidden?.length){
    const owners=new Set(['view',...cameras.map(c=>c.id),...planes.map(p=>'plane-'+p.id)]);
    localHidden=extras.localHidden.filter(row=>owners.has(row.id));
  }
  return {
    active:live?active:'view',arrangement:layout.arrangement??'windows',main:layout.view,
    ...(layout.desktop&&{desktop:layout.desktop}),
    ...(layout.dockTree&&{dockTree:layout.dockTree}),
    ...(extras.lineSpace&&{lineSpace:extras.lineSpace}),
    ...(sphere&&{sphereSpace:camera?{...sphere,camera}:sphere}),
    ...(extras.dependencies&&{dependencies:true}),
    ...(extras.projectiveBall&&{projectiveBall:true}),
    ...(extras.infinityView&&{infinityView:extras.infinityView}),
    ...(extras.algebra!==undefined&&{algebra:extras.algebra}),
    ...(extras.algebra&&extras.algebraActive&&{algebraActive:true}),
    ...(extras.bookmarks?.length&&{bookmarks:extras.bookmarks}),
    ...(extras.pinnedObjects?.length&&{pinnedObjects:extras.pinnedObjects}),
    ...(localHidden?.length&&{localHidden}),
    ...extras.mainGuideHidden&&{mainGuideHidden:true},
    cameras:cameras.map(({id,title,projection,camera,rect,closed,hidden,environment})=>({
      id,projection:projection??'perspective',rect,camera:closed?camera:pose(id)??camera,
      ...title!=='3D 视图 '+id.slice(7)&&{name:title},...closed&&{closed},...hidden&&{hidden},...environment&&{environment}
    })),
    planes
  };
}

export function restoreViews(view?:DrawingView){
  const saved=(view as FileView|undefined)?.workspace;
  return {
    active:saved?.active??'view',
    layout:saved?{arrangement:saved.arrangement,view:saved.main,...(saved.desktop&&{desktop:saved.desktop}),...(saved.dockTree&&{dockTree:saved.dockTree})}:undefined,
    ...(saved?.bookmarks&&{bookmarks:saved.bookmarks}),
    ...(saved?.pinnedObjects?.length&&{pinnedObjects:saved.pinnedObjects}),
    ...(saved?.localHidden&&{localHidden:saved.localHidden}),
    ...(saved?.lineSpace&&{lineSpace:saved.lineSpace}),
    ...(saved?.sphereSpace&&{sphereSpace:saved.sphereSpace}),
    ...(saved?.dependencies&&{dependencies:true}),
    ...(saved?.projectiveBall&&{projectiveBall:true}),
    ...(saved?.infinityView&&{infinityView:saved.infinityView}),
    ...(saved?.algebra!==undefined&&{algebra:saved.algebra}),
    ...(saved?.algebraActive&&{algebraActive:true}),
    ...saved?.mainGuideHidden&&{mainGuideHidden:true},
    cameras:saved?.cameras.map(({name,...c})=>({...c,title:name??'3D 视图 '+c.id.slice(7)}))??[],
    planes:saved?.planes
  };
}

// A legacy file with no view can borrow the main camera, but must never
// inherit the other file's cameras, carrier IDs, active tab or arithmetic policy.
export function mainView({options,grouped,camera}:FileView):DrawingView{
  const {precisionMode,odeSolver,requireDD,allowNumericFallback,...display}=options;
  return {options:display,grouped,camera};
}
