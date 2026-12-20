/**
 * Central types re-export from @earendil-works/pi-* SDK.
 *
 * Tất cả types của pi-sdk được import ở đây để các file trong app
 * import từ một nơi duy nhất, không tự khai báo lại, không dùng any/unknown/undefined/void.
 *
 * Mỗi export dưới đây được liệt kê rõ ràng tên theo tên đã xuất từ SDK,
 * không dùng `export *` để tránh shroud tên và dễ trỏ ngụ nguyên gốc.
 */

/* ============================================================================
 * @earendil-works/pi-coding-agent
 * ============================================================================ */

// cli/args.ts
export type { Args } from "@earendil-works/pi-coding-agent";
export { parseArgs } from "@earendil-works/pi-coding-agent";

// config.ts
export { CONFIG_DIR_NAME, getAgentDir, getDocsPath, getExamplesPath, getPackageDir, getReadmePath, VERSION } from "@earendil-works/pi-coding-agent";

// core/agent-session.ts
export { AgentSession, parseSkillBlock } from "@earendil-works/pi-coding-agent";
export type { AgentSessionConfig, AgentSessionEvent, AgentSessionEventListener, ModelCycleResult, ParsedSkillBlock, PromptOptions, SessionStats } from "@earendil-works/pi-coding-agent";

// core/auth-storage.ts
export { readStoredCredential } from "@earendil-works/pi-coding-agent";

// core/cache-warmer.ts
export type { CacheWarmingDecision, CacheWarmingStatus } from "@earendil-works/pi-coding-agent";

// core/compaction/index.ts
export type {
  BranchPreparation,
  BranchSummaryResult,
  CollectEntriesResult,
  CompactionResult,
  CutPointResult,
  FileOperations,
  GenerateBranchSummaryOptions,
} from "@earendil-works/pi-coding-agent";
export {
  DEFAULT_COMPACTION_SETTINGS,
  estimateTokens,
  findCutPoint,
  findTurnStartIndex,
  calculateContextTokens,
  collectEntriesForBranchSummary,
  compact,
  generateBranchSummary,
  generateSummary,
  generateSummaryWithUsage,
  getLastAssistantUsage,
  prepareBranchEntries,
  serializeConversation,
  shouldCompact,
} from "@earendil-works/pi-coding-agent";

// core/event-bus.ts
export { createEventBus } from "@earendil-works/pi-coding-agent";
export type { EventBus, EventBusController } from "@earendil-works/pi-coding-agent";

