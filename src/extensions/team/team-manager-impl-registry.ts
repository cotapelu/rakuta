export class TeamRegistry {
  static getInstance(): TeamRegistry { return new TeamRegistry(); }
  resetAutoDisposeTimer(_id: string): void {}
  get(_id: string): unknown { return undefined; }
  getAll(): Map<string, unknown> { return new Map(); }
}
