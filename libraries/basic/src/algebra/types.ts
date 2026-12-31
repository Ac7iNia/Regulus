// Worksheet values have no renderer, editor or geometry-session state.
export interface AlgebraValue {
  kind:string;
  display:string;
  objectId?:string;
  detail?:string;
  [key:string]:unknown;
}
export interface AlgebraTool {
  id:string;
  label:string;
  kind:string;
  prefix:string;
  params:{label:string;accept?:string[];example?:string;choices?:string[]}[];
}