// core/extensions/index.ts
export type {
  AfterProviderResponseEvent,
  AgentActivityOutcome,
  AgentBeforeSettleEvent,
  AgentBeforeSettleEventResult,
  AgentEndEvent,
  AgentSettledEvent,
  AgentStartEvent,
  AppKeybinding,
  AutocompleteProviderFactory,
  BashToolCallEvent,
  BeforeAgentStartCustomEvent,
  BeforeAgentStartEvent,
  BeforeAgentStartEventResult,
  BeforeAgentStartUserEvent,
  BeforeProviderHeadersEvent,
  BeforeProviderRequestEvent,
  BeforeProviderRequestEventResult,
  BoundaryContextPreview,
  BoundaryResult,
  BoundaryState,
  BuildSystemPromptOptions,
  CacheWarmingDecisionEvent,
  CacheWarmingDecisionEventResult,
  CompactionEntryDraft,
  CompactOptions,
  ContextEditEntryDraft,
  ContextEvent,
  ContextEventResult,
  ContextUsage,
  ContextWithSystemEvent,
  CustomEntryDraft,
  CustomMessageEntryDraft,
  CustomToolCallEvent,
  EditToolCallEvent,
  EntryRenderer,
  EntryRenderOptions,
  ExecOptions,
  ExecResult,
  ExecuteToolOptions,
  Extension,
  ExtensionActions,
  ExtensionAPI,
  ExtensionCommandContext,
  ExtensionCommandContextActions,
  ExtensionContext,
  ExtensionContextActions,
  ExtensionError,
  ExtensionEvent,
  ExtensionFactory,
  ExtensionFlag,
  ExtensionHandler,
  ExtensionRuntime,
  ExtensionShortcut,
  ExtensionToolContext,
  ExtensionUIContext,
  ExtensionUIDialogOptions,
  ExtensionVirtualModel,
  ExtensionWidgetOptions,
  FindToolCallEvent,
  GrepToolCallEvent,
  InlineExtension,
  InputEvent,
  InputEventResult,
  InputSource,
  KeybindingHints,
  LoadExtensionsResult,
  LsToolCallEvent,
  MarkdownMessageType,
  MarkdownTransformContext,
  MarkdownTransformer,
  MarkdownTransformerOptions,
  MarkdownTransformerRegistration,
  McpServersChangeEvent,
  MessageEndEvent,
  MessageEndEventResult,
  MessageRenderer,
  MessageRenderOptions,
  MessageStartEvent,
  MessageUpdateEvent,
  ModelSelectEvent,
  ModelSelectSource,
  NormalizedBuildSystemPromptOptions,
  PowerShellToolCallEvent,
  ProjectTrustContext,
  ProjectTrustEvent,
  ProjectTrustEventDecision,
  ProjectTrustEventResult,
  ProjectTrustHandler,
  ProviderConfig,
  ProviderModelConfig,
  ProviderStreamEvent,
  ReadToolCallEvent,
  RegisteredCommand,
  RegisteredTool,
  ResolvedCommand,
  ResourcesDiscoverEvent,
  ResourcesDiscoverResult,
  SessionBeforeCompactEvent,
  SessionBeforeCompactResult,
  SessionBeforeForkEvent,
  SessionBeforeForkResult,
  SessionBeforeSwitchEvent,
  SessionBeforeSwitchResult,
  SessionBeforeTreeEvent,
  SessionBeforeTreeResult,
  SessionBoundaryDraft,
  SessionCompactEvent,
  SessionCompactFailedEvent,
  SessionInfoChangedEvent,
  SessionShutdownEvent,
  SessionStartEvent,
  SessionTreeEvent,
  SlashCommandInfo,
  SlashCommandSource,
  SourceInfo,
  TerminalInputHandler,
  ThinkingLevelSelectEvent,
  ToolAnnotations,
  ToolCallEvent,
  ToolCallEventResult,
  ToolDefinition,
  ToolExecutionEndEvent,
  ToolExecutionStartEvent,
  ToolExecutionUpdateEvent,
  ToolExposure,
  ToolInfo,
  ToolLoadout,
  ToolLoadoutChanges,
  ToolNamespace,
  ToolRendererResolver,
  ToolRenderers,
  ToolRenderResultOptions,
  ToolResultEvent,
  ToolResultEventResult,
  TurnEndEvent,
  TurnEndEventResult,
  TurnStartEvent,
  UIPromptEndEvent,
  UIPromptKind,
  UIPromptStartEvent,
  UsageRecord,
  UserBashEvent,
  UserBashEventResult,
  WidgetPlacement,
  WorkingIndicatorOptions,
  WriteToolCallEvent,
} from "@earendil-works/pi-coding-agent";
export type {
  AgentToolResult,
  AgentToolUpdateCallback,
  ToolExecutionMode,
} from "@earendil-works/pi-coding-agent";

// core/extensions/index.ts (runtime exports)
export type { ExtensionRunner } from "@earendil-works/pi-coding-agent";
export {
  createExtensionRuntime,
  defineTool,
  discoverAndLoadExtensions,
  isBashToolResult,
  isEditToolResult,
  isFindToolResult,
  isGrepToolResult,
  isLsToolResult,
  isPowerShellToolResult,
  isReadToolResult,
  isToolCallEventType,
  isWriteToolResult,
  wrapRegisteredTool,
  wrapRegisteredTools,
} from "@earendil-works/pi-coding-agent";

// core/footer-data-provider.ts
export type { ReadonlyFooterDataProvider } from "@earendil-works/pi-coding-agent";

