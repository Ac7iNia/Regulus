export interface DependencyNode { readonly id: string; readonly inputs: readonly string[] }

/** Independent of rendering and evaluation, including validation before mutation. */
export class DependencyGraph {
  readonly order: readonly string[];
  private readonly downstream = new Map<string, Set<string>>();
  constructor(nodes: readonly DependencyNode[]) {
    const byId = new Map(nodes.map(node => [node.id, node]));
    if (byId.size !== nodes.length) throw new Error('对象 ID 重复');
    const incoming = new Map<string, number>();
    for (const node of nodes) {
      const inputs = new Set(node.inputs);
      incoming.set(node.id, inputs.size);
      for (const input of inputs) {
        if (!byId.has(input)) throw new Error('引用的对象不存在');
        if (!this.downstream.has(input)) this.downstream.set(input, new Set());
        this.downstream.get(input)!.add(node.id);
      }
    }
    const queue = nodes.filter(node => incoming.get(node.id) === 0).map(node => node.id);
    const order: string[] = [];
    for (let index = 0; index < queue.length; index++) {
      const id = queue[index];
      order.push(id);
      for (const child of this.downstream.get(id) ?? []) {
        incoming.set(child, incoming.get(child)! - 1);
        if (incoming.get(child) === 0) queue.push(child);
      }
    }
    if (order.length !== nodes.length) throw new Error('构造会产生循环依赖');
    this.order = order;
  }
  affected(roots: Iterable<string>): Set<string> {
    const result = new Set(roots);
    for (const id of result) for (const child of this.downstream.get(id) ?? []) result.add(child);
    return result;
  }
}

/** At most one running task plus the latest queued state. Old replies never apply. */
export class LatestScheduler<T extends { revision: number }, R extends { revision: number }> {
  private current = -1;
  private running: number | null = null;
  private queued: T | null = null;
  private readonly send: (task: T) => void;
  private readonly apply: (reply: R) => void;
  constructor(send: (task: T) => void, apply: (reply: R) => void) { this.send = send; this.apply = apply; }
  submit(task: T) {
    if (task.revision <= this.current) throw new Error('计算状态已过期, 请重新计算');
    this.current = task.revision;
    if (this.running !== null) this.queued = task;
    else { this.running = task.revision; this.send(task); }
  }
  receive(reply: R) {
    if (reply.revision !== this.running) return;
    this.running = null;
    if (reply.revision === this.current) this.apply(reply);
    const task = this.queued;
    this.queued = null;
    if (task) { this.running = task.revision; this.send(task); }
  }
}
