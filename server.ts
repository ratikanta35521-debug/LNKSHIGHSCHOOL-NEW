import 'dotenv/config';
import express, { Request, Response, NextFunction } from 'express';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import multer from 'multer';
import * as webpush from 'web-push';
import { GoogleGenAI } from '@google/genai';
import { createServer as createViteServer } from 'vite';
import { db, dbAll, dbGet, dbRun, getVapidPublicKey, initializeDatabase, UPLOAD_DIR } from './server/db.ts';
import {
  cleanText,
  generateSessionToken,
  hashPassword,
  hashToken,
  isValidHttpUrl,
  sanitizeCsvCell,
  timingSafeStringEqual,
  verifyPassword,
  verifyTokenSignature,
} from './server/security.ts';

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '5mb' }));

const SESSION_COOKIE_NAME = 'lnks_session';
const DEFAULT_LOGO_URL = '/src/assets/images/school_crest_emblem_1795752364851.jpg';
const STAFF_VERIFICATION_PASSWORD = process.env.STAFF_VERIFICATION_PASSWORD || 'LNKS@1234HIGHSCHOOL';

// Types attached to authenticated requests
export interface AuthUser {
  role: 'super_owner' | 'admin' | 'student';
  id: number; // 1 for super_owner, slot_number (1..5) for admin, student.id for student
  name: string;
  loginId?: string;
  mobile?: string;
  slotNumber?: number;
  student?: {
    id: number;
    reg_code: string;
    full_name: string;
    gender: 'Boy' | 'Girl';
    class_level: 9 | 10;
    roll_number: string;
    mobile: string;
    address?: string;
    photo_base64?: string;
    created_at: string;
  };
}

function validatePhotoBase64(raw: unknown, maxLen = 550_000): string | null {
  if (raw === undefined || raw === null) return '';
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.length > maxLen) return null;
  if (/^\/src\/assets\/images\/[a-zA-Z0-9._-]+$/.test(trimmed)) return trimmed;
  if (/^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=\r\n]+$/i.test(trimmed)) {
    return trimmed;
  }
  return null;
}

function parseStrictClassLevel(rawLevel: unknown, rawClassName?: unknown): 9 | 10 | null {
  if (rawLevel !== undefined && rawLevel !== null && rawLevel !== '') {
    const n = Number(rawLevel);
    if (n === 9 || n === 10) return n;
  }
  const s = String(rawClassName ?? rawLevel ?? '').trim().toLowerCase();
  if (s === '9' || s === 'class 9' || s === 'class 9th' || s === 'ix') return 9;
  if (s === '10' || s === 'class 10' || s === 'class 10th' || s === 'x') return 10;
  return null;
}

interface AuthedRequest extends Request {
  user?: AuthUser;
  tokenHash?: string;
  rawSessionToken?: string;
}

const asyncHandler =
  (fn: (req: AuthedRequest, res: Response, next: NextFunction) => Promise<void>) =>
  (req: AuthedRequest, res: Response, next: NextFunction): void => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };

const VALID_SUBJECTS = new Set([
  'mathematics',
  'physical_science',
  'life_science',
  'english',
  'mil_odia',
  'sanskrit',
  'history_polity',
  'geography',
]);

// Multer in-memory storage — every uploaded file is persisted permanently in Turso (uploaded_files / app_settings)
const ALLOWED_MIME: Record<string, string> = {
  'application/pdf': '.pdf',
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

const ALLOWED_IMAGE_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }, // 10 MB
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_MIME[file.mimetype]) {
      cb(null, true);
    } else {
      cb(new Error('Only PDF, JPG, PNG, and WEBP files are allowed.'));
    }
  },
});

async function saveUploadedFile(file: Express.Multer.File): Promise<string> {
  const ext = ALLOWED_MIME[file.mimetype] || '';
  const filename = `${Date.now()}-${crypto.randomUUID()}${ext}`;
  const now = new Date().toISOString();
  await dbRun(
    `INSERT INTO uploaded_files (filename, mime_type, data_base64, created_at)
     VALUES (?, ?, ?, ?)`,
    [filename, file.mimetype, file.buffer.toString('base64'), now]
  );
  return `/api/uploads/${filename}`;
}

function parseCookies(req: Request): Record<string, string> {
  const raw = req.headers.cookie;
  const result: Record<string, string> = {};
  if (!raw) return result;
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      try {
        result[k] = decodeURIComponent(v);
      } catch {
        result[k] = v;
      }
    }
  }
  return result;
}

function isHttpsRequest(req: Request): boolean {
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return req.secure || proto === 'https';
}

function setSessionCookie(req: Request, res: Response, rawToken: string): void {
  const maxAgeSec = 30 * 24 * 60 * 60; // 30 days
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${maxAgeSec}`,
  ];
  if (isHttpsRequest(req)) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(req: Request, res: Response): void {
  const parts = [`${SESSION_COOKIE_NAME}=`, 'Path=/', 'HttpOnly', 'Max-Age=0'];
  if (isHttpsRequest(req)) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

async function createSession(role: 'super_owner' | 'admin' | 'student', subjectId: number): Promise<string> {
  const { rawToken, tokenHash } = generateSessionToken();
  const now = new Date();
  const expires = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000); // 30 days
  await dbRun(
    `INSERT INTO sessions (token_hash, role, subject_id, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?)`,
    [tokenHash, role, subjectId, expires.toISOString(), now.toISOString()]
  );
  return rawToken;
}

async function revokeSessionsFor(role: string, subjectId: number): Promise<void> {
  await dbRun('DELETE FROM sessions WHERE role = ? AND subject_id = ?', [role, subjectId]);
}

const requireAuth = asyncHandler(async (req: AuthedRequest, res: Response, next: NextFunction) => {
  const header = req.headers.authorization;
  let rawToken = '';
  let authenticatedViaCookie = false;

  if (header && header.startsWith('Bearer ')) {
    rawToken = header.slice(7).trim();
  } else {
    const cookies = parseCookies(req);
    if (cookies[SESSION_COOKIE_NAME]) {
      rawToken = cookies[SESSION_COOKIE_NAME];
      authenticatedViaCookie = true;
    }
  }

  if (!rawToken) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  // CSRF defense for cookie-authenticated state-changing requests
  if (authenticatedViaCookie && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase())) {
    const xrw = req.headers['x-requested-with'];
    const origin = req.headers.origin;
    const expectedHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').toLowerCase();
    let originMatches = false;
    if (origin && expectedHost) {
      try {
        originMatches = new URL(origin).host.toLowerCase() === expectedHost;
      } catch {
        originMatches = false;
      }
    }
    if (xrw !== 'XMLHttpRequest' && !originMatches) {
      res.status(403).json({ error: 'Cross-site request blocked' });
      return;
    }
  }

  if (!verifyTokenSignature(rawToken)) {
    res.status(401).json({ error: 'Invalid session token' });
    return;
  }
  const tokenHash = hashToken(rawToken);
  const session = await dbGet<{
    token_hash: string;
    role: 'super_owner' | 'admin' | 'student';
    subject_id: number;
    expires_at: string;
  }>('SELECT token_hash, role, subject_id, expires_at FROM sessions WHERE token_hash = ?', [tokenHash]);

  if (!session || new Date(session.expires_at).getTime() < Date.now()) {
    if (session) await dbRun('DELETE FROM sessions WHERE token_hash = ?', [tokenHash]);
    res.status(401).json({ error: 'Session expired. Please log in again.' });
    return;
  }
  req.rawSessionToken = rawToken;

  if (session.role === 'super_owner') {
    const owner = await dbGet<{ id: number; name: string; login_id: string; mobile: string }>(
      'SELECT id, name, login_id, mobile FROM owner WHERE id = 1'
    );
    if (!owner) {
      res.status(401).json({ error: 'Owner account not found' });
      return;
    }
    req.user = {
      role: 'super_owner',
      id: 1,
      name: owner.name,
      loginId: owner.login_id,
      mobile: owner.mobile,
    };
  } else if (session.role === 'admin') {
    const admin = await dbGet<{
      slot_number: number;
      name: string | null;
      login_id: string | null;
      is_active: number;
    }>('SELECT slot_number, name, login_id, is_active FROM admin_slots WHERE slot_number = ?', [session.subject_id]);
    if (!admin || !admin.is_active || !admin.name || !admin.login_id) {
      await dbRun('DELETE FROM sessions WHERE token_hash = ?', [tokenHash]);
      res.status(401).json({ error: 'Admin access has been deactivated' });
      return;
    }
    req.user = {
      role: 'admin',
      id: admin.slot_number,
      slotNumber: admin.slot_number,
      name: admin.name,
      loginId: admin.login_id,
    };
  } else {
    const student = await dbGet<{
      id: number;
      reg_code: string;
      full_name: string;
      gender: 'Boy' | 'Girl';
      class_level: 9 | 10;
      roll_number: string;
      mobile: string;
      address: string;
      photo_base64: string;
      is_active: number;
      created_at: string;
    }>(
      `SELECT id, reg_code, full_name, gender, class_level, roll_number, mobile, address, photo_base64, is_active, created_at
       FROM students WHERE id = ?`,
      [session.subject_id]
    );
    if (!student || !student.is_active) {
      await dbRun('DELETE FROM sessions WHERE token_hash = ?', [tokenHash]);
      res.status(401).json({ error: 'Student account is inactive or removed' });
      return;
    }
    req.user = {
      role: 'student',
      id: student.id,
      name: student.full_name,
      mobile: student.mobile,
      student: {
        id: student.id,
        reg_code: student.reg_code,
        full_name: student.full_name,
        gender: student.gender,
        class_level: student.class_level,
        roll_number: student.roll_number,
        mobile: student.mobile,
        address: student.address || '',
        photo_base64: student.photo_base64 || '',
        created_at: student.created_at,
      },
    };
  }

  req.tokenHash = tokenHash;
  next();
});

function requireStaff(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.user || (req.user.role !== 'super_owner' && req.user.role !== 'admin')) {
    res.status(403).json({ error: 'Teacher / Admin or Super Owner permission required' });
    return;
  }
  next();
}

function requireSuperOwner(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.user || req.user.role !== 'super_owner') {
    res.status(403).json({ error: 'Exclusive Super Owner permission required' });
    return;
  }
  next();
}

// ============================================================================
// AUTHENTICATION ROUTES
// ============================================================================

// Student Registration (Boys & Girls — Class 9 & Class 10 strictly, with required Student Photo)
app.post(
  '/api/auth/student/register',
  asyncHandler(async (req: Request, res: Response) => {
    const fullName = cleanText(req.body?.full_name, 100);
    const gender = req.body?.gender === 'Girl' ? 'Girl' : req.body?.gender === 'Boy' ? 'Boy' : null;
    const classLevel = parseStrictClassLevel(req.body?.class_level, req.body?.class_name);
    const rollNumber = cleanText(req.body?.roll_number ?? req.body?.roll_no, 30);
    const mobile = cleanText(req.body?.mobile ?? req.body?.phone, 20).replace(/\s+/g, '');
    const address = cleanText(req.body?.address, 250);
    const photoBase64 = validatePhotoBase64(req.body?.photo_base64, 420_000);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (fullName.length < 2) {
      res.status(400).json({ error: 'Please enter a valid full name.' });
      return;
    }
    if (!gender) {
      res.status(400).json({ error: 'Gender must be Boy or Girl.' });
      return;
    }
    if (classLevel !== 9 && classLevel !== 10) {
      res.status(400).json({ error: 'Registration is strictly for Class 9 and Class 10 only.' });
      return;
    }
    if (!rollNumber) {
      res.status(400).json({ error: 'Roll number is required.' });
      return;
    }
    if (!/^\d{10}$/.test(mobile)) {
      res.status(400).json({ error: 'Please enter a valid 10-digit mobile number.' });
      return;
    }
    if (photoBase64 === null || !photoBase64) {
      res.status(400).json({ error: 'Student photo is required. Please capture a live camera photo or upload from gallery.' });
      return;
    }
    if (password.length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters long.' });
      return;
    }

    const existing = await dbGet<{ id: number }>('SELECT id FROM students WHERE mobile = ?', [mobile]);
    if (existing) {
      res.status(409).json({ error: 'This mobile number is already registered. Please log in.' });
      return;
    }

    const rollConflict = await dbGet<{ id: number }>(
      'SELECT id FROM students WHERE class_level = ? AND LOWER(roll_number) = LOWER(?)',
      [classLevel, rollNumber]
    );
    if (rollConflict) {
      res.status(409).json({ error: `Roll Number ${rollNumber} in Class ${classLevel} is already registered. Please log in.` });
      return;
    }

    const now = new Date().toISOString();
    const suffix = crypto.randomInt(1000, 9999);
    const regCode = `LNKS-2026-C${classLevel}-${suffix}`;
    const passwordHash = hashPassword(password);

    const result = await dbRun(
      `INSERT INTO students (reg_code, full_name, gender, class_level, roll_number, mobile, address, photo_base64, password_hash, is_active, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
      [regCode, fullName, gender, classLevel, rollNumber, mobile, address, photoBase64, passwordHash, now]
    );

    const studentId = result.lastInsertRowid;
    const token = await createSession('student', studentId);
    setSessionCookie(req, res, token);

    res.status(201).json({
      token,
      user: {
        role: 'student',
        id: studentId,
        name: fullName,
        mobile,
        student: {
          id: studentId,
          reg_code: regCode,
          full_name: fullName,
          gender,
          class_level: classLevel,
          roll_number: rollNumber,
          mobile,
          address,
          photo_base64: photoBase64,
          created_at: now,
        },
      },
    });
  })
);

// Student Login (Supports Mobile + Password OR Registered Roll Number + Class 9/10 + Password)
app.post(
  '/api/auth/student/login',
  asyncHandler(async (req: Request, res: Response) => {
    const mobile = cleanText(req.body?.mobile ?? req.body?.phone, 20).replace(/\s+/g, '');
    const rollNumber = cleanText(req.body?.roll_number ?? req.body?.roll_no, 30);
    const classLevel = parseStrictClassLevel(req.body?.class_level, req.body?.class_name);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!password) {
      res.status(400).json({ error: 'Password is required.' });
      return;
    }

    type StudentLoginRow = {
      id: number;
      reg_code: string;
      full_name: string;
      gender: 'Boy' | 'Girl';
      class_level: 9 | 10;
      roll_number: string;
      mobile: string;
      address: string;
      photo_base64: string;
      password_hash: string;
      is_active: number;
      created_at: string;
    };

    let student: StudentLoginRow | undefined;

    if (rollNumber && (classLevel === 9 || classLevel === 10)) {
      student = await dbGet<StudentLoginRow>(
        `SELECT id, reg_code, full_name, gender, class_level, roll_number, mobile, address, photo_base64, password_hash, is_active, created_at
         FROM students WHERE class_level = ? AND LOWER(roll_number) = LOWER(?)`,
        [classLevel, rollNumber]
      );
    } else if (mobile) {
      student = await dbGet<StudentLoginRow>(
        `SELECT id, reg_code, full_name, gender, class_level, roll_number, mobile, address, photo_base64, password_hash, is_active, created_at
         FROM students WHERE mobile = ?`,
        [mobile]
      );
    } else {
      res.status(400).json({ error: 'Enter your Mobile Number or Class + Roll Number along with Password.' });
      return;
    }

    if (!student || !verifyPassword(password, student.password_hash)) {
      res.status(401).json({ error: 'Invalid credentials. Please check your details and password.' });
      return;
    }
    if (!student.is_active) {
      res.status(403).json({ error: 'Your student account has been suspended. Contact the School Office.' });
      return;
    }

    const token = await createSession('student', student.id);
    setSessionCookie(req, res, token);
    res.json({
      token,
      user: {
        role: 'student',
        id: student.id,
        name: student.full_name,
        mobile: student.mobile,
        student: {
          id: student.id,
          reg_code: student.reg_code,
          full_name: student.full_name,
          gender: student.gender,
          class_level: student.class_level,
          roll_number: student.roll_number,
          mobile: student.mobile,
          address: student.address || '',
          photo_base64: student.photo_base64 || '',
          created_at: student.created_at,
        },
      },
    });
  })
);

