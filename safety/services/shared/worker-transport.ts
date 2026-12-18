import { Server as HttpServer } from 'node:http';
import { Server as SocketIOServer, Socket, RemoteSocket } from 'socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import { createClient, RedisClientType } from 'redis';

export type WorkerService = 'discord-bot' | 'vrchat-bot';
export type WorkerCommandHandler = (payload: any) => Promise<any> | any;
export type WorkerCommandHandlers = Record<string, WorkerCommandHandler>;
export type WorkerRequestHandler = (service: WorkerService, command: string, payload: any) => Promise<any> | any;

type WorkerSocket = Socket | RemoteSocket<any, any>;

interface WorkerCommandResponse {
  success: boolean;
  data?: any;
  error?: string;
}

function createRedisSocketAdapter(): { adapter: any; pubClient: RedisClientType; subClient: RedisClientType } | null {
  const url = process.env.SOCKET_IO_REDIS_URL || process.env.WORKER_HUB_REDIS_URL || process.env.REDIS_URL;
  const host = process.env.REDIS_HOST;
  if (!url && !host) return null;

  const options: any = url
    ? { url }
    : {
        socket: {
          host,
          port: parseInt(process.env.REDIS_PORT || '6379', 10) || 6379,
        },
        password: process.env.REDIS_PASSWORD || undefined,
        database: process.env.REDIS_DB ? parseInt(process.env.REDIS_DB, 10) : undefined,
      };

  const pubClient = createClient(options);
  const subClient = pubClient.duplicate();
  // Redis client errors must never surface as unhandled — during an outage the
  // client emits constantly (reconnects, dropped queued commands). Rate-limit
  // the logging so a dead redis doesn't flood the pod log.
  let lastRedisErrorLog = 0;
  const onRedisError = (label: string) => (err: any) => {
    const now = Date.now();
    if (now - lastRedisErrorLog > 60_000) {
      lastRedisErrorLog = now;
      console.error(`[Worker Socket] Redis ${label} error (further errors suppressed for 60s):`, err?.message || err);
    }
  };
  pubClient.on('error', onRedisError('pub'));
  subClient.on('error', onRedisError('sub'));
  return { adapter: createAdapter(pubClient, subClient), pubClient, subClient };
}

export class WorkerSocketHub {
  private io?: SocketIOServer;
  private workerRequestHandler?: WorkerRequestHandler;
  private redisPubClient?: RedisClientType;
  private redisSubClient?: RedisClientType;

  setWorkerRequestHandler(handler: WorkerRequestHandler) {
    this.workerRequestHandler = handler;
  }

  async attach(server: HttpServer, authToken: string) {
    if (this.io) return;

    const io = new SocketIOServer(server, {
      cors: { origin: false },
      connectTimeout: 20000,
      pingTimeout: 60000,
      pingInterval: 25000,
      maxHttpBufferSize: 50 * 1024 * 1024,
      transports: ['websocket', 'polling'],
    });

    const redis = createRedisSocketAdapter();
    if (redis) {
      try {
        await Promise.all([redis.pubClient.connect(), redis.subClient.connect()]);
        io.adapter(redis.adapter);
        this.redisPubClient = redis.pubClient;
        this.redisSubClient = redis.subClient;
        console.log('[Worker Socket] Redis adapter enabled — worker hub is shared across dashboard replicas');
      } catch (error: any) {
        console.error('[Worker Socket] Failed to connect Redis adapter; falling back to single-node mode:', error?.message || error);
        await Promise.allSettled([redis.pubClient.quit(), redis.subClient.quit()]);
      }
    }

    io.use((socket, next) => {
      const { service, token } = socket.handshake.auth || {};
      if (token !== authToken || !authToken) return next(new Error('Unauthorized worker connection'));
      if (service !== 'discord-bot' && service !== 'vrchat-bot') {
        return next(new Error('Unknown worker service'));
      }
      socket.data.workerService = service as WorkerService;
      socket.data.workerMetadata = socket.handshake.auth?.metadata || {};
      next();
    });

    io.on('connection', (socket) => {
      const shardMeta = socket.data.workerMetadata?.shardId;
      const shardSuffix = shardMeta !== undefined ? `, shard #${shardMeta}` : '';
      console.log(`[Worker Socket] ${socket.data.workerService} connected (${socket.id}${shardSuffix})`);
      socket.on('worker:request', async (request: { command: string; payload?: any }, acknowledge: (response: WorkerCommandResponse) => void) => {
        if (!this.workerRequestHandler) {
          acknowledge({ success: false, error: 'Dashboard worker request handler is unavailable' });
          return;
        }
        try {
          const data = await this.workerRequestHandler(socket.data.workerService, request.command, request.payload || {});
          acknowledge({ success: true, data });
        } catch (error: any) {
          acknowledge({ success: false, error: error?.message || 'Dashboard worker request failed' });
        }
      });
      socket.on('disconnect', (reason) => {
        console.log(`[Worker Socket] ${socket.data.workerService} disconnected (${reason}${shardSuffix})`);
      });
    });

    this.io = io;
  }

