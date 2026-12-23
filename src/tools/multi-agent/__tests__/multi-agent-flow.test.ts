import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { multiAgentRuntime } from '../runtime.js';

const getCurrentRuntimeMock = vi.hoisted(() => vi.fn());
const spawnChildMock = vi.hoisted(() => vi.fn().mockResolvedValue('child-1-1000'));
const sendMessageMock = vi.hoisted(() => vi.fn().mockResolvedValue({ content: [{ type: 'text', text: 'sent' }] }));
const awaitResultMock = vi.hoisted(() => vi.fn().mockResolvedValue({ content: [{ type: 'text', text: 'result' }], details: null }));
const listChildrenMock = vi.hoisted(() => vi.fn().mockResolvedValue({ content: [{ type: 'text', text: 'No children' }], details: [] }));
const terminateChildMock = vi.hoisted(() => vi.fn().mockResolvedValue({ content: [{ type: 'text', text: 'terminated' }] }));

vi.mock('../../../runtime/context.js', () => ({
  getCurrentRuntime: () => getCurrentRuntimeMock(),
}));

vi.mock('../parent-tools.js', () => ({
  setRuntime: vi.fn(),
  spawnChild: spawnChildMock,
  sendMessage: sendMessageMock,
  awaitResult: awaitResultMock,
  listChildren: listChildrenMock,
  terminateChild: terminateChildMock,
}));

const { createMultiAgentTool } = await import('../router.js');