// core/mcp-servers.ts
export type { RegisteredMcpServer } from "@earendil-works/pi-coding-agent";

// core/messages.ts
export { convertToLlm } from "@earendil-works/pi-coding-agent";

// core/model-registry.ts
export { ModelRegistry } from "@earendil-works/pi-coding-agent";

// core/model-resolver.ts
export { resolveCliModel, resolveModelScopeWithDiagnostics } from "@earendil-works/pi-coding-agent";
export type { ModelScopeDiagnostic, ResolveCliModelResult, ResolveModelScopeResult, ScopedModel } from "@earendil-works/pi-coding-agent";

// core/model-runtime.ts
export { ModelRuntime, CredentialSynchronizationError } from "@earendil-works/pi-coding-agent";
export type { CreateModelRuntimeOptions, CredentialSynchronizationOperation, ModelRuntimeAuthOverrides } from "@earendil-works/pi-coding-agent";

// core/package-manager.ts
export { DefaultPackageManager } from "@earendil-works/pi-coding-agent";
export type { PackageInstallFailure, PackageManager, PathMetadata, ProgressCallback, ProgressEvent, ResolvedPaths, ResolvedResource } from "@earendil-works/pi-coding-agent";

// core/resource-loader.ts
export { DefaultResourceLoader, loadProjectContextFiles } from "@earendil-works/pi-coding-agent";
export type { ResourceCollision, ResourceDiagnostic, ResourceLoader } from "@earendil-works/pi-coding-agent";

// core/sdk.ts
export {
  AgentSessionRuntime,
  createAgentSession,
  createAgentSessionFromServices,
  createAgentSessionRuntime,
  createAgentSessionServices,
  createBashTool,
  createCodingTools,
  createEditTool,
  createFindTool,
  createGrepTool,
  createLsTool,
  createPowerShellTool,
  createReadOnlyTools,
  createReadTool,
  createWriteTool,
} from "@earendil-works/pi-coding-agent";
export type {
  AgentSessionRuntimeDiagnostic,
  AgentSessionServices,
  CreateAgentSessionFromServicesOptions,
  CreateAgentSessionOptions,
  CreateAgentSessionResult,
  CreateAgentSessionRuntimeFactory,
  CreateAgentSessionRuntimeResult,
  CreateAgentSessionServicesOptions,
  PromptTemplate,
} from "@earendil-works/pi-coding-agent";

// core/session-manager.ts
export type {
  BranchSummaryEntry,
  CompactionEntry,
  ContextEditableContent,
  ContextEditEntry,
  CustomEntry,
  CustomMessageEntry,
  FileEntry,
  ModelChangeEntry,
  NewSessionOptions,
  ProjectedSessionEntry,
  SessionContext,
  SessionEntry,
  SessionEntryBase,
  SessionHeader,
  SessionInfo,
  SessionInfoEntry,
  SessionMessageEntry,
  SessionProjection,
  SessionTreeNode,
  ThinkingLevelChangeEntry,
} from "@earendil-works/pi-coding-agent";
export {
  buildContextEntries,
  buildSessionContext,
  buildSessionProjection,
  CURRENT_SESSION_VERSION,
  getLatestCompactionEntry,
  migrateSessionEntries,
  parseSessionEntries,
  SessionManager,
  sessionEntryToContextMessages,
} from "@earendil-works/pi-coding-agent";

// core/settings-manager.ts
export type {
  CacheWarmingMode,
  CompactionModelOverride,
  CompactionSettings,
  DefaultProjectTrust,
  FullscreenExitOutput,
  ImageSettings,
  PackageSource,
  QuietStartup,
  RetrySettings,
  SettingsManagerCreateOptions,
  TuiMode,
} from "@earendil-works/pi-coding-agent";
export { SettingsManager } from "@earendil-works/pi-coding-agent";

// core/skills.ts
export type { LoadSkillsFromDirOptions, LoadSkillsResult, Skill, SkillFrontmatter } from "@earendil-works/pi-coding-agent";
export { formatSkillsForPrompt, loadSkills, loadSkillsFromDir } from "@earendil-works/pi-coding-agent";

