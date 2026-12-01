import {
  IsString,
  IsOptional,
  IsArray,
  IsObject,
  IsNumber,
  IsBoolean,
  IsBase64,
  MaxLength,
  ValidateNested,
  Allow,
  Matches,
} from 'class-validator';
import { Type } from 'class-transformer';
import {
  DEFINITION_NAME_RE,
  ITEM_NAME_RE,
} from '@dokkimi/definition-validator';

class InitFileDto {
  @IsString()
  filename!: string;

  @IsBase64()
  @MaxLength(10 * 1024 * 1024) // 10MB max base64 content
  content!: string; // base64-encoded file content
}

class MountFileDto {
  @IsString()
  source!: string;

  @IsString()
  target!: string;

  @IsBase64()
  @MaxLength(10 * 1024 * 1024) // 10MB max base64 content
  content!: string; // base64-encoded file content
}

class DefinitionItemDto {
  @IsString()
  @Matches(ITEM_NAME_RE, { message: 'item name must be a DNS label' })
  name!: string;

  @IsString()
  type!: 'SERVICE' | 'WORKER' | 'DATABASE' | 'BROKER' | 'MOCK';

  @IsOptional()
  @IsString()
  description?: string | null;

  @IsOptional()
  @IsNumber()
  stage?: number | null;

  // Service fields
  @IsOptional()
  @IsString()
  image?: string | null;

  @IsOptional()
  @IsNumber()
  port?: number | null;

  @IsOptional()
  @IsString()
  healthCheck?: string | null;

  @IsOptional()
  @IsString()
  uiPath?: string | null;

  @IsOptional()
  @IsString()
  domain?: string | null;

  @IsOptional()
  @IsObject()
  env?: Record<string, string> | null;

  @IsOptional()
  @IsNumber()
  minCpu?: number | null;

  @IsOptional()
  @IsNumber()
  minMemory?: number | null;

  @IsOptional()
  @IsNumber()
  maxCpu?: number | null;

  @IsOptional()
  @IsNumber()
  maxMemory?: number | null;

  @IsOptional()
  @IsString()
  localDevPath?: string | null;

  @IsOptional()
  @IsString()
  mountPath?: string | null;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  command?: string[] | null;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  entrypoint?: string[] | null;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => MountFileDto)
  mountFiles?: MountFileDto[] | null;

  // Broker fields
  @IsOptional()
  @IsString()
  broker?: string | null;

  // Database fields
  @IsOptional()
  @IsString()
  database?: string | null;

  @IsOptional()
  @IsString()
  version?: string | null;

  @IsOptional()
  @IsString()
  dbName?: string | null;

  @IsOptional()
  @IsString()
  dbUser?: string | null;

  @IsOptional()
  @IsString()
  dbPassword?: string | null;

  @IsOptional()
  @IsBoolean()
  noAuth?: boolean | null;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => InitFileDto)
  initFiles?: InitFileDto[] | null;

  // Mock fields
  @IsOptional()
  @IsString()
  mockMethod?: string | null;

  @IsOptional()
  @IsString()
  mockOrigin?: string | null;

  @IsOptional()
  @IsString()
  mockTarget?: string | null;

  @IsOptional()
  @IsString()
  mockPath?: string | null;

  @IsOptional()
  @IsNumber()
  mockDelayMs?: number | null;

  @IsOptional()
  @IsNumber()
  mockResponseStatus?: number | null;

  @IsOptional()
  @IsString()
  mockRequestBodyContains?: string | null;

  @IsOptional()
  @IsString()
  mockRequestBodyMatches?: string | null;

  @IsOptional()
  @IsObject()
  mockResponseHeaders?: Record<string, string> | null;

  @IsOptional()
  mockResponseBody?: unknown;
}

export class DefinitionDto {
  @IsString()
  @Matches(DEFINITION_NAME_RE, {
    message:
      'name can\'t be only dots, or contain "/", "\\" or control characters',
  })
  name!: string;

  @IsOptional()
  @IsString()
  description?: string | null;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => DefinitionItemDto)
  items!: DefinitionItemDto[];

  @IsOptional()
  @Allow()
  @Type(() => Object)
  tests?: unknown[];

  @IsOptional()
  @IsObject()
  variables?: Record<string, unknown>;

  @IsOptional()
  @IsObject()
  config?: {
    timeoutSeconds?: number;
    browser?: {
      version?: string;
    };
  };
}

export class SubmitInstanceDto {
  @IsObject()
  @ValidateNested()
  @Type(() => DefinitionDto)
  definition!: DefinitionDto;
}
