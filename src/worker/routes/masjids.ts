import { Hono, type Context } from 'hono';
import { CURRENCIES } from '../../domain/money';
import type { TimeZone } from '../../domain/model';
import { isLocalDate, textLength } from '../../domain/primitives';
import type { FridayWeekMode } from '../../domain/report-modes';
import type { MembershipStatus } from '../../shared/contracts';
import { isRole, type Role } from '../../shared/rbac';
import { requireMasjidRole, requireUser, type WorkerAppEnv } from '../auth/middleware';
import {
  acceptInviteByToken,
  createMasjidInvite,
  createMasjidWithDefaults,
  findMasjidById,
  getInvitePreviewByToken,
  listMasjidInvites,
  listMasjidMembers,
  listUserMemberships,
  revokeMasjidInvite,
  slugExists,
  updateMasjidMember,
  updateMasjidProfile,
  type InviteFailureReason,
  type UpdateMasjidPatch,
} from '../db/masjid-repo';
import { validateRasterDataUrl } from '../lib/image-check';
import {
  errorJson,
  isUniqueConstraintError,
  okJson,
  readJsonObject,
} from '../lib/response';

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const RESERVED_SLUGS = new Set(['api', 'auth', 'gabung', 'masjid', 'admin', 'tv', 'm']);
const VALID_TIME_ZONES: readonly TimeZone[] = [
  'Asia/Jakarta',
  'Asia/Makassar',
  'Asia/Jayapura',
];
const VALID_FRIDAY_MODES: readonly FridayWeekMode[] = ['sat_fri', 'fri_thu'];

function isTimeZone(value: unknown): value is TimeZone {
  return typeof value === 'string' && (VALID_TIME_ZONES as readonly string[]).includes(value);
}

function isFridayWeekMode(value: unknown): value is FridayWeekMode {
  return typeof value === 'string' && (VALID_FRIDAY_MODES as readonly string[]).includes(value);
}

function isMembershipStatus(value: unknown): value is MembershipStatus {
  return value === 'active' || value === 'revoked';
}

function validateSlug(slug: string): string | null {
  if (slug.length < 3 || slug.length > 64) {
    return 'Slug masjid harus terdiri dari 3 hingga 64 karakter.';
  }
  if (!SLUG_PATTERN.test(slug)) {
    return 'Slug hanya boleh berisi huruf kecil, angka, dan tanda hubung tunggal.';
  }
  if (RESERVED_SLUGS.has(slug)) {
    return 'Slug tersebut dicadangkan oleh sistem. Pilih slug lain.';
  }
  return null;
}

function inviteFailureResponse(c: Context<WorkerAppEnv>, reason: InviteFailureReason): Response {
  switch (reason) {
    case 'not_found':
      return errorJson(c, 404, 'NOT_FOUND', 'Undangan tidak ditemukan.');
    case 'revoked':
      return errorJson(c, 410, 'INVITE_REVOKED', 'Tautan undangan ini telah dicabut.');
    case 'used':
      return errorJson(c, 410, 'INVITE_USED', 'Tautan undangan ini sudah pernah digunakan.');
    case 'expired':
      return errorJson(c, 410, 'INVITE_EXPIRED', 'Tautan undangan ini sudah kedaluwarsa.');
  }
}

