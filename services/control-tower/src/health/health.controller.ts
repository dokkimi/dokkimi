import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Logger,
  Post,
} from '@nestjs/common';
import { HealthService } from './health.service';
import { HealthStatusDto } from './dto/health-status.dto';
import { CallerOf, PublicRoute, SidecarRoute } from '../auth/auth.decorators';
import type { Caller } from '../auth/ct-auth.service';

@Controller('health')
export class HealthController {
  private readonly logger = new Logger(HealthController.name);

  constructor(private readonly healthService: HealthService) {}

  /**
   * Open: without the daemon token, only that this is Control Tower and
   * whether it is ready. The version and details need the token.
   */
  @Get()
  @PublicRoute()
  @HttpCode(HttpStatus.OK)
  async getHealth(@CallerOf() caller: Caller | null) {
    const health = await this.healthService.getHealthStatus();
    if (caller?.kind === 'daemon') {
      return health;
    }
    return { status: health.status, service: health.service };
  }

  @Post('status')
  @SidecarRoute({ instanceField: 'instanceId' })
  async updateHealthStatus(@Body() dto: HealthStatusDto) {
    try {
      await this.healthService.updateReadinessStatus(dto);
      return { success: true };
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : String(error);
      this.logger.error(
        `Failed to process health status update for ${dto.instanceItemId}: ${errorMessage}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }
}