// Dedicated Owner / Admin Login (Login ID or Mobile + Password)
app.post(
  '/api/auth/staff/login',
  asyncHandler(async (req: Request, res: Response) => {
    const identifier = cleanText(req.body?.identifier, 100).toLowerCase();
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!identifier || !password) {
      res.status(400).json({ error: 'Login ID / Mobile and password are required.' });
      return;
    }

    // 1. Check Super Owner first (matches login_id OR mobile)
    const owner = await dbGet<{
      id: number;
      name: string;
      login_id: string;
      mobile: string;
      password_hash: string;
    }>('SELECT id, name, login_id, mobile, password_hash FROM owner WHERE id = 1');

    if (
      owner &&
      (owner.login_id.toLowerCase() === identifier || owner.mobile.toLowerCase() === identifier)
    ) {
      if (!verifyPassword(password, owner.password_hash)) {
        res.status(401).json({ error: 'Invalid credentials.' });
        return;
      }
      const token = await createSession('super_owner', 1);
      setSessionCookie(req, res, token);
      res.json({
        token,
        user: {
          role: 'super_owner',
          id: 1,
          name: owner.name,
          loginId: owner.login_id,
          mobile: owner.mobile,
        },
      });
      return;
    }

    // 2. Check the 5 Admin Slots
    const admin = await dbGet<{
      slot_number: number;
      name: string;
      login_id: string;
      password_hash: string;
      is_active: number;
    }>(
      `SELECT slot_number, name, login_id, password_hash, is_active
       FROM admin_slots WHERE LOWER(login_id) = ?`,
      [identifier]
    );

    if (admin && admin.password_hash && verifyPassword(password, admin.password_hash)) {
      if (!admin.is_active) {
        res.status(403).json({ error: 'This Admin slot is currently deactivated by the Super Owner.' });
        return;
      }
      const token = await createSession('admin', admin.slot_number);
      setSessionCookie(req, res, token);
      res.json({
        token,
        user: {
          role: 'admin',
          id: admin.slot_number,
          slotNumber: admin.slot_number,
          name: admin.name,
          loginId: admin.login_id,
        },
      });
      return;
    }

    res.status(401).json({ error: 'Invalid Owner / Admin ID or password.' });
  })
);

// Owner & Admin Registration using Mobile Number + Secret Master Password ("LNKS@1234HIGHSCHOOL")
app.post(
  '/api/auth/staff/register',
  asyncHandler(async (req: Request, res: Response) => {
    const role = req.body?.role === 'super_owner' ? 'super_owner' : req.body?.role === 'admin' ? 'admin' : null;
    const fullName = cleanText(req.body?.full_name, 100);
    const mobile = cleanText(req.body?.mobile, 20).replace(/\s+/g, '');
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const verificationPassword =
      typeof req.body?.verification_password === 'string' ? req.body.verification_password.trim() : '';

    if (!role) {
      res.status(400).json({ error: 'Please select Owner or Admin role.' });
      return;
    }
    if (fullName.length < 2) {
      res.status(400).json({ error: 'Please enter a valid full name.' });
      return;
    }
    if (!/^\d{10}$/.test(mobile)) {
      res.status(400).json({ error: 'Please enter a valid 10-digit mobile number.' });
      return;
    }
    if (password.length < 6) {
      res.status(400).json({ error: 'Personal password must be at least 6 characters.' });
      return;
    }
    if (!timingSafeStringEqual(verificationPassword, STAFF_VERIFICATION_PASSWORD)) {
      res.status(403).json({ error: 'Invalid school verification password. Registration denied.' });
      return;
    }

    const now = new Date().toISOString();
    const passwordHash = hashPassword(password);

    if (role === 'super_owner') {
      const adminConflict = await dbGet<{ slot_number: number }>(
        'SELECT slot_number FROM admin_slots WHERE LOWER(login_id) = ?',
        [mobile]
      );
      if (adminConflict) {
        res.status(409).json({ error: 'This mobile number is already assigned to an Admin slot.' });
        return;
      }

      await dbRun(
        `UPDATE owner
         SET name = ?, login_id = ?, mobile = ?, password_hash = ?, updated_at = ?
         WHERE id = 1`,
        [fullName, mobile, mobile, passwordHash, now]
      );

      await revokeSessionsFor('super_owner', 1);
      const token = await createSession('super_owner', 1);
      setSessionCookie(req, res, token);

      res.status(201).json({
        token,
        user: {
          role: 'super_owner',
          id: 1,
          name: fullName,
          loginId: mobile,
          mobile,
        },
      });
      return;
    }

    // Admin Registration: assign to first open slot (1..5)
    const ownerRow = await dbGet<{ login_id: string; mobile: string }>(
      'SELECT login_id, mobile FROM owner WHERE id = 1'
    );
    if (ownerRow && (ownerRow.login_id.toLowerCase() === mobile || ownerRow.mobile === mobile)) {
      res.status(409).json({ error: 'This mobile number is registered to the Super Owner.' });
      return;
    }

    const existingAdmin = await dbGet<{ slot_number: number }>(
      'SELECT slot_number FROM admin_slots WHERE LOWER(login_id) = ?',
      [mobile]
    );
    if (existingAdmin) {
      res.status(409).json({ error: 'This mobile number is already registered as an Admin. Please log in.' });
      return;
    }

    const freeSlot = await dbGet<{ slot_number: number }>(
      'SELECT slot_number FROM admin_slots WHERE login_id IS NULL ORDER BY slot_number ASC LIMIT 1'
    );
    if (!freeSlot) {
      res.status(409).json({ error: 'All 5 Admin slots are currently assigned. Contact the Super Owner.' });
      return;
    }

    await dbRun(
      `UPDATE admin_slots
       SET name = ?, login_id = ?, password_hash = ?, is_active = 1, assigned_at = ?, updated_at = ?
       WHERE slot_number = ?`,
      [fullName, mobile, passwordHash, now, now, freeSlot.slot_number]
    );

    const token = await createSession('admin', freeSlot.slot_number);
    setSessionCookie(req, res, token);

    res.status(201).json({
      token,
      user: {
        role: 'admin',
        id: freeSlot.slot_number,
        slotNumber: freeSlot.slot_number,
        name: fullName,
        loginId: mobile,
      },
    });
  })
);

app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res: Response) => {
  res.json({ user: req.user, token: req.rawSessionToken });
});

app.post(
  '/api/auth/logout',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    if (req.tokenHash) {
      await dbRun('DELETE FROM sessions WHERE token_hash = ?', [req.tokenHash]);
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  })
);

// ============================================================================
// SCHOOL PORTAL ICON & PUBLIC SETTINGS (Turso `settings` table — Owner/Admin Only)
// ============================================================================
const SAFE_BASE64_ICON_RE = /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/;
const MAX_ICON_BASE64_LEN = 600_000; // ~450KB raw image (256x256 compressed is typically 8-40KB)

function validateIconValue(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('data:')) {
    if (trimmed.length > MAX_ICON_BASE64_LEN) return null;
    if (!SAFE_BASE64_ICON_RE.test(trimmed)) return null;
    return trimmed;
  }
  if (trimmed.length <= 1000 && isValidHttpUrl(trimmed)) {
    return trimmed;
  }
  return null;
}

async function getSavedSchoolIcon(): Promise<string> {
  const row = await dbGet<{ value: string }>(
    "SELECT value FROM settings WHERE key = 'school_icon'"
  );
  return row?.value || DEFAULT_LOGO_URL;
}

