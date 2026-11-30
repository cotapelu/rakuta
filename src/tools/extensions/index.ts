/**
 * Extensions module - Export extension framework and built-in extensions
 */

export type { Extension } from './registry.js';
export { ExtensionRegistry, getExtensionRegistry, resetExtensionRegistry } from './registry.js';
export { GitExtension } from './git/git-extension.js';
