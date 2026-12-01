import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import Docker from 'dockerode';

export interface RunContainerOptions {
  name: string;
  image: string;
  networkName: string;
  networkAliases?: string[];
  env?: Record<string, string>;
  binds?: string[];
  dns?: string[];
  /** Join another container's network namespace instead of the run network. */
  networkMode?: string;
  labels?: Record<string, string>;
  cmd?: string[];
  entrypoint?: string[];
  exposedPorts?: number[];
  logConfig?: { Type: string; Config: Record<string, string> };
  /** Mount tmpfs volumes (e.g. { '/var/lib/mysql': '' } for in-memory data dirs). */
  tmpfs?: Record<string, string>;
  /** Limit in CPU cores (the item's maxCpu). */
  maxCpu?: number | null;
  /** Limit in MB (the item's maxMemory). */
  maxMemory?: number | null;
}

export interface ContainerInfo {
  id: string;
  name: string;
  ip: string;
  state: string;
}

const DOKKIMI_NETWORK_PREFIX = 'dokkimi-run-';
const DOKKIMI_LABEL = 'io.dokkimi.managed';

/** Sidecars that queue logs for Control Tower */
const LOG_SENDING_ROLES = [
  'interceptor',
  'service-interceptor',
  'chromium-interceptor',
  'db-proxy',
  'broker-proxy',
  'test-agent',
];
/** Their loggers give up draining after 5s; the agent may also finish a step */
const SIDECAR_STOP_SECONDS = 10;

@Injectable()
export class DockerClientService implements OnApplicationBootstrap {
  private readonly logger = new Logger(DockerClientService.name);
  private readonly docker: Docker;

  constructor() {
    this.docker = new Docker();
  }

  async onApplicationBootstrap(): Promise<void> {
    try {
      await this.cleanupOrphanedResources();
    } catch (error) {
      this.logger.warn(
        'Failed to clean up orphaned Docker resources on startup:',
        error instanceof Error ? error.message : error,
      );
    }
  }

  // ============================================
  // NETWORK OPERATIONS
  // ============================================

  async createNetwork(instanceId: string): Promise<string> {
    const networkName = `${DOKKIMI_NETWORK_PREFIX}${instanceId}`;

    const existing = await this.findNetwork(networkName);
    if (existing) {
      this.logger.log(`Docker network ${networkName} already exists`);
      return networkName;
    }

    try {
      await this.docker.createNetwork({
        Name: networkName,
        Driver: 'bridge',
        Labels: {
          [DOKKIMI_LABEL]: 'true',
          'io.dokkimi.instance-id': instanceId,
        },
      });
      this.logger.log(`Created Docker network: ${networkName}`);
    } catch (error: unknown) {
      const is409 =
        error instanceof Error &&
        'statusCode' in error &&
        (error as { statusCode: number }).statusCode === 409;
      if (!is409) {
        throw error;
      }
      this.logger.log(`Docker network ${networkName} already exists (409)`);
    }

    return networkName;
  }

  async removeNetwork(instanceId: string): Promise<void> {
    const networkName = `${DOKKIMI_NETWORK_PREFIX}${instanceId}`;

    await this.removeAllContainers(instanceId);

    const network = await this.findNetwork(networkName);
    if (!network) {
      return;
    }
    // Docker can briefly still see endpoints of containers just removed
    // (403/409): retry. Already gone (404) is done.
    for (let attempt = 1; ; attempt++) {
      try {
        await network.remove();
        this.logger.log(`Removed Docker network: ${networkName}`);
        return;
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode;
        if (status === 404) {
          return;
        }
        if ((status === 403 || status === 409) && attempt < 5) {
          await new Promise((resolve) => setTimeout(resolve, 500));
          continue;
        }
        throw err;
      }
    }
  }

  async networkExists(instanceId: string): Promise<boolean> {
    const networkName = `${DOKKIMI_NETWORK_PREFIX}${instanceId}`;
    const network = await this.findNetwork(networkName);
    return network !== null;
  }

  // ============================================
  // CONTAINER OPERATIONS
  // ============================================