async function saveSchoolIcon(iconValue: string): Promise<void> {
  await dbRun(
    `INSERT INTO settings (key, value) VALUES ('school_icon', ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    [iconValue]
  );
}

app.get(
  '/api/icon',
  asyncHandler(async (_req: Request, res: Response) => {
    const icon = await getSavedSchoolIcon();
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.json({ icon, logoUrl: icon });
  })
);

const handleSaveIcon = asyncHandler(async (req: AuthedRequest, res: Response) => {
  let iconValue: string | null = null;

  if (req.file) {
    if (!ALLOWED_IMAGE_MIME.has(req.file.mimetype)) {
      res.status(400).json({ error: 'Please upload a valid PNG, JPG, or WEBP image.' });
      return;
    }
    if (req.file.size > 2 * 1024 * 1024) {
      res.status(400).json({ error: 'School icon image must be 2 MB or smaller.' });
      return;
    }
    iconValue = `data:${req.file.mimetype};base64,${req.file.buffer.toString('base64')}`;
  } else {
    const rawCandidate = req.body?.icon ?? req.body?.logo_url ?? req.body?.image;
    iconValue = validateIconValue(rawCandidate);
    if (!iconValue) {
      res.status(400).json({
        error:
          'Please upload a valid PNG, JPG, or WEBP image (compressed Base64) or enter a valid http:// or https:// image URL.',
      });
      return;
    }
  }

  await saveSchoolIcon(iconValue);
  res.setHeader('Cache-Control', 'no-store');
  res.json({ ok: true, icon: iconValue, logoUrl: iconValue });
});

const handleResetIcon = asyncHandler(async (_req: AuthedRequest, res: Response) => {
  await dbRun("DELETE FROM settings WHERE key = 'school_icon'");
  await dbRun("DELETE FROM app_settings WHERE key = 'school_logo_url'");
  res.setHeader('Cache-Control', 'no-store');
  res.json({ ok: true, icon: DEFAULT_LOGO_URL, logoUrl: DEFAULT_LOGO_URL });
});

app.post('/api/icon', requireAuth, requireStaff, upload.single('logo'), handleSaveIcon);
app.delete('/api/icon', requireAuth, requireStaff, handleResetIcon);

app.get(
  '/api/settings/public',
  asyncHandler(async (_req: Request, res: Response) => {
    const icon = await getSavedSchoolIcon();
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.json({ icon, logoUrl: icon });
  })
);

app.post('/api/settings/logo', requireAuth, requireStaff, upload.single('logo'), handleSaveIcon);
app.delete('/api/settings/logo', requireAuth, requireStaff, handleResetIcon);

// Dynamic binary icon endpoint (serves saved Base64 icon from Turso as raw PNG/image bytes for PWA & mobile home screen)
const handleServeIconImage = asyncHandler(async (req: Request, res: Response) => {
  const row = await dbGet<{ value: string }>(
    "SELECT value FROM settings WHERE key = 'school_icon'"
  );
  const saved = row?.value?.trim() || '';

  if (saved && saved.startsWith('data:')) {
    const match = /^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(saved);
    if (match) {
      const mimeType = match[1] === 'image/jpg' ? 'image/jpeg' : match[1];
      const buf = Buffer.from(match[2], 'base64');
      res.setHeader('Content-Type', mimeType);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader(
        'Cache-Control',
        req.query.v ? 'public, max-age=31536000, immutable' : 'no-store, no-cache, must-revalidate'
      );
      res.send(buf);
      return;
    }
  }

  if (saved && isValidHttpUrl(saved)) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.redirect(302, saved);
    return;
  }

  // Fallback to default bundled PNG icon
  const requestedSize = req.query.size === '192' ? 'pwa-192x192.png' : 'pwa-512x512.png';
  const defaultFile = path.resolve(process.cwd(), 'public', requestedSize);
  const distFile = path.resolve(process.cwd(), 'dist', requestedSize);
  const targetFile = fs.existsSync(defaultFile) ? defaultFile : distFile;
  if (fs.existsSync(targetFile)) {
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.sendFile(targetFile);
    return;
  }
  res.status(404).end();
});

app.get('/api/icon.png', handleServeIconImage);
app.get('/api/icon/image', handleServeIconImage);
app.get('/api/icon/image.png', handleServeIconImage);

// Serve Service Worker (/sw.js) with no-cache so push & offline updates apply immediately
app.get('/sw.js', (_req: Request, res: Response) => {
  const pubSw = path.resolve(process.cwd(), 'public', 'sw.js');
  const distSw = path.resolve(process.cwd(), 'dist', 'sw.js');
  const target = fs.existsSync(pubSw) ? pubSw : distSw;
  if (!fs.existsSync(target)) {
    res.status(404).end();
    return;
  }
  res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.setHeader('Service-Worker-Allowed', '/');
  res.sendFile(target);
});

// Dynamic PWA Web App Manifest backed by Turso `settings` table
app.get(
  '/manifest.json',
  asyncHandler(async (_req: Request, res: Response) => {
    const row = await dbGet<{ value: string }>(
      "SELECT value FROM settings WHERE key = 'school_icon'"
    );
    const saved = row?.value?.trim() || '';

    let iconSrc = '/api/icon.png';
    let mimeType = 'image/png';

    if (saved && saved.startsWith('data:')) {
      const match = /^data:(image\/(?:png|jpeg|jpg|webp));base64,/.exec(saved);
      mimeType = match ? (match[1] === 'image/jpg' ? 'image/jpeg' : match[1]) : 'image/png';
      const versionHash = crypto.createHash('sha256').update(saved).digest('hex').slice(0, 12);
      iconSrc = `/api/icon.png?v=${versionHash}`;
    } else if (saved && isValidHttpUrl(saved)) {
      const versionHash = crypto.createHash('sha256').update(saved).digest('hex').slice(0, 12);
      iconSrc = `/api/icon.png?v=${versionHash}`;
    }

    const icons = [
      { src: iconSrc, sizes: '192x192', type: mimeType, purpose: 'any' },
      { src: iconSrc, sizes: '512x512', type: mimeType, purpose: 'any' },
      { src: iconSrc, sizes: '192x192', type: mimeType, purpose: 'maskable' },
      { src: iconSrc, sizes: '512x512', type: mimeType, purpose: 'maskable' },
    ];

    const manifest = {
      id: '/',
      name: 'L.N.K.S HIGH SCHOOL',
      short_name: 'LNKS School',
      description: 'Official Class 9 & Class 10 Student, Admin & Teacher Portal for L.N.K.S High School',
      start_url: '/',
      scope: '/',
      display: 'standalone',
      orientation: 'portrait-primary',
      theme_color: '#1e3a8a',
      background_color: '#ffffff',
      categories: ['education'],
      lang: 'en',
      icons,
    };

    res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.json(manifest);
  })
);

// ============================================================================
// WEB PUSH NOTIFICATIONS (Turso `push_subscriptions` + auto-generated VAPID)
// ============================================================================
function isValidPushEndpoint(endpoint: unknown): endpoint is string {
  if (typeof endpoint !== 'string' || endpoint.length < 12 || endpoint.length > 2000) return false;
  try {
    const parsed = new URL(endpoint);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function sendPushToAllSubscribers(payload: {
  title: string;
  body: string;
  url: string;
  tag?: string;
}): Promise<void> {
  try {
    const rows = await dbAll<{ endpoint: string; keys: string }>(
      'SELECT endpoint, keys FROM push_subscriptions'
    );
    if (rows.length === 0) return;

    const message = JSON.stringify({
      title: payload.title,
      body: payload.body,
      icon: '/api/icon.png',
      badge: '/api/icon.png',
      url: payload.url || '/',
      tag: payload.tag || 'lnks-portal-alert',
    });

    await Promise.allSettled(
      rows.map(async (row) => {
        try {
          const parsedKeys = JSON.parse(row.keys) as { p256dh: string; auth: string };
          if (!parsedKeys?.p256dh || !parsedKeys?.auth) return;
          await webpush.sendNotification(
            { endpoint: row.endpoint, keys: parsedKeys },
            message,
            { TTL: 86400 }
          );
        } catch (err: unknown) {
          const statusCode = (err as { statusCode?: number })?.statusCode;
          if (statusCode === 404 || statusCode === 410) {
            await dbRun('DELETE FROM push_subscriptions WHERE endpoint = ?', [row.endpoint]).catch(() => {});
          }
        }
      })
    );
  } catch {
    // Non-blocking: push dispatch errors never break portal uploads
  }
}

app.get('/api/push/vapid-public-key', (_req: Request, res: Response) => {
  const publicKey = getVapidPublicKey();
  if (!publicKey) {
    res.status(503).json({ error: 'Push notifications are initializing.' });
    return;
  }
  res.setHeader('Cache-Control', 'no-store');
  res.json({ publicKey });
});

app.post(
  '/api/push/subscribe',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const sub = req.body?.subscription || req.body;
    const endpoint = sub?.endpoint;
    const p256dh = typeof sub?.keys?.p256dh === 'string' ? sub.keys.p256dh.trim() : '';
    const auth = typeof sub?.keys?.auth === 'string' ? sub.keys.auth.trim() : '';

    if (!isValidPushEndpoint(endpoint) || !p256dh || !auth || p256dh.length > 300 || auth.length > 300) {
      res.status(400).json({ error: 'Invalid push subscription payload.' });
      return;
    }

    const keysJson = JSON.stringify({ p256dh, auth });
    const now = new Date().toISOString();
    await dbRun(
      `INSERT INTO push_subscriptions (endpoint, keys, user_role, user_id, created_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(endpoint) DO UPDATE SET keys = excluded.keys, user_role = excluded.user_role, user_id = excluded.user_id`,
      [endpoint, keysJson, req.user!.role, req.user!.id, now]
    );

    res.status(201).json({ ok: true });
  })
);

app.post(
  '/api/push/unsubscribe',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint.trim() : '';
    if (endpoint) {
      await dbRun('DELETE FROM push_subscriptions WHERE endpoint = ?', [endpoint]);
    }
    res.json({ ok: true });
  })
);

// ============================================================================
// ONLINE EXAM RESULT CHECKER & PRINTABLE MARKSHEET (Turso `results` table)
// ============================================================================
interface SubjectMarkInput {
  name: string;
  marks: number;
  max_marks: number;
  pass_marks?: number;
}

function normalizeClassName(raw: unknown): 'Class 9' | 'Class 10' | null {
  const s = String(raw || '').trim().toLowerCase();
  if (s === '9' || s === 'class 9' || s === 'ix' || s === 'class ix') return 'Class 9';
  if (s === '10' || s === 'class 10' || s === 'x' || s === 'class x') return 'Class 10';
  return null;
}

function calculateGradeFromPercentage(pct: number, failedAnySubject: boolean): { grade: string; status: 'PASS' | 'FAIL' } {
  if (failedAnySubject || pct < 33) return { grade: 'F', status: 'FAIL' };
  if (pct >= 90) return { grade: 'A1', status: 'PASS' };
  if (pct >= 80) return { grade: 'A2', status: 'PASS' };
  if (pct >= 70) return { grade: 'B1', status: 'PASS' };
  if (pct >= 60) return { grade: 'B2', status: 'PASS' };
  if (pct >= 50) return { grade: 'C', status: 'PASS' };
  return { grade: 'D', status: 'PASS' };
}

function computeResultSummary(rawSubjects: unknown): {
  subjects: SubjectMarkInput[];
  total_marks: number;
  max_marks: number;
  percentage: string;
  grade: string;
  status: 'PASS' | 'FAIL';
} | null {
  if (!Array.isArray(rawSubjects) || rawSubjects.length === 0) return null;

  const subjects: SubjectMarkInput[] = [];
  let totalMarks = 0;
  let maxMarks = 0;
  let failedAny = false;

  for (const item of rawSubjects) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const name = cleanText(obj.name, 80);
    const marks = Math.round(Number(obj.marks));
    const max = Math.round(Number(obj.max_marks ?? 100));
    const pass =
      obj.pass_marks !== undefined && obj.pass_marks !== ''
        ? Math.round(Number(obj.pass_marks))
        : Math.ceil(max * 0.33);

    if (!name || !Number.isFinite(marks) || !Number.isFinite(max) || max <= 0 || marks < 0 || marks > max) {
      return null;
    }
    subjects.push({ name, marks, max_marks: max, pass_marks: pass });
    totalMarks += marks;
    maxMarks += max;
    if (marks < pass) failedAny = true;
  }

  if (subjects.length === 0 || maxMarks <= 0) return null;
  const pctNum = (totalMarks / maxMarks) * 100;
  const percentage = `${pctNum.toFixed(2)}%`;
  const { grade, status } = calculateGradeFromPercentage(pctNum, failedAny);

  return { subjects, total_marks: totalMarks, max_marks: maxMarks, percentage, grade, status };
}

function formatResultRow(row: Record<string, unknown>) {
  let subjects: SubjectMarkInput[] = [];
  try {
    subjects = JSON.parse(String(row.subjects_json || '[]')) as SubjectMarkInput[];
  } catch {
    subjects = [];
  }
  return {
    id: Number(row.id),
    roll_no: String(row.roll_no),
    student_name: String(row.student_name),
    class_name: String(row.class_name),
    exam_name: String(row.exam_name),
    subjects,
    total_marks: Number(row.total_marks),
    max_marks: Number(row.max_marks),
    percentage: String(row.percentage),
    grade: String(row.grade),
    status: String(row.status),
    created_at: String(row.created_at),
  };
}

function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

// Distinct available exam names for Student Result Checker dropdown
app.get(
  '/api/results/exams',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const className = req.query.class_name ? normalizeClassName(req.query.class_name) : null;
    const rows = className
      ? await dbAll<{ exam_name: string }>(
          'SELECT DISTINCT exam_name FROM results WHERE class_name = ? ORDER BY exam_name ASC',
          [className]
        )
      : await dbAll<{ exam_name: string }>(
          'SELECT DISTINCT exam_name FROM results ORDER BY exam_name ASC'
        );
    res.json({ exams: rows.map((r) => r.exam_name) });
  })
);

// Student Result Checker (by Class + Exam Name + Roll Number)
app.get(
  '/api/results/check',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const className = normalizeClassName(req.query.class_name);
    const examName = cleanText(req.query.exam_name, 120);
    const rollNo = cleanText(req.query.roll_no, 40);

    if (!className || !examName || !rollNo) {
      res.status(400).json({ error: 'Please select Class, Exam Name, and enter Roll Number.' });
      return;
    }

    const row = await dbGet<Record<string, unknown>>(
      `SELECT * FROM results
       WHERE class_name = ? AND LOWER(exam_name) = LOWER(?) AND LOWER(roll_no) = LOWER(?)
       ORDER BY id DESC LIMIT 1`,
      [className, examName, rollNo]
    );

    if (!row) {
      res.status(404).json({
        error: `No marksheet found for ${className}, Roll No. "${rollNo}" in "${examName}".`,
      });
      return;
    }

    res.json({ result: formatResultRow(row) });
  })
);

// List all results (Owner & Admin Only)
app.get(
  '/api/results',
  requireAuth,
  requireStaff,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const className = req.query.class_name ? normalizeClassName(req.query.class_name) : null;
    const examName = cleanText(req.query.exam_name, 120);
    const search = cleanText(req.query.search, 100).toLowerCase();

    let query = 'SELECT * FROM results WHERE 1=1';
    const params: Array<string | number> = [];

    if (className) {
      query += ' AND class_name = ?';
      params.push(className);
    }
    if (examName) {
      query += ' AND exam_name = ?';
      params.push(examName);
    }
    if (search) {
      query += ' AND (LOWER(student_name) LIKE ? OR LOWER(roll_no) LIKE ? OR LOWER(exam_name) LIKE ?)';
      const p = `%${search}%`;
      params.push(p, p, p);
    }
    query += ' ORDER BY created_at DESC, id DESC';

    const rows = await dbAll<Record<string, unknown>>(query, params);
    res.json({ results: rows.map(formatResultRow) });
  })
);

// Add / Publish a Student Result (Owner & Admin Only)
app.post(
  '/api/results',
  requireAuth,
  requireStaff,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const className = normalizeClassName(req.body?.class_name);
    const examName = cleanText(req.body?.exam_name, 120);
    const rollNo = cleanText(req.body?.roll_no, 40);
    const studentName = cleanText(req.body?.student_name, 100);
    const computed = computeResultSummary(req.body?.subjects);

    if (!className) {
      res.status(400).json({ error: 'Class must be Class 9 or Class 10.' });
      return;
    }
    if (!examName || !rollNo || studentName.length < 2) {
      res.status(400).json({ error: 'Exam name, Roll Number, and Student Name are required.' });
      return;
    }
    if (!computed) {
      res.status(400).json({ error: 'Please provide valid subject marks (0 up to max marks).' });
      return;
    }

    const now = new Date().toISOString();
    const existing = await dbGet<{ id: number }>(
      `SELECT id FROM results WHERE class_name = ? AND LOWER(exam_name) = LOWER(?) AND LOWER(roll_no) = LOWER(?)`,
      [className, examName, rollNo]
    );

    let resultId: number;
    if (existing) {
      await dbRun(
        `UPDATE results
         SET student_name = ?, subjects_json = ?, total_marks = ?, max_marks = ?, percentage = ?, grade = ?, status = ?, created_at = ?
         WHERE id = ?`,
        [
          studentName,
          JSON.stringify(computed.subjects),
          computed.total_marks,
          computed.max_marks,
          computed.percentage,
          computed.grade,
          computed.status,
          now,
          existing.id,
        ]
      );
      resultId = existing.id;
    } else {
      const inserted = await dbRun(
        `INSERT INTO results (
          roll_no, student_name, class_name, exam_name, subjects_json,
          total_marks, max_marks, percentage, grade, status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          rollNo,
          studentName,
          className,
          examName,
          JSON.stringify(computed.subjects),
          computed.total_marks,
          computed.max_marks,
          computed.percentage,
          computed.grade,
          computed.status,
          now,
        ]
      );
      resultId = inserted.lastInsertRowid;
    }

    const row = await dbGet<Record<string, unknown>>('SELECT * FROM results WHERE id = ?', [resultId]);
    if (req.body?.notify_students) {
      void sendPushToAllSubscribers({
        title: `${className} Exam Result Published`,
        body: `${examName} results are now available. Check your digital marksheet.`,
        url: '/?tab=results',
        tag: `lnks-result-${className}`,
      });
    }
    res.status(201).json({ result: formatResultRow(row!) });
  })
);

// Update a Student Result (Owner & Admin Only)
app.put(
  '/api/results/:id',
  requireAuth,
  requireStaff,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const id = Number(req.params.id);
    const existing = await dbGet<Record<string, unknown>>('SELECT * FROM results WHERE id = ?', [id]);
    if (!existing) {
      res.status(404).json({ error: 'Result record not found.' });
      return;
    }

    const className = req.body?.class_name ? normalizeClassName(req.body.class_name) : (String(existing.class_name) as 'Class 9' | 'Class 10');
    const examName = cleanText(req.body?.exam_name, 120) || String(existing.exam_name);
    const rollNo = cleanText(req.body?.roll_no, 40) || String(existing.roll_no);
    const studentName = cleanText(req.body?.student_name, 100) || String(existing.student_name);
    const computed = computeResultSummary(req.body?.subjects);

    if (!className || !computed) {
      res.status(400).json({ error: 'Please provide valid Class (9 or 10) and subject marks.' });
      return;
    }

    await dbRun(
      `UPDATE results
       SET roll_no = ?, student_name = ?, class_name = ?, exam_name = ?,
           subjects_json = ?, total_marks = ?, max_marks = ?, percentage = ?, grade = ?, status = ?
       WHERE id = ?`,
      [
        rollNo,
        studentName,
        className,
        examName,
        JSON.stringify(computed.subjects),
        computed.total_marks,
        computed.max_marks,
        computed.percentage,
        computed.grade,
        computed.status,
        id,
      ]
    );

    const updated = await dbGet<Record<string, unknown>>('SELECT * FROM results WHERE id = ?', [id]);
    res.json({ result: formatResultRow(updated!) });
  })
);

// Delete a Student Result (Owner & Admin Only)
app.delete(
  '/api/results/:id',
  requireAuth,
  requireStaff,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const id = Number(req.params.id);
    const del = await dbRun('DELETE FROM results WHERE id = ?', [id]);
    if (del.changes === 0) {
      res.status(404).json({ error: 'Result record not found.' });
      return;
    }
    res.json({ ok: true });
  })
);