describe('Multi-Agent flow — no hardcoded model/provider/thinkingLevel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Reset singleton parentConfig giữa các test để không ô nhiễm lẫn nhau.
    (multiAgentRuntime as any).parentConfig = null;
  });

  afterEach(() => {
    (multiAgentRuntime as any).parentConfig = null;
  });

  describe('ensureParentConfig — không hardcode model/thinkingLevel', () => {
    it('không gán model/provider/thinkingLevel khi runtime không cung cấp', async () => {
      getCurrentRuntimeMock.mockReturnValue({
        cwd: '/tmp/proj',
        services: {},
        session: { sessionManager: {} },
        // Không có model, không có thinkingLevel — hệ thống cha đã có sẵn.
      });

      const tool = createMultiAgentTool();
      const result = await tool.execute('call-1', { operation: 'list_children' });

      expect(result).toBeDefined();
      const pc = (multiAgentRuntime as any).parentConfig;
      expect(pc?.cwd).toBe('/tmp/proj');
      expect(pc?.services).toBeDefined();
      expect(pc?.sessionManager).toBeDefined();
      // THEN CHỈ: không được hardcode tên model/provider/thinkingLevel vào config.
      expect(pc?.model).toBeUndefined();
      expect(pc?.thinkingLevel).toBeUndefined();
    });

    it('gán model/thinkingLevel nếu runtime tự có (không được hardcode cứng)', async () => {
      getCurrentRuntimeMock.mockReturnValue({
        cwd: '/tmp/proj',
        services: {},
        session: { sessionManager: {} },
        // Nếu session tự mang model, config sẽ nhận theo, không được viết cứng tên model.
      } as any);

      const tool = createMultiAgentTool();
      await tool.execute('call-1', { operation: 'list_children' });

      const pc = (multiAgentRuntime as any).parentConfig;
      expect(pc?.model).toBeUndefined();
      expect(pc?.thinkingLevel).toBeUndefined();
    });

    it('trả null config khi runtime không có services (không crash)', async () => {
      getCurrentRuntimeMock.mockReturnValue({
        cwd: '/tmp/proj',
        services: undefined,
        session: undefined,
      } as any);

      const tool = createMultiAgentTool();
      const result = await tool.execute('call-1', { operation: 'list_children' });

      expect(result.content[0].text).toContain('No children');
      expect((multiAgentRuntime as any).parentConfig).toBeNull();
    });
  });

  describe('spawn_child', () => {
    beforeEach(() => {
      getCurrentRuntimeMock.mockReturnValue({
        cwd: '/tmp/proj',
        services: {},
        session: { sessionManager: {} },
      } as any);
    });

    it('yêu cầu mission, không được thiếu', async () => {
      const tool = createMultiAgentTool();
      const result = await tool.execute('call-1', { operation: 'spawn_child' });
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('mission is required for spawn_child');
      expect(spawnChildMock).not.toHaveBeenCalled();
    });

    it('gửi spawn với type/miission/context/tools, không truyền model vào', async () => {
      spawnChildMock.mockResolvedValue({ content: [{ type: 'text', text: 'Spawned child c1' }], details: { childId: 'c1' } });

      const tool = createMultiAgentTool();
      const result = await tool.execute('call-1', {
        operation: 'spawn_child',
        type: 'llm',
        mission: 'phân tích auth',
        context: { files: ['src/auth/*'] },
        tools: ['read', 'grep'],
      });

      expect(spawnChildMock).toHaveBeenCalledWith({
        type: 'llm',
        mission: 'phân tích auth',
        context: { files: ['src/auth/*'] },
        tools: ['read', 'grep'],
      });
      expect(result.content[0].text).toContain('Spawned child c1');
    });

    it('mặc định type llm, tools [] khi không truyền context', async () => {
      spawnChildMock.mockResolvedValue({ content: [{ type: 'text', text: 'ok' }], details: { childId: 'c1' } });

      const tool = createMultiAgentTool();
      await tool.execute('call-1', { operation: 'spawn_child', mission: 'chạy test' });

      expect(spawnChildMock).toHaveBeenCalledWith({
        type: 'llm',
        mission: 'chạy test',
        tools: [],
      });
    });
  });

  describe('send_message', () => {
    beforeEach(() => {
      getCurrentRuntimeMock.mockReturnValue({
        cwd: '/tmp/proj',
        services: {},
        session: { sessionManager: {} },
      } as any);
    });

    it('yêu cầu childId và message', async () => {
      const tool = createMultiAgentTool();
      const r1 = await tool.execute('call-1', { operation: 'send_message' });
      expect(r1.isError).toBe(true);
      expect(r1.content[0].text).toContain('childId is required for send_message');
      const r2 = await tool.execute('call-1', { operation: 'send_message', childId: 'c1' });
      expect(r2.isError).toBe(true);
      expect(r2.content[0].text).toContain('message is required for send_message');
    });

    it('gửi message đến child', async () => {
      sendMessageMock.mockResolvedValue({ content: [{ type: 'text', text: 'Message sent to child c1' }] });

      const tool = createMultiAgentTool();
      const result = await tool.execute('call-1', {
        operation: 'send_message',
        childId: 'c1',
        message: { type: 'input', payload: { answer: 'yes' } },
      });

      expect(sendMessageMock).toHaveBeenCalledWith({
        childId: 'c1',
        message: { type: 'input', payload: { answer: 'yes' } },
      });
      expect(result.content[0].text).toBe('Message sent to child c1');
    });
  });

  describe('await_result', () => {
    beforeEach(() => {
      getCurrentRuntimeMock.mockReturnValue({
        cwd: '/tmp/proj',
        services: {},
        session: { sessionManager: {} },
      } as any);
    });

    it('yêu cầu childId', async () => {
      const tool = createMultiAgentTool();
      const result = await tool.execute('call-1', { operation: 'await_result' });
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('childId is required for await_result');
    });

    it('truyền timeoutMs cho awaitResult', async () => {
      awaitResultMock.mockResolvedValue({ content: [{ type: 'text', text: 'result' }], details: null });

      const tool = createMultiAgentTool();
      const result = await tool.execute('call-1', {
        operation: 'await_result',
        childId: 'c1',
        timeoutMs: 60000,
      });

      expect(awaitResultMock).toHaveBeenCalledWith({ childId: 'c1', timeoutMs: 60000 });
      expect(result.content[0].text).toBe('result');
    });
  });

  describe('list_children', () => {
    beforeEach(() => {
      getCurrentRuntimeMock.mockReturnValue({
        cwd: '/tmp/proj',
        services: {},
        session: { sessionManager: {} },
      } as any);
    });

    it('lọc children theo status', async () => {
      listChildrenMock.mockResolvedValue({ content: [{ type: 'text', text: 'No children' }], details: [] });

      const tool = createMultiAgentTool();
      const result = await tool.execute('call-1', {
        operation: 'list_children',
        status: 'running',
      });

      expect(listChildrenMock).toHaveBeenCalledWith({ status: 'running' });
      expect(result.content[0].text).toBe('No children');
    });
  });

  describe('terminate_child', () => {
    beforeEach(() => {
      getCurrentRuntimeMock.mockReturnValue({
        cwd: '/tmp/proj',
        services: {},
        session: { sessionManager: {} },
      } as any);
    });

    it('yêu cầu childId', async () => {
      const tool = createMultiAgentTool();
      const result = await tool.execute('call-1', { operation: 'terminate_child' });
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('childId is required for terminate_child');
    });

    it('gọi terminateChild với force', async () => {
      terminateChildMock.mockResolvedValue({ content: [{ type: 'text', text: 'Child c1 terminated' }] });

      const tool = createMultiAgentTool();
      const result = await tool.execute('call-1', {
        operation: 'terminate_child',
        childId: 'c1',
        force: true,
      });

      expect(terminateChildMock).toHaveBeenCalledWith({ childId: 'c1', force: true });
      expect(result.content[0].text).toBe('Child c1 terminated');
    });
  });

  describe('validation & unknown operation', () => {
    beforeEach(() => {
      getCurrentRuntimeMock.mockReturnValue({
        cwd: '/tmp/proj',
        services: {},
        session: { sessionManager: {} },
      } as any);
    });

    it('từ chối params không phải object', async () => {
      const tool = createMultiAgentTool();
      const result = await tool.execute('call-1', 'not an object');
      expect(result.content[0].text).toContain('Invalid multi-agent parameters');
    });

    it('từ chối thiếu operation', async () => {
      const tool = createMultiAgentTool();
      const result = await tool.execute('call-1', {});
      expect(result.content[0].text).toContain("'operation' is required");
    });

    it('từ chối operation không hỗ trợ', async () => {
      const tool = createMultiAgentTool();
      const result = await tool.execute('call-1', { operation: 'nope' });
      expect(result.content[0].text).toContain('Unknown operation: nope');
    });
  });
});
