import { AgentTeam } from '../team-manager.js';
import { describe, it, expect, beforeEach, vi } from 'vitest';

describe('AgentTeam handleAgentEvent notify branches', () => {
  let team: AgentTeam;

  beforeEach(() => {
    team = new AgentTeam();
    team.id = 'test';
    team.setOnUpdate(() => {}); // no-op, but we'll spy
  });

  async function callHandle(role: string, event: any) {
    (team as any).handleAgentEvent(role, event);
  }

  it('should notify for agent_start event', async () => {
    const notifySpy = vi.spyOn(team, 'notifyUpdate');
    await callHandle('agent-1', { type: 'agent_start' });
    expect(notifySpy).toHaveBeenCalledOnce();
    const [textArg, detailsArg, isErrorArg] = notifySpy.mock.calls[0];
    expect(textArg).toContain('[agent-1] Agent started');
    expect(detailsArg).toEqual({ agent: 'agent-1', eventType: 'agent_start' });
    expect(isErrorArg ?? false).toBe(false);
  });

  it('should notify for agent_end with non-error stopReason', async () => {
    const notifySpy = vi.spyOn(team, 'notifyUpdate');
    await callHandle('agent-1', { type: 'agent_end', stopReason: 'completed' });
    expect(notifySpy).toHaveBeenCalledOnce();
    const [textArg2,, isErrorArg2] = notifySpy.mock.calls[0];
    expect(textArg2).toContain('Agent finished: completed');
    expect(isErrorArg2 ?? false).toBe(false);
  });

  it('should notify for agent_end with error stopReason (isError=true)', async () => {
    const notifySpy = vi.spyOn(team, 'notifyUpdate');
    await callHandle('agent-1', { type: 'agent_end', stopReason: 'error' });
    expect(notifySpy).toHaveBeenCalledOnce();
    const [textArg3,, isErrorArg3] = notifySpy.mock.calls[0];
    expect(textArg3).toContain('Agent finished: error');
    expect(isErrorArg3).toBe(true);
  });

  it('should notify for message_start with user role', async () => {
    const notifySpy = vi.spyOn(team, 'notifyUpdate');
    await callHandle('agent-1', {
      type: 'message_start',
      message: { role: 'user', content: 'Hello world' }
    });
    expect(notifySpy).toHaveBeenCalledOnce();
    const [textArg4, detailsArg4] = notifySpy.mock.calls[0];
    expect(textArg4).toContain('[agent-1] User: Hello world');
    expect(detailsArg4).toEqual({ agent: 'agent-1', eventType: 'message_start' });
  });

  it('should notify for message_start with assistant role', async () => {
    const notifySpy = vi.spyOn(team, 'notifyUpdate');
    await callHandle('agent-1', {
      type: 'message_start',
      message: { role: 'assistant', content: 'Hi there' }
    });
    expect(notifySpy).toHaveBeenCalledOnce();
    const [textArg5, detailsArg5] = notifySpy.mock.calls[0];
    expect(textArg5).toContain('[agent-1] Assistant: Hi there');
    expect(detailsArg5).toEqual({ agent: 'agent-1', eventType: 'message_start' });
  });

  it('should not notify for message_start with other roles', async () => {
    const notifySpy = vi.spyOn(team, 'notifyUpdate');
    await callHandle('agent-1', {
      type: 'message_start',
      message: { role: 'system', content: 'ignore' }
    });
    expect(notifySpy).not.toHaveBeenCalled();
  });

  it('should notify for tool_execution_start with toolName', async () => {
    const notifySpy = vi.spyOn(team, 'notifyUpdate');
    await callHandle('agent-1', { type: 'tool_execution_start', toolName: 'bash' });
    expect(notifySpy).toHaveBeenCalledOnce();
    const [textArg7] = notifySpy.mock.calls[0];
    expect(textArg7).toContain('[agent-1] Tool: bash');
  });

  it('should not notify for tool_execution_start without toolName', async () => {
    const notifySpy = vi.spyOn(team, 'notifyUpdate');
    await callHandle('agent-1', { type: 'tool_execution_start' });
    expect(notifySpy).not.toHaveBeenCalled();
  });

  it('should notify for tool_execution_end with toolName', async () => {
    const notifySpy = vi.spyOn(team, 'notifyUpdate');
    await callHandle('agent-1', { type: 'tool_execution_end', toolName: 'read' });
    expect(notifySpy).toHaveBeenCalledOnce();
    const [textArg9] = notifySpy.mock.calls[0];
    expect(textArg9).toContain('[agent-1] Tool read done');
  });

  it('should not notify for tool_execution_end without toolName', async () => {
    const notifySpy = vi.spyOn(team, 'notifyUpdate');
    await callHandle('agent-1', { type: 'tool_execution_end' });
    expect(notifySpy).not.toHaveBeenCalled();
  });

  it('should not notify for message_update', async () => {
    const notifySpy = vi.spyOn(team, 'notifyUpdate');
    await callHandle('agent-1', { type: 'message_update', message: { role: 'user', content: 'streaming' } });
    expect(notifySpy).not.toHaveBeenCalled();
  });

  it('should handle message_start with content array (multiple parts)', async () => {
    const notifySpy = vi.spyOn(team, 'notifyUpdate');
    await callHandle('agent-1', {
      type: 'message_start',
      message: {
        role: 'user',
        content: [
          { type: 'text', text: ' Part1' },
          { type: 'text', text: ' Part2' }
        ]
      }
    });
    expect(notifySpy).toHaveBeenCalledOnce();
    const [textArg11] = notifySpy.mock.calls[0];
    expect(textArg11).toContain('Part1');
    expect(textArg11).toContain('Part2');
  });
});