// Bulk Upload Results via CSV or JSON (Owner & Admin Only)
app.post(
  '/api/results/bulk',
  requireAuth,
  requireStaff,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const defaultClass = req.body?.class_name ? normalizeClassName(req.body.class_name) : null;
    const defaultExam = cleanText(req.body?.exam_name, 120);
    const records: Array<{
      roll_no: string;
      student_name: string;
      class_name: 'Class 9' | 'Class 10';
      exam_name: string;
      subjects: SubjectMarkInput[];
    }> = [];

    if (Array.isArray(req.body?.results)) {
      for (const item of req.body.results) {
        const cls = normalizeClassName(item?.class_name ?? defaultClass);
        const ex = cleanText(item?.exam_name || defaultExam, 120);
        const roll = cleanText(item?.roll_no, 40);
        const name = cleanText(item?.student_name, 100);
        if (cls && ex && roll && name && Array.isArray(item?.subjects)) {
          records.push({ roll_no: roll, student_name: name, class_name: cls, exam_name: ex, subjects: item.subjects });
        }
      }
    } else if (typeof req.body?.csv === 'string' && req.body.csv.trim()) {
      const lines = req.body.csv
        .split(/\r?\n/)
        .map((l: string) => l.trim())
        .filter((l: string) => l.length > 0);
      if (lines.length < 2) {
        res.status(400).json({ error: 'CSV must include a header row and at least one student row.' });
        return;
      }
      const headers = parseCsvLine(lines[0]);
      const lowerHeaders = headers.map((h) => h.toLowerCase().replace(/\s+/g, '_'));
      const rollIdx = lowerHeaders.findIndex((h) => h === 'roll_no' || h === 'roll_number' || h === 'roll');
      const nameIdx = lowerHeaders.findIndex((h) => h === 'student_name' || h === 'full_name' || h === 'name');
      const classIdx = lowerHeaders.findIndex((h) => h === 'class_name' || h === 'class');
      const examIdx = lowerHeaders.findIndex((h) => h === 'exam_name' || h === 'exam');

      if (rollIdx === -1 || nameIdx === -1) {
        res.status(400).json({ error: 'CSV header must include roll_no and student_name columns.' });
        return;
      }

      const reservedIndices = new Set([rollIdx, nameIdx, classIdx, examIdx].filter((idx) => idx >= 0));

      for (let i = 1; i < lines.length; i++) {
        const cols = parseCsvLine(lines[i]);
        const roll = cleanText(cols[rollIdx], 40);
        const name = cleanText(cols[nameIdx], 100);
        const cls = normalizeClassName(classIdx >= 0 ? cols[classIdx] : defaultClass);
        const ex = cleanText(examIdx >= 0 && cols[examIdx] ? cols[examIdx] : defaultExam, 120);
        if (!roll || !name || !cls || !ex) continue;

        const subjects: SubjectMarkInput[] = [];
        for (let c = 0; c < headers.length; c++) {
          if (reservedIndices.has(c)) continue;
          const cell = (cols[c] || '').trim();
          if (!cell) continue;
          let marks = 0;
          let maxMarks = 100;
          if (cell.includes('/')) {
            const [mPart, maxPart] = cell.split('/');
            marks = Number(mPart);
            maxMarks = Number(maxPart) || 100;
          } else {
            marks = Number(cell);
          }
          if (Number.isFinite(marks) && marks >= 0 && marks <= maxMarks) {
            subjects.push({ name: cleanText(headers[c], 80), marks, max_marks: maxMarks });
          }
        }
        if (subjects.length > 0) {
          records.push({ roll_no: roll, student_name: name, class_name: cls, exam_name: ex, subjects });
        }
      }
    } else {
      res.status(400).json({ error: 'Provide either a CSV string or a JSON results array.' });
      return;
    }

    if (records.length === 0) {
      res.status(400).json({ error: 'No valid student result rows found in upload.' });
      return;
    }

    const now = new Date().toISOString();
    let imported = 0;
    let skipped = 0;
    const tx = await db.transaction('write');
    try {
      for (const rec of records) {
        const computed = computeResultSummary(rec.subjects);
        if (!computed) {
          skipped++;
          continue;
        }
        const existingRes = await tx.execute({
          sql: 'SELECT id FROM results WHERE class_name = ? AND LOWER(exam_name) = LOWER(?) AND LOWER(roll_no) = LOWER(?)',
          args: [rec.class_name, rec.exam_name, rec.roll_no],
        });
        if (existingRes.rows.length > 0) {
          await tx.execute({
            sql: `UPDATE results
                  SET student_name = ?, subjects_json = ?, total_marks = ?, max_marks = ?, percentage = ?, grade = ?, status = ?, created_at = ?
                  WHERE id = ?`,
            args: [
              rec.student_name,
              JSON.stringify(computed.subjects),
              computed.total_marks,
              computed.max_marks,
              computed.percentage,
              computed.grade,
              computed.status,
              now,
              Number(existingRes.rows[0].id),
            ],
          });
        } else {
          await tx.execute({
            sql: `INSERT INTO results (
                    roll_no, student_name, class_name, exam_name, subjects_json,
                    total_marks, max_marks, percentage, grade, status, created_at
                  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            args: [
              rec.roll_no,
              rec.student_name,
              rec.class_name,
              rec.exam_name,
              JSON.stringify(computed.subjects),
              computed.total_marks,
              computed.max_marks,
              computed.percentage,
              computed.grade,
              computed.status,
              now,
            ],
          });
        }
        imported++;
      }
      await tx.commit();
    } catch (err: unknown) {
      await tx.rollback();
      const message = err instanceof Error ? err.message : 'Bulk upload failed';
      res.status(400).json({ error: message });
      return;
    }

    if (req.body?.notify_students && imported > 0) {
      void sendPushToAllSubscribers({
        title: 'Exam Results Published — L.N.K.S High School',
        body: `${imported} student marksheets have been published. Check your result now.`,
        url: '/?tab=results',
        tag: 'lnks-results-bulk',
      });
    }

    res.status(201).json({ ok: true, imported, skipped });
  })
);

// ============================================================================
// CONTACT US — EDITABLE HEADMASTER PROFILE, PHONE & EMAIL (Turso `settings`)
// ============================================================================
async function getContactSettingsMap(): Promise<{
  hm_name: string;
  hm_title: string;
  hm_photo: string;
  phone: string;
  email: string;
  address: string;
  hours: string;
}> {
  const rows = await dbAll<{ key: string; value: string }>(
    `SELECT key, value FROM settings WHERE key IN (
      'contact_hm_name', 'contact_hm_title', 'contact_hm_photo',
      'contact_phone', 'contact_email', 'contact_address', 'contact_hours'
    )`
  );
  const map: Record<string, string> = {};
  for (const r of rows) map[r.key] = r.value;
  return {
    hm_name: map.contact_hm_name || 'Headmaster, L.N.K.S High School',
    hm_title: map.contact_hm_title || 'Headmaster (HM)',
    hm_photo: map.contact_hm_photo || '',
    phone: map.contact_phone || '6784315008',
    email: map.contact_email || 'lnkshighschool2015@gmail.com',
    address: map.contact_address || 'L.N.K.S High School Campus, Odisha',
    hours: map.contact_hours || 'Monday – Saturday · 10:00 AM – 4:00 PM',
  };
}

app.get(
  '/api/contact',
  requireAuth,
  asyncHandler(async (_req: AuthedRequest, res: Response) => {
    const contact = await getContactSettingsMap();
    res.json({ contact });
  })
);

app.put(
  '/api/contact',
  requireAuth,
  requireStaff,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const current = await getContactSettingsMap();
    const hmName = cleanText(req.body?.hm_name, 120) || current.hm_name;
    const hmTitle = cleanText(req.body?.hm_title, 120) || current.hm_title;
    const phone = cleanText(req.body?.phone, 30);
    const email = cleanText(req.body?.email, 150);
    const address = cleanText(req.body?.address, 250) || current.address;
    const hours = cleanText(req.body?.hours, 120) || current.hours;

    if (!phone || !/^[0-9+\-\s()]{7,25}$/.test(phone)) {
      res.status(400).json({ error: 'Please enter a valid school contact phone number.' });
      return;
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Please enter a valid school email address.' });
      return;
    }

    let hmPhoto = current.hm_photo;
    if (req.body?.hm_photo !== undefined) {
      const validated = validatePhotoBase64(req.body.hm_photo, 450_000);
      if (validated === null) {
        res.status(400).json({ error: 'HM Photo must be a valid PNG, JPG, or WEBP image (max ~350KB).' });
        return;
      }
      hmPhoto = validated;
    }

    const pairs: Array<[string, string]> = [
      ['contact_hm_name', hmName],
      ['contact_hm_title', hmTitle],
      ['contact_hm_photo', hmPhoto],
      ['contact_phone', phone],
      ['contact_email', email],
      ['contact_address', address],
      ['contact_hours', hours],
    ];
    for (const [k, v] of pairs) {
      await dbRun(
        `INSERT INTO settings (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
        [k, v]
      );
    }

    const updated = await getContactSettingsMap();
    res.json({ contact: updated });
  })
);

// ============================================================================
// SCHOOL ADMINISTRATION & GOVERNING BODY (Turso `administration` table)
// ============================================================================
app.get(
  '/api/administration',
  requireAuth,
  asyncHandler(async (_req: AuthedRequest, res: Response) => {
    const members = await dbAll('SELECT * FROM administration ORDER BY display_order ASC, id ASC');
    res.json({ members });
  })
);

app.post(
  '/api/administration',
  requireAuth,
  requireStaff,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const name = cleanText(req.body?.name, 120);
    const designation = cleanText(req.body?.designation, 120);
    const qualification = cleanText(req.body?.qualification, 140);
    const phone = cleanText(req.body?.phone, 30);
    const displayOrder = Number.isFinite(Number(req.body?.display_order)) ? Number(req.body?.display_order) : 0;
    const photoBase64 = validatePhotoBase64(req.body?.photo_base64, 450_000);

    if (name.length < 2 || designation.length < 2) {
      res.status(400).json({ error: 'Member name and designation are required.' });
      return;
    }
    if (photoBase64 === null) {
      res.status(400).json({ error: 'Invalid photo format. Please upload JPG, PNG, or WEBP.' });
      return;
    }

    const result = await dbRun(
      `INSERT INTO administration (name, designation, qualification, phone, photo_base64, display_order)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [name, designation, qualification, phone, photoBase64, displayOrder]
    );
    const created = await dbGet('SELECT * FROM administration WHERE id = ?', [result.lastInsertRowid]);
    res.status(201).json({ member: created });
  })
);

app.put(
  '/api/administration/:id',
  requireAuth,
  requireStaff,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const id = Number(req.params.id);
    const existing = await dbGet<{
      id: number;
      name: string;
      designation: string;
      qualification: string;
      phone: string;
      photo_base64: string;
      display_order: number;
    }>('SELECT * FROM administration WHERE id = ?', [id]);
    if (!existing) {
      res.status(404).json({ error: 'Administration member not found.' });
      return;
    }

    const name = cleanText(req.body?.name, 120) || existing.name;
    const designation = cleanText(req.body?.designation, 120) || existing.designation;
    const qualification =
      req.body?.qualification !== undefined ? cleanText(req.body.qualification, 140) : existing.qualification;
    const phone = req.body?.phone !== undefined ? cleanText(req.body.phone, 30) : existing.phone;
    const displayOrder =
      req.body?.display_order !== undefined && Number.isFinite(Number(req.body.display_order))
        ? Number(req.body.display_order)
        : existing.display_order;

    let photoBase64 = existing.photo_base64;
    if (req.body?.photo_base64 !== undefined) {
      const validated = validatePhotoBase64(req.body.photo_base64, 450_000);
      if (validated === null) {
        res.status(400).json({ error: 'Invalid photo format.' });
        return;
      }
      photoBase64 = validated;
    }

    await dbRun(
      `UPDATE administration
       SET name = ?, designation = ?, qualification = ?, phone = ?, photo_base64 = ?, display_order = ?
       WHERE id = ?`,
      [name, designation, qualification, phone, photoBase64, displayOrder, id]
    );
    const updated = await dbGet('SELECT * FROM administration WHERE id = ?', [id]);
    res.json({ member: updated });
  })
);

app.delete(
  '/api/administration/:id',
  requireAuth,
  requireStaff,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const id = Number(req.params.id);
    const del = await dbRun('DELETE FROM administration WHERE id = ?', [id]);
    if (del.changes === 0) {
      res.status(404).json({ error: 'Administration member not found.' });
      return;
    }
    res.json({ ok: true });
  })
);

// ============================================================================
// SCHOOL ACHIEVEMENTS & AWARDS (Turso `achievements` table)
// ============================================================================
app.get(
  '/api/achievements',
  requireAuth,
  asyncHandler(async (_req: AuthedRequest, res: Response) => {
    const achievements = await dbAll('SELECT * FROM achievements ORDER BY year DESC, id DESC');
    res.json({ achievements });
  })
);

app.post(
  '/api/achievements',
  requireAuth,
  requireStaff,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const title = cleanText(req.body?.title, 180);
    const category = cleanText(req.body?.category, 80) || 'School Award';
    const year = cleanText(req.body?.year, 20) || String(new Date().getFullYear());
    const description = cleanText(req.body?.description, 1500);
    const photoBase64 = validatePhotoBase64(req.body?.photo_base64, 650_000);

    if (title.length < 2 || description.length < 5) {
      res.status(400).json({ error: 'Achievement title and description are required.' });
      return;
    }
    if (photoBase64 === null) {
      res.status(400).json({ error: 'Invalid photo format or file too large.' });
      return;
    }

    const now = new Date().toISOString();
    const result = await dbRun(
      `INSERT INTO achievements (title, category, year, description, photo_base64, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [title, category, year, description, photoBase64, now]
    );
    const created = await dbGet('SELECT * FROM achievements WHERE id = ?', [result.lastInsertRowid]);
    res.status(201).json({ achievement: created });
  })
);

app.put(
  '/api/achievements/:id',
  requireAuth,
  requireStaff,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const id = Number(req.params.id);
    const existing = await dbGet<{
      id: number;
      title: string;
      category: string;
      year: string;
      description: string;
      photo_base64: string;
    }>('SELECT * FROM achievements WHERE id = ?', [id]);
    if (!existing) {
      res.status(404).json({ error: 'Achievement not found.' });
      return;
    }

    const title = cleanText(req.body?.title, 180) || existing.title;
    const category = cleanText(req.body?.category, 80) || existing.category;
    const year = cleanText(req.body?.year, 20) || existing.year;
    const description = cleanText(req.body?.description, 1500) || existing.description;

    let photoBase64 = existing.photo_base64;
    if (req.body?.photo_base64 !== undefined) {
      const validated = validatePhotoBase64(req.body.photo_base64, 650_000);
      if (validated === null) {
        res.status(400).json({ error: 'Invalid photo format or file too large.' });
        return;
      }
      photoBase64 = validated;
    }

    await dbRun(
      `UPDATE achievements
       SET title = ?, category = ?, year = ?, description = ?, photo_base64 = ?
       WHERE id = ?`,
      [title, category, year, description, photoBase64, id]
    );
    const updated = await dbGet('SELECT * FROM achievements WHERE id = ?', [id]);
    res.json({ achievement: updated });
  })
);

app.delete(
  '/api/achievements/:id',
  requireAuth,
  requireStaff,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const id = Number(req.params.id);
    const del = await dbRun('DELETE FROM achievements WHERE id = ?', [id]);
    if (del.changes === 0) {
      res.status(404).json({ error: 'Achievement not found.' });
      return;
    }
    res.json({ ok: true });
  })
);

// ============================================================================
// STUDENT HELPDESK & AI STUDY ASSISTANT (Gemini API + Turso `student_messages`)
// ============================================================================
async function getAiAssistantConfig(): Promise<{ enabled: boolean; custom_instructions: string }> {
  const rows = await dbAll<{ key: string; value: string }>(
    `SELECT key, value FROM settings WHERE key IN ('ai_assistant_enabled', 'ai_custom_instructions')`
  );
  const map: Record<string, string> = {};
  for (const r of rows) map[r.key] = r.value;
  return {
    enabled: map.ai_assistant_enabled !== 'false',
    custom_instructions:
      map.ai_custom_instructions ||
      'You are the official AI Study Assistant for L.N.K.S High School (Class 9 & Class 10, BSE Odisha Board). Give clear, accurate, step-by-step explanations for Class 9 and Class 10 subjects in English or Odia.',
  };
}

app.get(
  '/api/ai-assistant/config',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const cfg = await getAiAssistantConfig();
    const isStaff = req.user!.role === 'super_owner' || req.user!.role === 'admin';
    res.json({
      enabled: cfg.enabled,
      ...(isStaff ? { custom_instructions: cfg.custom_instructions } : {}),
    });
  })
);

