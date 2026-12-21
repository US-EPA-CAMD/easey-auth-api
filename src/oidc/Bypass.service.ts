import { HttpService } from '@nestjs/axios';
import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { UserRole } from '@us-epa-camd/easey-common/enums';
import { EaseyException } from '@us-epa-camd/easey-common/exceptions';
import { CurrentUser } from '@us-epa-camd/easey-common/interfaces';
import { Logger } from '@us-epa-camd/easey-common/logger';
import { dateToEstString } from '@us-epa-camd/easey-common/utilities/functions';

import { randomBytes } from 'crypto';
import { decode, encode } from 'js-base64';
import { TokenDTO } from '../dtos/token.dto';
import { UserDTO } from '../dtos/user.dto';

import { MockPermissionObject } from './../interfaces/mock-permissions.interface';
import { firstValueFrom } from 'rxjs';

@Injectable()
export class BypassService {
  private bypass = false;

  constructor(
    private readonly logger: Logger,
    private readonly configService: ConfigService,
    private httpService: HttpService,
  ) {
    this.bypass =
      this.configService.get<string>('app.env') !== 'production' &&
      this.configService.get<boolean>('cdxBypass.enabled');
  }

  bypassEnabled() {
    return this.bypass;
  }

  async getBypassUser(userId: string): Promise<UserDTO> {
    //Handle bypass sign in if enabled
    const acceptedUsers = JSON.parse(
      this.configService.get<string>('cdxBypass.users'),
    );

    userId = userId ? userId.toUpperCase() : userId;

    if (!acceptedUsers.find(x => x.toUpperCase() === userId )) {
      throw new EaseyException(
        new Error('Incorrect Bypass userId'),
        HttpStatus.BAD_REQUEST,
      );
    }

    const user = new UserDTO();
    user.userId = userId;
    user.firstName = userId;
    user.email = this.configService.get<string>('cdxBypass.userEmail');
    user.lastName = '';
	
    user.roles = await this.getMockRoles(userId);

    return user;
  }

  async generateToken(
    userId: string,
    sessionId: string,
    clientIp: string,
    roles: string[],
  ): Promise<TokenDTO> {
    const expiration = dateToEstString(
      Date.now() +
        this.configService.get<number>('app.tokenExpirationDurationMinutes') *
          60000,
    );
    const nonce = randomBytes(32).toString('base64url');

    const token = encode(
      `userId=${userId.toUpperCase()}&sessionId=${sessionId}&expiration=${expiration}&clientIp=${clientIp}&roles=${JSON.stringify(
        roles,
      )}&nonce=${nonce}`,
    );

    const authToken = new TokenDTO();
    authToken.token = token;
    authToken.expiration = expiration;

    return authToken;
  }

  async extractUserFromValidatedBypassToken(
    token: string,
  ): Promise<CurrentUser> {
    const user: CurrentUser = {
      userId: null,
      sessionId: null,
      expiration: null,
      clientIp: null,
      facilities: [],
      roles: [],
    };

    const unencryptedToken = decode(token);
    const arr = unencryptedToken.split('&');
    arr.forEach(element => {
      const keyValue = element.split('=');

      if (keyValue[0] === 'roles') {
        const roles = JSON.parse(keyValue[1]);
        user.roles = roles;
      } else if (keyValue[0] !== 'nonce') {
        user[keyValue[0]] = keyValue[1];
      }
    });

    return user;
  }
  
  async getMockRoles(userId: string): Promise<string[]> {
    
    const mockPermissionObject = await this.getMockPermissionObject();
    
    //Filter out all the unmatched records
    const userPermissions = mockPermissionObject.filter(
      (entry) => entry.userId.toUpperCase() === userId.toUpperCase(),
    );
    
    //Only retrieve info from the first matched record
    if (userPermissions.length > 0 && userPermissions[0]?.roles?.length > 0) {
      //Test roles are defined for this user
      // return test roles
      return userPermissions[0].roles;
    } else {
      //Test roles are not defined for this user
      // return all possible roles
      return [
        UserRole.SPONSOR,
        UserRole.PREPARER,
        UserRole.SUBMITTER,
        UserRole.ANALYST,
        UserRole.ADMIN,
        UserRole.INITIAL_AUTHORIZER,
      ];
    }
  }

  async getMockPermissionObject(): Promise<MockPermissionObject[]> {

    const contentUri = this.configService.get<string>('app.contentUri');
    
    try {
      const url = `${contentUri}/auth/mockPermissions.json`;
      const mockPermissionResult = await firstValueFrom(
        this.httpService.get(url),
      );
      return mockPermissionResult.data;
    } catch (e) {
      throw new EaseyException(e, HttpStatus.INTERNAL_SERVER_ERROR);
    }
  }
}
