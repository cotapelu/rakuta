import { AgentTeam } from '../team-manager.js';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createMockRuntime } from './test-utils.js';

describe('AgentTeam — loop (runAgentLoop / claimNextTask / executeAgentPrompt)', () => {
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

    const agent2Runtime = createMockRuntime();
    agent2Runtime.session.sessionId = 'agent2-session-789';
    team.registerRuntime(agent2Runtime, 'agent-2');
  });

  afterEach(async () => {
    if (team) {
      await team.dispose();
    }
  });

  describe('claimNextTask', () => {
    it('should claim pending tasks in order', async () => {
      await team.initialize(['task-a', 'task-b', 'task-c']);

      const idx1 = team.claimNextTask('agent-1');
      expect(idx1).toBe(0);

      const idx2 = team.claimNextTask('agent-2');
      expect(idx2).toBe(1);

      const idx3 = team.claimNextTask('agent-1');
      expect(idx3).toBe(2);

      const idx4 = team.claimNextTask('agent-1');
      expect(idx4).toBeNull(); // no more pending
    });

    it('should not allow claiming a task already in_progress', async () => {
      await team.initialize(['task-a']);

      team.claimNextTask('agent-1');
      const idx2 = team.claimNextTask('agent-2');
      expect(idx2).toBeNull();
    });

    it('should allow re-claiming a released task', async () => {
      await team.initialize(['task-a']);

      const idx1 = team.claimNextTask('agent-1');
      expect(idx1).toBe(0);

      const released = team.releaseTask('agent-1', 0);
      expect(released).toBe(true);

      const idx2 = team.claimNextTask('agent-2');
      expect(idx2).toBe(0);
    });
  });

  describe('executeAgentPrompt', () => {
    it('should call session.prompt with mission and store result', async () => {
      await team.initialize(['write auth service']);

      const runtime = createMockRuntime();
      let capturedPrompt = '';
      runtime.session.prompt = vi.fn(async (msg: string) => {
        capturedPrompt = msg;
        return 'output: done';
      });

      await team.executeAgentPrompt('agent-1', runtime as any, 0);

      expect(capturedPrompt).toContain('write auth service');
      expect(capturedPrompt).toContain('Files you can modify');
      const state = team.taskStatusMap.get(0);
      expect(state?.result).toBe('output: done');
    });

    it('should throw when no prompt function on runtime', async () => {
      await team.initialize(['task-a']);

      const runtime = createMockRuntime();
      delete (runtime.session as any).prompt;

      await expect(
        team.executeAgentPrompt('agent-1', runtime as any, 0)
      ).rejects.toThrow(/No prompt function/);
    });

    it('should propagate error from session.prompt', async () => {
      await team.initialize(['task-a']);

      const runtime = createMockRuntime();
      runtime.session.prompt = vi.fn(async () => {
        throw new Error('LLM timeout');
      });

      await expect(
        team.executeAgentPrompt('agent-1', runtime as any, 0)
      ).rejects.toThrow('LLM timeout');
    });
  });

  describe('runAgentLoop', () => {
    it('should process all tasks then stop', async () => {
      await team.initialize(['task-a', 'task-b']);

      const runtime = createMockRuntime();
      let promptCount = 0;
      runtime.session.prompt = vi.fn(async () => {
        promptCount++;
        return 'done';
      });

      const controller = new AbortController();

      // Run loop with a small turn budget by aborting after 2 tasks
      setTimeout(() => controller.abort(), 500);

      await team.runAgentLoop('agent-1', runtime as any, controller);

      expect(promptCount).toBeGreaterThanOrEqual(2);
    });

    it('should wait when no tasks are pending', async () => {
      await team.initialize([]);

      const runtime = createMockRuntime();
      let promptCount = 0;
      runtime.session.prompt = vi.fn(async () => {
        promptCount++;
        return 'done';
      });

      const controller = new AbortController();
      setTimeout(() => controller.abort(), 300);

      await team.runAgentLoop('agent-1', runtime as any, controller);

      expect(promptCount).toBe(0);
    });

    it('should mark task failed after 3 retries', async () => {
      await team.initialize(['task-a']);

      const runtime = createMockRuntime();
      runtime.session.prompt = vi.fn(async () => {
        throw new Error('always fails');
      });

      const controller = new AbortController();
      setTimeout(() => controller.abort(), 10000);

      await team.runAgentLoop('agent-1', runtime as any, controller);

      const state = team.taskStatusMap.get(0);
      expect(state?.status).toBe('failed');
      expect(state?.retryCount).toBe(3);
    });
  });
});