app.put(
  '/api/ai-assistant/config',
  requireAuth,
  requireStaff,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const current = await getAiAssistantConfig();
    const enabled = req.body?.enabled !== undefined ? Boolean(req.body.enabled) : current.enabled;
    const customInstructions =
      req.body?.custom_instructions !== undefined
        ? cleanText(req.body.custom_instructions, 2000) || current.custom_instructions
        : current.custom_instructions;

    await dbRun(
      `INSERT INTO settings (key, value) VALUES ('ai_assistant_enabled', ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      [enabled ? 'true' : 'false']
    );
    await dbRun(
      `INSERT INTO settings (key, value) VALUES ('ai_custom_instructions', ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      [customInstructions]
    );

    res.json({ enabled, custom_instructions: customInstructions });
  })
);

app.get(
  '/api/ai-assistant/messages',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const isStaff = req.user!.role === 'super_owner' || req.user!.role === 'admin';
    if (!isStaff) {
      const rows = await dbAll(
        'SELECT * FROM student_messages WHERE student_id = ? ORDER BY id DESC LIMIT 60',
        [req.user!.id]
      );
      res.json({ messages: rows });
      return;
    }

    const classFilter = cleanText(req.query.class_name, 30);
    const search = cleanText(req.query.search, 100).toLowerCase();

    let query = 'SELECT * FROM student_messages WHERE 1=1';
    const params: Array<string | number> = [];
    if (classFilter && classFilter !== 'all') {
      query += ' AND class_name = ?';
      params.push(classFilter);
    }
    if (search) {
      query += ' AND (LOWER(student_name) LIKE ? OR LOWER(question) LIKE ? OR LOWER(ai_reply) LIKE ?)';
      const p = `%${search}%`;
      params.push(p, p, p);
    }
    query += ' ORDER BY id DESC LIMIT 200';
    const rows = await dbAll(query, params);
    res.json({ messages: rows });
  })
);

app.post(
  '/api/ai-assistant/ask',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const question = cleanText(req.body?.question, 1500);
    const subjectHint = cleanText(req.body?.subject, 80);
    const languagePref = req.body?.lang === 'or' ? 'Odia (or bilingual Odia + English for key terms)' : 'English';

    if (question.length < 2) {
      res.status(400).json({ error: 'Please type a study question or school query.' });
      return;
    }

    const cfg = await getAiAssistantConfig();
    if (!cfg.enabled) {
      res.status(503).json({
        error: 'The AI Study Assistant is currently paused by the School Administration. Please ask your teachers in the Message Board.',
      });
      return;
    }

    const apiKey = (process.env.GEMINI_API_KEY || '').trim();
    if (!apiKey) {
      res.status(503).json({
        error: 'AI Study Assistant requires GEMINI_API_KEY to be configured on the server.',
      });
      return;
    }

    const studentClass =
      req.user!.role === 'student' && req.user!.student
        ? `Class ${req.user!.student.class_level}`
        : cleanText(req.body?.class_name, 30) || 'Class 10';
    const studentName = req.user!.name;

    const contactInfo = await getContactSettingsMap();
    const systemInstruction = [
      cfg.custom_instructions,
      `School Context: L.N.K.S High School (Class 9 & Class 10, BSE Odisha). Official Office Phone: ${contactInfo.phone}, Email: ${contactInfo.email}, Office Hours: ${contactInfo.hours}.`,
      `Student Profile: ${studentName} (${studentClass}). Preferred response language: ${languagePref}.`,
      'Format answers clearly with numbered steps or short bullet points. Keep the tone polite, academic, and easy to read on a mobile phone.',
    ].join('\n\n');

    const promptText = subjectHint ? `[Subject: ${subjectHint}] ${question}` : question;

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

    let aiReply = '';
    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: promptText,
        config: {
          systemInstruction,
        },
      });
      aiReply = (response.text || '').trim();
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : 'AI service temporarily unavailable';
      res.status(502).json({ error: `AI Study Assistant could not respond right now: ${errMsg}` });
      return;
    }

    if (!aiReply) {
      res.status(502).json({ error: 'The AI Study Assistant returned an empty answer. Please try rephrasing your question.' });
      return;
    }

    const now = new Date().toISOString();
    const inserted = await dbRun(
      `INSERT INTO student_messages (student_id, student_name, class_name, question, ai_reply, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [req.user!.role === 'student' ? req.user!.id : null, studentName, studentClass, question, aiReply, now]
    );
    const saved = await dbGet('SELECT * FROM student_messages WHERE id = ?', [inserted.lastInsertRowid]);
    res.status(201).json({ message: saved });
  })
);

app.delete(
  '/api/ai-assistant/messages/:id',
  requireAuth,
  requireStaff,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const id = Number(req.params.id);
    const del = await dbRun('DELETE FROM student_messages WHERE id = ?', [id]);
    if (del.changes === 0) {
      res.status(404).json({ error: 'Message not found.' });
      return;
    }
    res.json({ ok: true });
  })
);

// ============================================================================
// TEACHERS DIRECTORY & PERMANENTLY EDITABLE CONTACTS (Owner / Admin Editable)
// ============================================================================
app.get(
  '/api/teachers',
  requireAuth,
  asyncHandler(async (_req: AuthedRequest, res: Response) => {
    const teachers = await dbAll('SELECT * FROM teachers ORDER BY id ASC');
    res.json({ teachers });
  })
);

app.post(
  '/api/teachers',
  requireAuth,
  requireStaff,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const name = cleanText(req.body?.name, 100);
    const designation = cleanText(req.body?.designation, 100) || 'Assistant Teacher';
    const subject = cleanText(req.body?.subject, 120);
    const classAssigned = cleanText(req.body?.class_assigned, 50) || 'Class 9 & 10';
    const phone = cleanText(req.body?.phone, 25);

    if (name.length < 2 || !subject || !phone) {
      res.status(400).json({ error: 'Teacher name, subject, and contact number are required.' });
      return;
    }

    const now = new Date().toISOString();
    const result = await dbRun(
      `INSERT INTO teachers (name, designation, subject, class_assigned, phone, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [name, designation, subject, classAssigned, phone, now]
    );

    const created = await dbGet('SELECT * FROM teachers WHERE id = ?', [result.lastInsertRowid]);
    res.status(201).json({ teacher: created });
  })
);

app.put(
  '/api/teachers/:id',
  requireAuth,
  requireStaff,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const id = Number(req.params.id);
    const existing = await dbGet<{
      id: number;
      name: string;
      designation: string;
      subject: string;
      class_assigned: string;
      phone: string;
    }>('SELECT * FROM teachers WHERE id = ?', [id]);

    if (!existing) {
      res.status(404).json({ error: 'Teacher record not found.' });
      return;
    }

    const name = cleanText(req.body?.name, 100) || existing.name;
    const designation = cleanText(req.body?.designation, 100) || existing.designation;
    const subject = cleanText(req.body?.subject, 120) || existing.subject;
    const classAssigned = cleanText(req.body?.class_assigned, 50) || existing.class_assigned;
    const phone = cleanText(req.body?.phone, 25);

    if (!phone || phone.length < 7) {
      res.status(400).json({ error: 'Please enter a valid contact number.' });
      return;
    }

    const now = new Date().toISOString();
    await dbRun(
      `UPDATE teachers
       SET name = ?, designation = ?, subject = ?, class_assigned = ?, phone = ?, updated_at = ?
       WHERE id = ?`,
      [name, designation, subject, classAssigned, phone, now, id]
    );

    const updated = await dbGet('SELECT * FROM teachers WHERE id = ?', [id]);
    res.json({ teacher: updated });
  })
);

app.delete(
  '/api/teachers/:id',
  requireAuth,
  requireStaff,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const id = Number(req.params.id);
    const del = await dbRun('DELETE FROM teachers WHERE id = ?', [id]);
    if (del.changes === 0) {
      res.status(404).json({ error: 'Teacher not found.' });
      return;
    }
    res.json({ ok: true });
  })
);

// ============================================================================
// PERMANENT FILE SERVING (Turso uploaded_files + local fallback)
// ============================================================================
app.get(
  '/api/uploads/:filename',
  asyncHandler(async (req: Request, res: Response) => {
    const filename = path.basename(String(req.params.filename || ''));
    if (!filename || filename.includes('..') || !/^[a-zA-Z0-9._-]+$/.test(filename)) {
      res.status(400).json({ error: 'Invalid file name' });
      return;
    }

    // 1. Serve from permanent Turso uploaded_files table
    const stored = await dbGet<{ mime_type: string; data_base64: string }>(
      'SELECT mime_type, data_base64 FROM uploaded_files WHERE filename = ?',
      [filename]
    );
    if (stored) {
      const buf = Buffer.from(stored.data_base64, 'base64');
      res.setHeader('Content-Type', stored.mime_type);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      if (req.query.download === '1') {
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      } else {
        res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
      }
      res.send(buf);
      return;
    }

    // 2. Fallback to local uploads directory (for legacy files)
    const resolved = path.resolve(UPLOAD_DIR, filename);
    if (!resolved.startsWith(UPLOAD_DIR + path.sep)) {
      res.status(403).json({ error: 'Access denied' });
      return;
    }
    if (!fs.existsSync(resolved)) {
      res.status(404).json({ error: 'File not found' });
      return;
    }

    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (req.query.download === '1') {
      res.download(resolved, filename);
    } else {
      res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
      res.sendFile(resolved);
    }
  })
);

// ============================================================================
// DASHBOARD SUMMARY STATS
// ============================================================================
app.get(
  '/api/dashboard/summary',
  requireAuth,
  asyncHandler(async (_req: AuthedRequest, res: Response) => {
    const [
      studentsTotal,
      boysCount,
      girlsCount,
      class9Count,
      class10Count,
      materialsCount,
      noticesCount,
      galleryCount,
      messagesCount,
      quizzesCount,
      activeAdminsCount,
    ] = await Promise.all([
      dbGet<{ c: number }>('SELECT COUNT(*) as c FROM students'),
      dbGet<{ c: number }>("SELECT COUNT(*) as c FROM students WHERE gender = 'Boy'"),
      dbGet<{ c: number }>("SELECT COUNT(*) as c FROM students WHERE gender = 'Girl'"),
      dbGet<{ c: number }>('SELECT COUNT(*) as c FROM students WHERE class_level = 9'),
      dbGet<{ c: number }>('SELECT COUNT(*) as c FROM students WHERE class_level = 10'),
      dbGet<{ c: number }>('SELECT COUNT(*) as c FROM materials'),
      dbGet<{ c: number }>('SELECT COUNT(*) as c FROM notices'),
      dbGet<{ c: number }>('SELECT COUNT(*) as c FROM gallery'),
      dbGet<{ c: number }>('SELECT COUNT(*) as c FROM messages'),
      dbGet<{ c: number }>('SELECT COUNT(*) as c FROM quiz_questions'),
      dbGet<{ c: number }>('SELECT COUNT(*) as c FROM admin_slots WHERE is_active = 1 AND login_id IS NOT NULL'),
    ]);

    res.json({
      studentsTotal: studentsTotal?.c ?? 0,
      boysCount: boysCount?.c ?? 0,
      girlsCount: girlsCount?.c ?? 0,
      class9Count: class9Count?.c ?? 0,
      class10Count: class10Count?.c ?? 0,
      materialsCount: materialsCount?.c ?? 0,
      noticesCount: noticesCount?.c ?? 0,
      galleryCount: galleryCount?.c ?? 0,
      messagesCount: messagesCount?.c ?? 0,
      quizzesCount: quizzesCount?.c ?? 0,
      activeAdminsCount: activeAdminsCount?.c ?? 0,
    });
  })
);

// ============================================================================
// STUDY MATERIALS (Class 9 & Class 10 Academic Portal)
// ============================================================================
app.get(
  '/api/materials',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const classFilter = req.query.class_level ? Number(req.query.class_level) : null;
    const subjectFilter = typeof req.query.subject_id === 'string' ? req.query.subject_id : null;

    let query = 'SELECT * FROM materials WHERE 1=1';
    const params: Array<string | number> = [];

    if (classFilter === 9 || classFilter === 10) {
      query += ' AND class_level = ?';
      params.push(classFilter);
    }
    if (subjectFilter && VALID_SUBJECTS.has(subjectFilter)) {
      query += ' AND subject_id = ?';
      params.push(subjectFilter);
    }
    query += ' ORDER BY created_at DESC, id DESC';

    const rows = await dbAll(query, params);
    res.json({ materials: rows });
  })
);