// core/source-info.ts
export { createSyntheticSourceInfo } from "@earendil-works/pi-coding-agent";

// core/tools/edit-diff.ts
export type { EditDiffResult } from "@earendil-works/pi-coding-agent";
export { generateDiffString, generateUnifiedPatch } from "@earendil-works/pi-coding-agent";

// core/tools/index.ts
export type {
  BashOperations,
  BashSpawnContext,
  BashSpawnHook,
  BashToolDetails,
  BashToolInput,
  BashToolOptions,
  EditOperations,
  EditToolDetails,
  EditToolInput,
  EditToolOptions,
  FindOperations,
  FindToolDetails,
  FindToolInput,
  FindToolOptions,
  GrepOperations,
  GrepToolDetails,
  GrepToolInput,
  GrepToolOptions,
  LsOperations,
  LsToolDetails,
  LsToolInput,
  LsToolOptions,
  PowerShellOperations,
  PowerShellSpawnContext,
  PowerShellSpawnHook,
  PowerShellToolDetails,
  PowerShellToolInput,
  PowerShellToolOptions,
  ReadOperations,
  ReadToolDetails,
  ReadToolInput,
  ReadToolOptions,
  ToolsOptions,
  TruncationOptions,
  TruncationResult,
  WriteOperations,
  WriteToolInput,
  WriteToolOptions,
} from "@earendil-works/pi-coding-agent";
export {
  createBashToolDefinition,
  createEditToolDefinition,
  createFindToolDefinition,
  createGrepToolDefinition,
  createLocalBashOperations,
  createLocalPowerShellOperations,
  createLsToolDefinition,
  createPowerShellToolDefinition,
  createReadToolDefinition,
  createWriteToolDefinition,
  DEFAULT_MAX_BYTES,
  DEFAULT_MAX_LINES,
  formatSize,
  truncateHead,
  truncateLine,
  truncateTail,
  withFileMutationQueue,
} from "@earendil-works/pi-coding-agent";

// core/tools/render-utils.ts
export { formatReadLineRange } from "@earendil-works/pi-coding-agent";

// core/trust-manager.ts
export type { ProjectTrustUpdate } from "@earendil-works/pi-coding-agent";
export { hasTrustRequiringProjectResources, ProjectTrustStore } from "@earendil-works/pi-coding-agent";

// core/virtual-models.ts
export type {
  ModelRoute,
  ModelRouteReason,
  ModelRouteRequest,
  VirtualModelDefinition,
  VirtualModelStateData,
} from "@earendil-works/pi-coding-agent";
export { VIRTUAL_MODEL_STATE_ENTRY } from "@earendil-works/pi-coding-agent";

// extensions/codemode/index.ts
export { createCodemodeExtension } from "@earendil-works/pi-coding-agent";
export type { CodemodeExtensionOptions } from "@earendil-works/pi-coding-agent";

// extensions/mcp/config.ts
export type { LoadedMcpConfig, McpExposure, McpServerConfig, McpServerEntry } from "@earendil-works/pi-coding-agent";

// extensions/mcp/index.ts
export { createMcpExtension } from "@earendil-works/pi-coding-agent";
export type { McpExtensionOptions, McpTransportFactory } from "@earendil-works/pi-coding-agent";

// extensions/tool-search/index.ts
export { createToolSearchExtension } from "@earendil-works/pi-coding-agent";

// main.ts
export type { MainOptions } from "@earendil-works/pi-coding-agent";
export { main } from "@earendil-works/pi-coding-agent";

// modes/index.ts
export type {
  JsonAgentSessionEvent,
  ModelInfo,
  PrintModeOptions,
  RpcClientOptions,
  RpcCommand,
  RpcEventListener,
  RpcExtensionUIRequest,
  RpcExtensionUIResponse,
  RpcResponse,
  RpcSessionState,
} from "@earendil-works/pi-coding-agent";
export { InteractiveMode, RpcClient, runPrintMode, runRpcMode } from "@earendil-works/pi-coding-agent";

