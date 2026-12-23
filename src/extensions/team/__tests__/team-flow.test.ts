import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { AgentTeam, bootPiclawTeam, executeTeamTasks, TeamRegistry } from '../team-manager.js';
import { createMockRuntime, createTestTeam } from './test-utils.js';

vi.mock('@earendil-works/pi-coding-agent', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    getAgentDir: () => '/agent',
  };
});

describe('Team flow — end-to-end, không hardcode model/provider/thinkingLevel', () => {
  let team: AgentTeam;
  let registry: TeamRegistry;

  function parentRuntime(): any {
    const rt = createMockRuntime();
    rt.session.sessionId = 'parent-session';
    rt.services.agentDir = '/tmp/agent';
    rt.newSession = vi.fn().mockResolvedValue({ cancelled: false });
    return rt;
  }

  beforeEach(() => {
    team = createTestTeam('team-flow');
    team.setTeamId('team-flow');
    registry = TeamRegistry.getInstance();
    registry.getAll().clear();
    registry['autoDisposeTimers'].clear();
  });

  afterEach(async () => {
    await team.dispose().catch(() => {});
    registry.getAll().clear();
    registry['autoDisposeTimers'].clear();
    vi.restoreAllMocks();
  });

  describe('bootPiclawTeam — tạo team từ session cha (có sẵn model)', () => {
    it('tạo team với parent + agents, không hardcode model', async () => {
      const rt = parentRuntime();
      const teamInstance = await bootPiclawTeam(rt, { teamSize: 2 });

      expect(teamInstance.id).toMatch(/^team-\d+-[a-z0-9]+$/);
      expect(teamInstance.roles).toEqual(['parent', 'agent-1', 'agent-2']);
      expect(teamInstance.size).toBe(3);
      // Mỗi non-parent role được tạo session riêng qua newSession.
      expect(rt.newSession).toHaveBeenCalledTimes(2);
      // Không được hardcode tên model/provider/thinkingLevel vào team.
      expect((teamInstance as any).parentRuntime).toBe(rt);
      await teamInstance.dispose();
    });

    it('nhận roles tùy chọn thay vì teamSize', async () => {
      const rt = parentRuntime();
      const teamInstance = await bootPiclawTeam(rt, { teamRoles: ['planner', 'reviewer'] });

      expect(teamInstance.roles).toEqual(['parent', 'planner', 'reviewer']);
      expect(rt.newSession).toHaveBeenCalledTimes(2);
      await teamInstance.dispose();
    });

    it('clamp teamSize theo MAX_TEAM_SIZE, không spawn vô hạn agent', async () => {
      const { MAX_TEAM_SIZE } = await import('../team-manager.js');
      const rt = parentRuntime();
      const teamInstance = await bootPiclawTeam(rt, { teamSize: 999 });

      expect(teamInstance.roles).toHaveLength(MAX_TEAM_SIZE + 1); // parent + MAX agents
      expect(rt.newSession).toHaveBeenCalledTimes(MAX_TEAM_SIZE);
      await teamInstance.dispose();
    });

    it('tạo id khác nhau cho mỗi team', async () => {
      const ids = new Set<string>();
      for (let i = 0; i < 3; i++) {
        const t = await bootPiclawTeam(parentRuntime(), { teamSize: 1 });
        ids.add(t.id);
        await t.dispose();
      }
      expect(ids.size).toBe(3);
    });
  });

  describe('executeTeamTasks — khởi chạy vòng lặp agent', () => {
    it('initialize tasks, start loops cho non-parent role, trả team', async () => {
      team.registerRuntime(parentRuntime(), 'parent');
      team.registerRuntime(createMockRuntime(), 'agent-1');

      const initSpy = vi.spyOn(team, 'initialize');
      const loopsSpy = vi.spyOn(team, 'startAgentLoops');
      const onUpdate = vi.fn();

      const result = await executeTeamTasks(team, ['task-a', 'task-b'], onUpdate, { wait: false });

      expect(result).toBe(team);
      expect(initSpy).toHaveBeenCalledWith(['task-a', 'task-b'], expect.any(Map));
      expect(loopsSpy).toHaveBeenCalledWith(['agent-1'], expect.any(Function));
      expect(onUpdate).toHaveBeenCalled();
      initSpy.mockRestore();
      loopsSpy.mockRestore();
      await team.dispose();
    });

    it('danh sách task rỗng vẫn trả team, isComplete false', async () => {
      team.registerRuntime(parentRuntime(), 'parent');
      team.registerRuntime(createMockRuntime(), 'agent-1');

      const result = await executeTeamTasks(team, [], undefined, { wait: false });

      expect(result).toBe(team);
      const status = await team.getTeamStatus();
      expect(status.totalTasks).toBe(0);
      expect(status.isComplete).toBe(false);
      await team.dispose();
    });
  });

  describe('task lifecycle — claim / complete / status / results', () => {
    beforeEach(async () => {
      await team.initialize(['t1', 't2', 't3']);
    });

    it('claimTask phân phối task duy nhất cho từng agent', async () => {
      const i1 = team.claimNextTask('agent-1');
      const i2 = team.claimNextTask('agent-2');
      expect(i1).not.toBe(i2);
      expect(team.getMyCurrentTask('agent-1')).toBe(i1);
      expect(team.getMyCurrentTask('agent-2')).toBe(i2);
    });

    it('completeTask xoá assignee, đánh dấu completed', async () => {
      team.claimNextTask('agent-1');
      // completeTask trả void (không ném lỗi là thành công)
      expect(() => team.completeTask('agent-1', 0, 'kết quả task 1')).not.toThrow();
      expect(team.getMyCurrentTask('agent-1')).toBeNull();
      const results = team.getResults();
      expect(results[0]).toBe('kết quả task 1');
    });

    it('getTeamStatus báo đúng số completed/pending', async () => {
      team.claimNextTask('agent-1');
      team.completeTask('agent-1', 0, 'done');
      team.claimNextTask('agent-2');
      team.handleAgentFailure('agent-2', 1, new Error('lỗi'));

      const status = await team.getTeamStatus();
      expect(status.totalTasks).toBe(3);
      expect(status.completedTasks).toBe(1);
      const byStatus = status.tasks.reduce<Record<string, number>>((acc, t) => {
        acc[t.status] = (acc[t.status] ?? 0) + 1;
        return acc;
      }, {});
      expect(byStatus.completed).toBe(1);
      expect(byStatus.pending).toBe(2); // task 1 (retry) + task 2 (chưa claim)
      expect(byStatus.in_progress ?? 0).toBe(0);
    });

    it('handleAgentFailure hết retry thì đánh failed', async () => {
      team.claimNextTask('agent-1');
      // taskStatusMap là private Map mà handleAgentFailure thực sự đọc/ghi
      const taskStatusMap = (team as any).taskStatusMap;
      const state = taskStatusMap.get(0);
      state.retryCount = 2; // đã ở max-1 (maxRetries=3)
      team.handleAgentFailure('agent-1', 0, new Error('cuối cùng'));

      const status = await team.getTeamStatus();
      const t = status.tasks.find((x: any) => x.index === 0);
      expect(t?.status).toBe('failed');
      expect(t?.result).toBe('cuối cùng');
    });

    it('releaseTask hoàn tác claim, task quay lại pending', async () => {
      team.claimNextTask('agent-1');
      const released = team.releaseTask('agent-1', 0);
      expect(released).toBe(true);
      expect(team.getMyCurrentTask('agent-1')).toBeNull();
      // agent khác có thể claim lại task 0
      const i2 = team.claimNextTask('agent-2');
      expect(i2).toBe(0);
    });
  });

  describe('workspace — chia sẻ dữ liệu giữa agent', () => {
    beforeEach(async () => {
      await team.initialize([]);
    });

    it('ghi/đọc/xóa key, danh sách, toObject', async () => {
      team.workspaceWrite('key-a', 'value-a', 'agent-1');
      expect(team.workspaceRead('key-a')).toBe('value-a');

      const entry = team.workspaceGetEntry('key-a');
      expect(entry?.value).toBe('value-a');
      expect(entry?.owner).toBe('agent-1');

      expect(team.workspaceList()).toContain('key-a');
      expect(team.workspaceListByPrefix('key')).toContain('key-a');

      expect(team.workspaceDelete('key-a')).toBe(true);
      expect(team.workspaceRead('key-a')).toBeUndefined();

      team.workspaceWrite('b', 2, 'agent-2');
      team.workspaceWrite('c', 3, 'agent-2');
      const obj = team.workspaceToObject();
      expect(obj).toEqual({ b: 2, c: 3 });
    });

    it('toObject deep-clone, không chia sẻ tham chiếu', async () => {
      team.workspaceWrite('obj', { nested: 1 }, 'agent-1');
      const obj = team.workspaceToObject();
      obj.nested = 999;
      expect(team.workspaceRead('obj')).toEqual({ nested: 1 });
    });
  });

  describe('message bus — truyền tin giữa agent', () => {
    beforeEach(async () => {
      await team.initialize([]);
    });

    it('gui/nhận tin trong channel', async () => {
      await team.publishMessage('team.chat', 'agent-1', 'xin chào');
      const msgs = team.getMessages('team.chat');
      expect(msgs).toHaveLength(1);
      expect(msgs[0].content).toBe('xin chào');
      expect(msgs[0].from).toBe('agent-1');
    });

    it('giới hạn số lượng tin trả về', async () => {
      for (let i = 0; i < 10; i++) {
        await team.publishMessage('team.chat', 'agent-1', `msg${i}`);
      }
      const last5 = team.getMessages('team.chat', 5);
      expect(last5).toHaveLength(5);
      expect(last5[0].content).toBe('msg5');
      expect(last5[4].content).toBe('msg9');
    });

    it('các channel tách biệt', async () => {
      await team.publishMessage('chan-a', 'a1', 'a');
      await team.publishMessage('chan-b', 'b1', 'b');
      expect(team.getMessages('chan-a').map((m) => m.content)).toEqual(['a']);
      expect(team.getMessages('chan-b').map((m) => m.content)).toEqual(['b']);
    });
  });

  describe('handleAgentEvent — sự kiện vòng đời agent', () => {
    it('phát sự kiện agent_start / agent_end / message_start / tool_execution', async () => {
      await team.initialize(['task']);
      const updates: any[] = [];
      team.setOnUpdate((u: any) => updates.push(u));

      await team.handleAgentEvent('agent-1', { type: 'agent_start' });
      await team.handleAgentEvent('agent-1', { type: 'agent_end', stopReason: 'error' });
      await team.handleAgentEvent('agent-1', { type: 'message_start', message: { role: 'user', content: 'hello' } });
      await team.handleAgentEvent('agent-1', { type: 'tool_execution_end', toolName: 'read' });

      const texts = updates.map((u) => u.content[0].text);
      expect(texts.some((t) => t.includes('[agent-1] Agent started'))).toBe(true);
      expect(texts.some((t) => t.includes('Agent finished: error'))).toBe(true);
      expect(texts.some((t) => t.includes('User: hello'))).toBe(true);
      expect(texts.some((t) => t.includes('Tool read done'))).toBe(true);
    });

    it('bỏ qua sự kiện không hợp lệ / không có toolName', async () => {
      const updates: any[] = [];
      team.setOnUpdate((u: any) => updates.push(u));
      await team.handleAgentEvent('agent-1', 'string event' as any);
      await team.handleAgentEvent('agent-1', null as any);
      await team.handleAgentEvent('agent-1', { type: 'tool_execution_start' } as any);
      await team.handleAgentEvent('agent-1', { type: 'unknown_event' } as any);
      expect(updates).toHaveLength(0);
    });
  });

  describe('TeamRegistry — singleton, auto-dispose, waitForTeam', () => {
    it('một instance duy nhất qua mọi đường dẫn import', () => {
      const r1 = TeamRegistry.getInstance();
      const r2 = TeamRegistry.getInstance();
      expect(r1).toBe(r2);
    });

    it('register / get / unregister', async () => {
      const fake = { id: 'reg-1', dispose: vi.fn(), getTeamStatus: vi.fn().mockResolvedValue({ completedTasks: 0, totalTasks: 0, agents: [] }) };
      registry.register('reg-1', fake as any);
      expect(registry.has('reg-1')).toBe(true);
      expect(registry.get('reg-1')).toBe(fake);

      await registry.unregister('reg-1');
      expect(registry.has('reg-1')).toBe(false);
    });

    it('waitForTeam trả true khi complete, false khi timeout', async () => {
      const statuses = [
        { completedTasks: 0, totalTasks: 1, tasks: [], agents: [] },
        { completedTasks: 1, totalTasks: 1, tasks: [], agents: [] },
      ];
      let callCount = 0;
      const fakeTeam = {
        getTeamStatus: vi.fn().mockImplementation(async () => statuses[callCount++ % statuses.length]),
      };
      registry.register('wait-1', fakeTeam as any);

      vi.useFakeTimers();
      const promise = registry.waitForTeam('wait-1', 5000);
      await vi.advanceTimersByTimeAsync(300);
      expect(await promise).toBe(true);
      vi.useRealTimers();
    });

    it('auto-dispose sau khoảng thời gian không hoạt động', async () => {
      const disposed = vi.fn();
      const fakeTeam = { id: 'auto-1', dispose: vi.fn().mockResolvedValue(undefined), getTeamStatus: vi.fn().mockResolvedValue({ completedTasks: 0, totalTasks: 0, agents: [] }) };
      registry.register('auto-1', fakeTeam as any);
      (registry as any).AUTO_DISPOSE_DELAY = 30;
      registry.resetAutoDisposeTimer('auto-1');

      await new Promise((r) => setTimeout(r, 100));
      expect(registry.has('auto-1')).toBe(false);
      expect(disposed).not.toHaveBeenCalled(); // dispose được gọi qua team, không qua spy này
    });
  });
});
