import type { HeadlessRuntime } from '../runtime/runtime';
import type { OwnerProof } from '../stores/ownerProof';
import type { ParamsInput, ParamsSpec } from './params';

export type CommandSurface = 'cli' | 'mcp';

export interface OwnerTerminal {
  /** Shows sensitive text on the alternate screen and wipes it once the owner presses Enter */
  showPrivately(text: string): Promise<void>;
}

export interface ElicitationRequest {
  message: string;
  /** A flat object schema of primitive fields, as MCP form elicitation requires */
  requestedSchema: {
    type: 'object';
    properties: Record<string, Record<string, unknown>>;
    required?: string[];
  };
}

export interface ElicitationResult {
  action: 'accept' | 'decline' | 'cancel';
  content?: Record<string, unknown>;
}

export interface CommandContext {
  runtime: HeadlessRuntime;
  surface: CommandSurface;
  /**
   * Asks the person through the agent host's own dialog, which the model can neither see nor answer. Present only
   * when the host supports MCP form elicitation.
   */
  elicit?(request: ElicitationRequest): Promise<ElicitationResult>;
  /** Aborted when the app stops waiting for the call, for example after its own timeout */
  signal?: AbortSignal;
}

/** The context of an owner command, which runs only after the owner confirmed it in a terminal */
export interface OwnerCommandContext extends CommandContext {
  ownerProof: OwnerProof;
  ownerTerminal: OwnerTerminal;
}

export interface CommandAnnotations {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

interface CommandBase<S extends ParamsSpec, P> {
  /** The MCP tool name */
  name: string;
  /** The CLI command, as words, e.g. `['contacts', 'add']` */
  cliPath: readonly string[];
  title: string;
  description: string;
  surfaces: readonly CommandSurface[];
  params: S;
  annotations?: CommandAnnotations;
  /**
   * Validates and normalizes the input before anything else happens, and looks up what the command acts on. For owner
   * commands it runs before the confirmation, so the owner confirms what will be used.
   */
  prepare?(context: CommandContext, input: ParamsInput<S>): Promise<P>;
}

export interface AgentCommandSpec<S extends ParamsSpec = ParamsSpec, P = unknown, R = unknown>
  extends CommandBase<S, P> {
  access: 'agent';
  run(context: CommandContext, input: P): Promise<R>;
}

/**
 * An owner command widens what an agent may do or reveals custody material. It exists only in the CLI and runs only
 * after the owner confirms it in a terminal.
 */
export interface OwnerCommandSpec<S extends ParamsSpec = ParamsSpec, P = unknown, R = unknown>
  extends CommandBase<S, P> {
  access: 'owner';
  /** What the owner is asked to confirm */
  describeOwnerAction?(input: P): string;
  run(context: OwnerCommandContext, input: P): Promise<R>;
}

/** `P` is what `run` takes: the validated input, or what `prepare` made of it. `R` is what it returns. */
export type CommandSpec<S extends ParamsSpec = ParamsSpec, P = unknown, R = unknown> =
  | AgentCommandSpec<S, P, R>
  | OwnerCommandSpec<S, P, R>;

export function defineCommand<S extends ParamsSpec, P = ParamsInput<S>, R = unknown>(
  spec: AgentCommandSpec<S, P, R>,
): AgentCommandSpec<S, P, R>;
export function defineCommand<S extends ParamsSpec, P = ParamsInput<S>, R = unknown>(
  spec: OwnerCommandSpec<S, P, R>,
): OwnerCommandSpec<S, P, R>;
export function defineCommand(spec: CommandSpec) {
  return spec;
}
