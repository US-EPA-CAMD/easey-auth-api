import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { LoggerModule } from '@us-epa-camd/easey-common/logger';
import { HttpService } from '@nestjs/axios';
import { MockPermissionObject } from './../interfaces/mock-permissions.interface';
import { EaseyException } from '@us-epa-camd/easey-common/exceptions';
import { BypassService } from '../oidc/Bypass.service';
import { FacilityAccessWithCertStatementFlagDTO } from '../dtos/permissions.dto';
import { UserRole } from '@us-epa-camd/easey-common/enums';
import { decode } from 'js-base64';

let responseVals = {
  ['app.env']: 'production',
  ['app.contentUri']: 'contentUri',
  ['app.cdxSvcs']: '',
  ['app.mockPermissionsEnabled']: true,
  ['app.enableAllFacilities']: true,
  ['app.tokenExpirationDurationMinutes']: 20,
};

jest.mock('rxjs', () => {
  const originalModule = jest.requireActual('rxjs');
  return {
    ...originalModule,
    firstValueFrom: jest.fn().mockResolvedValue({
      data: {
        userId: 'user',
        facilities: [
          {
            id: 1,
            permissions: ['DSMP', 'DSEM', 'DSQA'],
          },
          {
            id: 2,
            permissions: ['DSMP', 'DSEM'],
          },
        ],
        missingCertificationStatements: true,
      },
    }),
  };
});
describe('BypassService', () => {
  let service: BypassService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      imports: [LoggerModule],
      providers: [
        BypassService,
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((key: string) => {
              return responseVals[key];
            }),
          },
        },
        {
          provide: HttpService,
          useFactory: () => ({
            get: jest.fn(),
          }),
        },
      ],
    }).compile();

    service = module.get<BypassService>(BypassService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('generateToken', () => {
    it('should generate an ISO UTC expiration', async () => {
      const clock = jest
        .spyOn(Date, 'now')
        .mockReturnValue(Date.parse('2026-10-20T15:42:42.000Z'));

      try {
        const token = await service.generateToken(
          'user',
          'session-id',
          '127.0.0.1',
          [],
        );

        expect(token.expiration).toBe('2026-10-20T16:02:42.000Z');
      } finally {
        clock.mockRestore();
      }
    });

    it('adds a fresh 32-byte Base64URL nonce for identical inputs', async () => {
      const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.UTC(2026, 0, 1));
      try {
        const roles = [UserRole.PREPARER];
        const inputs = ['user', 'session-id', '127.0.0.1', roles] as const;
        const first = await service.generateToken(...inputs);
        const second = await service.generateToken(...inputs);
        const [firstClaims, firstNonce] = decode(first.token).split('&nonce=');
        const [secondClaims, secondNonce] = decode(second.token).split('&nonce=');

        expect(firstClaims).toBe(secondClaims);
        expect(first.token).not.toBe(second.token);
        for (const nonce of [firstNonce, secondNonce]) {
          expect(nonce).toMatch(/^[A-Za-z0-9_-]{43}$/);
          expect(Buffer.from(nonce, 'base64url')).toHaveLength(32);
        }
      } finally {
        clock.mockRestore();
      }
    });
  });

  describe('extractUserFromValidatedBypassToken', () => {
    it('returns the user fields without exposing the nonce', async () => {
      const roles = [UserRole.PREPARER];
      const { token, expiration } = await service.generateToken(
        'user',
        'session-id',
        '127.0.0.1',
        roles,
      );

      await expect(
        service.extractUserFromValidatedBypassToken(token),
      ).resolves.toEqual({
        userId: 'USER',
        sessionId: 'session-id',
        expiration,
        clientIp: '127.0.0.1',
        facilities: [],
        roles,
      });
    });
  });

  describe('getMockRoles', () => {
    it('should parse user env var and build the permissions properly given a found user', async () => {
      const p: MockPermissionObject = {
        userId: 'user',
        facilities: [{ orisCode: 1, roles: [], facId: 1 }],
        missingCertificationStatements: true,
		roles: [UserRole.PREPARER],
      };
      jest.spyOn(service, 'getMockPermissionObject').mockResolvedValue([p]);
      responseVals = {
        ...responseVals,
        ['app.env']: 'local-dev',
      };

      const roles = await service.getMockRoles('user');

      expect(roles.length === 1);
	  expect(roles[0] === UserRole.PREPARER);
    });

    it('should parse user env var and build the permissions properly given a not found user', async () => {
      const p: MockPermissionObject = {
        userId: 'user',
        facilities: [{ orisCode: 1, roles: [], facId: 1 }],
        missingCertificationStatements: true,
		roles: [UserRole.PREPARER],
      };
      responseVals = {
        ...responseVals,
        ['app.env']: 'local-dev',
      };

      jest.spyOn(service, 'getMockPermissionObject').mockResolvedValue([p]);

      const roles = await service.getMockRoles('userNotFound');
	
	  expect(roles.length === 6);
		
    });
  });
});
