import { Injectable, UnauthorizedException } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';

@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  handleRequest(err: any, user: any, info: any) {
    if (err || !user) {
      console.warn('[JwtAuthGuard] 401 reason:', info?.message || err?.message || 'No user');
      throw err || new UnauthorizedException(info?.message || 'Unauthorized');
    }
    return user;
  }
}
