import { AgentTeam } from '../team-manager.js';
import { executeTeamTasks } from '../team-manager.js';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createMockRuntime } from './test-utils.js';

describe('executeTeamTasks', () => {
  let team: AgentTeam;

  beforeEach(() => {
    team = new AgentTeam();
    team.setTeamId('test-team');

    const parentRuntime = createMockRuntime();
    parentRuntime.session.sessionId = 'parent-session-123';
    team.registerRuntime(parentRuntime, 'parent');

    const agent1Runtime = createMockRuntime();
    agent1Runtime.session.sessionId = 'agent1-session-456';
    team.registerRuntime(agent1Runtime, 'agent-1');
  });

  afterEach(async () => {
    if (team) {
      await team.dispose();
    }
  });

  it('should initialize tasks and start loops for all non-parent roles', async () => {
    const initSpy = vi.spyOn(team, 'initialize');
    const loopsSpy = vi.spyOn(team, 'startAgentLoops');

    await executeTeamTasks(team, ['build api', 'write tests'], undefined, { wait: false });

    expect(initSpy).toHaveBeenCalledWith(
      ['build api', 'write tests'],
      expect.any(Map)
    );
    expect(loopsSpy).toHaveBeenCalledWith(
      ['agent-1'],
      expect.any(Function)
    );
  });

  it('should assign file ownership to each task', async () => {
    await executeTeamTasks(team, ['task-a'], undefined, { wait: false });

    const taskOwns = (team as any).taskOwns;
    expect(taskOwns.get(0)).toEqual([]);
  });

  it('should return the team instance', async () => {
    const result = await executeTeamTasks(team, ['task-a'], undefined, { wait: false });
    expect(result).toBe(team);
  });

  it('should handle empty task list', async () => {
    await executeTeamTasks(team, [], undefined, { wait: false });

    const status = await team.getTeamStatus();
    expect(status.totalTasks).toBe(0);
    expect(status.isComplete).toBe(false);
  });
});