app.post(
  '/api/materials',
  requireAuth,
  requireStaff,
  upload.single('file'),
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const title = cleanText(req.body?.title, 200);
    const titleOr = cleanText(req.body?.title_or, 200) || null;
    const description = cleanText(req.body?.description, 1000) || null;
    const classLevel = Number(req.body?.class_level);
    const subjectId = cleanText(req.body?.subject_id, 50);
    const resourceType = req.body?.resource_type;
    const externalUrl = cleanText(req.body?.external_url, 500) || null;

    if (!title) {
      res.status(400).json({ error: 'Material title is required.' });
      return;
    }
    if (classLevel !== 9 && classLevel !== 10) {
      res.status(400).json({ error: 'Only Class 9 and Class 10 are supported.' });
      return;
    }
    if (!VALID_SUBJECTS.has(subjectId)) {
      res.status(400).json({ error: 'Invalid subject selected.' });
      return;
    }
    if (!['pdf', 'photo', 'link'].includes(resourceType)) {
      res.status(400).json({ error: 'Resource type must be pdf, photo, or link.' });
      return;
    }

    let fileUrl: string | null = null;
    let fileName: string | null = null;

    if (resourceType === 'link') {
      if (!externalUrl || !isValidHttpUrl(externalUrl)) {
        res.status(400).json({ error: 'Please provide a valid http:// or https:// document link.' });
        return;
      }
    } else {
      if (!req.file) {
        res.status(400).json({ error: `Please upload a ${resourceType === 'pdf' ? 'PDF' : 'Photo'} file.` });
        return;
      }
      if (resourceType === 'pdf' && req.file.mimetype !== 'application/pdf') {
        res.status(400).json({ error: 'Uploaded file must be a PDF document.' });
        return;
      }
      if (resourceType === 'photo' && !ALLOWED_IMAGE_MIME.has(req.file.mimetype)) {
        res.status(400).json({ error: 'Uploaded file must be an image (JPG, PNG, WEBP).' });
        return;
      }
      fileUrl = await saveUploadedFile(req.file);
      fileName = cleanText(req.file.originalname, 180);
    }

    const now = new Date().toISOString();
    const result = await dbRun(
      `INSERT INTO materials (
        title, title_or, description, class_level, subject_id, resource_type,
        file_url, file_name, external_url, uploaded_by_name, uploaded_by_role, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        title,
        titleOr,
        description,
        classLevel,
        subjectId,
        resourceType,
        fileUrl,
        fileName,
        resourceType === 'link' ? externalUrl : null,
        req.user!.name,
        req.user!.role,
        now,
      ]
    );

    const created = await dbGet('SELECT * FROM materials WHERE id = ?', [result.lastInsertRowid]);
    void sendPushToAllSubscribers({
      title: `New Class ${classLevel} ${resourceType === 'pdf' ? 'PDF Notes' : resourceType === 'photo' ? 'Study Photo' : 'Study Document'}`,
      body: title,
      url: '/?tab=academics',
      tag: `lnks-material-${result.lastInsertRowid}`,
    });
    res.status(201).json({ material: created });
  })
);

app.put(
  '/api/materials/:id',
  requireAuth,
  requireStaff,
  upload.single('file'),
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const id = Number(req.params.id);
    const existing = await dbGet<{
      id: number;
      title: string;
      title_or: string | null;
      description: string | null;
      class_level: number;
      subject_id: string;
      resource_type: string;
      file_url: string | null;
      file_name: string | null;
      external_url: string | null;
    }>('SELECT * FROM materials WHERE id = ?', [id]);

    if (!existing) {
      res.status(404).json({ error: 'Study material not found.' });
      return;
    }

    const title = cleanText(req.body?.title, 200) || existing.title;
    const titleOr = req.body?.title_or !== undefined ? cleanText(req.body.title_or, 200) || null : existing.title_or;
    const description =
      req.body?.description !== undefined ? cleanText(req.body.description, 1000) || null : existing.description;
    const classLevel = req.body?.class_level ? Number(req.body.class_level) : existing.class_level;
    const subjectId = req.body?.subject_id ? cleanText(req.body.subject_id, 50) : existing.subject_id;
    const resourceType = req.body?.resource_type || existing.resource_type;

    if (classLevel !== 9 && classLevel !== 10) {
      res.status(400).json({ error: 'Class must be 9 or 10.' });
      return;
    }
    if (!VALID_SUBJECTS.has(subjectId)) {
      res.status(400).json({ error: 'Invalid subject.' });
      return;
    }

    let fileUrl = existing.file_url;
    let fileName = existing.file_name;
    let externalUrl = existing.external_url;

    if (resourceType === 'link') {
      const newUrl = cleanText(req.body?.external_url, 500) || existing.external_url;
      if (!newUrl || !isValidHttpUrl(newUrl)) {
        res.status(400).json({ error: 'Valid http/https URL required.' });
        return;
      }
      externalUrl = newUrl;
      fileUrl = null;
      fileName = null;
    } else if (req.file) {
      fileUrl = await saveUploadedFile(req.file);
      fileName = cleanText(req.file.originalname, 180);
      externalUrl = null;
    }

    await dbRun(
      `UPDATE materials
       SET title = ?, title_or = ?, description = ?, class_level = ?, subject_id = ?,
           resource_type = ?, file_url = ?, file_name = ?, external_url = ?
       WHERE id = ?`,
      [title, titleOr, description, classLevel, subjectId, resourceType, fileUrl, fileName, externalUrl, id]
    );

    const updated = await dbGet('SELECT * FROM materials WHERE id = ?', [id]);
    res.json({ material: updated });
  })
);

app.delete(
  '/api/materials/:id',
  requireAuth,
  requireStaff,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const id = Number(req.params.id);
    const existing = await dbGet<{ id: number; file_url: string | null }>(
      'SELECT id, file_url FROM materials WHERE id = ?',
      [id]
    );
    if (!existing) {
      res.status(404).json({ error: 'Material not found.' });
      return;
    }
    await dbRun('DELETE FROM materials WHERE id = ?', [id]);
    res.json({ ok: true });
  })
);

// ============================================================================
// SCHOOL NOTICES & ANNOUNCEMENTS
// ============================================================================
app.get(
  '/api/notices',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const targetClass = typeof req.query.target_class === 'string' ? req.query.target_class : null;
    let rows;
    if (targetClass === '9' || targetClass === '10') {
      rows = await dbAll(
        "SELECT * FROM notices WHERE target_class = 'all' OR target_class = ? ORDER BY created_at DESC, id DESC",
        [targetClass]
      );
    } else {
      rows = await dbAll('SELECT * FROM notices ORDER BY created_at DESC, id DESC');
    }
    res.json({ notices: rows });
  })
);

app.post(
  '/api/notices',
  requireAuth,
  requireStaff,
  upload.single('attachment'),
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const title = cleanText(req.body?.title, 200);
    const titleOr = cleanText(req.body?.title_or, 200) || null;
    const content = cleanText(req.body?.content, 3000);
    const contentOr = cleanText(req.body?.content_or, 3000) || null;
    const priority = ['general', 'urgent', 'exam'].includes(req.body?.priority) ? req.body.priority : 'general';
    const targetClass = ['all', '9', '10'].includes(req.body?.target_class) ? req.body.target_class : 'all';

    if (!title || !content) {
      res.status(400).json({ error: 'Notice title and content are required.' });
      return;
    }

    let attachmentUrl: string | null = null;
    let attachmentType: 'none' | 'pdf' | 'photo' = 'none';
    let attachmentName: string | null = null;

    if (req.file) {
      attachmentUrl = await saveUploadedFile(req.file);
      attachmentType = req.file.mimetype === 'application/pdf' ? 'pdf' : 'photo';
      attachmentName = cleanText(req.file.originalname, 180);
    }

    const now = new Date().toISOString();
    const result = await dbRun(
      `INSERT INTO notices (
        title, title_or, content, content_or, priority, target_class,
        attachment_url, attachment_type, attachment_name, posted_by_name, posted_by_role, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        title,
        titleOr,
        content,
        contentOr,
        priority,
        targetClass,
        attachmentUrl,
        attachmentType,
        attachmentName,
        req.user!.name,
        req.user!.role,
        now,
      ]
    );

    const created = await dbGet('SELECT * FROM notices WHERE id = ?', [result.lastInsertRowid]);
    void sendPushToAllSubscribers({
      title: `New Notice: ${title}`,
      body: content.slice(0, 140),
      url: '/?tab=notices',
      tag: `lnks-notice-${result.lastInsertRowid}`,
    });
    res.status(201).json({ notice: created });
  })
);

app.put(
  '/api/notices/:id',
  requireAuth,
  requireStaff,
  upload.single('attachment'),
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const id = Number(req.params.id);
    const existing = await dbGet<{
      id: number;
      title: string;
      title_or: string | null;
      content: string;
      content_or: string | null;
      priority: string;
      target_class: string;
      attachment_url: string | null;
      attachment_type: string;
      attachment_name: string | null;
    }>('SELECT * FROM notices WHERE id = ?', [id]);

    if (!existing) {
      res.status(404).json({ error: 'Notice not found.' });
      return;
    }

    const title = cleanText(req.body?.title, 200) || existing.title;
    const titleOr = req.body?.title_or !== undefined ? cleanText(req.body.title_or, 200) || null : existing.title_or;
    const content = cleanText(req.body?.content, 3000) || existing.content;
    const contentOr =
      req.body?.content_or !== undefined ? cleanText(req.body.content_or, 3000) || null : existing.content_or;
    const priority = ['general', 'urgent', 'exam'].includes(req.body?.priority) ? req.body.priority : existing.priority;
    const targetClass = ['all', '9', '10'].includes(req.body?.target_class)
      ? req.body.target_class
      : existing.target_class;

    let attachmentUrl = existing.attachment_url;
    let attachmentType = existing.attachment_type;
    let attachmentName = existing.attachment_name;

    if (req.file) {
      attachmentUrl = await saveUploadedFile(req.file);
      attachmentType = req.file.mimetype === 'application/pdf' ? 'pdf' : 'photo';
      attachmentName = cleanText(req.file.originalname, 180);
    }

    await dbRun(
      `UPDATE notices
       SET title = ?, title_or = ?, content = ?, content_or = ?, priority = ?, target_class = ?,
           attachment_url = ?, attachment_type = ?, attachment_name = ?
       WHERE id = ?`,
      [title, titleOr, content, contentOr, priority, targetClass, attachmentUrl, attachmentType, attachmentName, id]
    );

    const updated = await dbGet('SELECT * FROM notices WHERE id = ?', [id]);
    res.json({ notice: updated });
  })
);

app.delete(
  '/api/notices/:id',
  requireAuth,
  requireStaff,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const id = Number(req.params.id);
    const resDel = await dbRun('DELETE FROM notices WHERE id = ?', [id]);
    if (resDel.changes === 0) {
      res.status(404).json({ error: 'Notice not found.' });
      return;
    }
    res.json({ ok: true });
  })
);

// ============================================================================
// SCHOOL PHOTO GALLERY & EVENTS
// ============================================================================
app.get(
  '/api/gallery',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const category = typeof req.query.category === 'string' ? req.query.category : null;
    let rows;
    if (category && ['tournament', 'event', 'notice', 'campus'].includes(category)) {
      rows = await dbAll('SELECT * FROM gallery WHERE category = ? ORDER BY created_at DESC, id DESC', [category]);
    } else {
      rows = await dbAll('SELECT * FROM gallery ORDER BY created_at DESC, id DESC');
    }
    res.json({ photos: rows });
  })
);

app.post(
  '/api/gallery',
  requireAuth,
  requireStaff,
  upload.single('photo'),
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const title = cleanText(req.body?.title, 200);
    const titleOr = cleanText(req.body?.title_or, 200) || null;
    const caption = cleanText(req.body?.caption, 500) || null;
    const category = ['tournament', 'event', 'notice', 'campus'].includes(req.body?.category)
      ? req.body.category
      : 'event';

    if (!title) {
      res.status(400).json({ error: 'Photo title is required.' });
      return;
    }
    if (!req.file || !ALLOWED_IMAGE_MIME.has(req.file.mimetype)) {
      res.status(400).json({ error: 'Please upload a valid image (JPG, PNG, or WEBP).' });
      return;
    }

    const imageUrl = await saveUploadedFile(req.file);
    const now = new Date().toISOString();
    const result = await dbRun(
      `INSERT INTO gallery (title, title_or, caption, category, image_url, uploaded_by_name, uploaded_by_role, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [title, titleOr, caption, category, imageUrl, req.user!.name, req.user!.role, now]
    );

    const created = await dbGet('SELECT * FROM gallery WHERE id = ?', [result.lastInsertRowid]);
    void sendPushToAllSubscribers({
      title: 'New Photo in School Gallery',
      body: title,
      url: '/?tab=gallery',
      tag: `lnks-gallery-${result.lastInsertRowid}`,
    });
    res.status(201).json({ photo: created });
  })
);

app.put(
  '/api/gallery/:id',
  requireAuth,
  requireStaff,
  upload.single('photo'),
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const id = Number(req.params.id);
    const existing = await dbGet<{
      id: number;
      title: string;
      title_or: string | null;
      caption: string | null;
      category: string;
      image_url: string;
    }>('SELECT * FROM gallery WHERE id = ?', [id]);
    if (!existing) {
      res.status(404).json({ error: 'Photo not found.' });
      return;
    }

    const title = cleanText(req.body?.title, 200) || existing.title;
    const titleOr = req.body?.title_or !== undefined ? cleanText(req.body.title_or, 200) || null : existing.title_or;
    const caption = req.body?.caption !== undefined ? cleanText(req.body.caption, 500) || null : existing.caption;
    const category = ['tournament', 'event', 'notice', 'campus'].includes(req.body?.category)
      ? req.body.category
      : existing.category;
    const imageUrl =
      req.file && ALLOWED_IMAGE_MIME.has(req.file.mimetype)
        ? await saveUploadedFile(req.file)
        : existing.image_url;

    await dbRun(
      'UPDATE gallery SET title = ?, title_or = ?, caption = ?, category = ?, image_url = ? WHERE id = ?',
      [title, titleOr, caption, category, imageUrl, id]
    );
    const updated = await dbGet('SELECT * FROM gallery WHERE id = ?', [id]);
    res.json({ photo: updated });
  })
);

app.delete(
  '/api/gallery/:id',
  requireAuth,
  requireStaff,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const id = Number(req.params.id);
    const del = await dbRun('DELETE FROM gallery WHERE id = ?', [id]);
    if (del.changes === 0) {
      res.status(404).json({ error: 'Photo not found.' });
      return;
    }
    res.json({ ok: true });
  })
);

// ============================================================================
// BOYS & GIRLS INTERACTIVE MESSAGE BOARD
// ============================================================================
app.get(
  '/api/messages',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const genderFilter = req.query.gender === 'Boy' || req.query.gender === 'Girl' ? req.query.gender : null;
    const classFilter = req.query.class_level ? Number(req.query.class_level) : null;
    const mineOnly = req.query.mine === '1';

    let query = 'SELECT * FROM messages WHERE 1=1';
    const params: Array<string | number> = [];

    if (req.user!.role === 'student' && mineOnly) {
      query += ' AND student_id = ?';
      params.push(req.user!.id);
    }
    if (genderFilter) {
      query += ' AND student_gender = ?';
      params.push(genderFilter);
    }
    if (classFilter === 9 || classFilter === 10) {
      query += ' AND student_class = ?';
      params.push(classFilter);
    }
    query += ' ORDER BY created_at DESC, id DESC';

    const messages = await dbAll<Record<string, unknown> & { id: number }>(query, params);
    const allReplies = await dbAll<Record<string, unknown> & { message_id: number }>(
      'SELECT * FROM message_replies ORDER BY created_at ASC, id ASC'
    );
    const repliesByMsg = new Map<number, Array<Record<string, unknown>>>();
    for (const r of allReplies) {
      const list = repliesByMsg.get(r.message_id) || [];
      list.push(r);
      repliesByMsg.set(r.message_id, list);
    }

    const enriched = messages.map((m) => ({
      ...m,
      replies: repliesByMsg.get(m.id) || [],
    }));

    res.json({ messages: enriched });
  })
);

app.post(
  '/api/messages',
  requireAuth,
  upload.single('attachment'),
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    if (!req.user || req.user.role !== 'student' || !req.user.student) {
      res.status(403).json({ error: 'Only registered students post new doubt threads; staff reply directly to messages.' });
      return;
    }

    const content = cleanText(req.body?.content, 2000);
    const subjectTag = cleanText(req.body?.subject_tag, 50) || null;

    if (!content) {
      res.status(400).json({ error: 'Please write your message or doubt before sending.' });
      return;
    }

    let attachmentUrl: string | null = null;
    let attachmentType: 'none' | 'pdf' | 'photo' = 'none';
    let attachmentName: string | null = null;

    if (req.file) {
      attachmentUrl = await saveUploadedFile(req.file);
      attachmentType = req.file.mimetype === 'application/pdf' ? 'pdf' : 'photo';
      attachmentName = cleanText(req.file.originalname, 180);
    }

    const s = req.user.student;
    const now = new Date().toISOString();
    const result = await dbRun(
      `INSERT INTO messages (
        student_id, student_name, student_gender, student_class, student_roll,
        subject_tag, content, attachment_url, attachment_type, attachment_name, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        s.id,
        s.full_name,
        s.gender,
        s.class_level,
        s.roll_number,
        subjectTag,
        content,
        attachmentUrl,
        attachmentType,
        attachmentName,
        now,
      ]
    );

    const created = await dbGet<Record<string, unknown>>('SELECT * FROM messages WHERE id = ?', [
      result.lastInsertRowid,
    ]);
    res.status(201).json({ message: { ...created, replies: [] } });
  })
);