  async runContainer(opts: RunContainerOptions): Promise<string> {
    const env = opts.env
      ? Object.entries(opts.env).map(([k, v]) => `${k}=${v}`)
      : [];

    const isSharedNetworkMode =
      opts.networkMode && opts.networkMode.startsWith('container:');

    const extraHosts = isSharedNetworkMode
      ? []
      : ['host.docker.internal:host-gateway'];

    const exposedPorts: Record<string, object> = {};
    if (opts.exposedPorts) {
      for (const port of opts.exposedPorts) {
        exposedPorts[`${port}/tcp`] = {};
      }
    }

    const networkingConfig =
      !isSharedNetworkMode && opts.networkAliases?.length
        ? {
            EndpointsConfig: {
              [opts.networkName]: {
                Aliases: opts.networkAliases,
              },
            },
          }
        : undefined;

    const createOptions: Docker.ContainerCreateOptions = {
      name: opts.name,
      Image: opts.image,
      Env: env,
      Labels: {
        [DOKKIMI_LABEL]: 'true',
        ...opts.labels,
      },
      ExposedPorts:
        !isSharedNetworkMode && Object.keys(exposedPorts).length > 0
          ? exposedPorts
          : undefined,
      ...(opts.cmd && { Cmd: opts.cmd }),
      ...(opts.entrypoint && { Entrypoint: opts.entrypoint }),
      HostConfig: {
        Binds: opts.binds,
        ...(!isSharedNetworkMode && opts.dns ? { Dns: opts.dns } : {}),
        ExtraHosts: extraHosts.length > 0 ? extraHosts : undefined,
        ...(isSharedNetworkMode
          ? { NetworkMode: opts.networkMode }
          : { NetworkMode: opts.networkName }),
        ...(opts.logConfig ? { LogConfig: opts.logConfig } : {}),
        ...(opts.tmpfs ? { Tmpfs: opts.tmpfs } : {}),
        ...(opts.maxCpu ? { NanoCpus: Math.round(opts.maxCpu * 1e9) } : {}),
        ...(opts.maxMemory
          ? { Memory: Math.round(opts.maxMemory * 1024 * 1024) }
          : {}),
      },
      NetworkingConfig: networkingConfig,
    };

    const container = await this.docker.createContainer(createOptions);
    await container.start();
    this.logger.log(`Started container: ${opts.name}`);
    return container.id;
  }

  async removeContainer(nameOrId: string): Promise<void> {
    try {
      const container = this.docker.getContainer(nameOrId);
      await container.remove({ force: true, v: true });
      this.logger.log(`Removed container: ${nameOrId}`);
    } catch (error: unknown) {
      if (this.is404(error)) {
        return;
      }
      throw error;
    }
  }

