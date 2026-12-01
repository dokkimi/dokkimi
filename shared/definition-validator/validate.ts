import {
  VALID_DEFINITION_KEYS,
  VALID_CONFIG_KEYS,
  VALID_BROWSER_CONFIG_KEYS,
  DEFINITION_NAME_MAX_LENGTH,
  DEFINITION_NAME_RE,
} from './constants';
import {
  ValidationResult,
  FileSystem,
  err,
  warn,
  checkUnknownKeys,
} from './validate-helpers';
import { validateItem } from './validate-items';
import { resolveRefs } from './validate-refs';
import { validateTests, validateVariablesField } from './validate-tests';

// ---------------------------------------------------------------------------
// Top-level definition validation
// ---------------------------------------------------------------------------

export function validateDefinition(
  parsed: Record<string, unknown>,
  filePath: string,
  r: ValidationResult,
  fs: FileSystem,
): void {
  const { mocks, ...known } = parsed;
  checkUnknownKeys(known, VALID_DEFINITION_KEYS, 'definition', r);
  if (mocks !== undefined) {
    err(r, '"mocks" is not supported — use items with "type": "MOCK"');
  }

  if (typeof parsed.name !== 'string' || parsed.name.length === 0) {
    err(r, 'missing or empty "name"');
  } else if (parsed.name.length > DEFINITION_NAME_MAX_LENGTH) {
    err(r, `"name" exceeds ${DEFINITION_NAME_MAX_LENGTH} characters`);
  } else if (!DEFINITION_NAME_RE.test(parsed.name)) {
    err(
      r,
      '"name" can\'t be only dots, or contain "/", "\\" or control characters',
    );
  }

  if (!Array.isArray(parsed.items)) {
    err(r, '"items" must be an array');
    return;
  }

  if (parsed.items.length === 0) {
    warn(r, '"items" is empty — definition has no services or databases');
  }

  const resolvedItems = resolveRefs(parsed.items, filePath, r, fs);

  const itemNames = new Set<string>();
  for (let i = 0; i < resolvedItems.length; i++) {
    const { item, sourceFile } = resolvedItems[i];
    if (typeof item.name === 'string') {
      if (itemNames.has(item.name)) {
        err(r, `items[${i}]: duplicate item name "${item.name}"`);
      }
      itemNames.add(item.name);
    }
    validateItem(item, i, sourceFile, r, fs);
  }

  const items = resolvedItems.map(({ item }) => item);
  validateMockOrigins(items, r);
  validateMockTargets(items, r);

  validateVariablesField(parsed.variables, 'definition', filePath, r, fs);

  if (parsed.tests === undefined) {
    err(r, 'a definition needs "tests"');
  } else {
    validateTests(parsed.tests, r, filePath, fs);
  }

  if (parsed.config !== undefined) {
    validateConfig(parsed.config, r);
  }
}

/** A mock's origin must be something in the definition that makes requests. */
function validateMockOrigins(
  items: Record<string, unknown>[],
  r: ValidationResult,
): void {
  const callers = new Set<unknown>(
    items
      .filter((i) => i.type === 'SERVICE' || i.type === 'WORKER')
      .map((i) => i.name),
  );
  items.forEach((item, i) => {
    const origin = item.mockOrigin;
    if (
      item.type === 'MOCK' &&
      typeof origin === 'string' &&
      !['', '*', 'chromium'].includes(origin) &&
      !origin.includes('{{') &&
      !callers.has(origin)
    ) {
      err(
        r,
        `items[${i}] (${item.name}): mockOrigin "${origin}" is not the name of a SERVICE or WORKER`,
      );
    }
  });
}

/** Steps accept other spellings of a service's name (MY_SERVICE), mocks don't. */
function validateMockTargets(
  items: Record<string, unknown>[],
  r: ValidationResult,
): void {
  const services = new Set<unknown>(
    items.filter((i) => i.type === 'SERVICE').map((i) => i.name),
  );
  items.forEach((item, i) => {
    if (
      item.type !== 'MOCK' ||
      typeof item.mockTarget !== 'string' ||
      item.mockTarget.includes('{{')
    ) {
      return;
    }
    const host = item.mockTarget.split(':')[0].toLowerCase();
    const name = host.replace(/[^a-z0-9-]/g, '-').replace(/^-+|-+$/g, '');
    if (!host.includes('.') && host !== name && services.has(name)) {
      err(
        r,
        `items[${i}] (${item.name}): mockTarget "${item.mockTarget}" can't match — use the service's name, "${name}"`,
      );
    }
  });
}

// ---------------------------------------------------------------------------
// Config block validation
// ---------------------------------------------------------------------------

function validateConfig(config: unknown, r: ValidationResult): void {
  if (typeof config !== 'object' || config === null || Array.isArray(config)) {
    err(r, '"config" must be a plain object');
    return;
  }

  const obj = config as Record<string, unknown>;
  checkUnknownKeys(obj, VALID_CONFIG_KEYS, 'config', r);

  if (obj.timeoutSeconds !== undefined) {
    if (
      typeof obj.timeoutSeconds !== 'number' ||
      !Number.isInteger(obj.timeoutSeconds) ||
      obj.timeoutSeconds <= 0
    ) {
      err(r, 'config.timeoutSeconds must be a positive integer');
    }
  }

  if (obj.browser !== undefined) {
    validateBrowserConfig(obj.browser, r);
  }
}

function validateBrowserConfig(browser: unknown, r: ValidationResult): void {
  if (
    typeof browser !== 'object' ||
    browser === null ||
    Array.isArray(browser)
  ) {
    err(r, 'config.browser must be a plain object');
    return;
  }

  const obj = browser as Record<string, unknown>;
  checkUnknownKeys(obj, VALID_BROWSER_CONFIG_KEYS, 'config.browser', r);

  if (obj.version !== undefined) {
    if (typeof obj.version !== 'string' || obj.version.length === 0) {
      err(r, 'config.browser.version must be a non-empty string');
    }
  }
}
