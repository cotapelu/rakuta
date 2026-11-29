// Re-export main extension as module entry point
export { default } from './prompt-hook-extension.js';

// Named export for programmatic access if needed. `export { default as name }`
// re-exports the same function object, so both spellings carry the identical
// factory and there is exactly one implementation to keep in sync.
export { default as promptHookExtension } from './prompt-hook-extension.js';