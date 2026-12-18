export class TeamRegistry {
  static getInstance(): TeamRegistry { return new TeamRegistry(); }
  resetAutoDisposeTimer(_id: string): void {}
  get(_id: string): any { return undefined; }
  getAll(): Map<string, any> { return new Map(); }
}