// modes/interactive/components/index.ts
export type {
  CustomEditorOptions,
  RenderDiffOptions,
  SettingsCallbacks,
  SettingsConfig,
  ToolExecutionOptions,
  VisualTruncateResult,
} from "@earendil-works/pi-coding-agent";
export {
  ArminComponent,
  AssistantMessageComponent,
  BashExecutionComponent,
  BorderedLoader,
  BranchSummaryMessageComponent,
  CompactionSummaryMessageComponent,
  CustomEditor,
  CustomMessageComponent,
  DynamicBorder,
  ExtensionEditorComponent,
  ExtensionInputComponent,
  ExtensionSelectorComponent,
  FooterComponent,
  keyHint,
  keyText,
  LoginDialogComponent,
  ModelSelectorComponent,
  OAuthSelectorComponent,
  rawKeyHint,
  renderDiff,
  SessionSelectorComponent,
  SettingsSelectorComponent,
  ShowImagesSelectorComponent,
  SkillInvocationMessageComponent,
  ThemeSelectorComponent,
  ThinkingSelectorComponent,
  ToolExecutionComponent,
  TreeSelectorComponent,
  truncateToVisualLines,
  UserMessageComponent,
  UserMessageSelectorComponent,
} from "@earendil-works/pi-coding-agent";

// modes/interactive/theme/theme.ts
export type {
  ThemeAppearance,
  ThemeBg,
  ThemeColor,
  ThemeStyle,
  ThemeToken,
} from "@earendil-works/pi-coding-agent";
export { getLanguageFromPath, getMarkdownTheme, getSelectListTheme, getSettingsListTheme, highlightCode, initTheme, Theme } from "@earendil-works/pi-coding-agent";

// utils/clipboard.ts
export { copyToClipboard } from "@earendil-works/pi-coding-agent";

// utils/frontmatter.ts
export { parseFrontmatter, stripFrontmatter } from "@earendil-works/pi-coding-agent";

// utils/image-convert.ts
export { convertToPng } from "@earendil-works/pi-coding-agent";

// utils/image-resize.ts
export { formatDimensionNote, resizeImage } from "@earendil-works/pi-coding-agent";
export type { ResizedImage } from "@earendil-works/pi-coding-agent";

// utils/mime.ts
export { detectSupportedImageMimeTypeFromFile } from "@earendil-works/pi-coding-agent";

// utils/shell.ts
export { getPowerShellConfig, getShellConfig, SHELL_COMMAND_ENV_VAR } from "@earendil-works/pi-coding-agent";
export type { ShellConfig } from "@earendil-works/pi-coding-agent";

/* ============================================================================
 * @earendil-works/pi-ai
 * ============================================================================ */

// api/anthropic-messages.ts
export type { AnthropicEffort, AnthropicOptions, AnthropicThinkingDisplay } from "@earendil-works/pi-ai";

// api/azure-openai-responses.ts
export type { AzureOpenAIResponsesOptions } from "@earendil-works/pi-ai";

// api/bedrock-converse-stream.ts
export type { BedrockOptions, BedrockThinkingDisplay } from "@earendil-works/pi-ai";

// api/google-generative-ai.ts
export type { GoogleOptions } from "@earendil-works/pi-ai";

// api/google-shared.ts
export type { GoogleApiThinkingLevel, ResolvedGoogleThinkingLevel } from "@earendil-works/pi-ai";

// api/google-vertex.ts
export type { GoogleVertexOptions } from "@earendil-works/pi-ai";

// api/lazy.ts
export * from "@earendil-works/pi-ai";

// api/mistral-conversations.ts
export type { MistralOptions } from "@earendil-works/pi-ai";

// api/openai-codex-responses.ts
export type { OpenAICodexResponsesOptions, OpenAICodexWebSocketDebugStats } from "@earendil-works/pi-ai";

// api/openai-completions.ts
export type { OpenAICompletionsOptions } from "@earendil-works/pi-ai";

// api/openai-responses.ts
export type { OpenAIResponsesOptions } from "@earendil-works/pi-ai";

