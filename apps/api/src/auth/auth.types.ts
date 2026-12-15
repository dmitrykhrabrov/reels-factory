import type { FastifyRequest } from 'fastify';
import type { UserRole } from '@reels/contracts';

export interface AuthenticatedUser {
  id: string;
  email: string;
  role: UserRole;
  profileId: string;
}

export type AuthenticatedRequest = FastifyRequest & { user?: AuthenticatedUser };