export function createMasjidRoutes(): Hono<WorkerAppEnv> {
  const routes = new Hono<WorkerAppEnv>();

  routes.get('/', requireUser, async (c) => {
    const user = c.get('user');
    const memberships = await listUserMemberships(c.env.DB, user.id, c.req.header('X-Money-Version'));
    return okJson(c, memberships, 200);
  });

  routes.post('/', requireUser, async (c) => {
    const parsed = await readJsonObject(c);
    if (!parsed.ok) {
      return errorJson(c, 400, 'VALIDATION_ERROR', 'Format permintaan JSON tidak valid.');
    }

    const body = parsed.value;
    const fieldErrors: Record<string, string> = {};

    const name = typeof body['name'] === 'string' ? body['name'].trim() : '';
    if (textLength(name) < 2 || textLength(name) > 120) {
      fieldErrors['name'] = 'Nama masjid harus diisi antara 2 hingga 120 karakter.';
    }

    const slug = typeof body['slug'] === 'string' ? body['slug'].trim() : '';
    const slugErr = validateSlug(slug);
    if (slugErr !== null) {
      fieldErrors['slug'] = slugErr;
    }

    let city = '';
    if (body['city'] !== undefined) {
      if (typeof body['city'] !== 'string' || textLength(body['city'].trim()) > 100) {
        fieldErrors['city'] = 'Nama kota maksimal 100 karakter.';
      } else {
        city = body['city'].trim();
      }
    }

    let address = '';
    if (body['address'] !== undefined) {
      if (typeof body['address'] !== 'string' || textLength(body['address'].trim()) > 300) {
        fieldErrors['address'] = 'Alamat masjid maksimal 300 karakter.';
      } else {
        address = body['address'].trim();
      }
    }

    const requested = body['currency'] === undefined ? 'IDR' : body['currency'];
    const currency = CURRENCIES.find(code => code === requested);
    const supplied = c.req.header('X-Currency');
    if (!currency || (supplied !== undefined && supplied !== currency) ||
        (currency !== 'IDR' && (c.env.ENABLE_FOREIGN_CURRENCY !== 'true' ||
          c.req.header('X-Money-Version') !== '2' || supplied !== currency))) {
      return errorJson(c, 400, 'VALIDATION_ERROR', 'Mata uang tidak tersedia.');
    }
    c.header('X-Currency', currency);
    let timeZone: TimeZone = 'Asia/Jakarta';
    if (body['timeZone'] !== undefined) {
      if (!isTimeZone(body['timeZone'])) {
        fieldErrors['timeZone'] = 'Zona waktu harus WIB, WITA, atau WIT.';
      } else {
        timeZone = body['timeZone'];
      }
    }

    let fridayWeekMode: FridayWeekMode = 'sat_fri';
    if (body['fridayWeekMode'] !== undefined) {
      if (!isFridayWeekMode(body['fridayWeekMode'])) {
        fieldErrors['fridayWeekMode'] = 'Mode pekan Jumat tidak valid.';
      } else {
        fridayWeekMode = body['fridayWeekMode'];
      }
    }

    const startDate = typeof body['startDate'] === 'string' ? body['startDate'].trim() : '';
    if (!isLocalDate(startDate)) {
      fieldErrors['startDate'] = 'Tanggal mulai buku kas harus berformat YYYY-MM-DD yang valid.';
    }

    let logoDataUrl: string | null = null;
    if (body['logoDataUrl'] !== undefined && body['logoDataUrl'] !== null) {
      if (typeof body['logoDataUrl'] !== 'string') {
        fieldErrors['logoDataUrl'] = 'Format data URL logo tidak valid.';
      } else {
        const checked = validateRasterDataUrl(body['logoDataUrl']);
        if (!checked.ok) {
          fieldErrors['logoDataUrl'] = checked.error.message;
        } else {
          logoDataUrl = checked.value;
        }
      }
    }

    let qrisDataUrl: string | null = null;
    if (body['qrisDataUrl'] !== undefined && body['qrisDataUrl'] !== null) {
      if (typeof body['qrisDataUrl'] !== 'string') {
        fieldErrors['qrisDataUrl'] = 'Format data URL QRIS tidak valid.';
      } else {
        const checked = validateRasterDataUrl(body['qrisDataUrl']);
        if (!checked.ok) {
          fieldErrors['qrisDataUrl'] = checked.error.message;
        } else {
          qrisDataUrl = checked.value;
        }
      }
    }

    let qrisLabel = '';
    if (body['qrisLabel'] !== undefined) {
      if (typeof body['qrisLabel'] !== 'string' || textLength(body['qrisLabel'].trim()) > 120) {
        fieldErrors['qrisLabel'] = 'Label QRIS maksimal 120 karakter.';
      } else {
        qrisLabel = body['qrisLabel'].trim();
      }
    }

    if (Object.keys(fieldErrors).length > 0) {
      return errorJson(c, 400, 'VALIDATION_ERROR', 'Data masjid belum valid.', { fieldErrors });
    }

    if (await slugExists(c.env.DB, slug)) {
      return errorJson(c, 409, 'SLUG_TAKEN', 'Slug masjid sudah digunakan. Pilih slug lain.');
    }

    const user = c.get('user');
    try {
      const created = await createMasjidWithDefaults(c.env.DB, {
        actorUserId: user.id,
        name,
        slug,
        city,
        address,
        currency,
        timeZone,
        fridayWeekMode,
        startDate,
        logoDataUrl,
        qrisDataUrl,
        qrisLabel,
      });
      if (created === null) {
        return errorJson(
          c,
          409,
          'LIMIT_EXCEEDED',
          'Batas 5 masjid tercapai. Hitungan mencakup masjid yang pernah Anda buat dan masjid tempat Anda menjadi admin aktif.',
        );
      }
      return okJson(c, created, 201);
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        return errorJson(c, 409, 'SLUG_TAKEN', 'Slug masjid sudah digunakan. Pilih slug lain.');
      }
      throw err;
    }
  });

  routes.get('/:id', requireUser, requireMasjidRole('ledger:read'), async (c) => {
    const masjid = await findMasjidById(c.env.DB, c.get('masjidId'));
    if (masjid === null) {
      return errorJson(c, 404, 'NOT_FOUND', 'Masjid tidak ditemukan.');
    }
    return okJson(c, masjid, 200);
  });

  routes.patch('/:id', requireUser, requireMasjidRole('masjid:admin'), async (c) => {
    const parsed = await readJsonObject(c);
    if (!parsed.ok) {
      return errorJson(c, 400, 'VALIDATION_ERROR', 'Format permintaan JSON tidak valid.');
    }

    const body = parsed.value;
    const fieldErrors: Record<string, string> = {};
    if ('currency' in body) {
      return errorJson(c, 400, 'VALIDATION_ERROR', 'Mata uang masjid terkunci.');
    }
    const patch: UpdateMasjidPatch = {};

    if (body['name'] !== undefined) {
      const name = typeof body['name'] === 'string' ? body['name'].trim() : '';
      if (textLength(name) < 2 || textLength(name) > 120) {
        fieldErrors['name'] = 'Nama masjid harus diisi antara 2 hingga 120 karakter.';
      } else {
        patch.name = name;
      }
    }

    if (body['slug'] !== undefined) {
      const slug = typeof body['slug'] === 'string' ? body['slug'].trim() : '';
      const slugErr = validateSlug(slug);
      if (slugErr !== null) {
        fieldErrors['slug'] = slugErr;
      } else {
        patch.slug = slug;
      }
    }

    if (body['city'] !== undefined) {
      if (typeof body['city'] !== 'string' || textLength(body['city'].trim()) > 100) {
        fieldErrors['city'] = 'Nama kota maksimal 100 karakter.';
      } else {
        patch.city = body['city'].trim();
      }
    }

    if (body['address'] !== undefined) {
      if (typeof body['address'] !== 'string' || textLength(body['address'].trim()) > 300) {
        fieldErrors['address'] = 'Alamat masjid maksimal 300 karakter.';
      } else {
        patch.address = body['address'].trim();
      }
    }

    if (body['timeZone'] !== undefined) {
      if (!isTimeZone(body['timeZone'])) {
        fieldErrors['timeZone'] = 'Zona waktu harus WIB, WITA, atau WIT.';
      } else {
        patch.timeZone = body['timeZone'];
      }
    }

    if (body['fridayWeekMode'] !== undefined) {
      if (!isFridayWeekMode(body['fridayWeekMode'])) {
        fieldErrors['fridayWeekMode'] = 'Mode pekan Jumat tidak valid.';
      } else {
        patch.fridayWeekMode = body['fridayWeekMode'];
      }
    }

    if (body['logoDataUrl'] !== undefined) {
      if (body['logoDataUrl'] === null) {
        patch.logoDataUrl = null;
      } else if (typeof body['logoDataUrl'] !== 'string') {
        fieldErrors['logoDataUrl'] = 'Format data URL logo tidak valid.';
      } else {
        const checked = validateRasterDataUrl(body['logoDataUrl']);
        if (!checked.ok) {
          fieldErrors['logoDataUrl'] = checked.error.message;
        } else {
          patch.logoDataUrl = checked.value;
        }
      }
    }

    if (body['qrisDataUrl'] !== undefined) {
      if (body['qrisDataUrl'] === null) {
        patch.qrisDataUrl = null;
      } else if (typeof body['qrisDataUrl'] !== 'string') {
        fieldErrors['qrisDataUrl'] = 'Format data URL QRIS tidak valid.';
      } else {
        const checked = validateRasterDataUrl(body['qrisDataUrl']);
        if (!checked.ok) {
          fieldErrors['qrisDataUrl'] = checked.error.message;
        } else {
          patch.qrisDataUrl = checked.value;
        }
      }
    }

    if (body['qrisLabel'] !== undefined) {
      if (typeof body['qrisLabel'] !== 'string' || textLength(body['qrisLabel'].trim()) > 120) {
        fieldErrors['qrisLabel'] = 'Label QRIS maksimal 120 karakter.';
      } else {
        patch.qrisLabel = body['qrisLabel'].trim();
      }
    }

    const booleanFields = [
      ['publicEnabled', 'publicEnabled'],
      ['publicShowCash', 'publicShowCash'],
      ['publicShowTargets', 'publicShowTargets'],
      ['publicShowSchedules', 'publicShowSchedules'],
      ['publicShowSeasonal', 'publicShowSeasonal'],
    ] as const;

    for (const [key, prop] of booleanFields) {
      if (body[key] !== undefined) {
        if (typeof body[key] !== 'boolean') {
          fieldErrors[key] = 'Nilai pengaturan harus berupa boolean.';
        } else {
          patch[prop] = body[key];
        }
      }
    }

    if (Object.keys(fieldErrors).length > 0) {
      return errorJson(c, 400, 'VALIDATION_ERROR', 'Perubahan profil masjid tidak valid.', {
        fieldErrors,
      });
    }

    if (Object.keys(patch).length === 0) {
      return errorJson(c, 400, 'VALIDATION_ERROR', 'Tidak ada perubahan yang dikirim.');
    }

    const masjidId = c.get('masjidId');
    if (patch.slug !== undefined && (await slugExists(c.env.DB, patch.slug, masjidId))) {
      return errorJson(c, 409, 'SLUG_TAKEN', 'Slug masjid sudah digunakan. Pilih slug lain.');
    }

    try {
      const updated = await updateMasjidProfile(c.env.DB, masjidId, c.get('user').id, patch);
      if (updated === null) {
        return errorJson(c, 404, 'NOT_FOUND', 'Masjid tidak ditemukan.');
      }
      return okJson(c, updated, 200);
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        return errorJson(c, 409, 'SLUG_TAKEN', 'Slug masjid sudah digunakan. Pilih slug lain.');
      }
      throw err;
    }
  });

  routes.get('/:id/members', requireUser, requireMasjidRole('members:admin'), async (c) => {
    const members = await listMasjidMembers(c.env.DB, c.get('masjidId'));
    return okJson(c, members, 200);
  });

  routes.patch(
    '/:id/members/:memberId',
    requireUser,
    requireMasjidRole('members:admin'),
    async (c) => {
      const parsed = await readJsonObject(c);
      if (!parsed.ok) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Format permintaan JSON tidak valid.');
      }

      const body = parsed.value;
      const fieldErrors: Record<string, string> = {};
      const patch: { role?: Role; status?: MembershipStatus } = {};

      if (body['role'] !== undefined) {
        if (typeof body['role'] !== 'string' || !isRole(body['role'])) {
          fieldErrors['role'] = 'Peran pengurus tidak valid.';
        } else {
          patch.role = body['role'];
        }
      }

      if (body['status'] !== undefined) {
        if (!isMembershipStatus(body['status'])) {
          fieldErrors['status'] = 'Status pengurus harus active atau revoked.';
        } else {
          patch.status = body['status'];
        }
      }

      if (Object.keys(fieldErrors).length > 0) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Data perubahan pengurus tidak valid.', {
          fieldErrors,
        });
      }

      if (patch.role === undefined && patch.status === undefined) {
        return errorJson(
          c,
          400,
          'VALIDATION_ERROR',
          'Pilih peran atau status baru yang ingin diubah.',
        );
      }

      const memberId = c.req.param('memberId');
      const result = await updateMasjidMember(
        c.env.DB,
        c.get('masjidId'),
        memberId,
        c.get('user').id,
        patch,
      );

      if (!result.ok) {
        if (result.reason === 'not_found') {
          return errorJson(c, 404, 'NOT_FOUND', 'Data pengurus tidak ditemukan.');
        }
        return errorJson(
          c,
          409,
          'LAST_ADMIN_REQUIRED',
          'Masjid harus memiliki minimal satu admin aktif.',
        );
      }

      return okJson(c, result.member, 200);
    },
  );

  routes.delete(
    '/:id/members/:memberId',
    requireUser,
    requireMasjidRole('members:admin'),
    async (c) => {
      const memberId = c.req.param('memberId');
      const result = await updateMasjidMember(
        c.env.DB,
        c.get('masjidId'),
        memberId,
        c.get('user').id,
        { status: 'revoked' },
      );

      if (!result.ok) {
        if (result.reason === 'not_found') {
          return errorJson(c, 404, 'NOT_FOUND', 'Data pengurus tidak ditemukan.');
        }
        return errorJson(
          c,
          409,
          'LAST_ADMIN_REQUIRED',
          'Masjid harus memiliki minimal satu admin aktif.',
        );
      }

      return okJson(c, result.member, 200);
    },
  );

  routes.get('/:id/invites', requireUser, requireMasjidRole('members:admin'), async (c) => {
    const invites = await listMasjidInvites(c.env.DB, c.get('masjidId'));
    return okJson(c, invites, 200);
  });

  routes.post('/:id/invites', requireUser, requireMasjidRole('members:admin'), async (c) => {
    const parsed = await readJsonObject(c);
    if (!parsed.ok) {
      return errorJson(c, 400, 'VALIDATION_ERROR', 'Format permintaan JSON tidak valid.');
    }

    const body = parsed.value;
    const fieldErrors: Record<string, string> = {};

    const rawRole = body['role'];
    let role: Role | null = null;
    if (typeof rawRole !== 'string' || !isRole(rawRole)) {
      fieldErrors['role'] = 'Peran undangan harus admin, treasurer, secretary, atau auditor.';
    } else {
      role = rawRole;
    }

    let expiresInDays = 7;
    if (body['expiresInDays'] !== undefined) {
      const rawDays = body['expiresInDays'];
      if (typeof rawDays !== 'number' || !Number.isInteger(rawDays) || rawDays < 1 || rawDays > 30) {
        fieldErrors['expiresInDays'] = 'Masa berlaku undangan harus antara 1 hingga 30 hari.';
      } else {
        expiresInDays = rawDays;
      }
    }

    if (Object.keys(fieldErrors).length > 0 || role === null) {
      return errorJson(c, 400, 'VALIDATION_ERROR', 'Data undangan tidak valid.', { fieldErrors });
    }

    const created = await createMasjidInvite(c.env.DB, {
      masjidId: c.get('masjidId'),
      actorUserId: c.get('user').id,
      role,
      expiresInDays,
    });

    return okJson(c, created.invite, 201);
  });

  routes.delete(
    '/:id/invites/:inviteId',
    requireUser,
    requireMasjidRole('members:admin'),
    async (c) => {
      const inviteId = c.req.param('inviteId');
      const result = await revokeMasjidInvite(
        c.env.DB,
        c.get('masjidId'),
        inviteId,
        c.get('user').id,
      );

      if (!result.ok) {
        if (result.reason === 'not_found') {
          return errorJson(c, 404, 'NOT_FOUND', 'Undangan tidak ditemukan.');
        }
        return errorJson(
          c,
          410,
          'INVITE_USED',
          'Undangan yang sudah digunakan tidak dapat dicabut.',
        );
      }

      return okJson(c, result.invite, 200);
    },
  );

  return routes;
}

