export type ToolName = 'read' | 'search' | 'edit' | 'run' | 'test' | 'git';

export interface ToolCall<T = unknown> {
  name: ToolName;
  input: T;
}

export interface ToolResult<T = unknown> {
  ok: boolean;
  output?: T;
  error?: string;
}

export interface Event<T = unknown> {
  type:
    | 'task_started'
    | 'task_completed'
    | 'plan'
    | 'tool_start'
    | 'tool_result'
    | 'file_patch'
    | 'git_commit'
    | 'run_result'
    | 'permission_required'
    | 'note';
  time: string; // ISO
  schemaVersion?: string;
  data?: T;
}

export interface AgentRequest {
  text: string;
}

export interface AgentContext {
  cwd: string;
}
