import assert from 'node:assert/strict';
import {test} from 'node:test';
import {OrthographicCamera,PerspectiveCamera,Vector3,WebGLCoordinateSystem,WebGPUCoordinateSystem} from 'three/webgpu';
import {attachPointInteraction} from '../src/index.ts';

// Exercise the actual pointerdown handler with Three's projection matrices.
// The fake canvas only supplies the DOM methods used by this handler.
class Canvas extends EventTarget {
  getBoundingClientRect(){return {left:0,top:0,width:200,height:200};}
  setPointerCapture(id){this.captured=id;}
  hasPointerCapture(id){return this.captured===id;}
  releasePointerCapture(){this.captured=undefined;}
}
function clickPoint(camera,position,{points,apex}={}){
  const canvas=new Canvas(),controls={enabled:true},selected=[];
  const point={id:'P',label:'P',position,color:'#000',draggable:false,...apex&&{draggable:true,attached:true,specialApex:true}};
  const previous=globalThis.window;
  globalThis.window=new EventTarget();
  const stop=attachPointInteraction({
    canvas,camera,controls,points:()=>points??[point],mode:()=> 'horizontal',
    ...apex&&{apexDrag:(_point,project)=>{apex(project);return ()=>undefined;}},
    select:id=>selected.push(id),toggle(){},begin(){},move(){},end(){},error:assert.fail,
  });
  try{
    const ndc=new Vector3(...position).project(camera);
    const event=new Event('pointerdown',{cancelable:true});
    Object.assign(event,{pointerId:1,button:0,clientX:(ndc.x+1)*100,clientY:(1-ndc.y)*100});
    canvas.dispatchEvent(event);
    return {selected,blocked:event.defaultPrevented,captured:canvas.captured};
  }finally{
    stop();
    if(previous===undefined)delete globalThis.window;
    else globalThis.window=previous;
  }
}
for(const [name,create] of [
  ['perspective',()=>new PerspectiveCamera(60,1,1,10)],
  ['orthographic',()=>new OrthographicCamera(-1,1,1,-1,1,10)],
]){
  for(const [api,coordinateSystem] of [['WebGPU',WebGPUCoordinateSystem],['WebGL',WebGLCoordinateSystem]]){
    for(const [region,z,visible] of [['before near plane',-.75,false],['inside frustum',-2,true],['beyond far plane',-11,false]]){
      test(`${api} ${name}: ${region}`,()=>{
        const camera=create();
        camera.coordinateSystem=coordinateSystem;
        camera.updateProjectionMatrix();
        camera.updateMatrixWorld();
        const result=clickPoint(camera,[0,0,z]);
        assert.deepEqual(result,{selected:visible?['P']:[],blocked:visible,captured:visible?1:undefined});
      });
    }
  }
}

test('WebGPU overlapping projected points: clipped point cannot steal selection',()=>{
  const camera=new PerspectiveCamera(60,1,1,10);
  camera.coordinateSystem=WebGPUCoordinateSystem;
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  const points=[
    {id:'hidden',label:'hidden',position:[0,0,-.75],color:'#000'},
    {id:'visible',label:'visible',position:[0,0,-2],color:'#000'},
  ];
  assert.deepEqual(clickPoint(camera,[0,0,-2],{points}).selected,['visible']);
});

for(const [api,coordinateSystem] of [['WebGPU',WebGPUCoordinateSystem],['WebGL',WebGLCoordinateSystem]]){
  test(`${api} apex drag projection excludes clipped candidates`,()=>{
    const camera=new PerspectiveCamera(60,1,1,10);
    camera.coordinateSystem=coordinateSystem;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    let observed;
    clickPoint(camera,[0,0,-2],{apex:project=>{
      observed=[project([0,0,-.75]),project([0,0,-2]),project([0,0,-11])];
    }});
    assert.deepEqual(observed,[undefined,[0,0],undefined]);
  });
}
