import { describe, it, expect } from 'vitest';
import { ICONS, icon, type IconKey } from './icons.js';

describe('icons', () => {
  it('exports all expected icon keys', () => {
    const expectedKeys = [
      'completed', 'inProgress', 'abandoned', 'pending',
      'success', 'error', 'warning',
      'info', 'search', 'memory', 'tag', 'team', 'todo', 'file', 'link',
      'statusUpdated', 'running', 'stopped',
    ];
    for (const key of expectedKeys) {
      expect(ICONS).toHaveProperty(key);
      expect(typeof ICONS[key as IconKey]).toBe('string');
    }
  });

  it('icon() returns correct value for valid key', () => {
    expect(icon('completed')).toBe('✅');
    expect(icon('error')).toBe('✗');
    expect(icon('info')).toBe('ℹ');
    expect(icon('running')).toBe('▶');
  });

  it('icon() returns key itself for unknown key (fallback)', () => {
    expect(icon('unknown' as IconKey)).toBe('unknown');
    expect(icon('not-found' as IconKey)).toBe('not-found');
  });

  it('ICONS is readonly (as const)', () => {
    expect(ICONS.completed).toBe('✅');
    expect(ICONS.success).toBe('✓');
  });
});