// @ts-nocheck
import { vi, expect } from 'vitest';
import { AgentTeam } from '../team-manager.js';
import { SessionManager, SettingsManager } from '@earendil-works/pi-coding-agent';
import type { AgentSessionRuntime, AgentSessionEvent } from '@earendil-works/pi-coding-agent';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

let counter = 0;

// Helper to access private fields of AgentTeam for testing
interface AgentTeamInternal {
  [key: string]: any;
}
function getInternal(team: AgentTeam): AgentTeamInternal {
  return team as unknown as AgentTeamInternal;
}

// Simple mock runtime factory - returns plain objects, no recursion
function createSimpleRuntime(role: string): Partial<AgentSessionRuntime> {
  const id = `session-${role}-${counter++}`;
  const tmpAgentDir = path.join(os.tmpdir(), `evo-test-${role}-${Date.now()}`);
  try { fs.mkdirSync(tmpAgentDir, { recursive: true }); } catch (e) {}

  // Real in-memory services (SettingsManager.inMemory / SessionManager.create) to avoid
  // mocking hundreds of methods. AuthStorage/ModelRegistry are intentionally omitted:
  // SDK 1.4.x removed ModelRegistry.inMemory() (ModelRegistry now wraps ModelRuntime),
  // and the code paths under test never read authStorage/modelRegistry.
  const settingsManager = SettingsManager.inMemory({});
  const sessionMgr = SessionManager.create(process.cwd(), tmpAgentDir);

  return {
    session: {
      sessionId: id,
      subscribe: vi.fn().mockReturnValue(() => {}),
      sessionManager: sessionMgr,
      sessionFile: `${id}.jsonl`,
    },
    services: {
      agentDir: tmpAgentDir,
      cwd: process.cwd(),
      diagnostics: [],
      settingsManager,
    },
    cwd: process.cwd(),
    setRebindSession: vi.fn(),
    setBeforeSessionInvalidate: vi.fn(),
    dispose: vi.fn().mockResolvedValue(undefined),
    newSession: vi.fn().mockResolvedValue({ cancelled: false }),
  };
}

function createMockAgentSessionEvent(type: string, message?: any): AgentSessionEvent {
  return {
    type,
    ...(message && { message })
  } as AgentSessionEvent;
}

