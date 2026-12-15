/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      severity: 'warn',
      comment:
        "This dependency is part of a circular relationship. You might want to revise " +
        "your solution (i.e. use dependency inversion, make sure the modules have a single responsibility) ",
      from: {},
      to: {
        circular: true
      }
    },
    {
      name: 'no-orphans',
      comment:
        "This is an orphan module - it's likely not used (anymore?). Either use it or " +
        "remove it. If it's logical this module is an orphan (i.e. it's a config file), " +
        "add an exception for it in your dependency-cruiser configuration. By default " +
        "this rule does not scrutinize dot-files (e.g. .eslintrc.js), TypeScript declaration " +
        "files (.d.ts), tsconfig.json and some of the babel and webpack configs.",
      severity: 'warn',
      from: {
        orphan: true,
        pathNot: [
          '(^|/)[.][^/]+[.](?:js|cjs|mjs|ts|cts|mts|json)$',
          '[.]d[.]ts$',
          '(^|/)tsconfig[.]json$',
          '(^|/)(?:babel|webpack)[.]config[.](?:js|cjs|mjs|ts|cts|mts|json)$',
          // --- Load-by-path subsystems (exceptions, not tolerances) ---
          // Each of these is imported through a path its loader computes at
          // runtime, so no static import edge exists for this rule to follow.
          // Keeping them as *unreported* warnings instead means a genuinely
          // orphaned new file hides among 13 expected ones — the Cycle 16
          // failure mode in reverse: noise that makes the signal invisible.
          //
          // Capability plugins: manifest.json names each capability's `execute`
          // and optional `renderer` by relative path; the plugin loader imports
          // exactly those (see plugin-loader.ts).
          '^src/extensions/capability-system/plugins/',
          // master-tool slash commands: command-registry.ts readdir-scans this
          // directory and loadCommandMetadata()s each file by its full path.
          '^src/extensions/master-tool/commands/',
          // Custom provider id list, consumed by scripts/generate-custom-models.ts
          // through a dynamic `await import()`. The scripts live outside the
          // analyzed prefix (^src), so the edge is invisible from here.
          '^src/extensions/providers/registry[.]ts$'
        ]
      },
      to: {},
    },
    {
      name: 'no-deprecated-core',
      comment:
        'A module depends on a node core module that has been deprecated. Find an alternative - these are ' +
        "bound to exist - node doesn't deprecate lightly.",
      severity: 'warn',
      from: {},
      to: {
        dependencyTypes: ['core'],
        path: [
          '^v8/tools/codemap$',
          '^v8/tools/consarray$',
          '^v8/tools/csvparser$',
          '^v8/tools/logreader$',
          '^v8/tools/profile_view$',
          '^v8/tools/profile$',
          '^v8/tools/SourceMap$',
          '^v8/tools/splaytree$',
          '^v8/tools/tickprocessor-driver$',
          '^v8/tools/tickprocessor$',
          '^node-inspect/lib/_inspect$',
          '^node-inspect/lib/internal/inspect_client$',
          '^node-inspect/lib/internal/inspect_repl$',
          '^async_hooks$',
          '^punycode$',
          '^domain$',
          '^constants$',
          '^sys$',
          '^_linklist$',
          '^_stream_wrap$'
        ],
      }
    },
    {
      name: 'not-to-deprecated',
      comment:
        'This module uses a (version of an) npm module that has been deprecated. Either upgrade to a later ' +
        'version of that module, or find an alternative. Deprecated modules are a security risk.',
      severity: 'warn',
      from: {},
      to: {
        dependencyTypes: ['deprecated']
      }
    },
    {
      name: 'no-non-package-json',
      severity: 'error',
      comment:
        "This module depends on an npm package that isn't in the 'dependencies' section of your package.json. " +
        "That's problematic as the package either (1) won't be available on live (2 - worse) will be " +
        "available on live with an non-guaranteed version. Fix it by adding the package to the dependencies " +
        "in your package.json.",
      from: {},
      to: {
        dependencyTypes: ['npm-no-pkg', 'npm-unknown']
      }
    },
    {
      name: 'not-to-unresolvable',
      comment:
        "This module depends on a module that cannot be found ('resolved to disk'). If it's an npm " +
        'module: add it to your package.json. In all other cases you likely already know what to do.',
      severity: 'error',
      from: {},
      to: {
        couldNotResolve: true
      }
    },
    {
      name: 'no-duplicate-dep-types',
      comment:
        "Likely this module depends on an external ('npm') package that occurs more than once " +
        "in your package.json i.e. both as a devDependencies and in dependencies. This will cause " +
        "maintenance problems later on.",
      severity: 'warn',
      from: {},
      to: {
        moreThanOneDependencyType: true,
        dependencyTypesNot: ["type-only"]
      }
    },

    // ============================================================
    // CUSTOM ARCHITECTURE RULES — calibrated to THIS repo's actual architecture.
    //
    // NOTE (ADR-0001): rakuta is a CLI/SDK plugin host, NOT a modular monolith.
    // There are no Domain/Application/Infrastructure layers and no per-module
    // packages, so the layer-boundary rules from FULL.md §3 do not apply and are
    // intentionally NOT encoded here (aspirational rules that match zero paths
    // give false assurance — FULL.md §28.1: '0 errors' can mean '0 rules').
    // The enforceable contract for this codebase is:
    //   1. The CLI presentation layer must not reach into extension/tool internals
    //      (it may only use public barrels: index.ts / factory seams).
    //   2. Feature extension subsystems must not import each other's internals
    //      directly; shared code lives in utils/, logger.ts, package-root.ts,
    //      types/, prompts/ and is importable by any subsystem.
    //   3. Only extensions/factory.ts (the registry) may aggregate subsystems.

    {
      name: 'no-cli-to-internals',
      comment:
        'CLI presentation layer (src/cli/) must not reach into extensions/ or tools/ internals. ' +
        'Use the public barrel (index.ts) or the runtime seam instead. ' +
        'Rationale: FULL.md §3.3 — Api must not bypass Application.',
      severity: 'error',
      from: {
        path: '^src/cli'
      },
      to: {
        path: '^src/(extensions|tools)/',
        pathNot: '(^|/)(index|factory)[.]ts$'
      }
    },
    {
      name: 'no-runtime-to-cli',
      comment:
        'Runtime layer must not import the CLI presentation layer (src/cli/**). ' +
        'Dependencies point inward only: main.ts -> runtime -> extensions/tools.',
      severity: 'error',
      from: {
        path: '^src/runtime'
      },
      to: {
        path: '^src/cli'
      }
    },
    {
      name: 'not-to-spec',
      comment:
        'This module depends on a spec (test) file. The responsibility of a spec file is to test code. ' +
        "If there's something in a spec that's of use to other modules, it doesn't have that single " +
        'responsibility anymore. Factor it out into (e.g.) a separate utility/ helper or a mock.',
      severity: 'error',
      from: {},
      to: {
        path: '[.](?:spec|test)[.](?:js|mjs|cjs|jsx|ts|mts|cts|tsx)$'
      }
    },
    {
      name: 'not-to-dev-dep',
      severity: 'error',
      comment:
        "This module depends on an npm package from the 'devDependencies' section of your " +
        'package.json. It looks like something that ships to production, though. To prevent problems ' +
        "with npm packages that aren't there on production declare it (only!) in the 'dependencies'" +
        'section of your package.json. If this module is development only - add it to the ' +
        'from.pathNot re of the not-to-dev-dep rule in the dependency-cruiser configuration',
      from: {
        path: '^(src)',
        pathNot: '[.](?:spec|test)[.](?:js|mjs|cjs|jsx|ts|mts|cts|tsx)$'
      },
      to: {
        dependencyTypes: ['npm-dev'],
        dependencyTypesNot: ['type-only'],
        pathNot: ['node_modules/@types/']
      }
    },
    {
      name: 'optional-deps-used',
      severity: 'info',
      comment:
        "This module depends on an npm package that is declared as an optional dependency " +
        "in your package.json. As this makes sense in limited situations only, it's flagged here. " +
        "If you use an optional dependency here by design - add an exception to your" +
        "dependency-cruiser configuration.",
      from: {},
      to: {
        dependencyTypes: ['npm-optional']
      }
    },
    {
      name: 'peer-deps-used',
      comment:
        "This module depends on an npm package that is declared as a peer dependency " +
        "in your package.json. This makes sense if your package is e.g. a plugin, but in " +
        "other cases - maybe not so much. If the use of a peer dependency is intentional " +
        "add an exception to your dependency-cruiser configuration.",
      severity: 'warn',
      from: {},
      to: {
        dependencyTypes: ['npm-peer']
      }
    }
  ],
  options: {
    prefix: '^src',
    tsConfig: {
      fileName: 'tsconfig.json'
    },
    exclude: 'node_modules|(/|^)(dist|coverage|vendor)/|__tests__|(/|^)tests/|[.]test[.]ts$',
    progress: {
      type: 'cli-feedback'
    },
    doNotFollow: {
      path: ['node_modules']
    },
    tsPreCompilationDeps: true,
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
      extensions: ['.ts', '.d.ts'],
      mainFields: ['module', 'main', 'types', 'typings'],
    },
    skipAnalysisNotInRules: true,
  }
};