export function createInviteRoutes(): Hono<WorkerAppEnv> {
  const routes = new Hono<WorkerAppEnv>();

  routes.get('/:token', async (c) => {
    const rawToken = c.req.param('token').trim();
    if (rawToken.length === 0) {
      return errorJson(c, 404, 'NOT_FOUND', 'Undangan tidak ditemukan.');
    }

    const result = await getInvitePreviewByToken(c.env.DB, rawToken);
    if (!result.ok) {
      return inviteFailureResponse(c, result.reason);
    }

    return okJson(c, result.preview, 200);
  });

  routes.post('/:token/accept', requireUser, async (c) => {
    const rawToken = (c.req.param('token') ?? '').trim();
    if (rawToken.length === 0) {
      return errorJson(c, 404, 'NOT_FOUND', 'Undangan tidak ditemukan.');
    }

    const result = await acceptInviteByToken(c.env.DB, rawToken, c.get('user').id);
    if (!result.ok) {
      if (result.reason === 'already_member') {
        return errorJson(
          c,
          409,
          'CONFLICT',
          'Anda sudah terdaftar sebagai pengurus aktif di masjid ini.',
        );
      }
      return inviteFailureResponse(c, result.reason);
    }

    return okJson(c, result.membership, 200);
  });

  return routes;
}