describe('AgentTeam Multi-Runtime', () => {
  let team: AgentTeam;
  let parentRuntime: AgentSessionRuntime;
  let notifyUpdateSpy: any;

  function setRoles(team: AgentTeam, count: number) {
    const roles = Array.from({ length: count }, (_, i) => `agent-${i + 1}`);
    team.roles = roles;
    for (const role of roles) {
      team.agentStatuses.set(role, { currentTaskIndex: null, status: 'idle' });
    }
    team.size = roles.length;
  }

  beforeEach(() => {
    team = new AgentTeam();
    team.setTeamId('test-team');
    parentRuntime = createSimpleRuntime('parent') as AgentSessionRuntime;
    // Configure parent's newSession to simulate new session creation
    parentRuntime.newSession = vi.fn().mockImplementation((opts: any) => ({
      session: {
        sessionId: `child-${opts?.cwd ?? opts?.agentDir ?? 'child'}`,
        subscribe: vi.fn().mockReturnValue(() => {}),
        sessionFile: `${opts?.agentDir ?? 'child'}.jsonl`,
      },
      cwd: opts?.cwd,
      agentDir: opts?.agentDir,
      parentSession: parentRuntime.session.sessionFile,
      dispose: vi.fn().mockResolvedValue(undefined),
    }));
    // Verify mock is set
    expect(typeof parentRuntime.newSession).toBe('function');
    notifyUpdateSpy = vi.spyOn(team, 'notifyUpdate');
  });

  afterEach(async () => {
    await team.dispose();
    if (notifyUpdateSpy && notifyUpdateSpy.mockRestore) {
      notifyUpdateSpy.mockRestore();
    }
  });

  describe('setupChildRuntimes', () => {
    it('should create correct number of child runtimes (teamSize=4)', async () => {
      setRoles(team, 4);
      await team.initialize(['task1', 'task2', 'task3', 'task4']);
      await team.setupChildRuntimes(parentRuntime, undefined);

      expect(parentRuntime.newSession).toHaveBeenCalledTimes(4);
      expect(getInternal(team).runtimes.length).toBe(4);
      expect(team.roles).toEqual(['agent-1', 'agent-2', 'agent-3', 'agent-4']);
    });


    it('should create child runtimes with custom agentCwd', async () => {
      setRoles(team, 2);
      await team.initialize(['task1']);
      await team.setupChildRuntimes(parentRuntime, '/custom/agent/cwd');

      const newSessionCalls = (parentRuntime.newSession as vi.Mock).mock.calls;
      expect(newSessionCalls.length).toBe(2);
    });

    it('should use parent cwd when agentCwd not provided', async () => {
      setRoles(team, 2);
      await team.initialize(['task1']);
      await team.setupChildRuntimes(parentRuntime, undefined);

      const newSessionCalls = (parentRuntime.newSession as vi.Mock).mock.calls;
      expect(newSessionCalls.length).toBe(2);
    });

    it('should create isolated session directories for each agent', async () => {
      setRoles(team, 2);
      await team.initialize(['task1']);
      await team.setupChildRuntimes(parentRuntime, undefined);

      const newSessionCalls = (parentRuntime.newSession as vi.Mock).mock.calls;
      expect(newSessionCalls.length).toBe(2);
      // Verify newSession was called with proper parentSession
      const [firstCall] = newSessionCalls[0];
      const [secondCall] = newSessionCalls[1];
      expect(firstCall.parentSession).toBe(parentRuntime.session.sessionFile);
      expect(secondCall.parentSession).toBe(parentRuntime.session.sessionFile);
    });

    it('should subscribe to child session events', async () => {
      setRoles(team, 1);
      await team.initialize(['task1']);
      await team.setupChildRuntimes(parentRuntime, undefined);

      const childRuntime = getInternal(team).runtimes[0];
      const subscribe = childRuntime.session.subscribe as vi.Mock;
      expect(subscribe).toHaveBeenCalled();
      const handler = subscribe.mock.calls[0][0];
      expect(typeof handler).toBe('function');
    });

    it('should map role to runtime session.id', async () => {
      setRoles(team, 3);
      await team.initialize(['task1']);
      await team.setupChildRuntimes(parentRuntime, undefined);

      // Every runtime.session.sessionId should map to a role
      const internal = getInternal(team);
      for (const rt of internal.runtimes) {
        const role = internal.roleByAgentId.get(rt.session.sessionId);
        expect(role).toBeDefined();
        expect(team.roles).toContain(role);
      }
    });
  });

  describe('handleAgentEvent', () => {
    let childRuntime: AgentSessionRuntime;

    beforeEach(async () => {
      setRoles(team, 1);
      await team.initialize(['task1']);
      await team.setupChildRuntimes(parentRuntime, undefined);
      // Clear notification history after initialization
      notifyUpdateSpy.mockClear();
      childRuntime = getInternal(team).runtimes[0];
    });

    it('should forward agent_start event with role prefix', async () => {
      const internal = getInternal(team);
      await internal.handleAgentEvent('agent-1', { type: 'agent_start' });

      expect(notifyUpdateSpy).toHaveBeenCalledWith(
        expect.stringContaining('[agent-1]'),
        expect.objectContaining({ agent: 'agent-1', eventType: 'agent_start' }),
        false
      );
    });

    it('should forward agent_end event with error flag', async () => {
      const internal = getInternal(team);
      await internal.handleAgentEvent('agent-1', { type: 'agent_end', stopReason: 'error' });

      expect(notifyUpdateSpy).toHaveBeenCalledWith(
        expect.stringContaining('[agent-1]'),
        expect.objectContaining({ agent: 'agent-1', eventType: 'agent_end' }),
        true
      );
    });

    it('should forward message_start with correct content truncation', async () => {
      const internal = getInternal(team);
      const longText = 'a'.repeat(300);
      await internal.handleAgentEvent('agent-1', {
        type: 'message_start',
        message: {
          role: 'assistant',
          content: [{ type: 'text', text: longText }]
        }
      });

      expect(notifyUpdateSpy).toHaveBeenCalledWith(
        expect.stringMatching(/\[agent-1\] Assistant: .{200}/),
        expect.objectContaining({ agent: 'agent-1', eventType: 'message_start' }),
        false
      );
    });

    it('should ignore message_update events (streaming)', async () => {
      const subscribe = childRuntime.session.subscribe as vi.Mock;
      const handler = subscribe.mock.calls[0][0];
      await handler({ type: 'message_update' });

      // Should not call notifyUpdate for streaming updates
      expect(notifyUpdateSpy).not.toHaveBeenCalled();
    });

    it('should handle unknown event types gracefully', async () => {
      const subscribe = childRuntime.session.subscribe as vi.Mock;
      const handler = subscribe.mock.calls[0][0];
      await handler({ type: 'unknown_event' });

      expect(notifyUpdateSpy).not.toHaveBeenCalled();
    });
  });

  describe('agent loop integration', () => {
    it('should create runtimes (loops started separately)', async () => {
      setRoles(team, 2);
      await team.initialize(['task1']);
      await team.setupChildRuntimes(parentRuntime, undefined);

      // runtimes should be created
      expect(getInternal(team).runtimes.length).toBe(2);
    });

    it('should dispose child runtimes on team.dispose', async () => {
      setRoles(team, 1);
      await team.initialize(['task1']);
      await team.setupChildRuntimes(parentRuntime, undefined);

      // Capture runtime before dispose
      const childRuntimes = getInternal(team).runtimes;
      expect(childRuntimes.length).toBeGreaterThan(0);
      const childRuntime = childRuntimes[0];

      await team.dispose();

      // Verify child runtime dispose called
      expect(childRuntime.dispose).toHaveBeenCalled();
    });
  });

  describe('concurrent event forwarding', () => {
    it('should handle multiple events from different agents concurrently', async () => {
      setRoles(team, 2);
      await team.initialize(['task1', 'task2']);
      await team.setupChildRuntimes(parentRuntime, undefined);

      const internal = getInternal(team);
      await internal.handleAgentEvent('agent-1', { type: 'agent_start' });
      await internal.handleAgentEvent('agent-2', { type: 'agent_start' });

      const calls = notifyUpdateSpy.mock.calls;
      const roles = calls.map((call: any) => call[1]?.agent);
      expect(roles).toContain('agent-1');
      expect(roles).toContain('agent-2');
    });
  });
});
