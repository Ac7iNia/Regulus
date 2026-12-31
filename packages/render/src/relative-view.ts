import {Matrix4} from 'three/webgpu';
import {context,uniform} from 'three/tsl';

// Only conventional single-object surfaces and curve strokes opt in.
// Combining the two translations in JS preserves millimetre displacements
// before the final view-space matrix is packed into a Float32 uniform.
// Do not change the renderer default for instanced point/line shaders.
const modelViewMatrix=uniform(new Matrix4()).onObjectUpdate(({object,camera})=>{
  if(!object||!camera)return;
  const matrix=object.modelViewMatrix.multiplyMatrices(camera.matrixWorldInverse,object.matrixWorld);
  // Subtract the eye before rotation. Rotating two ~2^30 translations
  // separately can erase several bits even in the CPU's f64 arithmetic.
  const a=object.matrixWorld.elements,b=camera.matrixWorld.elements,r=camera.matrixWorldInverse.elements;
  const x=a[12]-b[12],y=a[13]-b[13],z=a[14]-b[14];
  return matrix.setPosition(r[0]*x+r[4]*y+r[8]*z,r[1]*x+r[5]*y+r[9]*z,r[2]*x+r[6]*y+r[10]*z);
});
export const relativeView=context({modelViewMatrix});