  async inspectContainer(nameOrId: string): Promise<ContainerInfo | null> {
    try {
      const container = this.docker.getContainer(nameOrId);
      const info = await container.inspect();

      const networks = info.NetworkSettings?.Networks || {};
      const firstNetwork = Object.values(networks)[0];
      const ip = firstNetwork?.IPAddress || '';

      return {
        id: info.Id,
        name: info.Name.replace(/^\//, ''),
        ip,
        state: info.State?.Status || 'unknown',
      };
    } catch (error: unknown) {
      if (this.is404(error)) {
        return null;
      }
      throw error;
    }
  }

  async streamLogs(
    nameOrId: string,
    onData: (data: Buffer) => void,
  ): Promise<{ destroy: () => void }> {
    const container = this.docker.getContainer(nameOrId);
    const stream = (await container.logs({
      follow: true,
      stdout: true,
      stderr: true,
      timestamps: true,
    })) as unknown as NodeJS.ReadableStream;

    stream.on('data', onData);

    return {
      destroy: () => {
        stream.removeAllListeners();
        if ('destroy' in stream && typeof stream.destroy === 'function') {
          (stream as NodeJS.ReadableStream & { destroy: () => void }).destroy();
        }
      },
    };
  }

  async pullImage(
    image: string,
    auth?: { username: string; password: string; serveraddress?: string },
  ): Promise<void> {
    try {
      // Check if image exists locally first
      await this.docker.getImage(image).inspect();
      return;
    } catch {
      // Image not found locally, pull it
    }

    this.logger.log(`Pulling image: ${image}`);
    const pullOpts: Record<string, unknown> = {};
    if (auth) {
      pullOpts.authconfig = auth;
    }
    const stream = await this.docker.pull(image, pullOpts);
    await new Promise<void>((resolve, reject) => {
      this.docker.modem.followProgress(
        stream,
        (err: Error | null, output?: Array<{ error?: string }>) => {
          // A pull Docker refuses (no image for this platform, access denied)
          // ends without a stream error: the reason is a line of its output
          const refused = output?.find((line) => line.error);
          if (err) {
            reject(err);
          } else if (refused) {
            reject(new Error(`Pulling ${image} failed: ${refused.error}`));
          } else {
            resolve();
          }
        },
      );
    });
    this.logger.log(`Pulled image: ${image}`);
  }

  // ============================================
  // CLEANUP
  // ============================================

  async removeAllContainers(instanceId: string): Promise<void> {
    const containers = await this.docker.listContainers({
      all: true,
      filters: { label: [`io.dokkimi.instance-id=${instanceId}`] },
    });

    if (containers.length === 0) {
      return;
    }

    // Stop the sidecars first: on SIGTERM they send the logs still queued.
    // A forced removal kills them with those logs.
    await Promise.all(
      containers
        .filter(
          (c) =>
            c.State === 'running' &&
            LOG_SENDING_ROLES.includes(c.Labels?.['io.dokkimi.role'] ?? ''),
        )
        .map((c) =>
          this.docker
            .getContainer(c.Id)
            .stop({ t: SIDECAR_STOP_SECONDS })
            .catch(() => undefined),
        ),
    );

    await Promise.all(
      containers.map(async (c) => {
        try {
          await this.docker.getContainer(c.Id).remove({ force: true, v: true });
        } catch (error: unknown) {
          if (!this.is404(error)) {
            this.logger.warn(`Failed to remove container ${c.Id}: ${error}`);
          }
        }
      }),
    );

    this.logger.log(
      `Removed ${containers.length} containers for instance ${instanceId}`,
    );
  }

  async cleanupOrphanedResources(): Promise<void> {
    const networks = await this.docker.listNetworks({
      filters: {
        label: [DOKKIMI_LABEL],
      },
    });

    if (networks.length === 0) {
      return;
    }

    this.logger.log(
      `Found ${networks.length} orphaned Dokkimi network(s), cleaning up...`,
    );

    for (const net of networks) {
      try {
        const instanceId = net.Name.replace(DOKKIMI_NETWORK_PREFIX, '');
        await this.removeAllContainers(instanceId);
        await this.docker.getNetwork(net.Id).remove();
        this.logger.log(`Cleaned up orphaned network: ${net.Name}`);
      } catch (error) {
        this.logger.warn(`Failed to clean up network ${net.Name}: ${error}`);
      }
    }
  }

  async getExitedContainers(
    instanceId: string,
  ): Promise<Array<{ id: string; itemName?: string; role: string }>> {
    const containers = await this.docker.listContainers({
      all: true,
      filters: {
        label: [`io.dokkimi.instance-id=${instanceId}`],
        status: ['exited', 'dead'],
      },
    });
    return containers.map((c) => ({
      id: c.Id,
      itemName: c.Labels['io.dokkimi.item-name'],
      role: c.Labels['io.dokkimi.role'] || 'unknown',
    }));
  }

  /** Exit code, OOM flag and last log lines of a stopped container. */
  async getExitDetails(
    nameOrId: string,
    tailLines = 20,
  ): Promise<{ exitCode: number; oomKilled: boolean; logTail: string[] }> {
    const container = this.docker.getContainer(nameOrId);
    const info = await container.inspect();
    const raw = (await container.logs({
      stdout: true,
      stderr: true,
      tail: tailLines,
    })) as unknown as Buffer;

    // Non-TTY logs are multiplexed: 8-byte frame header (stream type, 3 zero
    // bytes, uint32 BE payload length) before each chunk.
    let text = '';
    for (let i = 0; i + 8 <= raw.length; ) {
      const size = raw.readUInt32BE(i + 4);
      text += raw.subarray(i + 8, i + 8 + size).toString('utf8');
      i += 8 + size;
    }

    return {
      exitCode: info.State?.ExitCode ?? -1,
      oomKilled: info.State?.OOMKilled ?? false,
      logTail: text
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean),
    };
  }

  // ============================================
  // DOCKER DNS
  // ============================================

  getDockerDnsIP(): string {
    return '127.0.0.11';
  }

  // ============================================
  // PRIVATE
  // ============================================

  private async findNetwork(name: string): Promise<Docker.Network | null> {
    const networks = await this.docker.listNetworks({
      filters: { name: [name] },
    });
    // Docker name filter is a substring match, so verify exact match
    const match = networks.find((n) => n.Name === name);
    return match ? this.docker.getNetwork(match.Id) : null;
  }

  private is404(error: unknown): boolean {
    return (
      error instanceof Error &&
      'statusCode' in error &&
      (error as { statusCode: number }).statusCode === 404
    );
  }
}