app.post(
  '/api/messages/:id/replies',
  requireAuth,
  requireStaff,
  upload.single('attachment'),
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const messageId = Number(req.params.id);
    const parent = await dbGet<{ id: number }>('SELECT id FROM messages WHERE id = ?', [messageId]);
    if (!parent) {
      res.status(404).json({ error: 'Message thread not found.' });
      return;
    }

    const content = cleanText(req.body?.content, 2000);
    if (!content && !req.file) {
      res.status(400).json({ error: 'Please enter a reply or attach a PDF/Photo.' });
      return;
    }

    let attachmentUrl: string | null = null;
    let attachmentType: 'none' | 'pdf' | 'photo' = 'none';
    let attachmentName: string | null = null;

    if (req.file) {
      attachmentUrl = await saveUploadedFile(req.file);
      attachmentType = req.file.mimetype === 'application/pdf' ? 'pdf' : 'photo';
      attachmentName = cleanText(req.file.originalname, 180);
    }

    const now = new Date().toISOString();
    const result = await dbRun(
      `INSERT INTO message_replies (
        message_id, sender_name, sender_role, content, attachment_url, attachment_type, attachment_name, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        messageId,
        req.user!.name,
        req.user!.role,
        content || (attachmentType === 'pdf' ? 'Shared PDF attachment' : 'Shared Photo attachment'),
        attachmentUrl,
        attachmentType,
        attachmentName,
        now,
      ]
    );

    const created = await dbGet('SELECT * FROM message_replies WHERE id = ?', [result.lastInsertRowid]);
    res.status(201).json({ reply: created });
  })
);

app.delete(
  '/api/messages/:id',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const id = Number(req.params.id);
    const existing = await dbGet<{ id: number; student_id: number }>(
      'SELECT id, student_id FROM messages WHERE id = ?',
      [id]
    );
    if (!existing) {
      res.status(404).json({ error: 'Message not found.' });
      return;
    }
    const isStaff = req.user!.role === 'super_owner' || req.user!.role === 'admin';
    const isAuthor = req.user!.role === 'student' && existing.student_id === req.user!.id;
    if (!isStaff && !isAuthor) {
      res.status(403).json({ error: 'You cannot delete another student’s message.' });
      return;
    }
    await dbRun('DELETE FROM messages WHERE id = ?', [id]);
    res.json({ ok: true });
  })
);

app.delete(
  '/api/messages/replies/:replyId',
  requireAuth,
  requireStaff,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const replyId = Number(req.params.replyId);
    await dbRun('DELETE FROM message_replies WHERE id = ?', [replyId]);
    res.json({ ok: true });
  })
);

// ============================================================================
// ONLINE EXAM / MCQ PRACTICE QUIZ
// ============================================================================
app.get(
  '/api/quizzes',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const classFilter = req.query.class_level ? Number(req.query.class_level) : null;
    const subjectFilter = typeof req.query.subject_id === 'string' ? req.query.subject_id : null;

    let query = 'SELECT * FROM quiz_questions WHERE 1=1';
    const params: Array<string | number> = [];

    if (classFilter === 9 || classFilter === 10) {
      query += ' AND class_level = ?';
      params.push(classFilter);
    }
    if (subjectFilter && VALID_SUBJECTS.has(subjectFilter)) {
      query += ' AND subject_id = ?';
      params.push(subjectFilter);
    }
    query += ' ORDER BY id DESC';

    const rows = await dbAll<{
      id: number;
      class_level: number;
      subject_id: string;
      question: string;
      question_or: string | null;
      options_json: string;
      correct_index: number;
      explanation: string | null;
      created_by_name: string;
      created_at: string;
    }>(query, params);

    const questions = rows.map((r) => ({
      ...r,
      options: JSON.parse(r.options_json) as string[],
    }));

    const attempts =
      req.user!.role === 'student'
        ? await dbAll('SELECT * FROM quiz_attempts WHERE student_id = ? ORDER BY created_at DESC LIMIT 15', [
            req.user!.id,
          ])
        : [];

    res.json({ questions, attempts });
  })
);

app.post(
  '/api/quizzes',
  requireAuth,
  requireStaff,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const classLevel = Number(req.body?.class_level);
    const subjectId = cleanText(req.body?.subject_id, 50);
    const question = cleanText(req.body?.question, 600);
    const questionOr = cleanText(req.body?.question_or, 600) || null;
    const options = Array.isArray(req.body?.options)
      ? req.body.options.map((o: unknown) => cleanText(o, 250))
      : [];
    const correctIndex = Number(req.body?.correct_index);
    const explanation = cleanText(req.body?.explanation, 600) || null;

    if (classLevel !== 9 && classLevel !== 10) {
      res.status(400).json({ error: 'Class must be 9 or 10.' });
      return;
    }
    if (!VALID_SUBJECTS.has(subjectId)) {
      res.status(400).json({ error: 'Invalid subject.' });
      return;
    }
    if (!question || options.length !== 4 || options.some((o: string) => !o)) {
      res.status(400).json({ error: 'Question and all 4 options are required.' });
      return;
    }
    if (!Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex > 3) {
      res.status(400).json({ error: 'Correct option index must be 0, 1, 2, or 3.' });
      return;
    }

    const now = new Date().toISOString();
    const result = await dbRun(
      `INSERT INTO quiz_questions (
        class_level, subject_id, question, question_or, options_json, correct_index, explanation, created_by_name, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [classLevel, subjectId, question, questionOr, JSON.stringify(options), correctIndex, explanation, req.user!.name, now]
    );

    const created = await dbGet<{ options_json: string }>('SELECT * FROM quiz_questions WHERE id = ?', [
      result.lastInsertRowid,
    ]);
    res.status(201).json({ question: { ...created, options: JSON.parse(created!.options_json) } });
  })
);

app.delete(
  '/api/quizzes/:id',
  requireAuth,
  requireStaff,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const id = Number(req.params.id);
    await dbRun('DELETE FROM quiz_questions WHERE id = ?', [id]);
    res.json({ ok: true });
  })
);

