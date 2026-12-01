import { DockerClientService } from './docker-client.service';

const mockContainer = {
  id: 'container-123',
  start: jest.fn(),
  stop: jest.fn(),
  remove: jest.fn(),
  inspect: jest.fn(),
  logs: jest.fn(),
};

const mockNetwork = {
  id: 'network-456',
  remove: jest.fn(),
  connect: jest.fn(),
  disconnect: jest.fn(),
};

const mockDocker = {
  createNetwork: jest.fn(),
  listNetworks: jest.fn().mockResolvedValue([]),
  getNetwork: jest.fn().mockReturnValue(mockNetwork),
  createContainer: jest.fn().mockResolvedValue(mockContainer),
  listContainers: jest.fn().mockResolvedValue([]),
  getContainer: jest.fn().mockReturnValue(mockContainer),
  getImage: jest.fn().mockReturnValue({ inspect: jest.fn() }),
  pull: jest.fn(),
  modem: { followProgress: jest.fn() },
};

jest.mock('dockerode', () => {
  return jest.fn(() => mockDocker);
});

describe('DockerClientService', () => {
  let service: DockerClientService;

  beforeEach(() => {
    jest.clearAllMocks();
    mockDocker.listNetworks.mockResolvedValue([]);
    mockDocker.listContainers.mockResolvedValue([]);
    service = new DockerClientService();
  });

  describe('createNetwork', () => {
    it('should create a new Docker network with correct name and labels', async () => {
      const networkName = await service.createNetwork('test-instance-1');

      expect(networkName).toBe('dokkimi-run-test-instance-1');
      expect(mockDocker.createNetwork).toHaveBeenCalledWith({
        Name: 'dokkimi-run-test-instance-1',
        Driver: 'bridge',
        Labels: {
          'io.dokkimi.managed': 'true',
          'io.dokkimi.instance-id': 'test-instance-1',
        },
      });
    });

    it('should return existing network name if network already exists', async () => {
      mockDocker.listNetworks.mockResolvedValue([
        { Name: 'dokkimi-run-test-instance-1', Id: 'net-1' },
      ]);

      const networkName = await service.createNetwork('test-instance-1');

      expect(networkName).toBe('dokkimi-run-test-instance-1');
      expect(mockDocker.createNetwork).not.toHaveBeenCalled();
    });
  });

  describe('removeNetwork', () => {
    it('should remove all containers then remove the network', async () => {
      mockDocker.listContainers.mockResolvedValue([{ Id: 'c1' }, { Id: 'c2' }]);
      mockDocker.listNetworks.mockResolvedValue([
        { Name: 'dokkimi-run-inst-1', Id: 'net-1' },
      ]);

      await service.removeNetwork('inst-1');

      expect(mockDocker.listContainers).toHaveBeenCalledWith({
        all: true,
        filters: { label: ['io.dokkimi.instance-id=inst-1'] },
      });
      expect(mockDocker.getContainer).toHaveBeenCalledWith('c1');
      expect(mockDocker.getContainer).toHaveBeenCalledWith('c2');
      expect(mockContainer.remove).toHaveBeenCalledWith({
        force: true,
        v: true,
      });
      expect(mockNetwork.remove).toHaveBeenCalled();
    });

    // Before, every container was force-removed (SIGKILL), so sidecars lost
    // the logs still queued for Control Tower
    it('stops running sidecars before removing anything', async () => {
      const calls: string[] = [];
      mockDocker.listContainers.mockResolvedValue([
        {
          Id: 'icp',
          State: 'running',
          Labels: { 'io.dokkimi.role': 'interceptor' },
        },
        {
          Id: 'dbp',
          State: 'running',
          Labels: { 'io.dokkimi.role': 'db-proxy' },
        },
        {
          Id: 'agent',
          State: 'running',
          Labels: { 'io.dokkimi.role': 'test-agent' },
        },
        {
          Id: 'svc',
          State: 'running',
          Labels: { 'io.dokkimi.role': 'service' },
        },
        {
          Id: 'gone',
          State: 'exited',
          Labels: { 'io.dokkimi.role': 'broker-proxy' },
        },
      ]);
      mockDocker.getContainer.mockImplementation((id: string) => ({
        stop: jest.fn(async (opts: { t: number }) => {
          calls.push(`stop ${id} ${opts.t}`);
        }),
        remove: jest.fn(async () => {
          calls.push(`remove ${id}`);
        }),
      }));

      await service.removeAllContainers('inst-1');

      const stops = calls.filter((c) => c.startsWith('stop'));
      expect(stops.sort()).toEqual([
        'stop agent 10',
        'stop dbp 10',
        'stop icp 10',
      ]);
      expect(calls.slice(0, 3).every((c) => c.startsWith('stop'))).toBe(true);
      expect(calls.filter((c) => c.startsWith('remove'))).toHaveLength(5);
      mockDocker.getContainer.mockReturnValue(mockContainer);
    });

    it('still removes a sidecar whose stop fails', async () => {
      mockDocker.listContainers.mockResolvedValue([
        {
          Id: 'icp',
          State: 'running',
          Labels: { 'io.dokkimi.role': 'interceptor' },
        },
      ]);
      mockContainer.stop.mockRejectedValueOnce(new Error('already stopping'));

      await service.removeAllContainers('inst-1');

      expect(mockContainer.remove).toHaveBeenCalledWith({
        force: true,
        v: true,
      });
    });

    it('retries a network that still has endpoints, and accepts one already gone', async () => {
      jest.useFakeTimers();
      mockDocker.listContainers.mockResolvedValue([]);
      mockDocker.listNetworks.mockResolvedValue([
        { Name: 'dokkimi-run-inst-1', Id: 'net-1' },
      ]);
      mockNetwork.remove
        .mockRejectedValueOnce(
          Object.assign(new Error('active endpoints'), { statusCode: 403 }),
        )
        .mockRejectedValueOnce(
          Object.assign(new Error('gone'), { statusCode: 404 }),
        );

      const done = service.removeNetwork('inst-1');
      await jest.advanceTimersByTimeAsync(500);
      await expect(done).resolves.toBeUndefined();
      expect(mockNetwork.remove).toHaveBeenCalledTimes(2);
      jest.useRealTimers();
    });

    it('should handle non-existent network gracefully', async () => {
      mockDocker.listNetworks.mockResolvedValue([]);

      await expect(service.removeNetwork('nonexistent')).resolves.not.toThrow();
    });
  });

  describe('networkExists', () => {
    it('should return true when network exists', async () => {
      mockDocker.listNetworks.mockResolvedValue([
        { Name: 'dokkimi-run-inst-1', Id: 'net-1' },
      ]);

      expect(await service.networkExists('inst-1')).toBe(true);
    });

    it('should return false when network does not exist', async () => {
      expect(await service.networkExists('inst-1')).toBe(false);
    });

    it('should not match on partial name', async () => {
      mockDocker.listNetworks.mockResolvedValue([
        { Name: 'dokkimi-run-inst-1-extra', Id: 'net-1' },
      ]);

      expect(await service.networkExists('inst-1')).toBe(false);
    });
  });

  describe('runContainer', () => {
    it('should create and start a container on the specified network', async () => {
      const containerId = await service.runContainer({
        name: 'interceptor-test',
        image: 'ghcr.io/dokkimi/interceptor:latest',
        networkName: 'dokkimi-run-inst-1',
        env: { PORT: '80', NODE_ENV: 'test' },
      });

      expect(containerId).toBe('container-123');
      expect(mockDocker.createContainer).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'interceptor-test',
          Image: 'ghcr.io/dokkimi/interceptor:latest',
          Env: ['PORT=80', 'NODE_ENV=test'],
          HostConfig: expect.objectContaining({
            NetworkMode: 'dokkimi-run-inst-1',
          }),
        }),
      );
      expect(mockContainer.start).toHaveBeenCalled();
    });

    it('should set networkMode to container: for shared network namespace', async () => {
      await service.runContainer({
        name: 'dnsmasq-test',
        image: 'andyshinn/dnsmasq:2.83',
        networkName: 'dokkimi-run-inst-1',
        networkMode: 'container:interceptor-test',
      });

      expect(mockDocker.createContainer).toHaveBeenCalledWith(
        expect.objectContaining({
          HostConfig: expect.objectContaining({
            NetworkMode: 'container:interceptor-test',
          }),
        }),
      );
    });

    it('should pass bind mounts and DNS config', async () => {
      await service.runContainer({
        name: 'service-a',
        image: 'user-image:tag',
        networkName: 'dokkimi-run-inst-1',
        binds: ['/tmp/config.json:/etc/dokkimi/config.json:ro'],
        dns: ['127.0.0.1'],
      });

      expect(mockDocker.createContainer).toHaveBeenCalledWith(
        expect.objectContaining({
          HostConfig: expect.objectContaining({
            Binds: ['/tmp/config.json:/etc/dokkimi/config.json:ro'],
            Dns: ['127.0.0.1'],
          }),
        }),
      );
    });

    it('should turn maxCpu and maxMemory into Docker limits', async () => {
      await service.runContainer({
        name: 'service-a',
        image: 'user-image:tag',
        networkName: 'dokkimi-run-inst-1',
        maxCpu: 0.5,
        maxMemory: 256,
      });

      expect(mockDocker.createContainer).toHaveBeenCalledWith(
        expect.objectContaining({
          HostConfig: expect.objectContaining({
            NanoCpus: 500_000_000,
            Memory: 256 * 1024 * 1024,
          }),
        }),
      );
    });

    it('should set no limits when maxCpu and maxMemory are absent', async () => {
      await service.runContainer({
        name: 'service-a',
        image: 'user-image:tag',
        networkName: 'dokkimi-run-inst-1',
      });

      const hostConfig =
        mockDocker.createContainer.mock.calls.at(-1)[0].HostConfig;
      expect(hostConfig).not.toHaveProperty('NanoCpus');
      expect(hostConfig).not.toHaveProperty('Memory');
    });

    it('should set network aliases via NetworkingConfig', async () => {
      await service.runContainer({
        name: 'service-a-interceptor',
        image: 'ghcr.io/dokkimi/interceptor:latest',
        networkName: 'dokkimi-run-inst-1',
        networkAliases: ['service-a'],
      });

      expect(mockDocker.createContainer).toHaveBeenCalledWith(
        expect.objectContaining({
          NetworkingConfig: {
            EndpointsConfig: {
              'dokkimi-run-inst-1': {
                Aliases: ['service-a'],
              },
            },
          },
        }),
      );
      expect(mockNetwork.disconnect).not.toHaveBeenCalled();
      expect(mockNetwork.connect).not.toHaveBeenCalled();
    });
  });

  describe('removeContainer', () => {
    it('should force-remove the container', async () => {
      await service.removeContainer('container-123');

      expect(mockDocker.getContainer).toHaveBeenCalledWith('container-123');
      expect(mockContainer.remove).toHaveBeenCalledWith({
        force: true,
        v: true,
      });
    });

    it('should silently handle 404 (already removed)', async () => {
      const error = new Error('not found') as Error & { statusCode: number };
      error.statusCode = 404;
      mockContainer.remove.mockRejectedValueOnce(error);

      await expect(
        service.removeContainer('gone-container'),
      ).resolves.not.toThrow();
    });
  });

  describe('inspectContainer', () => {
    it('should return container info with IP from network settings', async () => {
      mockContainer.inspect.mockResolvedValue({
        Id: 'c-123',
        Name: '/service-a',
        State: { Status: 'running', Health: { Status: 'healthy' } },
        NetworkSettings: {
          Networks: {
            'dokkimi-run-inst-1': { IPAddress: '172.18.0.5' },
          },
        },
      });

      const info = await service.inspectContainer('service-a');

      expect(info).toEqual({
        id: 'c-123',
        name: 'service-a',
        ip: '172.18.0.5',
        state: 'running',
      });
    });

    it('should return null for non-existent container', async () => {
      const error = new Error('not found') as Error & { statusCode: number };
      error.statusCode = 404;
      mockContainer.inspect.mockRejectedValueOnce(error);

      const info = await service.inspectContainer('nonexistent');
      expect(info).toBeNull();
    });
  });

  describe('getExitDetails', () => {
    it('should return the exit code and the last 20 log lines', async () => {
      const frame = (text: string) => {
        const header = Buffer.alloc(8);
        header.writeUInt32BE(Buffer.byteLength(text), 4);
        return Buffer.concat([header, Buffer.from(text)]);
      };
      const logs = jest
        .fn()
        .mockResolvedValue(
          Buffer.concat([frame('Error: missing setting\n'), frame('  at x\n')]),
        );
      mockDocker.getContainer.mockReturnValueOnce({
        inspect: jest
          .fn()
          .mockResolvedValue({ State: { ExitCode: 1, OOMKilled: false } }),
        logs,
      });

      expect(await service.getExitDetails('c1')).toEqual({
        exitCode: 1,
        oomKilled: false,
        logTail: ['Error: missing setting', 'at x'],
      });
      expect(logs).toHaveBeenCalledWith({
        stdout: true,
        stderr: true,
        tail: 20,
      });
    });
  });

  describe('cleanupOrphanedResources', () => {
    it('should remove all containers and networks with dokkimi label', async () => {
      mockDocker.listNetworks.mockResolvedValue([
        { Name: 'dokkimi-run-orphan-1', Id: 'net-1' },
        { Name: 'dokkimi-run-orphan-2', Id: 'net-2' },
      ]);

      // First call for orphan-1 containers, second for orphan-2
      mockDocker.listContainers
        .mockResolvedValueOnce([{ Id: 'c1' }])
        .mockResolvedValueOnce([]);

      await service.cleanupOrphanedResources();

      expect(mockDocker.listNetworks).toHaveBeenCalledWith({
        filters: { label: ['io.dokkimi.managed'] },
      });
      expect(mockDocker.getContainer).toHaveBeenCalledWith('c1');
      expect(mockContainer.remove).toHaveBeenCalledWith({
        force: true,
        v: true,
      });
      // Both networks should be removed
      expect(mockNetwork.remove).toHaveBeenCalledTimes(2);
    });

    it('should do nothing when no orphaned networks exist', async () => {
      await service.cleanupOrphanedResources();

      expect(mockDocker.listNetworks).toHaveBeenCalled();
      expect(mockNetwork.remove).not.toHaveBeenCalled();
    });
  });

  describe('getDockerDnsIP', () => {
    it('should return the Docker embedded DNS IP', () => {
      expect(service.getDockerDnsIP()).toBe('127.0.0.11');
    });
  });

  describe('pullImage', () => {
    it('should skip pull if image exists locally', async () => {
      await service.pullImage('ghcr.io/dokkimi/interceptor:latest');

      expect(mockDocker.pull).not.toHaveBeenCalled();
    });

    it('should pull image if not found locally', async () => {
      mockDocker
        .getImage()
        .inspect.mockRejectedValueOnce(new Error('not found'));

      const pullStream = { on: jest.fn() };
      mockDocker.pull.mockResolvedValue(pullStream);
      mockDocker.modem.followProgress.mockImplementation(
        (_stream: unknown, cb: (err: Error | null) => void) => cb(null),
      );

      await service.pullImage('new-image:latest');

      expect(mockDocker.pull).toHaveBeenCalledWith('new-image:latest', {});
    });

    it('fails when Docker refuses the pull in its output', async () => {
      mockDocker
        .getImage()
        .inspect.mockRejectedValueOnce(new Error('not found'));
      mockDocker.pull.mockResolvedValue({ on: jest.fn() });
      // As Docker sends it: no stream error, the reason in an output line
      mockDocker.modem.followProgress.mockImplementation(
        (_stream: unknown, cb: (err: null, output: unknown[]) => void) =>
          cb(null, [
            { status: '0.6.0: Pulling from dokkimi/interceptor' },
            {
              error:
                'no matching manifest for linux/arm64/v8 in the manifest list entries',
              errorDetail: {
                message:
                  'no matching manifest for linux/arm64/v8 in the manifest list entries',
              },
            },
          ]),
      );

      await expect(service.pullImage('new-image:latest')).rejects.toThrow(
        'Pulling new-image:latest failed: no matching manifest for linux/arm64/v8',
      );
    });
  });
});
