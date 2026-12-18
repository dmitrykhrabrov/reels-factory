import { Injectable } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import { AppConfigService } from '../config';
import { AuthService } from '../auth/auth.service';
import type { AuthenticatedUser } from '../auth/auth.types';
import { AppError, ForbiddenError, UnauthorizedError } from '../common/errors';

export interface MonitoringPrincipal {
  user: AuthenticatedUser;
  isAgent: boolean;
}

const DEFAULT_PROFILE_ID = '00000000-0000-4000-8000-000000000001';

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

function bearer(request: FastifyRequest): string {
  const header = request.headers.authorization;
  if (!header || typeof header !== 'string' || !header.startsWith('Bearer ')) {
    throw new UnauthorizedError();
  }
  const token = header.slice('Bearer '.length).trim();
  if (!token) throw new UnauthorizedError();
  return token;
}

/**
 * S3: доступ к read-only monitoring API — owner JWT из S1/S2 или отдельный
 * MONITORING_AGENT_TOKEN (scope monitoring:read, один профиль, только GET).
 * Agent token не даёт owner-прав и не проходит на внутренний audit-endpoint.
 */
@Injectable()
export class MonitoringAuthService {
  private readonly agentHits = new Map<string, number[]>();

  constructor(
    private readonly config: AppConfigService,
    private readonly auth: AuthService,
  ) {}

  async resolve(request: FastifyRequest): Promise<MonitoringPrincipal> {
    const token = bearer(request);
    const c = this.config.get();
    if (c.MONITORING_AGENT_TOKEN && safeEqual(token, c.MONITORING_AGENT_TOKEN)) {
      if (request.method !== 'GET') {
        throw new ForbiddenError('Agent token только для чтения (monitoring:read)');
      }
      this.enforceAgentRateLimit(request);
      return {
        isAgent: true,
        user: {
          id: 'monitoring-agent',
          email: 'monitoring-agent',
          role: 'author',
          profileId: c.MONITORING_AGENT_PROFILE_ID ?? DEFAULT_PROFILE_ID,
        },
      };
    }
    const user = await this.auth.authenticateToken(token);
    if (user.role !== 'owner') {
      throw new ForbiddenError('Мониторинг доступен только owner или read-only agent token');
    }
    return { user, isAgent: false };
  }

  requireOwner(principal: MonitoringPrincipal): void {
    if (principal.isAgent) {
      throw new AppError('MONITORING_AGENT_FORBIDDEN', 403, 'Операция доступна только owner');
    }
    if (principal.user.role !== 'owner') throw new ForbiddenError('Доступно только owner');
  }

  private enforceAgentRateLimit(request: FastifyRequest): void {
    const c = this.config.get();
    const limit = c.MONITORING_AGENT_RATE_LIMIT_PER_MIN;
    const now = Date.now();
    const key = 'agent';
    const hits = (this.agentHits.get(key) ?? []).filter((ts) => now - ts < 60_000);
    if (hits.length >= limit) {
      this.agentHits.set(key, hits);
      throw new AppError('MONITORING_RATE_LIMITED', 429, 'Превышен лимит запросов agent token (60/мин)');
    }
    hits.push(now);
    this.agentHits.set(key, hits);
    void request;
  }

  /** Внутренний audit-endpoint: только OBSERVER_SERVICE_TOKEN, только private-сеть. */
  requireObserverToken(request: FastifyRequest): void {
    const expected = this.config.get().OBSERVER_SERVICE_TOKEN;
    if (!expected) throw new UnauthorizedError('Сервисный токен observer не настроен');
    const token = bearer(request);
    if (!safeEqual(token, expected)) {
      throw new ForbiddenError('Неверный сервисный токен observer');
    }
  }
}
