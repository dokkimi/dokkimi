import {
  IsArray,
  IsString,
  IsOptional,
  ArrayMinSize,
  Matches,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { DEFINITION_NAME_RE } from '@dokkimi/definition-validator';

/** An absolute POSIX path, a Windows drive path, or a UNC path. */
const ABSOLUTE_PATH_RE = /^(\/|[a-zA-Z]:[\\/]|\\\\)/;

export class RegistryCredentialDto {
  @IsString()
  registryUrl!: string;

  @IsString()
  username!: string;

  @IsString()
  password!: string;
}

export class CreateRunDto {
  @IsArray()
  @IsString({ each: true })
  @Matches(DEFINITION_NAME_RE, {
    each: true,
    message:
      'definition names can\'t be only dots, or contain "/", "\\" or control characters',
  })
  @ArrayMinSize(1)
  definitions!: string[];

  /** Absolute: a relative path with `..` could leave ~/.dokkimi/runs. */
  @IsOptional()
  @IsString()
  @Matches(ABSOLUTE_PATH_RE, { message: 'projectPath must be absolute' })
  projectPath?: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => RegistryCredentialDto)
  registryCredentials?: RegistryCredentialDto[];
}
