// Stable IDs are shared by toolbar preferences, the active tool and its window.
export const mapToolTitle={
  MapCreate:'直射变换',
  CorrelationCreate:'对射变换',
  CorrespondenceCreate:'对应与对合',
  KleinCreate:'Klein 直线变换'
} as const;
export type MapTool=keyof typeof mapToolTitle;

function entry(id:MapTool,signature:string,description:string){
  return {id,group:id==='KleinCreate'?'lineGeometry':'projective',label:mapToolTitle[id],signature,description};
}
export const mapTools=[
  entry('MapCreate','[矩阵] / [对应元素] / [中心与轴] / [曲线或曲面]','构造保持点, 直线和平面类型的变换, 或用已有变换求像.'),
  entry('CorrelationCreate','[矩阵] / [点面] × 5 / [二次曲线或曲面] / [线性线丛] / [扭三次曲线]','构造空间点面相关, 配极或零配极. 平面配极使点与直线互换.'),
  entry('CorrespondenceCreate','[元素对] / [载体] / [系数矩阵]','构造点列或束之间的对应, 载体上的对合或双齐次代数对应.'),
  entry('KleinCreate','[直射变换 / 对射变换] / [四阶或六阶矩阵]','构造直线空间的变换或反求诱导它的空间变换.')
];
