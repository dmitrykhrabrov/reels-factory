import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEmail, IsString, MaxLength, MinLength } from 'class-validator';

export class UserDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'author@example.org' })
  email!: string;

  @ApiProperty({ enum: ['owner', 'author'] })
  role!: string;

  @ApiProperty({ format: 'uuid', description: 'Профиль определяется сервером по пользователю' })
  profile_id!: string;
}

export class LoginDto {
  @ApiProperty({ example: 'author@example.org', maxLength: 320 })
  @IsEmail()
  @MaxLength(320)
  email!: string;

  @ApiProperty({ minLength: 1, maxLength: 200, format: 'password' })
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  password!: string;
}

export class LoginResponseDto {
  @ApiProperty({ description: 'Подписанный JWT' })
  access_token!: string;

  @ApiProperty({ enum: ['Bearer'], example: 'Bearer' })
  token_type!: string;

  @ApiProperty({ description: 'Срок жизни токена в секундах', example: 3600 })
  expires_in!: number;

  @ApiProperty({ type: UserDto })
  user!: UserDto;
}

export class MeResponseDto extends UserDto {}

export class ErrorDataDto {
  @ApiProperty()
  code!: string;

  @ApiProperty()
  message!: string;

  @ApiProperty()
  trace_id!: string;

  @ApiPropertyOptional({ type: Object, additionalProperties: true })
  details?: Record<string, unknown>;
}

export class ErrorEnvelopeDto {
  @ApiProperty({ type: ErrorDataDto })
  error!: ErrorDataDto;
}
