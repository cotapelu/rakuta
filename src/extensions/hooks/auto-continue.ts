#!/usr/bin/env node
import { createLogger } from "../utils/logger.js";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import * as path from "node:path";
import { existsSync, readFileSync } from "node:fs";

const DEFAULT_IDLE_TIMEOUT_MS = 30_000;
const DEFAULT_IDLE_MESSAGE = "Continue next task in docs/TODO.md, remember update done and git commit.";
const REMINDER_FILE = "AUTO-CONTINUE.md";

// Create logger for this hook
const logger = createLogger('AutoContinue');

function findProjectRoot(startPath: string): string {
	let current = startPath;
	const root = path.parse(current).root;
	while (current && current !== root) {
		if (
			existsSync(path.join(current, "package.json")) ||
			existsSync(path.join(current, ".git")) ||
			existsSync(path.join(current, "pi.config.json"))
		) {
			return current;
		}
		const parent = path.dirname(current);
		if (parent === current) break;
		current = parent;
	}
	return startPath;
}

function loadReminderMessage(): string {
	try {
		const projectRoot = findProjectRoot(process.cwd());
		const filePath = path.join(projectRoot, REMINDER_FILE);
		if (existsSync(filePath)) {
			const content = readFileSync(filePath, "utf-8");
			const trimmed = content.trim();
			if (trimmed) {
				logger.log(`[AutoContinue] Loaded reminder from ${filePath}`);
				return trimmed;
			}
		}
	} catch (error) {
		logger.error("[AutoContinue] Failed to load reminder file", { error });
	}
	logger.log("[AutoContinue] Using default message");
	return DEFAULT_IDLE_MESSAGE;
}

const IDLE_MESSAGE = loadReminderMessage();

type GnpiCommand = { type: 'off' | 'on' | 'timeout' | 'toggle'; seconds?: number };

interface AutoContinueState {
	enabled: boolean;
	idleTimeoutMs: number;
	idleTimer: ReturnType<typeof setTimeout> | null;
}

function parseGnpiCommand(args: string): GnpiCommand {
	const parts = args.trim().split(/\s+/);
	const command = parts[0].toLowerCase();

	if (command === 'off' || command === '0') return { type: 'off' };
	if (command === 'on' || command === '1') return { type: 'on' };

	const timeoutSec = parseInt(parts[0], 10);
	if (!isNaN(timeoutSec) && timeoutSec > 0) return { type: 'timeout', seconds: timeoutSec };

	return { type: 'toggle' };
}

function handleOffCommand(
	state: AutoContinueState,
	ctx: ExtensionContext,
): void {
	state.enabled = false;
	if (state.idleTimer) {
		clearTimeout(state.idleTimer);
		state.idleTimer = null;
	}
	if (ctx.hasUI) {
		ctx.ui.notify('Auto-continue đã TẮT', 'info');
	}
}

function handleOnCommand(
	state: AutoContinueState,
	ctx: ExtensionContext,
): boolean {
	const shouldStart = ctx.isIdle();
	if (ctx.hasUI) {
		ctx.ui.notify(`Auto-continue đã BẬT - ${state.idleTimeoutMs / 1000}s timeout`, 'info');
	}
	state.enabled = true;
	state.idleTimer = null;
	return shouldStart;
}

function handleTimeoutCommand(
	state: AutoContinueState,
	timeoutSec: number,
	ctx: ExtensionContext,
): void {
	state.idleTimeoutMs = timeoutSec * 1000;
	if (ctx.hasUI) {
		ctx.ui.notify(`Auto-continue timeout set to ${timeoutSec} giây`, 'info');
	}
}

function handleToggleCommand(
	state: AutoContinueState,
	ctx: ExtensionContext,
): boolean {
	state.enabled = !state.enabled;
	if (state.enabled) {
		if (ctx.hasUI) {
			ctx.ui.notify(`Auto-continue đã BẬT - timeout=${state.idleTimeoutMs / 1000}s`, 'info');
		}
		return ctx.isIdle();
	}
	if (state.idleTimer) {
		clearTimeout(state.idleTimer);
		state.idleTimer = null;
	}
	if (ctx.hasUI) {
		ctx.ui.notify('Auto-continue đã TẮT', 'info');
	}
	return false;
}

function startIdleTimer(
	state: AutoContinueState,
	pi: ExtensionAPI,
): void {
	if (!state.enabled) return;
	if (state.idleTimer) return;
	state.idleTimer = setTimeout(() => {
		if (state.enabled) {
			pi.sendMessage(
				{ customType: 'auto-continue', content: IDLE_MESSAGE, display: false },
				{ triggerTurn: true, deliverAs: 'followUp' },
			);
		}
		state.idleTimer = null;
	}, state.idleTimeoutMs);
}

function registerGnpiCommand(
	pi: ExtensionAPI,
	state: AutoContinueState,
): void {
	pi.registerCommand('gnpi', {
		description: 'Toggle auto-continue: /gnpi [on|off|seconds]',
		handler: async (args: string, ctx: ExtensionContext) => {
			const cmd = parseGnpiCommand(args);
			await handleGnpiCommand(cmd, state, ctx, pi);
		},
	});
}

/** Xử lý command gnpi đã được parse. */
async function handleGnpiCommand(
	cmd: GnpiCommand,
	state: AutoContinueState,
	ctx: ExtensionContext,
	pi: ExtensionAPI,
): Promise<void> {
	if (cmd.type === 'off') {
		handleOffCommand(state, ctx);
		return;
	}

	if (cmd.type === 'on') {
		if (handleOnCommand(state, ctx)) startIdleTimer(state, pi);
		return;
	}

	if (cmd.type === 'timeout') {
		handleTimeoutCommand(state, cmd.seconds!, ctx);
		return;
	}

	if (handleToggleCommand(state, ctx)) startIdleTimer(state, pi);
}

function registerSessionShutdown(
	pi: ExtensionAPI,
	state: AutoContinueState,
): void {
	pi.on('session_shutdown', () => {
		if (state.idleTimer) {
			clearTimeout(state.idleTimer);
			state.idleTimer = null;
		}
	});
}

export default function (pi: ExtensionAPI): any {
	logger.info('Extension loaded - registering gnpi command');
	const state: AutoContinueState = {
		enabled: false,
		idleTimeoutMs: DEFAULT_IDLE_TIMEOUT_MS,
		idleTimer: null,
	};

	registerSessionShutdown(pi, state);
	registerGnpiCommand(pi, state);

	pi.on('agent_end', () => {
		if (!state.enabled) return;
		startIdleTimer(state, pi);
	});

	pi.on('session_compact', () => {
		if (!state.enabled) return;
		startIdleTimer(state, pi);
	});

	// Return empty object to satisfy extension discovery
	return {};
}
