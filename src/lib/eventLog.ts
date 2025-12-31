import { promises as fs } from 'fs';
import path from 'path';
import { Event } from '../types';

export class EventLog {
  constructor(private filePath: string) {}

  static async create(defaultDir = '.vibecheck', fileName = 'events.jsonl') {
    const filePath = path.join(process.cwd(), defaultDir, fileName);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    // Ensure file exists
    try {
      await fs.access(filePath);
    } catch {
      await fs.writeFile(filePath, '', 'utf8');
    }
    return new EventLog(filePath);
  }

  static async createAt(baseDir: string, defaultDir = '.vibecheck', fileName = 'events.jsonl') {
    const filePath = path.join(baseDir, defaultDir, fileName);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    try {
      await fs.access(filePath);
    } catch {
      await fs.writeFile(filePath, '', 'utf8');
    }
    return new EventLog(filePath);
  }

  async append<T>(event: Event<T>) {
    const line = JSON.stringify({ schemaVersion: '1', ...event }) + '\n';
    await fs.appendFile(this.filePath, line, 'utf8');
  }

  path() {
    return this.filePath;
  }
}

export interface EventWriter {
  append<T>(event: Event<T>): Promise<void>;
  path(): string;
}

export class CombinedEventLog implements EventWriter {
  constructor(private logs: EventLog[], private context?: Record<string, any>) {}

  async append<T>(event: Event<T>) {
    const augmented: Event<any> = {
      ...event,
      data: { ...(event.data as any), ...(this.context || {}) },
    };
    for (const l of this.logs) {
      await l.append(augmented);
    }
  }

  path() {
    return this.logs[0]?.path() ?? '';
  }
}
