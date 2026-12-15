import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { eq } from 'drizzle-orm';
import { AppConfigService } from '../config';
import { DatabaseService } from '../database/database.service';
import { users, type UserRow } from '../database/schema';
import { UnauthorizedError } from '../common/errors';
import { verifyPassword } from './password';
import type { AuthenticatedUser } from './auth.types';
import type { LoginResponseDto } from './dto/auth.dto';

interface JwtPayload {
  sub: string;
  role: string;
  profile_id: string;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly config: AppConfigService,
    private readonly database: DatabaseService,
    private readonly jwt: JwtService,
  ) {}

  /** Единый ответ для неверного пароля и несуществующего пользователя. */
  async login(email: string, password: string): Promise<LoginResponseDto> {
    const normalized = email.trim().toLowerCase();
    const rows = await this.database.db.select().from(users).where(eq(users.email, normalized)).limit(1);
    const user = rows[0];
    if (!user) {
      throw new UnauthorizedError('Неверный email или пароль');
    }
    const passwordOk = await verifyPassword(user.passwordHash, password);
    if (!passwordOk) {
      throw new UnauthorizedError('Неверный email или пароль');
    }
    const accessToken = await this.issueToken(user);
    return {
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: this.config.get().JWT_EXPIRES_IN,
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
        profile_id: user.profileId,
      },
    };
  }

  private async issueToken(user: UserRow): Promise<string> {
    const payload: JwtPayload = { sub: user.id, role: user.role, profile_id: user.profileId };
    return this.jwt.signAsync(payload, {
      expiresIn: this.config.get().JWT_EXPIRES_IN,
    });
  }

  /** Проверка JWT и загрузка актуального пользователя из БД (роль не из тела запроса). */
  async authenticateToken(token: string): Promise<AuthenticatedUser> {
    let payload: JwtPayload;
    try {
      payload = await this.jwt.verifyAsync<JwtPayload>(token);
    } catch {
      throw new UnauthorizedError('Недействительный или истёкший токен');
    }
    if (!payload || typeof payload.sub !== 'string') {
      throw new UnauthorizedError('Недействительный токен');
    }
    const rows = await this.database.db.select().from(users).where(eq(users.id, payload.sub)).limit(1);
    const user = rows[0];
    if (!user) {
      throw new UnauthorizedError('Пользователь не найден');
    }
    return {
      id: user.id,
      email: user.email,
      role: user.role as AuthenticatedUser['role'],
      profileId: user.profileId,
    };
  }
}