app.post(
  '/api/quizzes/attempts',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    if (req.user!.role !== 'student') {
      res.json({ ok: true });
      return;
    }
    const classLevel = Number(req.body?.class_level);
    const subjectId = cleanText(req.body?.subject_id, 50) || 'all';
    const score = Number(req.body?.score);
    const total = Number(req.body?.total);
    if ((classLevel !== 9 && classLevel !== 10) || !Number.isInteger(score) || !Number.isInteger(total) || total <= 0) {
      res.status(400).json({ error: 'Invalid attempt payload.' });
      return;
    }
    const now = new Date().toISOString();
    await dbRun(
      `INSERT INTO quiz_attempts (student_id, class_level, subject_id, score, total, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [req.user!.id, classLevel, subjectId, score, total, now]
    );
    res.status(201).json({ ok: true });
  })
);

// ============================================================================
// SUPER OWNER EXCLUSIVE CONTROLS (5 Admin Slots, Students, Transfer, Backup)
// ============================================================================

// List 5 Admin Slots
app.get(
  '/api/owner/admins',
  requireAuth,
  requireSuperOwner,
  asyncHandler(async (_req: AuthedRequest, res: Response) => {
    const slots = await dbAll(
      `SELECT slot_number, name, login_id, is_active, assigned_at, updated_at
       FROM admin_slots ORDER BY slot_number ASC`
    );
    res.json({ slots });
  })
);

// Assign / Update Admin Slot (1 to 5)
app.put(
  '/api/owner/admins/:slot',
  requireAuth,
  requireSuperOwner,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const slot = Number(req.params.slot);
    if (!Number.isInteger(slot) || slot < 1 || slot > 5) {
      res.status(400).json({ error: 'Admin slot must be between 1 and 5.' });
      return;
    }

    const name = cleanText(req.body?.name, 100);
    const loginId = cleanText(req.body?.login_id, 100).toLowerCase();
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const isActive = req.body?.is_active === false ? 0 : 1;

    if (!name || !loginId) {
      res.status(400).json({ error: 'Admin Name and Mobile Number / Login ID are required.' });
      return;
    }

    const owner = await dbGet<{ login_id: string; mobile: string }>('SELECT login_id, mobile FROM owner WHERE id = 1');
    if (owner && (owner.login_id.toLowerCase() === loginId || owner.mobile.toLowerCase() === loginId)) {
      res.status(409).json({ error: 'Admin Login ID cannot match the Super Owner ID or Mobile.' });
      return;
    }

    const duplicate = await dbGet<{ slot_number: number }>(
      'SELECT slot_number FROM admin_slots WHERE LOWER(login_id) = ? AND slot_number != ?',
      [loginId, slot]
    );
    if (duplicate) {
      res.status(409).json({ error: 'This Mobile / Login ID is already assigned to another Admin slot.' });
      return;
    }

    const existing = await dbGet<{ password_hash: string | null; assigned_at: string | null }>(
      'SELECT password_hash, assigned_at FROM admin_slots WHERE slot_number = ?',
      [slot]
    );

    let passwordHash = existing?.password_hash || null;
    if (password) {
      if (password.length < 6) {
        res.status(400).json({ error: 'Admin password must be at least 6 characters.' });
        return;
      }
      passwordHash = hashPassword(password);
    }
    if (!passwordHash) {
      res.status(400).json({ error: 'A password (min 6 characters) is required when assigning a new Admin.' });
      return;
    }

    const now = new Date().toISOString();
    await dbRun(
      `UPDATE admin_slots
       SET name = ?, login_id = ?, password_hash = ?, is_active = ?, assigned_at = COALESCE(assigned_at, ?), updated_at = ?
       WHERE slot_number = ?`,
      [name, loginId, passwordHash, isActive, now, now, slot]
    );

    if (password || isActive === 0) {
      await revokeSessionsFor('admin', slot);
    }

    const updated = await dbGet(
      'SELECT slot_number, name, login_id, is_active, assigned_at, updated_at FROM admin_slots WHERE slot_number = ?',
      [slot]
    );
    res.json({ slot: updated });
  })
);

// Toggle active status of an Admin Slot
app.patch(
  '/api/owner/admins/:slot/status',
  requireAuth,
  requireSuperOwner,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const slot = Number(req.params.slot);
    if (!Number.isInteger(slot) || slot < 1 || slot > 5) {
      res.status(400).json({ error: 'Invalid Admin slot.' });
      return;
    }
    const existing = await dbGet<{ login_id: string | null }>(
      'SELECT login_id FROM admin_slots WHERE slot_number = ?',
      [slot]
    );
    if (!existing || !existing.login_id) {
      res.status(400).json({ error: 'Cannot toggle an unassigned Admin slot.' });
      return;
    }
    const isActive = req.body?.is_active ? 1 : 0;
    const now = new Date().toISOString();
    await dbRun('UPDATE admin_slots SET is_active = ?, updated_at = ? WHERE slot_number = ?', [isActive, now, slot]);
    if (isActive === 0) {
      await revokeSessionsFor('admin', slot);
    }
    const updated = await dbGet(
      'SELECT slot_number, name, login_id, is_active, assigned_at, updated_at FROM admin_slots WHERE slot_number = ?',
      [slot]
    );
    res.json({ slot: updated });
  })
);

// Clear / Remove an Admin Slot
app.delete(
  '/api/owner/admins/:slot',
  requireAuth,
  requireSuperOwner,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const slot = Number(req.params.slot);
    if (!Number.isInteger(slot) || slot < 1 || slot > 5) {
      res.status(400).json({ error: 'Invalid Admin slot.' });
      return;
    }
    const now = new Date().toISOString();
    await dbRun(
      `UPDATE admin_slots
       SET name = NULL, login_id = NULL, password_hash = NULL, is_active = 0, assigned_at = NULL, updated_at = ?
       WHERE slot_number = ?`,
      [now, slot]
    );
    await revokeSessionsFor('admin', slot);
    res.json({ ok: true });
  })
);

// Registered Students Directory
app.get(
  '/api/students',
  requireAuth,
  requireStaff,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const gender = req.query.gender === 'Boy' || req.query.gender === 'Girl' ? req.query.gender : null;
    const classLevel = req.query.class_level ? Number(req.query.class_level) : null;
    const search = cleanText(req.query.search, 100).toLowerCase();

    let query =
      'SELECT id, reg_code, full_name, gender, class_level, roll_number, mobile, address, photo_base64, is_active, created_at FROM students WHERE 1=1';
    const params: Array<string | number> = [];

    if (gender) {
      query += ' AND gender = ?';
      params.push(gender);
    }
    if (classLevel === 9 || classLevel === 10) {
      query += ' AND class_level = ?';
      params.push(classLevel);
    }
    if (search) {
      query += ' AND (LOWER(full_name) LIKE ? OR LOWER(roll_number) LIKE ? OR mobile LIKE ? OR LOWER(reg_code) LIKE ? OR LOWER(address) LIKE ?)';
      const pattern = `%${search}%`;
      params.push(pattern, pattern, pattern, pattern, pattern);
    }
    query += ' ORDER BY class_level ASC, CAST(roll_number AS INTEGER) ASC, created_at DESC';

    const students = await dbAll(query, params);
    res.json({ students });
  })
);

// Allow both Owner & Admin to delete a registered student account
app.delete(
  '/api/students/:id',
  requireAuth,
  requireStaff,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const id = Number(req.params.id);
    await revokeSessionsFor('student', id);
    const del = await dbRun('DELETE FROM students WHERE id = ?', [id]);
    if (del.changes === 0) {
      res.status(404).json({ error: 'Student not found.' });
      return;
    }
    res.json({ ok: true });
  })
);

app.put(
  '/api/owner/students/:id',
  requireAuth,
  requireSuperOwner,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const id = Number(req.params.id);
    const existing = await dbGet<{
      id: number;
      full_name: string;
      gender: string;
      class_level: number;
      roll_number: string;
      mobile: string;
      is_active: number;
      password_hash: string;
    }>('SELECT * FROM students WHERE id = ?', [id]);
    if (!existing) {
      res.status(404).json({ error: 'Student not found.' });
      return;
    }

    const fullName = cleanText(req.body?.full_name, 100) || existing.full_name;
    const gender = req.body?.gender === 'Boy' || req.body?.gender === 'Girl' ? req.body.gender : existing.gender;
    const classLevel =
      req.body?.class_level === 9 || req.body?.class_level === 10 ? Number(req.body.class_level) : existing.class_level;
    const rollNumber = cleanText(req.body?.roll_number, 30) || existing.roll_number;
    const mobile = cleanText(req.body?.mobile, 20).replace(/\s+/g, '') || existing.mobile;
    const isActive = req.body?.is_active !== undefined ? (req.body.is_active ? 1 : 0) : existing.is_active;
    const newPassword = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!/^\d{10}$/.test(mobile)) {
      res.status(400).json({ error: 'Mobile must be 10 digits.' });
      return;
    }

    const conflict = await dbGet<{ id: number }>('SELECT id FROM students WHERE mobile = ? AND id != ?', [mobile, id]);
    if (conflict) {
      res.status(409).json({ error: 'Another student already uses this mobile number.' });
      return;
    }

    let passwordHash = existing.password_hash;
    if (newPassword) {
      if (newPassword.length < 6) {
        res.status(400).json({ error: 'New password must be at least 6 characters.' });
        return;
      }
      passwordHash = hashPassword(newPassword);
    }

    await dbRun(
      `UPDATE students
       SET full_name = ?, gender = ?, class_level = ?, roll_number = ?, mobile = ?, is_active = ?, password_hash = ?
       WHERE id = ?`,
      [fullName, gender, classLevel, rollNumber, mobile, isActive, passwordHash, id]
    );

    if (isActive === 0 || newPassword) {
      await revokeSessionsFor('student', id);
    }

    const updated = await dbGet(
      'SELECT id, reg_code, full_name, gender, class_level, roll_number, mobile, is_active, created_at FROM students WHERE id = ?',
      [id]
    );
    res.json({ student: updated });
  })
);

app.delete(
  '/api/owner/students/:id',
  requireAuth,
  requireSuperOwner,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const id = Number(req.params.id);
    await revokeSessionsFor('student', id);
    const del = await dbRun('DELETE FROM students WHERE id = ?', [id]);
    if (del.changes === 0) {
      res.status(404).json({ error: 'Student not found.' });
      return;
    }
    res.json({ ok: true });
  })
);

// SELL / TRANSFER OWNERSHIP SETTINGS (Super Owner Exclusive)
app.get(
  '/api/owner/profile',
  requireAuth,
  requireSuperOwner,
  asyncHandler(async (_req: AuthedRequest, res: Response) => {
    const owner = await dbGet('SELECT id, name, login_id, mobile, updated_at FROM owner WHERE id = 1');
    res.json({ owner });
  })
);

app.post(
  '/api/owner/transfer-ownership',
  requireAuth,
  requireSuperOwner,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const currentPassword = typeof req.body?.current_password === 'string' ? req.body.current_password : '';
    const newName = cleanText(req.body?.new_name, 100);
    const newLoginId = cleanText(req.body?.new_login_id, 100).toLowerCase();
    const newMobile = cleanText(req.body?.new_mobile, 20).replace(/\s+/g, '');
    const newPassword = typeof req.body?.new_password === 'string' ? req.body.new_password : '';

    const owner = await dbGet<{
      id: number;
      name: string;
      login_id: string;
      mobile: string;
      password_hash: string;
    }>('SELECT * FROM owner WHERE id = 1');

    if (!owner || !verifyPassword(currentPassword, owner.password_hash)) {
      res.status(401).json({ error: 'Current Super Owner password is incorrect.' });
      return;
    }
    if (newName.length < 2) {
      res.status(400).json({ error: 'New Owner Name is required.' });
      return;
    }
    if (newLoginId.length < 4) {
      res.status(400).json({ error: 'New Owner Login ID must be at least 4 characters.' });
      return;
    }
    if (!/^\d{10}$/.test(newMobile)) {
      res.status(400).json({ error: 'New Owner Mobile Number must be 10 digits.' });
      return;
    }
    if (newPassword.length < 6) {
      res.status(400).json({ error: 'New Owner Password must be at least 6 characters.' });
      return;
    }

    const adminConflict = await dbGet<{ slot_number: number }>(
      'SELECT slot_number FROM admin_slots WHERE LOWER(login_id) = ? OR LOWER(login_id) = ?',
      [newLoginId, newMobile]
    );
    if (adminConflict) {
      res.status(409).json({
        error: 'The new Owner ID or Mobile conflicts with an existing Admin slot. Clear or edit that Admin slot first.',
      });
      return;
    }

    const now = new Date().toISOString();
    const newHash = hashPassword(newPassword);

    await dbRun(
      `UPDATE owner
       SET name = ?, login_id = ?, mobile = ?, password_hash = ?, updated_at = ?
       WHERE id = 1`,
      [newName, newLoginId, newMobile, newHash, now]
    );

    await revokeSessionsFor('super_owner', 1);
    const newToken = await createSession('super_owner', 1);
    setSessionCookie(req, res, newToken);

    res.json({
      ok: true,
      token: newToken,
      user: {
        role: 'super_owner',
        id: 1,
        name: newName,
        loginId: newLoginId,
        mobile: newMobile,
      },
      updated_at: now,
    });
  })
);

// CSV EXPORT OF REGISTERED STUDENTS (Super Owner Exclusive)
app.get(
  '/api/owner/export/students.csv',
  requireAuth,
  requireSuperOwner,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const gender = req.query.gender === 'Boy' || req.query.gender === 'Girl' ? req.query.gender : null;
    const classLevel = req.query.class_level ? Number(req.query.class_level) : null;

    let query =
      'SELECT reg_code, full_name, gender, class_level, roll_number, mobile, is_active, created_at FROM students WHERE 1=1';
    const params: Array<string | number> = [];
    if (gender) {
      query += ' AND gender = ?';
      params.push(gender);
    }
    if (classLevel === 9 || classLevel === 10) {
      query += ' AND class_level = ?';
      params.push(classLevel);
    }
    query += ' ORDER BY class_level ASC, CAST(roll_number AS INTEGER) ASC';

    const rows = await dbAll<{
      reg_code: string;
      full_name: string;
      gender: string;
      class_level: number;
      roll_number: string;
      mobile: string;
      is_active: number;
      created_at: string;
    }>(query, params);

    const header = ['Registration Code', 'Full Name', 'Gender', 'Class', 'Roll Number', 'Mobile Number', 'Status', 'Registered At'];
    const csvLines = [
      header.join(','),
      ...rows.map((r) =>
        [
          r.reg_code,
          r.full_name,
          r.gender,
          `Class ${r.class_level}`,
          r.roll_number,
          r.mobile,
          r.is_active ? 'Active' : 'Suspended',
          r.created_at,
        ]
          .map(sanitizeCsvCell)
          .join(',')
      ),
    ];

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="lnks-high-school-students.csv"');
    res.send(csvLines.join('\n'));
  })
);

// FULL BACKUP EXPORT JSON (Super Owner Exclusive)
app.get(
  '/api/owner/backup/export',
  requireAuth,
  requireSuperOwner,
  asyncHandler(async (_req: AuthedRequest, res: Response) => {
    const [
      students,
      adminSlots,
      materials,
      notices,
      gallery,
      messages,
      messageReplies,
      quizQuestions,
      teachers,
      results,
      administration,
      achievements,
      studentMessages,
    ] = await Promise.all([
      dbAll('SELECT id, reg_code, full_name, gender, class_level, roll_number, mobile, address, is_active, created_at FROM students'),
      dbAll('SELECT slot_number, name, login_id, is_active, assigned_at, updated_at FROM admin_slots ORDER BY slot_number ASC'),
      dbAll('SELECT * FROM materials'),
      dbAll('SELECT * FROM notices'),
      dbAll('SELECT * FROM gallery'),
      dbAll('SELECT * FROM messages'),
      dbAll('SELECT * FROM message_replies'),
      dbAll('SELECT * FROM quiz_questions'),
      dbAll('SELECT * FROM teachers'),
      dbAll('SELECT * FROM results'),
      dbAll('SELECT * FROM administration'),
      dbAll('SELECT * FROM achievements'),
      dbAll('SELECT * FROM student_messages'),
    ]);

    const backup = {
      schema_version: '1.3',
      school: 'L.N.K.S HIGH SCHOOL',
      exported_at: new Date().toISOString(),
      data: {
        students,
        admin_slots: adminSlots,
        materials,
        notices,
        gallery,
        messages,
        message_replies: messageReplies,
        quiz_questions: quizQuestions,
        teachers,
        results,
        administration,
        achievements,
        student_messages: studentMessages,
      },
    };

    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="lnks-high-school-backup.json"');
    res.json(backup);
  })
);

// FULL BACKUP RESTORE / IMPORT JSON (Super Owner Exclusive)
app.post(
  '/api/owner/backup/import',
  requireAuth,
  requireSuperOwner,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const payload = req.body?.data;
    if (!payload || typeof payload !== 'object') {
      res.status(400).json({ error: 'Invalid backup file format. Missing "data" object.' });
      return;
    }

    const safeInternalAsset = (val: unknown): string | null => {
      if (typeof val !== 'string') return null;
      const trimmed = val.trim();
      if (trimmed.startsWith('/api/uploads/') || trimmed.startsWith('/src/assets/images/')) {
        return trimmed.slice(0, 300);
      }
      return null;
    };

    const tx = await db.transaction('write');
    try {
      const restoredCounts = {
        notices: 0,
        materials: 0,
        gallery: 0,
        quiz_questions: 0,
        students: 0,
        teachers: 0,
      };

      if (Array.isArray(payload.notices)) {
        await tx.execute('DELETE FROM notices');
        for (const n of payload.notices) {
          if (n?.title && n?.content) {
            const safeAtt = safeInternalAsset(n.attachment_url);
            await tx.execute({
              sql: `INSERT INTO notices (title, title_or, content, content_or, priority, target_class, attachment_url, attachment_type, attachment_name, posted_by_name, posted_by_role, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              args: [
                cleanText(n.title, 200),
                cleanText(n.title_or, 200) || null,
                cleanText(n.content, 3000),
                cleanText(n.content_or, 3000) || null,
                ['general', 'urgent', 'exam'].includes(n.priority) ? n.priority : 'general',
                ['all', '9', '10'].includes(String(n.target_class)) ? String(n.target_class) : 'all',
                safeAtt,
                safeAtt && ['pdf', 'photo'].includes(n.attachment_type) ? n.attachment_type : 'none',
                safeAtt ? cleanText(n.attachment_name, 180) || null : null,
                cleanText(n.posted_by_name, 100) || 'Restored',
                cleanText(n.posted_by_role, 30) || 'super_owner',
                n.created_at || new Date().toISOString(),
              ],
            });
            restoredCounts.notices++;
          }
        }
      }

      if (Array.isArray(payload.materials)) {
        await tx.execute('DELETE FROM materials');
        for (const m of payload.materials) {
          const cl = Number(m?.class_level);
          if (m?.title && (cl === 9 || cl === 10) && VALID_SUBJECTS.has(m?.subject_id)) {
            const rType = ['pdf', 'photo', 'link'].includes(m.resource_type) ? m.resource_type : 'link';
            const extUrl = rType === 'link' && isValidHttpUrl(m.external_url) ? m.external_url : null;
            const safeFile = rType !== 'link' ? safeInternalAsset(m.file_url) : null;
            await tx.execute({
              sql: `INSERT INTO materials (title, title_or, description, class_level, subject_id, resource_type, file_url, file_name, external_url, uploaded_by_name, uploaded_by_role, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              args: [
                cleanText(m.title, 200),
                cleanText(m.title_or, 200) || null,
                cleanText(m.description, 1000) || null,
                cl,
                m.subject_id,
                rType,
                safeFile,
                safeFile ? cleanText(m.file_name, 180) || null : null,
                extUrl,
                cleanText(m.uploaded_by_name, 100) || 'Restored',
                cleanText(m.uploaded_by_role, 30) || 'super_owner',
                m.created_at || new Date().toISOString(),
              ],
            });
            restoredCounts.materials++;
          }
        }
      }

      if (Array.isArray(payload.gallery)) {
        await tx.execute('DELETE FROM gallery');
        for (const g of payload.gallery) {
          const safeImg = safeInternalAsset(g?.image_url);
          if (g?.title && safeImg) {
            await tx.execute({
              sql: `INSERT INTO gallery (title, title_or, caption, category, image_url, uploaded_by_name, uploaded_by_role, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
              args: [
                cleanText(g.title, 200),
                cleanText(g.title_or, 200) || null,
                cleanText(g.caption, 500) || null,
                ['tournament', 'event', 'notice', 'campus'].includes(g.category) ? g.category : 'event',
                safeImg,
                cleanText(g.uploaded_by_name, 100) || 'Restored',
                cleanText(g.uploaded_by_role, 30) || 'super_owner',
                g.created_at || new Date().toISOString(),
              ],
            });
            restoredCounts.gallery++;
          }
        }
      }

      if (Array.isArray(payload.quiz_questions)) {
        await tx.execute('DELETE FROM quiz_questions');
        for (const q of payload.quiz_questions) {
          const cl = Number(q?.class_level);
          const opts = typeof q?.options_json === 'string' ? q.options_json : JSON.stringify(q?.options || []);
          const ci = Number(q?.correct_index);
          if (q?.question && (cl === 9 || cl === 10) && VALID_SUBJECTS.has(q?.subject_id) && ci >= 0 && ci <= 3) {
            await tx.execute({
              sql: `INSERT INTO quiz_questions (class_level, subject_id, question, question_or, options_json, correct_index, explanation, created_by_name, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              args: [
                cl,
                q.subject_id,
                cleanText(q.question, 600),
                cleanText(q.question_or, 600) || null,
                opts,
                ci,
                cleanText(q.explanation, 600) || null,
                cleanText(q.created_by_name, 100) || 'Restored',
                q.created_at || new Date().toISOString(),
              ],
            });
            restoredCounts.quiz_questions++;
          }
        }
      }

      if (Array.isArray(payload.teachers)) {
        await tx.execute('DELETE FROM teachers');
        for (const t of payload.teachers) {
          const name = cleanText(t?.name, 100);
          const phone = cleanText(t?.phone, 25);
          if (name && phone) {
            await tx.execute({
              sql: `INSERT INTO teachers (name, designation, subject, class_assigned, phone, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?)`,
              args: [
                name,
                cleanText(t.designation, 100) || 'Assistant Teacher',
                cleanText(t.subject, 120) || 'General',
                cleanText(t.class_assigned, 50) || 'Class 9 & 10',
                phone,
                t.updated_at || new Date().toISOString(),
              ],
            });
            restoredCounts.teachers++;
          }
        }
      }

      if (Array.isArray(payload.students)) {
        for (const s of payload.students) {
          const mobile = cleanText(s?.mobile, 20).replace(/\s+/g, '');
          const cl = Number(s?.class_level);
          if (!/^\d{10}$/.test(mobile) || (cl !== 9 && cl !== 10) || (s?.gender !== 'Boy' && s?.gender !== 'Girl')) {
            continue;
          }
          const existingRes = await tx.execute({
            sql: 'SELECT id FROM students WHERE mobile = ?',
            args: [mobile],
          });
          if (existingRes.rows.length > 0) {
            const existingId = Number(existingRes.rows[0].id);
            await tx.execute({
              sql: 'UPDATE students SET full_name = ?, gender = ?, class_level = ?, roll_number = ?, is_active = ? WHERE id = ?',
              args: [
                cleanText(s.full_name, 100),
                s.gender,
                cl,
                cleanText(s.roll_number, 30),
                s.is_active ? 1 : 0,
                existingId,
              ],
            });
          } else {
            await tx.execute({
              sql: `INSERT INTO students (reg_code, full_name, gender, class_level, roll_number, mobile, password_hash, is_active, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              args: [
                cleanText(s.reg_code, 40) || `LNKS-2026-C${cl}-${crypto.randomInt(1000, 9999)}`,
                cleanText(s.full_name, 100),
                s.gender,
                cl,
                cleanText(s.roll_number, 30),
                mobile,
                hashPassword(mobile),
                s.is_active ? 1 : 0,
                s.created_at || new Date().toISOString(),
              ],
            });
          }
          restoredCounts.students++;
        }
      }

      await tx.commit();
      res.json({ ok: true, restored: restoredCounts });
    } catch (err: unknown) {
      await tx.rollback();
      const message = err instanceof Error ? err.message : 'Restore failed';
      res.status(400).json({ error: message });
    }
  })
);

// Multer & Express JSON error handler
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof multer.MulterError) {
    res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'File exceeds 10MB limit.' : err.message });
    return;
  }
  const msg = err instanceof Error ? err.message : 'Internal server error';
  res.status(400).json({ error: msg });
});

// ============================================================================
// VITE DEV MIDDLEWARE / PRODUCTION STATIC SERVING
// ============================================================================
async function startServer() {
  // Ensure Turso tables, persistent session secret, and initial seed data are ready before serving requests
  await initializeDatabase();

  const PORT = Number(process.env.PORT) || 3000;
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) return next();
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`L.N.K.S HIGH SCHOOL Portal running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start L.N.K.S High School Portal server:', err);
  process.exit(1);
});