// api/pi-decision.ts
export type { PiDecisionOptions, PiDecisionRequest, PiDecisionResponse } from "@earendil-works/pi-ai";

// api/pi-image.ts
export type { PiImageOptions, PiImageRequest, PiImageResponse } from "@earendil-works/pi-ai";

// api/pi-messages.ts
export type { PiMessagesEvent, PiMessagesOptions, PiMessagesRewriteImpact } from "@earendil-works/pi-ai";

// auth/context.ts
export * from "@earendil-works/pi-ai";

// auth/credential-store.ts
export * from "@earendil-works/pi-ai";

// auth/helpers.ts
export * from "@earendil-works/pi-ai";

// auth/types.ts
export * from "@earendil-works/pi-ai";

// cache-warming.ts
export * from "@earendil-works/pi-ai";

// compat/extension-oauth-types.ts
export type {
  OAuthAuthInfo,
  OAuthDeviceCodeInfo,
  OAuthLoginCallbacks,
  OAuthPrompt,
  OAuthSelectOption,
  OAuthSelectPrompt,
} from "@earendil-works/pi-ai";

// models.ts
export * from "@earendil-works/pi-ai";

// models-store.ts
export * from "@earendil-works/pi-ai";

// providers/faux.ts
export * from "@earendil-works/pi-ai";

// session-resources.ts
export * from "@earendil-works/pi-ai";

// types.ts
export * from "@earendil-works/pi-ai";

// utils/diagnostics.ts
export * from "@earendil-works/pi-ai";

// utils/event-stream.ts
export * from "@earendil-works/pi-ai";

// utils/identity.ts
export * from "@earendil-works/pi-ai";

// utils/json-parse.ts
export * from "@earendil-works/pi-ai";

// utils/overflow.ts
export * from "@earendil-works/pi-ai";

// utils/retry.ts
export * from "@earendil-works/pi-ai";

// utils/streaming-json.ts
export * from "@earendil-works/pi-ai";

// utils/string-enum.ts
export * from "@earendil-works/pi-ai";

// utils/text.ts
export { contentText, getSystemMessageText, renderSystemMessageUpdate } from "@earendil-works/pi-ai";

// utils/transcript.ts
export * from "@earendil-works/pi-ai";

// utils/uuid.ts
export { uuidv7 } from "@earendil-works/pi-ai";

// utils/validation.ts
export * from "@earendil-works/pi-ai";

// utils/version.ts
export { PI_AI_VERSION } from "@earendil-works/pi-ai";

/* ============================================================================
 * @earendil-works/pi-tui
 * ============================================================================ */

// autocomplete.ts
export type { AutocompleteItem, AutocompleteProvider, AutocompleteSuggestions, SlashCommand } from "@earendil-works/pi-tui";
export { CombinedAutocompleteProvider } from "@earendil-works/pi-tui";

// colors.ts
export type {
  Color,
  ColorMixSpace,
  IndexedColor,
  OkhslChannels,
  OklchChannels,
  OklchColorValue,
  RgbColorValue,
  TerminalColorMode,
  TextAttributes,
  TextStyle,
} from "@earendil-works/pi-tui";
export {
  backgroundAnsi,
  colorToHex,
  colorToOkhsl,
  colorToOklch,
  colorToRgb,
  foregroundAnsi,
  indexedColor,
  mixColors,
  okhslColor,
  parseColor,
  rgbColor,
  styleText,
  styleTextWithAnsi,
} from "@earendil-works/pi-tui";

// components/box.ts
export { Box } from "@earendil-works/pi-tui";

// components/cancellable-loader.ts
export { CancellableLoader } from "@earendil-works/pi-tui";

// components/editor.ts
export type { EditorOptions, EditorTheme } from "@earendil-works/pi-tui";
export { Editor } from "@earendil-works/pi-tui";

// components/h-stack.ts
export { HStack } from "@earendil-works/pi-tui";

// components/image.ts
export type { ImageOptions, ImageTheme, ImageTranscoder } from "@earendil-works/pi-tui";
export { Image, setImageTranscoder } from "@earendil-works/pi-tui";

