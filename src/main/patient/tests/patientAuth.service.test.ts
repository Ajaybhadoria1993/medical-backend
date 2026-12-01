import { PatientAuthService } from '../services/patientAuth.service';
import { database } from '../../../configurations/dbConnection';
import { sendWhatsAppOtp } from '../../../utils/smsClient';

jest.mock('../../../configurations/dbConnection');
jest.mock('../../../configurations/redisConfig', () => ({
  incr: jest.fn().mockResolvedValue(1),
  expire: jest.fn().mockResolvedValue(1),
  del: jest.fn().mockResolvedValue(1),
  setex: jest.fn().mockResolvedValue('OK'),
}));
jest.mock('../../../utils/logger');
jest.mock('../../users/services/token.service', () => ({
  TokenService: {
    issueTokenPair: jest.fn().mockResolvedValue({
      accessToken: 'mock_access_token',
      refreshToken: 'mock_refresh_token',
      expiresIn: 3600,
    }),
  },
}));
jest.mock('../../../utils/smsClient', () => ({
  sendWhatsAppOtp: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../../notifications/services/loginAlertQueue.service', () => ({
  loginAlertQueue: {
    addLoginAlert: jest.fn().mockReturnValue({ catch: jest.fn() }),
  },
}));

describe('PatientAuthService - Bypass Tests for 9999999999', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  const createSelectChain = (finalValue: any) => {
    const chain: any = {};
    const methods = ['from', 'where', 'limit', 'innerJoin', 'leftJoin'];
    methods.forEach((method) => {
      chain[method] = jest.fn().mockImplementation(() => chain);
    });
    chain.then = (resolve: any) => Promise.resolve(finalValue).then(resolve);
    return chain;
  };

  describe('sendOtp', () => {
    it('should bypass WhatsApp OTP sending and store fixed OTP 000000 for 9999999999', async () => {
      (database.select as jest.Mock).mockReturnValue(createSelectChain([]));
      (database.delete as jest.Mock).mockReturnValue({
        where: jest.fn().mockResolvedValue(undefined),
      });
      (database.insert as jest.Mock).mockReturnValue({
        values: jest.fn().mockResolvedValue(undefined),
      });

      const result = await PatientAuthService.sendOtp('9999999999');

      expect(result.message).toContain('bypass mode');
      expect(database.insert).toHaveBeenCalled();
      // Should NOT send the OTP on WhatsApp
      expect(sendWhatsAppOtp).not.toHaveBeenCalled();
    });
  });

  describe('verifyOtp', () => {
    it('should allow direct login with OTP 000000 for 9999999999 without requiring token row', async () => {
      (database.delete as jest.Mock).mockReturnValue({
        where: jest.fn().mockResolvedValue(undefined),
      });

      // Existing patient lookup
      const mockPatient = {
        id: 'patient-123',
        name: 'Test Patient',
        email: null,
        mobile: '9999999999',
        userType: 'Patient',
        userStatus: 'Active',
        isUserBlocked: false,
        isArchive: false,
        emailVerifiedAt: null,
        isAdminDoctorAccess: false,
      };

      (database.select as jest.Mock)
        .mockReturnValueOnce(createSelectChain([mockPatient])) // patient lookup
        .mockReturnValueOnce(
          createSelectChain([{ gender: 'Male', dob: '1990-01-01' }])
        ); // profile lookup

      const result = await PatientAuthService.verifyOtp('9999999999', '000000');

      expect(result.accessToken).toBe('mock_access_token');
      expect(result.user.id).toBe('patient-123');
      expect(result.user.mobile).toBe('9999999999');
      expect(result.isProfileComplete).toBe(true);
    });

    it('should auto-create a new patient on first-time login with OTP 000000 for 9999999999', async () => {
      (database.delete as jest.Mock).mockReturnValue({
        where: jest.fn().mockResolvedValue(undefined),
      });

      const newPatient = {
        id: 'new-patient-456',
        name: null,
        email: null,
        mobile: '9999999999',
        userType: 'Patient',
        userStatus: 'Active',
        isUserBlocked: false,
        isArchive: false,
        emailVerifiedAt: null,
        isAdminDoctorAccess: false,
      };

      (database.select as jest.Mock)
        .mockReturnValueOnce(createSelectChain([])) // no existing patient
        .mockReturnValueOnce(createSelectChain([])); // empty profile

      (database.transaction as jest.Mock).mockImplementation(
        async (cb: any) => {
          const tx = {
            insert: jest.fn().mockReturnValue({
              values: jest.fn().mockReturnValue({
                returning: jest.fn().mockResolvedValue([newPatient]),
              }),
            }),
          };
          return cb(tx);
        }
      );

      const result = await PatientAuthService.verifyOtp('9999999999', '000000');

      expect(result.isNewUser).toBe(true);
      expect(result.isProfileComplete).toBe(false);
      expect(result.user.id).toBe('new-patient-456');
    });

    it('should reject invalid OTP for 9999999999 if wrong OTP is provided', async () => {
      (database.select as jest.Mock).mockReturnValueOnce(createSelectChain([])); // no matching token record in DB

      await expect(
        PatientAuthService.verifyOtp('9999999999', '123456')
      ).rejects.toThrow('Invalid OTP. Please check and try again.');
    });
  });

  describe('resendOtp', () => {
    it('should succeed and bypass WhatsApp OTP sending for 9999999999', async () => {
      (database.select as jest.Mock).mockReturnValue(createSelectChain([]));
      (database.insert as jest.Mock).mockReturnValue({
        values: jest.fn().mockResolvedValue(undefined),
      });

      const result = await PatientAuthService.resendOtp('9999999999');

      expect(result.message).toContain('bypass mode');
      expect(sendWhatsAppOtp).not.toHaveBeenCalled();
    });
  });

  describe('with OTP_BYPASS_ENABLED=false', () => {
    it('rejects 000000 for every mobile, former test numbers included', async () => {
      const previous = process.env.OTP_BYPASS_ENABLED;
      process.env.OTP_BYPASS_ENABLED = 'false';
      try {
        let attempt: Promise<unknown> | undefined;
        jest.isolateModules(() => {
          const db = require('../../../configurations/dbConnection').database;
          db.select = jest.fn().mockReturnValue(createSelectChain([]));
          const {
            PatientAuthService: Service,
          } = require('../services/patientAuth.service');
          attempt = Service.verifyOtp('9999999999', '000000');
        });
        await expect(attempt).rejects.toThrow(
          'Invalid OTP. Please check and try again.'
        );
      } finally {
        if (previous === undefined) delete process.env.OTP_BYPASS_ENABLED;
        else process.env.OTP_BYPASS_ENABLED = previous;
      }
    });
  });

  describe('app store reviewer login', () => {
    const REVIEWER = '9876500000';
    const OTHER = '9876511111';
    const saved = { ...process.env };

    afterEach(() => {
      process.env = { ...saved };
    });

    /** The service loaded afresh with bypass off and the given review settings. */
    const load = (mobile: string, otp: string) => {
      process.env.OTP_BYPASS_ENABLED = 'false';
      process.env.REVIEW_LOGIN_MOBILE = mobile;
      process.env.REVIEW_LOGIN_OTP = otp;
      let loaded: any;
      jest.isolateModules(() => {
        const db = require('../../../configurations/dbConnection').database;
        db.select = jest.fn().mockReturnValue(createSelectChain([]));
        db.delete = jest
          .fn()
          .mockReturnValue({ where: jest.fn().mockResolvedValue(undefined) });
        const values = jest.fn().mockResolvedValue(undefined);
        db.insert = jest.fn().mockReturnValue({ values });
        loaded = {
          db,
          Service: require('../services/patientAuth.service')
            .PatientAuthService,
          send: require('../../../utils/smsClient').sendWhatsAppOtp,
          redis: require('../../../configurations/redisConfig'),
          hash: require('../../../utils/authUtils').hashToken,
          values,
        };
      });
      return loaded;
    };

    it('sendOtp stores the review OTP, sends nothing and does not reveal it', async () => {
      const { Service, send, values, hash } = load(REVIEWER, '482913');

      const result = await Service.sendOtp(REVIEWER);

      expect(send).not.toHaveBeenCalled();
      expect(values).toHaveBeenCalledWith(
        expect.objectContaining({ tokenHash: hash('482913') })
      );
      expect(result.message).not.toContain('482913');
    });

    it('resendOtp keeps the review OTP and sends nothing', async () => {
      const { Service, send, values, hash, db } = load(REVIEWER, '482913');
      db.select = jest.fn().mockReturnValue(createSelectChain([]));
      db.select.mockReturnValue(
        createSelectChain([
          { id: 'token-1', resendCount: 0, createdAt: new Date(0) },
        ])
      );
      const set = jest
        .fn()
        .mockReturnValue({ where: jest.fn().mockResolvedValue(undefined) });
      db.update = jest.fn().mockReturnValue({ set });

      const result = await Service.resendOtp(REVIEWER);

      expect(send).not.toHaveBeenCalled();
      expect(values).not.toHaveBeenCalled();
      expect(set).toHaveBeenCalledWith(
        expect.objectContaining({ tokenHash: hash('482913') })
      );
      expect(result.message).not.toContain('482913');
    });

    it('still sends a WhatsApp OTP to every other number', async () => {
      const { Service, send } = load(REVIEWER, '482913');
      await Service.sendOtp(OTHER);
      expect(send).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['', ''],
      [REVIEWER, ''],
      [REVIEWER, '1234'],
    ])('is off for mobile "%s" and OTP "%s"', async (mobile, otp) => {
      const { Service, send } = load(mobile, otp);
      await Service.sendOtp(REVIEWER);
      expect(send).toHaveBeenCalledTimes(1);
    });

    it('stops guessing after the attempt limit', async () => {
      const { Service, redis } = load(REVIEWER, '482913');
      redis.incr.mockResolvedValueOnce(11);
      await expect(Service.verifyOtp(REVIEWER, '000000')).rejects.toThrow(
        'Too many attempts'
      );
    });
  });
});
