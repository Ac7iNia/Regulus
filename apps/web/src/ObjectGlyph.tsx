import {clebschFolds,planeCurve,polygonMark,spaceCurve,surfacePatch,twistedCubic,planeCubic,ellipticQuartic} from './geometryMarks';
import type {DegreeType,ObjectType} from './objectTypes';

type BaseType=Exclude<ObjectType,DegreeType>;
const generalComplex='M2 19 10 3M6 21 18 3M14 21 22 5M2 9 21 15M3 5 22 11';
const system='M2 5C2 1 16 1 16 5S2 9 2 5Q8 12 2 19C2 22 10 23 14 21M16 5Q12 10 14 15M2 19Q7 15 13 17';
const paths:Record<BaseType,string>={
  metric:'M2 12a10 6 -26 1 0 20 -1a10 6 -26 1 0 -20 1M4 17 20 7M9 5l6 14',
  tensor:'M4 7h12v13H4zM4 7l4-4h12v13l-4 4M16 7l4-4M10 7v13M4 13h12',
  movingFrame:'M11 14V2m-3 3 3-3 3 3M11 14l11 4m-2-4 2 4-4 2M11 14 2 20m1-4-1 4h4',
  kleinQuadric:'M2 17 7 5 22 8 17 20Z M4.5 11Q11 16 19.5 14M14 6.5Q10 12 10 18.5',
  lineFamily:'M2 17 15 4M5 20 20 5M10 21 22 9',lineComplex:generalComplex,generalComplex,
  lineCongruence:'M3 3 21 7M3 17 21 21M7 4 5 17M17 6 19 20M7 4 19 20M17 6 5 17',
  specialComplex:'M2 12H22M3 4 9 20M9 3 15 21M15 4 21 20',
  quadraticComplex:'M3 20 9 4M9 20 15 4M15 20 21 4M2 7Q12 17 22 7M2 12Q12 22 22 12',
  lineStar:'M2 12H22M12 2V22M5 5 19 19M5 19 19 5M10 12a2 2 0 1 0 4 0a2 2 0 1 0-4 0',
  lineField:'M2 18 7 6H22L17 18ZM4 13 20 10M10 18 17 6M7 6 13 18',
  linePencil:'M2 5 22 19M2 12H22M2 19 22 5M10 12a2 2 0 1 0 4 0a2 2 0 1 0-4 0',
  regulus:'M3 4Q12 8 21 4M3 20Q12 16 21 20M3 4 13 18M9 6 17 19M15 6 21 20',
  emptyLines:'M4 12a8 8 0 1 0 16 0a8 8 0 1 0-16 0M3 21 21 3',
  lineSeries:'M3 21 19 3M7 21 14 3M12 21 9 3M17 21 4 3',lineSolutions:'M3 18 17 3M7 21 21 6',
  isoconjugation:'M12 2 2 17 14 22 22 17ZM12 2l2 20M6 14l3-3 3 3M9 11v6m7-7v6m-3-3 3 3 3-3',
  projectiveMap:'M1.5 7 8 4v15l-6.5-2Zm14-3L22 6v12l-6.5 2ZM7 12h10m-3-3 3 3-3 3',
  point:'M12 7.8a4.2 4.2 0 1 1 0 8.4 4.2 4.2 0 0 1 0-8.4Z',
  pointSet:'M7 5a3 3 0 1 1 0 6 3 3 0 0 1 0-6Zm10 5a3 3 0 1 1 0 6 3 3 0 0 1 0-6ZM7 15a2 2 0 1 1 0 4 2 2 0 0 1 0-4Z',
  line:'M1 21 23 3',
  segment:'M5 18 19 6M4 16a2 2 0 1 1 0 4 2 2 0 0 1 0-4ZM20 4a2 2 0 1 1 0 4 2 2 0 0 1 0-4Z',
  ray:'M5 18 22 3M4 16a2 2 0 1 1 0 4 2 2 0 0 1 0-4Z',
  vector:'M3 20 20 4m-8 1 8-1-1 8',
  plane:'M2 16 8 6l14 2-6 10Z',
  sphere:'M12 2a10 10 0 1 1 0 20 10 10 0 0 1 0-20ZM2 12c0 6 20 6 20 0',
  lieSphere:'M17 14a7.5 7.5 0 1 1-7-7.5M2 14c0 4.5 15 4.5 15 0M9.5 14 21 2.5h-6M21 2.5v6',
  liePoint:'M12 3a9 9 0 1 1-9 9M12 3a9 9 0 0 0-9 9M10 12a2 2 0 1 0 4 0a2 2 0 1 0-4 0',
  liePlane:'M2 17 8 9 22 12 16 20ZM12 14V2m-3 3 3-3 3 3',
  lieInfinity:'M2 12C2 5 8 5 12 12S22 19 22 12 16 5 12 12 2 19 2 12Z',
  quadricSystem:system+'M16 21l2-6 2 6 2-6',
  quadricPencil:system+'M17 17l3-2v7',
  quadricNet:system+'M17 17c0-3 5-3 5 0l-5 5h5',
  quadricWeb:system+'M17 15h5l-3 3q4 0 3 3-1 2-5 0',
  sphereFamily:'M12 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0a5 5 0 1 0 10 0 5 5 0 1 0-10 0M12 4a8 8 0 1 1 0 16 8 8 0 1 1 0-16',
  spherePencil:'M12 3a9 9 0 1 1 0 18 9 9 0 1 1 0-18M12 9a6 6 0 1 1 0 12 6 6 0 1 1 0-12M3 21h18',
  sphereSeries:'M4 12h16M2 12a6 6 0 1 1 12 0 6 6 0 1 1-12 0M10 12a6 6 0 1 1 12 0 6 6 0 1 1-12 0',
  sphereCongruence:'M6 8a6 6 0 1 1 12 0 6 6 0 1 1-12 0M2 15a6 6 0 1 1 12 0 6 6 0 1 1-12 0M10 15a6 6 0 1 1 12 0 6 6 0 1 1-12 0',
  sphereComplex:'M2 12a10 10 0 1 1 20 0 10 10 0 1 1-20 0M2 12a10 4 0 1 0 20 0 10 4 0 1 0-20 0M12 2a4 10 0 1 0 0 20 4 10 0 1 0 0-20',
  specialSphereComplex:'M10 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0M10 12a6 6 0 1 0 12 0 6 6 0 1 0-12 0M10 2v20',
  finiteSpheres:'M2 15a6 6 0 1 1 12 0 6 6 0 1 1-12 0M14 7a4 4 0 1 1 8 0 4 4 0 1 1-8 0',
  emptySpheres:'M3 12a9 9 0 1 1 18 0 9 9 0 1 1-18 0M3 12c0 5 18 5 18 0M3 21 21 3',
  allSpheres:'M2 12a10 10 0 1 1 20 0 10 10 0 1 1-20 0M6 12a6 6 0 1 1 12 0 6 6 0 1 1-12 0M2 12c0 6 20 6 20 0',
  dupinCyclide:'M2 12C2 4 8 1 13 5S22 7 22 12 18 17 13 19 2 20 2 12ZM6.5 12C8 8 14 9 17.5 12 14 15 8 16 6.5 12ZM9 4C4 4 2 10 6.5 12M9 20C4 20 2 14 6.5 12M18 7Q15 8 17.5 12',
  imaginarySphere:'M12 2a10 10 0 1 1 0 20 10 10 0 0 1 0-20ZM2 12c0 6 20 6 20 0',
  ellipsoid:'M12 5a10 7 0 1 1 0 14 10 7 0 0 1 0-14ZM2 12c0 4.5 20 4.5 20 0',
  quadric:'M4 5c0-4 16-4 16 0s-16 4-16 0Zm0 0q7 7 0 14c0 4 16 4 16 0Q13 12 20 5',
  twoSheetHyperboloid:'M4 4c0-3 16-3 16 0s-16 3-16 0ZM4 4q8 11 16 0M4 20c0-3 16-3 16 0s-16 3-16 0ZM4 20q8-11 16 0',
  ellipticParaboloid:'M3 6c0-4 18-4 18 0s-18 4-18 0ZM3 6c1 19 17 19 18 0M6.2 13.5c2 3.2 9.6 3.2 11.6 0',
  hyperbolicParaboloid:'M2.1 11.3C4.6 22.8 11.6 23.4 16.8 19.5C18.9 14.3 20.1 9.5 21 6.3M2.1 11.3C3.4 3.4 5.3 1.4 7.1 2C9.2 2.7 11.3 10.1 15 10C17.7 9.9 19.8 6.8 21.4 6.1C22 5.9 22.3 6.7 22.3 8C21.3 8.8 20.3 9.4 19.6 9.8M5.7 2.4Q13.1 16.9 21 6.3M9.8 22Q11.2 14.5 13.9 10',
  quadricCone:'M5 4c0-2.5 14-2.5 14 0s-14 2.5-14 0ZM5 20c0-2.5 14-2.5 14 0s-14 2.5-14 0ZM5 4 19 20M19 4 5 20',
  ellipticCylinder:'M5 5c0-3 14-3 14 0s-14 3-14 0ZM5 5V19c0 3 14 3 14 0V5',
  parabolicCylinder:'M2 19Q7.5 9 13 19M11 13Q16.5 3 22 13M2 19 11 13M13 19 22 13M7.5 14 16.5 8',
  hyperbolicCylinder:'M3 5Q9.5 12 3 19L7.5 17Q12.5 12 7.5 7ZM21 5Q14.5 12 21 19L16.5 17Q11.5 12 16.5 7Z',
  planePair:'M9 16L15 9M9 16V8L15 2V9M9 16L2 15L8 8H9M9 16L16 17L22 10L15 9M9 16V22L13.5 16.6',
  doublePlane:'M2 16 7 6H19L14 16ZM5 19 10 9H22L17 19Z',
  realLineQuadric:'M4 20 20 4M6.5 7.5a8 8 0 0 1 4-2M17.5 16.5a8 8 0 0 1-4 2',
  isolatedPointQuadric:'M12 3a9 9 0 0 1 6 2.3M21 12a9 9 0 0 1-2.3 6M12 21a9 9 0 0 1-6-2.3M3 12a9 9 0 0 1 2.3-6M10.5 12a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0-3 0',
  imaginaryQuadric:'M12 5a10 7 0 1 1 0 14 10 7 0 0 1 0-14ZM2 12c0 4.5 20 4.5 20 0',
  circle:'M12 2a10 10 0 1 1 0 20 10 10 0 0 1 0-20Z',
  conic:'M3 17a10.3 6.2 -29 1 1 18-10 10.3 6.2 -29 1 1-18 10Z',
  ellipse:'M2 12a10 6.4 0 1 1 20 0 10 6.4 0 0 1-20 0Z',
  hyperbola:'M2 3C11 10 11 14 2 21M22 3C13 10 13 14 22 21',
  parabola:'M2 4Q12 37 22 4',
  imaginaryCircle:'M12 2a10 10 0 1 1 0 20 10 10 0 0 1 0-20Z',
  imaginaryEllipse:'M2 12a10 6.4 0 1 1 20 0 10 6.4 0 0 1-20 0Z',
  intersectingLines:'M3 4 21 20M3 20 21 4',
  parallelLines:'M2 16 16 2M8 22 22 8',
  idealLinePair:'M2 20 22 7M2 4H6M10 4H14M18 4H22',
  doubleLine:'M2 19 19 2M5 22 22 5',
  doubleIdealLine:'M2 10H22M2 14H22',
  isolatedPointConic:'M10.5 12a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0M2 12Q2 6 9 6M15 18Q22 18 22 12',
  idealPointConic:'M10.5 5a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0M2 5H7M17 5H22M3 20 9 10M21 20 15 10',
  idealConic:'M2 5H6M10 5H14M18 5H22M2 15a10 5 0 1 1 20 0 10 5 0 0 1-20 0Z',
  degenerateEnvelope:'M2 4 8 12 2 20M14 4 8 12 14 20M22 4 16 12 22 20M2 12H22',
  twistedCubic,planeCubic,ellipticQuartic,
  curve:spaceCurve,
  cubicSurface:clebschFolds.join(''),
  surface:'M2 16Q8 3 21 6l-3 13Q9 13 2 16ZM6 10q8-1 13 3M11 7q5 4 3 10',
  triangle:'M12 3 2 20h20Z',
  polygon:polygonMark,
  pentahedron:'M1.5 9.7 4.8 22.5 22.2 15.96 17.04 1.5 9.84 12.34M1.5 9.7 14.02 13.66 4.8 22.5M17.04 1.5 12.58 19.58',
  tetrahedron:'M12 2 2 16l11 6 9-6Z M12 2l1 20',
  matrix:'M7 3H3v18h4M17 3h4v18h-4M8 8h1m6 0h1M8 16h1m6 0h1',
  list:'M4 5h1m5 0h10M4 12h1m5 0h10M4 19h1m5 0h10',
  scalar:'M4 20c10 1 5-19 14-17M6 11h11'
};

export function ObjectGlyph({kind,color,ray=false}:{kind:ObjectType;color:string;ray?:boolean}){
  const degree=ray?undefined:Number(kind.match(/\d+$/)?.[0])||undefined;
  const shape:BaseType=ray?'ray':degree?kind.startsWith('surface')?'surface':'curve':kind as BaseType;
  return <svg className="object-glyph" width="15" height="15" aria-hidden="true" viewBox="0 0 24 24"
    style={{color}} stroke="currentColor" strokeWidth={kind==='point'?2.8:1.65} fill="none" strokeLinecap="round" strokeLinejoin="round">
    <path d={kind.startsWith('planeCurve')?planeCurve:degree&&shape==='surface'?surfacePatch:paths[shape]} transform={degree?'scale(.78)':undefined}
      strokeWidth={degree?2.2:undefined} strokeDasharray={shape.startsWith('imaginary')||shape==='doubleIdealLine'?'2.2 2.4':undefined}/>
    {degree&&<text x="23.8" y="23" textAnchor="end" stroke="none" fill="currentColor"
      fontFamily="Arial,sans-serif" fontSize={degree>=100?8:degree>=10?10:13} fontWeight="700">{degree}</text>}
  </svg>;
}