// components/input.ts
export { Input } from "@earendil-works/pi-tui";

// components/loader.ts
export type { LoaderIndicatorOptions } from "@earendil-works/pi-tui";
export { Loader } from "@earendil-works/pi-tui";

// components/markdown.ts
export type { DefaultTextStyle, MarkdownOptions, MarkdownTheme } from "@earendil-works/pi-tui";
export { Markdown } from "@earendil-works/pi-tui";

// components/mouse-region.ts
export type { MouseRegionHandler } from "@earendil-works/pi-tui";
export { MouseRegion } from "@earendil-works/pi-tui";

// components/scroll-view.ts
export type { ScrollViewOptions, ScrollViewScrollbar, ScrollViewScrollToOptions } from "@earendil-works/pi-tui";
export { ScrollView } from "@earendil-works/pi-tui";

// components/select-list.ts
export type { SelectItem, SelectListLayoutOptions, SelectListTheme, SelectListTruncatePrimaryContext } from "@earendil-works/pi-tui";
export { SelectList } from "@earendil-works/pi-tui";

// components/settings-list.ts
export type { SettingItem, SettingsListTheme } from "@earendil-works/pi-tui";
export { SettingsList } from "@earendil-works/pi-tui";

// components/spacer.ts
export { Spacer } from "@earendil-works/pi-tui";

// components/text.ts
export { Text } from "@earendil-works/pi-tui";

// components/truncated-text.ts
export { TruncatedText } from "@earendil-works/pi-tui";

// components/v-stack.ts
export type { StackChild, StackEntry, StackEntryOptions, StackOptions } from "@earendil-works/pi-tui";
export { VStack } from "@earendil-works/pi-tui";

// editor-component.ts
export type { EditorComponent } from "@earendil-works/pi-tui";

// fuzzy.ts
export type { FuzzyMatch } from "@earendil-works/pi-tui";
export { fuzzyFilter, fuzzyMatch } from "@earendil-works/pi-tui";

// keybindings.ts
export type {
  Keybinding,
  KeybindingConflict,
  KeybindingDefinition,
  KeybindingDefinitions,
  Keybindings,
  KeybindingsConfig,
} from "@earendil-works/pi-tui";
export { KeybindingsManager, setKeybindings, TUI_KEYBINDINGS } from "@earendil-works/pi-tui";

// keys.ts
export type { KeyEventType, KeyId } from "@earendil-works/pi-tui";
export {
  decodeKittyPrintable,
  decodePrintableKey,
  isKeyRelease,
  isKeyRepeat,
  isKittyProtocolActive,
  Key,
  matchesKey,
  parseKey,
  setKittyProtocolActive,
} from "@earendil-works/pi-tui";

// latex.ts
export type { RenderLatexOptions } from "@earendil-works/pi-tui";
export { renderLatex } from "@earendil-works/pi-tui";

// native-platform.ts
export type { NativeClipboard } from "@earendil-works/pi-tui";
export { getNativeClipboard } from "@earendil-works/pi-tui";

// oklab.ts
export { oklabToOkhslLightness } from "@earendil-works/pi-tui";

// program-resume.ts
export type { ProgramResumeCommand, ProgramResumeSender } from "@earendil-works/pi-tui";
export { formatProgramResume, formatProgramResumeClear, takeProgramResumeToken } from "@earendil-works/pi-tui";

// program-status.ts
export type { ProgramStatus } from "@earendil-works/pi-tui";
export { formatProgramStatus } from "@earendil-works/pi-tui";

// stdin-buffer.ts
export type { StdinBufferEventMap, StdinBufferOptions } from "@earendil-works/pi-tui";
export { StdinBuffer } from "@earendil-works/pi-tui";

// terminal.ts
export type { Terminal } from "@earendil-works/pi-tui";
export { isAppleTerminalSession, ProcessTerminal } from "@earendil-works/pi-tui";

