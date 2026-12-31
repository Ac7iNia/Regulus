import type {ToolDescriptor} from '@projective3d/library';

// Only the primary descriptor of each overload is shown on the toolbar.
// Each stored tool calls the exact kernel operation with the same stable id.
export const angleTools:readonly ToolDescriptor[]=[
  {id:'Angle',command:'Angle',label:'测量角度',kind:'scalar',group:'numeric',inputs:['point','point','point'],
    description:'选三点测量以第二点为顶点的角, 或按点-棱-点的顺序测量二面角. 也可选两个向量. 直接选择两条线, 两个面或一线一面时取较小夹角.'},
  {id:'AnglePointLinePoint',command:'Angle',label:'二面角(点-线-点)',kind:'scalar',group:'command',inputs:['point','line','point'],
    description:'先选棱外一点, 再选棱和另一半平面内的一点. 二面角范围为 0 至 180 度.'},
  {id:'AngleLines',command:'Angle',label:'两线夹角',kind:'scalar',group:'command',inputs:['line','line'],
    description:'测量两条实载线的较小夹角, 允许异面线.'},
  {id:'AngleLinePlane',command:'Angle',label:'线面夹角',kind:'scalar',group:'command',inputs:['line','plane'],
    description:'测量实载线与实平面的夹角.'},
  {id:'AnglePlanes',command:'Angle',label:'两面夹角',kind:'scalar',group:'command',inputs:['plane','plane'],
    description:'测量两个实平面的较小夹角.'},
  {id:'AngleVectors',command:'Angle',label:'向量夹角',kind:'scalar',group:'command',inputs:['vector','vector'],
    description:'测量两个非零实向量的夹角, 范围为 0 至 180 度.'},
  {id:'DihedralAngle',command:'DihedralAngle',label:'二面角(四点)',kind:'scalar',group:'command',inputs:['point','point','point','point'],
    description:'先选棱上两点, 再在两个半平面内各选一点. 角度范围为 0 至 180 度.'}
];

const inner=['内角平分线','外角平分线'],smaller=['较小角平分线','补角平分线'];
const planes=['较小角平分面','补角平分面'];
export const bisectorTools:readonly ToolDescriptor[]=[
  {id:'AngleBisector',command:'AngleBisector',label:'角平分线',kind:'line',group:'line',
    inputs:['point','point','point'],scalars:1,branches:inner,
    description:'选择三个不共线的点, 第二点为顶点. 也可选两条相交载线. 可作一条或两条平分线.'},
  {id:'AngleBisectorLines',command:'AngleBisector',label:'角平分线(两线)',kind:'line',group:'command',
    inputs:['line','line'],scalars:1,branches:smaller,
    description:'平分两条相交实载线所成的较小角及其补角. 线段和射线取整条载线.'},
  {id:'AngleBisectorPlane',command:'AngleBisectorPlane',label:'角平分面',kind:'plane',group:'plane',defaultRegion:'full',
    inputs:['plane','plane'],scalars:1,branches:planes,
    description:'选择两个相交平面, 或先选棱上两点, 再在两个半平面内各选一点. 可作一个或两个平分面.'},
  {id:'AngleBisectorPlanePoints',command:'AngleBisectorPlane',label:'角平分面(四点)',kind:'plane',group:'command',defaultRegion:'full',
    inputs:['point','point','point','point'],scalars:1,branches:['内角平分面','外角平分面'],
    description:'先选棱上两点, 再在两个半平面内各选一点, 四点须不共面.'}
];

export const axisCircle:ToolDescriptor={
  id:'CircleAxisPoint',command:'Circle',label:'圆(轴与一点)',kind:'circle',group:'circle',inputs:['line','point'],
  description:'选择轴线和轴外一点. 圆心为点到载线的垂足, 所在平面垂直于轴线.'
};