  async countWorkers(service: WorkerService): Promise<number> {
    return (await this.getWorkers(service)).length;
  }

  private async waitForWorkers(
    service: WorkerService,
    shardId?: number,
    maxWaitMs = 12000
  ): Promise<WorkerSocket[]> {
    const start = Date.now();
    while (Date.now() - start < maxWaitMs) {
      const workers = await this.getWorkers(service);
      if (workers.length > 0) {
        if (typeof shardId === 'number') {
          const exact = workers.find((candidate) => Number(candidate.data.workerMetadata?.shardId ?? 0) === shardId);
          if (exact) return [exact];
          if (workers.length === 1 && shardId === 0) return [workers[0]];
        } else {
          return workers;
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
    return [];
  }

  async request(service: WorkerService, command: string, payload: any = {}): Promise<any> {
    let workers = await this.getWorkers(service);
    if (workers.length === 0) {
      workers = await this.waitForWorkers(service, undefined, 12000);
    }
    const worker = workers[0];
    if (!worker) throw new Error(`No connected ${service} worker`);
    return this.sendCommand(worker, command, payload);
  }

  async requestShard(service: WorkerService, shardId: number, command: string, payload: any = {}): Promise<any> {
    const findTarget = async () => {
      const workers = await this.getWorkers(service);
      const exact = workers.find((candidate) => Number(candidate.data.workerMetadata?.shardId ?? 0) === shardId);
      if (exact) return exact;
      if (workers.length === 1 && shardId === 0) return workers[0];
      return undefined;
    };

    let worker = await findTarget();
    if (!worker) {
      const waited = await this.waitForWorkers(service, shardId, 12000);
      worker = waited[0];
    }
    if (!worker) throw new Error(`No ${service} worker connected for shard ${shardId}`);
    return this.sendCommand(worker, command, payload);
  }

  async requestAll(service: WorkerService, command: string, payload: any = {}, requireAll = false): Promise<any[]> {
    let workers = await this.getWorkers(service);
    if (workers.length === 0) {
      workers = await this.waitForWorkers(service, undefined, 12000);
    }
    if (workers.length === 0) throw new Error(`No connected ${service} workers`);

    const results = await Promise.allSettled(workers.map((worker) => this.sendCommand(worker, command, payload)));
    const responses = results.filter((result): result is PromiseFulfilledResult<any> => result.status === 'fulfilled');
    if (requireAll && responses.length !== workers.length) {
      const failed = results.find((result): result is PromiseRejectedResult => result.status === 'rejected');
      throw failed?.reason || new Error(`Not every ${service} worker accepted ${command}`);
    }
    if (responses.length === 0) {
      const failed = results.find((result): result is PromiseRejectedResult => result.status === 'rejected');
      throw failed?.reason || new Error(`No ${service} worker accepted ${command}`);
    }
    return responses.map((result) => result.value);
  }

  // While the redis adapter is unhealthy (outage, reconnect loop), every
  // adapter round-trip — fetchSockets especially — queues commands that time
  // out after 5s inside node-redis and floods unhandled rejections. Falling
  // back to locally-connected sockets keeps the command plane working in
  // single-node mode until redis recovers.
  private redisDegraded(): boolean {
    return !!this.redisPubClient && !this.redisPubClient.isReady;
  }

  private getLocalWorkers(service: WorkerService): WorkerSocket[] {
    if (!this.io) return [];
    try {
      const local = (this.io as any).sockets?.sockets as Map<string, Socket> | undefined;
      if (!local) return [];
      return Array.from(local.values()).filter(
        (socket) => socket.data?.workerService === service
      ) as WorkerSocket[];
    } catch {
      return [];
    }
  }

  private async getWorkers(service: WorkerService): Promise<WorkerSocket[]> {
    if (!this.io) return [];
    if (this.redisDegraded()) return this.getLocalWorkers(service);
    const sockets = await this.io.fetchSockets().catch(() => this.getLocalWorkers(service));
    return sockets.filter(
      (socket) => socket.data?.workerService === service
    ) as WorkerSocket[];
  }

  private sendCommand(socket: WorkerSocket, command: string, payload: any): Promise<any> {
    return new Promise((resolve, reject) => {
      const timeoutMs = ['ban-guilds', 'unban-guilds', 'guild-data', 'create-backup', 'restore-backup'].includes(command)
        ? 120000
        : 20000;
      const emitter: any = socket.timeout(timeoutMs);
      emitter.emit('worker:command', { command, payload }, (timeoutError: Error | null, response: WorkerCommandResponse) => {
        if (timeoutError) return reject(timeoutError);
        if (!response?.success) return reject(new Error(response?.error || `Worker command failed: ${command}`));
        resolve(response.data);
      });
    });
  }

  async close() {
    await Promise.allSettled([
      this.redisPubClient?.quit(),
      this.redisSubClient?.quit(),
    ]);
    this.redisPubClient = undefined;
    this.redisSubClient = undefined;
  }
}

export const workerSocketHub = new WorkerSocketHub();
