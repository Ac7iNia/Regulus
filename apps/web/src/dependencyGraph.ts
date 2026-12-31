import type {ConstructionDefinition} from '@projective3d/contracts';

type Input=Pick<ConstructionDefinition,'id'|'inputs'>;
export type DependencyBranch<T extends Input=ConstructionDefinition>={
  direct:{object:T;slots:readonly number[]}[];
  indirect:{object:T;distance:number;via:T}[];
};
type Node<T>={object:T;upstream:Map<Node<T>,number[]>;downstream:Map<Node<T>,number[]>};

// Each ancestor is listed once. Keep every outgoing edge within the
// upstream subgraph, even if a shorter route reaches the same ancestor.
export function upstreamUses<T extends Input>(branch:DependencyBranch<T>){
  const children=new Map<string,T[]>();
  for(const {object} of [...branch.direct,...branch.indirect]){
    for(const id of new Set(object.inputs)){
      const group=children.get(id);
      if(group)group.push(object);
      else children.set(id,[object]);
    }
  }
  return children;
}

// The drawing already validates its DAG. Index the ordered input slots as
// well as the edges, independently of evaluation status and display layers.
export function dependencyIndex<T extends Input>(definitions:readonly T[]){
  const nodes=new Map<string,Node<T>>();
  for(const object of definitions)nodes.set(object.id,{object,upstream:new Map(),downstream:new Map()});
  for(const node of nodes.values()){
    node.object.inputs.forEach((id,i)=>{
      const input=nodes.get(id);
      if(!input)return;
      let slots=node.upstream.get(input);
      if(!slots){
        slots=[];
        node.upstream.set(input,slots);
        input.downstream.set(node,slots);
      }
      slots.push(i+1);
    });
  }
  return (id:string,{directOnly=false}={})=>{
    const root=nodes.get(id);
    if(!root)return;
    return {object:root.object,upstream:branch(root,'upstream',directOnly),downstream:branch(root,'downstream',directOnly)};
  };
}

function branch<T extends Input>(root:Node<T>,side:'upstream'|'downstream',directOnly:boolean):DependencyBranch<T>{
  const direct:DependencyBranch<T>['direct']=[],indirect:DependencyBranch<T>['indirect']=[];
  // Map iteration is FIFO here. Keep just one shortest route to a shared
  // relative, even when the object occurs along many construction paths.
  const distances=new Map([[root,0]]);
  for(const [current,distance] of distances){
    if(directOnly&&distance>0)break;
    for(const [next,slots] of current[side]){
      if(distances.has(next))continue;
      distances.set(next,distance+1);
      if(current===root)direct.push({object:next.object,slots});
      else indirect.push({object:next.object,distance:distance+1,via:current.object});
    }
  }
  return {direct,indirect};
}
