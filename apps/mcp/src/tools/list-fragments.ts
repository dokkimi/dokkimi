import * as fs from 'fs';
import * as path from 'path';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { parseDefinitionFile } from '@dokkimi/definition-validator';
import { findDokkimiDir, scanFiles } from '../lib/dokkimi-dir';

interface Fragment {
  filePath: string;
  type: string;
  name: string;
  description?: string;
}

function classifyFragment(
  parsed: Record<string, unknown>,
  filePath: string,
): Fragment | null {
  // Runnable definitions have name + items — they're not fragments
  if (typeof parsed.name === 'string' && Array.isArray(parsed.items)) {
    return null;
  }

  // An item fragment has a "type" (SERVICE, DATABASE, MOCK...). An action
  // fragment has an "action" object, and a UI sub-step fragment a "steps" list
  const action = parsed.action;
  let type: string;
  if (typeof parsed.type === 'string') {
    type = parsed.type.toLowerCase();
  } else if (action && typeof action === 'object' && !Array.isArray(action)) {
    type = 'action';
  } else if (Array.isArray(parsed.steps)) {
    type = 'steps';
  } else {
    return null;
  }
  return {
    filePath,
    type,
    name:
      typeof parsed.name === 'string'
        ? parsed.name
        : path.basename(filePath, path.extname(filePath)),
    description:
      typeof parsed.description === 'string' ? parsed.description : undefined,
  };
}

export function registerListFragments(server: McpServer): void {
  server.tool(
    'list_fragments',
    'Lists all shared fragment files in the .dokkimi/ folder with their type, name, and description.',
    {
      projectPath: z
        .string()
        .optional()
        .describe('Path to the project root. Defaults to cwd.'),
    },
    async ({ projectPath }) => {
      const startDir = projectPath || process.cwd();
      const dokkimiDir = findDokkimiDir(startDir);

      if (!dokkimiDir) {
        return {
          content: [
            {
              type: 'text',
              text: 'No .dokkimi/ folder found. Run `dokkimi init` to create one.',
            },
          ],
          isError: true,
        };
      }

      const files = scanFiles(dokkimiDir);
      const fragments: Fragment[] = [];

      for (const file of files) {
        try {
          const raw = fs.readFileSync(file, 'utf-8');
          const parsed = parseDefinitionFile(file, raw);
          if (parsed && typeof parsed === 'object') {
            const fragment = classifyFragment(
              parsed as Record<string, unknown>,
              file,
            );
            if (fragment) {
              fragments.push(fragment);
            }
          }
        } catch {
          // Skip unparseable files
        }
      }

      return {
        content: [
          { type: 'text', text: JSON.stringify({ fragments }, null, 2) },
        ],
      };
    },
  );
}