// terminal-colors.ts
export type { RgbColor, TerminalColorScheme, TerminalColors } from "@earendil-works/pi-tui";
export { parseTerminalColorSchemeReport } from "@earendil-works/pi-tui";

// terminal-image.ts
export type {
  CellDimensions,
  ImageDimensions,
  ImageProtocol,
  ImageRenderOptions,
  TerminalCapabilities,
} from "@earendil-works/pi-tui";
export {
  allocateImageId,
  calculateImageRows,
  deleteAllKittyImages,
  deleteKittyImage,
  detectCapabilities,
  encodeITerm2,
  encodeKitty,
  getCapabilities,
  getCellDimensions,
  getGifDimensions,
  getImageDimensions,
  getJpegDimensions,
  getPngDimensions,
  getTerminalColorMode,
  getWebpDimensions,
  hyperlink,
  imageFallback,
  renderImage,
  resetCapabilitiesCache,
  setCapabilities,
  setCapabilityOverrides,
  setCellDimensions,
} from "@earendil-works/pi-tui";

// tui.ts
export type {
  Component,
  Focusable,
  OverlayAnchor,
  OverlayBounds,
  OverlayHandle,
  OverlayMargin,
  OverlayOptions,
  OverlayUnfocusOptions,
  SizeValue,
  TUI,
  TuiInputListener,
  TuiInputListenerResult,
  TuiMouseButton,
  TuiMouseEvent,
  TuiMouseEventResult,
  TuiMouseEventType,
  TuiStopOptions,
  ViewportTUI,
} from "@earendil-works/pi-tui";
export {
  Container,
  CURSOR_MARKER,
  compositeTuiLine,
  isFocusable,
  isViewportTUI,
  renderFakeCursor,
} from "@earendil-works/pi-tui";

// tui-alt-screen.ts
export type { TuiAltScreenOptions } from "@earendil-works/pi-tui";
export { TuiAltScreen } from "@earendil-works/pi-tui";

// tui-main-screen.ts
export type { TuiMainScreenRenderState } from "@earendil-works/pi-tui";
export { TuiMainScreen } from "@earendil-works/pi-tui";

// utils.ts
export {
  getOsc8LinkAtColumn,
  replaceControlCharacters,
  sliceByColumn,
  stripTerminalSequences,
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";

// wheel-scroll.ts
export type { WheelScrollLines } from "@earendil-works/pi-tui";

/* ============================================================================
 * @earendil-works/pi-agent-core
 * ============================================================================ */

// agent.ts
export type { QueueMode, AgentInitialState } from "@earendil-works/pi-agent-core";
export type { AgentOptions } from "@earendil-works/pi-agent-core";
export { Agent } from "@earendil-works/pi-agent-core";

// agent-loop.ts
export type { AgentEventSink, ToolCallHooks, RunToolCallOptions } from "@earendil-works/pi-agent-core";
export { DEFAULT_AGENT_IDENTITY, agentLoop, agentLoopContinue, runAgentLoop, runAgentLoopContinue, runToolCall } from "@earendil-works/pi-agent-core";

// proxy.ts
export type { ProxyAssistantMessageEvent, ProxyStreamOptions } from "@earendil-works/pi-agent-core";
export { streamProxy } from "@earendil-works/pi-agent-core";

// stream-fn.ts
export { setDefaultStreamFn } from "@earendil-works/pi-agent-core";

// types.ts
export type {
  StreamFn,
  AgentToolCall,
  BeforeToolCallResult,
  AfterToolCallResult,
  BeforeToolCallContext,
  AfterToolCallContext,
  AgentTurnContext,
  AgentTurnDecision,
  FinishTurn,
  AgentLoopTurnUpdate,
  PrepareRequestContext,
  AgentRequestUpdate,
  PrepareRequest,
  PrepareNextTurnContext,
  AgentLoopConfig,
  ThinkingLevel,
  CustomAgentMessages,
  AgentMessage,
  AgentState,
  AgentToolCallOutcome,
  AgentToolParams,
  AgentTool,
  AgentContext,
  AgentEvent,
} from "@earendil-works/pi-agent-core";
