import { Injectable, Logger } from '@nestjs/common';
import { getConfig, buildBrokerProxyEnvVars } from '@dokkimi/config';
import { DockerClientService } from './docker-client.service';
import { DOKKIMI_IMAGES } from '../../constants/image-tags';
import { DefinitionItem } from '../deployment-context.types';
import { BrokerConfigService } from '../builders/broker-config.service';
import { envArrayToRecord } from './env.utils';
import { CtAuthService } from '../../auth/ct-auth.service';

@Injectable()
export class DockerBrokerGroupService {
  private readonly logger = new Logger(DockerBrokerGroupService.name);

  constructor(
    private readonly dockerClient: DockerClientService,
    private readonly brokerConfig: BrokerConfigService,
    private readonly ctAuth: CtAuthService,
  ) {}

  async createBrokerGroup(
    networkName: string,
    instanceId: string,
    item: DefinitionItem,
    containerName: string,
    instanceItemId: string,
  ): Promise<void> {
    if (!item.broker) {
      this.logger.warn(`Skipping broker ${item.name} — no broker type`);
      return;
    }

    const config = getConfig();
    const brokerCfg = this.brokerConfig.getConfig(
      item.broker,
      item.version ?? undefined,
    );

    const brokerProxyImage = this.getBrokerProxyImage(item.broker);

    const brokerProxyName = `${containerName}-brokerproxy-${instanceId}`;
    const brokerContainerName = `${containerName}-broker-${instanceId}`;

    // `port` is the one clients connect to, so the proxy listens on it. The
    // broker, which shares the proxy's network namespace, stays on a fixed
    // internal port: before, `port` moved the broker instead, so the proxy
    // dialled itself (port equal to the native one) or was bypassed.
    const proxyPort = item.port || brokerCfg.nativePort;
    const internalPort = brokerCfg.internalPort;

    const brokerProxyEnvEntries = buildBrokerProxyEnvVars(config, {
      ctToken: this.ctAuth.instanceToken(instanceId),
      brokerType: item.broker,
      brokerPort: String(internalPort),
      proxyPort: String(proxyPort),
      instanceItemName: item.name,
      namespace: instanceId,
      namespaceItemId: instanceItemId,
      testAgentUrl: `http://test-agent-service:${config.services.testAgent.port}`,
      healthCheckEndpoint: item.healthCheck || undefined,
    });
    const brokerProxyEnv = envArrayToRecord(brokerProxyEnvEntries);

    const brokerEnv: Record<string, string> = { ...brokerCfg.environment };
    // Tell RabbitMQ to listen on the internal port
    if (item.broker.toLowerCase() === 'amqp') {
      brokerEnv.RABBITMQ_NODE_PORT = String(internalPort);
    }
    // Kafka: configure listeners on internal port, advertise via proxy port
    if (item.broker.toLowerCase() === 'kafka') {
      brokerEnv.KAFKA_LISTENERS = `PLAINTEXT://0.0.0.0:${internalPort},CONTROLLER://localhost:9093`;
      brokerEnv.KAFKA_ADVERTISED_LISTENERS = `PLAINTEXT://${containerName}:${proxyPort}`;
    }

    if (item.env) {
      if (Array.isArray(item.env)) {
        for (const e of item.env as Array<{ name: string; value: string }>) {
          brokerEnv[e.name] = e.value;
        }
      } else {
        for (const [k, v] of Object.entries(item.env)) {
          brokerEnv[k] = v;
        }
      }
    }

    const brokerImage = item.image || brokerCfg.image;

    await this.dockerClient.runContainer({
      name: brokerProxyName,
      image: brokerProxyImage,
      networkName,
      networkAliases: [containerName],
      env: brokerProxyEnv,
      exposedPorts: [proxyPort, internalPort],
      labels: {
        'io.dokkimi.instance-id': instanceId,
        'io.dokkimi.role': 'broker-proxy',
        'io.dokkimi.item-name': item.name,
      },
    });

    await this.dockerClient.runContainer({
      name: brokerContainerName,
      image: brokerImage,
      networkName,
      networkMode: `container:${brokerProxyName}`,
      env: brokerEnv,
      exposedPorts: [internalPort],
      labels: {
        'io.dokkimi.instance-id': instanceId,
        'io.dokkimi.role': 'broker',
        'io.dokkimi.item-name': item.name,
      },
      ...(item.command ? { cmd: item.command } : {}),
      maxCpu: item.maxCpu,
      maxMemory: item.maxMemory,
    });

    this.logger.log(`Created broker group for ${item.name} (${item.broker})`);
  }

  getBrokerProxyImage(brokerType: string): string {
    switch (brokerType.toLowerCase()) {
      case 'amqp':
        return DOKKIMI_IMAGES.brokerProxyAmqp;
      case 'kafka':
        return DOKKIMI_IMAGES.brokerProxyKafka;
      default:
        throw new Error(`Unsupported broker type: ${brokerType}`);
    }
  }
}
